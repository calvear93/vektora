//! Scheduled tasks: an agent run with no terminal, when its schedule says so or when
//! the person asks, and the record of how each run went.
//!
//! A run is the command-line tool of a provider, started in the folder of a harness
//! and logged in as the person left it. Nobody is there to answer a question of
//! permission: what the harness does not allow is refused, unless the task says
//! otherwise with one of the modes the tool has for it. What it prints goes to a
//! file; its answer is read when it ends.

use std::collections::HashMap;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use parking_lot::Mutex;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::config::ProviderProfile;
use crate::cron::Cron;

/// How many runs are remembered.
const HISTORY: usize = 200;

/// What starts the run of a step of a flow.
pub const FLOW: &str = "flow";

/// How many of the runs remembered may be steps of flows, once there is no room.
const FLOW_HISTORY: usize = 80;
/// How much of what a run printed is read back, from its end.
const LOG_BYTES: u64 = 4 * 1024 * 1024;
/// How long a summary may be.
const SUMMARY_CHARS: usize = 2000;
/// A look that comes this long after the one before means the machine was asleep,
/// or the app closed: what was due meanwhile is missed, not run late.
const LATE: Duration = Duration::from_secs(5 * 60);
/// The modes of permission a task may ask for. Skipping permissions is not one.
pub const PERMISSION_MODES: [&str; 2] = ["plan", "acceptEdits"];
/// The variable a run finds its HTTP environment in.
pub const HTTP_ENV: &str = "VEKTORA_HTTP_ENV";

pub const RUNNING: &str = "running";
pub const OK: &str = "ok";
pub const FAILED: &str = "failed";
pub const STOPPED: &str = "stopped";
pub const TIMEOUT: &str = "timeout";
pub const MISSED: &str = "missed";
pub const SKIPPED: &str = "skipped";

/// Something an agent does by itself, on a schedule.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct Task {
    pub id: String,
    pub name: String,
    /// The folder of the harness the agent runs in.
    pub harness: String,
    /// What the agent is told: a command of the harness (`/harness-start list`) or
    /// any text.
    pub prompt: String,
    /// The AI tool that runs it.
    pub provider_id: String,
    /// The HTTP environment its requests use; the one in use when empty.
    pub environment: String,
    /// What it may do without asking: empty for what the harness allows, `plan` to
    /// only read, `acceptEdits` to change files.
    pub permission_mode: String,
    /// When it runs: `minute hour day-of-month month day-of-week`.
    pub cron: String,
    /// Whether its schedule is followed. Each run spends tokens of the subscription.
    pub enabled: bool,
    /// Whether the system tells when a run ends.
    pub notify: bool,
    /// How long a run may take before it is ended.
    pub timeout_minutes: u32,
}

impl Default for Task {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            harness: String::new(),
            prompt: String::new(),
            provider_id: String::new(),
            environment: String::new(),
            permission_mode: String::new(),
            cron: String::new(),
            enabled: false,
            notify: true,
            timeout_minutes: 30,
        }
    }
}

/// How the app behaves around its tasks.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ScheduleConfig {
    /// Stays in the tray when its last window closes, so that tasks keep running.
    pub keep_in_tray: bool,
    /// Starts with the system, in the tray.
    pub autostart: bool,
}

/// How a run went.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Run {
    pub id: String,
    pub task_id: String,
    pub task_name: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    /// `running`, `ok`, `failed`, `stopped`, `timeout`, `missed` or `skipped`.
    pub status: String,
    /// The answer of the agent, or why it gave none.
    pub summary: String,
    /// How many times it was due and did not run, for one that was missed.
    pub times: u32,
    /// `schedule` or `manual`.
    pub trigger: String,
    /// How what it printed is read.
    pub parser: String,
    /// Whether the system tells when it ends.
    pub notify: bool,
}

/// The arguments of a run: those of a run with no terminal, with the prompt of the
/// task, then those that set its mode of permission when it asks for one the tool has.
pub fn args(profile: &ProviderProfile, task: &Task) -> Vec<String> {
    let mut args: Vec<String> = profile
        .headless_args
        .iter()
        .map(|arg| arg.replace("{prompt}", task.prompt.trim()))
        .collect();

    if PERMISSION_MODES.contains(&task.permission_mode.as_str()) {
        args.extend(
            profile
                .permission_args
                .iter()
                .map(|arg| arg.replace("{mode}", &task.permission_mode)),
        );
    }

    args
}

/// The tasks that were due after one moment and up to another, each with how many
/// times. A task that is off, or whose schedule cannot be read, is never due.
pub fn occasions(tasks: &[Task], after: NaiveDateTime, until: NaiveDateTime) -> Vec<(Task, usize)> {
    tasks
        .iter()
        .filter(|task| task.enabled)
        .filter_map(|task| {
            let times = Cron::parse(&task.cron)
                .ok()?
                .between(after, until, 1000)
                .len();

            (times > 0).then(|| (task.clone(), times))
        })
        .collect()
}

/// The next times of a schedule, as the clock of this machine reads them.
pub fn preview(cron: &str, after: NaiveDateTime, count: usize) -> Result<Vec<String>, String> {
    let cron = Cron::parse(cron)?;
    let mut times = Vec::new();
    let mut from = after;

    while times.len() < count {
        let Some(next) = cron.next_after(from) else {
            break;
        };

        times.push(stamp_of(next));
        from = next;
    }

    if times.is_empty() {
        return Err("this schedule names a day that never comes".into());
    }

    Ok(times)
}

