//! What Claude Code is set to: its MCP servers, and what it may do, each with the file
//! it comes from. Its files are only read, and of its state only the servers and the
//! folders: never its credentials. The value of a variable or of a header is not given
//! to the interface, and what looks like one among the arguments is hidden.
//!
//! What changes its servers is always `claude mcp`, with the words as a list and the
//! server by its input: nothing of it is seen in the list of processes.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::config::{HarnessAccess, ProviderProfile};
use crate::providers::{self, Ended};

/// The largest file that is read: the state of Claude grows with its projects.
const FILE_MAX: u64 = 64 * 1024 * 1024;

/// How long a change waits for `claude mcp`.
const CHANGE_LIMIT: Duration = Duration::from_secs(30);

/// How long a server has to answer when it is tested.
const TEST_LIMIT: Duration = Duration::from_secs(60);

/// What is shown in place of a value that may be a secret.
const HIDDEN: &str = "••••";

/// Whose a setting is, from the one that wins to the one that yields.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    /// The organisation: no one else changes it.
    Managed,
    /// The person, in one project.
    Local,
    /// Everyone in a project.
    Project,
    /// The person, in every project.
    User,
}

impl Scope {
    /// How `claude mcp` names it; the servers of the organisation are not changed.
    fn word(self) -> Option<&'static str> {
        match self {
            Self::Managed => None,
            Self::Local => Some("local"),
            Self::Project => Some("project"),
            Self::User => Some("user"),
        }
    }
}

/// Whether a server is started with an agent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ServerState {
    On,
    /// It came with the project, and the person has not said yes to it.
    Pending,
    /// It came with the project, and the person said no to it.
    Rejected,
    /// Turned off in this project.
    Off,
    /// Another one of the same name is used, from a scope that wins.
    Hidden,
}

/// A server, with nothing in it that may be a secret.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub name: String,
    pub scope: Scope,
    /// `stdio`, `http`, `sse`, `ws`, or what it says it is.
    pub kind: String,
    /// The command it is started with, or its address.
    pub target: String,
    /// The names of the variables or headers it is given.
    pub given: Vec<String>,
    pub file: String,
    pub state: ServerState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RuleKind {
    Deny,
    Ask,
    Allow,
}

/// A rule on what may be done without asking, after asking, or not at all.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Rule {
    pub kind: RuleKind,
    pub rule: String,
    pub scope: Scope,
    pub file: String,
}

/// Something a file of settings says.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Said {
    pub value: String,
    pub scope: Scope,
    pub file: String,
}

/// A program that Claude runs by itself when something happens.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Hook {
    pub event: String,
    /// The tools it is for; empty for all.
    pub matcher: String,
    pub command: String,
    pub scope: Scope,
    pub file: String,
}

/// A file that was looked for.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Source {
    pub path: String,
    pub scope: Scope,
    /// Why it could not be read; empty when it was.
    pub problem: String,
}

/// All that rules in a folder, or everywhere when none is named.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeView {
    pub servers: Vec<Server>,
    pub rules: Vec<Rule>,
    /// The folders it may use besides its own.
    pub folders: Vec<Said>,
    /// The mode it starts in, the one that wins first.
    pub modes: Vec<Said>,
    pub hooks: Vec<Hook>,
    /// The files that are there.
    pub sources: Vec<Source>,
    /// Whether the person told Claude to trust the folder. What a project allows by
    /// itself is of no effect until then.
    pub is_trusted: bool,
    /// Whether only the rules of the organisation count.
    pub is_locked: bool,
    /// Whether only the servers of the organisation are used.
    pub has_managed_servers: bool,
    /// The program that gives a server its secrets, `vektora-cli`.
    pub runner: String,
}

/// Where Claude keeps what it is set to.
#[derive(Debug, Clone)]
pub struct Places {
    /// Its folder: `~/.claude`, or the one its variable names.
    home: PathBuf,
    /// Where it keeps its servers and the folders that are trusted.
    state: PathBuf,
    managed: PathBuf,
}

impl Places {
    /// The folder of the settings of the person.
    pub fn home(&self) -> &Path {
        &self.home
    }

    /// Where a provider keeps it: one of its own when its variables say so.
    pub fn of(provider: Option<&ProviderProfile>) -> Self {
        const VARIABLE: &str = "CLAUDE_CONFIG_DIR";

        let named = provider
            .and_then(|provider| provider.env.get(VARIABLE))
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from)
            .or_else(|| std::env::var_os(VARIABLE).map(PathBuf::from));
        let user = dirs::home_dir().unwrap_or_default();
        let managed = if cfg!(windows) {
            r"C:\Program Files\ClaudeCode"
        } else if cfg!(target_os = "macos") {
            "/Library/Application Support/ClaudeCode"
        } else {
            "/etc/claude-code"
        };

        Self {
            state: named.as_ref().unwrap_or(&user).join(".claude.json"),
            home: named.unwrap_or_else(|| user.join(".claude")),
            managed: managed.into(),
        }
    }
}

/// The part of the state of Claude that is read; the rest is passed over.
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct State {
    mcp_servers: Value,
    projects: BTreeMap<String, Value>,
}

