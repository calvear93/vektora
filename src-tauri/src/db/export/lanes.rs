//! A table read in many places at once: its key is cut in stretches, each goes to a file of
//! its own beside the one that was asked for, and all of them are put together in the order
//! of the key at the end. Each stretch is read as any other table, so each goes on from
//! where it was cut.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use super::run::{may_pass, one, wait_for, Control, Pages};
use super::write::Writer;
use super::{sql, unfinished, Checkpoint, End, Spec, Strategy, Told};
use crate::db::value::Limits;
use crate::db::{Cell, DbError, EngineKind, Event, Risk, RunOptions};

/// The most that are read at once.
const MOST_READERS: u32 = 16;
/// How many stretches there are for each that reads: a key with holes leaves some of them
/// short, and who ends one takes another.
const STRETCHES: i128 = 6;

/// A stretch of the key, from one value and below another; with no end where it has none.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stretch {
    pub from: Option<i128>,
    pub below: Option<i128>,
}

/// A stretch, and how far it is.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lane {
    pub stretch: Stretch,
    pub at: Checkpoint,
    pub is_done: bool,
}

/// The file of a stretch, once it is whole.
pub fn lane_file(spec: &Spec, lane: usize) -> PathBuf {
    let mut name = unfinished(std::path::Path::new(&spec.file)).into_os_string();

    name.push(format!("{:03}", lane + 1));

    name.into()
}

/// Cuts a key in stretches as long as each other. The ends are open: what is written before
/// the first one or after the last one while it is read is taken too.
fn cut(least: i128, most: i128, count: i128) -> Vec<Stretch> {
    let width = (most - least) / count + 1;
    let edges: Vec<_> = (1..count)
        .map(|at| least + width * at)
        .take_while(|edge| *edge <= most)
        .collect();

    (0..=edges.len())
        .map(|at| Stretch {
            from: at.checked_sub(1).map(|before| edges[before]),
            below: edges.get(at).copied(),
        })
        .collect()
}

fn whole(cell: &Cell) -> Result<Option<i128>, DbError> {
    let refused = || {
        DbError::unsupported("only a key that is a whole number can be read in stretches")
            .with_code("key")
    };

    match cell {
        Cell::Null => Ok(None),
        Cell::Int(value) => Ok(Some(i128::from(*value))),
        Cell::Text(text) => text.parse().map(Some).map_err(|_| refused()),
        _ => Err(refused()),
    }
}

/// The first and the last value of the key; nothing when there are no rows.
async fn ends(
    engine: EngineKind,
    spec: &Spec,
    pages: &dyn Pages,
) -> Result<Option<(i128, i128)>, DbError> {
    let found = Arc::new(Mutex::new(Vec::new()));
    let heard = found.clone();

    pages
        .page(
            &sql::ends(engine, spec)?,
            RunOptions {
                limits: Limits::default(),
                timeout_ms: u64::from(spec.page_seconds) * 1000,
                allowed: Risk::Read,
                continue_on_error: false,
            },
            Arc::new(move |event| {
                if let Event::Rows { rows, .. } = event {
                    heard.lock().extend(rows.into_iter().flatten());
                }
            }),
        )
        .await?;

    let found = found.lock();

    match found.as_slice() {
        [least, most] => Ok(whole(least)?.zip(whole(most)?)),
        _ => Err(DbError::unsupported("the ends of the key were not told")),
    }
}

