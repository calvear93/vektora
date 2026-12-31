//! Flows: agents that work toward one goal, stage after stage.
//!
//! The settings hold what a flow is; the interface runs it. This module has what the
//! core does for one: the verdict an agent gives of its step (`vektora flow done`, a
//! line in a file the app watches, as its state is) and the command that checks a
//! step, run by the app and not by the agent.

use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::json;

/// The word after the name of the program that tells how a step of a flow went.
pub const FLOW_COMMAND: &str = "flow";

/// The variable an agent of a flow finds the file of its verdict in.
pub const FLOW_ENV: &str = "VEKTORA_FLOW_FILE";

/// The most that is kept of what an agent says of its step: it is handed to the
/// next agent, and to the person.
/// What an agent of a step may run without asking: the command that tells how its
/// step went, and nothing else of the shell.
pub const VERDICT_TOOL: &str = "Bash(vektora-cli flow done:*)";

/// The `PATH` the agent of a step runs with: the folder of the program of the
/// console first, so that `vektora-cli flow done` is a command it can name, and one a
/// rule of permissions can match. Nothing when the program is not beside the app.
pub fn path_env(app: &std::path::Path) -> Option<(String, String)> {
    let program = crate::cli::program(app);

    if program == app {
        return None;
    }

    let folder = program.parent()?.to_path_buf();
    let rest = std::env::var_os("PATH").unwrap_or_default();
    let joined =
        std::env::join_paths(std::iter::once(folder).chain(std::env::split_paths(&rest))).ok()?;

    Some(("PATH".to_string(), joined.to_string_lossy().into_owned()))
}

/// A text of a step as an argument of the program of its agent: on one line, as a
/// line break ends the arguments of a program that is started by a script of the
/// shell. For such a script (`.cmd`, `.bat`) what `cmd` would read as its own is
/// taken out too: a quote would end the argument early, and `%NAME%` would be
/// replaced by a variable of the environment. Part of these texts is written by
/// other agents, and none of it may run anything.
pub fn arg_text(text: &str, is_batch: bool) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    // a text that starts as an option would be read as one
    let line = if line.starts_with('-') {
        format!(" {line}")
    } else {
        line
    };

    if is_batch {
        line.chars()
            .map(|char| match char {
                '"' => '\'',
                '%' | '^' | '&' | '|' | '<' | '>' | '!' => ' ',
                other => other,
            })
            .collect()
    } else {
        line
    }
}

pub const VERDICT_MAX: usize = 2000;

/// The most that is kept of what a check printed.
const CHECK_TAIL: usize = 4000;

pub const USAGE: &str = "usage: vektora flow done --ok [--summary \"what was done\"]
       vektora flow done --fail \"why\"

Tells Vektora how the step of a flow went. It only works in an agent Vektora started.";

/// Agents that work toward one goal.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct Flow {
    pub id: String,
    pub name: String,
    /// The folder that is worked on.
    pub folder: String,
    /// The AI tool of the steps that name none.
    pub provider_id: String,
    /// The model of the steps that name none; the one of the tool when empty.
    pub model: String,
    /// The effort of the steps that name none; the one of the tool when empty.
    pub effort: String,
    /// How many times, in all, the flow may go back to an earlier step.
    pub max_rounds: u32,
    /// What ends it once its last stage is done: `steps` (nothing more), `command`
    /// (a command that must succeed) or `confirm` (the person).
    pub finish: String,
    pub finish_command: String,
    /// One after the other; the steps of a stage run at the same time.
    pub stages: Vec<FlowStage>,
}

