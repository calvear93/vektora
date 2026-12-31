//! Harnesses: folders an agent works from. A harness has no manifest of its own, so
//! what it is called, what it does and which commands it offers are read from what is
//! in it (`AGENTS.md`, `README.md`, the command files of each provider). A `vektora.json`
//! at its root, and then the settings of the person, say otherwise where they want.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::{HarnessRoot, ProviderProfile};
use crate::panel::PanelSpec;

/// The manifest a harness may have at its root.
pub const MANIFEST_FILE: &str = "vektora.json";

/// The files that describe a harness, the first one found is read.
const DESCRIPTION_FILES: [&str; 3] = ["AGENTS.md", "README.md", "CLAUDE.md"];

/// What tells a folder is a harness, when its root has no pattern to go by.
const MARKERS: [&str; 4] = ["AGENTS.md", "CLAUDE.md", ".claude", MANIFEST_FILE];

const DESCRIPTION_LENGTH: usize = 240;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Harness {
    /// Its folder, whole: what tells it apart from any other.
    pub id: String,
    pub name: String,
    pub path: String,
    pub description: String,
    /// An icon of the app, when its manifest names one.
    pub icon: String,
    /// The avatar of its agents, by name, when its manifest names one.
    pub avatar: String,
    /// Which of the two tells it: `icon` or `avatar`; the icon it has, when empty.
    pub mark: String,
    /// The colour of its card and of the tabs of its agents: the name of an accent,
    /// or `#rrggbb`; none when empty.
    pub color: String,
    /// The folder of the settings it was found from, as it is written there.
    pub root: String,
    /// Whether it is that folder itself, and not one in it.
    pub is_root: bool,
    pub commands: Vec<HarnessCommand>,
    /// The interface it shows beside its agents, when it names one.
    pub panel: Option<PanelSpec>,
    /// The buttons in the bar of its agents.
    pub shortcuts: Vec<Shortcut>,
}

/// A button in the bar of the agents of a harness: it writes a command or a text.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Shortcut {
    /// Whether the person is asked before it is sent.
    pub asks_first: bool,
    /// An icon of the app; the usual one when empty.
    pub icon: String,
    /// Left written for the person to complete, and not sent.
    pub is_draft: bool,
    pub label: String,
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessCommand {
    /// What is typed after the slash (`harness-start`, `git:sync`).
    pub name: String,
    pub description: String,
    /// What it expects after its name, as its author wrote it.
    pub argument_hint: String,
    /// The provider it belongs to.
    pub provider: String,
    /// Named by the manifest as a way into the harness: shown first.
    pub featured: bool,
}

/// What a `vektora.json`, or the settings of the person, change of a harness.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Manifest {
    name: Option<String>,
    description: Option<String>,
    icon: Option<String>,
    avatar: Option<String>,
    mark: Option<String>,
    color: Option<String>,
    /// The commands that are a way into the harness, by name.
    entry: Vec<String>,
    panel: Option<PanelSpec>,
    /// None at all, when the person took them all away, is not the same as not said.
    shortcuts: Option<Vec<Shortcut>>,
    hidden: bool,
}

/// Whether a name matches a pattern where `*` stands for anything, whatever the case.
fn matches(pattern: &str, name: &str) -> bool {
    fn step(pattern: &[char], name: &[char]) -> bool {
        match pattern.split_first() {
            None => name.is_empty(),
            Some(('*', rest)) => (0..=name.len()).any(|skip| step(rest, &name[skip..])),
            Some((first, rest)) => name
                .split_first()
                .is_some_and(|(other, left)| first == other && step(rest, left)),
        }
    }

    let chars = |text: &str| text.to_lowercase().chars().collect::<Vec<_>>();

    step(&chars(pattern), &chars(name))
}

/// The name of a harness from its folder: what the pattern leaves of it
/// (`AI.Harness.*` and `AI.Harness.Meetings` give `Meetings`).
fn display_name(folder: &str, pattern: &str) -> String {
    let prefix = pattern.split('*').next().unwrap_or_default();
    let cut = folder
        .get(..prefix.len())
        .filter(|start| start.eq_ignore_ascii_case(prefix))
        .map_or(folder, |_| &folder[prefix.len()..]);

    if cut.is_empty() { folder } else { cut }.to_string()
}