/// Reads a file of JSON. Nothing when it is not there.
fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Option<Result<T, crate::error::AppError>> {
    let size = std::fs::metadata(path)
        .ok()
        .filter(|held| held.is_file())?
        .len();

    if size > FILE_MAX {
        return Some(Err(crate::error::AppError::new("claude.too_large", "the file is too large")));
    }

    Some(
        std::fs::read_to_string(path)
            .map_err(|error| crate::error::AppError::from(error.to_string()))
            .and_then(|text| {
                let text = text.trim_start_matches('\u{feff}');

                if text.trim().is_empty() {
                    serde_json::from_str("{}")
                } else {
                    serde_json::from_str(text)
                }
                .map_err(|error| error.to_string().into())
            }),
    )
}

/// How a folder is compared with another: Windows writes the same one in many ways.
fn folder_key(path: &str) -> String {
    let path = path.replace('\\', "/");
    let path = path.trim_start_matches("//?/").trim_end_matches('/');

    if cfg!(windows) {
        path.to_lowercase()
    } else {
        path.to_string()
    }
}

/// Whether two texts name one folder.
pub fn is_same_folder(one: &str, other: &str) -> bool {
    folder_key(one) == folder_key(other)
}

/// The folder Claude keeps what is of a project by: the one of its repository.
fn project_root(folder: &Path) -> &Path {
    folder
        .ancestors()
        .find(|dir| dir.join(".git").exists())
        .unwrap_or(folder)
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(ToString::to_string)
        .collect()
}

