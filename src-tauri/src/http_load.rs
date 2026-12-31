//! Tries how a server holds: the requests of a run, asked again and again by several at
//! once, for some time. Each one goes as it does alone (`http_collection`): through the
//! broker, with its secrets and what it depends on.
//!
//! It is made to try one's own server, and it is kept small on purpose: it never has more
//! than `MOST_USERS` at once, never lasts more than `MOST_SECONDS`, and stops at
//! `MOST_REQUESTS`. What it tells has numbers only: no address, no body, no words of an
//! error, so that no secret can be in it.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::RecvTimeoutError;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::http_collection::{self, Around, Outcome, Pick, Plan, Source, Turn, TurnResult};
use crate::http_run;

/// The most that ask at once.
pub const MOST_USERS: usize = 100;

/// The longest a try lasts, in seconds.
pub const MOST_SECONDS: u64 = 600;

/// The most requests of a try: it ends there, however long it was to last.
pub const MOST_REQUESTS: usize = 200_000;

/// How long the requests that are still out are waited for, once the time is over.
const GRACE: Duration = Duration::from_secs(5);

/// How often one that has nothing to do, and the one that counts, look again.
const LOOK: Duration = Duration::from_millis(50);

/// The steps a try of stress climbs in, each with more than the one before.
const STEPS: u64 = 5;

/// What kind of try it is: how many ask as the time goes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// One alone, for a short while: whether it answers at all.
    #[default]
    Smoke,
    /// They come in little by little, and stay: how it does with what is expected.
    Load,
    /// More and more, step by step: where it starts to fail.
    Stress,
    /// A few, then all at once for a while, then a few again: how it takes a rush.
    Spike,
}

/// How a try goes: who asks, and when.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Shape {
    pub kind: Kind,
    /// The most that ask at once.
    pub users: usize,
    pub lasts: Duration,
    /// How long they take to all be there, in a try of load.
    pub ramp: Duration,
}

impl Shape {
    /// A shape that is within what a try may be.
    pub fn new(kind: Kind, users: usize, seconds: u64, ramp_seconds: u64) -> Result<Self, AppError> {
        if users == 0 || users > MOST_USERS {
            return Err(AppError::new(
                "load.users",
                format!("a try has from 1 to {MOST_USERS} at once"),
            )
            .with("most", MOST_USERS.to_string()));
        }
        if seconds == 0 || seconds > MOST_SECONDS {
            return Err(AppError::new(
                "load.seconds",
                format!("a try lasts from 1 to {MOST_SECONDS} seconds"),
            )
            .with("most", MOST_SECONDS.to_string()));
        }

        Ok(Self {
            kind,
            // one alone is what a try of smoke is
            users: if kind == Kind::Smoke { 1 } else { users },
            lasts: Duration::from_secs(seconds),
            ramp: Duration::from_secs(ramp_seconds.min(seconds)),
        })
    }

    /// How many ask at a moment of the try.
    pub fn users_at(&self, elapsed: Duration) -> usize {
        let (at, lasts) = (elapsed.as_millis(), self.lasts.as_millis().max(1));
        let users = self.users as u128;
        let asking = match self.kind {
            Kind::Smoke => 1,
            Kind::Load => {
                let ramp = self.ramp.as_millis();

                if at >= ramp {
                    users
                } else {
                    // the first is there from the start
                    (users * at).div_ceil(ramp).max(1)
                }
            }
            Kind::Stress => {
                let step = (at * u128::from(STEPS) / lasts).min(u128::from(STEPS) - 1) + 1;

                (users * step).div_ceil(u128::from(STEPS))
            }
            Kind::Spike => {
                if (lasts / 3..lasts * 2 / 3).contains(&at) {
                    users
                } else {
                    (users / 10).max(1)
                }
            }
        };

        usize::try_from(asking).unwrap_or(self.users).min(self.users)
    }
}

