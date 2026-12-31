//! The commit message an agent that is open writes when the person asks for one: the
//! agent already knows what changed, so nothing is read again by a new session. It
//! answers with the message between two marks, and the hook that tells its turn
//! ended hands what it said to the app: nothing is run by the agent, so it works in
//! whatever mode the agent asks for permissions, and nothing is committed.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;

use serde::Serialize;
use serde_json::json;

/// The marks an agent writes its message between.
pub const OPEN: &str = "<commit-message>";
pub const CLOSE: &str = "</commit-message>";

/// The longest message that is kept.
const MESSAGE_MAX: usize = 4000;

/// What the Conventional Commits with gitmoji ask of a message.
pub const GITMOJI_RULES: &str = "- The subject is `<type>(<optional scope>) <emoji>: <summary>`, \
with the emoji of its type: feat ✨, fix 🐛, refactor ♻️, docs 📝, test ✅, chore 🔧, perf ⚡, \
style 💄, build 📦, ci 👷, revert ⏪. With no scope: `fix 🐛: <summary>`.
- The summary is imperative, at most 72 characters for the whole subject, with no final period.
- Add a short body (a blank line, then a few lines) only when the subject cannot say why.";

/// A message written by an agent, for the agent that wrote it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Written {
    /// The agent that wrote it.
    pub id: String,
    pub text: String,
}

/// A message as it is kept: its lines, with nothing a terminal would act on, no
/// empty line at its ends and no more than two in a row.
pub fn clean(text: &str) -> String {
    let lines: Vec<String> = text
        .lines()
        .map(|line| {
            line.chars()
                .filter(|one| !one.is_control())
                .collect::<String>()
                .trim_end()
                .to_string()
        })
        .collect();
    let mut kept: Vec<&str> = Vec::new();

    for line in &lines {
        if line.is_empty() && kept.last().is_none_or(|last| last.is_empty()) {
            continue;
        }

        kept.push(line);
    }

    let joined = kept.join("\n");
    let joined = joined.trim();

    match joined.char_indices().nth(MESSAGE_MAX) {
        Some((end, _)) => joined[..end].to_string(),
        None => joined.to_string(),
    }
}

/// The line a message is written as.
pub fn line(text: &str) -> String {
    json!({ "commit": clean(text) }).to_string()
}

/// The message a line holds; nothing when it is not one.
pub fn read(line: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    let text = clean(value.get("commit")?.as_str()?);

    (!text.is_empty()).then_some(text)
}

/// The message an agent wrote in the last thing it said, as the hook of the end of
/// its turn is given it; nothing when it wrote none between the marks.
pub fn said(input: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(input.trim()).ok()?;
    let text = value.get("last_assistant_message")?.as_str()?;
    let from = text.rfind(OPEN)? + OPEN.len();
    let message = clean(&text[from..from + text[from..].find(CLOSE)?]);

    (!message.is_empty()).then_some(message)
}

/// Keeps the message an agent wrote where the app reads what its agents say.
pub fn keep(file: &Path, text: &str) {
    let _ = OpenOptions::new()
        .append(true)
        .create(true)
        .open(file)
        .and_then(|mut file| writeln!(file, "{}", line(text)));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turn(said: &str) -> String {
        json!({ "hook_event_name": "Stop", "last_assistant_message": said }).to_string()
    }

    #[test]
    fn a_message_is_taken_from_between_its_marks() {
        assert_eq!(
            said(&turn(
                "<commit-message>feat(git) ✨: add the type picker</commit-message>"
            ))
            .unwrap(),
            "feat(git) ✨: add the type picker"
        );
        assert_eq!(
            said(&turn(
                "Here it is:\n<commit-message>\nfix 🐛: close it\n\nWhy.\nHow.\n</commit-message>\nAnything else?"
            ))
            .unwrap(),
            "fix 🐛: close it\n\nWhy.\nHow."
        );
        // the last one, when it tried more than once
        assert_eq!(
            said(&turn(
                "<commit-message>a</commit-message> no: <commit-message>b</commit-message>"
            ))
            .unwrap(),
            "b"
        );
        assert_eq!(said(&turn("fix: no marks")), None);
        assert_eq!(said(&turn("<commit-message>  </commit-message>")), None);
        assert_eq!(said(&turn("<commit-message>never closed")), None);
        assert_eq!(said(r#"{"hook_event_name":"Stop"}"#), None);
        assert_eq!(said("{\"last_assistant_message\":\"cut he"), None);
        assert_eq!(said(""), None);
    }

    #[test]
    fn a_message_keeps_its_lines_and_nothing_a_terminal_acts_on() {
        assert_eq!(
            clean("\n\nfix: a\u{1b}[31mb\r\n\n\n\nbody  \n\n"),
            "fix: a[31mb\n\nbody"
        );
        assert_eq!(clean(&"x".repeat(5000)).chars().count(), MESSAGE_MAX);
    }

    #[test]
    fn a_message_is_written_as_a_line_and_read_back() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.flow");

        keep(&file, "docs 📝: say it\n\nTwo\nlines");

        let written = std::fs::read_to_string(&file).unwrap();

        assert_eq!(written.lines().count(), 1);
        assert_eq!(read(&written).unwrap(), "docs 📝: say it\n\nTwo\nlines");
        // a verdict of a flow is not a message, nor a message a verdict
        assert!(read(&crate::flow::line(true, "done")).is_none());
        assert!(crate::flow::read(&written).is_none());
    }
}
