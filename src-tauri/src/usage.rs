//! How much of the person's subscription is used, as Claude Code itself tells it: its
//! status line is given, after each answer, the share of every limit that is taken and
//! when it starts again. An agent is started with a status line that runs this same
//! program as `vektora usage <file>`: it hands that to the app and prints nothing, or,
//! when the person has a status line of their own, passes what it read on to it.
//!
//! Nothing is asked of any server, and no credential is read.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The first argument that makes this program a status line and not the app.
pub const USAGE_COMMAND: &str = "usage";

/// Added to the command when the status line of the person comes after it.
pub const USAGE_PASS: &str = "pass";

/// The longest name that is kept.
const NAME_MAX: usize = 64;

/// The most limits that are kept: a list told by a tool has an end.
const LIMITS_MAX: usize = 12;

/// How much of a limit is taken.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limit {
    /// How its tool calls it: `five_hour`, `seven_day`, and any other it tells of.
    pub id: String,
    /// The share taken, from 0 to 100.
    pub percent: f64,
    /// When it starts again, in seconds since 1970; 0 when it was not told.
    pub resets_at: u64,
}

/// The pull request of the branch a session works in, when its tool found one.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PullRequest {
    pub number: u64,
    pub url: String,
    /// `approved`, `pending`, `changes_requested`, `draft`; empty when it was not told.
    pub state: String,
}

/// What an agent told of the usage: of the whole account, and of its own session.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Usage {
    /// The agent that told it.
    pub id: String,
    pub limits: Vec<Limit>,
    /// The model of its session, by the name a person reads.
    pub model: String,
    /// How full the context of its session is, from 0 to 100, when it is known.
    pub context: Option<f64>,
    /// What its session cost, in dollars, as its tool reckons it.
    pub cost: Option<f64>,
    /// How its session is called; empty until it is.
    pub session: String,
    pub pull_request: Option<PullRequest>,
}

fn name(value: Option<&Value>) -> String {
    crate::flow::clean(value.and_then(Value::as_str).unwrap_or_default(), NAME_MAX)
}

fn percent(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .map(|share| share.clamp(0.0, 100.0))
}

/// The longest address that is kept.
const URL_MAX: usize = 400;

fn pull_request(value: Option<&Value>) -> Option<PullRequest> {
    let value = value?;
    let url = value.get("url").and_then(Value::as_str)?;

    // it is opened in the browser of the person: only a page of the web is
    if !url.starts_with("https://") || url.len() > URL_MAX || url.contains(char::is_control) {
        return None;
    }

    Some(PullRequest {
        number: value.get("number").and_then(Value::as_u64)?,
        url: url.to_string(),
        state: name(value.get("review_state")),
    })
}

/// What a status line was told of the usage; nothing when it was told none of it.
pub fn told(input: &str) -> Option<Usage> {
    let value: Value = serde_json::from_str(input.trim()).ok()?;
    let limits: Vec<Limit> = value
        .get("rate_limits")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter_map(|(id, limit)| {
            Some(Limit {
                id: crate::flow::clean(id, NAME_MAX),
                percent: percent(limit.get("used_percentage"))?,
                resets_at: limit.get("resets_at").and_then(Value::as_u64).unwrap_or(0),
            })
        })
        .take(LIMITS_MAX)
        .collect();
    let usage = Usage {
        id: String::new(),
        limits,
        model: name(value.get("model").and_then(|model| model.get("display_name"))),
        context: percent(
            value
                .get("context_window")
                .and_then(|window| window.get("used_percentage")),
        ),
        cost: value
            .get("cost")
            .and_then(|cost| cost.get("total_cost_usd"))
            .and_then(Value::as_f64)
            .filter(|cost| cost.is_finite() && *cost > 0.0),
        session: name(value.get("session_name")),
        pull_request: pull_request(value.get("pr")),
    };

    (usage != Usage::default()).then_some(usage)
}

/// The line the usage is written as.
pub fn line(usage: &Usage) -> String {
    json!({ "usage": usage }).to_string()
}

/// The usage a line holds, for the agent that wrote it; nothing when it is not one.
pub fn read(id: &str, line: &str) -> Option<Usage> {
    let value: Value = serde_json::from_str(line.trim()).ok()?;
    let usage: Usage = serde_json::from_value(value.get("usage")?.clone()).ok()?;

    Some(Usage {
        id: id.to_string(),
        ..usage
    })
}

