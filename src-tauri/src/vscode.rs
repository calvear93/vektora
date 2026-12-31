//! What a project says in its `.vscode` folder about how its files are listed: the
//! files that are nested under another, and the ones that are left out; and the tasks it
//! has. It is only read: a task runs when the person asks for it, in a terminal they see.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

/// The most a file of settings may weigh: past it, it is not one a person wrote.
const MOST: u64 = 1024 * 1024;

/// How many folders up from the one that is listed the settings are looked for.
const FOLDERS_UP: usize = 12;

/// What `.vscode/settings.json` says of the list of files.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSettings {
    /// The folder the settings are of: the one that holds `.vscode`.
    pub folder: String,
    /// `explorer.fileNesting.enabled`; nothing when the file does not say.
    pub nesting: Option<bool>,
    /// `explorer.fileNesting.expand`: whether what is nested starts in sight.
    pub nesting_expand: Option<bool>,
    /// `explorer.fileNesting.patterns`: the files that go under each one.
    pub nesting_patterns: BTreeMap<String, String>,
    /// The patterns of `files.exclude` that are on.
    pub exclude: Vec<String>,
}

/// Reads the text of a file of settings. A text that is not one says nothing.
pub fn read(text: &str, folder: &str) -> ProjectSettings {
    let settings: serde_json::Value =
        serde_json::from_str(&crate::fonts::plain_json(text)).unwrap_or_default();
    let flag = |key: &str| settings.get(key).and_then(serde_json::Value::as_bool);
    let entries = |key: &str| {
        settings
            .get(key)
            .and_then(serde_json::Value::as_object)
            .cloned()
            .unwrap_or_default()
    };

    ProjectSettings {
        folder: folder.to_string(),
        nesting: flag("explorer.fileNesting.enabled"),
        nesting_expand: flag("explorer.fileNesting.expand"),
        nesting_patterns: entries("explorer.fileNesting.patterns")
            .into_iter()
            .filter_map(|(parent, children)| Some((parent, children.as_str()?.to_string())))
            .collect(),
        // `"**/*.js": { "when": "…" }` depends on other files: it is not taken
        exclude: entries("files.exclude")
            .into_iter()
            .filter(|(_, is_on)| is_on.as_bool() == Some(true))
            .map(|(pattern, _)| pattern)
            .collect(),
    }
}

/// The text of a file of the `.vscode` of a project, and the folder it is of: the
/// nearest one, from a folder up, that has it.
fn nearest(dir: &Path, name: &str) -> Option<(String, PathBuf)> {
    if crate::git::is_network(dir) {
        return None;
    }

    dir.ancestors().take(FOLDERS_UP).find_map(|folder| {
        let file = folder.join(".vscode").join(name);

        // a link to another machine is not followed: the person would be known there
        if crate::git::leads_to_network(&file) {
            return None;
        }

        let about = std::fs::metadata(&file).ok()?;

        if !about.is_file() || about.len() > MOST {
            return None;
        }

        Some((std::fs::read_to_string(&file).ok()?, folder.to_path_buf()))
    })
}

/// The settings of the project a folder is in: those of the nearest folder, from it
/// up, that has a `.vscode/settings.json`.
pub fn of_folder(dir: &Path) -> Option<ProjectSettings> {
    nearest(dir, "settings.json").map(|(text, folder)| read(&text, &folder.to_string_lossy()))
}

/// A task of `.vscode/tasks.json` that can be run as it is written.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTask {
    pub label: String,
    /// What it runs, as it is written: a line of the shell.
    pub command: String,
    /// What the command is given, each apart: the shell it is written in says how.
    pub args: Vec<String>,
    /// The folder it runs in.
    pub cwd: String,
    /// What it sets in the environment of its terminal.
    pub env: BTreeMap<String, String>,
}

/// The tasks of a project, and the folder they are of.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTasks {
    pub folder: String,
    pub tasks: Vec<ProjectTask>,
}

/// What Windows is given apart, where a task says so.
const SYSTEM: &str = if cfg!(windows) {
    "windows"
} else if cfg!(target_os = "macos") {
    "osx"
} else {
    "linux"
};

/// What runs the scripts of a `package.json`, by the file it leaves beside it.
fn runner_of(folder: &Path) -> &'static str {
    [
        ("bun.lock", "bun"),
        ("bun.lockb", "bun"),
        ("pnpm-lock.yaml", "pnpm"),
        ("yarn.lock", "yarn"),
    ]
    .into_iter()
    .find(|(lock, _)| folder.join(lock).is_file())
    .map_or("npm", |(_, runner)| runner)
}

