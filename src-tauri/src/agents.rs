//! Agents: a provider's tool running in a terminal, from the folder of a harness.
//!
//! What an agent is doing (working, waiting for the person, done with its turn) is
//! told by the tool itself: it is started with hooks that run this same program as
//! `vektora hook <file> <state>`, which adds a line to a file the app watches. Nothing
//! listens on the network, and a tool with no hooks simply reports no state.

use std::collections::{BTreeMap, HashMap};
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::panel::PanelSpec;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::config::ProviderProfile;
use crate::harness::Harness;
use crate::providers;

/// The first argument that makes this program a hook and not the app.
pub const HOOK_COMMAND: &str = "hook";

/// The states an agent reports.
pub const STATES: [&str; 3] = ["working", "waiting", "idle"];

/// Added to the command of a hook whose event names a tool: the hook reads which.
pub const HOOK_TOOL: &str = "tool";

/// Added to the command of a hook whose event comes with words for the person: the
/// hook reads them.
pub const HOOK_MESSAGE: &str = "message";

/// What a hook is asked for besides its state: to hand over what it was told of its
/// session (its model, its effort, its mode) and the commit message the agent wrote
/// in what it last said, when it wrote one.
pub const HOOK_SAID: &str = "said";

/// Added to the command of a hook that runs after a tool: the hook reads who used it,
/// the agent or one it started, and what a subagent was started for.
pub const HOOK_AFTER: &str = "after";

/// Added to the command of the hooks of the subagents: one that starts, one that ends.
pub const HOOK_WORKER: &str = "worker";

/// Added to the command of a hook that tells only what the session runs with, and
/// nothing of what the agent is at.
pub const HOOK_SESSION: &str = "session";

/// The state of a line that tells of the subagents of an agent, and not of itself.
const WORKER_LINE: &str = "worker";
/// What starts a line about what it has in the background.
const JOB_LINE: &str = "job";

/// The most that is kept of what an agent says to the person.
const MESSAGE_MAX: usize = 200;

/// The longest name of a tool that is kept.
const TOOL_NAME_MAX: usize = 64;

/// How much of a command is looked at to know what it is for, in letters.
const COMMAND_READ: usize = 600;

/// The files that are written to be read by people.
const PROSE: [&str; 7] = ["adoc", "markdown", "md", "mdx", "rst", "tex", "txt"];

/// The hooks of Claude Code and the state each one means: a prompt sent or a tool
/// used is work going on, a notification is the person being waited for, a stop is
/// the turn done, as when the person interrupts it, and a session that starts is ready. Before a tool runs, the hook also says which one; a notification
/// comes with what the person is told.
const CLAUDE_HOOKS: [(&str, &str); 9] = [
    ("SessionStart", "idle said"),
    ("UserPromptSubmit", "working said"),
    ("PreToolUse", "working tool"),
    ("PostToolUse", "working after"),
    ("SubagentStart", "working worker"),
    ("SubagentStop", "working worker"),
    ("Notification", "waiting message"),
    ("Stop", "idle said"),
    ("Interrupt", "idle said"),
];

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentLaunch {
    pub id: String,
    pub title: String,
    pub command: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub env: BTreeMap<String, String>,
    /// Whether the tool tells what it is doing.
    pub reports_state: bool,
    /// The panel its harness names, when it names one that can be shown.
    pub panel: Option<crate::panel::Panel>,
    /// Why the panel its harness names cannot be shown; empty when it can.
    pub panel_error: String,
    /// The mode it was asked to enter in; empty when that was left to its tool.
    pub mode: String,
}

/// What an agent of Claude is given besides the settings of the person.
#[derive(Debug, Clone, Default)]
pub struct ClaudeExtras {
    pub settings: serde_json::Map<String, Value>,
    /// Servers, as a file of servers writes them.
    pub servers: Option<Value>,
    /// The plugin that connects it to the app, when the person turned that on.
    pub plugin: Option<PathBuf>,
}

impl ClaudeExtras {
    /// What the settings of the app give an agent that works in a folder.
    pub fn of(config: &crate::config::Config, folder: &str, is_dark: bool) -> Self {
        let mut settings = config.agents.look.settings(is_dark);
        let access = config.agents.access_of(folder);

        if let Some(permissions) = access.and_then(crate::claude_config::permissions) {
            settings.insert("permissions".into(), permissions);
        }

        let mut servers = access
            .and_then(|access| crate::claude_config::servers(access, &config.agents.servers));

        // its own tools come by a server of the app
        if let Some(tools) = crate::tools::server(config, folder) {
            servers.get_or_insert_with(|| serde_json::json!({ "mcpServers": {} }))["mcpServers"]
                [crate::tools::SERVER] = tools;
        }

        let plugin = config
            .agents
            .integration
            .enabled
            .then(|| crate::claude_plugin::agent_folder(&crate::config::data_dir()))
            .filter(|folder| folder.is_dir());

        Self {
            settings,
            servers,
            plugin,
        }
    }
}

/// What an agent wrote of the panel it wants shown: read again each time it changes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PanelRequest {
    pub id: String,
    pub harness: PathBuf,
    /// `None` when what it wrote could not be read as a panel.
    pub spec: Option<PanelSpec>,
}

/// What the app follows of a running agent.
struct Watched {
    /// The file its hooks write to and how much of it has been read, for a tool
    /// that tells what it is doing.
    state: Option<(PathBuf, u64)>,
    harness: PathBuf,
    panel_file: PathBuf,
    /// When the panel file was last read.
    panel_seen: Option<SystemTime>,
    /// The file it says how its step of a flow went in, and how much of it has been
    /// read.
    flow: (PathBuf, u64),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentState {
    pub id: String,
    /// Nothing when only its subagents have news.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    /// The tool it is using, when the provider says.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// What happened with the agents it started.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workers: Option<WorkerNews>,
    /// What happened with what it left running in the background.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub jobs: Option<crate::jobs::JobNews>,
}

/// An agent that another one started: a subagent.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Worker {
    pub id: String,
    /// What it is called: `Explore`, or the name the person gave it.
    pub kind: String,
    /// What it was started for or, when it ends, what it said.
    pub text: String,
}

/// What happened with the subagents of an agent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum WorkerNews {
    Started { worker: Worker },
    /// It used a tool: whatever it waited for, it goes on.
    Busy { worker: Worker },
    /// What it was started for.
    Known { worker: Worker },
    Ended { worker: Worker },
    /// The agent ended its turn with these still running; with none, it has none.
    Left { workers: Vec<Worker> },
}

/// What an event says of an agent.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Told {
    pub state: Option<String>,
    pub detail: Option<String>,
    pub workers: Option<WorkerNews>,
    pub jobs: Option<crate::jobs::JobNews>,
}

