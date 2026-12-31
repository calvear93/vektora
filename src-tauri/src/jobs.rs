//! What an agent leaves running in the background: a command, a subagent. Its tool says
//! what each one is and the file it writes in, and at the end of each turn the ones that
//! go on. The window is told of them without their files: it asks for what one wrote by
//! its id, so nothing else can be read this way.

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// How much is given of what a job wrote: the end of it.
const OUTPUT_MAX: u64 = 64 * 1024;
/// How much is kept of a command, or of what a job is for.
const TEXT_MAX: usize = 4000;

/// Something that runs in the background of an agent.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Job {
    pub id: String,
    /// `shell`, `subagent`, or what its tool calls it.
    pub kind: String,
    /// What it is for, in words.
    pub text: String,
    /// The command it runs, or what a subagent was asked.
    pub command: String,
    /// The file it writes in. It is kept by the core, and not told to the window.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub output: String,
}

/// What happened with the jobs of an agent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum JobNews {
    Started { job: Job },
    Ended { id: String },
    /// The agent ended its turn with these still running.
    Left { jobs: Vec<Job> },
}

/// What a job wrote.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Output {
    pub text: String,
    /// Whether there was more before it.
    pub is_cut: bool,
    /// The file it is in, to open it.
    pub path: String,
}

fn text(value: &Value, name: &str) -> String {
    value[name]
        .as_str()
        .unwrap_or_default()
        .chars()
        .filter(|letter| !letter.is_control() || matches!(letter, '\n' | '\t'))
        .take(TEXT_MAX)
        .collect::<String>()
        .trim()
        .to_string()
}

/// The words of a tag in a notice Claude is given.
fn tagged<'a>(notice: &'a str, tag: &str) -> Option<&'a str> {
    let after = notice.split_once(&format!("<{tag}>"))?.1;

    Some(after.split_once(&format!("</{tag}>"))?.0.trim())
}

/// What an event of Claude says of what it has in the background; nothing for the others.
pub fn told(input: &str) -> Option<JobNews> {
    // most events are of tools that leave nothing running: they are not parsed
    if ![
        "backgroundTaskId",
        "async_launched",
        "background_tasks",
        "\"SessionStart\"",
        "\"SubagentStop\"",
        "\"TaskStop\"",
        "<task-notification>",
    ]
    .iter()
    .any(|sign| input.contains(sign))
    {
        return None;
    }

    let sent: Value = serde_json::from_str(input).ok()?;
    let (given, answer) = (&sent["tool_input"], &sent["tool_response"]);

    match sent["hook_event_name"].as_str()? {
        "PostToolUse" if answer["backgroundTaskId"].is_string() => Some(JobNews::Started {
            job: Job {
                id: text(answer, "backgroundTaskId"),
                kind: "shell".into(),
                text: text(given, "description"),
                command: text(given, "command"),
                output: text(answer, "backgroundOutputPath"),
            },
        }),
        "PostToolUse" if answer["status"] == "async_launched" => Some(JobNews::Started {
            job: Job {
                id: text(answer, "agentId"),
                kind: "subagent".into(),
                text: text(answer, "description"),
                command: text(answer, "prompt"),
                output: text(answer, "outputFile"),
            },
        }),
        "PostToolUse" if sent["tool_name"] == "TaskStop" => Some(JobNews::Ended {
            id: text(answer, "task_id"),
        }),
        "SubagentStop" => Some(JobNews::Ended { id: text(&sent, "agent_id") }),
        "UserPromptSubmit" => {
            let notice = sent["prompt"].as_str()?;

            matches!(tagged(notice, "status")?, "completed" | "failed" | "killed" | "stopped")
                .then(|| tagged(notice, "task-id"))
                .flatten()
                .map(|id| JobNews::Ended { id: id.to_string() })
        }
        "SessionStart" if matches!(sent["source"].as_str(), Some("startup" | "resume")) => {
            Some(JobNews::Left { jobs: Vec::new() })
        }
        "Stop" => Some(JobNews::Left {
            jobs: sent["background_tasks"]
                .as_array()?
                .iter()
                .filter(|task| task["status"] == "running")
                .map(|task| Job {
                    id: text(task, "id"),
                    kind: text(task, "type"),
                    text: text(task, "description"),
                    command: text(task, "command"),
                    output: String::new(),
                })
                .collect(),
        }),
        _ => None,
    }
    .filter(|news| match news {
        JobNews::Started { job } => !job.id.is_empty(),
        JobNews::Ended { id } => !id.is_empty(),
        JobNews::Left { .. } => true,
    })
}