/// A text of a task with the names VS Code gives to the project put in. Nothing when it
/// asks for something only its editor knows (`${file}`, `${input:…}`), or when it has a
/// letter that is not seen: what the person reads is what runs.
fn filled(text: &str, folder: &Path) -> Option<String> {
    let whole = folder.to_string_lossy();
    let name = folder
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let text = text
        .replace("${workspaceFolderBasename}", &name)
        .replace("${workspaceRootFolderName}", &name)
        .replace("${workspaceFolder}", &whole)
        .replace("${workspaceRoot}", &whole)
        .replace("${cwd}", &whole)
        .replace("${pathSeparator}", std::path::MAIN_SEPARATOR_STR)
        .replace("${/}", std::path::MAIN_SEPARATOR_STR);

    (!text.contains("${") && !text.chars().any(crate::drive::is_hidden)).then_some(text)
}

fn task_of(task: &Value, whole: &Value, folder: &Path) -> Option<ProjectTask> {
    // what this system is given apart counts over what is said for all
    let own = task.get(SYSTEM);
    let field = |name: &str| own.and_then(|own| own.get(name)).or_else(|| task.get(name));
    let text = |value: &Value| {
        value
            .as_str()
            .or_else(|| value.get("value")?.as_str())
            .map(str::to_string)
    };
    // from what counts the least to what counts the most: what is said for all the tasks,
    // what is said for them in this system, and the same of this one
    let options: Vec<&Value> = [Some(whole), whole.get(SYSTEM), Some(task), own]
        .into_iter()
        .filter_map(|said| said?.get("options"))
        .collect();

    // one written for another shell would not be what it says in the usual one
    if options.iter().any(|options| options.get("shell").is_some()) {
        return None;
    }

    // one that waits for others is more than its command; one that is hidden is a part
    // of another
    if task.get("dependsOn").is_some() || task.get("hide").and_then(Value::as_bool) == Some(true) {
        return None;
    }

    let mut cwd = folder.to_path_buf();
    let (command, args, name) = match task.get("type").and_then(Value::as_str)? {
        "npm" => {
            let script = filled(field("script")?.as_str()?, folder)?;

            if let Some(path) = field("path").and_then(Value::as_str) {
                cwd.push(filled(path, folder)?);
            }

            (
                runner_of(&cwd).to_string(),
                vec!["run".to_string(), script.clone()],
                format!("npm: {script}"),
            )
        }
        "shell" => {
            let command = filled(&text(field("command")?)?, folder)?;
            let args = match field("args") {
                Some(Value::Array(args)) => args
                    .iter()
                    .map(|arg| filled(&text(arg)?, folder))
                    .collect::<Option<Vec<_>>>()?,
                _ => Vec::new(),
            };

            (command.clone(), args, command)
        }
        // what an extension adds is run by the extension
        _ => return None,
    };

    if let Some(place) = options
        .iter()
        .rev()
        .find_map(|options| options.get("cwd")?.as_str())
    {
        cwd = cwd.join(filled(place, folder)?);
    }

    let mut env = BTreeMap::new();

    for (name, value) in options
        .iter()
        .filter_map(|options| options.get("env")?.as_object())
        .flatten()
    {
        env.insert(filled(name, folder)?, filled(value.as_str()?, folder)?);
    }

    let label = task
        .get("label")
        .or_else(|| task.get("taskName"))
        .and_then(Value::as_str)
        .unwrap_or(&name);

    if command.trim().is_empty() || crate::git::leads_to_network(&cwd) || !cwd.is_dir() {
        return None;
    }

    Some(ProjectTask {
        label: filled(label, folder)?,
        command,
        args,
        cwd: cwd.to_string_lossy().into_owned(),
        env,
    })
}