/// The front matter of a Markdown file (the `key: value` lines between two `---`) and
/// what follows it.
fn front_matter(text: &str) -> (BTreeMap<String, String>, &str) {
    let mut fields = BTreeMap::new();
    let text = text.trim_start_matches('\u{feff}');
    let Some(rest) = text.strip_prefix("---").and_then(|rest| {
        rest.strip_prefix("\r\n")
            .or_else(|| rest.strip_prefix('\n'))
    }) else {
        return (fields, text);
    };
    let Some(end) = rest.find("\n---") else {
        return (fields, text);
    };

    for line in rest[..end].lines() {
        if let Some((key, value)) = line.split_once(':') {
            let value = value.trim().trim_matches(['"', '\'']);

            if !key.starts_with([' ', '\t', '#']) && !value.is_empty() {
                fields.insert(key.trim().to_string(), value.to_string());
            }
        }
    }

    let body = &rest[end + 4..];

    (fields, body.split_once('\n').map_or("", |(_, body)| body))
}

/// The first paragraph of a Markdown text: what a harness says it is. Titles, quotes,
/// tables, images and comments are passed over.
fn first_paragraph(text: &str) -> String {
    let (_, body) = front_matter(text);
    let mut paragraph: Vec<&str> = Vec::new();
    let mut in_comment = false;
    let mut in_code = false;

    for line in body.lines().map(str::trim) {
        if line.starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_comment || line.starts_with("<!--") {
            in_comment = !line.contains("-->");
            continue;
        }

        let is_text = !in_code
            && !line.is_empty()
            && !line.starts_with(['#', '>', '|', '!', '<', '-', '*', '='])
            && !line.starts_with("[!");

        if is_text {
            paragraph.push(line);
        } else if !paragraph.is_empty() {
            break;
        }
    }

    let joined = paragraph.join(" ").replace(['`', '*'], "");

    if joined.chars().count() <= DESCRIPTION_LENGTH {
        return joined;
    }

    let cut: String = joined.chars().take(DESCRIPTION_LENGTH).collect();

    format!("{}…", cut.trim_end())
}

/// The commands under a folder; one in a sub-folder is named `folder:command`.
fn commands_in(dir: &Path, prefix: &str, provider: &str, found: &mut Vec<HarnessCommand>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).collect();

    entries.sort();

    for path in entries {
        let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        let name = format!("{prefix}{stem}");

        if path.is_dir() {
            commands_in(&path, &format!("{name}:"), provider, found);
            continue;
        }

        let extension = path.extension().and_then(|extension| extension.to_str());
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        let (description, argument_hint) = match extension {
            Some("md") => {
                let (fields, body) = front_matter(&text);
                let field = |key: &str| fields.get(key).cloned();

                (
                    field("description").unwrap_or_else(|| first_paragraph(body)),
                    field("argument-hint").unwrap_or_default(),
                )
            }
            _ => continue,
        };

        found.push(HarnessCommand {
            name,
            description,
            argument_hint,
            provider: provider.to_string(),
            featured: false,
        });
    }
}

/// The skills under a folder: each is a folder with a `SKILL.md`, and is typed as a
/// command is. One the person cannot call is left out.
fn skills_in(dir: &Path, provider: &str, found: &mut Vec<HarnessCommand>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut folders: Vec<PathBuf> = entries.flatten().map(|entry| entry.path()).collect();

    folders.sort();

    for folder in folders {
        let Some(name) = folder.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        let Ok(text) = fs::read_to_string(folder.join("SKILL.md")) else {
            continue;
        };
        let (fields, body) = front_matter(&text);

        if fields
            .get("user-invocable")
            .is_some_and(|value| value == "false")
        {
            continue;
        }

        found.push(HarnessCommand {
            name: name.to_string(),
            description: fields
                .get("description")
                .filter(|text| !matches!(text.as_str(), ">" | "|" | ">-" | "|-"))
                .cloned()
                .unwrap_or_else(|| first_paragraph(body)),
            argument_hint: fields.get("argument-hint").cloned().unwrap_or_default(),
            provider: provider.to_string(),
            featured: false,
        });
    }
}

/// How many folders up from the one of an agent are looked at.
const PARENTS: usize = 12;

/// The commands and skills Claude takes after a slash in a folder: the ones of the folder
/// and of what holds it, up to its repository, and the ones of the person. The nearest one
/// of each name.
pub fn claude_commands(folder: &Path, personal: &Path) -> Vec<HarnessCommand> {
    let mut found = Vec::new();
    let mut read = |settings: &Path| {
        commands_in(&settings.join("commands"), "", "claude", &mut found);
        skills_in(&settings.join("skills"), "claude", &mut found);
    };

    for parent in folder.ancestors().take(PARENTS) {
        read(&parent.join(".claude"));
        if parent.join(".git").exists() {
            break;
        }
    }
    read(personal);

    let mut names = std::collections::BTreeSet::new();

    found.retain(|command| names.insert(command.name.clone()));
    found
}