/// A try, as the page asks for it: a run, and how it is tried.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Asked {
    #[serde(flatten)]
    pub run: http_collection::Asked,
    pub kind: Kind,
    pub users: usize,
    pub seconds: u64,
    pub ramp_seconds: u64,
}

impl Asked {
    /// The name the page gives this try, to cancel it by.
    pub fn id(&self) -> &str {
        &self.run.id
    }

    /// What to run, and how.
    pub fn plan(self) -> Result<(Plan, Shape), AppError> {
        let shape = Shape::new(self.kind, self.users, self.seconds, self.ramp_seconds)?;

        Ok((self.run.plan()?, shape))
    }
}

/// How a second of a try went.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Second {
    /// Which second it is, from zero.
    pub second: u64,
    /// How many were asking.
    pub users: usize,
    /// How many answers came in it, failed ones too.
    pub done: usize,
    pub failed: usize,
    /// How long they took, in the middle; zero when none came.
    pub median_ms: u64,
    pub p95_ms: u64,
}

/// Why a try ended.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum End {
    /// Its time was over.
    #[default]
    Done,
    Cancelled,
    /// It reached the most requests a try sends.
    Limit,
}

/// How a try went: numbers only.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Report {
    pub kind: Kind,
    pub users: usize,
    /// How long it was to last.
    pub seconds: u64,
    pub elapsed_ms: u64,
    pub end: End,
    /// How many answers came, failed ones too.
    pub done: usize,
    pub failed: usize,
    /// How many came each second, over the whole try.
    pub per_second: f64,
    pub min_ms: u64,
    pub mean_ms: u64,
    pub median_ms: u64,
    pub p90_ms: u64,
    pub p95_ms: u64,
    pub p99_ms: u64,
    pub max_ms: u64,
    /// How many answers came with each status; `none` is no answer at all.
    pub statuses: BTreeMap<String, usize>,
    /// How many failed for each reason: the code of the trouble, or `tests`, or `status`.
    pub problems: BTreeMap<String, usize>,
    pub seconds_told: Vec<Second>,
}

/// What a try tells while it goes.
#[derive(Debug, Clone, Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum Event {
    Started,
    /// A second is over.
    Tick {
        second: Second,
        done: usize,
        failed: usize,
    },
}

/// How a request of a try went: what is counted of it.
struct Sample {
    at: Duration,
    elapsed_ms: u64,
    status: Option<u16>,
    /// Why it failed: the code of the trouble, `tests` or `status`.
    problem: Option<String>,
}

/// The value under which a share of them are, of some that are in order.
fn percentile(sorted: &[u64], share: usize) -> u64 {
    if sorted.is_empty() {
        return 0;
    }

    let rank = (sorted.len() * share).div_ceil(100).max(1);

    sorted[rank.min(sorted.len()) - 1]
}

/// What is counted of how a request went.
fn sample(at: Duration, result: &TurnResult) -> Sample {
    let problem = (result.outcome == Outcome::Failed).then(|| {
        match &result.problem {
            Some(problem) => problem.code.clone(),
            None if result.tests.iter().any(|test| !test.passed) => "tests".into(),
            None => "status".into(),
        }
    });

    Sample {
        at,
        elapsed_ms: result.elapsed_ms,
        status: result.status,
        problem,
    }
}

