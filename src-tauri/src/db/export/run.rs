//! The pages one after another: what is tried again, and what is noted down.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use async_trait::async_trait;
use parking_lot::Mutex;
use tokio::sync::Notify;

use super::write::{Layout, Writer, FILE};
use super::{lanes, sql, Checkpoint, End, KeyValue, Spec, Strategy, Told};
use crate::db::value::Limits;
use crate::db::{
    Cause, Cell, Column, DbError, EngineKind, Event, Pool, Risk, RunOptions, Sink, Trouble,
    ValueKind,
};

/// The most rows of one statement: what every engine takes as a number.
const MOST: usize = i32::MAX as usize - 1;
/// How many rows the first page has, and the least and the most of the rest.
const FIRST: u32 = 5_000;
const LEAST: u32 = 500;
const WIDEST: u32 = 100_000;
/// How long a page should take: much less is all goings and comings, and much more is lost
/// when it is cut.
const PAGE_TIME: Duration = Duration::from_millis(1500);
/// How long it waits before it tries again, at first and at most.
const WAIT: Duration = Duration::from_secs(1);
const LONGEST_WAIT: Duration = Duration::from_secs(60);
/// How often something that is read in one go tells how far it is.
const TELL: Duration = Duration::from_millis(300);

/// Who gives the pages.
#[async_trait]
pub trait Pages: Send + Sync {
    /// Runs a statement that reads, and tells what comes.
    async fn page(&self, text: &str, options: RunOptions, sink: Sink) -> Result<(), DbError>;

    /// Stops the one that goes on.
    fn stop(&self);

    /// Another that gives them at the same time as this one.
    fn another(&self, place: usize) -> Arc<dyn Pages>;

    /// Lets go of what it holds.
    async fn close(&self) {}
}

/// The session of a file that is being written: one of its own, that takes nothing of the
/// ones of the editors.
pub struct PoolPages {
    pub pool: Pool,
    pub connection: String,
    pub database: Option<String>,
    pub session: String,
    /// The sessions of the others that were asked of this one.
    pub others: Mutex<Vec<String>>,
}

impl PoolPages {
    pub fn new(
        pool: Pool,
        connection: impl Into<String>,
        database: Option<String>,
        session: impl Into<String>,
    ) -> Self {
        Self {
            pool,
            connection: connection.into(),
            database,
            session: session.into(),
            others: Mutex::default(),
        }
    }
}

#[async_trait]
impl Pages for PoolPages {
    async fn page(&self, text: &str, options: RunOptions, sink: Sink) -> Result<(), DbError> {
        self.pool
            .run(
                &self.connection,
                &self.session,
                self.database.as_deref(),
                text,
                options,
                sink,
            )
            .await
    }

    fn stop(&self) {
        self.pool.cancel(&self.connection, Some(&self.session));
        for session in self.others.lock().iter() {
            self.pool.cancel(&self.connection, Some(session));
        }
    }

    fn another(&self, place: usize) -> Arc<dyn Pages> {
        let session = format!("{}:{place}", self.session);

        self.others.lock().push(session.clone());

        Arc::new(Self::new(
            self.pool.clone(),
            self.connection.clone(),
            self.database.clone(),
            session,
        ))
    }

    async fn close(&self) {
        self.pool
            .close_editor(&self.connection, &self.session)
            .await;
    }
}

/// What stops it.
#[derive(Default)]
pub struct Control {
    is_stopped: AtomicBool,
    wake: Notify,
}

impl Control {
    /// Stops it where it is; who holds the pages has to stop the one that goes on.
    pub fn stop(&self) {
        self.is_stopped.store(true, Ordering::Release);
        self.wake.notify_waiters();
    }

    /// Lets each end the page it is in, and take no other: one of them went wrong.
    pub(super) fn leave(&self) {
        self.stop();
    }

    pub(super) fn is_stopped(&self) -> bool {
        self.is_stopped.load(Ordering::Acquire)
    }

