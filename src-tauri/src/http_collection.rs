//! Runs a collection: the requests of several `.http` files, one after the other, as
//! many times as it is asked and once for each row of a file of data. Each request goes
//! as it does alone (`http_run`): through the broker, with what it depends on.
//!
//! What is told of a run has no bodies and no secrets: it may be written to disk, as
//! JSON or as the XML that JUnit has and every pipeline reads.

use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::RecvTimeoutError;
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::broker::redact;
use crate::config::HttpConfig;
use crate::http_file::{self, HttpFile};
use crate::http_run::{self, Session, Step};
use crate::http_script::Test;
use crate::vault::Vault;

/// The most of a file of data that is read.
const DATA_BYTES: u64 = 10 * 1024 * 1024;

/// The most rows a file of data may have.
const ROWS: usize = 10_000;

/// The most requests a run may make.
const REQUESTS: usize = 100_000;

/// The longest pause between two requests.
const PAUSE: u64 = 10 * 60 * 1000;

/// How many files are looked for in a folder, and the most of each that is read.
const FILES: usize = 20_000;
const FILE_BYTES: u64 = 5 * 1024 * 1024;

/// How many answers of a run are told whole: the ones past them say only how they went.
const ANSWERS: usize = 200;

/// How often a run that waits looks at whether it was cancelled.
const CANCEL_CHECK: Duration = Duration::from_millis(50);

/// The methods a run sends. A request of another kind (a socket, a call of gRPC) holds a
/// connection open, and is left out.
pub(crate) const METHODS: [&str; 7] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/// The values of a row of data, by the names of its columns.
pub type Row = BTreeMap<String, String>;

/// A file of the collection.
#[derive(Debug, Clone, Default)]
pub struct Source {
    /// What it is called in what is told: its path from the folder of the collection.
    pub name: String,
    /// What tells it from others; its answers are kept under it.
    pub path: String,
    /// The folder `< file` is read from.
    pub folder: Option<PathBuf>,
    pub file: HttpFile,
}

/// A request of the collection: its file, by its place among them, and its place in it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pick {
    pub file: usize,
    pub index: usize,
}

/// What tells a request of a run from the others: where it is, and when it went.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Turn {
    /// The name of its file.
    pub file: String,
    pub index: usize,
    /// What the request is called.
    pub name: String,
    /// The repetition, from one.
    pub iteration: usize,
    /// The row of data, from one; zero with no data.
    pub row: usize,
}

/// What to run.
#[derive(Debug, Clone, Default)]
pub struct Plan {
    /// What the collection is called.
    pub name: String,
    pub sources: Vec<Source>,
    /// The requests, in the order they go.
    pub picks: Vec<Pick>,
    /// How many times all of it is run; once when it says none.
    pub repeat: usize,
    pub pause: Duration,
    pub stop_on_failure: bool,
    /// The rows of data. Everything is run once for each.
    pub rows: Vec<Row>,
    /// Only these, of all that would be run: the ones that failed, to run them again.
    pub only: Option<Vec<Turn>>,
    /// The environment; the active one when not given.
    pub environment: Option<String>,
    /// Values over any other but the ones of a row.
    pub variables: BTreeMap<String, String>,
    /// Whether each request is told with its answer whole. It is never in the report.
    pub with_answers: bool,
}

/// How a request of a run ended.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    #[default]
    Passed,
    Failed,
    /// It is not one a run sends.
    Skipped,
}

/// How a request of a run went: with no body, no header and no value of a row.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TurnResult {
    #[serde(flatten)]
    pub turn: Turn,
    pub outcome: Outcome,
    pub method: String,
    /// Where it was sent, with the secrets taken out; as it is written when it was not.
    pub url: String,
    pub status: Option<u16>,
    pub elapsed_ms: u64,
    pub size: usize,
    /// Why it failed, when it was not a test.
    pub error: Option<String>,
    /// The same, as a trouble the interface has words for. A report of before has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<crate::error::Problem>,
    pub tests: Vec<Test>,
    /// The requests that were sent before it because it depends on them.
    pub depends: Vec<String>,
}

/// Why a run ended.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum End {
    /// Everything was run.
    #[default]
    Done,
    /// A request failed, and it was asked to stop there.
    Stopped,
    Cancelled,
}

/// How a run went.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Report {
    /// The version of what this says.
    pub version: u32,
    pub name: String,
    pub environment: String,
    pub started_at: String,
    pub elapsed_ms: u64,
    /// How many requests there were to run: more than the results when it ended early.
    pub total: usize,
    pub passed: usize,
    pub failed: usize,
    pub skipped: usize,
    pub tests_passed: usize,
    pub tests_failed: usize,
    pub end: End,
    pub results: Vec<TurnResult>,
}

/// What a run tells while it goes.
#[derive(Debug, Clone, Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum Event {
    Started {
        total: usize,
    },
    /// A request is about to be sent. The first one is at position zero.
    Running {
        position: usize,
        turn: Turn,
    },
    Finished {
        position: usize,
        result: Box<TurnResult>,
        /// The request and what it depended on, with their answers, when it was asked.
        #[serde(skip_serializing_if = "Option::is_none")]
        steps: Option<Vec<Step>>,
    },
}

/// What a run needs of the app, or of the program of the console.
#[derive(Clone)]
pub struct Around {
    pub http: Arc<HttpConfig>,
    pub vault: Arc<Vault>,
    pub session: Arc<Mutex<Session>>,
}

/// Waits, and says whether it was cancelled meanwhile.
fn rest(time: Duration, is_cancelled: &AtomicBool) -> bool {
    let until = Instant::now() + time;

    loop {
        if is_cancelled.load(Ordering::Relaxed) {
            return true;
        }

        let left = until.saturating_duration_since(Instant::now());

        if left.is_zero() {
            return false;
        }
        std::thread::sleep(left.min(CANCEL_CHECK));
    }
}