fn text(value: Option<&Value>) -> String {
    value
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn is_yes(value: Option<&Value>) -> bool {
    value.and_then(Value::as_bool).unwrap_or(false)
}

/// Whether a name is one of something that is not shown.
fn names_secret(name: &str) -> bool {
    let name = name.to_lowercase();

    [
        "key",
        "token",
        "secret",
        "passw",
        "pwd",
        "auth",
        "credential",
        "bearer",
        "cookie",
    ]
    .iter()
    .any(|word| name.contains(word))
}

/// Whether a text is written as the tokens of the services that are most used.
fn is_token(text: &str) -> bool {
    [
        "sk-",
        "pk-",
        "ghp_",
        "gho_",
        "ghs_",
        "github_pat_",
        "glpat-",
        "xox",
        "eyJ",
        "AKIA",
        "AIza",
    ]
    .iter()
    .any(|start| text.starts_with(start) && text.len() > 12)
}

/// Whether a value only names a variable, so there is nothing in it to hide.
fn is_reference(value: &str) -> bool {
    value.starts_with("${") && value.ends_with('}') && !value.contains(":-")
}

/// An address with neither who asks nor the values of its question.
fn shown_url(url: &str) -> String {
    let Some((scheme, rest)) = url.split_once("://") else {
        return url.to_string();
    };
    let (rest, fragment) = rest.split_once('#').unwrap_or((rest, ""));
    let (place, question) = rest.split_once('?').unwrap_or((rest, ""));
    let (host, path) = place
        .split_once('/')
        .map_or((place, None), |(host, path)| (host, Some(path)));
    let host = host
        .rsplit_once('@')
        .map_or_else(|| host.to_string(), |(_, host)| format!("{HIDDEN}@{host}"));
    let path = path.map_or(String::new(), |path| {
        let parts: Vec<&str> = path
            .split('/')
            .map(|part| if is_token(part) { HIDDEN } else { part })
            .collect();

        format!("/{}", parts.join("/"))
    });
    let question: Vec<String> = question
        .split('&')
        .filter(|pair| !pair.is_empty())
        .map(|pair| match pair.split_once('=') {
            Some((name, value)) if is_reference(value) => format!("{name}={value}"),
            Some((name, _)) => format!("{name}={HIDDEN}"),
            None => HIDDEN.to_string(),
        })
        .collect();
    let question = if question.is_empty() {
        String::new()
    } else {
        format!("?{}", question.join("&"))
    };
    let fragment = if fragment.is_empty() { "" } else { "#…" };

    format!("{scheme}://{host}{path}{question}{fragment}")
}

/// The arguments of a command with what may be a secret in them hidden.
fn shown_args(args: &[String]) -> Vec<String> {
    let mut follows = false;

    args.iter()
        .map(|arg| {
            let hides = std::mem::take(&mut follows);

            if is_reference(arg) {
                return arg.clone();
            }
            if hides && !arg.starts_with('-') || is_token(arg) {
                return HIDDEN.into();
            }
            if arg.contains("://") {
                return shown_url(arg);
            }
            // `--api-key=x`, `API_KEY=x` and `Authorization: x`
            if let Some(at) = arg.find(['=', ':']) {
                let (name, value) = (&arg[..at], &arg[at + 1..]);

                if is_token(value.trim()) || names_secret(name) && !name.contains(['/', '\\', ' '])
                {
                    return if is_reference(value.trim()) {
                        arg.clone()
                    } else {
                        format!("{}{HIDDEN}", &arg[..=at])
                    };
                }
            }

            follows = arg.starts_with('-') && names_secret(arg);

            arg.clone()
        })
        .collect()
}

/// A command as it would be typed, for a person to read; it is never run from here.
fn typed(words: &[String]) -> String {
    words
        .iter()
        .map(|word| {
            if word.is_empty() || word.contains([' ', '"', '\t']) {
                format!("\"{}\"", word.replace('"', "\\\""))
            } else {
                word.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn names(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_object)
        .map(|held| held.keys().cloned().collect())
        .unwrap_or_default()
}

fn server(name: &str, held: &Value, scope: Scope, file: &Path) -> Server {
    let url = text(held.get("url"));
    let kind = match held.get("type").and_then(Value::as_str) {
        Some("streamable-http") => "http".to_string(),
        Some(kind) => kind.to_string(),
        None => "stdio".to_string(),
    };
    let target = if url.is_empty() {
        let mut words = vec![text(held.get("command"))];

        words.extend(shown_args(&strings(held.get("args"))));
        typed(&words)
    } else {
        shown_url(&url)
    };
    let mut given = names(held.get("env"));

    given.extend(names(held.get("headers")));

    Server {
        name: name.to_string(),
        scope,
        kind,
        target,
        given,
        file: file.to_string_lossy().into_owned(),
        state: ServerState::On,
    }
}

/// Reads all that rules in a folder. Nothing is run, and nothing is written.
pub fn view(places: &Places, folder: Option<&Path>) -> ClaudeView {
    let mut view = ClaudeView::default();
    let mut settings: Vec<(Scope, PathBuf, Value)> = Vec::new();
    let mut take = |scope: Scope, path: PathBuf, view: &mut ClaudeView| {
        let Some(held) = read::<Value>(&path) else {
            return;
        };

        view.sources.push(Source {
            path: path.to_string_lossy().into_owned(),
            scope,
            problem: held
                .as_ref()
                .err()
                .map(|error| error.detail.clone())
                .unwrap_or_default(),
        });

        if let Ok(held) = held {
            settings.push((scope, path, held));
        }
    };

    for (scope, path) in settings_files(places, folder) {
        take(scope, path, &mut view);
    }

    let state = match read::<State>(&places.state) {
        Some(Ok(state)) => state,
        Some(Err(problem)) => {
            view.sources.push(Source {
                path: places.state.to_string_lossy().into_owned(),
                scope: Scope::User,
                problem: problem.detail,
            });

            State::default()
        }
        None => State::default(),
    };
    let project_of = |dir: &Path| {
        let dir = dir.to_string_lossy();

        state
            .projects
            .iter()
            .find(|(path, _)| is_same_folder(path, &dir))
            .map(|(_, held)| held)
    };
    let project = folder.and_then(|folder| project_of(project_root(folder)));

    // a folder is trusted with the one it is in
    view.is_trusted = folder.is_some_and(|folder| {
        folder.ancestors().any(|dir| {
            project_of(dir).is_some_and(|held| is_yes(held.get("hasTrustDialogAccepted")))
        })
    });
    view.is_locked = settings.iter().any(|(scope, _, held)| {
        *scope == Scope::Managed && is_yes(held.get("allowManagedPermissionRulesOnly"))
    });

    for (scope, path, held) in &settings {
        read_access(&mut view, *scope, path, held);
    }

    read_servers(&mut view, places, folder, &state, project, &settings);

    view
}

/// The files of settings that count in a folder, the one that wins first.
fn settings_files(places: &Places, folder: Option<&Path>) -> Vec<(Scope, PathBuf)> {
    // the ones of the organisation: a file, and the ones of a folder by their names
    let mut parts: Vec<PathBuf> = std::fs::read_dir(places.managed.join("managed-settings.d"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|kind| kind == "json"))
        .collect();

    // the last one wins: it is read first
    parts.sort();
    parts.reverse();
    parts.push(places.managed.join("managed-settings.json"));

    let mut files: Vec<_> = parts.into_iter().map(|path| (Scope::Managed, path)).collect();

    if let Some(folder) = folder {
        files.push((Scope::Local, folder.join(".claude/settings.local.json")));
        files.push((Scope::Project, folder.join(".claude/settings.json")));
    }
    files.push((Scope::User, places.home.join("settings.json")));

    files
}

/// Whether the rules of Claude keep it from reading a file, told from the folder it works
/// in. Settings that cannot be read may say so: they keep it too.
pub fn is_read_denied(places: &Places, folder: &Path, file: &Path) -> bool {
    settings_files(places, Some(folder))
        .into_iter()
        .any(|(scope, path)| match read::<Value>(&path) {
            None => false,
            Some(Err(_)) => true,
            Some(Ok(held)) => {
                // `/x` is from where the settings are of
                let base = match scope {
                    Scope::Local | Scope::Project => folder,
                    _ => path.parent().unwrap_or(folder),
                };

                strings(held.get("permissions").and_then(|said| said.get("deny")))
                    .iter()
                    .any(|rule| denies_read(rule, base, folder, file))
            }
        })
}

/// Whether a rule is of reading a file. Its paths are written as in a `.gitignore`.
fn denies_read(rule: &str, base: &Path, folder: &Path, file: &Path) -> bool {
    let Some(rest) = rule.trim().strip_prefix("Read") else {
        return false;
    };

    if rest.is_empty() {
        return true;
    }

    let Some(said) = rest.strip_prefix('(').and_then(|rest| rest.strip_suffix(')')) else {
        return false;
    };
    let said = said.trim().replace('\\', "/");
    let home = dirs::home_dir().unwrap_or_default();
    let (from, pattern) = if let Some(whole) = said.strip_prefix("//") {
        (None, whole.to_string())
    } else if let Some(inner) = said.strip_prefix("~/") {
        (Some(home.as_path()), format!("/{inner}"))
    } else if said.starts_with('/') {
        (Some(base), said)
    } else if let Some(inner) = said.strip_prefix("./") {
        (Some(folder), format!("/{inner}"))
    } else {
        (Some(folder), said)
    };
    let parts = |path: &Path| -> Vec<String> {
        path.to_string_lossy()
            .replace('\\', "/")
            .split('/')
            .filter(|part| !part.is_empty())
            .map(|part| if cfg!(windows) { part.to_lowercase() } else { part.to_string() })
            .collect()
    };
    let mut names = parts(file);

    match from {
        Some(from) => {
            let above = parts(from);

            if !names.starts_with(&above) {
                return false;
            }
            names.drain(..above.len());
        }
        // a disk is written `//c/Users`
        None => {
            if let Some(disk) = names.first_mut() {
                *disk = disk.trim_end_matches(':').to_string();
            }
        }
    }

    let mut wanted = parts(Path::new(&pattern));
    // a name alone is of any folder; one with a folder is from where it is written
    let is_anywhere = from.is_some() && !pattern.trim_end_matches('/').contains('/');

    if is_anywhere {
        wanted.insert(0, "**".into());
    }

    // one that names a folder is of all that is in it
    !wanted.is_empty() && (1..=names.len()).any(|end| is_like(&wanted, &names[..end]))
}

/// Whether the parts of a path are the ones of a pattern: `**` is any number of them.
fn is_like(wanted: &[String], names: &[String]) -> bool {
    match wanted.split_first() {
        None => names.is_empty(),
        Some((first, rest)) if first == "**" => {
            (0..=names.len()).any(|from| is_like(rest, &names[from..]))
        }
        Some((first, rest)) => names
            .split_first()
            .is_some_and(|(name, others)| is_named(first, name) && is_like(rest, others)),
    }
}

/// Whether a name is the one of a pattern, where `*` is any text and `?` a letter. A set
/// of letters is taken for any of them: more is kept then, not less.
fn is_named(wanted: &str, name: &str) -> bool {
    let mut pattern = Vec::new();
    let mut letters = wanted.chars();

    while let Some(letter) = letters.next() {
        if letter == '[' && letters.as_str().contains(']') {
            letters.by_ref().find(|letter| *letter == ']');
            pattern.push('?');
        } else {
            pattern.push(letter);
        }
    }

    // which starts of the name are the ones of what was gone over of the pattern
    let name: Vec<char> = name.chars().collect();
    let mut fits = vec![false; name.len() + 1];

    fits[0] = true;
    for letter in pattern {
        if letter == '*' {
            for at in 1..fits.len() {
                fits[at] |= fits[at - 1];
            }
        } else {
            for at in (1..fits.len()).rev() {
                fits[at] = fits[at - 1] && (letter == '?' || letter == name[at - 1]);
            }
            fits[0] = false;
        }
    }

    fits[name.len()]
}

/// Adds what a file of settings allows and forbids.
fn read_access(view: &mut ClaudeView, scope: Scope, path: &Path, held: &Value) {
    let file = path.to_string_lossy().into_owned();
    let said = |value: String| Said {
        value,
        scope,
        file: file.clone(),
    };

    if let Some(permissions) = held.get("permissions") {
        for (kind, name) in [
            (RuleKind::Deny, "deny"),
            (RuleKind::Ask, "ask"),
            (RuleKind::Allow, "allow"),
        ] {
            view.rules
                .extend(strings(permissions.get(name)).into_iter().map(|rule| Rule {
                    kind,
                    rule,
                    scope,
                    file: file.clone(),
                }));
        }

        view.folders.extend(
            strings(permissions.get("additionalDirectories"))
                .into_iter()
                .map(&said),
        );

        let mode = text(permissions.get("defaultMode"));
        // a project cannot give itself these two
        let is_ignored = matches!(scope, Scope::Local | Scope::Project)
            && matches!(mode.as_str(), "auto" | "bypassPermissions");

        if !mode.is_empty() && !is_ignored {
            view.modes.push(said(mode));
        }
    }

    for (event, groups) in held
        .get("hooks")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        for group in groups.as_array().into_iter().flatten() {
            for hook in group
                .get("hooks")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                let command = ["command", "url", "prompt"]
                    .iter()
                    .map(|name| text(hook.get(name)))
                    .find(|text| !text.is_empty())
                    .unwrap_or_else(|| text(hook.get("type")));
                let words: Vec<String> = command.split(' ').map(ToString::to_string).collect();

                view.hooks.push(Hook {
                    event: event.clone(),
                    matcher: text(group.get("matcher")),
                    command: shown_args(&words).join(" "),
                    scope,
                    file: file.clone(),
                });
            }
        }
    }
}

/// Adds the servers of every scope, each with whether it is started.
fn read_servers(
    view: &mut ClaudeView,
    places: &Places,
    folder: Option<&Path>,
    state: &State,
    project: Option<&Value>,
    settings: &[(Scope, PathBuf, Value)],
) {
    let managed = places.managed.join("managed-mcp.json");
    let mut problems = Vec::new();
    let mut has_managed = false;
    let mut add = |held: Option<&Value>, scope: Scope, file: &Path| {
        for (name, held) in held.and_then(Value::as_object).into_iter().flatten() {
            view.servers.push(server(name, held, scope, file));
        }
    };

    if let Some(held) = read::<Value>(&managed) {
        match held {
            Ok(held) => add(held.get("mcpServers"), Scope::Managed, &managed),
            Err(problem) => problems.push((managed, Scope::Managed, problem)),
        }

        has_managed = true;
    }

    add(
        project.and_then(|held| held.get("mcpServers")),
        Scope::Local,
        &places.state,
    );

    // the ones a project brings: from its folder and the ones it is in, the nearest first
    for dir in folder.into_iter().flat_map(Path::ancestors) {
        let file = dir.join(".mcp.json");

        match read::<Value>(&file) {
            Some(Ok(held)) => add(held.get("mcpServers"), Scope::Project, &file),
            Some(Err(problem)) => problems.push((file, Scope::Project, problem)),
            None => {}
        }
    }

    add(Some(&state.mcp_servers), Scope::User, &places.state);

    view.has_managed_servers = has_managed;
    view.sources
        .extend(problems.into_iter().map(|(path, scope, problem)| Source {
            path: path.to_string_lossy().into_owned(),
            scope,
            problem: problem.detail,
        }));

    // what the project says of its own servers counts once its folder is trusted
    let is_trusted = view.is_trusted;
    let answers = |name: &str| -> Vec<String> {
        settings
            .iter()
            .filter(|(scope, _, _)| *scope != Scope::Project || is_trusted)
            .map(|(_, _, held)| held)
            .chain(project)
            .flat_map(|held| strings(held.get(name)))
            .collect()
    };
    let approved = answers("enabledMcpjsonServers");
    let rejected = answers("disabledMcpjsonServers");
    let off = strings(project.and_then(|held| held.get("disabledMcpServers")));
    let approves_all = settings.iter().any(|(scope, _, held)| {
        (*scope != Scope::Project || is_trusted) && is_yes(held.get("enableAllProjectMcpServers"))
    });
    let mut seen: Vec<String> = Vec::new();

    for server in &mut view.servers {
        let is_hidden = seen.contains(&server.name)
            || view.has_managed_servers && server.scope != Scope::Managed;

        server.state = if is_hidden {
            ServerState::Hidden
        } else if server.scope == Scope::Project && rejected.contains(&server.name) {
            ServerState::Rejected
        } else if off.contains(&server.name) {
            ServerState::Off
        } else if server.scope == Scope::Project
            && !approves_all
            && !approved.contains(&server.name)
        {
            ServerState::Pending
        } else {
            ServerState::On
        };

        seen.push(server.name.clone());
    }
}

/// Whether `claude mcp` takes a text as the name of a server.
pub fn is_server_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && name.len() <= 64
        && name
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || matches!(letter, '-' | '_'))
}