fn manifest_from(value: Value) -> Manifest {
    serde_json::from_value(value).unwrap_or_default()
}

/// Reads one harness. `None` when its manifest or the person hides it.
pub fn read(
    path: &Path,
    pattern: &str,
    providers: &[ProviderProfile],
    overrides: &BTreeMap<String, Value>,
) -> Option<Harness> {
    let folder = path.file_name()?.to_str()?;
    let id = path.to_string_lossy().replace('\\', "/");
    let own = fs::read_to_string(path.join(MANIFEST_FILE))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .map(manifest_from)
        .unwrap_or_default();
    let theirs = overrides
        .get(&id)
        .or_else(|| overrides.get(folder))
        .cloned()
        .map(manifest_from)
        .unwrap_or_default();

    if own.hidden || theirs.hidden {
        return None;
    }

    let mut commands = Vec::new();

    for provider in providers.iter().filter(|provider| !provider.disabled) {
        if !provider.commands_dir.is_empty() {
            commands_in(
                &path.join(&provider.commands_dir),
                "",
                &provider.id,
                &mut commands,
            );
        }
    }

    let entry = if theirs.entry.is_empty() {
        own.entry
    } else {
        theirs.entry
    };

    for command in &mut commands {
        command.featured = entry.contains(&command.name);
    }
    // the ways in first, in the order they were named
    commands.sort_by_key(|command| {
        entry
            .iter()
            .position(|name| *name == command.name)
            .unwrap_or(usize::MAX)
    });

    let described = || {
        DESCRIPTION_FILES
            .iter()
            .filter_map(|file| fs::read_to_string(path.join(file)).ok())
            .map(|text| first_paragraph(&text))
            .find(|paragraph| !paragraph.is_empty())
            .unwrap_or_default()
    };

    Some(Harness {
        name: theirs
            .name
            .or(own.name)
            .unwrap_or_else(|| display_name(folder, pattern)),
        description: theirs
            .description
            .or(own.description)
            .unwrap_or_else(described),
        icon: theirs.icon.or(own.icon).unwrap_or_default(),
        avatar: theirs.avatar.or(own.avatar).unwrap_or_default(),
        mark: theirs.mark.or(own.mark).unwrap_or_default(),
        color: theirs.color.or(own.color).unwrap_or_default(),
        root: String::new(),
            is_root: false,
        path: id.clone(),
        id,
        commands,
        panel: theirs.panel.or(own.panel),
        shortcuts: theirs
            .shortcuts
            .or(own.shortcuts)
            .unwrap_or_default()
            .into_iter()
            .filter(|shortcut| !shortcut.text.trim().is_empty())
            .collect(),
    })
}

/// The home folder for a path that starts with `~`.
pub fn expand(path: &str) -> PathBuf {
    match path.trim().strip_prefix('~') {
        Some(rest) => dirs::home_dir()
            .unwrap_or_default()
            .join(rest.trim_start_matches(['/', '\\'])),
        None => PathBuf::from(path.trim()),
    }
}