/// A text of the start of what a provider gives a hook, before what a tool was given.
/// It is searched, not parsed: the whole of it can be longer than what is read.
fn header(input: &str, name: &str) -> Option<String> {
    let head = &input[..input.find("\"hook_event_name\"")?];
    let after = &head[head.rfind(&format!("\"{name}\""))? + name.len() + 2..];
    let value = after.trim_start().strip_prefix(':')?.trim_start().strip_prefix('"')?;

    Some(value[..value.find('"')?].chars().filter(|one| !one.is_control()).take(TOOL_NAME_MAX).collect())
}

/// The subagent an event comes from; nothing when it is of the agent itself.
fn worker_of(input: &str) -> Option<Worker> {
    Some(Worker {
        id: header(input, "agent_id").filter(|id| !id.is_empty())?,
        kind: header(input, "agent_type").unwrap_or_default(),
        text: String::new(),
    })
}

/// One line of something that was said, with nothing a terminal would act on.
fn one_line(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(|letter| !letter.is_control())
        .take(MESSAGE_MAX)
        .collect()
}

fn text_of(value: &Value, name: &str) -> String {
    one_line(value.get(name).and_then(Value::as_str).unwrap_or_default())
}

/// What a tool that was used says of the subagents: who used it or, when it was the one
/// that starts them, what the new one is for.
fn after_tool(input: &str) -> Told {
    if let Some(worker) = worker_of(input) {
        return Told {
            workers: Some(WorkerNews::Busy { worker }),
            ..Told::default()
        };
    }

    let started = matches!(tool_name(input).as_deref(), Some("Agent" | "Task"))
        .then(|| serde_json::from_str::<Value>(input).ok())
        .flatten()
        .and_then(|sent| {
            let answer = sent.get("tool_response")?;

            // one that was waited for is over already
            (answer.get("status")?.as_str()? == "async_launched").then(|| Worker {
                id: text_of(answer, "agentId"),
                kind: sent.get("tool_input").map(|given| text_of(given, "subagent_type")).unwrap_or_default(),
                text: text_of(answer, "description"),
            })
        })
        .filter(|worker| !worker.id.is_empty());

    Told {
        state: Some("working".into()),
        workers: started.map(|worker| WorkerNews::Known { worker }),
        ..Told::default()
    }
}

/// What the start or the end of a subagent says.
fn worker_event(input: &str) -> Option<Told> {
    let mut worker = worker_of(input)?;
    let sent: Value = serde_json::from_str(input).unwrap_or_default();
    let news = if sent.get("hook_event_name").and_then(Value::as_str) == Some("SubagentStart") {
        WorkerNews::Started { worker }
    } else {
        worker.text = text_of(&sent, "last_assistant_message");
        WorkerNews::Ended { worker }
    };

    Some(Told {
        workers: Some(news),
        ..Told::default()
    })
}

/// What an agent that ends its turn says: that it is done, with its last words, or that
/// it only waits for the subagents it left running. Those wake it up as they end, so it
/// is still at work.
fn rest(state: &str, input: &str) -> Told {
    let sent: Value = serde_json::from_str(input).unwrap_or_default();
    let event = sent.get("hook_event_name").and_then(Value::as_str).unwrap_or_default();
    let left: Vec<Worker> = sent
        .get("background_tasks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|task| {
            text_of(task, "type") == "subagent" && text_of(task, "status") == "running"
        })
        .map(|task| Worker {
            id: text_of(task, "id"),
            kind: text_of(task, "agent_type"),
            text: text_of(task, "description"),
        })
        .collect();

    if event != "Stop" {
        return Told {
            state: Some(state.into()),
            // a session that starts has none; one that is interrupted does not say
            workers: (event == "SessionStart").then(|| WorkerNews::Left { workers: Vec::new() }),
            ..Told::default()
        };
    }

    Told {
        state: Some(if left.is_empty() { state } else { "working" }.into()),
        detail: Some(text_of(&sent, "last_assistant_message"))
            // a commit message is handed over apart, and is no news to read
            .filter(|said| left.is_empty() && !said.is_empty() && !said.contains("<commit-message>")),
        workers: Some(WorkerNews::Left { workers: left }),
        jobs: None,
    }
}

/// The name of the tool in what a provider gives a hook about it (JSON with a
/// `tool_name`). The text is searched, not parsed: what a tool is given can be long,
/// and the hook only reads the start of it.
pub fn tool_name(input: &str) -> Option<String> {
    let after = &input[input.find("\"tool_name\"")? + "\"tool_name\"".len()..];
    let value = after
        .trim_start()
        .strip_prefix(':')?
        .trim_start()
        .strip_prefix('"')?;
    let name = &value[..value.find('"')?];
    let is_name = !name.is_empty()
        && name.len() <= TOOL_NAME_MAX
        && name
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || matches!(letter, '_' | '-' | '.'));

    is_name.then(|| name.to_string())
}

/// The start of a text a tool was given, as it is written in JSON. It is searched: the
/// whole of what a tool is given can be longer than what is read.
fn given<'a>(input: &'a str, name: &str) -> Option<&'a str> {
    let sent = &input[input.find("\"tool_input\"")?..];
    // inside another text its marks would have a bar before them
    let after = &sent[sent.find(&format!("\"{name}\""))? + name.len() + 2..];
    let value = after.trim_start().strip_prefix(':')?.trim_start().strip_prefix('"')?;
    let mut is_escaped = false;
    let end = value
        .char_indices()
        .take(COMMAND_READ)
        .find(|(_, letter)| {
            let ends = *letter == '"' && !is_escaped;

            is_escaped = *letter == '\\' && !is_escaped;
            ends
        })
        .map_or_else(
            || value.char_indices().nth(COMMAND_READ).map_or(value.len(), |(at, _)| at),
            |(at, _)| at,
        );

    Some(&value[..end])
}

