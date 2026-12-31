//! What a program in a terminal of the app says to it, and what the app answers.
//!
//! Every terminal is given a word of its own (`VEKTORA_LINK_KEY`), which tells which
//! one speaks and is worth nothing once its process ends. A program connects to the
//! loopback, says one line of JSON with that word, and waits for one line back. The
//! hooks of the plugin of Claude speak this way (`vektora-cli link …`): what Claude asks
//! waits here until the person answers it, in the page or in the terminal.
//!
//! Anything that runs in a terminal can speak as its terminal does. So nothing that comes
//! this way is an answer, only questions; and no answer, a wrong one or an app that is
//! gone all mean the same: Claude asks in its terminal, as it always did.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The port the app listens on, for the programs of its terminals.
pub const PORT_ENV: &str = "VEKTORA_LINK";
/// The word of a terminal.
pub const KEY_ENV: &str = "VEKTORA_LINK_KEY";
/// The pane a terminal is in.
pub const PANE_ENV: &str = "VEKTORA_PANE_ID";

/// How long the first line of a program is waited for.
const PATIENCE: Duration = Duration::from_secs(5);
/// How often it is looked whether who asks is still there.
const LOOK: Duration = Duration::from_millis(150);
/// The most a program says. What is longer could not be read whole by the person: it is
/// left to the terminal.
const LONGEST: u64 = 1024 * 1024;
/// The programs heard at once.
const MOST_HEARD: usize = 48;
/// The questions one terminal can have waiting.
const MOST_WAITING: usize = 24;
/// The longest answer in words.
const WORDS_MAX: usize = 8_000;

/// What Claude calls the tools whose permission is something else.
const QUESTIONS: &str = "AskUserQuestion";
const PLAN: &str = "ExitPlanMode";

/// The modes a plan can be approved into. `auto` is here because the person asks for
/// it on the card of the plan, each time; a mode that checks nothing is never one.
const PLAN_MODES: [&str; 3] = ["default", "acceptEdits", "auto"];

/// What a program says.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Said {
    /// Claude asks for a permission, asks something, or shows its plan.
    Permission { input: Value },
    /// What Claude is at, as one of its hooks tells it.
    State {
        state: String,
        #[serde(default)]
        more: String,
        #[serde(default)]
        input: String,
    },
    /// Which tools the app offers to the Claude of this terminal.
    Tools,
    /// One of them is used.
    Use { name: String, input: Value },
}

/// A line of a program.
#[derive(Debug, Deserialize)]
struct Line {
    key: String,
    #[serde(flatten)]
    said: Said,
}

/// Something that waits for the person.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ask {
    pub id: String,
    pub pane_id: String,
    /// The tool Claude wants to use, as it calls it; for something it asks the app to
    /// do, the name of that with `vektora:` before it.
    pub tool: String,
    pub input: Value,
    /// The folder Claude works in.
    pub cwd: String,
    /// What it says could be allowed from now on.
    pub suggestions: Vec<Value>,
    /// The agent of its own that asks, when it is not itself.
    pub agent: String,
    /// When it was asked, in milliseconds since 1970.
    pub since: u64,
}

/// What the person says to it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Answer {
    Allow {
        /// What to allow from now on, by its place among what was suggested.
        #[serde(default)]
        suggestion: Option<usize>,
        /// The mode a plan goes on in.
        #[serde(default)]
        mode: Option<String>,
        /// Whether what the app is asked for is allowed for the rest of the session.
        #[serde(default)]
        always: bool,
        /// What a plan is approved with: Claude takes it into account as it goes on.
        #[serde(default)]
        note: String,
    },
    Deny {
        #[serde(default)]
        message: String,
    },
    /// An edit is made, with the text as the person left it.
    Edited { text: String },
    /// The answers, by question.
    Answers { answers: BTreeMap<String, String> },
    /// The person answers in the terminal.
    Release,
}

struct Waiting {
    ask: Ask,
    reply: Sender<Answer>,
}

/// What the app does with what comes.
pub trait Listener: Send + Sync {
    /// Whether what Claude asks is shown in the app.
    fn takes_asks(&self) -> bool;
    /// What waits changed.
    fn changed(&self);
    /// Claude told what it is at.
    fn state(&self, pane_id: &str, told: crate::agents::Told, input: &str);
    /// The tools offered to the Claude of a terminal.
    fn tools(&self, pane_id: &str) -> Value;
    /// Does what a tool asks, and gives what to tell Claude.
    fn act(&self, link: &Link, pane_id: &str, name: &str, input: &Value, gone: &dyn Fn() -> bool)
        -> Result<String, String>;
}