/// A change to the servers of Claude.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ServerChange {
    Add {
        name: String,
        scope: Scope,
        server: Map<String, Value>,
    },
    Remove {
        name: String,
        scope: Scope,
    },
    /// Forgets the session of a server that was entered.
    Logout {
        name: String,
    },
}

/// The words a change is asked with, and what is given by its input.
fn change_words(change: &ServerChange) -> Result<(Vec<String>, String), String> {
    let (action, name) = match change {
        ServerChange::Add { name, .. } => ("add-json", name),
        ServerChange::Remove { name, .. } => ("remove", name),
        ServerChange::Logout { name } => ("logout", name),
    };

    if !is_server_name(name) {
        return Err(format!(
            "`{name}` is not a name for a server: letters, digits, - and _"
        ));
    }

    let mut words = vec!["mcp".to_string(), action.to_string(), name.clone()];
    let mut input = String::new();

    if let ServerChange::Add { server, .. } = change {
        words.push("-".into());
        input = Value::Object(server.clone()).to_string();
    }
    if let ServerChange::Add { scope, .. } | ServerChange::Remove { scope, .. } = change {
        let scope = scope
            .word()
            .ok_or(crate::error::AppError::new(
                "claude.managed_servers",
                "the servers of the organisation are not changed from here",
            ))?;

        words.extend(["--scope".to_string(), scope.to_string()]);
    }

    Ok((words, input))
}

