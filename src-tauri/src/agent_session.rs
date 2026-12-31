//! What a session of an agent runs with, as its tool tells it: the model, how hard
//! it thinks and the mode it asks for permissions in. The hooks of a turn are given
//! them, and the one that tells the state of the agent hands them to the app, which
//! shows them under its terminal. Nothing is asked of the tool for it.

use std::fs::OpenOptions;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

use serde::Serialize;
use serde_json::{json, Value};

/// The longest name that is kept.
const NAME_MAX: usize = 64;

/// What a session runs with, for the agent that told it. What its tool did not tell
/// is empty.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// The agent that told it.
    pub id: String,
    pub model: String,
    pub effort: String,
    /// The mode it asks for permissions in (`plan`, `acceptEdits`, `default`…).
    pub mode: String,
    /// The effort its settings give that model: what it starts with, until it says which
    /// one it is in. Empty when it is told, or not known.
    pub saved_effort: String,
    /// The model it is known to start with, by its conversation or by its settings, when
    /// it did not say which one it has: what it says later, or shows, goes first.
    pub saved_model: String,
    /// Whether its fast mode is on, when that is known.
    pub fast: Option<bool>,
}

/// What the app adds to what a hook was told: what the settings of that Claude say.
const SAVED: &str = "vektora_saved";

/// The models that think at a medium effort unless they are told otherwise, and pass over
/// the effort of all the models (`effortLevel`) that the settings of older ones have.
const MEDIUM: [&str; 6] = [
    "claude-fable-5-2",
    "claude-haiku-5-5",
    "claude-opus-5-5",
    "claude-opus-5-6",
    "claude-sonnet-5-5",
    "claude-sonnet-5-6",
];

/// The effort a model starts with: what the person chose for it, or its usual one. Empty
/// when that is not known.
fn saved_effort(settings: &Value, model: &str, forced: Option<&str>) -> String {
    if let Some(forced) = forced.filter(|forced| !forced.is_empty()) {
        return match forced {
            // it is sent none
            "auto" | "unset" => String::new(),
            forced => forced.to_string(),
        };
    }

    // `claude-opus-5-6[1m]` is chosen as the one without its brackets
    let model = model.split('[').next().unwrap_or_default();
    let own = &settings["modelSettings"][model]["effortLevel"];

    if let Some(own) = own.as_str() {
        return own.to_string();
    }
    if MEDIUM.contains(&model) {
        return "medium".into();
    }

    settings["effortLevel"].as_str().unwrap_or_default().to_string()
}

/// How much of the end of a conversation is read: its last answer may be long.
const TAIL: u64 = 512 * 1024;

/// The model and the effort of the last answer of a conversation, by the file Claude
/// keeps it in. The ones of its subagents are not of it, nor what Claude writes as an
/// answer by itself.
fn last_used(file: &Path) -> Option<(String, String)> {
    let mut file = std::fs::File::open(file).ok()?;
    let from = file.metadata().ok()?.len().saturating_sub(TAIL);
    let mut tail = Vec::new();

    file.seek(SeekFrom::Start(from)).ok()?;
    file.take(TAIL).read_to_end(&mut tail).ok()?;

    String::from_utf8_lossy(&tail)
        .lines()
        .rev()
        // most of the lines are not answers, and some are long
        .filter(|line| line.contains("\"assistant\""))
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|entry| entry["type"] == "assistant" && entry["isSidechain"] != true)
        .find_map(|entry| {
            let model = entry["message"]["model"].as_str()?;

            (!model.is_empty() && !model.starts_with('<')).then(|| {
                let effort = entry["effort"].as_str().unwrap_or_default();

                (model.to_string(), effort.to_string())
            })
        })
}

/// What a session that starts and does not say its model is known to start with: the one
/// it had, when it is taken up again, or the one of its settings.
fn known_start(value: &Value, settings: &Value) -> Option<(String, String)> {
    let had = (value["source"] != "startup" && value["source"] != "clear")
        .then(|| last_used(Path::new(value["transcript_path"].as_str()?)))
        .flatten();

    had.or_else(|| {
        let model = std::env::var("ANTHROPIC_MODEL")
            .ok()
            .filter(|model| !model.is_empty())
            .or_else(|| settings["model"].as_str().map(str::to_string))
            .filter(|model| model != "default")?;

        Some((model, String::new()))
    })
}

