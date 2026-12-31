//! What the person asks the agents, kept on this computer to find it again: the hook of
//! each thing sent writes a line. What Claude itself keeps of before is read too, and
//! never written.

use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The file of what was asked, in the folder of the data of the app.
const FILE: &str = "prompts.jsonl";

/// The longest text that is kept of one.
const TEXT_MAX: usize = 40_000;

/// The most that are kept, and how many over that are let pass before the first go.
const MOST: usize = 5_000;
const SLACK: usize = 1_000;

/// How the report of a subagent begins, and the most of them that are listed: they are
/// long, and there are many. They do not take the place of what the person wrote.
const REPORT: &str = "<agent-message";
const MOST_REPORTS: usize = 500;

/// The same words said within this time, in milliseconds, are the same prompt: the app
/// and Claude both kept it.
const SAME: u64 = 10_000;

/// The most answers of Claude that are listed, and how much of its logs is read for them
/// at a time, in bytes: a person can have gigabytes.
const MOST_REPLIES: usize = 2_000;
const READ_MAX: u64 = 600_000_000;

/// How what starts a turn and no person wrote begins.
const NOT_TYPED: [&str; 6] = [
    "<task-notification>",
    "<system-reminder>",
    "<local-command-",
    "<command-name>",
    "<bash-",
    "[SYSTEM NOTIFICATION",
];

/// Something the person asked.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Prompt {
    /// When it was, in milliseconds since 1970.
    pub at: u64,
    pub text: String,
    /// The folder of the session it was said in.
    pub cwd: String,
    /// The session, as Claude names it.
    pub session: String,
    /// The account of Claude that kept it; empty for the main one.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub account_id: String,
    /// Whether Claude said it, and not the person.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_reply: bool,
}

/// A prompt, for the agent it was said to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Said {
    pub id: String,
    #[serde(flatten)]
    pub prompt: Prompt,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as u64)
}

/// The text as it is kept: its lines, with nothing a terminal would act on.
fn clean(text: &str) -> String {
    text.trim()
        .chars()
        .filter(|letter| matches!(letter, '\n' | '\t') || !letter.is_control())
        .take(TEXT_MAX)
        .collect()
}