    /// Waits, or less when it is stopped.
    pub(super) async fn rest(&self, time: Duration) {
        let woken = self.wake.notified();

        tokio::pin!(woken);
        // it listens before it looks: one that is stopped in between is not missed
        woken.as_mut().enable();
        if !self.is_stopped() && !time.is_zero() {
            let _ = tokio::time::timeout(time, woken).await;
        }
    }
}

/// Whether something may pass by itself. A password, a permission or a word that is wrong
/// does not.
pub(super) fn may_pass(error: &DbError) -> bool {
    if error.code.as_deref() == Some(FILE) {
        return false;
    }

    match error.kind {
        Trouble::Lost | Trouble::TimedOut | Trouble::Busy => true,
        Trouble::Connect => !matches!(
            error.cause,
            Some(
                Cause::Login
                    | Cause::Database
                    | Cause::Permission
                    | Cause::Certificate
                    | Cause::Driver
            )
        ),
        // somebody else had what it needed, or the server is starting or closing
        Trouble::Server => error.code.as_deref().is_some_and(|code| {
            [
                "40001", "40P01", "55P03", "57P01", "57P02", "57P03", "53300", "1205", "1213",
                "1222", "5", "6",
            ]
            .contains(&code)
        }),
        _ => false,
    }
}

/// The value of a key, to go on after it.
fn key_of(cell: &Cell, column: &Column) -> Result<KeyValue, DbError> {
    let refused = |why: &str| {
        DbError::unsupported(format!(
            "`{}` is no key to go by: {why}. Choose another, or read it in one go",
            column.name
        ))
        .with_code("key")
    };

    match cell {
        Cell::Int(value) => Ok(KeyValue::Number(value.to_string())),
        Cell::Bool(value) => Ok(KeyValue::Bool(*value)),
        Cell::Text(text)
            if column.kind == ValueKind::Number
                && text.trim_start_matches('-').starts_with(|first: char| first.is_ascii_digit())
                && text
                    .trim_start_matches('-')
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || byte == b'.') =>
        {
            Ok(KeyValue::Number(text.clone()))
        }
        Cell::Text(text) => Ok(KeyValue::Text(text.clone())),
        Cell::Null => Err(refused("it has rows with no value")),
        Cell::Float(_) => Err(refused("it is a floating point, that loses digits")),
        Cell::Binary { .. } | Cell::Cut { .. } => Err(refused("it is binary")),
    }
}

/// What a page leaves while it comes.
struct Page {
    writer: Writer,
    layout: Option<Layout>,
    columns: Vec<Column>,
    rows: u64,
    /// How many of them are written.
    asked: u64,
    last: Vec<KeyValue>,
    error: Option<DbError>,
    told: Instant,
}

impl Page {
    fn take(&mut self, spec: &Spec, event: Event) -> Result<(), DbError> {
        match event {
            Event::Columns { columns, .. } => {
                let now: Vec<_> = columns
                    .iter()
                    .map(|column| (column.name.clone(), column.type_name.clone()))
                    .collect();

                if self.writer.at.columns.is_empty() {
                    self.writer.at.columns = now;
                } else if self.writer.at.columns != now {
                    return Err(DbError::settings(
                        "the columns are not the ones it began with: it has to begin again",
                    )
                    .with_code("changed"));
                }
                self.layout = Some(Layout::new(spec, &columns)?);
                self.columns = columns;
            }
            Event::Rows { rows, .. } => {
                let Some(layout) = &self.layout else {
                    return Ok(());
                };

                for row in &rows {
                    if spec.strategy == Strategy::Key {
                        let key: Vec<_> = layout
                            .keys
                            .iter()
                            .map(|at| key_of(&row[*at], &self.columns[*at]))
                            .collect::<Result<_, _>>()?;

                        if self.rows > 0 && key == self.last {
                            return Err(DbError::unsupported(
                                "two rows have the same key: some would be left out",
                            )
                            .with_code("key"));
                        }
                        if self.rows >= self.asked {
                            continue;
                        }
                        self.last = key;
                    }
                    self.writer.row(layout, row)?;
                    self.rows += 1;
                }
            }
            Event::ResultEnd {
                truncated: Some(_), ..
            } => {
                return Err(DbError::unsupported(
                    "there are more rows than one statement can give",
                ));
            }
            _ => {}
        }

        Ok(())
    }
}

