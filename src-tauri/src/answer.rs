//! What an agent answered when it has something to be copied from it: a draft it quotes,
//! code or a table. The hooks say where the text is as it wrote it, and it is handed to
//! the app: copied from the screen, it would have the marks and the line
//! breaks of the terminal. Nothing of it is kept.

use std::fs::OpenOptions;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

use serde::Serialize;
use serde_json::{json, Value};

/// The longest answer that is told: a draft is a page, not a book.
const LONGEST: usize = 64 * 1024;

/// An answer, for the agent that gave it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub id: String,
    /// The Markdown it wrote.
    pub text: String,
    /// It is from before the conversation was taken up again: nobody is told of it.
    pub is_past: bool,
}

/// Whether a line begins something that is copied apart from the rest.
fn is_block(line: &str) -> bool {
    let line = line.trim_start();

    line.starts_with('>') || line.starts_with('|') || line.starts_with("```") || line.starts_with("~~~")
}

/// How much of the end of a conversation is read, and how many of its texts are told: the
/// ones that may still be on the screen.
const TAIL: u64 = 2 * 1024 * 1024;
const MOST: usize = 40;

/// Whether a text has something to be copied apart, and may be told.
fn is_told(text: &str) -> bool {
    text.len() <= LONGEST && !text.contains(crate::commit::OPEN) && text.lines().any(is_block)
}

/// Whether an entry of a conversation is the person asking for something: what a tool gave
/// back, and what is told to Claude alone, are entries of a person too.
fn is_asked(entry: &Value) -> bool {
    entry["type"] == "user"
        && entry["isMeta"] != true
        && match &entry["message"]["content"] {
            Value::String(_) => true,
            Value::Array(parts) => parts.iter().any(|part| part["type"] == "text"),
            _ => false,
        }
}

/// What Claude wrote in a conversation, in its order: its texts and its plans. Of the last
/// turn alone, or of all there is at its end.
fn written(file: &Path, is_turn: bool) -> Vec<String> {
    let read = || -> std::io::Result<Vec<u8>> {
        let mut file = std::fs::File::open(file)?;
        let from = file.metadata()?.len().saturating_sub(TAIL);
        let mut tail = Vec::new();

        file.seek(SeekFrom::Start(from))?;
        file.take(TAIL).read_to_end(&mut tail)?;

        Ok(tail)
    };
    let Ok(tail) = read() else {
        return Vec::new();
    };
    let mut found = Vec::new();

    for line in String::from_utf8_lossy(&tail).lines().rev() {
        // most of the lines are of tools, and some are long
        if !line.contains("\"text\"")
            && !line.contains("\"ExitPlanMode\"")
            && !line.contains("\"user\"")
        {
            continue;
        }

        let Ok(entry) = serde_json::from_str::<Value>(line) else {
            continue;
        };

        if entry["isSidechain"] == true {
            continue;
        }
        if is_turn && is_asked(&entry) {
            break;
        }
        if entry["type"] != "assistant" {
            continue;
        }
        for part in entry["message"]["content"].as_array().into_iter().flatten().rev() {
            let text = match part["type"].as_str() {
                Some("text") => part["text"].as_str(),
                Some("tool_use") => plan_of(part["name"].as_str(), &part["input"]),
                _ => None,
            };

            found.extend(text.filter(|text| is_told(text)).map(str::to_string));
        }
        if found.len() >= MOST {
            break;
        }
    }
    found.truncate(MOST);
    found.reverse();

    found
}

/// The plan Claude shows for the person to approve.
fn plan_of<'a>(tool: Option<&str>, input: &'a Value) -> Option<&'a str> {
    (tool == Some("ExitPlanMode")).then(|| input["plan"].as_str()).flatten()
}

/// What Claude wrote that has something to be copied, by what a hook was given: all of the
/// turn that ended, and not only its last words; the plan that is shown; and what is on the
/// screen of a conversation that is taken up again. The second value is whether it is from
/// before.
pub fn told(input: &str) -> (Vec<String>, bool) {
    // looked at first as text: most of what hooks are given is nothing of this, and is long
    if !["\"Stop\"", "\"Interrupt\"", "\"SessionStart\"", "\"ExitPlanMode\""]
        .iter()
        .any(|word| input.contains(word))
    {
        return Default::default();
    }

    let Ok(value) = serde_json::from_str::<Value>(input.trim()) else {
        return Default::default();
    };

    // what a subagent writes is not on the screen of the person
    if value["agent_id"].as_str().is_some_and(|id| !id.is_empty()) {
        return Default::default();
    }

    let conversation = value["transcript_path"].as_str().map(Path::new);

    match value["hook_event_name"].as_str() {
        Some("PreToolUse") => (
            plan_of(value["tool_name"].as_str(), &value["tool_input"])
                .filter(|plan| is_told(plan))
                .map(str::to_string)
                .into_iter()
                .collect(),
            false,
        ),
        Some("SessionStart") if value["source"] == "resume" => (
            conversation.map(|file| written(file, false)).unwrap_or_default(),
            true,
        ),
        Some("Stop" | "Interrupt") => {
            let mut texts = conversation.map(|file| written(file, true)).unwrap_or_default();

            // the file may be a moment behind what it just said
            if let Some(last) = value["last_assistant_message"].as_str() {
                if is_told(last) && !texts.iter().any(|text| text.trim() == last.trim()) {
                    texts.push(last.to_string());
                }
            }

            (texts, false)
        }
        _ => Default::default(),
    }
}