fn words(value: &Value, name: &str) -> String {
    value
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

/// What the person asked, as the hook of a prompt is given it; nothing for any other
/// hook, nor for a turn that Claude starts by itself.
pub fn told(input: &str) -> Option<Prompt> {
    let value: Value = serde_json::from_str(input.trim()).ok()?;

    if words(&value, "hook_event_name") != "UserPromptSubmit" {
        return None;
    }

    let text = clean(value.get("prompt")?.as_str()?);

    if text.is_empty() || NOT_TYPED.iter().any(|start| text.starts_with(start)) {
        return None;
    }

    Some(Prompt {
        at: now(),
        text,
        cwd: words(&value, "cwd").replace('\\', "/"),
        session: words(&value, "session_id"),
        ..Prompt::default()
    })
}

/// The line a prompt is told to the app as, by the agent it was said to.
pub fn line(prompt: &Prompt) -> String {
    json!({ "prompt": prompt }).to_string()
}

/// The prompt a line holds; nothing when it is not one.
pub fn read(id: &str, line: &str) -> Option<Said> {
    let value: Value = serde_json::from_str(line.trim()).ok()?;
    let prompt: Prompt = serde_json::from_value(value.get("prompt")?.clone()).ok()?;

    (!prompt.text.is_empty()).then(|| Said {
        id: id.to_string(),
        prompt: Prompt {
            text: clean(&prompt.text),
            ..prompt
        },
    })
}

/// The settings of the person as they are now.
fn settings() -> Value {
    let text =
        fs::read_to_string(crate::config::config_dir().join(crate::config::CONFIG_FILE))
            .unwrap_or_default();

    serde_json::from_str(text.trim_start_matches('\u{feff}')).unwrap_or_default()
}

/// The account of Claude whose folder this is, by the settings; empty when it is none of
/// them, which is the main one.
fn account_of(settings: &Value, folder: Option<&str>) -> String {
    let Some(folder) = folder.filter(|folder| !folder.is_empty()) else {
        return String::new();
    };

    settings
        .pointer("/agents/accounts")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .find(|account| crate::harness::expand(&words(account, "configDir")) == Path::new(folder))
        .map(|account| words(account, "id"))
        .unwrap_or_default()
}

/// Keeps a prompt in the list of this person, when they want it kept.
pub fn keep_for_person(prompt: &Prompt) {
    let settings = settings();

    // what they ask is kept, unless they said it is not
    if settings.pointer("/agents/keepPrompts").and_then(Value::as_bool) != Some(false) {
        let folder = std::env::var(crate::config::ACCOUNT_DIR).ok();
        let prompt = Prompt {
            account_id: account_of(&settings, folder.as_deref()),
            ..prompt.clone()
        };
        let _ = keep(&crate::config::data_dir(), &prompt);
    }
}

/// Adds a prompt to the list. One line in one write: several hooks can do it at once.
pub fn keep(data_dir: &Path, prompt: &Prompt) -> std::io::Result<()> {
    let mut options = OpenOptions::new();

    fs::create_dir_all(data_dir)?;
    options.append(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;

        options.mode(0o600);
    }

    options
        .open(data_dir.join(FILE))?
        .write_all(format!("{}\n", json!(prompt)).as_bytes())
}

/// The lines of a file that say something, as they are read by `read`.
fn lines<T>(file: &Path, read: impl Fn(&Value) -> Option<T>) -> Vec<T> {
    let Ok(file) = fs::File::open(file) else {
        return Vec::new();
    };

    BufReader::new(file)
        .split(b'\n')
        .map_while(Result::ok)
        .filter_map(|line| read(&serde_json::from_slice(&line).ok()?))
        .collect()
}

/// What Claude kept of what it was asked, in its own folder. How it is written is not
/// promised: a line that is not understood is passed over.
fn of_claude(home: &Path) -> Vec<Prompt> {
    lines(&home.join("history.jsonl"), |value| {
        let text = clean(value.get("display")?.as_str()?);

        (!text.is_empty()).then(|| Prompt {
            at: value.get("timestamp").and_then(Value::as_u64).unwrap_or(0),
            text,
            cwd: words(value, "project").replace('\\', "/"),
            session: words(value, "sessionId"),
            ..Prompt::default()
        })
    })
}

/// What the person asked, the last first and each thing once. `claude` are the folders of
/// Claude, each with the account it is of, when what it kept is wanted too.
pub fn list(data_dir: &Path, claude: &[(String, PathBuf)]) -> Vec<Prompt> {
    let mut all: Vec<Prompt> = lines(&data_dir.join(FILE), |value| {
        serde_json::from_value(value.clone()).ok()
    });

    for (account, home) in claude {
        let kept = of_claude(home);

        // what the app kept says nothing of the account: the history of Claude does
        if !account.is_empty() {
            let sessions: std::collections::HashSet<&str> =
                kept.iter().map(|prompt| prompt.session.as_str()).collect();

            for prompt in &mut all {
                if !prompt.session.is_empty() && sessions.contains(prompt.session.as_str()) {
                    prompt.account_id.clone_from(account);
                }
            }
        }
        all.extend(kept.into_iter().map(|prompt| Prompt {
            account_id: account.clone(),
            ..prompt
        }));
    }
    all.sort_by_key(|prompt| std::cmp::Reverse(prompt.at));

    let mut seen: std::collections::HashMap<String, u64> = std::collections::HashMap::new();

    all.retain(|prompt| {
        let before = seen.insert(prompt.text.clone(), prompt.at);

        !prompt.text.is_empty()
            && before.is_none_or(|later| later.saturating_sub(prompt.at) > SAME)
    });
    newest(all)
}

/// What was read of the log of a session: they only grow, so the next time only what is
/// new is read.
#[derive(Default)]
struct Log {
    /// Up to where it was read, in whole lines.
    end: u64,
    /// The folder the session was started in.
    cwd: String,
    said: Vec<Prompt>,
}

static LOGS: LazyLock<Mutex<HashMap<PathBuf, Log>>> = LazyLock::new(Mutex::default);

/// The milliseconds since 1970 of a time as Claude writes it.
fn moment(text: &str) -> Option<u64> {
    let time = chrono::DateTime::parse_from_rfc3339(text).ok()?;

    u64::try_from(time.timestamp_millis()).ok()
}

/// What Claude tells the person in a line of its log; nothing in one of a subagent, of a
/// tool, or of what the program itself says in its name.
fn reply(value: &Value) -> Option<Prompt> {
    if words(value, "type") != "assistant"
        || value.get("isSidechain") == Some(&Value::Bool(true))
        || value.get("isApiErrorMessage") == Some(&Value::Bool(true))
    {
        return None;
    }

    let message = value.get("message")?;

    if words(message, "model") == "<synthetic>" {
        return None;
    }

    let text: Vec<&str> = message
        .get("content")?
        .as_array()?
        .iter()
        .filter(|part| words(part, "type") == "text")
        .filter_map(|part| part.get("text")?.as_str())
        .collect();
    let text = clean(&text.join("\n\n"));

    (!text.is_empty()).then(|| Prompt {
        at: moment(&words(value, "timestamp")).unwrap_or(0),
        text,
        session: words(value, "sessionId"),
        is_reply: true,
        ..Prompt::default()
    })
}

impl Log {
    /// Reads what was added since the last time.
    fn catch_up(&mut self, file: &Path, size: u64) -> std::io::Result<()> {
        if size < self.end {
            // it was written anew
            *self = Self::default();
        }
        if size == self.end {
            return Ok(());
        }

        let mut reader = BufReader::with_capacity(1 << 20, fs::File::open(file)?);
        let mut line = Vec::new();

        reader.seek(SeekFrom::Start(self.end))?;

        loop {
            line.clear();

            let read = reader.read_until(b'\n', &mut line)?;

            // the last one may be half written: it is read the next time
            if read == 0 || line.last() != Some(&b'\n') {
                return Ok(());
            }

            self.end += read as u64;

            // most of a log is what the tools gave, in very long lines
            let Ok(text) = std::str::from_utf8(&line) else {
                continue;
            };
            let is_said = text.contains("\"assistant\"") && text.contains("\"text\"");

            if !is_said && !(self.cwd.is_empty() && text.contains("\"cwd\"")) {
                continue;
            }

            let Ok(value) = serde_json::from_str::<Value>(text) else {
                continue;
            };

            if self.cwd.is_empty() {
                self.cwd = words(&value, "cwd").replace('\\', "/");
            }
            self.said.extend(reply(&value));
        }
    }
}

/// The name Claude gives the folder of the logs of a project.
fn log_folder(cwd: &str) -> String {
    cwd.trim_end_matches(['/', '\\'])
        .chars()
        .map(|letter| if letter.is_ascii_alphanumeric() { letter.to_ascii_lowercase() } else { '-' })
        .collect()
}

/// What Claude said to the person, the last first, read from the logs it keeps: of one
/// folder, or of all of them. Nothing of it is written anywhere else.
pub fn replies(claude: &[(String, PathBuf)], cwd: Option<&str>) -> Vec<Prompt> {
    let wanted = cwd.filter(|cwd| !cwd.is_empty()).map(log_folder);
    let mut files: Vec<(SystemTime, u64, PathBuf, &str)> = Vec::new();

    for (account, home) in claude {
        for folder in fs::read_dir(home.join("projects")).into_iter().flatten().flatten() {
            let name = folder.file_name().to_string_lossy().to_ascii_lowercase();

            if wanted.as_ref().is_some_and(|wanted| *wanted != name) {
                continue;
            }
            for file in fs::read_dir(folder.path()).into_iter().flatten().flatten() {
                let path = file.path();

                if path.extension().is_none_or(|end| end != "jsonl") {
                    continue;
                }
                if let Ok(about) = file.metadata() {
                    let changed = about.modified().unwrap_or(UNIX_EPOCH);

                    files.push((changed, about.len(), path, account));
                }
            }
        }
    }
    files.sort_by_key(|file| std::cmp::Reverse(file.0));

    let mut logs = LOGS.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut left = READ_MAX;
    let mut all: Vec<Prompt> = Vec::new();

    for (changed, size, path, account) in files {
        // nothing in a log is of after it was last written: when there are enough of after
        // that, this one and the ones before it add nothing
        let last = changed
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| since.as_millis() as u64);

        if all.len() >= MOST_REPLIES
            && all.iter().filter(|said| said.at >= last).count() >= MOST_REPLIES
        {
            break;
        }

        let known = logs.get(&path).map_or(0, |log| log.end);
        let new = size.saturating_sub(known);

        // the last ones first, and at least one
        if new > left && left < READ_MAX {
            continue;
        }
        left = left.saturating_sub(new);

        let log = logs.entry(path.clone()).or_default();

        if log.catch_up(&path, size).is_err() {
            continue;
        }
        all.extend(log.said.iter().map(|said| Prompt {
            cwd: log.cwd.clone(),
            account_id: account.to_string(),
            ..said.clone()
        }));
    }
    drop(logs);
    all.sort_by_key(|said| std::cmp::Reverse(said.at));

    // a session that goes on in another log takes what was said with it
    let mut seen: HashSet<(u64, String)> = HashSet::new();

    all.retain(|said| seen.insert((said.at, said.text.clone())));
    all.truncate(MOST_REPLIES);
    all
}