/// The terminals that can speak, and what waits for the person.
#[derive(Default)]
pub struct Link {
    port: OnceLock<u16>,
    /// The pane of each word.
    keys: Mutex<HashMap<String, String>>,
    waiting: Mutex<Vec<Waiting>>,
    /// What the person allowed for as long as a terminal lives, by its pane.
    granted: Mutex<HashSet<(String, String)>>,
    count: AtomicU64,
    heard: AtomicUsize,
}

/// A text the person wrote, as it is given to Claude.
fn words(text: &str) -> String {
    text.trim().chars().take(WORDS_MAX).collect()
}

/// What Claude is told of a no. Whatever it is, Claude Code shows it after an `Error:` of
/// its own, as all a hook turns down: also the words it writes itself for a person that
/// says no in its terminal.
fn refusal(message: &str) -> String {
    let message = words(message);

    if message.is_empty() {
        "The person said no. Ask them what they prefer before going on.".to_string()
    } else {
        message
    }
}

/// What a plan goes on with. A note goes at its end: Claude tells a plan that comes back
/// changed from the one it wrote, and goes by the new one. `None` with no plan to put it in.
fn approved(input: &Value, note: &str) -> Option<Value> {
    let note = words(note);
    let mut input = input.clone();

    if !note.is_empty() {
        let plan = input.get("plan")?.as_str()?.trim_end();

        input["plan"] = json!(format!("{plan}\n\n---\n\n{note}\n"));
    }

    Some(input)
}

/// What Claude is told of an answer, as its hook writes it. `None` leaves it to the
/// terminal: also for an answer that does not fit what was asked.
fn decision(ask: &Ask, answer: &Answer) -> Option<Value> {
    let decision = match answer {
        // an edit is put right among the differences, not here
        Answer::Release | Answer::Edited { .. } => return None,
        Answer::Deny { message } => json!({ "behavior": "deny", "message": refusal(message) }),
        Answer::Answers { answers } => {
            if ask.tool != QUESTIONS {
                return None;
            }

            let asked: Vec<&str> = ask
                .input
                .get("questions")?
                .as_array()?
                .iter()
                .filter_map(|question| question.get("question")?.as_str())
                .collect();
            let given: BTreeMap<&str, String> = asked
                .iter()
                .filter_map(|question| {
                    let text = words(answers.get(*question)?);

                    (!text.is_empty()).then_some((*question, text))
                })
                .collect();

            // one left unanswered is not answered for the person
            if asked.is_empty() || given.len() != asked.len() {
                return None;
            }

            let mut input = ask.input.clone();

            input["answers"] = json!(given);

            json!({ "behavior": "allow", "updatedInput": input })
        }
        Answer::Allow {
            suggestion,
            mode,
            note,
            ..
        } => match ask.tool.as_str() {
            // a question is not answered by allowing it
            QUESTIONS => return None,
            PLAN => {
                let mode = mode.as_deref().unwrap_or(PLAN_MODES[0]);

                if !PLAN_MODES.contains(&mode) {
                    return None;
                }

                // without its own input back, Claude goes on waiting in the terminal
                json!({
                    "behavior": "allow",
                    "updatedInput": approved(&ask.input, note)?,
                    "updatedPermissions":
                        [{ "type": "setMode", "mode": mode, "destination": "session" }],
                })
            }
            _ => match suggestion {
                None => json!({ "behavior": "allow" }),
                // only what Claude itself offered
                Some(place) => json!({
                    "behavior": "allow",
                    "updatedPermissions": [ask.suggestions.get(*place)?],
                }),
            },
        },
    };

    Some(json!({
        "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision },
    }))
}

/// How Claude calls the tools of the app: the ones of the server its plugin brings.
const OUR_TOOLS: &str = "mcp__plugin_vektora_vektora__";

/// Whether a tool of Claude is one the app offers, by its whole name.
fn is_ours(name: &str, offered: &Value) -> bool {
    name.strip_prefix(OUR_TOOLS).is_some_and(|name| {
        offered
            .as_array()
            .is_some_and(|tools| tools.iter().any(|tool| tool["name"] == name))
    })
}

/// How an edit that is on show among the differences is asked.
pub const PROPOSAL: &str = "vektora:proposal";

/// A path as it is compared.
fn comparable(path: &str) -> String {
    let path = path.replace('\\', "/");

    if cfg!(windows) {
        path.to_lowercase()
    } else {
        path
    }
}