/// The answer a line holds, for an agent; nothing when it is not one.
pub fn read(id: &str, line: &str) -> Option<Answer> {
    let value: Value = serde_json::from_str(line.trim()).ok()?;

    Some(Answer {
        id: id.to_string(),
        text: value.get("answer")?.as_str()?.to_string(),
        is_past: value["past"] == true,
    })
}

/// Leaves an answer where the app reads what its agents say.
pub fn keep(file: &Path, text: &str, is_past: bool) {
    let _ = OpenOptions::new()
        .append(true)
        .create(true)
        .open(file)
        .and_then(|mut file| writeln!(file, "{}", json!({ "answer": text, "past": is_past })));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turn(event: &str, said: &str) -> String {
        json!({ "hook_event_name": event, "last_assistant_message": said }).to_string()
    }

    fn first(input: &str) -> Option<String> {
        told(input).0.into_iter().next()
    }

    #[test]
    fn an_answer_is_told_when_it_has_something_to_copy() {
        let draft = "Here it is:\n\n> Hi Ana,\n>\n> **Thanks**.";

        assert_eq!(first(&turn("Stop", draft)).unwrap(), draft);
        assert!(first(&turn("Stop", "```sh\nls\n```")).is_some());
        assert!(first(&turn("Stop", "| a |\n|---|")).is_some());

        assert_eq!(first(&turn("Stop", "Done, a > b.")), None);
        // the report of a subagent is not what the person was answered
        assert_eq!(first(&turn("SubagentStop", draft)), None);
        assert_eq!(
            first(&turn("Stop", "> a\n<commit-message>b</commit-message>")),
            None
        );
        assert_eq!(first(&turn("Stop", &format!("> {}", "x".repeat(LONGEST)))), None);
        assert_eq!(first("{\"last_assistant_message\":\"> cut\"Stop\""), None);
    }

    /// A conversation with two turns: the second says something, shows a plan and ends.
    fn conversation(dir: &Path) -> String {
        let said = |text: &str| {
            json!({ "type": "assistant", "message": { "content": [
                { "type": "text", "text": text },
            ] } })
        };
        let asked = |text: &str| json!({ "type": "user", "message": { "content": text } });
        let file = dir.join("one.jsonl");
        let entries = [
            asked("first"),
            said("> of the first turn"),
            asked("second"),
            said("> half way"),
            json!({ "type": "assistant", "message": { "content": [
                { "type": "tool_use", "name": "ExitPlanMode", "input": { "plan": "> of the plan" } },
            ] } }),
            // what a tool gives back, and what is told to Claude alone, begin no turn
            json!({ "type": "user", "message": { "content": [{ "type": "tool_result" }] } }),
            json!({ "type": "user", "isMeta": true, "message": { "content": "text" } }),
            json!({ "type": "assistant", "isSidechain": true, "message": { "content": [
                { "type": "text", "text": "> of a subagent" },
            ] } }),
            said("nothing to copy"),
            said("> the last"),
        ];
        let text: String = entries.iter().map(|entry| format!("{entry}\n")).collect();

        std::fs::write(&file, text).unwrap();

        file.to_string_lossy().into_owned()
    }

    #[test]
    fn all_of_the_turn_is_told_and_not_only_its_last_words() {
        let dir = tempfile::tempdir().unwrap();
        let file = conversation(dir.path());
        let stop = |last: &str| {
            told(
                &json!({
                    "hook_event_name": "Stop",
                    "last_assistant_message": last,
                    "transcript_path": file,
                })
                .to_string(),
            )
        };

        assert_eq!(
            stop("> the last"),
            (
                ["> half way", "> of the plan", "> the last"].map(String::from).to_vec(),
                false
            )
        );
        // the file is a moment behind
        assert_eq!(stop("> newer").0.last().unwrap(), "> newer");
    }

    #[test]
    fn a_plan_is_told_as_it_is_shown() {
        let plan = |agent: &str| {
            json!({
                "agent_id": agent,
                "hook_event_name": "PreToolUse",
                "tool_name": "ExitPlanMode",
                "tool_input": { "plan": "# Plan\n\n> Hi Ana" },
            })
            .to_string()
        };

        assert_eq!(first(&plan("")).unwrap(), "# Plan\n\n> Hi Ana");
        assert_eq!(first(&plan("a1")), None);
    }

    #[test]
    fn what_was_written_before_is_told_when_it_is_taken_up_again() {
        let dir = tempfile::tempdir().unwrap();
        let file = conversation(dir.path());
        let start = |source: &str| {
            told(
                &json!({
                    "hook_event_name": "SessionStart",
                    "source": source,
                    "transcript_path": file,
                })
                .to_string(),
            )
        };

        assert_eq!(start("resume").0.len(), 4);
        assert!(start("resume").1);
        assert!(start("startup").0.is_empty());
    }

    #[test]
    fn an_answer_goes_through_the_file_whole() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.flow");

        keep(&file, "> one\n> \"two\"", true);

        let line = std::fs::read_to_string(&file).unwrap();

        assert_eq!(line.lines().count(), 1);
        assert_eq!(read("a1", &line).unwrap().text, "> one\n> \"two\"");
        assert!(read("a1", &line).unwrap().is_past);
        assert_eq!(read("a1", "{\"commit\":\"x\"}"), None);
    }
}
