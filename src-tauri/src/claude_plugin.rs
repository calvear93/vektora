//! The plugin of Claude Code that connects it to the app: its files, kept in the data
//! folder of the person, and whether Claude has it installed.
//!
//! There are two of the same name. The installed one also tells what Claude is at, for
//! the sessions the person opens by hand; the one an agent of the app is started with
//! (`--plugin-dir`) does not, since its own hooks do. Given by name, the second takes the
//! place of the first, so only one ever runs.
//!
//! Installing and taking away is always `claude plugin`, when the person asks for it.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};

use crate::config::ProviderProfile;

/// How the plugin and its marketplace are called.
const NAME: &str = "vektora";
/// How long Claude is given to install it.
const LIMIT: Duration = Duration::from_secs(60);
/// How long a hook that asks waits for the person, in seconds: a working day.
const ASK_LIMIT: u32 = 28_800;

const MANIFEST: &str = include_str!("../claude-plugin/plugin.json");
const MARKETPLACE: &str = include_str!("../claude-plugin/marketplace.json");
const SKILL: &str = include_str!("../claude-plugin/skills/vektora/SKILL.md");

/// What each hook of a session opened by hand tells, as the ones of the agents do.
const STATES: [(&str, &str); 10] = [
    ("SessionStart", "idle said"),
    ("UserPromptSubmit", "working said"),
    ("PreToolUse", "working tool"),
    ("PostToolUse", "working after"),
    ("SubagentStart", "working worker"),
    ("SubagentStop", "working worker"),
    ("Notification", "waiting message"),
    ("Stop", "idle said"),
    ("Interrupt", "idle said"),
    // another model, by itself or by what the person typed: it is at what it was at
    ("PostModelSwitch", "idle session"),
];

/// The folder the plugin is kept in: it does not change with the version of the app.
pub fn folder(data_dir: &Path) -> PathBuf {
    data_dir.join("claude-plugin")
}

/// The one the agents of the app are started with.
pub fn agent_folder(data_dir: &Path) -> PathBuf {
    folder(data_dir).join("agent")
}

/// The hooks of a plugin that runs this program.
fn hooks(program: &str, tells_state: bool) -> Value {
    let mut hooks = serde_json::Map::new();

    hooks.insert(
        "PermissionRequest".into(),
        json!([{ "hooks": [{
            "type": "command",
            "command": format!("\"{program}\" link permission"),
            "timeout": ASK_LIMIT,
        }] }]),
    );

    if tells_state {
        for (event, state) in STATES {
            let mut entry = json!({ "hooks": [{
                "type": "command",
                "command": format!("\"{program}\" link state {state}"),
                "timeout": 10,
            }] });

            if event == "SessionStart" {
                entry["matcher"] = json!("startup|resume|clear");
            }

            hooks.insert(event.into(), json!([entry]));
        }
    }

    json!({ "hooks": hooks })
}

/// Every file of the plugin, by its path in its folder. `drives` gives Claude the tools
/// of the app: they take from its context, so they are there only when asked for.
fn files(program: &Path, drives: bool) -> Vec<(String, String)> {
    let program = program.to_string_lossy().replace('\\', "/");
    let mut files = vec![(
        ".claude-plugin/marketplace.json".to_string(),
        MARKETPLACE.to_string(),
    )];

    for (root, tells_state) in [("plugin", true), ("agent", false)] {
        let mut add = |name: &str, text: String| files.push((format!("{root}/{name}"), text));

        add(".claude-plugin/plugin.json", MANIFEST.to_string());
        add(
            "hooks/hooks.json",
            format!("{:#}\n", hooks(&program, tells_state)),
        );

        if drives {
            add(
                ".mcp.json",
                format!(
                    "{:#}\n",
                    json!({ "mcpServers": { NAME: {
                        "command": program,
                        "args": [crate::cli::MCP_COMMAND, "--app"],
                    } } })
                ),
            );
            add("skills/vektora/SKILL.md", SKILL.to_string());
        }
    }

    files
}

/// Writes the files of the plugin that are not as they should be: after an update of
/// the app, or a change in what it does. What is not part of it any more is taken away.
pub fn write(data_dir: &Path, program: &Path, drives: bool) -> std::io::Result<()> {
    let root = folder(data_dir);

    for (name, text) in files(program, drives) {
        let file = root.join(&name);

        if std::fs::read_to_string(&file).is_ok_and(|now| now == text) {
            continue;
        }
        if let Some(parent) = file.parent() {
            std::fs::create_dir_all(parent)?;
        }

        std::fs::write(file, text)?;
    }

    if !drives {
        for part in ["plugin", "agent"] {
            let _ = std::fs::remove_file(root.join(part).join(".mcp.json"));
            let _ = std::fs::remove_file(root.join(part).join("skills/vektora/SKILL.md"));
        }
    }

    Ok(())
}