/// The harnesses under the roots of the settings, by name. A root with none in it that
/// is a harness itself counts as one, whatever its pattern: a pattern chooses among
/// sub-folders, and says nothing of the folder itself.
pub fn discover(
    roots: &[HarnessRoot],
    providers: &[ProviderProfile],
    overrides: &BTreeMap<String, Value>,
) -> Vec<Harness> {
    let is_harness = |path: &Path| MARKERS.iter().any(|marker| path.join(marker).exists());
    let mut found: Vec<Harness> = Vec::new();

    for root in roots {
        let base = expand(&root.path);
        let mut folders: Vec<PathBuf> = fs::read_dir(&base)
            .map(|entries| entries.flatten().map(|entry| entry.path()).collect())
            .unwrap_or_default();

        folders.retain(|path| {
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default();

            path.is_dir()
                && !name.starts_with('.')
                && if root.pattern.is_empty() {
                    is_harness(path)
                } else {
                    matches(&root.pattern, name)
                }
        });

        if folders.is_empty() && is_harness(&base) {
            folders.push(base.clone());
        }

        for folder in folders {
            if let Some(mut harness) = read(&folder, &root.pattern, providers, overrides) {
                harness.root = root.path.clone();
                harness.is_root = folder == base;

                if !found.iter().any(|other| other.id == harness.id) {
                    found.push(harness);
                }
            }
        }
    }

    found.sort_by_key(|harness| harness.name.to_lowercase());
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, file: &str, text: &str) {
        let path = root.join(file);

        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn providers() -> Vec<ProviderProfile> {
        crate::config::Config::default().providers
    }

    fn roots(path: &Path, pattern: &str) -> Vec<HarnessRoot> {
        vec![HarnessRoot {
            path: path.to_string_lossy().into_owned(),
            pattern: pattern.into(),
        }]
    }

    #[test]
    fn a_pattern_matches_whatever_the_case() {
        assert!(matches("AI.Harness.*", "ai.harness.Meetings"));
        assert!(matches("*", "anything"));
        assert!(matches("a*c*", "abcd"));
        assert!(!matches("AI.Harness.*", "AI.Other.Meetings"));
        assert!(!matches("abc", "abcd"));
    }

    #[test]
    fn the_first_paragraph_passes_over_what_is_not_prose() {
        let text = "---\ntitle: x\n---\n# Title\n\n<!-- a note\nover two lines -->\n> quote\n\n\
                    The agent that reviews\n`pull requests`.\n\nMore.";

        assert_eq!(
            first_paragraph(text),
            "The agent that reviews pull requests."
        );
        assert_eq!(first_paragraph("# Only a title\n"), "");
        assert!(first_paragraph(&"word ".repeat(100)).ends_with('…'));
    }

    #[test]
    fn the_nearest_command_of_each_name_is_offered_and_skills_with_them() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("repo");
        let mine = dir.path().join("mine");

        write(&root, ".git/HEAD", "x");
        write(&root, ".claude/commands/deploy.md", "Of the repository.");
        write(&root, "app/.claude/commands/deploy.md", "Of the app.");
        write(
            &root,
            ".claude/skills/review/SKILL.md",
            "---\nname: review\ndescription: Reviews a change\n---\nBody",
        );
        write(
            &root,
            ".claude/skills/hidden/SKILL.md",
            "---\nuser-invocable: false\n---\nBody",
        );
        write(dir.path(), ".claude/commands/outside.md", "Out of the repository.");
        write(&mine, "commands/deploy.md", "Mine.");
        write(&mine, "commands/note.md", "A note.");

        let found: Vec<_> = claude_commands(&root.join("app"), &mine)
            .into_iter()
            .map(|command| (command.name, command.description))
            .collect();
        let expected = [
            ("deploy", "Of the app."),
            ("review", "Reviews a change"),
            ("note", "A note."),
        ];

        assert_eq!(
            found,
            expected.map(|(name, text)| (name.to_string(), text.to_string()))
        );
    }

    #[test]
    fn infers_a_harness_with_no_manifest() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("AI.Harness.Incidents");

        write(
            &root,
            "AGENTS.md",
            "# Incidents\n\nFollows incidents to their end.\n",
        );
        write(
            &root,
            ".claude/commands/harness-start.md",
            "---\ndescription: \"Start the harness\"\nargument-hint: <mode> [id]\n---\nBody\n",
        );
        write(
            &root,
            ".claude/commands/git/sync.md",
            "Syncs the repository.\n\nMore.",
        );
        write(
            &dir.path().join("Other"),
            "AGENTS.md",
            "Not a harness by the pattern.",
        );

        let found = discover(
            &roots(dir.path(), "AI.Harness.*"),
            &providers(),
            &BTreeMap::new(),
        );

        assert_eq!(found.len(), 1);

        let harness = &found[0];
        let names: Vec<_> = harness
            .commands
            .iter()
            .map(|command| (command.provider.as_str(), command.name.as_str()))
            .collect();

        assert_eq!(harness.name, "Incidents");
        assert_eq!(harness.description, "Follows incidents to their end.");
        assert_eq!(
            names,
            [
                ("claude", "git:sync"),
                ("claude", "harness-start")
            ]
        );
        assert_eq!(harness.commands[0].description, "Syncs the repository.");
        assert_eq!(harness.commands[1].description, "Start the harness");
        assert_eq!(harness.commands[1].argument_hint, "<mode> [id]");
    }

    #[test]
    fn a_harness_needs_nothing_but_its_folder() {
        let dir = tempfile::tempdir().unwrap();

        fs::create_dir_all(dir.path().join("AI.Harness.Bare")).unwrap();

        let found = discover(
            &roots(dir.path(), "AI.Harness.*"),
            &providers(),
            &BTreeMap::new(),
        );

        assert_eq!(found[0].name, "Bare");
        assert!(found[0].description.is_empty() && found[0].commands.is_empty());
    }

    #[test]
    fn with_no_pattern_a_folder_is_a_harness_by_what_it_holds() {
        let dir = tempfile::tempdir().unwrap();

        write(&dir.path().join("one"), "CLAUDE.md", "One.");
        write(&dir.path().join("notes"), "todo.txt", "nothing");
        write(&dir.path().join(".hidden"), "AGENTS.md", "Hidden.");

        let found = discover(&roots(dir.path(), ""), &providers(), &BTreeMap::new());

        assert_eq!(
            found
                .iter()
                .map(|harness| &harness.name)
                .collect::<Vec<_>>(),
            ["one"]
        );

        // a root that is a harness itself
        let single = discover(
            &roots(&dir.path().join("one"), ""),
            &providers(),
            &BTreeMap::new(),
        );

        assert_eq!(single.len(), 1);
        assert_eq!(single[0].description, "One.");
        assert!(single[0].is_root && !found[0].is_root);
        assert_eq!(single[0].root, dir.path().join("one").to_string_lossy());

        // what was written as its pattern does not hide it
        let named = discover(
            &roots(&dir.path().join("one"), "My harness"),
            &providers(),
            &BTreeMap::new(),
        );

        assert_eq!(named.len(), 1);
        assert_eq!(named[0].name, "one");

        // a folder with no harness in it, and that is none, gives nothing
        assert!(discover(
            &roots(&dir.path().join("notes"), "AI.*"),
            &providers(),
            &BTreeMap::new()
        )
        .is_empty());
    }

    #[test]
    fn the_manifest_and_then_the_person_have_the_last_word() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("AI.Harness.Reviews");

        write(&root, "AGENTS.md", "Inferred.");
        write(&root, ".claude/commands/a.md", "A.");
        write(&root, ".claude/commands/start.md", "Start.");
        write(
            &root,
            MANIFEST_FILE,
            r##"{ "name": "PR reviews", "color": "#ff8800", "icon": "git-branch", "entry": ["start"],
                 "panel": { "file": "report/index.html", "title": "Board" } }"##,
        );

        let roots = roots(dir.path(), "AI.Harness.*");
        let found = discover(&roots, &providers(), &BTreeMap::new());

        assert_eq!(found[0].name, "PR reviews");
        assert_eq!(found[0].icon, "git-branch");
        // a manifest from before it could be said says nothing of it
        assert_eq!(found[0].mark, "");
        assert_eq!(found[0].color, "#ff8800");
        assert_eq!(found[0].panel.as_ref().unwrap().file, "report/index.html");
        assert_eq!(found[0].description, "Inferred.");
        assert_eq!(found[0].commands[0].name, "start");
        assert!(found[0].commands[0].featured && !found[0].commands[1].featured);

        let overrides = |value: Value| BTreeMap::from([("AI.Harness.Reviews".to_string(), value)]);
        let renamed = discover(
            &roots,
            &providers(),
            &overrides(serde_json::json!({
                "name": "Mine", "description": "My words.", "color": "blue", "mark": "avatar"
            })),
        );

        assert_eq!(renamed[0].name, "Mine");
        assert_eq!(renamed[0].color, "blue");
        // told by its avatar, it keeps the icon its manifest names
        assert_eq!(renamed[0].mark, "avatar");
        assert_eq!(renamed[0].icon, "git-branch");
        assert_eq!(renamed[0].description, "My words.");

        let hidden = discover(
            &roots,
            &providers(),
            &overrides(serde_json::json!({ "hidden": true })),
        );

        assert!(hidden.is_empty());
    }

    #[test]
    fn its_shortcuts_are_the_ones_of_the_person_once_they_say() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("AI.Harness.Reviews");

        write(&root, "AGENTS.md", "Reviews.");
        write(
            &root,
            MANIFEST_FILE,
            r#"{ "shortcuts": [{ "text": "/review", "label": "Review", "isDraft": true }, { "text": "/ship", "asksFirst": true }, { "label": "Nothing" }] }"#,
        );

        let of = |value: Value| {
            discover(
                &roots(dir.path(), "AI.Harness.*"),
                &providers(),
                &BTreeMap::from([("AI.Harness.Reviews".to_string(), value)]),
            )[0]
            .shortcuts
            .clone()
        };
        let own = of(serde_json::json!({}));

        assert_eq!(own.len(), 2);
        assert_eq!(own[0].text, "/review");
        assert!(own[0].is_draft && !own[0].asks_first);
        assert!(own[1].asks_first && !own[1].is_draft);
        assert_eq!(
            of(serde_json::json!({ "shortcuts": [{ "text": "/mine" }] }))[0].text,
            "/mine"
        );
        assert!(of(serde_json::json!({ "shortcuts": [] })).is_empty());
    }

    #[test]
    fn a_root_that_is_not_there_gives_nothing() {
        let found = discover(
            &roots(Path::new("/vektora/no/such/root"), "*"),
            &providers(),
            &BTreeMap::new(),
        );

        assert!(found.is_empty());
    }
}