fn stamp() -> String {
    Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false)
}

/// A minute of the clock of this machine, as a moment anyone can read.
fn stamp_of(at: NaiveDateTime) -> String {
    at.and_local_timezone(Local)
        .earliest()
        .map(|moment| moment.to_rfc3339_opts(chrono::SecondsFormat::Secs, false))
        .unwrap_or_else(|| at.format("%Y-%m-%dT%H:%M:%S").to_string())
}

fn clip(text: &str, chars: usize) -> String {
    let text = text.trim();

    if text.chars().count() <= chars {
        return text.to_string();
    }

    let mut cut: String = text.chars().take(chars).collect();

    cut.push('…');
    cut
}

/// The end of a file, as text.
fn tail(path: &Path, bytes: u64) -> String {
    use std::io::{Read, Seek, SeekFrom};

    let Ok(mut file) = File::open(path) else {
        return String::new();
    };
    let size = file.metadata().map(|data| data.len()).unwrap_or(0);
    let mut held = Vec::new();

    if size > bytes {
        let _ = file.seek(SeekFrom::Start(size - bytes));
    }

    let _ = file.read_to_end(&mut held);
    let text = String::from_utf8_lossy(&held).into_owned();

    // cut in the middle of a line, its first one is not whole
    if size > bytes {
        text.split_once('\n')
            .map(|(_, rest)| rest.to_string())
            .unwrap_or(text)
    } else {
        text
    }
}

/// Ends a program and the ones it started.
fn end(child: &mut Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        // a tool is often a script that starts the real program: the whole tree goes
        let _ = Command::new("taskkill")
            .args(["/pid", &child.id().to_string(), "/t", "/f"])
            .creation_flags(0x0800_0000)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }

    let _ = child.kill();
    let _ = child.wait();
}

/// Whether the clock of the machine went back about an hour between two looks, as it
/// does when summer time ends: more than that is a clock that was set by hand.
fn is_set_back(last: NaiveDateTime, now: NaiveDateTime) -> bool {
    (last - now)
        .to_std()
        .is_ok_and(|back| !back.is_zero() && back <= Duration::from_secs(60 * 60) + LATE)
}

/// How long it really was between two times of the clock of this machine, which may
/// have skipped an hour in between. Read as they are where the zone cannot place them.
fn real_gap(last: NaiveDateTime, now: NaiveDateTime) -> Option<Duration> {
    let placed = |time: NaiveDateTime| Local.from_local_datetime(&time).earliest();

    match (placed(last), placed(now)) {
        (Some(last), Some(now)) => (now - last).to_std().ok(),
        _ => (now - last).to_std().ok(),
    }
}

/// How long what the agent of a run was given may be there: no run lasts a day.
const EXTRAS_KEPT: Duration = Duration::from_secs(24 * 60 * 60);

/// Removes what the agents of old runs were given and nobody took away: the app was
/// ended while they ran. They may hold what the person would not leave around.
fn sweep_extras(dir: &Path, kept: Duration) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_extra = name.ends_with(".settings.json") || name.ends_with(".servers.json");
        let is_old = entry
            .metadata()
            .and_then(|data| data.modified())
            .ok()
            .and_then(|at| at.elapsed().ok())
            .is_some_and(|age| age >= kept);

        if is_extra && is_old {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Whether a text may name a run: what the app itself gives them.
fn is_run_id(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit() || byte == b'-')
}

type Listener = Arc<dyn Fn(&Run) + Send + Sync>;

/// Tells what the settings of the app give an agent that works in a folder.
type Extras = Arc<dyn Fn(&str) -> crate::agents::ClaudeExtras + Send + Sync>;

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Seen {
    /// When the schedules were last looked at.
    last_seen: Option<String>,
}

#[derive(Default)]
struct State {
    history: Vec<Run>,
    /// The runs under way, each with the flag that asks it to stop.
    running: HashMap<String, Arc<AtomicBool>>,
    last_seen: Option<NaiveDateTime>,
}

/// The tasks under way and the record of the ones that ran.
pub struct Scheduler {
    dir: PathBuf,
    state: Mutex<State>,
    listener: Mutex<Option<Listener>>,
    extras: Mutex<Option<Extras>>,
    /// Held while this process is the one that follows the schedules.
    lock: Mutex<Option<File>>,
    counter: AtomicU32,
}

impl Scheduler {
    /// Opens the record kept in a folder. A run that was under way when the app
    /// closed did not end well: it is told as stopped.
    pub fn open(dir: &Path) -> Arc<Self> {
        let read = |file: &str| fs::read_to_string(dir.join(file)).unwrap_or_default();
        let mut history: Vec<Run> = serde_json::from_str(&read("history.json")).unwrap_or_default();
        let seen: Seen = serde_json::from_str(&read("state.json")).unwrap_or_default();

        for run in history.iter_mut().filter(|run| run.status == RUNNING) {
            run.status = STOPPED.into();
            run.ended_at = Some(stamp());
        }

        sweep_extras(dir, EXTRAS_KEPT);

        Arc::new(Self {
            dir: dir.to_path_buf(),
            state: Mutex::new(State {
                history,
                running: HashMap::new(),
                last_seen: seen
                    .last_seen
                    .and_then(|text| DateTime::parse_from_rfc3339(&text).ok())
                    .map(|moment| moment.with_timezone(&Local).naive_local()),
            }),
            listener: Mutex::new(None),
            extras: Mutex::new(None),
            lock: Mutex::new(None),
            counter: AtomicU32::new(0),
        })
    }