/// How the plugin is in Claude: each thing it needs to connect the sessions the person
/// opens by hand, so that what is missing can be told, and put right.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Health {
    /// Whether there is a Claude here to have it.
    pub is_found: bool,
    /// What Claude prints as its version; empty when it would not say.
    pub version: String,
    pub is_installed: bool,
    pub is_enabled: bool,
    /// Whether the one it has is the one of this Vektora, not of another folder.
    pub is_ours: bool,
    /// Whether its files are the ones this version writes, and their program is there.
    pub is_current: bool,
    /// Why Claude could not be asked, in its words; empty when it was.
    pub problem: String,
    /// The folder its files are in, for who wants to read them.
    pub folder: String,
}

/// A path as two of them are compared: Windows does not tell large letters apart.
fn same_path(path: &str) -> String {
    let path = path.replace('\\', "/");
    let path = path.trim_end_matches('/');

    if cfg!(windows) {
        path.to_lowercase()
    } else {
        path.to_string()
    }
}

/// What a list of plugins, as Claude gives it, says of this one; `None` when it is not a
/// list, as a version of Claude that tells it another way would give.
fn listed(list: &str, root: &Path) -> Option<Health> {
    let list: Value = serde_json::from_str(list).ok()?;
    let id = format!("{NAME}@{NAME}");
    let found = list
        .as_array()?
        .iter()
        .find(|plugin| plugin.get("id").and_then(Value::as_str) == Some(&id));
    let own = root.join("plugin");

    Some(Health {
        is_installed: found.is_some(),
        is_enabled: found.is_some_and(|plugin| {
            plugin
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true)
        }),
        // an older Claude does not tell the folder: nothing says that it is another
        is_ours: found.is_some_and(|plugin| {
            plugin
                .get("readFromFolder")
                .and_then(Value::as_str)
                .is_none_or(|folder| same_path(folder) == same_path(&own.to_string_lossy()))
        }),
        ..Health::default()
    })
}

/// Whether the files on disk are the ones this version writes, for a program that is there.
fn is_current(data_dir: &Path, program: &Path, drives: bool) -> bool {
    let root = folder(data_dir);

    program.is_file()
        && files(program, drives)
            .iter()
            .all(|(name, text)| std::fs::read_to_string(root.join(name)).is_ok_and(|now| now == *text))
}

/// Runs Claude with these words, and gives what it said.
type Run<'a> = &'a (dyn Fn(&[&str]) -> Result<String, String> + Sync);

fn asked(run: Run, root: &Path) -> Health {
    match run(&["plugin", "list", "--json"]) {
        Ok(list) => listed(&list, root).unwrap_or_else(|| Health {
            problem: list.chars().take(200).collect(),
            ..Health::default()
        }),
        Err(problem) => Health {
            problem,
            ..Health::default()
        },
    }
}

/// Does what is missing, and nothing else: what is as it should be is not touched.
fn mend(run: Run, root: &Path) -> Result<(), String> {
    let id = format!("{NAME}@{NAME}");
    let folder = root.to_string_lossy();
    let now = asked(run, root);

    if !now.problem.is_empty() {
        return Err(now.problem);
    }
    // one of the same name in another folder is taken to this one
    if !now.is_installed || !now.is_ours {
        run(&["plugin", "marketplace", "add", &folder])?;
    }
    if !now.is_installed {
        run(&["plugin", "install", &id, "--scope", "user"])?;
    }

    let now = asked(run, root);

    // it is an error to ask it of one that is on
    if now.is_installed && !now.is_enabled {
        run(&["plugin", "enable", &id])?;
    }

    Ok(())
}

fn claude(provider: &ProviderProfile, words: &[&str]) -> Result<String, String> {
    let words: Vec<String> = words.iter().map(ToString::to_string).collect();

    crate::claude_config::said(provider, &words, LIMIT)
}

/// Asks Claude how the plugin is in it.
pub fn health(provider: &ProviderProfile, data_dir: &Path, program: &Path, drives: bool) -> Health {
    let root = folder(data_dir);
    let run = |words: &[&str]| claude(provider, words);
    let (told, health) = std::thread::scope(|scope| {
        let told = scope.spawn(|| crate::providers::detect(provider));
        let health = asked(&run, &root);

        (told.join().ok(), health)
    });

    Health {
        is_found: told.as_ref().is_some_and(|told| told.installed),
        version: told.map(|told| told.version).unwrap_or_default(),
        is_current: is_current(data_dir, program, drives),
        folder: root.to_string_lossy().into_owned(),
        ..health
    }
}

/// Installs the plugin in Claude, or puts right the one it has: the person asked for it.
pub fn repair(provider: &ProviderProfile, data_dir: &Path) -> Result<(), String> {
    mend(&|words| claude(provider, words), &folder(data_dir))
}