/// What a command is for, by the first thing it runs: tests, or Git.
fn command_work(command: &str) -> Option<&'static str> {
    let first = command
        .split("&&")
        .flat_map(|part| part.split([';', '|']))
        .flat_map(|part| part.split("\\n"))
        .map(str::trim)
        .find(|part| {
            let word = part.split_whitespace().next().unwrap_or_default();

            !matches!(word, "" | "cd" | "pushd" | "export" | "set" | "Set-Location")
        })?;
    // `NAME=value` before a program is not the program
    let mut words = first
        .split_whitespace()
        .skip_while(|word| word.split_once('=').is_some_and(|(name, _)| !name.starts_with('-')))
        .skip_while(|word| matches!(*word, "npx" | "bunx" | "pnpx" | "uvx" | "sudo" | "time"));
    let program = words.next()?;
    let program = program.rsplit(['/', '\\']).next()?.trim_end_matches(".exe");
    let next = words.next().unwrap_or_default();
    let is_test = |word: &str| word == "test" || word.starts_with("test:");

    match program {
        "git" | "gh" => Some("git"),
        "vitest" | "jest" | "pytest" | "mocha" | "phpunit" | "rspec" | "ctest" | "tox" => Some("test"),
        "playwright" | "cargo" | "go" | "dotnet" | "mvn" | "gradle" | "gradlew" | "make" | "deno"
            if is_test(next) => Some("test"),
        "npm" | "bun" | "yarn" | "pnpm"
            if is_test(next) || (next == "run" && words.next().is_some_and(is_test)) => Some("test"),
        "python" | "python3" | "py" if next == "-m" && matches!(words.next(), Some("pytest" | "unittest")) => {
            Some("test")
        }
        _ => None,
    }
}

/// What a tool is used for, when its name alone does not say it: a word of the app,
/// never the command or the file it was given.
fn tool_work(name: &str, input: &str) -> Option<&'static str> {
    match name {
        "Bash" | "PowerShell" => command_work(given(input, "command")?),
        "Edit" | "MultiEdit" | "Write" => {
            let extension = given(input, "file_path")?.rsplit_once('.')?.1.to_ascii_lowercase();

            Some(if PROSE.contains(&extension.as_str()) { "text" } else { "code" })
        }
        _ => None,
    }
}

/// What a provider tells the person in what it gives a hook (JSON with a `message`):
/// one line of it, with nothing a terminal or a file of states would act on.
pub fn message(input: &str) -> Option<String> {
    let sent: Value = serde_json::from_str(input).ok()?;
    let words: Vec<&str> = sent.get("message")?.as_str()?.split_whitespace().collect();
    let line: String = words
        .join(" ")
        .chars()
        .filter(|letter| !letter.is_control())
        .take(MESSAGE_MAX)
        .collect();

    (!line.is_empty()).then_some(line)
}

/// Whether what a provider tells the person is only that it waits for what to do
/// next, not that it asks something.
fn waits_for_a_prompt(input: &str) -> bool {
    serde_json::from_str::<Value>(input).is_ok_and(|sent| {
        sent.get("notification_type").and_then(Value::as_str) == Some("idle_prompt")
    })
}

/// A line of a state file: a state, and the tool after a colon when it was told.
/// Or what happened with its subagents.
fn read_state(line: &str) -> Option<Told> {
    let (state, detail) = match line.split_once(':') {
        Some((state, detail)) => (state, Some(detail).filter(|detail| !detail.is_empty())),
        None => (line, None),
    };

    if state == JOB_LINE {
        return Some(Told {
            jobs: Some(serde_json::from_str(detail?).ok()?),
            ..Told::default()
        });
    }

    if state == WORKER_LINE {
        return Some(Told {
            workers: Some(serde_json::from_str(detail?).ok()?),
            ..Told::default()
        });
    }

    STATES.contains(&state).then(|| Told {
        state: Some(state.to_string()),
        detail: detail.map(str::to_string),
        ..Told::default()
    })
}

/// A path as a hook command takes it in any shell: forward slashes, in quotes.
fn quoted(path: &Path) -> String {
    format!("\"{}\"", path.to_string_lossy().replace('\\', "/"))
}

/// The settings that make Claude Code report its state to a file, and how much of the
/// subscription is used to the one beside it. `own` is the status line of the person,
/// which goes on being the one they see.
pub fn claude_settings(program: &Path, state_file: &Path, own: Option<Value>) -> Value {
    let hooks: serde_json::Map<String, Value> = CLAUDE_HOOKS
        .iter()
        .map(|(event, state)| {
            let command = format!(
                "{} {HOOK_COMMAND} {} {state}",
                quoted(program),
                quoted(state_file)
            );

            let mut entry = json!({ "hooks": [{ "type": "command", "command": command }] });

            // one that starts over after making room for itself may be in the middle of
            // its work: only a session the person starts is ready
            if *event == "SessionStart" {
                entry["matcher"] = json!("startup|resume|clear");
            }

            ((*event).to_string(), json!([entry]))
        })
        .collect();

    let usage = format!(
        "{} {} {}",
        quoted(program),
        crate::usage::USAGE_COMMAND,
        quoted(&state_file.with_extension("flow"))
    );

    json!({ "hooks": hooks, "statusLine": crate::usage::settings(&usage, own) })
}

/// What `vektora hook <file> <state> [tool|after|message|said|worker]` does: adds the state to the file,
/// with the name of the tool the provider is about to use, or what it tells the
/// person, when it is asked for. It says nothing and never fails the tool that
/// called it.
///
/// `input` gives what the provider sent the hook; it is only read when asked for.
pub fn hook(args: &[String], input: impl FnOnce() -> String) {
    let (file, state) = match args {
        [file, state] => (file, state),
        [file, state, more] if more == HOOK_TOOL => {
            let input = input();

            // the tool waits for this hook: how the file was is kept before it changes
            crate::history::before_edit(&input);
            // and the plan it shows is there to be copied while it waits for a yes
            keep_answers(&Path::new(file).with_extension("flow"), &input);

            return told_lines(file, told(state, more, &input));
        }
        [file, state, more] if [HOOK_AFTER, HOOK_MESSAGE, HOOK_WORKER].contains(&more.as_str()) => {
            return told_lines(file, told(state, more, &input()));
        }
        [file, state, more] if more == HOOK_SAID => {
            // what it says to the app goes where its verdicts do: beside its state
            let input = input();
            let said = Path::new(file).with_extension("flow");

            if let Some(session) = crate::agent_session::told(&input) {
                crate::agent_session::keep(&said, &session);
            }
            if let Some(text) = crate::commit::said(&input) {
                crate::commit::keep(&said, &text);
            }
            keep_answers(&said, &input);
            if let Some(prompt) = crate::prompts::told(&input) {
                crate::prompts::keep_for_person(&prompt);
                tell(&said, &crate::prompts::line(&prompt));
            }

            return told_lines(file, told(state, HOOK_SAID, &input));
        }
        _ => return,
    };

    state_line(file, state, None);
}

/// Leaves what Claude wrote to be copied where the app reads it.
fn keep_answers(said: &Path, input: &str) {
    let (texts, is_past) = crate::answer::told(input);

    for text in texts {
        crate::answer::keep(said, &text, is_past);
    }
}

