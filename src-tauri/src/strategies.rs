//! Ways to create an agent. A strategy is settings, not code: which tool to start,
//! where, and what to tell it. The app ships two: describing the agent in a prompt,
//! from a small template, and handing the work to a scaffold of the person's own (a
//! harness factory). Others are added in the settings.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// The template the app ships: the least a harness needs.
pub const MINIMAL_TEMPLATE: &str = "builtin:minimal-harness";

/// The prompt the app ships: writes a harness from what the person describes.
pub const META_PROMPT: &str = "builtin:meta-prompt";

const META_PROMPT_TEXT: &str = "You are setting up a new agent harness in this folder. \
It is called \"{name}\" and this is what it is for:\n\n{description}\n\n\
A harness is a folder an AI coding agent works from. Write it now:\n\
1. Rewrite AGENTS.md: what the agent is for, the rules it follows, how it works step by \
step, and what it must never do. Keep it short and concrete.\n\
2. Add the slash commands it needs as Markdown files under .claude/commands/, each with \
a front matter `description` (and `argument-hint` when it takes arguments).\n\
3. Update vektora.json: a one-line `description` and, in `entry`, the commands a person \
starts from.\n\
Ask me only what you cannot reasonably decide. When you are done, list what you wrote.";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct CreationStrategy {
    pub id: String,
    pub label: String,
    pub description: String,
    /// The provider that does the work; the one in use when empty.
    pub provider: String,
    /// Where the session starts: `{newDir}` for the folder of the new harness, or a
    /// folder of its own (`{scaffoldPath}`).
    pub cwd: String,
    /// What the session starts from; `{name}`, `{description}` and `{newDir}` are
    /// replaced. `builtin:meta-prompt` for the one the app ships.
    pub prompt: String,
    /// What the new folder starts with: `builtin:minimal-harness`, a folder to copy,
    /// or empty to create nothing.
    pub template: String,
    pub disabled: bool,
}

/// What a person asks for when they create an agent.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CreationRequest {
    pub strategy_id: String,
    pub name: String,
    pub description: String,
    /// The folder of harnesses the new one goes in.
    pub root: String,
    /// The pattern of that folder (`AI.Harness.*`): the new folder follows it.
    pub pattern: String,
}

/// What creating an agent comes to: the files to write and the session to start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CreationPlan {
    /// The folder of the new harness, when the strategy makes one.
    pub new_dir: Option<PathBuf>,
    pub files: Vec<(PathBuf, String)>,
    pub cwd: PathBuf,
    pub prompt: String,
}