/// Takes the plugin and its marketplace away from Claude.
pub fn uninstall(provider: &ProviderProfile) -> Result<(), String> {
    let id = format!("{NAME}@{NAME}");

    claude(provider, &["plugin", "uninstall", &id])?;
    claude(provider, &["plugin", "marketplace", "remove", NAME])?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_plugin_is_written_once_and_loses_what_is_turned_off() {
        let dir = tempfile::tempdir().unwrap();
        let program = Path::new(r"C:\Apps\Down beat\vektora-cli.exe");
        let read = |name: &str| std::fs::read_to_string(folder(dir.path()).join(name));

        write(dir.path(), program, true).unwrap();

        let hooks: Value = serde_json::from_str(&read("plugin/hooks/hooks.json").unwrap()).unwrap();
        let ask = &hooks["hooks"]["PermissionRequest"][0]["hooks"][0];

        assert_eq!(
            ask["command"],
            "\"C:/Apps/Down beat/vektora-cli.exe\" link permission"
        );
        assert!(hooks["hooks"]["Stop"].is_array());
        assert!(hooks["hooks"]["PostModelSwitch"].is_array());

        // the one of the agents only asks: what they are at is told already
        let own: Value = serde_json::from_str(&read("agent/hooks/hooks.json").unwrap()).unwrap();

        assert_eq!(own["hooks"].as_object().unwrap().len(), 1);
        assert!(read("agent/.mcp.json").unwrap().contains("--app"));
        assert!(read("agent/skills/vektora/SKILL.md").is_ok());

        write(dir.path(), program, false).unwrap();

        assert!(read("agent/.mcp.json").is_err() && read("plugin/.mcp.json").is_err());
        assert!(read("agent/skills/vektora/SKILL.md").is_err());
        assert!(read("agent/hooks/hooks.json").is_ok());
    }

    #[test]
    fn the_files_that_ship_are_json_and_name_each_other() {
        let manifest: Value = serde_json::from_str(MANIFEST).unwrap();
        let marketplace: Value = serde_json::from_str(MARKETPLACE).unwrap();

        assert_eq!(manifest["name"], NAME);
        assert_eq!(marketplace["name"], NAME);
        assert_eq!(marketplace["plugins"][0]["name"], NAME);
        assert_eq!(marketplace["plugins"][0]["source"], "./plugin");
    }

    /// A plugin of a list, as Claude 2.1 writes it.
    fn one(folder: &str, enabled: bool) -> String {
        json!([
            { "id": "other@x", "enabled": true },
            { "id": "vektora@vektora", "enabled": enabled, "readFromFolder": folder },
        ])
        .to_string()
    }

    #[test]
    fn a_list_of_claude_tells_how_the_plugin_is() {
        let root = Path::new("C:/Data/claude-plugin");
        let read = |list: &str| listed(list, root).unwrap();
        let ours = read(&one(r"C:\Data\claude-plugin\plugin", false));

        assert!(ours.is_installed && !ours.is_enabled && ours.is_ours);

        let other = read(&one("D:/Old/claude-plugin/plugin", true));

        assert!(other.is_installed && other.is_enabled && !other.is_ours);

        // an older one tells neither its folder nor whether it is on
        let plain = read(r#"[{ "id": "vektora@vektora" }]"#);

        assert!(plain.is_installed && plain.is_enabled && plain.is_ours);
        assert_eq!(read("[]"), Health::default());
        assert_eq!(listed("not json", root), None);
        assert_eq!(listed("{}", root), None);
    }

    /// What is asked of a Claude that starts with this list, and does what it is told.
    fn mended(start: &str) -> (Result<(), String>, Vec<String>) {
        let root = Path::new("C:/Data/claude-plugin");
        let own = "C:/Data/claude-plugin/plugin";
        let list = parking_lot::Mutex::new(start.to_string());
        let asked = parking_lot::Mutex::new(Vec::new());
        let run = |words: &[&str]| {
            match words[1] {
                "list" => return Ok(list.lock().clone()),
                // it keeps being off: only turning it on does
                "marketplace" if start != "[]" => *list.lock() = one(own, start.contains(r#""enabled":true,"id":"vektora"#)),
                "install" => *list.lock() = one(own, false),
                "enable" => *list.lock() = one(own, true),
                _ => {}
            }
            asked.lock().push(words[1..].join(" "));

            Ok(String::new())
        };
        let ended = mend(&run, root);

        (ended, asked.into_inner())
    }

    #[test]
    fn only_what_is_missing_is_put_right() {
        let own = "C:/Data/claude-plugin/plugin";
        let add = "marketplace add C:/Data/claude-plugin";
        let enable = "enable vektora@vektora";

        assert_eq!(
            mended("[]").1,
            [add, "install vektora@vektora --scope user", enable]
        );
        assert_eq!(mended(&one(own, false)).1, [enable]);
        assert_eq!(mended(&one("D:/Old/plugin", true)).1, [add]);
        assert_eq!(mended(&one("D:/Old/plugin", false)).1, [add, enable]);
        assert!(mended(&one(own, true)).1.is_empty());

        // nothing is done to a Claude that is not understood
        assert_eq!(mended("what?"), (Err("what?".into()), Vec::new()));
    }

    #[test]
    fn the_files_are_current_until_the_app_or_its_program_change() {
        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("vektora-cli.exe");

        write(dir.path(), &program, false).unwrap();
        assert!(!is_current(dir.path(), &program, false), "no such program");

        std::fs::write(&program, "").unwrap();
        assert!(is_current(dir.path(), &program, false));
        assert!(!is_current(dir.path(), &program, true), "it does more now");
        assert!(!is_current(dir.path(), &dir.path().join("other.exe"), false));
    }
}