/// Runs a request with what it depends on; nothing when it was cancelled. One that waits
/// for its answer cannot be broken: it is left to end on its own.
pub(crate) fn send(
    source: &Arc<Source>,
    call: http_run::Call,
    around: &Around,
    is_cancelled: &Arc<AtomicBool>,
) -> Option<Result<Vec<Step>, crate::error::AppError>> {
    let (done, wait) = std::sync::mpsc::channel();
    let (source, around, mark) = (source.clone(), around.clone(), is_cancelled.clone());

    std::thread::spawn(move || {
        done.send(http_run::run(
            &source.file,
            &call,
            &around.http,
            &around.vault,
            &around.session,
            &mark,
        ))
        .ok();
    });

    loop {
        let went = wait.recv_timeout(CANCEL_CHECK);

        if is_cancelled.load(Ordering::Relaxed) {
            return None;
        }

        match went {
            Ok(result) => return Some(result),
            Err(RecvTimeoutError::Disconnected) => {
                return Some(Err(crate::error::AppError::new(
                    "http.no_run",
                    "the request could not be run",
                )));
            }
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
}

/// What a request came to. With tests of its own they decide: one may well look for a
/// 404. With none, an answer under 400 is a good one.
pub(crate) fn judge(
    turn: Turn,
    source: &Source,
    went: &Result<Vec<Step>, crate::error::AppError>,
) -> TurnResult {
    let asked = &source.file.requests[turn.index];
    let mut result = TurnResult {
        method: asked.method.clone(),
        url: asked.url.clone(),
        ..TurnResult::default()
    };

    match went {
        Err(error) => {
            result.error = Some(error.detail.clone());
            result.problem = crate::error::Problem::of(error);
        }
        Ok(steps) => {
            let (own, before): (Vec<&Step>, Vec<&Step>) =
                steps.iter().partition(|step| step.index == turn.index);

            for step in before {
                if !step.reused {
                    result.depends.push(step.name.clone());
                }
                // what went wrong there is told here: it is why this one is not to trust
                result
                    .tests
                    .extend(step.tests.iter().filter(|test| !test.passed).map(|test| {
                        Test {
                            name: format!("{}: {}", step.name, test.name),
                            ..test.clone()
                        }
                    }));
                if let Some(error) = &step.error {
                    result.error = Some(format!("{}: {error}", step.name));
                } else if own.is_empty() {
                    let status = step.response.as_ref().map_or(0, |response| response.status);

                    result.error = Some(format!(
                        "it depends on {}, which answered {status}",
                        step.name
                    ));
                }
            }

            if let Some(step) = own.first() {
                if let Some(sent) = &step.sent {
                    result.method.clone_from(&sent.method);
                    result.url.clone_from(&sent.url);
                }
                if let Some(response) = &step.response {
                    result.status = Some(response.status);
                    result.elapsed_ms = response.elapsed_ms;
                    result.size = response.size;
                }
                result.error = step.error.clone();
                result.problem = step.problem.as_ref().and_then(crate::error::Problem::of);
                if result.error.is_none() && step.tests.is_empty() {
                    result.error = result
                        .status
                        .filter(|status| *status >= 400)
                        .map(|status| format!("it answered {status}"));
                }
                result.tests.extend(step.tests.iter().cloned());
            }
        }
    }

    result.turn = turn;
    result.outcome = if result.error.is_none() && result.tests.iter().all(|test| test.passed) {
        Outcome::Passed
    } else {
        Outcome::Failed
    };

    result
}

/// Everything a plan runs, in order: each repetition goes over each row, and each row
/// over each request.
pub(crate) fn turns(plan: &Plan) -> Result<Vec<(Turn, Pick)>, crate::error::AppError> {
    let rows: Vec<usize> = if plan.rows.is_empty() {
        vec![0]
    } else {
        (1..=plan.rows.len()).collect()
    };
    let repeat = plan.repeat.max(1);
    let count = plan
        .picks
        .len()
        .checked_mul(rows.len())
        .and_then(|count| count.checked_mul(repeat))
        .unwrap_or(usize::MAX);

    if count > REQUESTS {
        return Err(crate::error::AppError::new(
            "runs.too_many",
            format!("a run makes {REQUESTS} requests at most"),
        )
        .with("name", REQUESTS.to_string()));
    }

    for pick in &plan.picks {
        if plan
            .sources
            .get(pick.file)
            .is_none_or(|source| pick.index >= source.file.requests.len())
        {
            return Err(crate::error::AppError::new(
                "collection.request_gone",
                "there is no such request in the collection",
            ));
        }
    }

    let only: Option<HashSet<&Turn>> = plan.only.as_ref().map(|only| only.iter().collect());
    let mut found = Vec::new();

    for iteration in 1..=repeat {
        for row in &rows {
            for pick in &plan.picks {
                let source = &plan.sources[pick.file];
                let turn = Turn {
                    file: source.name.clone(),
                    index: pick.index,
                    name: source.file.requests[pick.index].name.clone(),
                    iteration,
                    row: *row,
                };

                if only.as_ref().is_none_or(|only| only.contains(&turn)) {
                    found.push((turn, *pick));
                }
            }
        }
    }

    if found.is_empty() {
        return Err(crate::error::AppError::new("collection.empty", "there is nothing to run"));
    }

    Ok(found)
}

/// Takes out of what is told the secrets the run got after it was written.
fn hide(report: &mut Report, hidden: &[(String, String)]) {
    let clean = |text: &mut String| *text = redact(text, hidden).0;

    for result in &mut report.results {
        clean(&mut result.url);
        if let Some(error) = &mut result.error {
            clean(error);
        }
        // the same words, as the interface is given them with their code
        if let Some(problem) = &mut result.problem {
            problem.clean(|text| redact(text, hidden).0);
        }
        for test in &mut result.tests {
            clean(&mut test.name);
            clean(&mut test.error);
        }
    }
}

/// Runs a collection and gives how it went. It is told as it goes with `tell`. When it is
/// cancelled it gives what it had until then.
pub fn run(
    plan: &Plan,
    around: &Around,
    is_cancelled: &Arc<AtomicBool>,
    mut tell: impl FnMut(Event),
) -> Result<Report, crate::error::AppError> {
    let turns = turns(plan)?;
    // an environment that is not there is told once, not by every request
    around.http.variables(plan.environment.as_deref())?;

    let sources: Vec<Arc<Source>> = plan.sources.iter().cloned().map(Arc::new).collect();
    let started = Instant::now();
    let mut report = Report {
        version: 1,
        name: plan.name.clone(),
        environment: plan
            .environment
            .clone()
            .unwrap_or_else(|| around.http.active_environment.clone()),
        started_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        total: turns.len(),
        ..Report::default()
    };
    let last = turns.len() - 1;

    tell(Event::Started { total: turns.len() });

    for (position, (turn, pick)) in turns.into_iter().enumerate() {
        if is_cancelled.load(Ordering::Relaxed) {
            report.end = End::Cancelled;
            break;
        }

        let source = &sources[pick.file];
        let asked = &source.file.requests[pick.index];

        tell(Event::Running {
            position,
            turn: turn.clone(),
        });

        let (result, steps) = if METHODS.contains(&asked.method.as_str()) {
            let mut variables = plan.variables.clone();

            if let Some(row) = turn.row.checked_sub(1).and_then(|row| plan.rows.get(row)) {
                variables.extend(row.clone());
            }

            let call = http_run::Call {
                file: source.path.clone(),
                folder: source.folder.clone(),
                index: pick.index,
                environment: plan.environment.clone(),
                variables,
                fresh: false,
            };
            let Some(went) = send(source, call, around, is_cancelled) else {
                report.end = End::Cancelled;
                break;
            };

            (judge(turn, source, &went), went.ok())
        } else {
            (
                TurnResult {
                    turn,
                    outcome: Outcome::Skipped,
                    method: asked.method.clone(),
                    url: asked.url.clone(),
                    error: Some(format!("a run sends no {}", asked.method)),
                    ..TurnResult::default()
                },
                None,
            )
        };
        let is_failed = result.outcome == Outcome::Failed;

        match result.outcome {
            Outcome::Passed => report.passed += 1,
            Outcome::Failed => report.failed += 1,
            Outcome::Skipped => report.skipped += 1,
        }

        let passed = result.tests.iter().filter(|test| test.passed).count();

        report.tests_passed += passed;
        report.tests_failed += result.tests.len() - passed;
        tell(Event::Finished {
            position,
            result: Box::new(result.clone()),
            // past these nobody keeps them: they would only be sent to be dropped
            steps: steps.filter(|_| plan.with_answers && report.results.len() < ANSWERS),
        });
        report.results.push(result);

        if is_failed && plan.stop_on_failure && position < last {
            report.end = End::Stopped;
            break;
        }
        if position < last && rest(plan.pause, is_cancelled) {
            report.end = End::Cancelled;
            break;
        }
    }

    report.elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);

    let hidden = around.session.lock().hidden(&report.environment);

    hide(&mut report, &hidden);

    Ok(report)
}

/// The fields of a text with columns: between quotes one may have anything, a quote
/// twice.
fn records(text: &str, separator: char) -> Result<Vec<Vec<String>>, crate::error::AppError> {
    let mut found: Vec<Vec<String>> = Vec::new();
    let mut record: Vec<String> = Vec::new();
    let mut field = String::new();
    // whether it is between quotes, and whether it was
    let (mut is_open, mut was_quoted) = (false, false);
    let mut letters = text.chars().peekable();

    while let Some(letter) = letters.next() {
        if is_open {
            if letter != '"' {
                field.push(letter);
            } else if letters.next_if_eq(&'"').is_some() {
                field.push('"');
            } else {
                is_open = false;
            }

            continue;
        }

        match letter {
            '"' if field.is_empty() && !was_quoted => (is_open, was_quoted) = (true, true),
            '\r' if letters.peek() == Some(&'\n') => {}
            '\n' => {
                record.push(std::mem::take(&mut field));
                // a line with nothing in it is no row
                if record.len() > 1 || !record[0].trim().is_empty() || was_quoted {
                    found.push(std::mem::take(&mut record));
                }
                record.clear();
                was_quoted = false;

                if found.len() > ROWS + 1 {
                    return Err(crate::error::AppError::new(
                        "data.too_many_rows",
                        format!("a file of data has {ROWS} rows at most"),
                    )
                    .with("name", ROWS.to_string()));
                }
            }
            letter if letter == separator => {
                record.push(std::mem::take(&mut field));
                was_quoted = false;
            }
            letter => field.push(letter),
        }
    }

    if is_open {
        return Err(crate::error::AppError::new(
            "data.open_quote",
            "a quote of the file of data is never closed",
        ));
    }
    if !field.is_empty() || !record.is_empty() || was_quoted {
        record.push(field);
        if record.len() > 1 || !record[0].trim().is_empty() || was_quoted {
            found.push(record);
        }
    }

    Ok(found)
}

/// What separates the columns: the one the first line has the most of.
fn separator_of(text: &str) -> char {
    let mut is_open = false;
    let mut counts = [(',', 0), (';', 0), ('\t', 0)];

    for letter in text.chars() {
        match letter {
            '"' => is_open = !is_open,
            '\n' if !is_open => break,
            _ if !is_open => {
                if let Some((_, count)) = counts.iter_mut().find(|(mark, _)| *mark == letter) {
                    *count += 1;
                }
            }
            _ => {}
        }
    }

    // the first of the ones that are as many
    counts
        .into_iter()
        .rev()
        .max_by_key(|(_, count)| *count)
        .map_or(',', |(mark, _)| mark)
}

/// A name and a value of a row, when they are ones a request may use.
fn check(row: usize, name: &str, value: &str) -> Result<(), crate::error::AppError> {
    if name.is_empty() {
        return Err(crate::error::AppError::new(
            "data.unnamed_column",
            "a column of the file of data has no name",
        ));
    }
    if name.contains(['{', '}', '\n']) || name.starts_with('$') || name.starts_with("secret:") {
        return Err(crate::error::AppError::new(
            "data.bad_column",
            format!("`{name}` is not a name for a column"),
        )
        .with("name", name.to_string()));
    }
    // data may not name a secret for it to be put in
    if value.contains("{{") {
        return Err(format!("row {row}: {name} has {{{{ in it, and is not used").into());
    }

    Ok(())
}

fn rows_of_json(text: &str) -> Result<Vec<Row>, crate::error::AppError> {
    let read: Value = serde_json::from_str(text)
        .map_err(|error| crate::error::AppError::new(
            "data.not_json",
            format!("the file of data is not JSON: {error}"),
        ))?;
    let Value::Array(items) = read else {
        return Err(crate::error::AppError::new(
            "data.not_list",
            "the file of data is not a list of objects",
        ));
    };

    if items.len() > ROWS {
        return Err(crate::error::AppError::new(
            "data.too_many_rows",
            format!("a file of data has {ROWS} rows at most"),
        )
        .with("name", ROWS.to_string()));
    }

    items
        .into_iter()
        .enumerate()
        .map(|(index, item)| {
            let Value::Object(fields) = item else {
                return Err(crate::error::AppError::new(
                    "data.row_not_object",
                    format!("row {} is not an object", index + 1),
                )
                .with("name", (index + 1).to_string()));
            };

            fields
                .into_iter()
                .map(|(name, value)| {
                    let value = match value {
                        Value::Null => String::new(),
                        Value::String(text) => text,
                        other => other.to_string(),
                    };
                    let name = name.trim().to_string();

                    check(index + 1, &name, &value)?;

                    Ok((name, value))
                })
                .collect()
        })
        .collect()
}

fn rows_of_columns(text: &str) -> Result<Vec<Row>, crate::error::AppError> {
    let mut records = records(text, separator_of(text))?.into_iter();
    let names: Vec<String> = records
        .next()
        .unwrap_or_default()
        .iter()
        .map(|name| name.trim().to_string())
        .collect();
    let mut seen = HashSet::new();

    if let Some(name) = names.iter().find(|name| !seen.insert(name.as_str())) {
        return Err(crate::error::AppError::new(
            "data.twice",
            format!("the file of data has two columns called `{name}`"),
        )
        .with("name", name.to_string()));
    }

    records
        .enumerate()
        .map(|(index, record)| {
            if record.len() > names.len() {
                return Err(format!(
                    "row {} has {} values, and there are {} columns",
                    index + 1,
                    record.len(),
                    names.len()
                )
                .into());
            }

            let mut values = record.into_iter();

            names
                .iter()
                .map(|name| {
                    let value = values.next().unwrap_or_default();

                    check(index + 1, name, &value)?;

                    Ok((name.clone(), value))
                })
                .collect()
        })
        .collect()
}

/// Reads a file of data: a list of objects when its name says JSON, or lines with
/// columns (`,`, `;` or tabs) under their names.
pub fn read_rows(name: &str, text: &str) -> Result<Vec<Row>, crate::error::AppError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let rows = if Path::new(name)
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
    {
        rows_of_json(text)?
    } else {
        rows_of_columns(text)?
    };

    if rows.is_empty() {
        return Err(crate::error::AppError::new("data.no_rows", "the file of data has no rows"));
    }

    Ok(rows)
}