/// What one of them does: while it is its turn to ask, it goes over the requests of the
/// run, again and again.
#[allow(clippy::too_many_arguments)]
fn ask(
    place: usize,
    shape: Shape,
    plan: &Plan,
    sources: &[Arc<Source>],
    turns: &[(Turn, Pick)],
    around: &Around,
    started: Instant,
    halt: &Arc<AtomicBool>,
    sent: &AtomicUsize,
    tell: &std::sync::mpsc::Sender<Sample>,
) {
    let is_over = || halt.load(Ordering::Relaxed) || started.elapsed() >= shape.lasts;

    while !is_over() {
        if place >= shape.users_at(started.elapsed()) {
            std::thread::sleep(LOOK);
            continue;
        }

        for (turn, pick) in turns {
            if is_over() || sent.fetch_add(1, Ordering::Relaxed) >= MOST_REQUESTS {
                return;
            }

            let source = &sources[pick.file];
            let call = http_run::Call {
                file: source.path.clone(),
                folder: source.folder.clone(),
                index: pick.index,
                environment: plan.environment.clone(),
                variables: plan.variables.clone(),
                fresh: false,
            };
            let Some(went) = http_collection::send(source, call, around, halt) else {
                return;
            };
            let result = http_collection::judge(turn.clone(), source, &went);

            if tell.send(sample(started.elapsed(), &result)).is_err() {
                return;
            }
        }
    }
}

/// What came in a second, counted.
fn second_of(second: u64, shape: Shape, times: &mut [u64], failed: usize) -> Second {
    times.sort_unstable();

    Second {
        second,
        users: shape.users_at(Duration::from_secs(second)),
        done: times.len(),
        failed,
        median_ms: percentile(times, 50),
        p95_ms: percentile(times, 95),
    }
}

