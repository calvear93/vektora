//! Shell integration: what makes a shell tell the folder it is in.
//!
//! Most shells change the folder of their process when the person changes folder, and
//! the system tells it (`cwd.rs`). PowerShell does not: it keeps its location to itself.
//! So a PowerShell started by Vektora is asked to say its folder each time it draws its
//! prompt, with the same escape sequence Windows Terminal reads (`OSC 9;9`). The prompt
//! of the person is kept: it is run first, and what it draws is what is drawn.
//!
//! The same prompt says how the last command ended (`OSC 133;D`, the mark other
//! terminals read too), so that the app can tell of a long command that is done. Bash
//! leaves the same mark: it is given the command it runs before each prompt, as a
//! variable of its environment, so its own files are read as always and win over it.
//!
//! The end of the prompt is marked too (`OSC 133;B`): what is written after it is the line
//! of the person, which is how the app knows what to suggest for it.

use std::collections::HashMap;
use std::path::Path;

/// What PowerShell runs once it has started, after the profile of the person. No
/// double quote in it: it goes through a command line as it is.
const POWERSHELL: &str = "$global:__vektoraPrompt = $function:prompt; \
function global:prompt { \
$__vektoraOk = $?; $__vektoraCode = $global:LASTEXITCODE; \
$__vektoraEnd = if ($__vektoraOk) { 0 } elseif ($__vektoraCode) { $__vektoraCode } else { 1 }; \
[Console]::Write([char]27 + ']133;D;' + $__vektoraEnd + [char]7); \
$__vektoraDrawn = & $global:__vektoraPrompt; \
$__vektoraAt = $ExecutionContext.SessionState.Path.CurrentLocation; \
if ($__vektoraAt.Provider.Name -eq 'FileSystem') { \
[Console]::Write([char]27 + ']9;9;' + $__vektoraAt.ProviderPath + [char]7) }; \
$global:LASTEXITCODE = $__vektoraCode; \
$__vektoraText = [string]@($__vektoraDrawn)[0]; \
if ($__vektoraText) { $__vektoraText + [char]27 + ']133;B' + [char]7 } else { $__vektoraDrawn } }";

/// What Bash runs before each prompt. It keeps the code of the last command for the prompt.
/// Its prompt is given the mark of its end once it is known: its files set it after this.
/// The one of Windows keeps its folder to itself, and names it in its own way (`/tmp`): it is
/// told as Windows does, and only when it changes, as asking for it starts a process.
const BASH: &str = r#"printf '\033]133;D;%s\007' "$?"; case "$PS1" in *'133;B'*) ;; *) PS1="$PS1"'\[\e]133;B\a\]';; esac; [ "$PWD" = "$__vektora_at" ] || { __vektora_at=$PWD; __vektora_dir=$(pwd -W 2>/dev/null) && printf '\033]9;9;%s\007' "$__vektora_dir"; }"#;

/// The prompt of `cmd`, which it reads from its environment: the one it comes with, with
/// the folder it is in and the mark of its end.
const CMD: &str = r"$E]9;9;$P$E\$P$G$E]133;B$E\";

/// The variable it reads it from.
const CMD_PROMPT: &str = "PROMPT";

/// The variable Bash reads it from.
const BASH_PROMPT: &str = "PROMPT_COMMAND";

/// The arguments that already say what the shell runs: it is not ours to add to.
const RUNS_SOMETHING: [&str; 9] = [
    "-command",
    "-c",
    "-file",
    "-f",
    "-encodedcommand",
    "-e",
    "-ec",
    "-enc",
    "-commandwithargs",
];

fn is_one_of(command: &str, names: &[&str]) -> bool {
    Path::new(command)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .is_some_and(|stem| names.iter().any(|name| stem.eq_ignore_ascii_case(name)))
}

fn is_powershell(command: &str) -> bool {
    is_one_of(command, &["pwsh", "powershell"])
}

/// Gives Bash what it runs before each prompt, unless the person has theirs: in the
/// profile, or in the environment the app was started with.
pub fn set_env(command: &str, env: &mut HashMap<String, String>) {
    if is_one_of(command, &["bash"])
        && !env.contains_key(BASH_PROMPT)
        && std::env::var_os(BASH_PROMPT).is_none()
    {
        env.insert(BASH_PROMPT.into(), BASH.into());
    }
    if is_one_of(command, &["cmd"])
        && !env.keys().any(|name| name.eq_ignore_ascii_case(CMD_PROMPT))
        && std::env::var_os(CMD_PROMPT).is_none_or(|own| own == "$P$G")
    {
        env.insert(CMD_PROMPT.into(), CMD.into());
    }
}

