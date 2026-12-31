//! Providers: the AI command-line tools the app launches. Each one is a profile of
//! the settings, with no code of its own, and keeps its own login: the app runs the
//! tool and never reads its credentials.

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::config::ProviderProfile;

/// Where `{prompt}` stands in the arguments of a profile.
const PROMPT: &str = "{prompt}";

/// What has Claude Code go on with the last conversation of the folder it runs in.
pub const CONTINUE: &str = "--continue";

/// How long a tool has to print its version.
const DETECT_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderStatus {
    pub id: String,
    pub label: String,
    pub installed: bool,
    /// What the tool prints as its version; empty when it would not say.
    pub version: String,
    /// Where the tool was found.
    pub path: String,
    pub install_hint: String,
}

/// Where the program of a profile is, when it is installed.
pub fn locate(profile: &ProviderProfile) -> Option<PathBuf> {
    which::which(&profile.command).ok()
}

/// The first line a program prints when run with these arguments, if it ends in time.
fn first_line(program: &PathBuf, args: &[String]) -> Option<String> {
    let mut command = Command::new(program);

    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        // no console window flashes next to the app
        command.creation_flags(0x0800_0000);
    }

    let mut child = command.spawn().ok()?;
    let started = Instant::now();

    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < DETECT_TIMEOUT => {
                std::thread::sleep(Duration::from_millis(40));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();

                return None;
            }
        }
    }

    let output = child.wait_with_output().ok()?;

    String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_string)
}

/// Whether the tool of a profile is installed here, and which version.
pub fn detect(profile: &ProviderProfile) -> ProviderStatus {
    let path = locate(profile);
    let version = path
        .as_ref()
        .filter(|_| !profile.detect_args.is_empty())
        .and_then(|path| first_line(path, &profile.detect_args))
        .unwrap_or_default();

    ProviderStatus {
        id: profile.id.clone(),
        label: profile.label.clone(),
        installed: path.is_some(),
        version,
        path: path
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_default(),
        install_hint: profile.install_hint.clone(),
    }
}

/// The state of every profile, each tool asked at the same time.
pub fn detect_all(profiles: &[ProviderProfile]) -> Vec<ProviderStatus> {
    std::thread::scope(|scope| {
        let asked: Vec<_> = profiles
            .iter()
            .filter(|profile| !profile.disabled)
            .map(|profile| scope.spawn(|| detect(profile)))
            .collect();

        asked
            .into_iter()
            .filter_map(|status| status.join().ok())
            .collect()
    })
}

/// The arguments of a session in a terminal: those of every session, then those that
/// hand it a prompt to start from, when there is one.
pub fn session_args(profile: &ProviderProfile, prompt: Option<&str>) -> Vec<String> {
    let mut args = profile.interactive_args.clone();

    if let Some(prompt) = prompt.map(str::trim).filter(|prompt| !prompt.is_empty()) {
        args.extend(
            profile
                .prompt_args
                .iter()
                .map(|arg| arg.replace(PROMPT, prompt)),
        );
    }

    args
}

/// Whether the program of a tool is a script of the shell (`.cmd`, `.bat`), as the
/// ones a package manager installs are on Windows: its arguments are read by `cmd`.
pub fn is_batch(profile: &ProviderProfile) -> bool {
    which::which(&profile.command)
        .ok()
        .and_then(|program| {
            program
                .extension()
                .map(|extension| extension.to_string_lossy().to_ascii_lowercase())
        })
        .is_some_and(|extension| extension == "cmd" || extension == "bat")
}

/// What a step of a flow asks of the session of its agent, besides its prompt.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StepOptions {
    pub model: String,
    pub effort: String,
    pub tools: Vec<String>,
    pub instructions: String,
    pub permission_mode: String,
    /// The folder the flow works on, when it is not the one the agent runs in.
    pub folder: String,
}