/// Adds to what a hook was told of its session what its settings say, when it was told
/// the model and not the effort, as one that goes to another model, and what is known of
/// one that starts and tells neither. Everything else is given back as it came.
pub fn with_saved(input: String, home: impl FnOnce() -> std::path::PathBuf) -> String {
    let Ok(mut value) = serde_json::from_str::<Value>(&input) else {
        return input;
    };
    let session = told(&input).unwrap_or_default();

    let is_start = value["hook_event_name"] == "SessionStart" && session.model.is_empty();

    if (session.model.is_empty() && !is_start)
        || !session.effort.is_empty()
        || !value.is_object()
    {
        return input;
    }

    let settings = std::fs::read_to_string(home().join("settings.json"))
        .ok()
        .and_then(|text| serde_json::from_str(text.trim_start_matches('\u{feff}')).ok())
        .unwrap_or(Value::Null);
    let forced = std::env::var("CLAUDE_CODE_EFFORT_LEVEL").ok();
    let (saved_model, had_effort) = if is_start {
        known_start(&value, &settings).unwrap_or_default()
    } else {
        Default::default()
    };
    let model = if is_start { &saved_model } else { &session.model };
    let effort = match had_effort {
        had if !had.is_empty() => had,
        _ if model.is_empty() => String::new(),
        _ => saved_effort(&settings, model, forced.as_deref()),
    };

    value[SAVED] = json!({
        "effort": effort,
        "model": saved_model,
        "fast": settings["fastMode"].as_bool().unwrap_or(false),
    });

    value.to_string()
}

fn name(value: Option<&Value>) -> String {
    crate::flow::clean(value.and_then(Value::as_str).unwrap_or_default(), NAME_MAX)
}

/// What a hook was told of its session; nothing when it was told none of it.
pub fn told(input: &str) -> Option<Session> {
    let value: Value = serde_json::from_str(input.trim()).ok()?;

    // what a subagent runs with is not what its session does
    if value.get("agent_id").and_then(Value::as_str).is_some_and(|id| !id.is_empty()) {
        return None;
    }

    let effort = value.get("effort");
    // before it goes to another model it says which too, and it may not go
    let switched = value
        .get("to_model")
        .filter(|_| value["hook_event_name"] == "PostModelSwitch");
    let session = Session {
        id: String::new(),
        // a model is told by its name, or with its name
        model: match switched.or(value.get("model")) {
            Some(Value::Object(model)) => name(model.get("id")),
            model => name(model),
        },
        effort: match effort {
            Some(Value::Object(effort)) => name(effort.get("level")),
            effort => name(effort),
        },
        mode: name(value.get("permission_mode")),
        saved_effort: name(value[SAVED].get("effort")),
        saved_model: name(value[SAVED].get("model")),
        fast: value
            .get("fast_mode")
            .or(value[SAVED].get("fast"))
            .and_then(Value::as_bool),
    };

    (session != Session::default()).then_some(session)
}

/// The line a session is written as.
pub fn line(session: &Session) -> String {
    json!({ "session": {
        "model": session.model,
        "effort": session.effort,
        "mode": session.mode,
        "fast": session.fast,
    } })
    .to_string()
}

/// The session a line holds, for an agent; nothing when it is not one.
pub fn read(id: &str, line: &str) -> Option<Session> {
    let value: Value = serde_json::from_str(line.trim()).ok()?;
    let told = value.get("session")?;

    Some(Session {
        id: id.to_string(),
        model: name(told.get("model")),
        effort: name(told.get("effort")),
        mode: name(told.get("mode")),
        saved_effort: String::new(),
        saved_model: String::new(),
        fast: told.get("fast").and_then(Value::as_bool),
    })
}