/// The file each job writes in, by its agent and its id.
static FILES: LazyLock<Mutex<HashMap<String, HashMap<String, PathBuf>>>> =
    LazyLock::new(Mutex::default);

/// Keeps the file of a job that started, and takes it out of what the window is told.
pub fn settle(agent: &str, mut news: JobNews) -> JobNews {
    if let JobNews::Started { job } = &mut news {
        let file = PathBuf::from(std::mem::take(&mut job.output));

        if file.is_absolute() {
            FILES
                .lock()
                .entry(agent.to_string())
                .or_default()
                .insert(job.id.clone(), file);
        }
    }

    news
}

/// Lets go of the files of an agent that was closed.
pub fn forget(agent: &str) {
    FILES.lock().remove(agent);
}

/// What a job wrote so far, the end of it; nothing when the agent told of no such job, or
/// it wrote nothing.
pub fn output(agent: &str, job: &str) -> Option<Output> {
    let file = FILES.lock().get(agent)?.get(job)?.clone();

    read(&file)
}

fn read(path: &Path) -> Option<Output> {
    let mut file = File::open(path).ok()?;
    let length = file.metadata().ok().filter(std::fs::Metadata::is_file)?.len();
    let is_cut = length > OUTPUT_MAX;

    file.seek(SeekFrom::Start(length.saturating_sub(OUTPUT_MAX))).ok()?;

    let mut bytes = Vec::new();

    file.take(OUTPUT_MAX).read_to_end(&mut bytes).ok()?;

    let whole = String::from_utf8_lossy(&bytes);
    // the first line may have lost its start
    let text = match whole.split_once('\n') {
        Some((_, rest)) if is_cut => rest,
        _ => &whole,
    };

    Some(Output {
        text: conversation(text).unwrap_or_else(|| plain(text)),
        is_cut,
        path: path.to_string_lossy().into_owned(),
    })
}

/// What a subagent said and used, from the record of its conversation; nothing when the
/// text is not one.
fn conversation(text: &str) -> Option<String> {
    let entries: Vec<Value> = text
        .lines()
        .filter(|line| !line.trim().is_empty())
        // a line being written is not whole yet
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect();

    if !text.trim_start().starts_with('{') || !entries.iter().any(|entry| entry["message"].is_object()) {
        return None;
    }

    let said: Vec<String> = entries
        .iter()
        .filter(|entry| entry["type"] == "assistant")
        .filter_map(|entry| entry["message"]["content"].as_array())
        .flatten()
        .filter_map(|part| match part["type"].as_str()? {
            "text" => Some(plain(part["text"].as_str()?)),
            "tool_use" => {
                let input = &part["input"];
                let what = ["description", "file_path", "pattern", "command", "url"]
                    .iter()
                    .find_map(|name| input[*name].as_str())
                    .unwrap_or_default();

                Some(plain(format!("› {} {what}", part["name"].as_str()?).trim_end()))
            }
            _ => None,
        })
        .collect();

    Some(said.join("\n"))
}