/// What an event of Claude says of what it is at: its state, and what goes with it. The
/// words are the ones its hooks are written with.
pub fn told(state: &str, more: &str, input: &str) -> Option<Told> {
    if !STATES.contains(&state) {
        return None;
    }

    // what is in the background is not what it is at: it never changes its state
    match (state_told(state, more, input), crate::jobs::told(input)) {
        (told, None) => told,
        (told, jobs) => Some(Told {
            jobs,
            ..told.unwrap_or_default()
        }),
    }
}

fn state_told(state: &str, more: &str, input: &str) -> Option<Told> {

    let is = |state: &str, detail| {
        Some(Told {
            state: Some(state.to_string()),
            detail,
            ..Told::default()
        })
    };

    match more {
        // what a subagent is about to do is not what the agent does
        HOOK_TOOL if worker_of(input).is_some() => None,
        HOOK_TOOL => is(
            state,
            tool_name(input).map(|name| match tool_work(&name, input) {
                Some(work) => format!("{name}:{work}"),
                None => name,
            }),
        ),
        HOOK_AFTER => Some(after_tool(input)),
        HOOK_WORKER => worker_event(input),
        HOOK_SESSION => Some(Told::default()),
        // told that the agent waits for what to do next, the person is not needed for
        // anything: it is ready, as when its turn ended
        HOOK_MESSAGE if waits_for_a_prompt(input) => is("idle", None),
        HOOK_MESSAGE => is(state, message(input)),
        HOOK_SAID if state == "idle" => Some(rest(state, input)),
        _ => is(state, None),
    }
}

/// Adds what an event told to the file of an agent.
fn told_lines(file: &str, told: Option<Told>) {
    let Some(told) = told else {
        return;
    };

    // who it left at work goes first: with them, its state is another one
    if let Some(line) = told.workers.and_then(|news| serde_json::to_string(&news).ok()) {
        tell(Path::new(file), &format!("{WORKER_LINE}:{line}"));
    }
    if let Some(line) = told.jobs.and_then(|news| serde_json::to_string(&news).ok()) {
        tell(Path::new(file), &format!("{JOB_LINE}:{line}"));
    }
    if let Some(state) = told.state {
        state_line(file, &state, told.detail);
    }
}

/// Adds a line to what an agent says to the app, in one go: other hooks write in the same
/// file at the same time, and a line in two parts would have theirs in the middle.
fn tell(file: &Path, line: &str) {
    let _ = OpenOptions::new()
        .append(true)
        .create(true)
        .open(file)
        .and_then(|mut file| file.write_all(format!("{line}\n").as_bytes()));
}

/// Adds a state to the file of an agent, with what goes with it.
fn state_line(file: &str, state: &str, detail: Option<String>) {
    if !STATES.contains(&state) {
        return;
    }

    let line = match detail {
        Some(detail) => format!("{state}:{detail}"),
        None => state.to_string(),
    };
    let _ = OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)
        .and_then(|mut file| file.write_all(format!("{line}\n").as_bytes()));
}

/// What the provider sent a hook on its input: the start of it, enough to find the
/// name of a tool and its file, or to read whole what the person or the agent said.
pub fn hook_input() -> String {
    let mut text = Vec::new();
    let _ = std::io::stdin()
        .lock()
        .take(1024 * 1024)
        .read_to_end(&mut text);

    String::from_utf8_lossy(&text).into_owned()
}

/// An id no other agent of this machine has had.
pub fn new_id() -> String {
    static COUNT: AtomicU32 = AtomicU32::new(0);

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis());

    format!("{now:x}-{:x}", COUNT.fetch_add(1, Ordering::Relaxed))
}

/// The agents whose state is being followed.
#[derive(Default)]
pub struct AgentManager {
    /// The state file of each agent and how much of it has been read.
    watched: Mutex<HashMap<String, Watched>>,
    /// Whether the thread that follows them is running.
    following: AtomicBool,
}

impl AgentManager {
    /// Prepares an agent: what to run in a terminal for this provider to work from
    /// this harness, starting from a prompt when one is given. `dir` is where the
    /// files of running agents are kept, `program` is this very program.
    pub fn prepare(
        &self,
        dir: &Path,
        program: &Path,
        harness: &Harness,
        provider: &ProviderProfile,
        prompt: Option<&str>,
    ) -> io::Result<AgentLaunch> {
        self.prepare_with(
            dir,
            program,
            harness,
            provider,
            providers::session_args(provider, prompt),
            ClaudeExtras::default(),
        )
    }

    /// Prepares an agent whose session starts with these arguments: the ones of a
    /// new session, or the ones that take up one that was had before. `look` is what
    /// the settings of its tool say of how it looks.
    pub fn prepare_with(
        &self,
        dir: &Path,
        program: &Path,
        harness: &Harness,
        provider: &ProviderProfile,
        mut args: Vec<String>,
        extras: ClaudeExtras,
    ) -> io::Result<AgentLaunch> {
        let id = new_id();
        let mut env = provider.env.clone();
        let reports_state = provider.status_hooks == "claude";
        let panel_file = dir.join(format!("{id}.panel.json"));
        let flow_file = dir.join(format!("{id}.flow"));
        let mut state = None;

        fs::create_dir_all(dir)?;
        // where the agent says how its step of a flow went: `vektora flow done`
        fs::write(&flow_file, "")?;
        env.insert(
            crate::flow::FLOW_ENV.into(),
            flow_file.to_string_lossy().into_owned(),
        );
        env.insert("VEKTORA_AGENT_ID".into(), id.clone());
        // where the agent, or a tool of its harness, says which panel to show
        env.insert(
            "VEKTORA_PANEL_FILE".into(),
            panel_file.to_string_lossy().into_owned(),
        );

        if reports_state {
            let state_file = dir.join(format!("{id}.state"));
            let settings_file = dir.join(format!("{id}.settings.json"));

            fs::write(&state_file, "")?;

            let mut settings = claude_settings(
                program,
                &state_file,
                crate::usage::own_status_line(
                    Path::new(&harness.path),
                    crate::claude_config::Places::of(Some(provider)).home(),
                ),
            );

            for (name, value) in extras.settings {
                settings[name] = value;
            }

            fs::write(&settings_file, settings.to_string())?;
            args.splice(
                0..0,
                [
                    "--settings".to_string(),
                    settings_file.to_string_lossy().into_owned(),
                ],
            );

            if let Some(servers) = extras.servers {
                let servers_file = dir.join(format!("{id}.servers.json"));

                fs::write(&servers_file, servers.to_string())?;
                // in one word: written in two, it takes the words that follow as more files
                args.insert(0, format!("--mcp-config={}", servers_file.display()));
            }
            if let Some(plugin) = extras.plugin {
                args.insert(0, format!("--plugin-dir={}", plugin.display()));
            }
            state = Some((state_file, 0));
        }

        self.watched.lock().insert(
            id.clone(),
            Watched {
                state,
                harness: PathBuf::from(&harness.path),
                panel_file,
                panel_seen: None,
                flow: (flow_file, 0),
            },
        );

        Ok(AgentLaunch {
            id,
            title: harness.name.clone(),
            command: providers::locate(provider)
                .map(|path| path.to_string_lossy().into_owned())
                .unwrap_or_else(|| provider.command.clone()),
            args,
            cwd: harness.path.clone(),
            env,
            reports_state,
            panel: None,
            panel_error: String::new(),
            mode: String::new(),
        })
    }