    /// Takes the place of the process that follows the schedules, when no other has
    /// it: two that did would run every task twice.
    pub fn lead(&self) -> bool {
        let mut lock = self.lock.lock();

        if lock.is_some() {
            return true;
        }

        let _ = fs::create_dir_all(&self.dir);
        let taken = File::create(self.dir.join("scheduler.lock"))
            .ok()
            .filter(|file| file.try_lock().is_ok());

        *lock = taken;
        lock.is_some()
    }

    /// Whether this process follows the schedules.
    pub fn is_leader(&self) -> bool {
        self.lock.lock().is_some()
    }

    /// Who is told when the record changes.
    pub fn listen(&self, listener: impl Fn(&Run) + Send + Sync + 'static) {
        *self.listener.lock() = Some(Arc::new(listener));
    }

    /// The runs, the newest first.
    pub fn runs(&self) -> Vec<Run> {
        self.state.lock().history.iter().rev().cloned().collect()
    }

    /// The tasks that have a run under way.
    pub fn running_tasks(&self) -> Vec<String> {
        let state = self.state.lock();

        state
            .history
            .iter()
            .filter(|run| state.running.contains_key(&run.id))
            .map(|run| run.task_id.clone())
            .collect()
    }

    /// Has every run be given what the settings say for its folder. A rule that forbids
    /// something holds for what runs by itself too.
    pub fn give(
        &self,
        extras: impl Fn(&str) -> crate::agents::ClaudeExtras + Send + Sync + 'static,
    ) {
        *self.extras.lock() = Some(Arc::new(extras));
    }

    /// Writes what the agent of a run is given, and tells the words that name it.
    fn extra_args(
        &self,
        id: &str,
        profile: &ProviderProfile,
        cwd: &Path,
    ) -> std::io::Result<Vec<String>> {
        let extras = self.extras.lock().clone();
        let Some(extras) = extras.filter(|_| profile.status_hooks == "claude") else {
            return Ok(Vec::new());
        };
        let extras = extras(&cwd.to_string_lossy());
        let mut args = Vec::new();

        // how it looks is of no use to one with no terminal
        if let Some(permissions) = extras.settings.get("permissions") {
            let file = self.log_file(id, "settings.json");

            fs::write(
                &file,
                serde_json::json!({ "permissions": permissions }).to_string(),
            )?;
            args.extend([
                "--settings".to_string(),
                file.to_string_lossy().into_owned(),
            ]);
        }
        if let Some(servers) = extras.servers {
            let file = self.log_file(id, "servers.json");

            fs::write(&file, servers.to_string())?;
            args.push(format!("--mcp-config={}", file.display()));
        }

        Ok(args)
    }

    /// Removes what the agent of a run was given: it may hold what the person would not
    /// leave around.
    fn drop_extras(&self, id: &str) {
        for kind in ["settings.json", "servers.json"] {
            let _ = fs::remove_file(self.log_file(id, kind));
        }
    }

    fn log_file(&self, id: &str, kind: &str) -> PathBuf {
        self.dir.join(format!("{id}.{kind}"))
    }

    fn write(&self, file: &str, text: String) {
        let _ = fs::create_dir_all(&self.dir);
        let temporary = self.dir.join(format!("{file}.tmp"));

        if fs::write(&temporary, text).is_ok() {
            let _ = fs::rename(&temporary, self.dir.join(file));
        }
    }

    fn save(&self, state: &State) {
        self.write(
            "history.json",
            serde_json::to_string(&state.history).unwrap_or_default(),
        );

        if let Some(seen) = state.last_seen {
            self.save_seen(seen);
        }
    }

    /// Writes when the schedules were last looked at: a small file of its own, so that
    /// each look does not write the whole record of the runs again.
    fn save_seen(&self, seen: NaiveDateTime) {
        self.write(
            "state.json",
            serde_json::to_string(&Seen {
                last_seen: Some(stamp_of(seen)),
            })
            .unwrap_or_default(),
        );
    }

    fn tell(&self, run: &Run) {
        let listener = self.listener.lock().clone();

        if let Some(listener) = listener {
            listener(run);
        }
    }

    /// Adds a run to the record, forgetting the oldest beyond what is remembered.
    fn add(&self, run: Run) {
        let mut state = self.state.lock();

        state.history.push(run);

        while state.history.len() > HISTORY {
            // a run under way is not forgotten. The steps of the flows are many, and
            // beyond their share they go first: they do not push the tasks out
            let is_over = |run: &Run| !state.running.contains_key(&run.id);
            let steps = state.history.iter().filter(|run| run.trigger == FLOW).count();
            let Some(oldest) = (steps > FLOW_HISTORY)
                .then(|| {
                    state
                        .history
                        .iter()
                        .position(|run| run.trigger == FLOW && is_over(run))
                })
                .flatten()
                .or_else(|| state.history.iter().position(is_over))
            else {
                break;
            };
            let gone = state.history.remove(oldest);

            let _ = fs::remove_file(self.log_file(&gone.id, "log"));
            let _ = fs::remove_file(self.log_file(&gone.id, "err"));
        }

        self.save(&state);
    }