#[derive(Debug, thiserror::Error)]
pub enum CreationError {
    #[error("the agent needs a name")]
    NoName,
    #[error("choose the folder the new harness goes in")]
    NoRoot,
    #[error("{0} already exists and is not empty")]
    Exists(String),
    #[error("the scaffold folder is not set: see Settings, Harnesses")]
    NoScaffold,
    #[error("the folder does not exist: {0}")]
    NoFolder(String),
    #[error(transparent)]
    Io(#[from] io::Error),
}

/// The strategies the app ships.
pub fn builtin() -> Vec<CreationStrategy> {
    vec![
        CreationStrategy {
            id: "prompt".into(),
            label: "Describe it".into(),
            description: "Say what the agent is for; the AI tool writes its harness.".into(),
            cwd: "{newDir}".into(),
            prompt: META_PROMPT.into(),
            template: MINIMAL_TEMPLATE.into(),
            ..CreationStrategy::default()
        },
        CreationStrategy {
            id: "harness-factory".into(),
            label: "Harness factory".into(),
            description: "Run the /create-harness command of your scaffold repository.".into(),
            cwd: "{scaffoldPath}".into(),
            prompt: "/create-harness {description}".into(),
            ..CreationStrategy::default()
        },
    ]
}

/// The name of a folder for what a person called their agent: its words joined, each
/// with a capital (`pr reviewer` gives `PrReviewer`).
pub fn folder_name(name: &str, pattern: &str) -> String {
    let words: Vec<String> = name
        .split(|letter: char| !letter.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(|word| {
            let mut letters = word.chars();
            let first = letters
                .next()
                .map(|letter| letter.to_uppercase().to_string());

            format!("{}{}", first.unwrap_or_default(), letters.as_str())
        })
        .collect();
    let joined = words.concat();

    // the new folder follows the pattern of its root, so it is found there again
    if pattern.matches('*').count() == 1 {
        pattern.replace('*', &joined)
    } else {
        joined
    }
}

fn fill(text: &str, values: &BTreeMap<&str, String>) -> String {
    values.iter().fold(text.to_string(), |text, (key, value)| {
        text.replace(&format!("{{{key}}}"), value)
    })
}

/// The files of the template the app ships.
fn minimal_template(name: &str, description: &str) -> Vec<(PathBuf, String)> {
    let manifest = serde_json::json!({ "name": name, "description": description, "entry": [] });

    vec![
        (
            "AGENTS.md".into(),
            format!(
                "# {name}\n\n{description}\n\n## Rules\n\n- (to be written)\n\n## How it works\n\n\
                 1. (to be written)\n"
            ),
        ),
        // Claude reads its own file, which points at the one any tool reads
        ("CLAUDE.md".into(), "@AGENTS.md\n".into()),
        (
            crate::harness::MANIFEST_FILE.into(),
            format!(
                "{}\n",
                serde_json::to_string_pretty(&manifest).unwrap_or_default()
            ),
        ),
        (".claude/commands/.gitkeep".into(), String::new()),
    ]
}

/// The text files of a template folder, with its placeholders filled in.
fn copied_template(
    folder: &Path,
    values: &BTreeMap<&str, String>,
) -> Result<Vec<(PathBuf, String)>, CreationError> {
    fn walk(base: &Path, folder: &Path, found: &mut Vec<(PathBuf, String)>) -> io::Result<()> {
        for entry in fs::read_dir(folder)? {
            let path = entry?.path();
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default();

            if path.is_dir() {
                if name != ".git" && name != "node_modules" {
                    walk(base, &path, found)?;
                }
            } else if let (Ok(text), Ok(relative)) =
                (fs::read_to_string(&path), path.strip_prefix(base))
            {
                // what is not text is not part of a template
                found.push((relative.to_path_buf(), text));
            }
        }

        Ok(())
    }

    if !folder.is_dir() {
        return Err(CreationError::NoFolder(
            folder.to_string_lossy().into_owned(),
        ));
    }

    let mut files = Vec::new();

    walk(folder, folder, &mut files)?;
    files.sort();

    Ok(files
        .into_iter()
        .map(|(path, text)| (path, fill(&text, values)))
        .collect())
}

/// Works out what creating an agent comes to, without touching the disk.
pub fn plan(
    strategy: &CreationStrategy,
    request: &CreationRequest,
    scaffold_path: &str,
) -> Result<CreationPlan, CreationError> {
    let name = request.name.trim();
    let makes_folder = strategy.cwd.contains("{newDir}") || !strategy.template.is_empty();

    if name.is_empty() && makes_folder {
        return Err(CreationError::NoName);
    }

    let new_dir = if makes_folder {
        if request.root.trim().is_empty() {
            return Err(CreationError::NoRoot);
        }

        Some(crate::harness::expand(&request.root).join(folder_name(name, &request.pattern)))
    } else {
        None
    };

    if strategy.cwd.contains("{scaffoldPath}") && scaffold_path.trim().is_empty() {
        return Err(CreationError::NoScaffold);
    }
    if let Some(dir) = &new_dir {
        let is_taken = fs::read_dir(dir).is_ok_and(|mut entries| entries.next().is_some());

        if is_taken {
            return Err(CreationError::Exists(dir.to_string_lossy().into_owned()));
        }
    }

    let values = BTreeMap::from([
        ("name", name.to_string()),
        ("description", request.description.trim().to_string()),
        (
            "newDir",
            new_dir
                .as_ref()
                .map(|dir| dir.to_string_lossy().into_owned())
                .unwrap_or_default(),
        ),
        (
            "scaffoldPath",
            crate::harness::expand(scaffold_path)
                .to_string_lossy()
                .into_owned(),
        ),
    ]);
    let files = match (strategy.template.as_str(), &new_dir) {
        ("", _) | (_, None) => Vec::new(),
        (MINIMAL_TEMPLATE, Some(dir)) => minimal_template(name, request.description.trim())
            .into_iter()
            .map(|(path, text)| (dir.join(path), text))
            .collect(),
        (folder, Some(dir)) => copied_template(&crate::harness::expand(folder), &values)?
            .into_iter()
            .map(|(path, text)| (dir.join(path), text))
            .collect(),
    };
    let cwd = PathBuf::from(fill(&strategy.cwd, &values));
    let prompt = if strategy.prompt == META_PROMPT {
        META_PROMPT_TEXT
    } else {
        &strategy.prompt
    };

    Ok(CreationPlan {
        new_dir,
        files,
        cwd,
        prompt: fill(prompt, &values),
    })
}

/// Writes the files of a plan. The session is started by whoever asked for it.
pub fn apply(plan: &CreationPlan) -> Result<(), CreationError> {
    if let Some(dir) = &plan.new_dir {
        fs::create_dir_all(dir)?;
    }
    for (path, text) in &plan.files {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(path, text)?;
    }
    if !plan.cwd.is_dir() {
        return Err(CreationError::NoFolder(
            plan.cwd.to_string_lossy().into_owned(),
        ));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(root: &Path) -> CreationRequest {
        CreationRequest {
            strategy_id: "prompt".into(),
            name: "pr reviewer".into(),
            description: "Reviews pull requests.".into(),
            root: root.to_string_lossy().into_owned(),
            pattern: "AI.Harness.*".into(),
        }
    }

    #[test]
    fn a_folder_is_named_after_the_agent_and_its_root() {
        assert_eq!(
            folder_name("pr reviewer", "AI.Harness.*"),
            "AI.Harness.PrReviewer"
        );
        assert_eq!(folder_name("  IRIS-monitor v2 ", ""), "IRISMonitorV2");
        assert_eq!(folder_name("señales", "*"), "Señales");
    }

    #[test]
    fn describing_an_agent_makes_a_harness_the_app_finds_again() {
        let dir = tempfile::tempdir().unwrap();
        let prompt = &builtin()[0];
        let planned = plan(prompt, &request(dir.path()), "").unwrap();
        let folder = dir.path().join("AI.Harness.PrReviewer");

        assert_eq!(planned.new_dir.as_deref(), Some(folder.as_path()));
        assert_eq!(planned.cwd, folder);
        assert!(planned.prompt.contains("\"pr reviewer\""));
        assert!(planned.prompt.contains("Reviews pull requests."));
        assert!(!folder.exists(), "a plan writes nothing");

        apply(&planned).unwrap();

        assert_eq!(
            fs::read_to_string(folder.join("CLAUDE.md")).unwrap(),
            "@AGENTS.md\n"
        );
        assert!(folder.join(".claude/commands").is_dir());

        let found = crate::harness::discover(
            &[crate::config::HarnessRoot {
                path: dir.path().to_string_lossy().into_owned(),
                pattern: "AI.Harness.*".into(),
            }],
            &crate::config::Config::default().providers,
            &BTreeMap::new(),
        );

        assert_eq!(found[0].name, "pr reviewer");
        assert_eq!(found[0].description, "Reviews pull requests.");

        // a second one of the same name does not write over the first
        assert!(matches!(
            plan(prompt, &request(dir.path()), ""),
            Err(CreationError::Exists(_))
        ));
    }

    #[test]
    fn a_scaffold_runs_from_its_own_folder_and_makes_none() {
        let dir = tempfile::tempdir().unwrap();
        let factory = &builtin()[1];
        let scaffold = dir.path().to_string_lossy().into_owned();
        let planned = plan(factory, &request(dir.path()), &scaffold).unwrap();

        assert_eq!(planned.cwd, dir.path());
        assert_eq!(planned.prompt, "/create-harness Reviews pull requests.");
        assert!(planned.new_dir.is_none() && planned.files.is_empty());
        apply(&planned).unwrap();
        assert!(matches!(
            plan(factory, &request(dir.path()), " "),
            Err(CreationError::NoScaffold)
        ));
    }

    #[test]
    fn a_template_of_the_person_is_copied_with_its_blanks_filled() {
        let dir = tempfile::tempdir().unwrap();
        let template = dir.path().join("template");

        fs::create_dir_all(template.join("docs")).unwrap();
        fs::create_dir_all(template.join(".git")).unwrap();
        fs::write(template.join("AGENTS.md"), "# {name}\n\n{description}\n").unwrap();
        fs::write(template.join("docs/notes.md"), "For {name}.").unwrap();
        fs::write(template.join(".git/config"), "not copied").unwrap();

        let own = CreationStrategy {
            cwd: "{newDir}".into(),
            prompt: "Finish {name} in {newDir}".into(),
            template: template.to_string_lossy().into_owned(),
            ..CreationStrategy::default()
        };
        let planned = plan(&own, &request(&dir.path().join("out")), "").unwrap();

        apply(&planned).unwrap();

        let folder = dir.path().join("out/AI.Harness.PrReviewer");

        assert_eq!(
            fs::read_to_string(folder.join("AGENTS.md")).unwrap(),
            "# pr reviewer\n\nReviews pull requests.\n"
        );
        assert_eq!(
            fs::read_to_string(folder.join("docs/notes.md")).unwrap(),
            "For pr reviewer."
        );
        assert!(!folder.join(".git").exists());
        assert!(planned.prompt.starts_with("Finish pr reviewer in "));
    }

    #[test]
    fn what_is_missing_is_said_before_anything_is_written() {
        let dir = tempfile::tempdir().unwrap();
        let prompt = &builtin()[0];
        let unnamed = CreationRequest {
            name: " ".into(),
            ..request(dir.path())
        };
        let nowhere = CreationRequest {
            root: String::new(),
            ..request(dir.path())
        };

        assert!(matches!(
            plan(prompt, &unnamed, ""),
            Err(CreationError::NoName)
        ));
        assert!(matches!(
            plan(prompt, &nowhere, ""),
            Err(CreationError::NoRoot)
        ));
        assert!(fs::read_dir(dir.path()).unwrap().next().is_none());
    }
}