/// The last ones, the newest first: so many of the person, and so many reports.
fn newest(mut all: Vec<Prompt>) -> Vec<Prompt> {
    let (mut said, mut reports) = (0, 0);

    all.retain(|prompt| {
        if prompt.text.starts_with(REPORT) {
            reports += 1;
            reports <= MOST_REPORTS
        } else {
            said += 1;
            said <= MOST
        }
    });
    all
}

/// Forgets some of what the person asked, by when it was; all of it, when none is named.
/// What Claude keeps is not touched.
pub fn forget(data_dir: &Path, at: &[u64]) -> Result<(), crate::error::AppError> {
    let file = data_dir.join(FILE);

    if !file.exists() {
        return Ok(());
    }

    let gone: HashSet<u64> = at.iter().copied().collect();
    let kept: Vec<Prompt> = if at.is_empty() {
        Vec::new()
    } else {
        lines(&file, |value| serde_json::from_value(value.clone()).ok())
            .into_iter()
            .filter(|prompt: &Prompt| !gone.contains(&prompt.at))
            .collect()
    };

    rewrite(&file, &kept)
}

fn rewrite(file: &Path, prompts: &[Prompt]) -> Result<(), crate::error::AppError> {
    let text: String = prompts
        .iter()
        .map(|prompt| format!("{}\n", json!(prompt)))
        .collect();

    crate::files::write(file, &text)
}