    /// What the agents said since the last time: of each, the last state it gave and
    /// all that happened with its subagents, in order.
    pub fn poll(&self) -> Vec<AgentState> {
        let mut changed = Vec::new();

        for (id, watched) in self.watched.lock().iter_mut() {
            let Some((file, read)) = watched.state.as_mut() else {
                continue;
            };
            let Ok(mut opened) = fs::File::open(&*file) else {
                continue;
            };
            let length = opened.metadata().map_or(0, |metadata| metadata.len());

            if length <= *read || opened.seek(SeekFrom::Start(*read)).is_err() {
                continue;
            }

            let mut added = String::new();

            if opened.read_to_string(&mut added).is_err() {
                continue;
            }
            // a line being written is left for the next time
            let Some(end) = added.rfind('\n') else {
                continue;
            };

            *read += end as u64 + 1;

            let from = changed.len();

            for told in added[..end].lines().filter_map(read_state) {
                // a state right after another one leaves that one behind
                if told.workers.is_none()
                    && told.jobs.is_none()
                    && changed[from..]
                        .last()
                        .is_some_and(|last: &AgentState| last.workers.is_none() && last.jobs.is_none())
                {
                    changed.pop();
                }

                changed.push(AgentState {
                    id: id.clone(),
                    state: told.state,
                    detail: told.detail,
                    workers: told.workers,
                    jobs: told.jobs.map(|news| crate::jobs::settle(id, news)),
                });
            }
        }

        changed
    }

    /// Follows the verdict of an agent that runs with no terminal: gives the file
    /// it is to write it in.
    pub fn watch_verdict(&self, dir: &Path, id: &str) -> io::Result<PathBuf> {
        let flow_file = dir.join(format!("{id}.flow"));

        fs::create_dir_all(dir)?;
        fs::write(&flow_file, "")?;
        self.watched.lock().insert(
            id.to_string(),
            Watched {
                state: None,
                harness: PathBuf::new(),
                panel_file: dir.join(format!("{id}.panel.json")),
                panel_seen: None,
                flow: (flow_file.clone(), 0),
            },
        );

        Ok(flow_file)
    }

    /// What agents said to the app since the last time (the verdict of a step, a
    /// commit message), each line with the agent that wrote it, in the order each
    /// wrote them.
    pub fn poll_said(&self) -> Vec<(String, String)> {
        let mut said = Vec::new();

        for (id, watched) in self.watched.lock().iter_mut() {
            let (file, read) = &mut watched.flow;
            let Ok(mut opened) = fs::File::open(&*file) else {
                continue;
            };
            let length = opened.metadata().map_or(0, |metadata| metadata.len());

            if length <= *read || opened.seek(SeekFrom::Start(*read)).is_err() {
                continue;
            }

            let mut added = String::new();

            if opened.read_to_string(&mut added).is_err() {
                continue;
            }
            // a line being written is left for the next time
            let Some(end) = added.rfind('\n') else {
                continue;
            };

            *read += end as u64 + 1;
            said.extend(
                added[..end]
                    .lines()
                    .map(|line| (id.clone(), line.to_string())),
            );
        }

        said
    }

    /// The agents that wrote their panel file since the last time, each with what it
    /// says now.
    pub fn poll_panels(&self) -> Vec<PanelRequest> {
        let mut changed = Vec::new();

        for (id, watched) in self.watched.lock().iter_mut() {
            let written = fs::metadata(&watched.panel_file)
                .and_then(|metadata| metadata.modified())
                .ok();

            if written.is_none() || written == watched.panel_seen {
                continue;
            }

            watched.panel_seen = written;
            changed.push(PanelRequest {
                id: id.clone(),
                harness: watched.harness.clone(),
                spec: fs::read_to_string(&watched.panel_file)
                    .ok()
                    .and_then(|text| serde_json::from_str(&text).ok()),
            });
        }

        changed
    }

    /// Takes the job of following the agents: `true` for the one caller that gets it.
    pub fn start_following(&self) -> bool {
        !self.following.swap(true, Ordering::SeqCst)
    }

    /// Gives the job back when no agent is left. `true` when it was given back: the
    /// one following stops. An agent that came in meanwhile keeps it going.
    pub fn stop_following(&self) -> bool {
        if self.is_watching() {
            return false;
        }

        self.following.store(false, Ordering::SeqCst);

        !(self.is_watching() && self.start_following())
    }

    /// Whether any agent is being followed.
    pub fn is_watching(&self) -> bool {
        !self.watched.lock().is_empty()
    }

    /// Stops following an agent and removes its files.
    pub fn end(&self, dir: &Path, id: &str) {
        if let Some(watched) = self.watched.lock().remove(id) {
            if let Some((state_file, _)) = watched.state {
                let _ = fs::remove_file(state_file);
                let _ = fs::remove_file(dir.join(format!("{id}.settings.json")));
                let _ = fs::remove_file(dir.join(format!("{id}.servers.json")));
            }
            let _ = fs::remove_file(watched.panel_file);
            let _ = fs::remove_file(watched.flow.0);
        }
    }

    /// Stops following every agent and removes their files.
    pub fn end_all(&self, dir: &Path) -> Vec<String> {
        let ids: Vec<String> = self.watched.lock().keys().cloned().collect();

        for id in &ids {
            self.end(dir, id);
        }

        ids
    }