/// The file an ask wants to edit, when that is what it is about.
fn edited(ask: &Ask) -> Option<String> {
    match ask.tool.as_str() {
        "Edit" | "MultiEdit" | "Write" => ask.input["file_path"].as_str(),
        PROPOSAL => ask.input["path"].as_str(),
        _ => None,
    }
    .map(comparable)
}

/// Whether two asks are of the same edit: the permission for it, and its differences.
/// Claude asks for both at once, and the first answer is the one that counts.
fn are_twins(one: &Ask, other: &Ask) -> bool {
    one.pane_id == other.pane_id
        && (one.tool == PROPOSAL) != (other.tool == PROPOSAL)
        && edited(one).is_some_and(|file| edited(other) == Some(file))
}

/// What a program says first. All of it has a time to come in: one that gives it letter by
/// letter would keep a place for ever.
fn first_line(mut stream: &TcpStream) -> Option<String> {
    let until = Instant::now() + PATIENCE;
    let mut text = Vec::new();
    let mut part = [0u8; 8192];

    while !text.ends_with(b"\n") && text.len() as u64 <= LONGEST {
        let left = until.checked_duration_since(Instant::now())?;

        // no time at all is not a time to wait
        stream
            .set_read_timeout(Some(left.max(Duration::from_millis(1))))
            .ok()?;

        match stream.read(&mut part).ok()? {
            0 => break,
            count => text.extend_from_slice(&part[..count]),
        }
    }

    stream.set_read_timeout(Some(PATIENCE)).ok()?;
    String::from_utf8(text).ok()
}

/// Whether who is on the other end went away. What it may still say is not read.
fn is_gone(stream: &TcpStream) -> bool {
    let mut byte = [0u8; 1];

    if stream.set_nonblocking(true).is_err() {
        return true;
    }

    let seen = stream.peek(&mut byte);
    let _ = stream.set_nonblocking(false);

    match seen {
        Ok(read) => read == 0,
        Err(error) => error.kind() != ErrorKind::WouldBlock,
    }
}