/// Runs Claude in a folder, with these words and this input, and waits for it.
fn run(
    provider: &ProviderProfile,
    folder: Option<&Path>,
    words: &[String],
    input: &str,
    limit: Duration,
) -> Result<Ended, String> {
    let program =
        providers::locate(provider).ok_or(crate::error::AppError::new(
            "agents.not_installed",
            format!("{} is not installed", provider.label),
        )
        .with("name", provider.label.to_string()))?;
    let mut command = Command::new(program);

    command.args(words).envs(&provider.env);
    command.current_dir(match folder {
        Some(folder) => folder.to_path_buf(),
        None => dirs::home_dir().ok_or(crate::error::AppError::new(
            "claude.no_home",
            "there is no home folder",
        ))?,
    });

    providers::run_within(command, input, limit)
        .map_err(|error| error.unwrap_or_else(|| format!("{} took too long", provider.label)))
}

/// Changes the servers of Claude, by `claude mcp`. Gives what it said.
pub fn change(
    provider: &ProviderProfile,
    folder: Option<&Path>,
    change: &ServerChange,
) -> Result<String, String> {
    let (words, input) = change_words(change)?;

    outcome(provider, run(provider, folder, &words, &input, CHANGE_LIMIT)?)
}

/// Runs Claude with these words, outside any project, and gives what it said.
pub fn said(
    provider: &ProviderProfile,
    words: &[String],
    limit: Duration,
) -> Result<String, String> {
    outcome(provider, run(provider, None, words, "", limit)?)
}