/// Lets the oldest go, once per run, when there are too many.
pub fn sweep(data_dir: &Path) {
    let file = data_dir.join(FILE);
    let all: Vec<Prompt> = lines(&file, |value| serde_json::from_value(value.clone()).ok());

    if all.len() > MOST + SLACK {
        let mut kept = newest(all.into_iter().rev().collect());

        kept.reverse();

        let _ = rewrite(&file, &kept);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sent(text: &str) -> String {
        json!({
            "hook_event_name": "UserPromptSubmit",
            "session_id": "s1",
            "cwd": "C:\\repo",
            "prompt": text,
        })
        .to_string()
    }

    #[test]
    fn a_prompt_is_of_the_account_whose_folder_claude_runs_in() {
        let settings = json!({ "agents": { "accounts": [
            { "id": "work", "configDir": "~/.claude-work" }
        ] } });
        let folder = crate::harness::expand("~/.claude-work");
        let of = |folder| account_of(&settings, folder);

        assert_eq!(of(folder.to_str()), "work");
        assert_eq!(of(Some("C:/elsewhere")), "");
        assert_eq!(of(None), "");
        assert_eq!(account_of(&Value::Null, folder.to_str()), "");
    }

    #[test]
    fn what_the_person_sends_is_told_and_nothing_else() {
        let prompt = told(&sent("  fix\tthe \u{1b}[31mlogin\nnow ")).unwrap();

        assert_eq!(prompt.text, "fix\tthe [31mlogin\nnow");
        assert_eq!((prompt.cwd.as_str(), prompt.session.as_str()), ("C:/repo", "s1"));
        assert!(prompt.at > 0);

        let back = read("a1", &line(&prompt)).unwrap();

        assert_eq!((back.id.as_str(), back.prompt), ("a1", prompt));

        assert_eq!(told(&sent(" ")), None);
        assert_eq!(told(&sent("<task-notification>\nx")), None);
        assert_eq!(told(r#"{"hook_event_name":"Stop","prompt":"x"}"#), None);
        assert_eq!(told("{\"prompt\":\"cut"), None);
        // what else an agent says is not taken for it, nor it for them
        assert!(read("a1", &crate::flow::line(true, "done")).is_none());
        assert!(crate::flow::read(&line(&Prompt::default())).is_none());
        assert!(crate::agent_session::read("a1", &line(&Prompt::default())).is_none());
    }

    #[test]
    fn what_claude_said_is_read_from_its_logs_and_only_what_is_new() {
        let home = tempfile::tempdir().unwrap();
        let folder = home.path().join("projects").join("C--my-repo");
        let file = folder.join("s1.jsonl");
        let said = |text: &str, second: u32, more: Value| {
            let mut line = json!({
                "type": "assistant",
                "cwd": "C:\\my.repo\\sub",
                "sessionId": "s1",
                "timestamp": format!("2026-12-31T10:00:{second:02}.000Z"),
                "message": { "model": "claude", "content": [{ "type": "text", "text": text }] },
            });

            for (name, value) in more.as_object().into_iter().flatten() {
                line[name] = value.clone();
            }
            format!("{line}\n")
        };
        let texts = |cwd: Option<&str>| -> Vec<String> {
            replies(&[("work".into(), home.path().into())], cwd)
                .into_iter()
                .map(|one| one.text)
                .collect()
        };

        fs::create_dir_all(&folder).unwrap();
        fs::write(
            &file,
            [
                json!({ "type": "user", "cwd": "C:\\my.repo", "message": { "content": "hi" } })
                    .to_string()
                    + "\n",
                said("**one**", 1, json!({})),
                said("of a subagent", 2, json!({ "isSidechain": true })),
                said("it broke", 3, json!({ "isApiErrorMessage": true })),
                said("two", 4, json!({})),
                // half written still
                said("three", 5, json!({})).trim_end().to_string(),
            ]
            .concat(),
        )
        .unwrap();

        assert_eq!(texts(Some("c:/my.repo/")), ["two", "**one**"]);
        assert!(texts(Some("C:/other")).is_empty());

        let mut log = OpenOptions::new().append(true).open(&file).unwrap();

        log.write_all(b"\n").unwrap();
        assert_eq!(texts(None), ["three", "two", "**one**"]);

        let first = replies(&[("work".into(), home.path().into())], None).remove(0);

        // of the folder the session began in, not of where it went
        assert_eq!((first.cwd.as_str(), first.account_id.as_str()), ("C:/my.repo", "work"));
        assert!(first.is_reply && first.at > 0);

        // written anew, it is read anew
        fs::write(&file, said("four", 6, json!({}))).unwrap();
        assert_eq!(texts(None), ["four"]);
    }

    #[test]
    #[ignore = "reads the logs of this computer: it says how long it takes, and nothing of them"]
    fn the_logs_of_this_computer_are_read_soon() {
        let homes = [(String::new(), crate::usage::claude_home().unwrap())];

        for name in ["first", "again"] {
            let start = std::time::Instant::now();
            let all = replies(&homes, None);

            println!("{name}: {} answers in {:?}", all.len(), start.elapsed());
        }
    }

    #[test]
    fn the_reports_do_not_push_out_what_the_person_wrote() {
        let dir = tempfile::tempdir().unwrap();
        let mut all = vec![Prompt {
            at: 1,
            text: "the first thing".into(),
            ..Prompt::default()
        }];

        all.extend((0..MOST + SLACK).map(|at| Prompt {
            at: at as u64 * SAME * 2 + 2,
            text: format!("{REPORT} from=\"{at}\">"),
            ..Prompt::default()
        }));
        rewrite(&dir.path().join(FILE), &all).unwrap();

        let told = list(dir.path(), &[]);

        assert_eq!(told.len(), MOST_REPORTS + 1);
        assert_eq!(told.last().unwrap().text, "the first thing");

        sweep(dir.path());

        let kept: Vec<Prompt> = lines(&dir.path().join(FILE), |value| {
            serde_json::from_value(value.clone()).ok()
        });

        assert_eq!(kept.len(), MOST_REPORTS + 1);
        assert_eq!((kept[0].at, kept[1].at < kept[2].at), (1, true));
    }

    #[test]
    fn the_list_has_each_one_once_with_what_claude_kept() {
        let dir = tempfile::tempdir().unwrap();
        let claude = dir.path().join("claude");
        let of = |at: u64, text: &str| Prompt {
            at,
            text: text.into(),
            cwd: "/repo".into(),
            ..Prompt::default()
        };

        fs::create_dir(&claude).unwrap();
        fs::write(
            claude.join("history.jsonl"),
            concat!(
                r#"{"display":"old one","timestamp":1000,"project":"C:\\old","pastedContents":{}}"#,
                "\nnot a line\n",
                r#"{"other":1}"#,
                "\n",
                r#"{"display":"fix it","timestamp":501000,"project":"/repo"}"#,
                "\n"
            ),
        )
        .unwrap();

        for prompt in [of(500_000, "fix it"), of(900_000, "fix it"), of(950_000, "test it")] {
            keep(dir.path(), &prompt).unwrap();
        }

        let told = |claude: Option<PathBuf>| -> Vec<(u64, String)> {
            let homes: Vec<_> = claude.map(|home| (String::new(), home)).into_iter().collect();

            list(dir.path(), &homes)
                .into_iter()
                .map(|prompt| (prompt.at, prompt.text))
                .collect()
        };

        assert_eq!(
            told(Some(claude.clone())),
            [
                (950_000, "test it".to_string()),
                (900_000, "fix it".to_string()),
                (501_000, "fix it".to_string()),
                (1000, "old one".to_string()),
            ]
        );
        let homes = [(String::new(), claude.clone())];

        assert_eq!(list(dir.path(), &homes)[3].cwd, "C:/old");

        // what another account kept says of which it is
        let homes = [("work".to_string(), claude.clone())];
        let kept = list(dir.path(), &homes);

        assert_eq!((kept[0].account_id.as_str(), kept[3].account_id.as_str()), ("", "work"));

        forget(dir.path(), &[900_000]).unwrap();
        assert_eq!(told(None).len(), 2);
        forget(dir.path(), &[]).unwrap();
        assert!(told(None).is_empty());
        // what Claude keeps is only read
        assert_eq!(told(Some(claude)).len(), 2);
    }
}