fn read_text(path: &Path, most: u64) -> Result<String, String> {
    let failed = |error: &dyn std::fmt::Display| format!("could not read {}: {error}", path.display());

    if crate::git::is_network(path) {
        return Err(failed(&"it is on another machine"));
    }

    let file = std::fs::File::open(path).map_err(|error| failed(&error))?;
    let mut text = String::new();

    if !file.metadata().is_ok_and(|meta| meta.is_file()) {
        return Err(failed(&"it is not a file"));
    }

    file.take(most + 1)
        .read_to_string(&mut text)
        .map_err(|error| failed(&error))?;

    if text.len() as u64 > most {
        return Err(failed(&"it is too large"));
    }

    Ok(text)
}

/// Reads a file of data the person named.
pub fn read_data(path: &Path) -> Result<Vec<Row>, crate::error::AppError> {
    read_rows(&path.to_string_lossy(), &read_text(path, DATA_BYTES)?)
}

/// Reads a file of data that something else named: only one inside the folder of the
/// collection, wherever a link in it leads.
pub fn read_data_inside(root: &Path, path: &Path) -> Result<Vec<Row>, crate::error::AppError> {
    let whole = root.join(path);
    let failed = |error: std::io::Error| format!("could not read {}: {error}", whole.display());

    // before anything is asked of it: looking at a file of another machine signs in there
    if crate::git::is_network(root) || crate::git::is_network(&whole) {
        return Err(crate::error::AppError::new(
            "files.network",
            format!("{} is on another machine", whole.display()),
        )
        .with("name", whole.display().to_string()));
    }

    let folder = root.canonicalize().map_err(failed)?;
    let found = whole.canonicalize().map_err(failed)?;

    if !found.starts_with(&folder) {
        return Err(format!(
            "{} is not in the folder of the collection: choose the file to use it",
            path.display()
        ).into());
    }

    read_data(&found)
}