impl Default for Flow {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            folder: String::new(),
            provider_id: String::new(),
            model: String::new(),
            effort: String::new(),
            max_rounds: 6,
            finish: "steps".into(),
            finish_command: String::new(),
            stages: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct FlowStage {
    /// What lets the flow go on: `all` of its steps done, or `any` of them.
    pub join: String,
    pub steps: Vec<FlowStep>,
}

impl Default for FlowStage {
    fn default() -> Self {
        Self {
            join: "all".into(),
            steps: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct FlowStep {
    pub id: String,
    /// `agent`, or `gate`: the person is asked before the flow goes on.
    pub kind: String,
    pub name: String,
    pub color: String,
    /// The folder of the harness the agent runs from; the one of the flow when empty.
    pub harness: String,
    /// What the agent starts from: a command of the harness or any text. `{goal}`,
    /// `{folder}`, `{delivery}`, `{reason}` and `{round}` are replaced.
    pub prompt: String,
    /// Added to what the harness already tells the agent.
    pub instructions: String,
    pub provider_id: String,
    pub model: String,
    pub effort: String,
    /// What it may do without asking: empty, `plan` or `acceptEdits`.
    pub permission_mode: String,
    /// The tools it may use without asking, as the AI tool names them.
    pub allowed_tools: Vec<String>,
    /// `tab`, in a terminal the person can see and write in, or `headless`.
    pub run_in: String,
    pub timeout_minutes: u32,
    /// What makes it done: `agent` (it says so), `command` (a command the app runs
    /// succeeds) or `confirm` (the person says so).
    pub done: String,
    pub check: String,
    /// What happens when it fails: `back` to an earlier step, `retry`, or `notify`.
    pub on_fail: String,
    pub back_to: String,
    /// How many times it may fail before the flow stops.
    pub max_loops: u32,
    /// What a gate asks the person.
    pub question: String,
}

impl Default for FlowStep {
    fn default() -> Self {
        Self {
            id: String::new(),
            kind: "agent".into(),
            name: String::new(),
            color: String::new(),
            harness: String::new(),
            prompt: String::new(),
            instructions: String::new(),
            provider_id: String::new(),
            model: String::new(),
            effort: String::new(),
            permission_mode: String::new(),
            allowed_tools: Vec::new(),
            run_in: "tab".into(),
            timeout_minutes: 30,
            done: "agent".into(),
            check: String::new(),
            on_fail: "notify".into(),
            back_to: String::new(),
            max_loops: 3,
            question: String::new(),
        }
    }
}

/// How a step went, as its agent tells it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Verdict {
    /// The agent that gave it.
    pub id: String,
    pub ok: bool,
    /// What it did, or why it could not.
    pub text: String,
}

/// Text of an agent as it is kept: on one line, with nothing a terminal would act
/// on, and no longer than a person reads.
pub fn clean(text: &str, most: usize) -> String {
    let plain: String = text
        .chars()
        .map(|one| if one.is_control() { ' ' } else { one })
        .collect();
    let plain = plain.split_whitespace().collect::<Vec<_>>().join(" ");

    match plain.char_indices().nth(most) {
        Some((end, _)) => format!("{}…", &plain[..end]),
        None => plain,
    }
}

/// What the words after `vektora flow` say of a step: whether it is done, and the words
/// that go with it.
pub fn parse(args: &[String]) -> Result<(bool, String), String> {
    let mut words = args.iter().map(String::as_str);

    if words.next() != Some("done") {
        return Err(USAGE.to_string());
    }

    match (words.next(), words.next(), words.next(), words.next()) {
        (Some("--ok"), None, ..) => Ok((true, String::new())),
        (Some("--ok"), Some("--summary"), Some(summary), None) => Ok((true, summary.to_string())),
        (Some("--fail"), Some(reason), None, _) if !reason.trim().is_empty() => {
            Ok((false, reason.to_string()))
        }
        _ => Err(USAGE.to_string()),
    }
}

/// The line a verdict is written as.
pub fn line(ok: bool, text: &str) -> String {
    json!({ "ok": ok, "text": clean(text, VERDICT_MAX) }).to_string()
}

/// The verdict a line holds; nothing when it is not one.
pub fn read(line: &str) -> Option<(bool, String)> {
    let value: serde_json::Value = serde_json::from_str(line.trim()).ok()?;

    Some((
        value.get("ok")?.as_bool()?,
        clean(value.get("text")?.as_str()?, VERDICT_MAX),
    ))
}

/// What `vektora flow done …` does: writes the verdict where the app reads it. Gives
/// the code the program ends with: 0 when it was written, 2 when it was not.
pub fn command(args: &[String], file: Option<String>) -> Result<(), String> {
    let (ok, text) = parse(args)?;
    let file = file
        .filter(|file| !file.is_empty())
        .ok_or("vektora flow: this terminal is not an agent of Vektora")?;
    let mut opened = OpenOptions::new()
        .append(true)
        .create(true)
        .open(&file)
        .map_err(|error| format!("vektora flow: {error}"))?;

    writeln!(opened, "{}", line(ok, &text)).map_err(|error| format!("vektora flow: {error}"))
}

/// How a check went.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checked {
    pub ok: bool,
    /// The end of what it printed.
    pub output: String,
}

/// The end of a text, from the start of a line where there is one.
fn tail(text: &str, most: usize) -> String {
    let Some((start, _)) = text.char_indices().rev().nth(most) else {
        return text.trim().to_string();
    };
    let kept = &text[start..];

    kept.find('\n')
        .map_or(kept, |line| &kept[line + 1..])
        .trim()
        .to_string()
}

/// Runs the command that checks a step, in the folder of the flow, with the shell of
/// the system. It is done when the command ends with 0; a command that takes longer
/// than it may is ended and is a failure.
pub fn check(folder: &str, command: &str, limit: Duration) -> Result<Checked, String> {
    let cwd = crate::harness::expand(folder);

    if command.trim().is_empty() {
        return Err("there is no command to check with".into());
    }

    if crate::git::is_network(&cwd) || !cwd.is_dir() {
        return Err(format!("{folder} is not a folder here"));
    }

    run(&cwd, command, limit)
}

/// The shell of this system, told to run a line. On Windows the line goes to `cmd`
/// as it was written: quoted as an argument of a program, a command with quotes of
/// its own (the path of a program with a space in it) would not be the same command.
#[cfg(windows)]
fn shell(command: &str) -> Command {
    use std::os::windows::process::CommandExt;

    let mut shell = Command::new("cmd");

    shell.raw_arg(format!("/D /S /C \"{command}\""));
    shell
}

#[cfg(not(windows))]
fn shell(command: &str) -> Command {
    let mut shell = Command::new("sh");

    shell.args(["-c", command]);
    shell
}

fn run(cwd: &Path, command: &str, limit: Duration) -> Result<Checked, String> {
    let mut shell = shell(command);
    // what it prints is kept in a file: a pipe nobody reads would stop it
    let kept = std::env::temp_dir().join(format!(
        "vektora-check-{}-{:x}.log",
        std::process::id(),
        Instant::now().elapsed().as_nanos()
            ^ (command.len() as u128) << 8
            ^ std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |since| since.as_nanos())
    ));
    let output = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(&kept)
        .map_err(|error| error.to_string())?;