/// Who is signed in to an account.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub is_in: bool,
    pub email: String,
    pub plan: String,
    /// The variables that take the place of any sign in, by their names alone.
    pub overrides: Vec<String>,
}

/// What Claude is told who it is by, before any sign in.
const OVERRIDES: [&str; 3] = [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
];

/// Asks Claude who is signed in to the account a provider runs with.
pub fn account(provider: &ProviderProfile) -> Result<Account, String> {
    let words = ["auth", "status"].map(ToString::to_string);
    let ended = run(provider, None, &words, "", Duration::from_secs(20))?;

    // it ends as if it had failed when nobody is, and says so all the same
    let Some(mut account) = account_told(&ended.output) else {
        return Err(outcome(provider, ended)
            .err()
            .unwrap_or_else(|| "Claude did not say who it is".into()));
    };

    account.overrides = OVERRIDES
        .iter()
        .filter(|name| {
            provider.env.get(**name).is_some_and(|value| !value.is_empty())
                || std::env::var_os(name).is_some_and(|value| !value.is_empty())
        })
        .map(ToString::to_string)
        .collect();

    Ok(account)
}

/// What `claude auth status` says. Only who it is and the plan are taken.
fn account_told(output: &str) -> Option<Account> {
    let told: Value = serde_json::from_str(output.trim()).ok()?;
    let text = |name: &str| told[name].as_str().unwrap_or_default().to_string();

    Some(Account {
        is_in: told["loggedIn"].as_bool()?,
        email: text("email"),
        plan: text("subscriptionType"),
        overrides: Vec::new(),
    })
}

/// What Claude said, as what it gives or as what went wrong.
fn outcome(provider: &ProviderProfile, ended: Ended) -> Result<String, String> {
    let said = |text: &str| text.trim().to_string();

    if ended.is_ok {
        Ok(said(&ended.output))
    } else {
        Err([&ended.errors, &ended.output]
            .iter()
            .map(|text| said(text))
            .find(|text| !text.is_empty())
            .unwrap_or_else(|| format!("{} failed", provider.label)))
    }
}

/// How a server answered.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tested {
    pub is_ok: bool,
    /// What Claude says of it, in its words.
    pub status: String,
}

/// What `claude mcp get` says of the state of a server. Only that is taken: the rest of
/// what it prints may hold what the person would not show.
fn tested(output: &str) -> Option<Tested> {
    let line = |name: &str| {
        output
            .lines()
            .find_map(|line| line.trim().strip_prefix(name))
            .map(str::trim)
            .filter(|text| !text.is_empty())
    };
    let status = line("Status:")?;
    let is_ok = status.starts_with(['✔', '✓']);
    let status = status
        .trim_start_matches(|letter: char| !letter.is_alphanumeric())
        .to_string();

    Some(Tested {
        is_ok,
        status: match line("Issue:") {
            Some(issue) => format!("{status}: {issue}"),
            None => status,
        },
    })
}

/// Tests a server, by `claude mcp get`: it is started, or asked at its address.
pub fn test(
    provider: &ProviderProfile,
    folder: Option<&Path>,
    name: &str,
) -> Result<Tested, crate::error::AppError> {
    if !is_server_name(name) {
        return Err(crate::error::AppError::new(
            "claude.bad_server_name",
            format!("`{name}` is not a name for a server"),
        )
        .with("name", name.to_string()));
    }

    let words = ["mcp", "get", name].map(ToString::to_string);
    let ended = run(provider, folder, &words, "", TEST_LIMIT)?;

    tested(&ended.output).ok_or_else(|| {
        let text = if ended.errors.trim().is_empty() {
            "Claude said nothing of it"
        } else {
            ended.errors.trim()
        };

        text.to_string().into()
    })
}

/// What a harness adds to what Claude is set to, as its settings write it. Nothing
/// when it adds nothing. The mode it enters in is not among them: it is an argument
/// (`providers::mode_args`), which wins over the settings of the person.
pub fn permissions(access: &HarnessAccess) -> Option<Value> {
    let mut held = Map::new();

    for (name, list) in [
        ("allow", &access.allow),
        ("ask", &access.ask),
        ("deny", &access.deny),
        ("additionalDirectories", &access.folders),
    ] {
        if !list.is_empty() {
            held.insert(name.into(), json!(list));
        }
    }

    (!held.is_empty()).then_some(Value::Object(held))
}