/// A file of the collection, as the page gives it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AskedFile {
    pub name: String,
    pub path: String,
    /// Its text, as it is in the editor.
    pub text: String,
    /// Whether the person trusts what it runs and sends.
    pub trusted: bool,
}

/// The file of data of a run: its text when the person chose it, or its path from the
/// folder of the collection.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AskedData {
    pub name: String,
    pub text: Option<String>,
}

/// A run, as the page asks for it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Asked {
    /// The name the page gives this run, to cancel it by.
    pub id: String,
    pub name: String,
    /// The folder of the collection; empty when it has none.
    pub root: String,
    pub files: Vec<AskedFile>,
    /// The requests, in the order they go; every one when it says none.
    pub requests: Vec<Pick>,
    pub repeat: usize,
    pub pause_ms: u64,
    pub stop_on_failure: bool,
    pub data: Option<AskedData>,
    pub only: Option<Vec<Turn>>,
    pub with_answers: bool,
}

/// Every request of some files, in order.
fn all_of(sources: &[Source]) -> Vec<Pick> {
    sources
        .iter()
        .enumerate()
        .flat_map(|(file, source)| {
            (0..source.file.requests.len()).map(move |index| Pick { file, index })
        })
        .collect()
}

/// Refuses the files that run scripts or send files of this machine, when nobody said
/// they may.
fn check_trust<'a>(names: impl Iterator<Item = &'a str>) -> Result<(), String> {
    let names: Vec<&str> = names.collect();

    if names.is_empty() {
        return Ok(());
    }

    Err(format!(
        "these files have scripts or send files, and they are not trusted: {}",
        names.join(", ")
    ))
}

impl Asked {
    /// The plan of the run. Nothing is sent when one of its files is not trusted.
    pub fn plan(self) -> Result<Plan, crate::error::AppError> {
        let sources: Vec<Source> = self
            .files
            .iter()
            .map(|file| Source {
                name: file.name.clone(),
                path: file.path.clone(),
                folder: (!file.path.is_empty())
                    .then(|| Path::new(&file.path))
                    .and_then(Path::parent)
                    .map(Path::to_path_buf),
                file: http_file::parse(&file.text),
            })
            .collect();
        let picks = if self.requests.is_empty() {
            all_of(&sources)
        } else {
            self.requests
        };

        check_trust(
            self.files
                .iter()
                .zip(&sources)
                .enumerate()
                .filter(|(place, (file, source))| {
                    !file.trusted
                        && source.file.needs_trust()
                        && picks.iter().any(|pick| pick.file == *place)
                })
                .map(|(_, (file, _))| file.name.as_str()),
        )?;

        let rows = match &self.data {
            None => Vec::new(),
            Some(AskedData {
                name,
                text: Some(text),
            }) => read_rows(name, text)?,
            Some(_) if self.root.is_empty() => {
                return Err(crate::error::AppError::new(
                    "collection.no_folder",
                    "the collection has no folder to read the data from",
                ));
            }
            Some(data) => read_data_inside(Path::new(&self.root), Path::new(&data.name))?,
        };

        Ok(Plan {
            name: self.name,
            sources,
            picks,
            repeat: self.repeat,
            pause: Duration::from_millis(self.pause_ms.min(PAUSE)),
            stop_on_failure: self.stop_on_failure,
            rows,
            only: self.only,
            with_answers: self.with_answers,
            ..Plan::default()
        })
    }
}

/// What a run of the console is of: a file, or every `.http` file of a folder.
/// `is_trusted` says whether the ones of a folder may run scripts and send files.
pub fn sources_at(path: &Path, is_trusted: bool) -> Result<Vec<Source>, String> {
    let source = |name: String, path: &Path| -> Result<Source, String> {
        Ok(Source {
            name,
            path: path.to_string_lossy().into_owned(),
            folder: path.parent().map(Path::to_path_buf),
            file: http_file::parse(&read_text(path, FILE_BYTES)?),
        })
    };

    if !path.is_dir() {
        let name = path
            .file_name()
            .map_or_else(String::new, |name| name.to_string_lossy().into_owned());

        // one that is named by itself is one the person chose, as it always was
        return Ok(vec![source(name, path)?]);
    }

    let mut names: Vec<String> = crate::files::walk(path, FILES)?
        .into_iter()
        .filter(|name| {
            Path::new(name).extension().is_some_and(|extension| {
                extension.eq_ignore_ascii_case("http") || extension.eq_ignore_ascii_case("rest")
            })
        })
        .collect();

    names.sort_by_key(|name| name.to_lowercase());

    let sources = names
        .into_iter()
        .map(|name| {
            let whole = path.join(&name);

            source(name, &whole)
        })
        .collect::<Result<Vec<_>, _>>()?;

    if sources.is_empty() {
        return Err(format!("{} has no .http files", path.display()));
    }
    if !is_trusted {
        check_trust(
            sources
                .iter()
                .filter(|source| source.file.needs_trust())
                .map(|source| source.name.as_str()),
        )
        .map_err(|error| format!("{error}. Say --trust to run them"))?;
    }

    Ok(sources)
}