/// Keeps what a session runs with where the app reads what its agents say.
pub fn keep(file: &Path, session: &Session) {
    let _ = OpenOptions::new()
        .append(true)
        .create(true)
        .open(file)
        .and_then(|mut file| writeln!(file, "{}", line(session)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hook_tells_what_its_session_runs_with() {
        let told = told(
            r#"{"hook_event_name":"Stop","permission_mode":"plan","effort":{"level":"low"},"model":"claude-sonnet-5-6","last_assistant_message":"ok"}"#,
        )
        .unwrap();

        assert_eq!(
            (told.model.as_str(), told.effort.as_str(), told.mode.as_str()),
            ("claude-sonnet-5-6", "low", "plan")
        );

        // a tool that tells only some of it, or tells its model with a name to show
        let some = super::told(r#"{"permission_mode":"default","model":{"id":"opus","display_name":"Opus"}}"#)
            .unwrap();

        assert_eq!((some.model.as_str(), some.effort.as_str()), ("opus", ""));
        assert_eq!(super::told(r#"{"hook_event_name":"Stop"}"#), None);
        assert_eq!(super::told("{\"model\":\"cut he"), None);
        assert_eq!(super::told(""), None);
    }

    #[test]
    fn another_model_is_told_once_it_is_the_one() {
        let of = |event: &str| {
            told(&format!(
                r#"{{"hook_event_name":"{event}","from_model":"claude-opus-5-6","to_model":"claude-haiku-5-5"}}"#
            ))
        };

        assert_eq!(of("PostModelSwitch").unwrap().model, "claude-haiku-5-5");
        // it asks the person first, who may say no
        assert_eq!(of("PreModelSwitch"), None);
    }

    #[test]
    fn a_model_starts_with_the_effort_its_settings_give_it() {
        let settings = json!({
            "effortLevel": "high",
            "modelSettings": { "claude-opus-5-6": { "effortLevel": "xhigh" }, "claude-haiku-5-5": {} },
        });
        let of = |model: &str| saved_effort(&settings, model, None);

        assert_eq!(of("claude-opus-5-6"), "xhigh");
        assert_eq!(of("claude-opus-5-6[1m]"), "xhigh");
        // the one of all the models is not for the new ones
        assert_eq!(of("claude-haiku-5-5"), "medium");
        assert_eq!(of("claude-opus-4-8"), "high");
        assert_eq!(saved_effort(&Value::Null, "claude-opus-4-8", None), "");
        // a variable goes before all of them
        assert_eq!(saved_effort(&settings, "claude-opus-5-6", Some("low")), "low");
        assert_eq!(saved_effort(&settings, "claude-opus-5-6", Some("unset")), "");
    }

    #[test]
    fn what_the_settings_say_goes_with_a_model_told_alone() {
        let dir = tempfile::tempdir().unwrap();
        let home = || dir.path().to_path_buf();

        std::fs::write(
            dir.path().join("settings.json"),
            "\u{feff}{\"fastMode\":true,\"modelSettings\":{\"claude-opus-5-6\":{\"effortLevel\":\"low\"}}}",
        )
        .unwrap();

        let start = r#"{"hook_event_name":"SessionStart","model":"claude-opus-5-6"}"#;
        let session = told(&with_saved(start.into(), home)).unwrap();

        assert_eq!((session.effort.as_str(), session.fast), ("", Some(true)));
        // the variable of whoever runs the tests would go first
        if std::env::var_os("CLAUDE_CODE_EFFORT_LEVEL").is_none() {
            assert_eq!(session.saved_effort, "low");
        }

        // one that tells its effort, that tells no model or that was cut is left as it came
        for whole in [
            r#"{"hook_event_name":"Stop","model":"opus","effort":{"level":"high"}}"#,
            r#"{"hook_event_name":"UserPromptSubmit","prompt":"x"}"#,
            r#"{"model":"opus","tool_in"#,
        ] {
            assert_eq!(with_saved(whole.into(), home), whole);
        }
    }

    #[test]
    fn a_session_taken_up_again_starts_with_the_model_it_had() {
        let dir = tempfile::tempdir().unwrap();
        let home = || dir.path().to_path_buf();
        let file = dir.path().join("talk.jsonl");
        let start = |source: &str, file: &Path| {
            let input = json!({
                "hook_event_name": "SessionStart",
                "source": source,
                "transcript_path": file,
            });

            told(&with_saved(input.to_string(), home)).unwrap()
        };

        std::fs::write(dir.path().join("settings.json"), r#"{"model":"opus"}"#).unwrap();
        std::fs::write(
            &file,
            [
                r#"{"type":"assistant","message":{"model":"claude-haiku-5-5"},"effort":"low"}"#,
                r#"{"type":"assistant","isSidechain":false,"message":{"model":"claude-sonnet-5-6"},"effort":"high"}"#,
                r#"{"type":"assistant","isSidechain":true,"message":{"model":"claude-haiku-5-5"}}"#,
                r#"{"type":"assistant","message":{"model":"<synthetic>"}}"#,
                r#"{"type":"user","message":{"content":"the \"assistant\" said"}}"#,
                r#"{"type":"assistant","message":{"mod"#,
            ]
            .join("\n"),
        )
        .unwrap();

        let had = start("resume", &file);

        // it did not say it: what it says goes first
        assert_eq!((had.model.as_str(), had.effort.as_str()), ("", ""));
        assert_eq!(
            (had.saved_model.as_str(), had.saved_effort.as_str()),
            ("claude-sonnet-5-6", "high")
        );

        // the variable of whoever runs the tests would go first
        if std::env::var_os("ANTHROPIC_MODEL").is_none() {
            assert_eq!(start("startup", &file).saved_model, "opus");
            assert_eq!(start("resume", &dir.path().join("none")).saved_model, "opus");
        }
    }

    #[test]
    fn what_a_subagent_runs_with_is_not_of_its_session() {
        assert_eq!(
            told(r#"{"hook_event_name":"PreToolUse","agent_id":"a1","model":"claude-haiku-5-5","effort":{"level":"low"},"permission_mode":"plan"}"#),
            None
        );
    }

    #[test]
    fn a_session_is_written_as_a_line_and_read_back() {
        let session = Session {
            id: String::new(),
            model: "opus\u{1b}[31m".into(),
            effort: "high".into(),
            mode: "acceptEdits".into(),
            fast: Some(true),
            ..Session::default()
        };
        let read = read("a1", &line(&session)).unwrap();

        assert_eq!(read.id, "a1");
        assert_eq!(read.effort, "high");
        assert_eq!(read.mode, "acceptEdits");
        assert_eq!(read.fast, Some(true));
        assert!(!read.model.contains('\u{1b}'));
        // a verdict of a flow or a commit message is not a session
        assert!(super::read("a1", &crate::flow::line(true, "done")).is_none());
        assert!(super::read("a1", &crate::commit::line("fix: x")).is_none());
        assert!(crate::commit::read(&line(&session)).is_none());
        assert!(crate::flow::read(&line(&session)).is_none());
    }
}
