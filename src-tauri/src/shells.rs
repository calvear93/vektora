//! The shells found on this machine: the built-in list of a new terminal.

use std::path::Path;

use crate::config::ShellProfile;

fn profile(id: &str, label: &str, command: &str, args: &[&str]) -> ShellProfile {
    ShellProfile {
        id: id.into(),
        label: label.into(),
        command: command.into(),
        args: args.iter().map(|arg| arg.to_string()).collect(),
        ..ShellProfile::default()
    }
}

fn installed(program: &str) -> bool {
    which::which(program).is_ok()
}

/// The shells of this machine, the preferred one first.
#[cfg(windows)]
pub fn detect() -> Vec<ShellProfile> {
    let mut shells = Vec::new();

    if installed("pwsh.exe") {
        shells.push(profile("pwsh", "PowerShell", "pwsh.exe", &["-NoLogo"]));
    }
    if installed("powershell.exe") {
        shells.push(profile(
            "powershell",
            "Windows PowerShell",
            "powershell.exe",
            &["-NoLogo"],
        ));
    }
    shells.push(profile("cmd", "Command Prompt", "cmd.exe", &[]));

    // Git puts `git.exe` in PATH, not its bash: look where it installs it
    let git_bash = [
        std::env::var("ProgramFiles").ok(),
        std::env::var("ProgramFiles(x86)").ok(),
        std::env::var("LocalAppData")
            .ok()
            .map(|dir| format!("{dir}\\Programs")),
    ]
    .into_iter()
    .flatten()
    .map(|dir| format!("{dir}\\Git\\bin\\bash.exe"))
    .find(|path| Path::new(path).is_file());

    if let Some(path) = git_bash {
        shells.push(profile("git-bash", "Git Bash", &path, &["--login", "-i"]));
    }
    if installed("wsl.exe") {
        shells.push(profile("wsl", "WSL", "wsl.exe", &[]));
    }

    shells
}

/// The shells of this machine, the one of the person first.
#[cfg(not(windows))]
pub fn detect() -> Vec<ShellProfile> {
    let known = [
        ("zsh", "Zsh"),
        ("bash", "Bash"),
        ("fish", "Fish"),
        ("pwsh", "PowerShell"),
        ("sh", "sh"),
    ];
    let own = std::env::var("SHELL").unwrap_or_default();
    let own_name = Path::new(&own)
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();

    let mut shells: Vec<ShellProfile> = known
        .iter()
        .filter(|(program, _)| installed(program))
        .map(|(program, label)| profile(program, label, program, &["-l"]))
        .collect();

    // a login shell is what a terminal gives; `sh` and pwsh do not take `-l` the same way
    for shell in &mut shells {
        if shell.id == "sh" || shell.id == "pwsh" {
            shell.args.clear();
        }
    }
    shells.sort_by_key(|shell| shell.id != own_name);

    shells
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_shell_with_unique_ids() {
        let shells = detect();

        assert!(!shells.is_empty(), "every machine has a shell");

        let mut ids: Vec<_> = shells.iter().map(|shell| shell.id.clone()).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), shells.len());
    }
}