/// The requests a person named, in the order they did; every one when they named none.
pub fn picks_named(sources: &[Source], names: &[String]) -> Result<Vec<Pick>, String> {
    if names.is_empty() {
        return Ok(all_of(sources));
    }

    let mut picks = Vec::new();

    for name in names {
        let found: Vec<Pick> = sources
            .iter()
            .enumerate()
            .filter_map(|(file, source)| {
                http_run::find_request(&source.file, name)
                    .ok()
                    .map(|index| Pick { file, index })
            })
            .collect();

        if found.is_empty() {
            return Err(format!("there is no request called {name}"));
        }
        picks.extend(found);
    }

    Ok(picks)
}

/// What failed in a run before, out of the JSON it left, for it to be run again. A
/// request that is in another place of its file now is found by its name.
pub fn failed_in(report: &str, sources: &[Source]) -> Result<Vec<Turn>, String> {
    let report: Report =
        serde_json::from_str(report).map_err(|error| format!("it is not a report: {error}"))?;

    report
        .results
        .into_iter()
        .filter(|result| result.outcome == Outcome::Failed)
        .map(|TurnResult { turn, .. }| {
            let requests = sources
                .iter()
                .find(|source| source.name == turn.file)
                .map(|source| &source.file.requests)
                .ok_or_else(|| format!("{} is not there any more", turn.file))?;
            let is_there = requests
                .get(turn.index)
                .is_some_and(|request| request.name == turn.name);
            let index = if is_there {
                turn.index
            } else {
                requests
                    .iter()
                    .position(|request| request.name == turn.name)
                    .ok_or_else(|| format!("{} has no request called {}", turn.file, turn.name))?
            };

            Ok(Turn { index, ..turn })
        })
        .collect()
}

/// The report as JSON.
pub fn to_json(report: &Report) -> String {
    serde_json::to_string_pretty(report).unwrap_or_default()
}

/// A text inside XML, without the letters XML cannot have.
fn xml(text: &str) -> String {
    let mut out = String::with_capacity(text.len());

    for letter in text.chars() {
        match letter {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\n' => out.push_str("&#10;"),
            '\r' => out.push_str("&#13;"),
            '\t' => out.push_str("&#9;"),
            '\u{0}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}' => out.push('\u{fffd}'),
            letter => out.push(letter),
        }
    }

    out
}

fn seconds(millis: u64) -> String {
    format!("{}.{:03}", millis / 1000, millis % 1000)
}

/// What a turn is called where there is no other place to say when it went.
fn title(turn: &Turn) -> String {
    let mut out = turn.name.clone();

    if turn.row > 0 {
        let _ = write!(out, " [row {}]", turn.row);
    }
    if turn.iteration > 1 {
        let _ = write!(out, " [run {}]", turn.iteration);
    }

    out
}

/// The report as JUnit writes it: a suite for each request, with a case for the request
/// itself and one for each of its tests.
pub fn to_junit(report: &Report) -> String {
    let cases = |result: &TurnResult| 1 + result.tests.len();
    let failures = |result: &TurnResult| {
        usize::from(result.outcome == Outcome::Failed && result.error.is_some())
            + result.tests.iter().filter(|test| !test.passed).count()
    };
    let mut out = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
    // a `String` takes all it is given: writing in it does not fail
    let _ = writeln!(
        out,
        "<testsuites name=\"{}\" tests=\"{}\" failures=\"{}\" errors=\"0\" skipped=\"{}\" time=\"{}\">",
        xml(&report.name),
        report.results.iter().map(cases).sum::<usize>(),
        report.results.iter().map(failures).sum::<usize>(),
        report.skipped,
        seconds(report.elapsed_ms),
    );

    for result in &report.results {
        let class = xml(&result.turn.file);
        let time = seconds(result.elapsed_ms);
        let is_skipped = result.outcome == Outcome::Skipped;

        let _ = writeln!(
            out,
            "  <testsuite name=\"{class} › {}\" tests=\"{}\" failures=\"{}\" errors=\"0\" skipped=\"{}\" timestamp=\"{}\" time=\"{time}\">",
            xml(&title(&result.turn)),
            cases(result),
            failures(result),
            usize::from(is_skipped),
            xml(&report.started_at),
        );
        let _ = write!(
            out,
            "    <testcase classname=\"{class}\" name=\"{}\" time=\"{time}\"",
            xml(&format!("{} {}", result.method, result.url)),
        );

        match &result.error {
            Some(error) => {
                let _ = writeln!(
                    out,
                    ">\n      <{} message=\"{}\"/>\n    </testcase>",
                    if is_skipped { "skipped" } else { "failure" },
                    xml(error),
                );
            }
            None => out.push_str("/>\n"),
        }

        for test in &result.tests {
            let _ = write!(
                out,
                "    <testcase classname=\"{class}\" name=\"{}\" time=\"0\"",
                xml(&test.name),
            );

            if test.passed {
                out.push_str("/>\n");
            } else {
                let _ = writeln!(
                    out,
                    ">\n      <failure message=\"{}\"/>\n    </testcase>",
                    xml(&test.error),
                );
            }
        }

        out.push_str("  </testsuite>\n");
    }

    out.push_str("</testsuites>\n");

    out
}

/// How a report is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Format {
    Json,
    Junit,
}

/// Writes a report to be kept.
pub fn write_report(report: &Report, format: Format) -> String {
    match format {
        Format::Json => to_json(report),
        Format::Junit => to_junit(report),
    }
}

/// How a request went, in a line for a person to read.
pub fn line_of(result: &TurnResult) -> String {
    let mut out = format!(
        "{}  {}  {} ms  {} › {}",
        match result.outcome {
            Outcome::Passed => "passed ",
            Outcome::Failed => "FAILED ",
            Outcome::Skipped => "skipped",
        },
        result
            .status
            .map_or_else(|| "---".to_string(), |status| status.to_string()),
        result.elapsed_ms,
        result.turn.file,
        title(&result.turn),
    );

    if let Some(error) = &result.error {
        let _ = write!(out, "\n         {error}");
    }
    for test in result.tests.iter().filter(|test| !test.passed) {
        let _ = write!(out, "\n         {}: {}", test.name, test.error);
    }

    out
}