/// How long it waits before a try.
pub(super) fn wait_for(attempt: u32) -> Duration {
    WAIT.saturating_mul(1 << attempt.min(6)).min(LONGEST_WAIT)
}

/// Takes it all to its file, from where it was left. `tell` is called after each page.
pub async fn run(
    engine: EngineKind,
    spec: &Spec,
    from: Checkpoint,
    pages: Arc<dyn Pages>,
    control: &Control,
    tell: Arc<dyn Fn(Told) + Send + Sync>,
) -> Result<End, DbError> {
    if spec.strategy == Strategy::Range {
        lanes::run(engine, spec, from, pages, control, tell).await
    } else {
        one(engine, spec, from, pages, control, tell).await
    }
}

/// Takes one page after another to its file.
pub(super) async fn one(
    engine: EngineKind,
    spec: &Spec,
    from: Checkpoint,
    pages: Arc<dyn Pages>,
    control: &Control,
    tell: Arc<dyn Fn(Told) + Send + Sync>,
) -> Result<End, DbError> {
    let is_whole = spec.strategy == Strategy::Stream;
    let mut at = if is_whole { Checkpoint::default() } else { from };
    let mut attempt = 0;

    if at.page_rows == 0 {
        at.page_rows = if spec.page_rows > 0 { spec.page_rows } else { FIRST };
    }

    loop {
        if control.is_stopped() {
            return Ok(End::Paused);
        }

        let left = match spec.most_rows {
            0 => u64::MAX,
            most => most.saturating_sub(at.rows),
        };
        let room = match spec.writing.part_rows {
            0 => u64::MAX,
            // one that is full goes to the next
            most => match most.saturating_sub(at.part_rows) {
                0 => most,
                room => room,
            },
        };
        // a page is all in one file: one that is cut is taken out of only one
        let asked = u64::from(at.page_rows).min(left).min(room);
        // by a key, one more is looked at: if it has the key of the last one, the next page
        // would leave it out
        let ask = asked + u64::from(spec.strategy == Strategy::Key);
        let most = if is_whole {
            usize::try_from(left).unwrap_or(MOST).min(MOST)
        } else {
            usize::try_from(ask).unwrap_or(MOST).min(MOST)
        };
        let writer = Writer::open(spec, &at)?;

        if asked == 0 {
            // the last page was the last there was to take: the file still has to end
            tell(Told::Page(writer.finish(None)?));

            return Ok(End::Done);
        }

        let text = sql::page(engine, spec, &at, ask)?;
        let page = Arc::new(Mutex::new(Page {
            writer,
            layout: None,
            columns: Vec::new(),
            rows: 0,
            asked,
            last: Vec::new(),
            error: None,
            told: Instant::now(),
        }));
        let sink: Sink = {
            let page = page.clone();
            let spec = spec.clone();
            let pages = pages.clone();
            let tell = tell.clone();

            Arc::new(move |event| {
                let mut page = page.lock();

                if page.error.is_some() {
                    return;
                }

                // the limit of the person is not that there was too much of it
                let event = match event {
                    Event::ResultEnd {
                        truncated: Some(_), ..
                    } if most < MOST => return,
                    event => event,
                };

                if let Err(error) = page.take(&spec, event) {
                    page.error = Some(error);
                    pages.stop();
                } else if is_whole && page.told.elapsed() >= TELL {
                    page.told = Instant::now();
                    tell(Told::Rows {
                        rows: page.writer.at.rows,
                        bytes: 0,
                    });
                }
            })
        };
        let options = RunOptions {
            limits: Limits {
                max_rows: most,
                max_bytes: usize::MAX / 2,
                max_cell: usize::MAX / 2,
                whole_binary: true,
            },
            timeout_ms: u64::from(spec.page_seconds) * 1000,
            allowed: Risk::Read,
            continue_on_error: false,
        };
        let begun = Instant::now();
        let ran = pages.page(&text, options, sink).await;
        let took = begun.elapsed();
        let step = {
            let mut now = page.lock();

            match now.error.take() {
                Some(error) => Err(error),
                None => ran,
            }
            .map(|()| settle(spec, &mut now, &at, asked, took))
        };

        match step {
            Ok(settled) => {
                attempt = 0;
                match settled? {
                    Settled::Over(last, end) => {
                        tell(Told::Page(last));
                        tell(Told::Page(end?));

                        return Ok(End::Done);
                    }
                    Settled::Next(next) => at = next,
                }
                tell(Told::Page(at.clone()));
                control
                    .rest(Duration::from_millis(spec.rest_ms.into()))
                    .await;
            }
            Err(error) => {
                // by who asked for it, or because its connection was closed: it can go on
                if control.is_stopped() || error.kind == Trouble::Cancelled {
                    return Ok(End::Paused);
                }
                if attempt >= spec.retries || !may_pass(&error) {
                    return Err(error);
                }

                let wait = wait_for(attempt);

                attempt += 1;
                if error.kind == Trouble::TimedOut && spec.page_rows == 0 {
                    at.page_rows = (at.page_rows / 2).max(LEAST);
                }
                tell(Told::again(attempt, wait, error));
                control.rest(wait).await;
            }
        }
    }
}