/// The tasks a text of `.vscode/tasks.json` has, of the ones that run a command as it is.
pub fn read_tasks(text: &str, folder: &Path) -> Vec<ProjectTask> {
    let written: Value = serde_json::from_str(&crate::fonts::plain_json(text)).unwrap_or_default();

    written
        .get("tasks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|task| task_of(task, &written, folder))
        .collect()
}

/// The tasks of the project a folder is in; nothing when it has none.
pub fn tasks_of(dir: &Path) -> Option<ProjectTasks> {
    let (text, folder) = nearest(dir, "tasks.json")?;

    Some(ProjectTasks {
        tasks: read_tasks(&text, &folder),
        folder: folder.to_string_lossy().into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_nesting_and_what_is_left_out_with_comments_in_the_file() {
        let settings = read(
            r#"{
                // how the files are listed
                "explorer.fileNesting.enabled": true,
                "explorer.fileNesting.expand": false,
                "explorer.fileNesting.patterns": {
                    "*.ts": "${capture}.spec.ts, ${capture}.module.css",
                    "package.json": "bun.lock, .npmrc",
                    "broken": 3,
                },
                "files.exclude": {
                    "**/.git": true,
                    "**/dist": false,
                    "**/*.js": { "when": "$(basename).ts" },
                },
            }"#,
            "C:/work/app",
        );

        assert_eq!(settings.folder, "C:/work/app");
        assert_eq!(settings.nesting, Some(true));
        assert_eq!(settings.nesting_expand, Some(false));
        assert_eq!(
            settings.nesting_patterns.get("*.ts").map(String::as_str),
            Some("${capture}.spec.ts, ${capture}.module.css")
        );
        assert_eq!(settings.nesting_patterns.len(), 2);
        assert_eq!(settings.exclude, vec!["**/.git".to_string()]);
    }

    #[test]
    fn gives_the_tasks_that_run_as_they_are_written() {
        let root = std::env::temp_dir().join(format!("vektora-tasks-{}", std::process::id()));

        std::fs::create_dir_all(root.join("web")).unwrap();
        std::fs::write(root.join("web").join("bun.lock"), "").unwrap();

        let tasks = read_tasks(
            r#"{
                "version": "2.0.0",
                "tasks": [
                    {
                        "label": "Build",
                        "type": "shell",
                        "command": "make",
                        "args": ["all", { "value": "a b", "quoting": "strong" }],
                        "options": { "cwd": "${workspaceFolder}/web", "env": { "MODE": "ci" } },
                    },
                    { "type": "npm", "script": "dev", "path": "web" },
                    // what only the editor knows, what is made of others, what is of an
                    // extension, what is hidden and what has a letter nobody sees
                    { "label": "One file", "type": "shell", "command": "lint ${file}" },
                    { "label": "All", "type": "shell", "command": "x", "dependsOn": ["Build"] },
                    { "label": "Gulp", "type": "gulp", "task": "x" },
                    { "label": "Part", "type": "shell", "command": "x", "hide": true },
                    { "label": "Turned", "type": "shell", "command": "ls \u202e x" },
                    { "label": "Two", "type": "shell", "command": "ls\nrm x" },
                    { "label": "Gone", "type": "shell", "command": "x", "options": { "cwd": "gone" } },
                ],
            }"#,
            &root,
        );

        std::fs::remove_dir_all(&root).unwrap();

        assert_eq!(tasks.len(), 2, "{tasks:?}");
        assert_eq!(tasks[0].label, "Build");
        assert_eq!(tasks[0].args, ["all", "a b"]);
        assert_eq!(tasks[0].env["MODE"], "ci");
        assert_eq!(Path::new(&tasks[0].cwd), root.join("web"));
        assert_eq!(tasks[1].label, "npm: dev");
        assert_eq!((tasks[1].command.as_str(), &tasks[1].args), ("bun", &vec!["run".into(), "dev".into()]));
        assert_eq!(read_tasks("nothing", &root), Vec::new());
    }

    #[test]
    fn a_task_takes_what_is_said_for_this_system() {
        let folder = std::env::temp_dir();
        let text = format!(
            r#"{{ "tasks": [{{ "label": "T", "type": "shell", "command": "all", "{SYSTEM}": {{ "command": "own" }} }}] }}"#
        );

        assert_eq!(read_tasks(&text, &folder)[0].command, "own");
    }

    #[test]
    fn a_task_takes_what_is_said_for_all_of_them() {
        let root = tempfile::tempdir().unwrap();

        std::fs::create_dir(root.path().join("web")).unwrap();

        let tasks = read_tasks(
            r#"{
                "options": { "cwd": "${workspaceFolder}/web", "env": { "A": "1", "B": "1" } },
                "tasks": [
                    { "label": "Clean", "type": "shell", "command": "rm -rf dist", "options": { "env": { "B": "2" } } },
                    { "label": "Bash", "type": "shell", "command": "x", "options": { "shell": { "executable": "bash" } } }
                ]
            }"#,
            root.path(),
        );

        assert_eq!(tasks.len(), 1);
        assert_eq!(Path::new(&tasks[0].cwd), root.path().join("web"));
        assert_eq!((tasks[0].env["A"].as_str(), tasks[0].env["B"].as_str()), ("1", "2"));
    }

    #[test]
    fn a_text_that_is_no_settings_says_nothing() {
        assert_eq!(read("not json", "x"), ProjectSettings { folder: "x".into(), ..Default::default() });
        assert_eq!(read("[1, 2]", "x").nesting, None);
    }

    #[test]
    fn the_settings_are_those_of_the_nearest_folder_up() {
        let root = std::env::temp_dir().join(format!("vektora-vscode-{}", std::process::id()));
        let inner = root.join("src").join("deep");

        std::fs::create_dir_all(&inner).unwrap();
        std::fs::create_dir_all(root.join(".vscode")).unwrap();
        std::fs::write(
            root.join(".vscode").join("settings.json"),
            r#"{ "explorer.fileNesting.enabled": true }"#,
        )
        .unwrap();

        let found = of_folder(&inner).unwrap();

        assert_eq!(found.nesting, Some(true));
        assert_eq!(Path::new(&found.folder), root.as_path());
        assert!(of_folder(&std::env::temp_dir().join("vektora-no-such-folder")).is_none()
            || std::env::temp_dir().ancestors().any(|up| up.join(".vscode").exists()));

        std::fs::remove_dir_all(&root).unwrap();
    }
}