/// How a run went, in a line for a person to read.
pub fn summary(report: &Report) -> String {
    let left = report.total - report.results.len();
    let mut out = format!(
        "{} passed, {} failed, {} skipped of {} in {} s; {} of {} tests passed",
        report.passed,
        report.failed,
        report.skipped,
        report.total,
        seconds(report.elapsed_ms),
        report.tests_passed,
        report.tests_passed + report.tests_failed,
    );

    if left > 0 {
        let _ = write!(
            out,
            "; it was {}, with {left} left",
            if report.end == End::Cancelled {
                "cancelled"
            } else {
                "stopped at the first failure"
            }
        );
    }

    out
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::config::HttpEnvironment;
    use crate::vault::{MemoryStore, Secret};
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use tempfile::TempDir;

    const VALUE: &str = "vault-secret-value";

    pub(crate) type Seen = Arc<Mutex<Vec<String>>>;

    /// A server of this machine: `/login` gives a token for who asks, `/fail` answers
    /// 500, `/slow` never ends in time, and anything else says what it was asked.
    pub(crate) fn server() -> (String, Seen) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let seen: Seen = Arc::default();
        let heard = seen.clone();

        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let heard = heard.clone();

                std::thread::spawn(move || {
                    let mut reader = BufReader::new(stream.try_clone().unwrap());
                    let mut head = String::new();

                    loop {
                        let mut line = String::new();

                        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                            break;
                        }
                        head.push_str(&line);
                    }

                    let path = head.split(' ').nth(1).unwrap_or_default().to_string();

                    heard.lock().push(head.clone());
                    if path.starts_with("/slow") {
                        std::thread::sleep(Duration::from_secs(20));
                    }

                    let status = if path.starts_with("/fail") {
                        "500 Internal Server Error"
                    } else if path.starts_with("/missing") {
                        "404 Not Found"
                    } else {
                        "200 OK"
                    };
                    let text = match path.strip_prefix("/login?user=") {
                        Some(user) => format!(r#"{{"token":"token-of-{user}-0123456789"}}"#),
                        None => serde_json::json!({ "asked": head }).to_string(),
                    };

                    write!(
                        stream,
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                        text.len()
                    )
                    .ok();
                });
            }
        });

        (format!("http://{address}"), seen)
    }

    pub(crate) struct Bench {
        dir: TempDir,
        pub(crate) around: Around,
    }

    impl Bench {
        pub(crate) fn new(site: &str) -> Self {
            let dir = TempDir::new().unwrap();
            let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());

            vault
                .save(
                    Secret {
                        name: "KEY".into(),
                        allowed_hosts: vec!["127.0.0.1".into()],
                        ..Secret::default()
                    },
                    Some(VALUE),
                )
                .unwrap();

            Self {
                dir,
                around: Around {
                    http: Arc::new(HttpConfig {
                        environments: vec![HttpEnvironment {
                            name: "qa".into(),
                            variables: BTreeMap::from([("site".into(), site.into())]),
                            ..HttpEnvironment::default()
                        }],
                        active_environment: "qa".into(),
                        ..HttpConfig::default()
                    }),
                    vault: Arc::new(vault),
                    session: Arc::default(),
                },
            }
        }

        fn run(&self, plan: &Plan) -> Report {
            run(plan, &self.around, &Arc::default(), |_| {}).unwrap()
        }
    }

    pub(crate) fn plan(files: &[(&str, &str)]) -> Plan {
        let sources: Vec<Source> = files
            .iter()
            .map(|(name, text)| Source {
                name: (*name).into(),
                path: (*name).into(),
                folder: None,
                file: http_file::parse(text),
            })
            .collect();

        Plan {
            name: "demo".into(),
            picks: all_of(&sources),
            sources,
            ..Plan::default()
        }
    }

    fn paths(seen: &Seen) -> Vec<String> {
        seen.lock()
            .iter()
            .map(|head| head.split(' ').nth(1).unwrap_or_default().to_string())
            .collect()
    }

    const USERS: &str = "### Log in
# @name login
# @save TOKEN = $.token secret 127.0.0.1
GET {{site}}/login?user={{user}}