    shell
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(output.try_clone().map_err(|error| error.to_string())?)
        .stderr(output.try_clone().map_err(|error| error.to_string())?);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        // no console window flashes next to the app
        shell.creation_flags(0x0800_0000);
    }

    let mut child = shell.spawn().map_err(|error| {
        let _ = std::fs::remove_file(&kept);

        error.to_string()
    })?;
    let started = Instant::now();
    let ended = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status.success()),
            Ok(None) if started.elapsed() >= limit => {
                let _ = child.kill();
                let _ = child.wait();

                break None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(100)),
            Err(error) => {
                let _ = std::fs::remove_file(&kept);

                return Err(error.to_string());
            }
        }
    };
    let mut printed = Vec::new();
    let mut output = output;

    {
        use std::io::Seek;

        let _ = output.rewind();
    }
    let _ = output.read_to_end(&mut printed);
    drop(output);
    let _ = std::fs::remove_file(&kept);

    let printed = tail(&String::from_utf8_lossy(&printed), CHECK_TAIL);

    Ok(match ended {
        Some(ok) => Checked {
            ok,
            output: printed,
        },
        None => Checked {
            ok: false,
            output: format!("it took longer than it may\n{printed}")
                .trim()
                .to_string(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_of_a_step_is_one_argument_that_runs_nothing() {
        assert_eq!(
            arg_text("Review it.\r\n  Fail with\twhy.", false),
            "Review it. Fail with why."
        );
        assert_eq!(arg_text("say \"hi\" & 100%", false), "say \"hi\" & 100%");
        // what starts as an option is not one
        assert_eq!(
            arg_text("--dangerously-skip-permissions", false),
            " --dangerously-skip-permissions"
        );
        assert!(!arg_text("\n -p x", true).starts_with('-'));
        // a script of the shell would read these as its own
        assert_eq!(
            arg_text("x\" & calc & echo \"%USERNAME%\n> out", true),
            "x'   calc   echo ' USERNAME    out"
        );
    }

    fn words(text: &[&str]) -> Vec<String> {
        text.iter().map(|word| (*word).to_string()).collect()
    }

    #[test]
    fn the_words_of_a_verdict_are_read() {
        assert_eq!(parse(&words(&["done", "--ok"])), Ok((true, String::new())));
        assert_eq!(
            parse(&words(&["done", "--ok", "--summary", "PR 12 opened"])),
            Ok((true, "PR 12 opened".into()))
        );
        assert_eq!(
            parse(&words(&["done", "--fail", "two tests fail"])),
            Ok((false, "two tests fail".into()))
        );

        // a failure says why, and nothing else is a verdict
        for wrong in [
            vec!["done"],
            vec!["done", "--fail"],
            vec!["done", "--fail", "  "],
            vec!["done", "--ok", "extra"],
            vec!["done", "--ok", "--summary"],
            vec!["start"],
            vec![],
        ] {
            assert!(parse(&words(&wrong)).is_err(), "{wrong:?}");
        }
    }

    #[test]
    fn a_verdict_is_written_as_a_line_and_read_back() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("agent.flow");
        let given = Some(file.to_string_lossy().into_owned());

        command(
            &words(&["done", "--fail", "lint\nfails\u{1b}[31m"]),
            given.clone(),
        )
        .unwrap();
        command(&words(&["done", "--ok", "--summary", "all green"]), given).unwrap();

        let written = std::fs::read_to_string(&file).unwrap();
        let verdicts: Vec<_> = written.lines().filter_map(read).collect();

        // what an agent says is kept on one line, with nothing a terminal acts on
        assert_eq!(
            verdicts,
            [
                (false, "lint fails [31m".to_string()),
                (true, "all green".to_string())
            ]
        );
        assert_eq!(read("not a verdict"), None);
        assert_eq!(read(r#"{"ok":"yes","text":"x"}"#), None);
    }

    #[test]
    fn a_verdict_is_only_given_by_an_agent_of_the_app() {
        assert!(command(&words(&["done", "--ok"]), None).is_err());
        assert!(command(&words(&["done", "--ok"]), Some(String::new())).is_err());
    }

    #[test]
    fn what_an_agent_says_is_cut_to_what_a_person_reads() {
        let long = "word ".repeat(1000);
        let kept = clean(&long, VERDICT_MAX);

        assert_eq!(kept.chars().count(), VERDICT_MAX + 1);
        assert!(kept.ends_with('…'));
        assert_eq!(clean("  a\tb\r\nc  ", 10), "a b c");
    }

    #[test]
    fn a_check_is_done_when_its_command_succeeds() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_string_lossy().into_owned();
        let passed = check(&folder, "echo fine", Duration::from_secs(20)).unwrap();

        assert!(passed.ok);
        assert_eq!(passed.output, "fine");

        let failed = check(&folder, "echo broken && exit 3", Duration::from_secs(20)).unwrap();

        assert!(!failed.ok);
        assert_eq!(failed.output, "broken");
    }

    #[test]
    fn a_check_runs_its_command_as_it_was_written() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().display().to_string();
        // quotes of its own reach the shell as they are, not escaped for a program
        let quoted = check(
            &folder,
            "echo \"a b\" && echo done",
            Duration::from_secs(20),
        )
        .unwrap();

        assert!(quoted.ok, "{}", quoted.output);
        assert!(quoted.output.contains("a b"), "{}", quoted.output);
        assert!(!quoted.output.contains('\\'), "{}", quoted.output);
        assert!(quoted.output.contains("done"), "{}", quoted.output);
    }

    #[test]
    fn a_check_that_takes_too_long_is_ended_as_a_failure() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_string_lossy().into_owned();
        let slow = if cfg!(windows) {
            "ping -n 20 127.0.0.1 > nul"
        } else {
            "sleep 20"
        };
        let started = Instant::now();
        let ended = check(&folder, slow, Duration::from_millis(400)).unwrap();

        assert!(!ended.ok);
        assert!(ended.output.starts_with("it took longer"));
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn a_check_needs_a_command_and_a_folder_of_this_machine() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_string_lossy().into_owned();

        assert!(check(&folder, "  ", Duration::from_secs(1)).is_err());
        assert!(check(
            &dir.path().join("missing").to_string_lossy(),
            "echo x",
            Duration::from_secs(1)
        )
        .is_err());
        assert!(check(r"\\server\share\repo", "echo x", Duration::from_secs(1)).is_err());
    }

    #[test]
    fn the_end_of_a_long_output_is_kept_from_the_start_of_a_line() {
        let text = format!("{}\nlast line", "x".repeat(50));

        assert_eq!(tail(&text, 20), "last line");
        assert_eq!(tail("short", 20), "short");
    }
}