/// The arguments a shell starts with so that it tells its folder; the ones given when
/// the shell needs nothing, or already runs something of its own.
pub fn args(command: &str, args: &[String]) -> Vec<String> {
    let runs_something = args.iter().any(|arg| {
        // PowerShell takes `/` for `-`
        let name = arg.replacen('/', "-", 1).to_ascii_lowercase();

        RUNS_SOMETHING.contains(&name.as_str())
    });

    if !is_powershell(command) || runs_something {
        return args.to_vec();
    }

    let mut with = args.to_vec();

    with.extend(["-NoExit".into(), "-Command".into(), POWERSHELL.into()]);

    with
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(args: &[&str]) -> Vec<String> {
        args.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn powershell_is_asked_to_tell_its_folder() {
        // a path of Windows is one only there: elsewhere it is a name with `\` in it
        let full = if cfg!(windows) {
            "C:\\Windows\\System32\\PowerShell.exe"
        } else {
            "/usr/bin/pwsh"
        };

        for command in ["pwsh.exe", full, "pwsh"] {
            let with = args(command, &list(&["-NoLogo"]));

            assert_eq!(&with[..3], ["-NoLogo", "-NoExit", "-Command"], "{command}");
            assert!(with[3].contains("]9;9;"), "{command}");
        }
    }

    #[test]
    fn the_script_goes_through_a_command_line_as_it_is() {
        assert!(!POWERSHELL.contains('"'));
        assert!(!POWERSHELL.contains('\n'));
    }

    #[test]
    fn a_shell_that_runs_something_of_its_own_is_left_alone() {
        for own in ["-Command", "-c", "-File", "/File", "-EncodedCommand"] {
            let given = list(&["-NoLogo", own, "x"]);

            assert_eq!(args("pwsh.exe", &given), given, "{own}");
        }
    }

    #[test]
    fn other_programs_are_left_alone() {
        for command in ["cmd.exe", "bash.exe", "claude", "wsl.exe"] {
            assert_eq!(args(command, &list(&["-l"])), list(&["-l"]), "{command}");
        }
    }

    #[test]
    fn bash_is_given_its_mark_unless_it_has_its_own() {
        let set = |command: &str, held: &[(&str, &str)]| {
            let mut env: HashMap<String, String> = held
                .iter()
                .map(|(name, value)| (name.to_string(), value.to_string()))
                .collect();

            set_env(command, &mut env);

            env.get(BASH_PROMPT).cloned()
        };

        assert_eq!(set("bash.exe", &[]).as_deref(), Some(BASH));
        assert_eq!(set("bash", &[(BASH_PROMPT, "mine")]).as_deref(), Some("mine"));
        for other in ["wsl.exe", "cmd.exe", "pwsh.exe", "claude"] {
            assert_eq!(set(other, &[]), None, "{other}");
        }
    }

    #[test]
    fn cmd_is_given_its_mark_unless_the_person_has_a_prompt() {
        // the one of who runs the tests would be respected too
        if std::env::var_os(CMD_PROMPT).is_some_and(|own| own != "$P$G") {
            return;
        }

        let mut env = HashMap::new();

        set_env("cmd.exe", &mut env);
        assert_eq!(env.get(CMD_PROMPT).map(String::as_str), Some(CMD));

        // Windows does not tell apart how the name is written
        let mut own = HashMap::from([("Prompt".to_string(), "$G".to_string())]);

        set_env("cmd.exe", &mut own);
        assert_eq!(own.len(), 1);

        for other in ["pwsh.exe", "bash.exe", "wsl.exe"] {
            let mut env = HashMap::new();

            set_env(other, &mut env);
            assert!(!env.contains_key(CMD_PROMPT), "{other}");
        }
    }

    /// The real Bash of Git, when the machine has one: how each command ended is told,
    /// and the code of the last one is still there for the prompt and what follows.
    #[cfg(windows)]
    #[test]
    fn a_real_bash_tells_how_a_command_ended_and_keeps_its_code() {
        use std::io::Write;

        let bash = r"C:\Program Files\Git\bin\bash.exe";
        let Ok(mut child) = std::process::Command::new(bash)
            .args(["--norc", "--noprofile", "-i"])
            .env(BASH_PROMPT, BASH)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
        else {
            return;
        };

        child
            .stdin
            .take()
            .unwrap()
            .write_all(b"(exit 3)\necho kept $?\ncd /tmp\n(exit 4)\nexit\n")
            .unwrap();

        let said = child.wait_with_output().unwrap();
        let said = String::from_utf8_lossy(&said.stdout);

        assert!(said.contains("\u{1b}]133;D;3\u{7}"), "{said:?}");
        assert!(said.contains("kept 3"), "{said:?}");
        // the folder is told as Windows names it, once for each one it goes to
        assert!(said.contains("\u{1b}]133;D;4\u{7}"), "{said:?}");
        assert_eq!(said.matches("\u{1b}]9;9;").count(), 2, "{said:?}");
        assert!(!said.contains("]9;9;/"), "{said:?}");
    }

    /// The real shell, when the machine has one: it says the folder it went to.
    #[cfg(windows)]
    #[test]
    fn a_real_powershell_tells_the_folder_it_went_to() {
        let dir = tempfile::TempDir::new().unwrap();
        let folder = dir.path().canonicalize().unwrap();
        let folder = folder
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_string();
        let go = format!("{POWERSHELL}; Set-Location -LiteralPath '{folder}'; prompt | Out-Null");
        let Ok(output) = std::process::Command::new("powershell.exe")
            .args(["-NoLogo", "-NoProfile", "-Command", &go])
            .output()
        else {
            return;
        };
        let said = String::from_utf8_lossy(&output.stdout);

        assert!(
            said.contains(&format!("\u{1b}]9;9;{folder}\u{7}")),
            "{said:?} {}",
            String::from_utf8_lossy(&output.stderr)
        );
        // and how the command before the prompt ended
        assert!(said.contains("\u{1b}]133;D;0\u{7}"), "{said:?}");
    }

    /// The real shell says the code a program ended with, and keeps it for the person.
    #[cfg(windows)]
    #[test]
    fn a_real_powershell_tells_how_a_command_ended() {
        let go = format!(
            "{POWERSHELL}; cmd /c exit 7; prompt | Out-Null; [Console]::Write('kept=' + $LASTEXITCODE)"
        );
        let Ok(output) = std::process::Command::new("powershell.exe")
            .args(["-NoLogo", "-NoProfile", "-Command", &go])
            .output()
        else {
            return;
        };
        let said = String::from_utf8_lossy(&output.stdout);

        assert!(said.contains("\u{1b}]133;D;7\u{7}"), "{said:?}");
        assert!(said.contains("kept=7"), "{said:?}");
    }
}