/// Takes a table to its file with many reading it at once.
pub(super) async fn run(
    engine: EngineKind,
    spec: &Spec,
    from: Checkpoint,
    pages: Arc<dyn Pages>,
    control: &Control,
    tell: Arc<dyn Fn(Told) + Send + Sync>,
) -> Result<End, DbError> {
    if spec.keys.len() != 1 || spec.most_rows > 0 || spec.writing.part_rows > 0 {
        return Err(DbError::settings(
            "only a table with a key of one column, all of it and to only one file, can be \
             read in stretches",
        ));
    }

    let readers = spec.readers.clamp(2, MOST_READERS);
    let mut at = from;
    let mut attempt = 0;

    while at.lanes.is_empty() {
        if control.is_stopped() {
            return Ok(End::Paused);
        }
        match ends(engine, spec, pages.as_ref()).await {
            Ok(found) => {
                let stretches = match found {
                    Some((least, most)) => cut(least, most, i128::from(readers) * STRETCHES),
                    None => vec![Stretch::default()],
                };

                at.lanes = stretches
                    .into_iter()
                    .map(|stretch| Lane {
                        stretch,
                        ..Lane::default()
                    })
                    .collect();
            }
            Err(_) if control.is_stopped() => return Ok(End::Paused),
            Err(error) if attempt < spec.retries && may_pass(&error) => {
                let wait = wait_for(attempt);

                attempt += 1;
                tell(Told::again(attempt, wait, error));
                control.rest(wait).await;
            }
            Err(error) => return Err(error),
        }
    }

    let todo: Vec<_> = at
        .lanes
        .iter()
        .enumerate()
        // one that has its name is whole, even if nobody could note it down
        .filter(|(place, lane)| {
            !lane.is_done || (lane.at.rows > 0 && !lane_file(spec, *place).exists())
        })
        .map(|(place, lane)| (place, lane.clone()))
        .collect();
    let all = Arc::new(Mutex::new(at));
    let failed = Mutex::new(None);
    // a session goes from one stretch to the next: to open one costs, by JDBC a whole Java
    let free: Mutex<Vec<Arc<dyn Pages>>> = Mutex::default();

    futures_util::stream::iter(todo)
        .for_each_concurrent(readers as usize, |(place, lane)| {
            let (all, failed, free, pages, tell) = (&all, &failed, &free, &pages, &tell);

            async move {
                if control.is_stopped() {
                    return;
                }

                let rested = free.lock().pop();
                let pages = rested.unwrap_or_else(|| pages.another(place));
                let file = lane_file(spec, place);
                let own = Spec {
                    strategy: Strategy::Key,
                    file: file.to_string_lossy().into_owned(),
                    replaces: true,
                    stretch: Some(lane.stretch),
                    ..spec.clone()
                };
                // it was given its name just before the app was closed
                let is_whole = file.exists() && !unfinished(&file).exists();
                let heard: Arc<dyn Fn(Told) + Send + Sync> = {
                    let (all, tell) = (all.clone(), tell.clone());

                    Arc::new(move |told| match told {
                        Told::Page(page) => {
                            let mut all = all.lock();

                            if all.columns.is_empty() {
                                all.columns.clone_from(&page.columns);
                            }
                            all.page_rows = page.page_rows;
                            all.lanes[place].at = page;
                            all.rows = all.lanes.iter().map(|lane| lane.at.rows).sum();
                            all.bytes_before =
                                all.lanes.iter().map(|lane| lane.at.bytes()).sum();
                            // with the lock: what is told later is never what was before
                            tell(Told::Page(all.clone()));
                        }
                        told => tell(told),
                    })
                };
                let ended = if is_whole && lane.at.rows > 0 {
                    Ok(End::Done)
                } else {
                    one(engine, &own, lane.at, pages.clone(), control, heard).await
                };

                if matches!(ended, Ok(End::Done)) {
                    free.lock().push(pages);
                } else {
                    pages.close().await;
                }
                match ended {
                    Ok(End::Done) => {
                        let mut all = all.lock();

                        all.lanes[place].is_done = true;
                        tell(Told::Page(all.clone()));
                    }
                    Ok(End::Paused) => {}
                    Err(error) => {
                        // the others leave their page: it is of no use to go on without this
                        failed.lock().get_or_insert(error);
                        control.leave();
                    }
                }
            }
        })
        .await;
    for pages in free.into_inner() {
        pages.close().await;
    }

    if let Some(error) = failed.into_inner() {
        return Err(error);
    }

    let at = all.lock().clone();

    if at.lanes.iter().any(|lane| !lane.is_done) {
        return Ok(End::Paused);
    }
    // they are not all of the same columns when one began after they changed
    if at
        .lanes
        .iter()
        .any(|lane| !lane.at.columns.is_empty() && lane.at.columns != at.columns)
    {
        return Err(DbError::settings(
            "the columns changed while it was read: it has to begin again",
        )
        .with_code("changed"));
    }

    let spec = spec.clone();
    let done = at.clone();
    let ended = tauri::async_runtime::spawn_blocking(move || join(&spec, &done))
        .await
        .map_err(|error| DbError::settings(error.to_string()))??;

    tell(Told::Page(Checkpoint {
        rows: at.rows,
        bytes_before: ended,
        columns: at.columns,
        page_rows: at.page_rows,
        ..Checkpoint::default()
    }));

    Ok(End::Done)
}

/// Puts the stretches together, and gives how many bytes the file has. They are taken out
/// only when it has its name: cut in the middle, it is put together again.
fn join(spec: &Spec, at: &Checkpoint) -> Result<u64, DbError> {
    let files: Vec<_> = (0..at.lanes.len())
        .map(|lane| lane_file(spec, lane))
        .collect();
    let mut writer = Writer::open(spec, &Checkpoint::default())?;

    writer.head(&at.columns)?;
    for (file, lane) in files.iter().zip(&at.lanes) {
        if lane.at.rows > 0 {
            writer.append(file, lane.at.rows)?;
        }
    }

    let ended = writer.finish(None)?;

    for file in files {
        let _ = std::fs::remove_file(file);
    }

    Ok(ended.bytes())
}

/// How long it is waited before another try, for who tells it.
impl Told {
    pub(super) fn again(attempt: u32, wait: Duration, error: DbError) -> Self {
        Self::Again {
            attempt,
            wait_ms: u64::try_from(wait.as_millis()).unwrap_or(u64::MAX),
            error,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stretches_leave_no_value_out_and_none_twice() {
        for (least, most, count) in [(1, 100, 6), (5, 5, 6), (-50, 7, 4), (0, 3, 12)] {
            let cut = cut(least, most, count);

            assert_eq!(cut[0].from, None);
            assert_eq!(cut[cut.len() - 1].below, None);
            assert!(cut.len() as i128 <= count);
            for pair in cut.windows(2) {
                assert_eq!(pair[0].below, pair[1].from);
                assert!(pair[0].below.is_some());
            }
        }
        assert_eq!(cut(i128::from(i64::MIN), i128::from(i64::MAX), 4).len(), 4);
    }

    #[test]
    fn only_whole_numbers_are_cut() {
        assert_eq!(whole(&Cell::Int(4)).unwrap(), Some(4));
        assert_eq!(whole(&Cell::Text("12".into())).unwrap(), Some(12));
        assert_eq!(whole(&Cell::Null).unwrap(), None);
        assert!(whole(&Cell::Text("1.5".into())).is_err());
        assert!(whole(&Cell::Float(1.0)).is_err());
    }
}