/// What `vektora usage <file> [pass]` does: keeps the usage where the app reads what
/// its agents say, and gives back what to print: all it read when a status line of the
/// person comes after it, nothing otherwise. It never fails the tool that called it.
pub fn status_line(args: &[String], input: impl FnOnce() -> String) -> String {
    let (file, passes) = match args {
        [file] => (file, false),
        [file, more] if more == USAGE_PASS => (file, true),
        _ => return String::new(),
    };
    let input = input();

    // the file is made with its agent: one that is gone is not made again
    if let Ok(mut file) = OpenOptions::new().append(true).open(Path::new(file)) {
        if let Some(usage) = told(&input) {
            let _ = writeln!(file, "{}", line(&usage));
        }
        // its model and its effort too, which the person may have changed in it
        if let Some(session) = crate::agent_session::told(&input) {
            let _ = writeln!(file, "{}", crate::agent_session::line(&session));
        }
    }

    if passes {
        input
    } else {
        String::new()
    }
}

/// What Claude is run with to say the usage: one of its own commands, with no terminal.
/// It leaves no session behind and runs none of the hooks of the person.
pub const REPORT_ARGS: [&str; 7] = [
    "-p",
    "/usage",
    "--output-format",
    "json",
    "--no-session-persistence",
    "--settings",
    r#"{"disableAllHooks":true}"#,
];

/// The most text that is taken of a report.
const REPORT_MAX: usize = 8 * 1024;

/// What Claude said of the usage, as a person reads it. Nothing when a model answered:
/// a version that does not know the command would ask it, and that is not repeated.
pub fn report(output: &str) -> Option<String> {
    let value: Value = output
        .lines()
        .rev()
        .find_map(|line| serde_json::from_str(line.trim()).ok())?;
    let spent = |key: &str| value.get("usage")?.get(key)?.as_u64();

    if value.get("is_error").and_then(Value::as_bool) == Some(true)
        || spent("input_tokens").unwrap_or(0) + spent("output_tokens").unwrap_or(0) > 0
    {
        return None;
    }

    let text = value.get("result")?.as_str()?;

    Some(text.chars().take(REPORT_MAX).collect())
}

/// The folder Claude keeps the settings of the person in.
pub fn claude_home() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".claude")))
}

/// The status line the person has for the agents of a folder, as Claude Code would
/// find it: the settings of the folder that are theirs, the ones of the folder, and
/// their own, in `home`. Nothing when they have none.
pub fn own_status_line(folder: &Path, home: &Path) -> Option<Value> {
    status_line_in(
        [
            Some(folder.join(".claude/settings.local.json")),
            Some(folder.join(".claude/settings.json")),
            Some(home.join("settings.json")),
        ]
        .into_iter()
        .flatten(),
    )
}

/// The first status line that runs a command among these settings.
fn status_line_in(files: impl Iterator<Item = PathBuf>) -> Option<Value> {
    files
        .filter_map(|file| std::fs::read_to_string(file).ok())
        .filter_map(|text| {
            serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')).ok()
        })
        .find_map(|settings| settings.get("statusLine").cloned())
        .filter(|line| line.get("command").is_some_and(Value::is_string))
}