/// Whether a word can be an argument of a command: it has no space and does not
/// read as an option.
fn is_word(word: &str) -> bool {
    !word.is_empty()
        && !word.starts_with('-')
        && word
            .chars()
            .all(|one| one.is_ascii_alphanumeric() || "._:-[]/@".contains(one))
}

/// The name of a tool as it is given to the AI tool: `Read`, `Bash(git status:*)`,
/// `mcp__server__tool`. It has no comma, which is what stands between two of them.
fn is_tool(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && !name.contains(',')
        && !name.chars().any(char::is_control)
}

/// The arguments a session the person starts is given for the model and the effort
/// they chose for new agents; none for what they left to the tool.
pub fn start_args(profile: &ProviderProfile, model: &str, effort: &str) -> Vec<String> {
    let mut args = Vec::new();

    if is_word(model) {
        args.extend(profile.model_args.iter().map(|arg| arg.replace("{model}", model)));
    }
    if is_word(effort) {
        args.extend(profile.effort_args.iter().map(|arg| arg.replace("{effort}", effort)));
    }

    args
}

/// The modes an agent the person starts can enter in: never one that asks nothing.
pub const START_MODES: [&str; 5] = ["manual", "plan", "acceptEdits", "auto", "dontAsk"];

/// The mode an agent enters in, as its tool names it; none to leave it to the tool, and
/// for what is no mode of these. `default` is what the one that asks was called.
pub fn start_mode(mode: &str) -> Option<&str> {
    let mode = if mode == "default" { "manual" } else { mode };

    START_MODES.contains(&mode).then_some(mode)
}

/// The arguments that have an agent enter in a mode, whatever its tool is set to.
pub fn mode_args(profile: &ProviderProfile, mode: &str) -> Vec<String> {
    start_mode(mode).map_or_else(Vec::new, |mode| {
        profile
            .permission_args
            .iter()
            .map(|arg| arg.replace("{mode}", mode))
            .collect()
    })
}

/// The names tools give the mode that asks before each thing. No other is taken as
/// the mode of a step that names none: never one that skips the asking.
const ASK_MODES: [&str; 2] = ["manual", "default"];

/// The arguments that give a session what a step asks for, for what the tool has
/// arguments for; what it has none for is left out. The tools come last: a tool that
/// takes several names takes every word after them.
pub fn option_args(profile: &ProviderProfile, options: &StepOptions) -> Vec<String> {
    let mut args = Vec::new();
    let mut filled = |template: &[String], name: &str, value: &str| {
        if !value.is_empty() {
            args.extend(template.iter().map(|arg| arg.replace(name, value)));
        }
    };

    if is_word(&options.model) {
        filled(&profile.model_args, "{model}", &options.model);
    }
    if is_word(&options.effort) {
        filled(&profile.effort_args, "{effort}", &options.effort);
    }
    // a step that asks for no mode, or for one the app does not give, runs in the
    // one that asks before each thing: the default of the person may be another,
    // and a step says which it runs in
    let asked = options.permission_mode.as_str();
    let mode = if crate::schedule::PERMISSION_MODES.contains(&asked) {
        asked
    } else {
        profile.ask_mode.as_str()
    };

    if crate::schedule::PERMISSION_MODES.contains(&mode) || ASK_MODES.contains(&mode) {
        filled(&profile.permission_args, "{mode}", mode);
    }

    let folder = options.folder.trim();

    if !folder.starts_with('-') {
        filled(&profile.folder_args, "{folder}", folder);
    }

    let instructions = options.instructions.trim();

    // a text that starts as an option would be read as one
    filled(
        &profile.instructions_args,
        "{instructions}",
        &if instructions.starts_with('-') {
            format!(" {instructions}")
        } else {
            instructions.to_string()
        },
    );

    // the one command of the shell every step may run unasked: its verdict
    let tools: Vec<&str> = options
        .tools
        .iter()
        .map(|tool| tool.trim())
        .filter(|tool| is_tool(tool))
        .chain(std::iter::once(crate::flow::VERDICT_TOOL))
        .collect();

    filled(&profile.tools_args, "{tools}", &tools.join(","));

    args
}