/// Tries a server with the requests of a plan and gives how it went. It is told second by
/// second with `tell`. When it is cancelled it gives what it had until then.
pub fn run(
    plan: &Plan,
    shape: Shape,
    around: &Around,
    is_cancelled: &Arc<AtomicBool>,
    mut tell: impl FnMut(Event),
) -> Result<Report, AppError> {
    // what is not sent by a run (a socket, a call of gRPC) is left out
    let turns: Arc<Vec<(Turn, Pick)>> = Arc::new(
        http_collection::turns(plan)?
            .into_iter()
            .filter(|(_, pick)| {
                http_collection::METHODS
                    .contains(&plan.sources[pick.file].file.requests[pick.index].method.as_str())
            })
            .collect(),
    );

    if turns.is_empty() {
        return Err(AppError::new("collection.empty", "there is nothing to run"));
    }
    // an environment that is not there is told once, not by every request
    around.http.variables(plan.environment.as_deref())?;

    let sources: Arc<Vec<Arc<Source>>> =
        Arc::new(plan.sources.iter().cloned().map(Arc::new).collect());
    let plan = Arc::new(plan.clone());
    let (halt, sent) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicUsize::new(0)));
    let (told, heard) = std::sync::mpsc::channel();
    let started = Instant::now();

    tell(Event::Started);

    for place in 0..shape.users {
        let (plan, sources, turns, around) =
            (plan.clone(), sources.clone(), turns.clone(), around.clone());
        let (halt, sent, told) = (halt.clone(), sent.clone(), told.clone());

        std::thread::spawn(move || {
            ask(
                place, shape, &plan, &sources, &turns, &around, started, &halt, &sent, &told,
            );
        });
    }
    // only the ones that ask hold it now: when they are all gone, nothing more comes
    drop(told);

    let mut report = Report {
        kind: shape.kind,
        users: shape.users,
        seconds: shape.lasts.as_secs(),
        ..Report::default()
    };
    let mut times: Vec<u64> = Vec::new();
    let (mut now, mut now_times, mut now_failed) = (0_u64, Vec::new(), 0_usize);

    loop {
        let came = heard.recv_timeout(LOOK);
        let elapsed = started.elapsed();

        if is_cancelled.load(Ordering::Relaxed) && !halt.swap(true, Ordering::Relaxed) {
            report.end = End::Cancelled;
        }
        // the ones still out when the time is over are waited for a little, not for ever
        if elapsed >= shape.lasts + GRACE {
            halt.store(true, Ordering::Relaxed);
        }

        let second = match &came {
            Ok(sample) => sample.at.as_secs(),
            Err(_) => elapsed.as_secs(),
        };

        // the seconds that are over are told, the ones nothing came in too
        while now < second.min(shape.lasts.as_secs()) {
            let one = second_of(now, shape, &mut now_times, now_failed);

            tell(Event::Tick {
                second: one.clone(),
                done: report.done,
                failed: report.failed,
            });
            report.seconds_told.push(one);
            (now, now_failed) = (now + 1, 0);
            now_times.clear();
        }

        match came {
            Ok(sample) => {
                report.done += 1;
                times.push(sample.elapsed_ms);
                now_times.push(sample.elapsed_ms);
                *report
                    .statuses
                    .entry(sample.status.map_or("none".into(), |status| status.to_string()))
                    .or_default() += 1;

                if let Some(problem) = sample.problem {
                    report.failed += 1;
                    now_failed += 1;
                    *report.problems.entry(problem).or_default() += 1;
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }

    if !now_times.is_empty() {
        report
            .seconds_told
            .push(second_of(now, shape, &mut now_times, now_failed));
    }
    if report.end == End::Done && sent.load(Ordering::Relaxed) >= MOST_REQUESTS {
        report.end = End::Limit;
    }

    times.sort_unstable();
    report.elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    report.per_second = if report.elapsed_ms == 0 {
        0.0
    } else {
        #[allow(clippy::cast_precision_loss)]
        let per_second = report.done as f64 * 1000.0 / report.elapsed_ms as f64;

        (per_second * 10.0).round() / 10.0
    };
    report.min_ms = times.first().copied().unwrap_or(0);
    report.max_ms = times.last().copied().unwrap_or(0);
    report.mean_ms = times
        .iter()
        .sum::<u64>()
        .checked_div(times.len() as u64)
        .unwrap_or(0);
    report.median_ms = percentile(&times, 50);
    report.p90_ms = percentile(&times, 90);
    report.p95_ms = percentile(&times, 95);
    report.p99_ms = percentile(&times, 99);

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http_collection::tests::{plan, server, Bench};

    fn shape(kind: Kind, users: usize, seconds: u64, ramp: u64) -> Shape {
        Shape::new(kind, users, seconds, ramp).unwrap()
    }

    fn at(shape: Shape, seconds: u64) -> usize {
        shape.users_at(Duration::from_secs(seconds))
    }

    #[test]
    fn a_try_is_kept_within_what_it_may_be() {
        for (users, seconds, code) in [
            (0, 10, "load.users"),
            (MOST_USERS + 1, 10, "load.users"),
            (5, 0, "load.seconds"),
            (5, MOST_SECONDS + 1, "load.seconds"),
        ] {
            let error = Shape::new(Kind::Load, users, seconds, 0).unwrap_err();

            assert_eq!(error.code, code, "{users} for {seconds} s");
        }

        assert!(Shape::new(Kind::Load, MOST_USERS, MOST_SECONDS, 0).is_ok());
        // one alone is what a try of smoke is, whatever it was asked with
        assert_eq!(shape(Kind::Smoke, 40, 10, 0).users, 1);
    }

    #[test]
    fn each_kind_of_try_has_its_own_who_asks_and_when() {
        let load = shape(Kind::Load, 10, 60, 20);

        assert_eq!(
            [0, 10, 20, 59].map(|second| at(load, second)),
            [1, 5, 10, 10]
        );
        // with no time to come in, they are all there from the start
        assert_eq!(at(shape(Kind::Load, 10, 60, 0), 0), 10);

        let stress = shape(Kind::Stress, 10, 50, 0);

        assert_eq!(
            [0, 9, 10, 25, 49, 50].map(|second| at(stress, second)),
            [2, 2, 4, 6, 10, 10]
        );

        let spike = shape(Kind::Spike, 30, 30, 0);

        assert_eq!(
            [0, 9, 10, 19, 20, 29].map(|second| at(spike, second)),
            [3, 3, 30, 30, 3, 3]
        );
        // a few is never none
        assert_eq!(at(shape(Kind::Spike, 4, 30, 0), 0), 1);
        assert_eq!(at(shape(Kind::Smoke, 1, 5, 0), 3), 1);
    }

    #[test]
    fn the_value_under_which_a_share_are_is_one_of_them() {
        let times: Vec<u64> = (1..=100).collect();

        assert_eq!(percentile(&times, 50), 50);
        assert_eq!(percentile(&times, 95), 95);
        assert_eq!(percentile(&times, 99), 99);
        assert_eq!(percentile(&[7], 95), 7);
        assert_eq!(percentile(&[3, 9], 50), 3);
        assert_eq!(percentile(&[], 50), 0);
    }

    #[test]
    fn a_try_asks_with_several_at_once_and_tells_how_it_went_in_numbers_only() {
        let (site, seen) = server();
        let bench = Bench::new(&site);
        let plan = plan(&[(
            "a.http",
            "### ok\nGET {{site}}/ok\nX-Key: {{secret:KEY}}\n\n### gone\nGET {{site}}/fail\n",
        )]);
        let mut ticks = 0;
        let report = run(
            &plan,
            shape(Kind::Load, 3, 1, 0),
            &bench.around,
            &Arc::default(),
            |event| {
                if matches!(event, Event::Tick { .. }) {
                    ticks += 1;
                }
            },
        )
        .unwrap();

        assert_eq!(report.end, End::Done);
        assert_eq!((report.kind, report.users, report.seconds), (Kind::Load, 3, 1));
        assert!(report.done >= 6, "{report:?}");
        assert_eq!(seen.lock().len(), report.done, "every answer is counted once");
        // half of them are asked of what fails
        assert!(report.failed > 0 && report.failed < report.done, "{report:?}");
        assert_eq!(report.problems.get("status"), Some(&report.failed));
        assert_eq!(
            report.statuses.get("200").unwrap() + report.statuses.get("500").unwrap(),
            report.done
        );
        assert!(report.per_second > 0.0);
        assert!(report.min_ms <= report.median_ms && report.median_ms <= report.p95_ms);
        assert!(report.p95_ms <= report.p99_ms && report.p99_ms <= report.max_ms);
        assert!(ticks >= 1, "it is told as it goes");
        assert_eq!(
            report.seconds_told.iter().map(|one| one.done).sum::<usize>(),
            report.done
        );

        // nothing of what was sent is in what it tells: no address, no secret
        let told = serde_json::to_string(&report).unwrap();

        assert!(!told.contains("127.0.0.1") && !told.contains("vault-secret-value"), "{told}");
    }

    #[test]
    fn a_try_that_is_cancelled_gives_what_it_had() {
        let (site, _) = server();
        let bench = Bench::new(&site);
        let plan = plan(&[("a.http", "### slow\nGET {{site}}/slow\n")]);
        let is_cancelled = Arc::new(AtomicBool::new(false));
        let mark = is_cancelled.clone();

        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            mark.store(true, Ordering::Relaxed);
        });

        let started = Instant::now();
        let report = run(
            &plan,
            shape(Kind::Load, 2, 30, 0),
            &bench.around,
            &is_cancelled,
            |_| {},
        )
        .unwrap();

        assert_eq!(report.end, End::Cancelled);
        assert_eq!(report.done, 0);
        assert!(started.elapsed() < Duration::from_secs(5), "it did not wait");
    }

    #[test]
    fn a_try_with_nothing_a_run_sends_says_so() {
        let (site, _) = server();
        let bench = Bench::new(&site);
        let plan = plan(&[("a.http", "### live\nWEBSOCKET ws://127.0.0.1:1/x\n")]);
        let error = run(
            &plan,
            shape(Kind::Smoke, 1, 1, 0),
            &bench.around,
            &Arc::default(),
            |_| {},
        )
        .unwrap_err();

        assert_eq!(error.code, "collection.empty");
    }
}