impl Link {
    /// Listens for as long as the app runs. An app that cannot listen still works:
    /// Claude asks in its terminals.
    pub fn listen(self: &Arc<Self>, listener: Arc<dyn Listener>) {
        let Ok(server) = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)) else {
            return;
        };
        let Ok(port) = server.local_addr().map(|address| address.port()) else {
            return;
        };

        let _ = self.port.set(port);
        let link = self.clone();

        std::thread::spawn(move || {
            for stream in server.incoming().flatten() {
                if link.heard.fetch_add(1, Ordering::SeqCst) >= MOST_HEARD {
                    link.heard.fetch_sub(1, Ordering::SeqCst);

                    continue;
                }

                let link = link.clone();
                let listener = listener.clone();

                std::thread::spawn(move || {
                    let _ = link.hear(stream, &*listener);

                    link.heard.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
    }

    /// Gives a terminal its word: what its process is started with, and the word to take
    /// back when it ends.
    pub fn open(&self, pane_id: &str) -> Option<(String, Vec<(&'static str, String)>)> {
        let port = self.port.get()?;
        let mut bytes = [0u8; 32];

        getrandom::fill(&mut bytes).ok()?;

        let key: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();

        self.keys.lock().insert(key.clone(), pane_id.to_string());

        Some((
            key.clone(),
            vec![
                (PORT_ENV, port.to_string()),
                (KEY_ENV, key),
                (PANE_ENV, pane_id.to_string()),
            ],
        ))
    }

    /// Takes the word of a terminal back: its process ended.
    pub fn close(&self, key: &str) {
        let pane = self.keys.lock().remove(key);

        if let Some(pane) = pane {
            self.granted.lock().retain(|(granted, _)| *granted != pane);
            self.release(&pane);
        }
    }

    /// Allows the same thing for as long as the terminal lives.
    pub fn grant(&self, pane_id: &str, what: String) {
        self.granted.lock().insert((pane_id.to_string(), what));
    }

    /// Whether the person allowed it already for that terminal.
    pub fn is_granted(&self, pane_id: &str, what: &str) -> bool {
        self.granted
            .lock()
            .contains(&(pane_id.to_string(), what.to_string()))
    }

    /// What waits for the person, the oldest first.
    pub fn asks(&self) -> Vec<Ask> {
        self.waiting
            .lock()
            .iter()
            .map(|waiting| waiting.ask.clone())
            .collect()
    }

    /// Gives the answer of the person. False when it does not wait any more. What decides
    /// an edit decides its twin too; the differences alone may be left, and the permission
    /// goes on waiting.
    pub fn answer(&self, id: &str, answer: Answer) -> bool {
        let mut waiting = self.waiting.lock();
        let Some(place) = waiting.iter().position(|waiting| waiting.ask.id == id) else {
            return false;
        };

        let answered = waiting.remove(place);
        let is_left = matches!(answer, Answer::Release) && answered.ask.tool == PROPOSAL;

        if !is_left {
            let twin = waiting
                .iter()
                .position(|other| are_twins(&answered.ask, &other.ask));

            if let Some(twin) = twin {
                let _ = waiting.remove(twin).reply.send(Answer::Release);
            }
        }

        answered.reply.send(answer).is_ok()
    }

    /// Leaves everything a terminal asked to it.
    pub fn release(&self, pane_id: &str) {
        self.waiting.lock().retain(|waiting| {
            let stays = waiting.ask.pane_id != pane_id;

            if !stays {
                let _ = waiting.reply.send(Answer::Release);
            }

            stays
        });
    }

    /// Lets go of what was answered in the terminal: Claude goes on, and does not say so
    /// to who waits with its card. What it asked is over once its tool ran, and all of it
    /// once the person asks for something else.
    fn settle(&self, pane_id: &str, input: &str) {
        let Ok(told) = serde_json::from_str::<Value>(input) else {
            return;
        };
        let event = told["hook_event_name"].as_str().unwrap_or_default();
        let is_over = |ask: &Ask| match event {
            "PostToolUse" | "PostToolUseFailure" => {
                told["tool_name"] == ask.tool.as_str()
                    && match ask.tool.as_str() {
                        // it comes back with the answers in it
                        "AskUserQuestion" => {
                            told["tool_input"]["questions"] == ask.input["questions"]
                        }
                        "ExitPlanMode" => true,
                        _ => told["tool_input"] == ask.input,
                    }
            }
            // what the app is asked to do has only its card
            "UserPromptSubmit" => !ask.tool.starts_with("vektora:"),
            _ => false,
        };

        self.waiting.lock().retain(|waiting| {
            let stays = waiting.ask.pane_id != pane_id || !is_over(&waiting.ask);

            if !stays {
                let _ = waiting.reply.send(Answer::Release);
            }

            stays
        });
    }

    /// Puts a question to the person and waits. `None` when who asked went away, or
    /// there is too much waiting already.
    pub fn ask(
        &self,
        mut ask: Ask,
        gone: &dyn Fn() -> bool,
        changed: &dyn Fn(),
    ) -> Option<(Ask, Answer)> {
        let (reply, answers) = channel();

        ask.id = format!("ask-{}", self.count.fetch_add(1, Ordering::Relaxed) + 1);
        ask.since = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_millis() as u64);

        {
            let mut waiting = self.waiting.lock();
            let mine = waiting
                .iter()
                .filter(|waiting| waiting.ask.pane_id == ask.pane_id)
                .count();

            if mine >= MOST_WAITING {
                return None;
            }

            waiting.push(Waiting {
                ask: ask.clone(),
                reply,
            });
        }
        changed();

        let answer = loop {
            match answers.recv_timeout(LOOK) {
                Ok(answer) => break Some(answer),
                Err(RecvTimeoutError::Timeout) if !gone() => {}
                Err(_) => break None,
            }
        };

        self.waiting.lock().retain(|waiting| waiting.ask.id != ask.id);
        changed();

        answer.map(|answer| (ask, answer))
    }

    /// Hears one program, and answers it.
    fn hear(&self, mut stream: TcpStream, listener: &dyn Listener) -> Option<()> {
        stream.set_read_timeout(Some(PATIENCE)).ok()?;
        stream.set_write_timeout(Some(PATIENCE)).ok()?;

        let text = first_line(&stream)?;

        // a page of a browser that found the port speaks HTTP: it is not a line of ours
        let line: Line = serde_json::from_str(text.trim()).ok()?;
        let pane = self.keys.lock().get(&line.key).cloned()?;
        let gone = || is_gone(&stream);
        let answer = match line.said {
            Said::State { state, more, input } => {
                self.settle(&pane, &input);
                if let Some(told) = crate::agents::told(&state, &more, &input) {
                    listener.state(&pane, told, &input);
                }

                json!({})
            }
            Said::Permission { input } => self
                .permission(&pane, &input, listener, &gone)
                .unwrap_or_else(|| json!({})),
            Said::Tools => listener.tools(&pane),
            Said::Use { name, input } => {
                match listener.act(self, &pane, &name, &input, &gone) {
                    Ok(text) => json!({ "text": text }),
                    Err(error) => json!({ "error": error }),
                }
            }
        };

        writeln!(stream, "{answer}").ok()
    }

    fn permission(
        &self,
        pane_id: &str,
        input: &Value,
        listener: &dyn Listener,
        gone: &dyn Fn() -> bool,
    ) -> Option<Value> {
        // the app asks for its own tools itself: asked by Claude too, it would be twice
        if input
            .get("tool_name")
            .and_then(Value::as_str)
            .is_some_and(|name| is_ours(name, &listener.tools(pane_id)))
        {
            return Some(json!({
                "hookSpecificOutput": {
                    "hookEventName": "PermissionRequest",
                    "decision": { "behavior": "allow" },
                },
            }));
        }
        if !listener.takes_asks() {
            return None;
        }

        let text = |name: &str| {
            input
                .get(name)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string()
        };
        let ask = Ask {
            id: String::new(),
            pane_id: pane_id.to_string(),
            tool: text("tool_name"),
            input: input.get("tool_input").cloned().unwrap_or_default(),
            cwd: text("cwd"),
            suggestions: input
                .get("permission_suggestions")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default(),
            agent: text("agent_type"),
            since: 0,
        };

        if ask.tool.is_empty() {
            return None;
        }
        let (ask, answer) = self.ask(ask, gone, &|| listener.changed())?;

        decision(&ask, &answer)
    }
}

/// Says a line to the app this terminal is of, and waits for its answer. `None` outside
/// its terminals, or when it does not answer.
pub fn say(said: Value) -> Option<Value> {
    say_until(said, |_| {})
}

/// The same, for who may stop waiting: it is given what breaks the wait.
pub fn say_until(said: Value, holds: impl FnOnce(TcpStream)) -> Option<Value> {
    let port: u16 = std::env::var(PORT_ENV).ok()?.parse().ok()?;
    let key = std::env::var(KEY_ENV).ok()?;

    say_to(port, &key, said, holds)
}

fn say_to(
    port: u16,
    key: &str,
    mut said: Value,
    holds: impl FnOnce(TcpStream),
) -> Option<Value> {
    said["key"] = json!(key);

    let text = said.to_string();

    if text.len() as u64 >= LONGEST {
        return None;
    }

    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&address, PATIENCE).ok()?;

    stream.write_all(format!("{text}\n").as_bytes()).ok()?;
    if let Ok(other) = stream.try_clone() {
        holds(other);
    }

    let mut answer = String::new();

    // however long the person takes: who runs this hook has its own limit
    BufReader::new(stream).read_line(&mut answer).ok()?;

    serde_json::from_str(answer.trim()).ok()
}

/// What `vektora link permission` and `vektora link state <state> [more]` do, as the
/// hooks of the plugin run them: give the app what Claude gave the hook, and print what
/// it decided. With nothing decided nothing is printed, and Claude goes on as always.
pub fn hook(args: &[String], input: impl FnOnce() -> String) -> Option<String> {
    // outside the app there is nobody to tell
    std::env::var_os(KEY_ENV)?;

    let said = match args {
        [kind] if kind == "permission" => {
            json!({ "kind": "permission", "input": serde_json::from_str::<Value>(&input()).ok()? })
        }
        [kind, state, more @ ..] if kind == "state" && more.len() < 2 => {
            // the agents of the app tell their state by the hooks they are started with
            if std::env::var_os("VEKTORA_AGENT_ID").is_some() {
                return None;
            }

            let more = more.first().cloned().unwrap_or_default();
            let input = if more.is_empty() { String::new() } else { input() };
            // this program runs with the variables of that Claude: its settings are the
            // ones of its account
            let input = crate::agent_session::with_saved(input, || {
                crate::claude_config::Places::of(None).home().to_path_buf()
            });

            // the tool waits for this hook: how the file was is kept before it changes
            if more == crate::agents::HOOK_TOOL {
                crate::history::before_edit(&input);
            }
            if let Some(prompt) = crate::prompts::told(&input) {
                crate::prompts::keep_for_person(&prompt);
            }

            json!({ "kind": "state", "state": state, "more": more, "input": input })
        }
        _ => return None,
    };
    let answer = say(said)?;

    answer
        .get("hookSpecificOutput")
        .is_some()
        .then(|| answer.to_string())
}

/// What Claude gave a hook, whole: the person must see all of what they allow. Longer
/// than what the app takes, it is given as nothing.
pub fn hook_input() -> String {
    let mut text = Vec::new();
    let read = std::io::stdin()
        .lock()
        .take(LONGEST + 1)
        .read_to_end(&mut text);

    match (read, String::from_utf8(text)) {
        (Ok(_), Ok(text)) if text.len() as u64 <= LONGEST => text,
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Heard {
        off: bool,
        states: Mutex<Vec<(String, String, Option<String>)>>,
    }

    impl Listener for Heard {
        fn takes_asks(&self) -> bool {
            !self.off
        }
        fn changed(&self) {}
        fn state(&self, pane: &str, told: crate::agents::Told, _: &str) {
            self.states
                .lock()
                .push((pane.into(), told.state.unwrap_or_default(), told.detail));
        }
        fn tools(&self, _: &str) -> Value {
            json!([])
        }
        fn act(
            &self,
            _: &Link,
            _: &str,
            name: &str,
            _: &Value,
            _: &dyn Fn() -> bool,
        ) -> Result<String, String> {
            Err(format!("no {name}"))
        }
    }

    fn started(heard: Arc<Heard>) -> (Arc<Link>, u16, String) {
        let link = Arc::new(Link::default());

        link.listen(heard);

        let (key, env) = link.open("pane-1").unwrap();

        assert_eq!(env[2], (PANE_ENV, "pane-1".to_string()));

        let port = env[0].1.parse().unwrap();

        (link, port, key)
    }

    fn permission(tool: &str, input: Value) -> Value {
        json!({ "kind": "permission", "input": {
            "tool_name": tool, "tool_input": input, "cwd": "C:/x",
            "permission_suggestions": [{ "type": "setMode", "mode": "acceptEdits" }],
        } })
    }

    /// Asks from another thread, and gives what waits once it does.
    fn asked(
        link: &Link,
        port: u16,
        key: &str,
        said: Value,
    ) -> (std::thread::JoinHandle<Option<Value>>, Ask) {
        let key = key.to_string();
        let asking = std::thread::spawn(move || say_to(port, &key, said, |_| {}));

        for _ in 0..200 {
            if let Some(ask) = link.asks().pop() {
                return (asking, ask);
            }
            std::thread::sleep(Duration::from_millis(10));
        }

        panic!("nothing waits");
    }

    fn allow() -> Answer {
        Answer::Allow {
            suggestion: None,
            mode: None,
            always: false,
            note: String::new(),
        }
    }

    #[test]
    fn an_edit_and_its_differences_are_answered_once() {
        let (link, port, key) = started(Arc::default());
        let edit = |file: &str| permission("Edit", json!({ "file_path": file }));
        let show = |path: &'static str| {
            let link = link.clone();
            let before = link.asks().len();
            let waiting = link.clone();
            let showing = std::thread::spawn(move || {
                let ask = Ask {
                    pane_id: "pane-1".into(),
                    tool: PROPOSAL.into(),
                    input: json!({ "path": path }),
                    ..Ask::default()
                };
                let from = Instant::now();

                link.ask(ask, &|| from.elapsed() > Duration::from_secs(5), &|| {})
                    .map(|(_, answer)| answer)
            });

            while waiting.asks().len() == before {
                std::thread::sleep(Duration::from_millis(5));
            }

            showing
        };
        let of = |tool: &str| {
            link.asks()
                .into_iter()
                .find(|ask| ask.tool == tool)
                .map(|ask| ask.id)
                .unwrap()
        };

        // allowed in its card, the differences have nothing more to say
        let (asking, _) = asked(&link, port, &key, edit("D:\\a.ts"));
        let showing = show("D:/a.ts");

        assert_eq!(link.asks().len(), 2);
        assert!(link.answer(&of("Edit"), allow()));
        assert!(matches!(showing.join().unwrap(), Some(Answer::Release)));
        assert!(asking.join().unwrap().unwrap()["hookSpecificOutput"].is_object());

        // decided among the differences, its card decides nothing
        let (asking, _) = asked(&link, port, &key, edit("D:/a.ts"));
        let showing = show("D:/a.ts");

        assert!(link.answer(&of(PROPOSAL), allow()));
        assert!(matches!(showing.join().unwrap(), Some(Answer::Allow { .. })));
        assert_eq!(asking.join().unwrap(), Some(json!({})));

        // the differences left alone, or those of another file, leave the card where it is
        let (asking, _) = asked(&link, port, &key, edit("D:/a.ts"));
        let showing = show("D:/a.ts");
        let other = show("D:/b.ts");

        assert!(link.answer(&of(PROPOSAL), Answer::Release));
        showing.join().unwrap();
        assert_eq!(link.asks().len(), 2);
        assert!(link.answer(&of(PROPOSAL), allow()));
        other.join().unwrap();
        assert_eq!(link.asks().len(), 1);
        assert!(link.answer(&of("Edit"), allow()));
        asking.join().unwrap();
    }

    #[test]
    fn what_claude_asks_waits_for_the_person_and_their_answer_goes_back() {
        let (link, port, key) = started(Arc::default());
        let (asking, ask) = asked(
            &link,
            port,
            &key,
            permission("Bash", json!({ "command": "ls" })),
        );

        assert_eq!(
            (ask.pane_id.as_str(), ask.tool.as_str(), ask.cwd.as_str()),
            ("pane-1", "Bash", "C:/x")
        );
        assert!(!link.answer("ask-99", allow()));
        assert!(link.answer(&ask.id, allow()));

        let told = asking.join().unwrap().unwrap();

        assert_eq!(told["hookSpecificOutput"]["decision"]["behavior"], "allow");
        assert!(link.asks().is_empty());
    }

    #[test]
    fn what_was_answered_in_the_terminal_waits_no_more() {
        let (link, port, key) = started(Arc::default());
        let ran = |command: &str| {
            json!({ "kind": "state", "state": "working", "more": "after", "input":
                json!({ "hook_event_name": "PostToolUse", "tool_name": "Bash",
                    "tool_input": { "command": command } }).to_string() })
        };
        let (asking, _) = asked(&link, port, &key, permission("Bash", json!({ "command": "ls" })));

        // another command ran: this one still waits
        say_to(port, &key, ran("pwd"), |_| {});
        assert_eq!(link.asks().len(), 1);
        say_to(port, &key, ran("ls"), |_| {});
        assert_eq!(asking.join().unwrap(), Some(json!({})));
        assert!(link.asks().is_empty());

        // a question comes back with its answers
        let questions = json!([{ "question": "Which?" }]);
        let (asking, _) = asked(
            &link,
            port,
            &key,
            permission("AskUserQuestion", json!({ "questions": questions })),
        );
        let input = json!({ "hook_event_name": "PostToolUse", "tool_name": "AskUserQuestion",
            "tool_input": { "questions": questions, "answers": { "Which?": "One" } } });

        say_to(
            port,
            &key,
            json!({ "kind": "state", "state": "working", "more": "after", "input": input.to_string() }),
            |_| {},
        );
        assert_eq!(asking.join().unwrap(), Some(json!({})));
    }

    #[test]
    fn a_word_of_no_terminal_or_of_one_that_ended_is_not_heard() {
        let (link, port, key) = started(Arc::default());
        let said = || permission("Bash", json!({}));

        assert_eq!(say_to(port, "0000", said(), |_| {}), None);

        // what waited when the terminal ended is let go with no decision
        let (asking, _) = asked(&link, port, &key, said());

        link.close(&key);

        assert_eq!(asking.join().unwrap(), Some(json!({})));
        assert_eq!(say_to(port, &key, said(), |_| {}), None);
        assert!(link.asks().is_empty());
    }

    #[test]
    fn with_the_cards_off_or_what_is_not_ours_nothing_is_decided() {
        let (link, port, key) = started(Arc::new(Heard {
            off: true,
            ..Heard::default()
        }));

        assert_eq!(
            say_to(port, &key, permission("Bash", json!({})), |_| {}),
            Some(json!({}))
        );

        // a page of a browser that found the port
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        let mut answer = String::new();

        stream
            .write_all(b"POST / HTTP/1.1\r\nHost: x\r\n\r\n{}")
            .unwrap();
        let _ = stream.read_to_string(&mut answer);

        assert_eq!(answer, "");
        assert!(link.asks().is_empty());
    }

    #[test]
    fn who_asked_and_went_away_waits_no_more() {
        let (link, port, key) = started(Arc::default());
        let mut said = permission("Bash", json!({}));

        said["key"] = json!(key);

        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();

        stream.write_all(format!("{said}\n").as_bytes()).unwrap();
        while link.asks().is_empty() {
            std::thread::sleep(Duration::from_millis(10));
        }
        drop(stream);
        for _ in 0..200 {
            if link.asks().is_empty() {
                return;
            }
            std::thread::sleep(Duration::from_millis(10));
        }

        panic!("it still waits");
    }

    #[test]
    fn a_state_told_by_a_hook_reaches_the_app_as_its_pane() {
        let heard = Arc::new(Heard::default());
        let (_link, port, key) = started(heard.clone());

        say_to(
            port,
            &key,
            json!({ "kind": "state", "state": "working", "more": "tool", "input": "{\"tool_name\":\"Read\"}" }),
            |_| {},
        );
        say_to(port, &key, json!({ "kind": "state", "state": "anything" }), |_| {});

        assert_eq!(
            *heard.states.lock(),
            vec![(
                "pane-1".to_string(),
                "working".to_string(),
                Some("Read".to_string())
            )]
        );
    }

    fn of(tool: &str, input: Value) -> Ask {
        Ask {
            id: "a".into(),
            pane_id: "p".into(),
            tool: tool.into(),
            input,
            cwd: String::new(),
            suggestions: vec![json!({ "type": "addRules" })],
            agent: String::new(),
            since: 0,
        }
    }

    #[test]
    fn an_answer_that_does_not_fit_what_was_asked_decides_nothing() {
        let bash = of("Bash", json!({ "command": "ls" }));
        let question = of(
            QUESTIONS,
            json!({ "questions": [{ "question": "A?" }, { "question": "B?" }] }),
        );
        let plan = of(PLAN, json!({ "plan": "x" }));
        let answers = |given: &[(&str, &str)]| Answer::Answers {
            answers: given
                .iter()
                .map(|(question, answer)| (question.to_string(), answer.to_string()))
                .collect(),
        };
        let mode = |mode: &str| Answer::Allow {
            suggestion: None,
            mode: Some(mode.into()),
            always: false,
            note: String::new(),
        };
        let suggestion = |place| Answer::Allow {
            suggestion: Some(place),
            mode: None,
            always: false,
            note: String::new(),
        };

        assert_eq!(decision(&bash, &Answer::Release), None);
        assert_eq!(decision(&bash, &suggestion(1)), None);
        assert_eq!(decision(&bash, &answers(&[("A?", "x")])), None);
        // a question is answered whole or left to the terminal
        assert_eq!(decision(&question, &allow()), None);
        assert_eq!(decision(&question, &answers(&[("A?", "x")])), None);
        assert_eq!(
            decision(&question, &answers(&[("A?", "x"), ("B?", " ")])),
            None
        );
        // a plan never goes on into a mode that asks for nothing
        assert_eq!(decision(&plan, &mode("bypassPermissions")), None);
        assert_eq!(decision(&plan, &mode("dontAsk")), None);
        // the automatic mode is one a plan is approved into, and only a plan
        assert_eq!(
            decision(&plan, &mode("auto")).unwrap()["hookSpecificOutput"]["decision"]
                ["updatedPermissions"][0]["mode"],
            "auto"
        );
        assert_eq!(
            decision(&bash, &mode("auto")).unwrap()["hookSpecificOutput"]["decision"],
            json!({ "behavior": "allow" })
        );

        let told = |ask: &Ask, answer: &Answer| {
            decision(ask, answer).unwrap()["hookSpecificOutput"]["decision"].clone()
        };

        assert_eq!(
            told(&bash, &suggestion(0))["updatedPermissions"],
            json!([{ "type": "addRules" }])
        );
        assert_eq!(
            told(&question, &answers(&[("A?", "x"), ("B?", "y"), ("C?", "z")]))["updatedInput"]
                ["answers"],
            json!({ "A?": "x", "B?": "y" })
        );
        assert_eq!(
            told(&plan, &allow())["updatedPermissions"][0]["mode"],
            "default"
        );
        assert_eq!(told(&plan, &allow())["updatedInput"], json!({ "plan": "x" }));
        assert_eq!(
            told(&bash, &Answer::Deny { message: " no ".into() })["message"],
            "no"
        );
    }

    #[test]
    fn a_plan_is_approved_with_what_the_person_says_of_it() {
        let with = |input: Value, note: &str| {
            let answer = Answer::Allow {
                suggestion: None,
                mode: None,
                always: false,
                note: note.into(),
            };

            decision(&of(PLAN, input), &answer)
                .map(|told| told["hookSpecificOutput"]["decision"]["updatedInput"].clone())
        };

        assert_eq!(
            with(json!({ "plan": "# A\n", "planFilePath": "a.md" }), " Use B. "),
            Some(json!({ "plan": "# A\n\n---\n\nUse B.\n", "planFilePath": "a.md" }))
        );
        assert_eq!(with(json!({ "plan": "# A\n" }), " "), Some(json!({ "plan": "# A\n" })));
        // with no plan to put it in it is not lost: it is left to the terminal
        assert_eq!(with(json!({}), "Use B."), None);
    }
}