/// The longest id of a session that is taken.
const SESSION_ID_MAX: usize = 96;

/// The session of a run with no terminal, in what its tool printed: the id
/// `claude-stream-json` gives in its events. Only an id made of letters, digits,
/// `-` and `_`, starting with a letter or a digit, is taken: it becomes an argument
/// of a command, and must never read as an option of it.
pub fn session_id(parser: &str, output: &str) -> Option<String> {
    if parser != "claude-stream-json" {
        return None;
    }

    output.lines().find_map(|line| {
        let event: serde_json::Value = serde_json::from_str(line).ok()?;
        let id = event.get("session_id")?.as_str()?;
        let is_id = id.starts_with(|first: char| first.is_ascii_alphanumeric())
            && id.len() <= SESSION_ID_MAX
            && id
                .chars()
                .all(|letter| letter.is_ascii_alphanumeric() || matches!(letter, '-' | '_'));

        is_id.then(|| id.to_string())
    })
}

/// The arguments of a session in a terminal that takes up one that was had before;
/// `None` for a tool that cannot.
pub fn resume_args(profile: &ProviderProfile, session: &str) -> Option<Vec<String>> {
    if profile.resume_args.is_empty() {
        return None;
    }

    let mut args = profile.interactive_args.clone();

    args.extend(
        profile
            .resume_args
            .iter()
            .map(|arg| arg.replace("{session}", session)),
    );
    Some(args)
}