    fn new_run(&self, task: &Task, status: &str, trigger: &str, parser: &str) -> Run {
        let count = self.counter.fetch_add(1, Ordering::Relaxed);

        Run {
            id: format!("{}-{count}", Local::now().timestamp_millis()),
            task_id: task.id.clone(),
            task_name: task.name.clone(),
            started_at: stamp(),
            ended_at: None,
            status: status.into(),
            summary: String::new(),
            times: 0,
            trigger: trigger.into(),
            parser: parser.into(),
            notify: task.notify,
        }
    }

    /// Writes down something that did not run: a time that was missed, or skipped.
    pub fn note(&self, task: &Task, status: &str, summary: &str, times: u32) -> Run {
        let run = Run {
            ended_at: Some(stamp()),
            summary: summary.into(),
            times,
            ..self.new_run(task, status, "schedule", "")
        };

        self.add(run.clone());
        self.tell(&run);
        run
    }

    /// Starts a run of a task. It gives the run as it starts; how it went is told to
    /// who listens, when it ends.
    pub fn start(
        self: &Arc<Self>,
        task: &Task,
        profile: &ProviderProfile,
        trigger: &str,
    ) -> Result<Run, crate::error::AppError> {
        self.start_with(task, profile, trigger, &[], &[])
    }

    /// Starts a run with more arguments and variables than its task alone gives:
    /// what a step of a flow asks of its agent.
    pub fn start_with(
        self: &Arc<Self>,
        task: &Task,
        profile: &ProviderProfile,
        trigger: &str,
        more_args: &[String],
        more_env: &[(String, String)],
    ) -> Result<Run, crate::error::AppError> {
        if self.running_tasks().contains(&task.id) {
            return Err(crate::error::AppError::new(
                "tasks.running",
                format!("{} is still running", task.name),
            )
            .with("name", task.name.to_string()));
        }

        if task.prompt.trim().is_empty() {
            return Err(crate::error::AppError::new(
                "tasks.no_prompt",
                format!("{} has nothing to tell the agent", task.name),
            )
            .with("name", task.name.to_string()));
        }

        if profile.headless_args.is_empty() {
            return Err(crate::error::AppError::new(
                "agents.needs_terminal",
                format!("{} cannot run without a terminal", profile.label),
            )
            .with("name", profile.label.to_string()));
        }

        let cwd = crate::harness::expand(&task.harness);

        if crate::git::is_network(&cwd) || !cwd.is_dir() {
            return Err(crate::error::AppError::new(
                "agents.no_folder",
                format!("the harness of {} is not a folder here", task.name),
            )
            .with("name", task.name.to_string()));
        }

        let program = crate::providers::locate(profile)
            .ok_or(crate::error::AppError::new(
                "agents.not_installed",
                format!("{} is not installed", profile.label),
            )
            .with("name", profile.label.to_string()))?;
        let run = self.new_run(task, RUNNING, trigger, &profile.headless_parser);
        let failed = |error: std::io::Error| error.to_string();

        fs::create_dir_all(&self.dir).map_err(failed)?;

        let mut command = Command::new(program);

        command
            .args(args(profile, task))
            .args(more_args)
            .args(self.extra_args(&run.id, profile, &cwd).map_err(failed)?)
            .envs(&profile.env)
            .envs(more_env.iter().map(|(name, value)| (name, value)))
            .current_dir(&cwd)
            .stdin(Stdio::null())
            .stdout(File::create(self.log_file(&run.id, "log")).map_err(failed)?)
            .stderr(File::create(self.log_file(&run.id, "err")).map_err(failed)?);

        if let Ok(program) = std::env::current_exe() {
            command.env(crate::cli::CLI_ENV, crate::cli::program(&program));
        }

        if !task.environment.is_empty() {
            command.env(HTTP_ENV, &task.environment);
        }

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;

            // no console window flashes next to the app
            command.creation_flags(0x0800_0000);
        }

        let mut child = command.spawn().map_err(|error| {
            self.drop_extras(&run.id);
            failed(error)
        })?;
        let stop = Arc::new(AtomicBool::new(false));

        self.state
            .lock()
            .running
            .insert(run.id.clone(), stop.clone());
        self.add(run.clone());
        self.tell(&run);

        let (scheduler, id) = (self.clone(), run.id.clone());
        let limit = Duration::from_secs(u64::from(task.timeout_minutes.max(1)) * 60);

        std::thread::spawn(move || {
            let started = Instant::now();
            let ended = loop {
                match child.try_wait() {
                    Ok(Some(status)) => break Ok(status.success()),
                    Ok(None) if stop.load(Ordering::Relaxed) => {
                        end(&mut child);

                        break Err((STOPPED, String::new()));
                    }
                    Ok(None) if started.elapsed() >= limit => {
                        end(&mut child);

                        break Err((TIMEOUT, String::new()));
                    }
                    Ok(None) => std::thread::sleep(Duration::from_millis(200)),
                    Err(error) => break Err((FAILED, error.to_string())),
                }
            };

            scheduler.drop_extras(&id);
            scheduler.finish(&id, ended);
        });