/// What comes after a page.
enum Settled {
    /// It was the last one: where it was noted down, and how the file ended.
    Over(Checkpoint, Result<Checkpoint, DbError>),
    Next(Checkpoint),
}

/// Leaves a page in the disk, and says from where it goes on.
fn settle(
    spec: &Spec,
    page: &mut Page,
    at: &Checkpoint,
    asked: u64,
    took: Duration,
) -> Result<Settled, DbError> {
    let is_whole = spec.strategy == Strategy::Stream;

    if !is_whole {
        if spec.strategy == Strategy::Key && page.rows > 0 {
            if page.last == at.last {
                return Err(DbError::unsupported(
                    "the key does not go on: two rows may have the same",
                )
                .with_code("key"));
            }
            page.writer.at.last = std::mem::take(&mut page.last);
        }
        // one that was cut short by the end of a file says nothing of how long they take
        if spec.page_rows == 0 && page.rows >= u64::from(at.page_rows) {
            page.writer.at.page_rows = next_size(at.page_rows, took);
        }
    }
    page.writer.settle()?;

    let next = page.writer.at.clone();
    let is_over = is_whole
        || page.rows < asked
        || (spec.most_rows > 0 && next.rows >= spec.most_rows);

    Ok(if is_over {
        let writer = std::mem::replace(&mut page.writer, Writer::closed(spec));

        Settled::Over(next, writer.finish(page.layout.as_ref()))
    } else {
        Settled::Next(next)
    })
}

/// How many rows the next page has: as many as take what a page should, and never much more
/// or much less than the one before.
fn next_size(rows: u32, took: Duration) -> u32 {
    let ratio = (PAGE_TIME.as_secs_f64() / took.as_secs_f64().max(0.001)).clamp(0.5, 2.0);

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let next = (f64::from(rows) * ratio) as u32;

    next.clamp(LEAST, WIDEST)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_takes_as_long_as_it_should() {
        assert_eq!(next_size(5000, Duration::from_millis(10)), 10_000);
        assert_eq!(next_size(5000, Duration::from_millis(1500)), 5000);
        assert_eq!(next_size(5000, Duration::from_secs(60)), 2500);
        assert_eq!(next_size(80_000, Duration::from_millis(1)), WIDEST);
    }

    #[test]
    fn only_what_may_pass_is_tried_again() {
        assert!(may_pass(&DbError::lost("x")));
        assert!(may_pass(&DbError::server("deadlock").with_code("40P01")));
        assert!(may_pass(&DbError::connect("x").with_cause(Some(Cause::Timeout))));
        for error in [
            DbError::server("no such column").with_code("42703"),
            DbError::connect("x").with_cause(Some(Cause::Login)),
            DbError::settings("the disk is full").with_code(FILE),
            DbError::new(Trouble::Refused, "x"),
        ] {
            assert!(!may_pass(&error), "{error:?}");
        }
    }
}