/// The status line an agent is started with: `command` is this program and the file it
/// writes. The one of the person, if any, is run after it with all it would be given,
/// and keeps the rest of what it says of itself.
pub fn settings(command: &str, own: Option<Value>) -> Value {
    let Some(mut own) = own else {
        return json!({ "type": "command", "command": command });
    };
    let after = own["command"].as_str().unwrap_or_default().to_string();

    // in parentheses, a command of several parts is still given what comes in
    own["command"] = json!(format!("{command} {USAGE_PASS} | (\n{after}\n)"));
    own
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOLD: &str = r#"{
        "model": { "id": "claude-fable-5-2", "display_name": "Fable 5.2" },
        "context_window": { "used_percentage": 8 },
        "rate_limits": {
            "five_hour": { "used_percentage": 23.5, "resets_at": 1738425600 },
            "seven_day": { "used_percentage": 141, "resets_at": 1738857600 },
            "seven_day_fable": { "used_percentage": 12 },
            "odd": "words"
        }
    }"#;

    #[test]
    fn a_report_is_what_the_tool_says_and_not_a_model() {
        let said = |tokens: u32, error: bool| {
            format!(
                "a warning\n{}",
                json!({
                    "is_error": error,
                    "result": "Current session: 12% used",
                    "usage": { "input_tokens": 0, "output_tokens": tokens },
                })
            )
        };

        assert_eq!(
            report(&said(0, false)).as_deref(),
            Some("Current session: 12% used")
        );
        assert_eq!(report(&said(7, false)), None);
        assert_eq!(report(&said(0, true)), None);
        assert_eq!(report("words"), None);
    }

    #[test]
    fn a_status_line_tells_every_limit_with_a_share() {
        let usage = told(TOLD).unwrap();
        let limit = |id: &str| usage.limits.iter().find(|limit| limit.id == id);

        assert_eq!(usage.limits.len(), 3);
        assert_eq!(limit("five_hour").unwrap().percent, 23.5);
        assert_eq!(limit("five_hour").unwrap().resets_at, 1_738_425_600);
        assert_eq!(limit("seven_day").unwrap().percent, 100.0);
        assert_eq!(limit("seven_day_fable").unwrap().resets_at, 0);
        assert_eq!(usage.model, "Fable 5.2");
        assert_eq!(usage.context, Some(8.0));
        assert_eq!((usage.cost, usage.session.as_str()), (None, ""));
        assert_eq!(told("{}"), None);
        assert_eq!(told("{\"rate_lim"), None);
    }

    #[test]
    fn a_session_tells_its_name_its_cost_and_its_pull_request() {
        let told_of = |url: &str| {
            told(
                &json!({
                    "session_name": "Fix the\u{1b}[31m login",
                    "cost": { "total_cost_usd": 0.84 },
                    "pr": { "number": 128, "url": url, "review_state": "pending" },
                })
                .to_string(),
            )
            .unwrap()
        };
        let usage = told_of("https://github.com/a/b/pull/128");
        let back = read("a1", &line(&usage)).unwrap();

        assert!(!usage.session.contains('\u{1b}') && usage.session.starts_with("Fix the"));
        assert_eq!(back.cost, Some(0.84));
        assert_eq!(back.pull_request.unwrap().number, 128);
        // what is opened is a page, and nothing else
        for url in ["http://a/1", "file:///c:/x.exe", "https://a/\n", "javascript:1"] {
            assert_eq!(told_of(url).pull_request, None, "{url}");
        }
        // a line an older version wrote is still read
        assert!(read("a1", r#"{"usage":{"model":"Opus"}}"#).is_some());
    }

    #[test]
    fn the_usage_is_written_as_a_line_and_read_back() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a1.flow");
        let args = |more: &[&str]| -> Vec<String> {
            std::iter::once(file.to_string_lossy().into_owned())
                .chain(more.iter().map(|word| word.to_string()))
                .collect()
        };

        // an agent that ended has no file, and gets none
        status_line(&args(&[]), || TOLD.into());
        assert!(!file.exists());

        std::fs::write(&file, "").unwrap();
        assert_eq!(status_line(&args(&[]), || TOLD.into()), "");
        assert_eq!(status_line(&args(&[USAGE_PASS]), || TOLD.into()), TOLD);

        let text = std::fs::read_to_string(&file).unwrap();
        let first = text.lines().next().unwrap();

        assert_eq!(text.lines().count(), 4);
        assert_eq!(
            crate::agent_session::read("a1", text.lines().nth(1).unwrap())
                .unwrap()
                .model,
            "claude-fable-5-2"
        );
        assert_eq!(read("a1", first).unwrap().limits, told(TOLD).unwrap().limits);
        assert_eq!(read("a1", first).unwrap().id, "a1");
        // what else an agent says is not taken for it, nor it for them
        assert!(read("a1", &crate::flow::line(true, "done")).is_none());
        assert!(crate::flow::read(first).is_none());
        assert!(crate::commit::read(first).is_none());
        assert!(crate::agent_session::read("a1", first).is_none());
    }

    #[test]
    fn the_status_line_of_the_person_still_runs() {
        let dir = tempfile::tempdir().unwrap();
        let theirs = dir.path().join("theirs.json");
        let empty = dir.path().join("empty.json");

        std::fs::write(&empty, "{}").unwrap();
        std::fs::write(
            &theirs,
            r#"{"statusLine":{"type":"command","command":"a=$(cat); echo $a","padding":2}}"#,
        )
        .unwrap();

        let own = status_line_in([dir.path().join("none.json"), empty.clone(), theirs].into_iter());
        let kept = settings("\"vektora\" usage \"f\"", own);

        assert_eq!(
            kept["command"],
            "\"vektora\" usage \"f\" pass | (\na=$(cat); echo $a\n)"
        );
        assert_eq!(kept["padding"], 2);

        assert_eq!(status_line_in([empty].into_iter()), None);
        assert_eq!(
            settings("x", None),
            json!({ "type": "command", "command": "x" })
        );
    }
}