/// A text with nothing a terminal would act on. A line that was drawn over is as it was
/// left.
fn plain(text: &str) -> String {
    let mut clean = String::with_capacity(text.len());
    let mut letters = text.chars().peekable();

    while let Some(letter) = letters.next() {
        match letter {
            '\u{1b}' => match letters.next() {
                Some('[') => {
                    while letters.next().is_some_and(|one| !('@'..='~').contains(&one)) {}
                }
                Some(']') => {
                    while let Some(one) = letters.next() {
                        if one == '\u{7}' {
                            break;
                        }
                        if one == '\u{1b}' {
                            letters.next();
                            break;
                        }
                    }
                }
                _ => {}
            },
            '\r' if letters.peek() == Some(&'\n') => {}
            '\r' => clean.truncate(clean.rfind('\n').map_or(0, |at| at + 1)),
            '\n' | '\t' => clean.push(letter),
            _ if letter.is_control() => {}
            _ => clean.push(letter),
        }
    }

    clean
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn shell(output: &Path) -> String {
        json!({
            "hook_event_name": "PostToolUse", "tool_name": "Bash",
            "tool_input": { "command": "bun run dev", "description": "Start the server" },
            "tool_response": { "stdout": "", "backgroundTaskId": "b1", "backgroundOutputPath": output },
        })
        .to_string()
    }

    #[test]
    fn a_command_left_running_is_told_without_its_file() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("b1.output");
        let news = settle("agent-a", told(&shell(&file)).unwrap());
        let JobNews::Started { job } = &news else { panic!("{news:?}") };

        assert_eq!((job.id.as_str(), job.kind.as_str()), ("b1", "shell"));
        assert_eq!((job.text.as_str(), job.command.as_str()), ("Start the server", "bun run dev"));
        assert!(!serde_json::to_string(&news).unwrap().contains("b1.output"));

        // nothing is read until it writes, nor of a job or an agent that was not told of
        assert_eq!(output("agent-a", "b1"), None);
        std::fs::write(&file, "\u{1b}[32mready\u{1b}[0m\r\n10%\r100%\n").unwrap();
        assert_eq!(output("agent-a", "b1").unwrap().text, "ready\n100%\n");
        assert_eq!(output("agent-a", &file.to_string_lossy()), None);
        assert_eq!(output("agent-b", "b1"), None);

        forget("agent-a");
        assert_eq!(output("agent-a", "b1"), None);
    }

    #[test]
    fn a_long_output_gives_its_end_from_a_whole_line() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("long.output");

        std::fs::write(&file, "a line of it\n".repeat(20_000)).unwrap();

        let read = read(&file).unwrap();

        assert!(read.is_cut && read.text.len() as u64 <= OUTPUT_MAX);
        assert!(read.text.starts_with("a line of it\n"));
    }

    #[test]
    fn the_end_of_a_turn_says_what_goes_on() {
        let stop = json!({
            "hook_event_name": "Stop",
            "background_tasks": [
                { "id": "b1", "type": "shell", "status": "running", "description": "Serve", "command": "serve" },
                { "id": "b2", "type": "shell", "status": "completed" },
            ],
        });
        let Some(JobNews::Left { jobs }) = told(&stop.to_string()) else { panic!() };

        assert_eq!(jobs.iter().map(|job| job.id.as_str()).collect::<Vec<_>>(), ["b1"]);
        // a turn that does not say leaves them as they were
        assert_eq!(told(r#"{"hook_event_name":"Stop"}"#), None);
    }

    #[test]
    fn one_that_ends_is_told_by_its_id() {
        let ended = |id: &str| Some(JobNews::Ended { id: id.into() });
        let notice = "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>";

        assert_eq!(told(&json!({ "hook_event_name": "UserPromptSubmit", "prompt": notice }).to_string()), ended("b1"));
        assert_eq!(told(r#"{"hook_event_name":"SubagentStop","agent_id":"a1"}"#), ended("a1"));
        assert_eq!(
            told(r#"{"hook_event_name":"PostToolUse","tool_name":"TaskStop","tool_response":{"task_id":"b2"}}"#),
            ended("b2")
        );
        assert_eq!(told(r#"{"hook_event_name":"PostToolUse","tool_name":"Read","tool_response":{}}"#), None);
    }

    #[test]
    fn the_record_of_a_subagent_is_read_as_what_it_said() {
        let record = [
            json!({ "type": "user", "message": { "content": "look" } }),
            json!({ "type": "assistant", "message": { "content": [
                { "type": "text", "text": "Looking." },
                { "type": "tool_use", "name": "Read", "input": { "file_path": "a.ts" } },
            ] } }),
        ]
        .map(|entry| entry.to_string())
        .join("\n");

        assert_eq!(conversation(&record).unwrap(), "Looking.\n› Read a.ts");
        assert_eq!(conversation("{\"port\": 1}\n"), None);
    }
}