        Ok(run)
    }

    /// Reads how a run that ended went, and writes it down.
    fn finish(&self, id: &str, ended: Result<bool, (&str, String)>) {
        let parser = self
            .state
            .lock()
            .history
            .iter()
            .find(|run| run.id == id)
            .map(|run| run.parser.clone())
            .unwrap_or_default();
        let (status, summary) = match ended {
            Err((status, reason)) => (status, reason),
            Ok(succeeded) => {
                let printed = tail(&self.log_file(id, "log"), LOG_BYTES);
                let complained = tail(&self.log_file(id, "err"), 16 * 1024);

                match crate::providers::headless_answer(&parser, &printed) {
                    Ok(answer) if succeeded => (OK, answer),
                    Ok(answer) if complained.trim().is_empty() => (FAILED, answer),
                    Err(reason) if complained.trim().is_empty() => (FAILED, reason.detail),
                    _ => (FAILED, complained),
                }
            }
        };
        let done = {
            let mut state = self.state.lock();

            state.running.remove(id);

            let done = state.history.iter_mut().find(|run| run.id == id).map(|run| {
                run.status = status.into();
                run.summary = clip(&summary, SUMMARY_CHARS);
                run.ended_at = Some(stamp());
                run.clone()
            });

            self.save(&state);
            done
        };

        if let Some(run) = done {
            self.tell(&run);
        }
    }

    /// Asks a run to stop. It gives whether there was one under way.
    pub fn stop(&self, id: &str) -> bool {
        self.state
            .lock()
            .running
            .get(id)
            .map(|stop| stop.store(true, Ordering::Relaxed))
            .is_some()
    }

    /// Stops every run under way and waits for them to end, for a moment at most: the
    /// app is closing, and an agent left behind would go on spending by itself. It
    /// gives how many were under way.
    pub fn stop_all(&self, wait: Duration) -> usize {
        let count = {
            let state = self.state.lock();

            for stop in state.running.values() {
                stop.store(true, Ordering::Relaxed);
            }

            state.running.len()
        };
        let started = Instant::now();

        // each run is ended by the thread that waits for it, tree and all
        while !self.state.lock().running.is_empty() && started.elapsed() < wait {
            std::thread::sleep(Duration::from_millis(50));
        }

        count
    }

    /// A run that ended, and the session its tool printed, for a run that can be
    /// taken up again in a terminal.
    pub fn session(&self, id: &str) -> Result<(Run, String), crate::error::AppError> {
        use std::io::Read;

        if !is_run_id(id) {
            return Err(crate::error::AppError::new("runs.missing", "there is no such run"));
        }

        let run = self
            .state
            .lock()
            .history
            .iter()
            .find(|run| run.id == id)
            .cloned()
            .ok_or(crate::error::AppError::new("runs.missing", "there is no such run"))?;

        if run.status == RUNNING {
            return Err(crate::error::AppError::new("runs.not_ended", "this run has not ended yet"));
        }

        // the session is named in the first things a tool prints
        let mut start = Vec::new();
        let _ = File::open(self.log_file(id, "log"))
            .map(|file| file.take(256 * 1024).read_to_end(&mut start));
        let session = crate::providers::session_id(&run.parser, &String::from_utf8_lossy(&start))
            .ok_or(crate::error::AppError::new(
                "runs.no_session",
                "this run left no session to continue",
            ))?;

        Ok((run, session))
    }

    /// What a run said, as a person reads it.
    pub fn log(&self, id: &str) -> Result<String, crate::error::AppError> {
        if !is_run_id(id) {
            return Err(crate::error::AppError::new("runs.missing", "there is no such run"));
        }

        let run = self
            .state
            .lock()
            .history
            .iter()
            .find(|run| run.id == id)
            .cloned()
            .ok_or(crate::error::AppError::new("runs.missing", "there is no such run"))?;
        let printed = tail(&self.log_file(id, "log"), LOG_BYTES);
        let complained = tail(&self.log_file(id, "err"), 64 * 1024);
        let mut text = crate::providers::transcript(&run.parser, &printed);

        if !complained.trim().is_empty() {
            if !text.is_empty() {
                text.push_str("\n\n");
            }

            text.push_str(complained.trim());
        }

        Ok(text)
    }

    /// Forgets the runs that ended, and what they printed.
    pub fn clear(&self) {
        let mut state = self.state.lock();
        let (kept, gone): (Vec<Run>, Vec<Run>) = std::mem::take(&mut state.history)
            .into_iter()
            .partition(|run| state.running.contains_key(&run.id));

        for run in gone {
            let _ = fs::remove_file(self.log_file(&run.id, "log"));
            let _ = fs::remove_file(self.log_file(&run.id, "err"));
        }

        state.history = kept;
        self.save(&state);
    }

    /// Looks at the schedules: what became due since the last look is run, or, when
    /// that look was long ago, written down as missed. The first look of all only
    /// starts the clock.
    pub fn look(
        self: &Arc<Self>,
        tasks: &[Task],
        providers: &[ProviderProfile],
        now: NaiveDateTime,
    ) {
        let last = {
            let mut state = self.state.lock();

            // the clock was set back an hour (the end of summer time): that hour was
            // already looked at, and what ran in it is not run again
            if state.last_seen.is_some_and(|last| is_set_back(last, now)) {
                return;
            }

            state.last_seen.replace(now)
        };

        // when it was last looked at only matters to tasks that may be missed: with
        // none, nothing is written every time. Only that is written, and with the lock
        // let go: the record of the runs has not changed
        if tasks.iter().any(|task| task.enabled) {
            self.save_seen(now);
        }

        let Some(last) = last.filter(|last| *last < now) else {
            return;
        };
        // how long it really was: the hour the clock skips at the start of summer time
        // is not a machine that was asleep, and what was due in it runs now
        let is_late = real_gap(last, now).is_some_and(|gap| gap > LATE);

        for (task, times) in occasions(tasks, last, now) {
            if is_late {
                self.note(&task, MISSED, "", u32::try_from(times).unwrap_or(u32::MAX));

                continue;
            }

            if self.running_tasks().contains(&task.id) {
                self.note(&task, SKIPPED, "", 0);

                continue;
            }

            let started = providers
                .iter()
                .find(|profile| profile.id == task.provider_id && !profile.disabled)
                .ok_or_else(|| crate::error::AppError::new(
                    "agents.no_tool",
                    format!("there is no tool called {}", task.provider_id),
                )
                .with("name", task.provider_id.to_string()))
                .and_then(|profile| self.start(&task, profile, "schedule"));

            if let Err(reason) = started {
                self.note(&task, FAILED, &reason.detail, 0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M").unwrap()
    }

    /// A tool that is the shell of this system: it prints what it is told to.
    fn shell(script: &str) -> ProviderProfile {
        let (command, flag) = if cfg!(windows) {
            ("cmd", "/C")
        } else {
            ("sh", "-c")
        };

        ProviderProfile {
            id: "shell".into(),
            label: "Shell".into(),
            command: command.into(),
            headless_args: vec![flag.into(), script.into()],
            headless_parser: "plain".into(),
            permission_args: vec!["--permission-mode".into(), "{mode}".into()],
            ..ProviderProfile::default()
        }
    }

    fn task(dir: &Path) -> Task {
        Task {
            id: "daily".into(),
            name: "Daily".into(),
            harness: dir.display().to_string(),
            prompt: "hello".into(),
            provider_id: "shell".into(),
            cron: "0 9 * * *".into(),
            enabled: true,
            ..Task::default()
        }
    }

    /// Waits for the runs under way to end.
    fn settle(scheduler: &Scheduler) -> Vec<Run> {
        let started = Instant::now();

        while !scheduler.running_tasks().is_empty() {
            assert!(started.elapsed() < Duration::from_secs(30), "a run hangs");
            std::thread::sleep(Duration::from_millis(50));
        }

        scheduler.runs()
    }

    #[test]
    fn what_a_folder_is_given_goes_with_its_runs_and_is_not_left() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(dir.path());
        let profile = ProviderProfile {
            status_hooks: "claude".into(),
            ..ProviderProfile::default()
        };

        assert!(scheduler
            .extra_args("a", &profile, dir.path())
            .unwrap()
            .is_empty());

        scheduler.give(|folder| crate::agents::ClaudeExtras {
            settings: serde_json::json!({"theme": "dark", "permissions": {"deny": [folder]}})
                .as_object()
                .unwrap()
                .clone(),
            servers: Some(serde_json::json!({"mcpServers": {}})),
            plugin: None,
        });

        let args = scheduler
            .extra_args("a", &profile, Path::new("here"))
            .unwrap();

        assert_eq!(args[0], "--settings");
        assert_eq!(
            fs::read_to_string(&args[1]).unwrap(),
            r#"{"permissions":{"deny":["here"]}}"#
        );
        assert!(args[2].starts_with("--mcp-config="));

        scheduler.drop_extras("a");
        assert!(!Path::new(&args[1]).exists());
    }

    #[test]
    fn the_arguments_of_a_run_carry_its_prompt_and_a_mode_the_tool_has() {
        let dir = tempfile::tempdir().unwrap();
        let profile = ProviderProfile {
            headless_args: vec!["-p".into(), "{prompt}".into()],
            ..shell("")
        };
        let mut task = task(dir.path());

        task.prompt = "  /harness-start list ".into();
        assert_eq!(args(&profile, &task), ["-p", "/harness-start list"]);

        task.permission_mode = "acceptEdits".into();
        assert_eq!(
            args(&profile, &task),
            ["-p", "/harness-start list", "--permission-mode", "acceptEdits"]
        );

        // skipping permissions is not something a task can ask for
        task.permission_mode = "bypassPermissions".into();
        assert_eq!(args(&profile, &task), ["-p", "/harness-start list"]);

        // a tool with no modes takes none
        task.permission_mode = "plan".into();
        let plain = ProviderProfile {
            permission_args: Vec::new(),
            ..profile
        };
        assert_eq!(args(&plain, &task), ["-p", "/harness-start list"]);
    }

    #[test]
    fn only_tasks_that_are_on_and_readable_are_due() {
        let dir = tempfile::tempdir().unwrap();
        let on = task(dir.path());
        let off = Task {
            id: "off".into(),
            enabled: false,
            ..on.clone()
        };
        let broken = Task {
            id: "broken".into(),
            cron: "every day".into(),
            ..on.clone()
        };
        let hourly = Task {
            id: "hourly".into(),
            cron: "0 * * * *".into(),
            ..on.clone()
        };
        let due = occasions(
            &[on, off, broken, hourly],
            at("2026-12-22 07:30"),
            at("2026-12-22 10:00"),
        );

        assert_eq!(
            due.iter()
                .map(|(task, times)| (task.id.as_str(), *times))
                .collect::<Vec<_>>(),
            [("daily", 1), ("hourly", 3)]
        );
    }

    #[test]
    fn the_next_times_of_a_schedule_are_told_or_why_there_are_none() {
        let times = preview("0 9 * * *", at("2026-12-22 10:00"), 3).unwrap();

        assert_eq!(times.len(), 3);
        assert!(times[0].starts_with("2026-12-23T09:00:00"), "{times:?}");
        assert!(preview("0 9 * *", at("2026-12-22 10:00"), 3).is_err());
        assert!(preview("0 0 31 2 *", at("2026-12-22 10:00"), 3)
            .unwrap_err()
            .contains("never comes"));
    }

    #[test]
    fn a_run_keeps_what_the_tool_printed_and_tells_how_it_went() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));
        let told = Arc::new(Mutex::new(Vec::new()));
        let heard = told.clone();

        scheduler.listen(move |run| heard.lock().push(run.status.clone()));

        let started = scheduler
            .start(&task(dir.path()), &shell("echo said {prompt}"), "manual")
            .unwrap();

        assert_eq!(started.status, RUNNING);

        let runs = settle(&scheduler);

        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].status, OK);
        assert_eq!(runs[0].summary, "said hello");
        assert_eq!(runs[0].trigger, "manual");
        assert!(runs[0].ended_at.is_some());
        assert_eq!(scheduler.log(&runs[0].id).unwrap(), "said hello");
        assert_eq!(*told.lock(), [RUNNING, OK]);

        // the record is there for the next run of the app
        let again = Scheduler::open(&dir.path().join("runs"));
        assert_eq!(again.runs(), runs);
    }

    #[test]
    fn a_run_that_fails_tells_what_the_tool_complained_of() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));

        scheduler
            .start(
                &task(dir.path()),
                &shell("echo it broke 1>&2 && exit 3"),
                "manual",
            )
            .unwrap();

        let runs = settle(&scheduler);

        assert_eq!(runs[0].status, FAILED);
        assert_eq!(runs[0].summary, "it broke");
    }

    #[test]
    fn a_run_is_ended_when_it_is_stopped_or_takes_too_long() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));
        let wait = if cfg!(windows) {
            "ping -n 30 127.0.0.1"
        } else {
            "sleep 30"
        };
        let run = scheduler
            .start(&task(dir.path()), &shell(wait), "manual")
            .unwrap();

        // a task with a run under way is not started again
        assert!(scheduler
            .start(&task(dir.path()), &shell(wait), "manual")
            .unwrap_err()
            .detail.contains("still running"));
        assert!(scheduler.stop(&run.id));

        let runs = settle(&scheduler);

        assert_eq!(runs[0].status, STOPPED);
        assert!(!scheduler.stop(&run.id));
    }

    #[test]
    fn the_steps_of_flows_do_not_push_the_tasks_out_of_the_record() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));
        let task = task(dir.path());
        let add = |trigger: &str| {
            let run = scheduler.new_run(&task, OK, trigger, "");

            scheduler.add(run);
        };

        for _ in 0..40 {
            add("schedule");
        }
        for _ in 0..HISTORY {
            add(FLOW);
        }

        let runs = scheduler.runs();
        let of = |trigger: &str| runs.iter().filter(|run| run.trigger == trigger).count();

        assert_eq!(runs.len(), HISTORY);
        // the tasks came first, and are all still there
        assert_eq!(of("schedule"), 40);
        assert_eq!(of(FLOW), HISTORY - 40);
    }

    #[test]
    fn an_hour_the_clock_goes_back_is_not_looked_at_twice() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));
        let hourly = Task {
            cron: "30 * * * *".into(),
            enabled: true,
            ..task(dir.path())
        };
        let look = |time: &str| scheduler.look(
            std::slice::from_ref(&hourly),
            &[shell("echo x")],
            at(time),
        );

        look("2026-04-04 23:20");
        look("2026-04-04 23:31");
        settle(&scheduler);
        assert_eq!(scheduler.runs().len(), 1);

        // summer time ends: 23:59 is followed by 23:00 again
        look("2026-04-04 23:59");
        look("2026-04-04 23:00");
        look("2026-04-04 23:31");
        settle(&scheduler);
        assert_eq!(scheduler.runs().len(), 1, "it ran again in the hour that came twice");

        // and the next hour goes on as always
        look("2026-04-05 00:29");
        look("2026-04-05 00:31");
        settle(&scheduler);
        assert_eq!(scheduler.runs().len(), 2);

        assert!(is_set_back(at("2026-04-04 23:59"), at("2026-04-04 23:00")));
        assert!(!is_set_back(at("2026-04-04 23:59"), at("2026-04-04 20:00")));
        assert!(!is_set_back(at("2026-04-04 23:00"), at("2026-04-04 23:59")));
    }

    #[test]
    fn what_old_runs_were_given_is_swept() {
        let dir = tempfile::tempdir().unwrap();

        for name in ["1-1.settings.json", "1-1.servers.json", "1-1.log", "history.json"] {
            fs::write(dir.path().join(name), "{}").unwrap();
        }

        // the ones of a run that may be under way stay
        sweep_extras(dir.path(), Duration::from_secs(3600));
        assert!(dir.path().join("1-1.settings.json").exists());

        sweep_extras(dir.path(), Duration::ZERO);
        assert!(!dir.path().join("1-1.settings.json").exists());
        assert!(!dir.path().join("1-1.servers.json").exists());
        assert!(dir.path().join("1-1.log").exists());
        assert!(dir.path().join("history.json").exists());
    }

    #[test]
    fn closing_the_app_ends_the_runs_under_way() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));
        let wait = if cfg!(windows) {
            "ping -n 30 127.0.0.1"
        } else {
            "sleep 30"
        };

        assert_eq!(scheduler.stop_all(Duration::from_secs(5)), 0);

        scheduler
            .start(&task(dir.path()), &shell(wait), "manual")
            .unwrap();

        assert_eq!(scheduler.stop_all(Duration::from_secs(10)), 1);
        // it waited for it: nothing is left running, and it is told as stopped
        assert!(scheduler.running_tasks().is_empty());
        assert_eq!(scheduler.runs()[0].status, STOPPED);
    }

    #[test]
    fn what_cannot_run_is_said_before_anything_starts() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));
        let good = task(dir.path());
        let refused = |task: &Task, profile: &ProviderProfile| {
            scheduler.start(task, profile, "manual").unwrap_err()
        };

        let empty = Task {
            prompt: "  ".into(),
            ..good.clone()
        };
        assert!(refused(&empty, &shell("echo x")).detail.contains("nothing to tell"));

        let nowhere = Task {
            harness: dir.path().join("gone").display().to_string(),
            ..good.clone()
        };
        assert!(refused(&nowhere, &shell("echo x")).detail.contains("not a folder"));

        let network = Task {
            harness: r"\\server\share\harness".into(),
            ..good.clone()
        };
        assert!(refused(&network, &shell("echo x")).detail.contains("not a folder"));

        let missing = ProviderProfile {
            command: "vektora-no-such-tool".into(),
            ..shell("echo x")
        };
        assert!(refused(&good, &missing).detail.contains("not installed"));

        let no_headless = ProviderProfile {
            headless_args: Vec::new(),
            ..shell("")
        };
        assert!(refused(&good, &no_headless).detail.contains("without a terminal"));
        assert!(scheduler.runs().is_empty());
    }

    #[test]
    fn a_look_runs_what_became_due_and_writes_down_what_was_missed() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));
        let tasks = [task(dir.path())];
        let providers = [shell("echo ran")];

        // the first look only starts the clock
        scheduler.look(&tasks, &providers, at("2026-12-22 08:59"));
        assert!(scheduler.runs().is_empty());

        // nine o'clock came since the last look: the task runs
        scheduler.look(&tasks, &providers, at("2026-12-22 09:00"));

        let runs = settle(&scheduler);
        assert_eq!(runs.len(), 1);
        assert_eq!((runs[0].status.as_str(), runs[0].trigger.as_str()), (OK, "schedule"));

        // nothing became due: nothing runs
        scheduler.look(&tasks, &providers, at("2026-12-22 09:01"));
        assert_eq!(settle(&scheduler).len(), 1);

        // two days later: what was due meanwhile is missed, not run late
        scheduler.look(&tasks, &providers, at("2026-12-24 12:00"));

        let runs = settle(&scheduler);
        assert_eq!(runs.len(), 2);
        assert_eq!((runs[0].status.as_str(), runs[0].times), (MISSED, 2));

        // the app closed and opened again: the clock goes on from where it was
        let again = Scheduler::open(&dir.path().join("runs"));

        again.look(&tasks, &providers, at("2026-12-25 09:30"));
        assert_eq!(again.runs()[0].status, MISSED);
        assert_eq!(again.runs()[0].times, 1);
    }

    #[test]
    fn a_task_whose_tool_is_gone_is_written_down_as_failed() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));
        let tasks = [task(dir.path())];

        scheduler.look(&tasks, &[], at("2026-12-22 08:59"));
        scheduler.look(&tasks, &[], at("2026-12-22 09:00"));

        let runs = scheduler.runs();
        assert_eq!(runs[0].status, FAILED);
        assert!(runs[0].summary.contains("no tool called shell"));
    }

    #[test]
    fn only_so_many_runs_are_remembered_and_the_record_can_be_emptied() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(&dir.path().join("runs"));
        let task = task(dir.path());

        for _ in 0..HISTORY + 5 {
            scheduler.note(&task, MISSED, "", 1);
        }

        assert_eq!(scheduler.runs().len(), HISTORY);

        scheduler.clear();
        assert!(scheduler.runs().is_empty());
        assert!(Scheduler::open(&dir.path().join("runs")).runs().is_empty());
    }

    #[test]
    fn a_run_cut_short_by_the_app_closing_is_told_as_stopped() {
        let dir = tempfile::tempdir().unwrap();
        let runs = dir.path().join("runs");

        fs::create_dir_all(&runs).unwrap();
        fs::write(
            runs.join("history.json"),
            r#"[{"id":"1-0","taskId":"daily","taskName":"Daily","status":"running"}]"#,
        )
        .unwrap();

        let scheduler = Scheduler::open(&runs);

        assert_eq!(scheduler.runs()[0].status, STOPPED);
        assert!(scheduler.runs()[0].ended_at.is_some());
    }

    #[test]
    fn only_one_process_follows_the_schedules_of_a_folder() {
        let dir = tempfile::tempdir().unwrap();
        let first = Scheduler::open(dir.path());
        let second = Scheduler::open(dir.path());

        assert!(first.lead());
        assert!(first.lead());
        assert!(!second.lead());
        assert!(first.is_leader() && !second.is_leader());

        drop(first);
        assert!(second.lead());
    }

    #[test]
    fn a_run_is_named_only_by_what_the_app_gives_it() {
        let dir = tempfile::tempdir().unwrap();
        let scheduler = Scheduler::open(dir.path());

        for bad in ["", "../history", "1-0/../x", "abc"] {
            assert!(scheduler.log(bad).is_err(), "{bad}");
        }
    }
}