/// The servers of the app a harness is given, as a file of servers writes them.
/// Nothing when it is given none.
pub fn servers(access: &HarnessAccess, known: &BTreeMap<String, Value>) -> Option<Value> {
    let held: Map<String, Value> = access
        .servers
        .iter()
        .filter(|name| is_server_name(name))
        .filter_map(|name| Some((name.clone(), known.get(name)?.clone())))
        .collect();

    (!held.is_empty()).then(|| json!({ "mcpServers": held }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(path: &Path, held: &Value) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, held.to_string()).unwrap();
    }

    fn places(dir: &Path) -> Places {
        Places {
            home: dir.join("home"),
            state: dir.join("home/.claude.json"),
            managed: dir.join("managed"),
        }
    }

    #[test]
    fn who_is_signed_in_is_what_claude_says() {
        let told = r#"{"loggedIn":true,"authMethod":"claude.ai","email":"ana@example.com",
            "orgId":"secret","subscriptionType":"max"}"#;
        let account = account_told(told).unwrap();

        assert_eq!(
            (account.is_in, account.email.as_str(), account.plan.as_str()),
            (true, "ana@example.com", "max")
        );
        assert!(!account_told(r#"{"loggedIn":false,"authMethod":"none"}"#).unwrap().is_in);
        assert_eq!(account_told("unknown command"), None);
    }

    #[test]
    fn a_rule_of_reading_is_of_the_files_it_names() {
        let folder = Path::new("/work/app");
        let base = Path::new("/home/.claude");
        let is = |rule: &str, file: &str| denies_read(rule, base, folder, &folder.join(file));

        assert!(is("Read", "a.txt"));
        assert!(is("Read(secrets/**)", "secrets/deep/one.txt"));
        assert!(is("Read(./secrets)", "secrets/one.txt"));
        assert!(is("Read(*.pem)", "deep/down/one.pem"));
        assert!(is("Read(**/data-?.csv)", "x/data-1.csv"));
        assert!(is("Read(//work/app/a.txt)", "a.txt"));
        assert!(denies_read("Read(/a.txt)", folder, folder, &folder.join("a.txt")));
        assert!(!is("Read(/a.txt)", "a.txt"), "it is of the folder of the person");
        assert!(!is("Read(./a.txt)", "deep/a.txt"));
        assert!(!is("Read(secrets/**)", "other/secrets.txt"));
        assert!(!is("Edit(a.txt)", "a.txt"));
        assert!(!is("ReadMcpResource", "a.txt"));
    }

    #[test]
    fn what_a_project_forbids_to_read_is_denied() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("app");
        let places = Places {
            home: root.path().join("home"),
            state: root.path().join("home/.claude.json"),
            managed: root.path().join("managed"),
        };

        std::fs::create_dir_all(folder.join(".claude")).unwrap();
        assert!(!is_read_denied(&places, &folder, &folder.join("notes.md")));

        let settings = folder.join(".claude/settings.json");

        std::fs::write(&settings, r#"{"permissions":{"deny":["Read(/notes.md)"]}}"#).unwrap();
        assert!(is_read_denied(&places, &folder, &folder.join("notes.md")));
        assert!(!is_read_denied(&places, &folder, &folder.join("other.md")));

        std::fs::write(&settings, "{ not json").unwrap();
        assert!(is_read_denied(&places, &folder, &folder.join("other.md")));
    }

    #[test]
    fn the_servers_of_every_scope_are_told_with_no_value_of_theirs() {
        let dir = tempfile::tempdir().unwrap();
        let places = places(dir.path());
        let root = dir.path().join("repo");
        let folder = root.join("sub");

        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::create_dir_all(&folder).unwrap();
        put(
            &folder.join(".mcp.json"),
            &json!({"mcpServers": {
                "asked": {"command": "npx"},
                "both": {"command": "from-project"},
                "refused": {"command": "npx"},
                "taken": {"command": "npx"},
            }}),
        );
        put(
            &places.state,
            &json!({
                "oauthAccount": {"emailAddress": "someone"},
                "mcpServers": {
                    "both": {"command": "from-user"},
                    "web": {
                        "type": "http",
                        "url": "https://me:hush@example.com/mcp?token=hush",
                        "headers": {"Authorization": "Bearer hush"},
                    },
                },
                "projects": {
                    // as Claude writes it, by the folder of the repository
                    (root.to_string_lossy().replace('\\', "/")): {
                        "mcpServers": {"mine": {
                            "command": "node",
                            "args": ["a b", "--api-key", "hush", "--token=hush", "ghp_hushhushhush"],
                            "env": {"API_TOKEN": "hush"},
                        }},
                        "enabledMcpjsonServers": ["taken", "both"],
                        "disabledMcpjsonServers": ["refused"],
                        "hasTrustDialogAccepted": true,
                    },
                },
            }),
        );

        let view = view(&places, Some(&folder));
        let told: Vec<_> = view
            .servers
            .iter()
            .map(|server| (server.name.as_str(), server.scope, server.state))
            .collect();

        assert!(view.is_trusted);
        assert_eq!(
            told,
            [
                ("mine", Scope::Local, ServerState::On),
                ("asked", Scope::Project, ServerState::Pending),
                ("both", Scope::Project, ServerState::On),
                ("refused", Scope::Project, ServerState::Rejected),
                ("taken", Scope::Project, ServerState::On),
                ("both", Scope::User, ServerState::Hidden),
                ("web", Scope::User, ServerState::On),
            ]
        );
        assert_eq!(
            view.servers[0].target,
            "node \"a b\" --api-key •••• --token=•••• ••••"
        );
        assert_eq!(view.servers[0].given, ["API_TOKEN"]);
        assert_eq!(
            view.servers[6].target,
            "https://••••@example.com/mcp?token=••••"
        );

        let told = serde_json::to_string(&view).unwrap();

        assert!(
            !told.contains("hush") && !told.contains("someone"),
            "{told}"
        );
    }

    #[test]
    fn what_rules_is_told_with_its_file_and_the_one_that_wins_first() {
        let dir = tempfile::tempdir().unwrap();
        let places = places(dir.path());
        let folder = dir.path().join("repo");

        put(
            &places.home.join("settings.json"),
            &json!({"permissions": {"allow": ["Bash(git *)"], "defaultMode": "plan"}}),
        );
        put(
            &folder.join(".claude/settings.json"),
            &json!({
                "permissions": {
                    "deny": ["Read(.env)"],
                    "additionalDirectories": ["../docs"],
                    "defaultMode": "bypassPermissions",
                },
                "hooks": {"PreToolUse": [{
                    "matcher": "Bash",
                    "hooks": [{"type": "command", "command": "check --token hush"}],
                }]},
            }),
        );
        std::fs::write(folder.join(".claude/settings.local.json"), "{ broken").unwrap();
        put(
            &places.managed.join("managed-settings.json"),
            &json!({"permissions": {"deny": ["WebFetch"]}, "allowManagedPermissionRulesOnly": true}),
        );

        let view = view(&places, Some(&folder));
        let rules: Vec<_> = view
            .rules
            .iter()
            .map(|rule| (rule.kind, rule.rule.as_str(), rule.scope))
            .collect();

        assert_eq!(
            rules,
            [
                (RuleKind::Deny, "WebFetch", Scope::Managed),
                (RuleKind::Deny, "Read(.env)", Scope::Project),
                (RuleKind::Allow, "Bash(git *)", Scope::User),
            ]
        );
        // a project cannot have everything done with no question
        assert_eq!(view.modes.len(), 1);
        assert_eq!(view.modes[0].value, "plan");
        assert_eq!(view.folders[0].value, "../docs");
        assert_eq!(view.hooks[0].command, "check --token ••••");
        assert!(view.is_locked && !view.is_trusted);
        assert_eq!(
            view.sources
                .iter()
                .filter(|source| !source.problem.is_empty())
                .count(),
            1
        );
    }

    #[test]
    fn a_change_is_words_and_never_a_line() {
        let server = json!({"command": "node", "args": ["a \"b\" & c"], "env": {"K": "hush"}});
        let (words, input) = change_words(&ServerChange::Add {
            name: "mine".into(),
            scope: Scope::User,
            server: server.as_object().unwrap().clone(),
        })
        .unwrap();

        assert_eq!(words, ["mcp", "add-json", "mine", "-", "--scope", "user"]);
        assert_eq!(serde_json::from_str::<Value>(&input).unwrap(), server);

        for name in ["", "--scope", "a b", "a&b", "á"] {
            assert!(change_words(&ServerChange::Logout { name: name.into() }).is_err());
        }
        assert!(change_words(&ServerChange::Remove {
            name: "mine".into(),
            scope: Scope::Managed,
        })
        .is_err());
    }

    #[test]
    fn only_the_state_is_taken_from_what_a_test_prints() {
        let failed = "web:\n  Scope: Local\n  Status: ✘ Failed to connect\n  Issue: ENOTFOUND\n  Args: hush\n";

        assert_eq!(
            tested(failed),
            Some(Tested {
                is_ok: false,
                status: "Failed to connect: ENOTFOUND".into()
            })
        );
        assert!(tested("a:\n  Status: ✔ Connected\n").unwrap().is_ok);
        assert_eq!(tested("nothing"), None);
    }

    #[test]
    fn a_harness_adds_its_rules_and_the_servers_that_are_there() {
        let access = HarnessAccess {
            deny: vec!["WebFetch".into()],
            mode: "plan".into(),
            servers: vec!["one".into(), "gone".into()],
            ..HarnessAccess::default()
        };
        let known = BTreeMap::from([("one".to_string(), json!({"command": "node"}))]);

        assert_eq!(permissions(&access), Some(json!({"deny": ["WebFetch"]})));
        assert_eq!(
            servers(&access, &known),
            Some(json!({"mcpServers": {"one": {"command": "node"}}}))
        );
        assert_eq!(permissions(&HarnessAccess::default()), None);
        assert_eq!(servers(&HarnessAccess::default(), &known), None);
    }
}