/// The answer in what a tool printed in a run with no terminal.
///
/// `claude-stream-json` is a line of JSON per event, the last one of type `result`
/// carrying the answer; anything else is the answer as printed.
pub fn headless_answer(parser: &str, output: &str) -> Result<String, crate::error::AppError> {
    if parser != "claude-stream-json" {
        return Ok(output.trim().to_string());
    }

    let result = output
        .lines()
        .rev()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .find(|event| event["type"] == "result")
        .ok_or(crate::error::AppError::new("agents.no_answer", "the tool gave no answer"))?;
    let text = result["result"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_string();

    if result["is_error"] == true || text.is_empty() {
        return Err(if text.is_empty() {
            crate::error::AppError::new("agents.no_answer", "the tool gave no answer")
        } else {
            text.into()
        });
    }

    Ok(text)
}

/// What a tool printed in a run with no terminal, as a person reads it.
///
/// Of `claude-stream-json` it keeps what the agent said, the tools it used and its
/// answer; a line that is not an event is kept as it is.
pub fn transcript(parser: &str, output: &str) -> String {
    if parser != "claude-stream-json" {
        return output.trim().to_string();
    }

    let mut lines: Vec<String> = Vec::new();

    for line in output.lines().filter(|line| !line.trim().is_empty()) {
        let Ok(event) = serde_json::from_str::<serde_json::Value>(line) else {
            lines.push(line.trim_end().to_string());

            continue;
        };

        match event["type"].as_str() {
            Some("assistant") => {
                for part in event["message"]["content"].as_array().into_iter().flatten() {
                    match part["type"].as_str() {
                        Some("text") => {
                            let text = part["text"].as_str().unwrap_or_default().trim();

                            if !text.is_empty() {
                                lines.push(text.to_string());
                            }
                        }
                        Some("tool_use") => {
                            let input = &part["input"];
                            // what tells one use of a tool from another, when it says
                            let about = ["command", "file_path", "pattern", "url", "description"]
                                .iter()
                                .find_map(|key| input[key].as_str())
                                .map(|text| text.lines().next().unwrap_or_default())
                                .unwrap_or_default();
                            let name = part["name"].as_str().unwrap_or("tool");

                            lines.push(if about.is_empty() {
                                format!("→ {name}")
                            } else {
                                format!("→ {name}: {about}")
                            });
                        }
                        _ => {}
                    }
                }
            }
            Some("result") => {
                let text = event["result"].as_str().unwrap_or_default().trim();
                let said = lines.last().map(String::as_str);

                // the answer is often what the agent said last: not told twice
                if !text.is_empty() && said != Some(text) {
                    lines.push(text.to_string());
                }
            }
            _ => {}
        }
    }

    lines.join("\n\n")
}

/// Asks a tool one thing, with no terminal, and gives its answer. The tool runs in
/// `cwd`, logged in as the person left it; it is ended when it takes too long.
pub fn ask(
    profile: &ProviderProfile,
    prompt: &str,
    cwd: &std::path::Path,
    limit: Duration,
) -> Result<String, crate::error::AppError> {
    let program = locate(profile).ok_or(crate::error::AppError::new(
        "agents.not_installed",
        format!("{} is not installed", profile.label),
    )
    .with("name", profile.label.to_string()))?;

    if profile.headless_args.is_empty() {
        return Err(crate::error::AppError::new(
            "agents.needs_terminal",
            format!("{} cannot run without a terminal", profile.label),
        )
        .with("name", profile.label.to_string()));
    }

    let mut command = Command::new(program);

    command
        .args(
            profile
                .headless_args
                .iter()
                .map(|arg| arg.replace("{prompt}", prompt)),
        )
        .envs(&profile.env)
        .current_dir(cwd);

    let Ended {
        errors,
        is_ok,
        output,
    } = run_within(command, "", limit).map_err(|error| {
        error.unwrap_or_else(|| format!("{} took too long to answer", profile.label))
    })?;

    match headless_answer(&profile.headless_parser, &output) {
        Ok(answer) if is_ok => Ok(answer),
        Ok(_) | Err(_) if !errors.trim().is_empty() => Err(errors.trim().to_string().into()),
        Ok(answer) => Ok(answer),
        Err(error) => Err(error),
    }
}

/// What a program left once it ended.
pub struct Ended {
    pub is_ok: bool,
    pub output: String,
    pub errors: String,
}

/// Runs a program with no window, gives it its input and waits for it to end. It fails
/// with why it could not run, or with nothing when it took too long and was ended.
pub fn run_within(
    mut command: Command,
    input: &str,
    limit: Duration,
) -> Result<Ended, Option<String>> {
    use std::io::{Read, Write};

    command
        .stdin(if input.is_empty() {
            Stdio::null()
        } else {
            Stdio::piped()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        // no console window flashes next to the app
        command.creation_flags(0x0800_0000);
    }

    fn drain(mut from: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = from.read_to_end(&mut bytes);

            String::from_utf8_lossy(&bytes).into_owned()
        })
    }

    let mut child = command.spawn().map_err(|error| Some(error.to_string()))?;
    // what the tool starts ends with it: one that is out of time is ended whole, not
    // only its first program (a launcher that leaves the real one running)
    #[cfg(windows)]
    let job = crate::kernels::job::Job::of(&child);
    // read while it runs: a tool that fills its pipe would wait for ever
    let printed = drain(child.stdout.take().expect("piped"));
    let complained = drain(child.stderr.take().expect("piped"));

    if let Some(mut stdin) = child.stdin.take() {
        // one that ends without reading it says why by itself
        let _ = stdin.write_all(input.as_bytes());
    }

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(50)),
            Ok(None) => {
                #[cfg(windows)]
                if let Some(job) = &job {
                    job.end();
                }

                let _ = child.kill();
                let _ = child.wait();

                return Err(None);
            }
            Err(error) => return Err(Some(error.to_string())),
        }
    };

    Ok(Ended {
        is_ok: status.success(),
        output: printed.join().unwrap_or_default(),
        errors: complained.join().unwrap_or_default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile() -> ProviderProfile {
        ProviderProfile {
            id: "tool".into(),
            label: "Tool".into(),
            command: "vektora-no-such-tool".into(),
            interactive_args: vec!["--fast".into()],
            prompt_args: vec!["--ask".into(), "{prompt}".into()],
            detect_args: vec!["--version".into()],
            install_hint: "Install it".into(),
            ..ProviderProfile::default()
        }
    }

    #[test]
    fn an_agent_enters_in_the_mode_it_is_given_and_never_in_one_that_asks_nothing() {
        let claude = crate::config::Config::default().providers.remove(0);

        for mode in START_MODES {
            assert_eq!(mode_args(&claude, mode), ["--permission-mode", mode]);
        }
        // as it was written before
        assert_eq!(mode_args(&claude, "default"), ["--permission-mode", "manual"]);
        for mode in ["", "bypassPermissions", "--dangerously-skip-permissions", "other"] {
            assert!(mode_args(&claude, mode).is_empty(), "{mode}");
        }
        // a tool with no modes is given none
        let plain = ProviderProfile { permission_args: Vec::new(), ..claude };

        assert!(mode_args(&plain, "plan").is_empty());
    }

    #[test]
    fn a_run_is_taken_up_again_by_the_session_it_printed() {
        let output = [
            "a line that is no event",
            r#"{"type":"system","subtype":"init","session_id":"0b6f-11_aa"}"#,
            r#"{"type":"result","session_id":"other","result":"done"}"#,
        ]
        .join("\n");
        let mut tool = profile();

        assert_eq!(
            session_id("claude-stream-json", &output).as_deref(),
            Some("0b6f-11_aa")
        );
        assert_eq!(session_id("plain", &output), None);
        // an id is an argument of a command: nothing else is taken for one
        assert_eq!(
            session_id(
                "claude-stream-json",
                r#"{"session_id":"x --dangerously-skip-permissions"}"#
            ),
            None
        );
        assert_eq!(
            session_id(
                "claude-stream-json",
                r#"{"session_id":"--dangerously-skip-permissions"}"#
            ),
            None
        );
        assert_eq!(session_id("claude-stream-json", r#"{"session_id":7}"#), None);

        assert_eq!(resume_args(&tool, "s1"), None);
        tool.resume_args = vec!["--resume".into(), "{session}".into()];
        assert_eq!(
            resume_args(&tool, "s1"),
            Some(vec!["--fast".into(), "--resume".into(), "s1".into()])
        );
    }

    #[test]
    fn what_a_run_printed_is_told_as_a_person_reads_it() {
        let output = [
            r#"{"type":"system","subtype":"init","session_id":"s1"}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Looking at the incidents."},{"type":"tool_use","name":"Bash","input":{"command":"python tools/list.py\n--all"}}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"3 open"}]}}"#,
            "a line that is no event",
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"TodoWrite","input":{}},{"type":"text","text":"There are 3 open."}]}}"#,
            r#"{"type":"result","is_error":false,"result":"There are 3 open."}"#,
        ]
        .join("\n");

        assert_eq!(
            transcript("claude-stream-json", &output),
            "Looking at the incidents.\n\n→ Bash: python tools/list.py\n\na line that is no event\n\n→ TodoWrite\n\nThere are 3 open."
        );
        assert_eq!(transcript("plain", "  as it came\n"), "as it came");
        assert_eq!(transcript("claude-stream-json", ""), "");
    }

    #[test]
    fn a_step_asks_only_for_what_the_tool_has_arguments_for() {
        let claude = crate::config::Config::default()
            .providers
            .into_iter()
            .find(|profile| profile.id == "claude")
            .unwrap();
        let options = StepOptions {
            model: "haiku".into(),
            effort: "low".into(),
            tools: vec!["Read".into(), " Bash(git status:*) ".into(), "--bad".into(), "a,b".into()],
            instructions: "-- never push".into(),
            permission_mode: "plan".into(),
            folder: "C:/repo".into(),
        };

        assert_eq!(
            option_args(&claude, &options),
            [
                "--model", "haiku", "--effort", "low", "--permission-mode", "plan", "--add-dir",
                "C:/repo", "--append-system-prompt", " -- never push", "--allowedTools",
                "Read,Bash(git status:*),Bash(vektora-cli flow done:*)",
            ]
        );
        // what would read as an option, or is no mode of the app, is left out
        assert_eq!(
            option_args(
                &claude,
                &StepOptions {
                    model: "--dangerously-skip-permissions".into(),
                    effort: "low high".into(),
                    permission_mode: "bypassPermissions".into(),
                    folder: "--x".into(),
                    ..StepOptions::default()
                }
            ),
            [
                "--permission-mode",
                "manual",
                "--allowedTools",
                "Bash(vektora-cli flow done:*)"
            ]
        );
        // nor is a mode that skips the asking, written in the settings as the one that asks
        assert_eq!(
            option_args(
                &ProviderProfile {
                    ask_mode: "bypassPermissions".into(),
                    ..claude.clone()
                },
                &StepOptions::default()
            ),
            ["--allowedTools", "Bash(vektora-cli flow done:*)"]
        );
        // a tool with no such arguments is asked for nothing
        assert_eq!(option_args(&profile(), &options), Vec::<String>::new());
    }

    #[test]
    fn a_session_takes_its_prompt_only_when_it_has_one() {
        assert_eq!(session_args(&profile(), None), ["--fast"]);
        assert_eq!(session_args(&profile(), Some("  ")), ["--fast"]);
        assert_eq!(
            session_args(&profile(), Some("/start now")),
            ["--fast", "--ask", "/start now"]
        );
    }

    #[test]
    fn a_tool_that_is_not_installed_says_how_to_get_it() {
        let status = detect(&profile());

        assert!(!status.installed);
        assert!(status.version.is_empty() && status.path.is_empty());
        assert_eq!(status.install_hint, "Install it");
    }

    #[test]
    fn an_installed_tool_gives_its_version() {
        // cargo runs these tests: it is installed wherever they run
        let cargo = ProviderProfile {
            command: "cargo".into(),
            ..profile()
        };
        let status = detect(&cargo);

        assert!(status.installed);
        assert!(status.version.starts_with("cargo "), "{}", status.version);
    }

    #[test]
    fn disabled_profiles_are_not_asked() {
        let off = ProviderProfile {
            disabled: true,
            ..profile()
        };

        assert_eq!(detect_all(&[profile(), off]).len(), 1);
    }

    #[test]
    fn reads_the_answer_of_a_stream_of_events() {
        let output = concat!(
            r#"{"type":"system","subtype":"init"}"#,
            "\n",
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"feat: x"}]}}"#,
            "\n",
            r#"{"type":"result","subtype":"success","is_error":false,"result":" feat: add x \n"}"#,
            "\n",
        );

        assert_eq!(
            headless_answer("claude-stream-json", output),
            Ok("feat: add x".to_string())
        );
    }

    #[test]
    fn an_error_of_the_tool_is_told() {
        let output = r#"{"type":"result","is_error":true,"result":"Not logged in"}"#;

        assert_eq!(
            headless_answer("claude-stream-json", output).map_err(String::from),
            Err("Not logged in".to_string())
        );
        assert!(headless_answer("claude-stream-json", "nothing of the kind").is_err());
    }

    #[test]
    fn plain_output_is_the_answer() {
        assert_eq!(
            headless_answer("plain", "  fix: y\n"),
            Ok("fix: y".to_string())
        );
    }

    #[test]
    fn a_tool_that_is_not_installed_cannot_be_asked() {
        let profile = ProviderProfile {
            label: "Nobody".into(),
            command: "vektora-no-such-tool".into(),
            headless_args: vec!["{prompt}".into()],
            ..ProviderProfile::default()
        };

        let answer = ask(
            &profile,
            "hello",
            std::path::Path::new("."),
            Duration::from_secs(1),
        );

        assert_eq!(
            answer.map_err(|error| (error.code, error.detail)),
            Err(("agents.not_installed", "Nobody is not installed".to_string()))
        );
    }
}