    /// Removes the files agents of an earlier run of the app left behind.
    pub fn clean(dir: &Path) {
        let _ = fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn harness(path: &Path) -> Harness {
        Harness {
            name: "Reviews".into(),
            path: path.to_string_lossy().into_owned(),
            ..Harness::default()
        }
    }

    fn claude() -> ProviderProfile {
        ProviderProfile {
            id: "claude".into(),
            command: "vektora-no-such-claude".into(),
            prompt_args: vec!["{prompt}".into()],
            status_hooks: "claude".into(),
            env: BTreeMap::from([("TEAM".to_string(), "x".to_string())]),
            ..ProviderProfile::default()
        }
    }

    #[test]
    fn an_agent_starts_in_its_harness_with_hooks_and_its_prompt() {
        let dir = tempfile::tempdir().unwrap();
        let manager = AgentManager::default();
        let program = Path::new(r"C:\Apps\Vektora\vektora.exe");
        let launch = manager
            .prepare(
                dir.path(),
                program,
                &harness(dir.path()),
                &claude(),
                Some("/start list"),
            )
            .unwrap();

        assert_eq!(launch.title, "Reviews");
        assert_eq!(launch.cwd, dir.path().to_string_lossy());
        assert_eq!(launch.command, "vektora-no-such-claude");
        assert_eq!(launch.args[0], "--settings");
        assert_eq!(launch.args[2], "/start list");
        assert_eq!(launch.env["TEAM"], "x");
        assert_eq!(launch.env["VEKTORA_AGENT_ID"], launch.id);
        assert!(launch.reports_state);

        let settings: Value =
            serde_json::from_str(&fs::read_to_string(&launch.args[1]).unwrap()).unwrap();
        let command = settings["hooks"]["Stop"][0]["hooks"][0]["command"]
            .as_str()
            .unwrap();

        assert!(
            command.starts_with("\"C:/Apps/Vektora/vektora.exe\" hook \""),
            "{command}"
        );
        assert!(command.ends_with(".state\" idle said"), "{command}");
        assert_eq!(
            settings["hooks"]["Notification"][0]["hooks"][0]["type"],
            "command"
        );
    }

    #[test]
    fn a_tool_with_no_hooks_is_started_as_it_is() {
        let dir = tempfile::tempdir().unwrap();
        let manager = AgentManager::default();
        let plain = ProviderProfile {
            status_hooks: String::new(),
            ..claude()
        };
        let launch = manager
            .prepare(
                dir.path(),
                Path::new("vektora"),
                &harness(dir.path()),
                &plain,
                None,
            )
            .unwrap();

        assert!(launch.args.is_empty() && !launch.reports_state);
        // it is still followed: any agent may name a panel
        assert!(manager.is_watching() && manager.poll().is_empty());
    }

    /// What Claude Code 2.1 gives its hooks when it starts a subagent, as it was seen.
    #[test]
    fn a_subagent_is_told_apart_from_the_agent_that_started_it() {
        const BY: &str = r#""agent_id":"a1","agent_type":"Explore","#;
        let worker = |text: &str| Worker {
            id: "a1".into(),
            kind: "Explore".into(),
            text: text.into(),
        };
        let news = |more: &str, input: String| told("working", more, &input).and_then(|told| told.workers);

        assert_eq!(
            news("worker", format!(r#"{{{BY}"hook_event_name":"SubagentStart"}}"#)),
            Some(WorkerNews::Started { worker: worker("") })
        );
        assert_eq!(
            news(
                "worker",
                format!(r#"{{{BY}"hook_event_name":"SubagentStop","last_assistant_message":"Found\nit"}}"#)
            ),
            Some(WorkerNews::Ended { worker: worker("Found it") })
        );
        // what it is for is said once it runs
        assert_eq!(
            told(
                "working",
                "after",
                r#"{"hook_event_name":"PostToolUse","tool_name":"Agent","tool_input":{"subagent_type":"Explore"},"tool_response":{"status":"async_launched","agentId":"a1","description":"Look at things"}}"#
            )
            .unwrap(),
            Told {
                state: Some("working".into()),
                detail: None,
                workers: Some(WorkerNews::Known { worker: worker("Look at things") }),
                jobs: Some(crate::jobs::JobNews::Started {
                    job: crate::jobs::Job {
                        id: "a1".into(),
                        kind: "subagent".into(),
                        text: "Look at things".into(),
                        ..Default::default()
                    },
                }),
            }
        );
        // the tools it uses are not the ones of the agent, even in an input that was cut
        let tool = format!(r#"{{{BY}"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{{"command":"ec"#);

        assert_eq!(told("working", "tool", &tool), None);
        assert_eq!(
            told("working", "after", &tool).unwrap(),
            Told {
                workers: Some(WorkerNews::Busy { worker: worker("") }),
                ..Told::default()
            }
        );
        // a tool given a text that names one is of the agent
        assert_eq!(
            told("working", "tool", r#"{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"\"agent_id\":\"a1\""}}"#)
                .unwrap()
                .detail
                .as_deref(),
            Some("Bash")
        );
    }

    #[test]
    fn an_agent_that_leaves_subagents_at_work_is_not_done() {
        let end = |tasks: &str| {
            told(
                "idle",
                "said",
                &format!(r#"{{"hook_event_name":"Stop","last_assistant_message":"All set","background_tasks":[{tasks}]}}"#),
            )
            .unwrap()
        };
        let left = end(
            r#"{"id":"a1","type":"subagent","status":"running","description":"Look","agent_type":"Explore"},{"id":"b1","type":"shell","status":"running"}"#,
        );

        assert_eq!(left.state.as_deref(), Some("working"));
        assert_eq!(left.detail, None);
        assert!(matches!(left.workers, Some(WorkerNews::Left { workers }) if workers.len() == 1));

        // a server left running is not somebody at work
        let done = end(r#"{"id":"b1","type":"shell","status":"running"}"#);

        assert_eq!(done.state.as_deref(), Some("idle"));
        assert_eq!(done.detail.as_deref(), Some("All set"));
        assert_eq!(done.workers, Some(WorkerNews::Left { workers: Vec::new() }));
    }

    #[test]
    fn what_happened_with_the_subagents_is_all_told_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let manager = AgentManager::default();
        let launch = manager
            .prepare(dir.path(), Path::new("vektora"), &harness(dir.path()), &claude(), None)
            .unwrap();
        let file = dir.path().join(format!("{}.state", launch.id));
        let say = |state: &str, more: &str, input: &str| {
            hook(
                &[file.to_string_lossy().into_owned(), state.into(), more.into()],
                || input.to_string(),
            );
        };
        let event = |name: &str| format!(r#"{{"agent_id":"a1","agent_type":"Plan","hook_event_name":"{name}"}}"#);

        say("working", "worker", &event("SubagentStart"));
        say("working", "after", r#"{"hook_event_name":"PostToolUse","tool_name":"Read"}"#);
        say("working", "tool", r#"{"hook_event_name":"PreToolUse","tool_name":"Bash"}"#);
        say("working", "worker", &event("SubagentStop"));

        let mut told = manager.poll();

        // that it ended is also told of what is in the background, on its own
        assert!(matches!(
            told.pop().and_then(|last| last.jobs),
            Some(crate::jobs::JobNews::Ended { id }) if id == "a1"
        ));
        assert_eq!(told.len(), 3, "{told:?}");
        assert!(matches!(told[0].workers, Some(WorkerNews::Started { .. })));
        assert_eq!(told[1].detail.as_deref(), Some("Bash"));
        assert!(matches!(told[2].workers, Some(WorkerNews::Ended { .. })) && told[2].state.is_none());
    }

    #[test]
    fn the_last_state_a_hook_wrote_is_the_one_reported_once() {
        let dir = tempfile::tempdir().unwrap();
        let manager = AgentManager::default();
        let launch = manager
            .prepare(
                dir.path(),
                Path::new("vektora"),
                &harness(dir.path()),
                &claude(),
                None,
            )
            .unwrap();
        let file = dir.path().join(format!("{}.state", launch.id));
        let say = |state: &str| {
            hook(
                &[file.to_string_lossy().into_owned(), state.to_string()],
                String::new,
            )
        };

        assert!(manager.poll().is_empty());

        say("working");
        say("waiting");
        // what is not a state is not written
        say("anything");

        let state = |state: &str| {
            vec![AgentState {
                id: launch.id.clone(),
                state: Some(state.to_string()),
                detail: None,
                workers: None,
                jobs: None,
            }]
        };

        assert_eq!(manager.poll(), state("waiting"));
        assert!(manager.poll().is_empty());

        say("idle");

        assert_eq!(manager.poll(), state("idle"));

        manager.end(dir.path(), &launch.id);

        assert!(!file.exists() && !manager.is_watching());
    }

    #[test]
    fn one_follower_at_a_time_while_there_are_agents() {
        let dir = tempfile::tempdir().unwrap();
        let manager = AgentManager::default();
        let launch = manager
            .prepare(
                dir.path(),
                Path::new("vektora"),
                &harness(dir.path()),
                &claude(),
                None,
            )
            .unwrap();

        assert!(manager.start_following());
        assert!(!manager.start_following());
        assert!(!manager.stop_following(), "an agent is still running");

        assert_eq!(manager.end_all(dir.path()), [launch.id.clone()]);
        assert!(manager.end_all(dir.path()).is_empty());

        assert!(manager.stop_following());
        assert!(manager.start_following());
    }

    #[test]
    fn a_panel_an_agent_writes_is_read_each_time_it_changes() {
        let dir = tempfile::tempdir().unwrap();
        let manager = AgentManager::default();
        let launch = manager
            .prepare(
                dir.path(),
                Path::new("vektora"),
                &harness(dir.path()),
                &claude(),
                None,
            )
            .unwrap();
        let file = PathBuf::from(&launch.env["VEKTORA_PANEL_FILE"]);

        assert!(manager.poll_panels().is_empty());

        fs::write(
            &file,
            r#"{ "title": "Board", "file": "report/index.html" }"#,
        )
        .unwrap();

        let asked = manager.poll_panels();

        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].id, launch.id);
        assert_eq!(asked[0].harness, dir.path());
        assert_eq!(asked[0].spec.as_ref().unwrap().file, "report/index.html");
        assert!(manager.poll_panels().is_empty());

        manager.end(dir.path(), &launch.id);

        assert!(!file.exists());
    }

    #[test]
    fn what_is_not_a_panel_is_told_apart_from_nothing_written() {
        let dir = tempfile::tempdir().unwrap();
        let manager = AgentManager::default();
        let launch = manager
            .prepare(
                dir.path(),
                Path::new("vektora"),
                &harness(dir.path()),
                &claude(),
                None,
            )
            .unwrap();

        fs::write(&launch.env["VEKTORA_PANEL_FILE"], "not json").unwrap();

        assert_eq!(manager.poll_panels()[0].spec, None);
    }

    #[test]
    fn a_hook_with_the_wrong_arguments_does_nothing() {
        hook(&[], || unreachable!("not asked for"));
        hook(&["only-one".to_string()], || unreachable!("not asked for"));
    }

    #[test]
    fn a_hook_before_a_tool_says_which_tool() {
        let dir = tempfile::tempdir().unwrap();
        let manager = AgentManager::default();
        let launch = manager
            .prepare(
                dir.path(),
                Path::new("vektora"),
                &harness(dir.path()),
                &claude(),
                None,
            )
            .unwrap();
        let file = dir
            .path()
            .join(format!("{}.state", launch.id))
            .to_string_lossy()
            .into_owned();
        let sent =
            r#"{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"ls"}}"#;

        hook(&[file.clone(), "working".into(), HOOK_TOOL.into()], || {
            sent.to_string()
        });

        assert_eq!(
            manager.poll(),
            vec![AgentState {
                id: launch.id.clone(),
                state: Some("working".into()),
                detail: Some("Bash".into()),
                workers: None,
                jobs: None,
            }]
        );

        // once the tool is done, no tool is named any more
        hook(&[file.clone(), "working".into()], || {
            unreachable!("not asked for")
        });

        assert_eq!(manager.poll()[0].detail, None);

        // what the person is told comes with the state it is told in, as one line
        hook(
            &[file.clone(), "waiting".into(), HOOK_MESSAGE.into()],
            || {
                r#"{"hook_event_name":"Notification","message":"Claude needs your permission\nto use Bash: ls"}"#
                .to_string()
            },
        );

        assert_eq!(
            manager.poll(),
            vec![AgentState {
                id: launch.id.clone(),
                state: Some("waiting".into()),
                detail: Some("Claude needs your permission to use Bash: ls".into()),
                workers: None,
                jobs: None,
            }]
        );
        assert_eq!(message(r#"{"message":"  "}"#), None);
        assert_eq!(message(r#"{"message":7}"#), None);
        assert_eq!(message("not json"), None);
        assert_eq!(
            message(&format!(r#"{{"message":"{}"}}"#, "a".repeat(900))).map(|kept| kept.len()),
            Some(MESSAGE_MAX)
        );

        // an input that names no tool still tells the state
        hook(&[file, "working".into(), HOOK_TOOL.into()], || {
            "not json".to_string()
        });

        assert_eq!(manager.poll()[0].detail, None);
    }

    #[test]
    fn a_tool_says_what_it_is_used_for_and_never_with_what() {
        let of = |tool: &str, given: Value| {
            let input = json!({ "tool_name": tool, "tool_input": given }).to_string();

            told("working", HOOK_TOOL, &input).unwrap().detail.unwrap()
        };
        let run = |command: &str| of("Bash", json!({ "command": command }));

        for command in [
            "npx vitest run", "bun run test", "npm test -- a", "cd \"C:/a b\" && cargo test --lib",
            "CI=1 pytest -q", "python -m pytest", "cd x\ngo test ./...", "npm run test:unit",
        ] {
            assert_eq!(run(command), "Bash:test", "{command}");
        }
        for command in ["git status", "cd a; gh pr list", "\"git\" log", "/usr/bin/git diff | cat"] {
            // a program in quotes is not told: it is only a command
            let work = if command.starts_with('"') { "Bash" } else { "Bash:git" };

            assert_eq!(run(command), work, "{command}");
        }
        for command in ["ls -la", "cat test.txt", "cargo build", "echo git", "cd a", "", "npm install"] {
            assert_eq!(run(command), "Bash", "{command}");
        }

        assert_eq!(of("Edit", json!({ "file_path": "C:\\a\\secret.TS", "old_string": "x" })), "Edit:code");
        assert_eq!(of("Write", json!({ "content": "\"file_path\":\"a.ts\"", "file_path": "/a/README.md" })), "Write:text");
        assert_eq!(of("Edit", json!({ "file_path": "/a/Makefile" })), "Edit");
        assert_eq!(of("Read", json!({ "file_path": "/a/b.ts" })), "Read");
        // cut in the middle of what it was given
        assert_eq!(
            told("working", HOOK_TOOL, r#"{"tool_name":"Bash","tool_input":{"command":"git comm"#).unwrap().detail.unwrap(),
            "Bash:git"
        );
    }

    #[test]
    fn finds_the_name_of_a_tool_in_what_a_provider_sends() {
        assert_eq!(
            tool_name(r#"{"tool_name": "mcp__files__read"}"#).as_deref(),
            Some("mcp__files__read")
        );
        assert_eq!(
            tool_name(r#"{"tool_name":"Edit","tool_input":{"content":"cut he"#).as_deref(),
            Some("Edit")
        );
        assert_eq!(tool_name(r#"{"tool_name":"rm -rf \"x\""}"#), None);
        assert_eq!(tool_name(r#"{"tool":"Edit"}"#), None);
        assert_eq!(tool_name(""), None);
    }

    #[test]
    fn the_settings_ask_for_the_tool_before_it_runs() {
        let settings = claude_settings(Path::new("vektora"), Path::new("state"), None);
        let command = |event: &str| {
            settings["hooks"][event][0]["hooks"][0]["command"]
                .as_str()
                .unwrap()
                .to_string()
        };

        assert!(command("PreToolUse").ends_with("working tool"));
        assert!(command("PostToolUse").ends_with("working after"));
    }
    #[test]
    fn an_agent_that_waits_for_a_prompt_is_ready_not_asking() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a1.state").to_string_lossy().into_owned();
        let tell = |input: &'static str| {
            hook(&[file.clone(), "waiting".into(), HOOK_MESSAGE.into()], || input.into());
        };

        tell(r#"{"hook_event_name":"Notification","notification_type":"idle_prompt","message":"Claude is waiting for your input"}"#);
        tell(r#"{"hook_event_name":"Notification","notification_type":"permission_prompt","message":"Claude needs your permission to use Bash"}"#);

        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            "idle\nwaiting:Claude needs your permission to use Bash\n"
        );
    }

    #[test]
    fn the_end_of_a_turn_hands_over_the_commit_message_it_wrote() {
        let dir = tempfile::tempdir().unwrap();
        let agents = AgentManager::default();
        let flow = agents.watch_verdict(dir.path(), "a1").unwrap();
        let state = dir.path().join("a1.state").to_string_lossy().into_owned();
        let end = |said: &str| {
            let input = json!({ "hook_event_name": "Stop", "last_assistant_message": said });

            hook(&[state.clone(), "idle".into(), HOOK_SAID.into()], || {
                input.to_string()
            });
        };

        // a turn that wrote none only tells its state
        end("All done.");
        assert!(agents.poll_said().is_empty());

        // what the hook is told of its session is handed over too
        hook(&[state.clone(), "working".into(), HOOK_SAID.into()], || {
            r#"{"hook_event_name":"UserPromptSubmit","permission_mode":"plan","model":"opus"}"#.into()
        });

        let told = agents.poll_said();
        let session = crate::agent_session::read(&told[0].0, &told[0].1).unwrap();

        assert_eq!((session.id.as_str(), session.mode.as_str()), ("a1", "plan"));

        end("<commit-message>\nfeat(git) ✨: add the type picker\n\nWhy.\n</commit-message>");

        let said = agents.poll_said();

        assert_eq!(said.len(), 1);
        assert_eq!(said[0].0, "a1");
        assert_eq!(
            crate::commit::read(&said[0].1).unwrap(),
            "feat(git) ✨: add the type picker\n\nWhy."
        );
        assert_eq!(fs::read_to_string(&state).unwrap(), "worker:{\"event\":\"left\",\"workers\":[]}\nidle:All done.\nworking\nworker:{\"event\":\"left\",\"workers\":[]}\nidle\n");
        assert_eq!(flow, dir.path().join("a1.flow"));
    }

    #[test]
    fn the_verdicts_of_an_agent_are_given_once_in_their_order() {
        let dir = tempfile::tempdir().unwrap();
        let agents = AgentManager::default();
        let file = agents.watch_verdict(dir.path(), "a1").unwrap();
        let given = Some(file.to_string_lossy().into_owned());
        let words = |text: &[&str]| {
            text.iter()
                .map(|word| (*word).to_string())
                .collect::<Vec<_>>()
        };

        let verdicts = |agents: &AgentManager| -> Vec<crate::flow::Verdict> {
            agents
                .poll_said()
                .into_iter()
                .filter_map(|(id, line)| {
                    crate::flow::read(&line).map(|(ok, text)| crate::flow::Verdict { id, ok, text })
                })
                .collect()
        };

        assert!(verdicts(&agents).is_empty());

        crate::flow::command(&words(&["done", "--fail", "tests fail"]), given.clone()).unwrap();
        crate::flow::command(&words(&["done", "--ok"]), given).unwrap();
        // what is not a verdict is passed over
        fs::OpenOptions::new()
            .append(true)
            .open(&file)
            .unwrap()
            .write_all(b"noise\n")
            .unwrap();

        let verdicts_given = verdicts(&agents);
        let verdicts = &verdicts_given;

        assert_eq!(verdicts.len(), 2);
        assert_eq!(
            (verdicts[0].ok, verdicts[0].text.as_str()),
            (false, "tests fail")
        );
        assert_eq!((verdicts[1].id.as_str(), verdicts[1].ok), ("a1", true));
        assert!(agents.poll_said().is_empty());

        agents.end(dir.path(), "a1");
        assert!(!file.exists());
    }
}