### Mine
# @depends login
GET {{site}}/mine
Authorization: Bearer {{secret:TOKEN}}
";

    #[test]
    fn requests_go_in_the_order_they_were_picked_as_many_times_as_asked() {
        let (site, seen) = server();
        let bench = Bench::new(&site);
        let mut plan = plan(&[
            ("a.http", "GET {{site}}/a1\n###\nGET {{site}}/a2"),
            ("b.http", "GET {{site}}/b1"),
        ]);

        plan.picks = vec![
            Pick { file: 1, index: 0 },
            Pick { file: 0, index: 1 },
            Pick { file: 0, index: 0 },
        ];
        plan.repeat = 2;

        let mut told = Vec::new();
        let report = run(&plan, &bench.around, &Arc::default(), |event| {
            told.push(match event {
                Event::Started { total } => format!("of {total}"),
                Event::Running { position, .. } => format!("{position}?"),
                Event::Finished {
                    position, steps, ..
                } => {
                    assert!(steps.is_none());
                    format!("{position}!")
                }
            });
        })
        .unwrap();

        assert_eq!(paths(&seen), ["/b1", "/a2", "/a1", "/b1", "/a2", "/a1"]);
        assert_eq!((report.total, report.passed, report.failed), (6, 6, 0));
        assert_eq!(report.results[5].turn.iteration, 2);
        assert_eq!(report.end, End::Done);
        assert_eq!(told[..5], ["of 6", "0?", "0!", "1?", "1!"]);
    }

    #[test]
    fn each_row_has_its_own_values_and_its_own_token() {
        let (site, seen) = server();
        let bench = Bench::new(&site);
        let mut plan = plan(&[("users.http", USERS)]);

        // only the one that depends on the other: it must not go with the token of a row before
        plan.picks = vec![Pick { file: 0, index: 1 }];
        plan.rows = read_rows("rows.csv", "user\nana\nluis\n").unwrap();
        plan.repeat = 2;

        let report = bench.run(&plan);
        let sent: Vec<String> = seen
            .lock()
            .iter()
            .filter_map(|head| Some(head.split_once("Bearer ")?.1.lines().next()?.to_string()))
            .collect();

        assert_eq!(
            sent,
            [
                "token-of-ana-0123456789",
                "token-of-luis-0123456789",
                "token-of-ana-0123456789",
                "token-of-luis-0123456789"
            ]
        );
        assert_eq!(report.passed, 4, "{report:?}");
        assert_eq!(report.results[1].turn.row, 2);
        assert_eq!(report.results[1].depends, ["Log in"]);
    }

    #[test]
    fn it_stops_at_the_first_failure_and_runs_again_only_what_failed() {
        let (site, seen) = server();
        let bench = Bench::new(&site);
        let mut plan = plan(&[(
            "a.http",
            "### one\nGET {{site}}/one\n### two\nGET {{site}}/fail/{{n}}\n### three\nGET {{site}}/three",
        )]);

        plan.rows = read_rows("n.json", r#"[{"n":1},{"n":2}]"#).unwrap();

        let all = bench.run(&plan);

        assert_eq!((all.passed, all.failed), (4, 2));
        assert_eq!(all.results[1].error.as_deref(), Some("it answered 500"));

        plan.stop_on_failure = true;

        let stopped = bench.run(&plan);

        assert_eq!(stopped.end, End::Stopped);
        assert_eq!((stopped.total, stopped.results.len()), (6, 2));
        assert!(summary(&stopped).contains("4 left"));

        // out of the JSON it left, even with the requests in another order
        plan.stop_on_failure = false;
        plan.sources[0].file.requests.swap(0, 1);
        plan.only = Some(failed_in(&to_json(&all), &plan.sources).unwrap());
        seen.lock().clear();

        let again = bench.run(&plan);

        assert_eq!(paths(&seen), ["/fail/1", "/fail/2"]);
        assert_eq!(again.total, 2);
        assert_eq!(again.results[1].turn.row, 2);

        plan.sources[0].file.requests[0].name = "other".into();
        assert!(failed_in(&to_json(&all), &plan.sources)
            .unwrap_err()
            .contains("two"));
    }

    #[test]
    fn the_tests_of_a_request_decide_over_its_status() {
        let (site, _) = server();
        let bench = Bench::new(&site);
        let report = bench.run(&plan(&[(
            "a.http",
            "### gone
GET {{site}}/missing

> {%
pm.test('is gone', () => pm.response.to.have.status(404));
%}
### after
# @depends wrong
GET {{site}}/y
### wrong
# @name wrong
GET {{site}}/x

> {%
pm.test('is <made>', () => pm.response.to.have.status(201));
%}
### broken
# @depends lost
GET {{site}}/y
### none
# @depends bad
GET {{site}}/y
### bad
GET {{site}}/fail
",
        )]));
        let outcomes: Vec<Outcome> = report.results.iter().map(|one| one.outcome).collect();

        assert_eq!(
            outcomes,
            [
                Outcome::Passed,
                Outcome::Failed,
                Outcome::Failed,
                Outcome::Failed,
                Outcome::Failed,
                Outcome::Failed
            ]
        );
        // what it depends on failed its test: it is told where it matters
        assert_eq!(report.results[1].tests[0].name, "wrong: is <made>");
        assert!(report.results[3].error.as_ref().unwrap().contains("lost"));
        assert_eq!(
            report.results[4].error.as_deref(),
            Some("it depends on bad, which answered 500")
        );
        assert_eq!((report.tests_passed, report.tests_failed), (1, 2));

        let junit = to_junit(&report);

        assert!(junit.contains(r#"tests="9" failures="5""#), "{junit}");
        assert!(junit.contains(r#"name="is &lt;made&gt;""#), "{junit}");
        assert!(!junit.contains("<made>"));
    }

    #[test]
    fn no_secret_and_no_body_is_in_what_is_kept() {
        let (site, seen) = server();
        let bench = Bench::new(&site);
        let mut plan = plan(&[(
            "a.http",
            "### one
GET {{site}}/echo?key={{secret:KEY}}
X-Key: {{secret:KEY}}

> {%
pm.test('said ' + pm.response.text(), () => pm.expect(pm.response.text()).to.equal('BODY-OF-A-TEST'));
%}
### two
GET {{site}}/plain-body-mark/{{secret:KEY}}
### token
# @name token
# @save GOT = $.token secret 127.0.0.1
GET {{site}}/login?user=ana
### last
GET {{site}}/last?t={{secret:GOT}}
",
        )]);

        plan.with_answers = true;

        let mut live = String::new();
        let report = run(&plan, &bench.around, &Arc::default(), |event| {
            live.push_str(&serde_json::to_string(&event).unwrap());
        })
        .unwrap();

        assert!(seen.lock()[0].contains(VALUE));
        assert!(seen.lock()[3].contains("token-of-ana"));

        for told in [to_json(&report), to_junit(&report), live.clone()] {
            assert!(!told.contains(VALUE), "{told}");
            assert!(!told.contains("token-of-ana"), "{told}");
            assert!(told.contains("[secret:KEY]"), "{told}");
        }
        // the answer is told while it runs, when it was asked for, and never kept
        assert!(live.contains("asked"));
        assert!(!serde_json::to_string(&report.results[1]).unwrap().contains("asked"));
        // and what is kept reads as it was
        assert_eq!(
            serde_json::from_str::<Report>(&to_json(&report)).unwrap(),
            report
        );
    }

    #[test]
    fn a_secret_that_was_got_later_is_taken_out_of_what_was_told_before() {
        let mut report = Report {
            results: vec![TurnResult {
                url: "http://x/abcdefgh".into(),
                error: Some("no abcdefgh".into()),
                problem: Some(crate::error::Problem {
                    code: "http.script_failed".into(),
                    args: [("name".to_string(), "abcdefgh".to_string())].into(),
                    detail: "no abcdefgh".into(),
                }),
                tests: vec![Test {
                    name: "abcdefgh".into(),
                    ..Test::default()
                }],
                ..TurnResult::default()
            }],
            ..Report::default()
        };

        hide(&mut report, &[("abcdefgh".into(), "[secret:A]".into())]);
        assert!(!to_json(&report).contains("abcdefgh"));
        // its code is kept, and a report of before, with none, is read as ever
        assert!(to_json(&report).contains("http.script_failed"));
        assert_eq!(
            serde_json::from_str::<TurnResult>(r#"{"error":"no"}"#)
                .unwrap()
                .problem,
            None
        );
    }

    #[test]
    fn it_is_cancelled_while_it_waits_for_an_answer_and_while_it_pauses() {
        let (site, seen) = server();
        let bench = Bench::new(&site);

        for (text, pause) in [
            ("GET {{site}}/slow\n###\nGET {{site}}/never", 0),
            ("GET {{site}}/quick\n###\nGET {{site}}/never", 20),
        ] {
            let mut plan = plan(&[("a.http", text)]);
            let is_cancelled = Arc::new(AtomicBool::new(false));
            let mark = is_cancelled.clone();
            let started = Instant::now();

            plan.pause = Duration::from_secs(pause);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(300));
                mark.store(true, Ordering::Relaxed);
            });

            let report = run(&plan, &bench.around, &is_cancelled, |_| {}).unwrap();

            assert_eq!(report.end, End::Cancelled);
            assert_eq!(report.results.len(), usize::from(pause > 0));
            assert!(started.elapsed() < Duration::from_secs(10));
        }

        assert!(!paths(&seen).contains(&"/never".to_string()));
    }

    #[test]
    fn what_holds_a_connection_open_is_left_out() {
        let bench = Bench::new("http://127.0.0.1:1");
        let mut plan = plan(&[("a.http", "GET http://127.0.0.1:1/x")]);

        plan.sources[0].file.requests[0].method = "WEBSOCKET".into();

        let report = bench.run(&plan);

        assert_eq!((report.skipped, report.failed), (1, 0));
        assert!(to_junit(&report).contains("<skipped message="));
    }

    #[test]
    fn what_cannot_be_run_is_said_before_anything_is_sent() {
        let (site, seen) = server();
        let bench = Bench::new(&site);
        let say = |plan: &Plan| run(plan, &bench.around, &Arc::default(), |_| {}).unwrap_err();
        let mut asked = plan(&[("a.http", "GET {{site}}/x")]);

        asked.repeat = REQUESTS + 1;
        assert!(say(&asked).detail.contains("at most"));
        asked.repeat = usize::MAX;
        assert!(say(&asked).detail.contains("at most"));
        asked.repeat = 1;
        asked.picks[0].index = 4;
        assert!(say(&asked).detail.contains("no such request"));
        asked.picks.clear();
        assert!(say(&asked).detail.contains("nothing to run"));

        let mut asked = plan(&[("a.http", "GET {{site}}/x")]);

        asked.environment = Some("prod".into());
        assert!(say(&asked).detail.contains("no environment `prod`"));
        assert!(seen.lock().is_empty());
    }

    #[test]
    fn a_file_that_is_not_trusted_runs_nothing() {
        let asked = |trusted: bool, requests: Vec<Pick>| Asked {
            files: vec![
                AskedFile {
                    name: "plain.http".into(),
                    text: "GET http://127.0.0.1/x".into(),
                    ..AskedFile::default()
                },
                AskedFile {
                    name: "scripts.http".into(),
                    text: "< {% a() %}\nGET http://127.0.0.1/x".into(),
                    trusted,
                    ..AskedFile::default()
                },
            ],
            requests,
            ..Asked::default()
        };

        let error = asked(false, Vec::new()).plan().unwrap_err();

        assert!(error.detail.contains("scripts.http") && !error.detail.contains("plain.http"));
        assert!(asked(true, Vec::new()).plan().is_ok());
        // one that is not run asks for nothing
        assert!(asked(false, vec![Pick { file: 0, index: 0 }]).plan().is_ok());
    }

    #[test]
    fn a_folder_is_run_whole_once_its_scripts_are_trusted() {
        let (site, seen) = server();
        let bench = Bench::new(&site);
        let root = bench.dir.path().join("api");

        std::fs::create_dir_all(root.join("b")).unwrap();
        std::fs::create_dir_all(root.join("node_modules")).unwrap();
        std::fs::write(root.join("b/two.rest"), "GET {{site}}/two").unwrap();
        std::fs::write(root.join("a.http"), "GET {{site}}/one").unwrap();
        std::fs::write(root.join("node_modules/x.http"), "GET {{site}}/no").unwrap();
        std::fs::write(root.join("notes.txt"), "GET {{site}}/no").unwrap();

        let sources = sources_at(&root, false).unwrap();
        let names: Vec<&str> = sources.iter().map(|one| one.name.as_str()).collect();

        assert_eq!(names, ["a.http", "b/two.rest"]);
        bench.run(&Plan {
            picks: picks_named(&sources, &[]).unwrap(),
            sources: sources.clone(),
            ..Plan::default()
        });
        assert_eq!(paths(&seen), ["/one", "/two"]);
        assert!(picks_named(&sources, &["nope".into()]).is_err());

        std::fs::write(root.join("c.http"), "POST {{site}}/x\n\n< ../secret.txt").unwrap();

        let error = sources_at(&root, false).unwrap_err();

        assert!(error.contains("c.http") && error.contains("--trust"), "{error}");
        assert_eq!(sources_at(&root, true).unwrap().len(), 3);
        // one that is named by itself is one the person chose
        assert_eq!(sources_at(&root.join("c.http"), false).unwrap().len(), 1);
    }

    #[test]
    fn data_is_read_from_the_folder_of_the_collection_only() {
        let dir = TempDir::new().unwrap();
        let root = dir.path().join("api");

        std::fs::create_dir_all(root.join("data")).unwrap();
        std::fs::write(root.join("data/rows.csv"), "a\n1\n").unwrap();
        std::fs::write(dir.path().join("outside.csv"), "a\n1\n").unwrap();

        assert_eq!(
            read_data_inside(&root, Path::new("data/rows.csv")).unwrap()[0]["a"],
            "1"
        );
        assert!(read_data_inside(&root, Path::new("../outside.csv"))
            .unwrap_err()
            .detail.contains("not in the folder"));
        assert!(read_data_inside(&root, &dir.path().join("outside.csv")).is_err());
        assert!(read_data_inside(&root, Path::new("//server/share/rows.csv")).is_err());
        assert!(read_data_inside(&root, Path::new("data")).is_err());

        let asked = |root: &str, text: Option<&str>| Asked {
            root: root.into(),
            files: vec![AskedFile {
                text: "GET http://x".into(),
                ..AskedFile::default()
            }],
            data: Some(AskedData {
                name: "../outside.csv".into(),
                text: text.map(String::from),
            }),
            ..Asked::default()
        };

        assert!(asked(&root.to_string_lossy(), None).plan().is_err());
        assert!(asked("", None).plan().is_err());
        // the text of one the person chose is taken as it is
        assert_eq!(asked("", Some("a\n1\n2")).plan().unwrap().rows.len(), 2);
    }

    #[test]
    fn data_with_columns_is_read_as_the_programs_that_write_it_do() {
        let rows = read_rows(
            "x.csv",
            "\u{feff}name,note,empty\r\n\"Pérez, Ana\",\"she said \"\"hi\"\"\nand left\",\r\n\r\nLuis,x\r\n",
        )
        .unwrap();

        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["name"], "Pérez, Ana");
        assert_eq!(rows[0]["note"], "she said \"hi\"\nand left");
        assert_eq!(rows[0]["empty"], "");
        assert_eq!(rows[1]["empty"], "");
        // a spreadsheet of this country writes `;`, and a comma is of a number
        assert_eq!(read_rows("x.csv", "a;b\n1,5;2").unwrap()[0]["a"], "1,5");
        assert_eq!(read_rows("x.tsv", "a\tb\n1\t2").unwrap()[0]["b"], "2");

        for (wrong, why) in [
            ("a,b\n1,2,3", "3 values"),
            ("a,a\n1,2", "two columns"),
            ("a,\n1,2", "no name"),
            ("a\n\"open", "never closed"),
            ("a\n{{secret:KEY}}", "row 1"),
            ("secret:KEY\nx", "not a name"),
            ("a\n", "no rows"),
            ("", "no rows"),
        ] {
            let said = read_rows("x.csv", wrong).unwrap_err();

            assert!(said.detail.contains(why), "{wrong:?} gave {said}");
        }

        let long = format!("a\n{}", "1\n".repeat(ROWS + 1));

        assert!(read_rows("x.csv", &long).unwrap_err().detail.contains("at most"));
    }

    #[test]
    fn data_as_json_is_a_list_of_objects() {
        let rows = read_rows(
            "x.JSON",
            r#"[{"id":12345678901234567890,"on":true,"none":null,"in":{"a":[1]}}]"#,
        )
        .unwrap();

        assert_eq!(rows[0]["id"], "12345678901234567890");
        assert_eq!(rows[0]["on"], "true");
        assert_eq!(rows[0]["none"], "");
        assert_eq!(rows[0]["in"], r#"{"a":[1]}"#);

        for wrong in ["{}", "[1]", "[", "[]", r#"[{"a":"{{secret:KEY}}"}]"#] {
            assert!(read_rows("x.json", wrong).is_err(), "{wrong}");
        }
        // one that is too deep is told, and does not take the program with it
        assert!(read_rows("x.json", &"[".repeat(1_000_000)).is_err());
    }

    #[test]
    fn a_report_for_a_pipeline_has_no_letter_xml_cannot_have() {
        assert_eq!(xml("a\u{0}<b>&\"\n\u{1b}"), "a\u{fffd}&lt;b&gt;&amp;&quot;&#10;\u{fffd}");
    }
}
