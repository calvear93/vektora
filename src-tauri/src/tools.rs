//! The tools the person writes for their agents: a file of JavaScript each, in the folder
//! `tools` of the settings. An agent is given them by a server of its own
//! (`vektora-cli mcp`), and each says what it may do: the hosts it may ask, the secrets
//! it may name and whether it reads the files of the harness.
//!
//! None works until the person says yes to its code and to what it may do. That yes is
//! for the file as it was then (its hash): with any change it is asked again.

use std::cell::Cell;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::broker::{self, Request};
use crate::config::{AgentsConfig, Config};
use crate::script_engine::{self, Job};
use crate::vault::{host_allowed, Secret, SecretSource};

const PRELUDE: &str = include_str!("tools.prelude.js");

/// How long a tool may work, without what it waits for.
const TIME: Duration = Duration::from_secs(10);

/// How many times a tool may ask for something outside in a call.
const ASKED: usize = 200;

/// The most of a file a tool reads, and of all of them in a call.
const FILE_BYTES: u64 = 1024 * 1024;
const CALL_BYTES: u64 = 10 * 1024 * 1024;

/// The most entries of a folder it is told.
const ENTRIES: usize = 2000;

/// The longest answer an agent is given: what is longer is cut, and says so.
const ANSWER: usize = 100_000;

/// The longest file that is a tool.
const CODE_BYTES: u64 = 256 * 1024;

/// The name agents know the server of these tools by.
pub const SERVER: &str = "vektora-tools";

/// What a tool may do.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Permissions {
    /// The hosts it may ask: a name, or `*.domain`.
    pub hosts: Vec<String>,
    /// The secrets it may name. It never has their value.
    pub secrets: Vec<String>,
    /// Whether it reads the files of the harness.
    pub files: bool,
}

/// A tool as its file declares it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Declared {
    pub name: String,
    pub description: String,
    /// What it takes: each entry as JSON Schema writes it, with `optional` for the ones
    /// it does without.
    pub input: Map<String, Value>,
    pub permissions: Permissions,
}

/// What a tool left.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Left {
    tool: Option<Declared>,
    value: Option<String>,
    logs: Vec<String>,
    error: Option<String>,
}

/// Whether a tool may be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Trust {
    /// The person has not said yes to it.
    New,
    Approved,
    /// It is not the one the person said yes to any more.
    Changed,
    /// It is not a tool: `error` says why.
    Broken,
}

/// A tool, for the person to look at.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    /// The name of its file, which is what it is known by here.
    pub file: String,
    /// The whole path of the file.
    pub path: String,
    pub declared: Declared,
    pub code: String,
    /// What tells this code from any other.
    pub hash: String,
    pub trust: Trust,
    pub error: String,
    /// About how many tokens it takes from the context of each agent that has it.
    pub tokens: usize,
}

/// How a call of a tool went.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Called {
    pub output: String,
    pub logs: Vec<String>,
    pub error: Option<String>,
    pub elapsed_ms: u64,
}

/// The folder of the tools.
pub fn folder() -> PathBuf {
    crate::config::config_dir().join("tools")
}

/// Whether something is a name for a tool, which is also the one of its file.
pub fn is_name(name: &str) -> bool {
    name.len() <= 48
        && name.starts_with(|letter: char| letter.is_ascii_lowercase())
        && name
            .chars()
            .all(|letter| letter.is_ascii_lowercase() || letter.is_ascii_digit() || letter == '_')
}

fn hash_of(code: &str) -> String {
    Sha256::digest(code.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Reads what a file declares. Its code is run for it, with nothing it can ask for.
fn declare(code: &str) -> Result<Declared, String> {
    let left = play(code, json!({}), |_| {
        Err("a tool asks for nothing until it is used".into())
    })?;

    if let Some(error) = left.error {
        return Err(error);
    }

    let tool = left.tool.ok_or("the file has no tool")?;

    if !is_name(&tool.name) {
        return Err(format!(
            "`{}` is not a name for a tool: write small letters, numbers and _",
            tool.name
        ));
    }
    if tool.description.trim().is_empty() {
        return Err("a tool has a description: it is how the agent knows when to use it".into());
    }
    if let Some(host) = tool
        .permissions
        .hosts
        .iter()
        .find(|host| !crate::vault::is_host_pattern(host))
    {
        return Err(format!("`{host}` is not a host: write a name, or *.domain"));
    }
    if let Some((name, _)) = tool.input.iter().find(|(_, entry)| {
        !matches!(
            entry.get("type").and_then(Value::as_str),
            Some("string" | "number" | "integer" | "boolean" | "array" | "object")
        )
    }) {
        return Err(format!("`{name}` has no type it can be: string, number, boolean…"));
    }

    Ok(tool)
}

fn play(
    code: &str,
    given: Value,
    outside: impl Fn(Value) -> Result<Value, String> + 'static,
) -> Result<Left, String> {
    let asked = Cell::new(0);
    let ran = script_engine::run(
        &Job {
            prelude: PRELUDE,
            script: code,
            given: given.to_string(),
            time: TIME,
        },
        move |text| {
            asked.set(asked.get() + 1);

            let answer = if asked.get() > ASKED {
                Err(format!("a tool asks for {ASKED} things at most in a call"))
            } else {
                serde_json::from_str(&text)
                    .map_err(|error| error.to_string())
                    .and_then(&outside)
            };

            match answer {
                Ok(value) => json!({ "value": value }),
                Err(error) => json!({ "error": error }),
            }
            .to_string()
        },
    )?;

    if ran.is_stopped {
        return Err(format!("it took more than {} seconds", TIME.as_secs()));
    }

    let mut left: Left = serde_json::from_str(&ran.left.ok_or("it took too much memory")?)
        .map_err(|error| error.to_string())?;

    if ran.is_broken && left.error.is_none() {
        left.error = Some("something it left for later failed".into());
    }

    Ok(left)
}

/// The input of a tool as JSON Schema, for an agent to know what to give it.
fn schema(tool: &Declared) -> Value {
    let mut required = Vec::new();
    let properties: Map<String, Value> = tool
        .input
        .iter()
        .map(|(name, entry)| {
            let mut entry = entry.as_object().cloned().unwrap_or_default();

            if entry.remove("optional") != Some(Value::Bool(true)) {
                required.push(name.clone());
            }

            (name.clone(), Value::Object(entry))
        })
        .collect();

    json!({ "type": "object", "properties": properties, "required": required })
}

/// What an agent is told of a tool.
fn told(tool: &Declared) -> Value {
    json!({
        "name": tool.name,
        "description": tool.description,
        "inputSchema": schema(tool),
    })
}

fn read_code(path: &Path) -> Result<String, String> {
    let size = fs::metadata(path)
        .map_err(|error| error.to_string())?
        .len();

    if size > CODE_BYTES {
        return Err("the file is too long to be a tool".into());
    }

    fs::read_to_string(path).map_err(|error| error.to_string())
}

/// Every tool of the folder, by the name of its file.
pub fn list(folder: &Path, config: &AgentsConfig) -> Vec<Tool> {
    let mut files: Vec<PathBuf> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && path.extension().is_some_and(|kind| kind == "js"))
        .collect();

    files.sort();

    let mut names: BTreeMap<String, String> = BTreeMap::new();

    files
        .iter()
        .map(|path| {
            let file = path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
            let (code, declared) = match read_code(path) {
                Ok(code) => {
                    let declared = declare(&code);

                    (code, declared)
                }
                Err(error) => (String::new(), Err(error)),
            };
            // two of the same name would be one for the agent
            let declared = declared.and_then(|tool| match names.get(&tool.name) {
                Some(other) => Err(format!("{other} has a tool of the same name")),
                None => {
                    names.insert(tool.name.clone(), file.clone());

                    Ok(tool)
                }
            });
            let hash = hash_of(&code);
            let approved = config.approved_tools.get(&file);
            let (declared, error) = match declared {
                Ok(tool) => (tool, String::new()),
                Err(error) => (Declared::default(), error),
            };

            Tool {
                trust: if !error.is_empty() {
                    Trust::Broken
                } else if approved == Some(&hash) {
                    Trust::Approved
                } else if approved.is_some() {
                    Trust::Changed
                } else {
                    Trust::New
                },
                tokens: if error.is_empty() {
                    told(&declared).to_string().len().div_ceil(4)
                } else {
                    0
                },
                path: path.to_string_lossy().replace('\\', "/"),
                file,
                declared,
                code,
                hash,
                error,
            }
        })
        .collect()
}

/// The tools the agents of a harness have: turned on for it, and as the person said yes
/// to them.
pub fn given(folder: &Path, config: &AgentsConfig, harness: &str) -> Vec<Tool> {
    let on = config
        .access_of(harness)
        .map(|access| access.tools.as_slice())
        .unwrap_or_default();

    // none is run to know what it is when none is on
    if on.is_empty() {
        return Vec::new();
    }

    list(folder, config)
        .into_iter()
        .filter(|tool| tool.trust == Trust::Approved && on.contains(&tool.file))
        .collect()
}

/// The server that gives an agent its tools, as a file of servers writes it. Nothing for
/// a harness with none: it would only take from its context.
pub fn server(config: &Config, harness: &str) -> Option<Value> {
    if given(&folder(), &config.agents, harness).is_empty() {
        return None;
    }

    let program = crate::cli::program(&std::env::current_exe().ok()?);
    let mut env = Map::new();

    // an agent gives its servers little of what is around it
    if let Ok(dir) = std::env::var(crate::config::CONFIG_DIR_ENV) {
        env.insert(crate::config::CONFIG_DIR_ENV.into(), dir.into());
    }

    Some(json!({
        "command": program.to_string_lossy(),
        "args": [crate::cli::MCP_COMMAND, "--root", harness],
        "env": env,
    }))
}

/// The secrets a tool may name, and no other.
struct Only<'a> {
    names: &'a [String],
    source: &'a dyn SecretSource,
}

impl SecretSource for Only<'_> {
    fn value(&self, name: &str) -> Result<(Secret, String), crate::error::AppError> {
        if !self.names.iter().any(|known| known == name) {
            return Err(format!("the tool did not ask to use the secret {name}").into());
        }

        self.source.value(name)
    }

    fn hidden(&self) -> Vec<(String, String)> {
        self.source.hidden()
    }
}

/// Makes a request for a tool. It goes where the tool said it would, and nowhere else:
/// a redirection is told to it, not followed.
fn request(
    asked: &Value,
    permissions: &Permissions,
    around: &Around,
) -> Result<Value, String> {
    let mut request: Request =
        serde_json::from_value(asked.clone()).map_err(|error| error.to_string())?;

    request.follow = false;
    request.variables = around.variables.clone().into_iter().collect();
    request.way.network = around.network.clone();

    let prepared = broker::prepare(
        &request,
        &Only {
            names: &permissions.secrets,
            source: &*around.secrets,
        },
    )?;
    let host = url::Url::parse(&prepared.url)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
        .unwrap_or_default();

    if !host_allowed(&host, &permissions.hosts) {
        return Err(format!("the tool did not ask to use {host}"));
    }

    let answer = broker::deliver(&prepared)?;

    Ok(json!({
        "status": answer.status,
        "headers": answer.headers,
        "body": answer.body,
    }))
}

/// Whether the name of a file or folder says that it holds what opens other things: no
/// tool reads it, whatever it may do.
pub(crate) fn is_private(name: &str) -> bool {
    const KINDS: [&str; 14] = [
        "pem", "key", "pfx", "p12", "crt", "cer", "der", "jks", "keystore", "ppk", "kdbx", "asc",
        "tfstate", "tfvars",
    ];
    const NAMES: [&str; 18] = [
        ".git",
        ".ssh",
        ".aws",
        ".azure",
        ".gnupg",
        ".npmrc",
        ".netrc",
        ".pypirc",
        ".git-credentials",
        ".kube",
        ".docker",
        ".pgpass",
        ".my.cnf",
        ".vault-token",
        ".htpasswd",
        "kubeconfig",
        "secrets.yml",
        "secrets.yaml",
    ];
    let name = name.to_ascii_lowercase();

    NAMES.contains(&name.as_str())
        || name.starts_with(".env")
        || name.starts_with("id_rsa")
        || name.starts_with("id_ed25519")
        || name.starts_with("id_ecdsa")
        || name.starts_with("credentials")
        || matches!(name.as_str(), "secrets.json" | "secrets.toml" | "terraform.tfstate.backup")
        || Path::new(&name)
            .extension()
            .is_some_and(|kind| KINDS.iter().any(|known| kind == *known))
}

/// Where a path of a tool is, when it is one it may read: inside of the harness once its
/// links are followed, and with nothing private in the way.
pub fn inside(root: &Path, path: &str) -> Result<PathBuf, String> {
    let root = root
        .canonicalize()
        .map_err(|_| "the folder of the harness is not there".to_string())?;
    let is_plain = Path::new(path)
        .components()
        .all(|part| matches!(part, Component::Normal(_) | Component::CurDir));

    // a name with : is another stream of the file, or another disk
    if !is_plain || path.contains(':') {
        return Err(format!("{path} is not in the folder of the harness"));
    }

    if crate::git::leads_to_network(&root.join(path)) {
        return Err(format!("{path} is not in the folder of the harness"));
    }

    let found = root
        .join(path)
        .canonicalize()
        .map_err(|_| format!("{path} is not there"))?;
    let rest = found
        .strip_prefix(&root)
        .map_err(|_| format!("{path} is not in the folder of the harness"))?;

    if Path::new(path)
        .components()
        .chain(rest.components())
        .any(|part| is_private(&part.as_os_str().to_string_lossy()))
    {
        return Err(format!("{path} may hold secrets: tools do not read it"));
    }

    Ok(found)
}

fn read_file(root: &Path, path: &str, taken: &Cell<u64>) -> Result<Value, String> {
    let found = inside(root, path)?;
    let size = fs::metadata(&found)
        .map_err(|error| format!("{path}: {error}"))?
        .len();

    if size > FILE_BYTES {
        return Err(format!("{path} is longer than a tool reads (1 MB)"));
    }
    if taken.get() + size > CALL_BYTES {
        return Err("a tool reads 10 MB at most in a call".into());
    }

    taken.set(taken.get() + size);

    let bytes = fs::read(&found).map_err(|error| format!("{path}: {error}"))?;

    String::from_utf8(bytes)
        .map(Value::String)
        .map_err(|_| format!("{path} is not text"))
}

fn list_folder(root: &Path, path: &str) -> Result<Value, String> {
    let found = inside(root, path)?;
    let mut entries: Vec<(String, bool)> = fs::read_dir(&found)
        .map_err(|error| format!("{path}: {error}"))?
        .flatten()
        .map(|entry| {
            (
                entry.file_name().to_string_lossy().into_owned(),
                entry.path().is_dir(),
            )
        })
        .filter(|(name, _)| !is_private(name))
        .collect();

    entries.sort();
    entries.truncate(ENTRIES);

    Ok(entries
        .into_iter()
        .map(|(name, is_folder)| json!({ "name": name, "isFolder": is_folder }))
        .collect())
}

/// What a call needs besides the tool.
pub struct Around {
    /// The folder of the harness.
    pub root: PathBuf,
    pub secrets: std::sync::Arc<dyn SecretSource + Send + Sync>,
    /// The values of the environment in use.
    pub variables: BTreeMap<String, String>,
    /// How its requests leave this machine.
    pub network: std::sync::Arc<crate::http_net::Network>,
}

/// What is wrong with what a tool was given; nothing when it is what it takes.
fn wrong_input(tool: &Declared, input: &Value) -> Option<String> {
    let given = input.as_object()?;

    for (name, entry) in &tool.input {
        let is_optional = entry.get("optional") == Some(&Value::Bool(true));
        let Some(value) = given.get(name).filter(|value| !value.is_null()) else {
            if is_optional {
                continue;
            }

            return Some(format!("`{name}` is missing"));
        };
        let kind = entry.get("type").and_then(Value::as_str).unwrap_or_default();
        let fits = match kind {
            "string" => value.is_string(),
            "number" => value.is_number(),
            "integer" => value.is_i64() || value.is_u64(),
            "boolean" => value.is_boolean(),
            "array" => value.is_array(),
            _ => value.is_object(),
        };

        if !fits {
            return Some(format!("`{name}` is not of type {kind}"));
        }
    }

    None
}

/// Uses a tool. Who calls it has seen that the person said yes to this very code.
pub fn call(tool: &Tool, input: &Value, around: Around) -> Called {
    let started = Instant::now();
    let input = if input.is_object() {
        input.clone()
    } else {
        json!({})
    };
    let done = match wrong_input(&tool.declared, &input) {
        Some(wrong) => Err(wrong),
        None => {
            let permissions = tool.declared.permissions.clone();
            let taken = Cell::new(0);

            play(&tool.code, json!({ "call": { "input": input } }), move |asked| {
                let path = || {
                    if !permissions.files {
                        return Err("the tool did not ask to read files".to_string());
                    }

                    Ok(asked.get("path").and_then(Value::as_str).unwrap_or("."))
                };

                match asked.get("kind").and_then(Value::as_str) {
                    Some("request") => {
                        request(&asked, &permissions, &around)
                    }
                    Some("read") => read_file(&around.root, path()?, &taken),
                    Some("list") => list_folder(&around.root, path()?),
                    _ => Err("it asked for something there is not".into()),
                }
            })
        }
    };
    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);

    match done {
        Err(error) => Called {
            error: Some(error),
            elapsed_ms,
            ..Called::default()
        },
        Ok(left) => {
            let mut output = left.value.unwrap_or_default();

            if output.len() > ANSWER {
                let end = (0..=ANSWER)
                    .rev()
                    .find(|at| output.is_char_boundary(*at))
                    .unwrap_or(0);

                output.truncate(end);
                output.push_str("\n[The rest was left out: it is too long.]");
            }

            Called {
                output,
                logs: left.logs,
                error: left.error,
                elapsed_ms,
            }
        }
    }
}

/// What a new tool starts from.
fn template(name: &str) -> String {
    format!(
        r#"// A tool for your agents. It is off until you say yes to it in
// Settings, and each time this file changes you are asked again.
tool({{
	name: '{name}',
	// how an agent knows when to use it
	description: 'Reads a file of the harness and says how many lines it has.',
	// what it takes; `optional: true` for what it does without
	input: {{
		path: {{ type: 'string', description: 'The file, from the harness' }},
	}},
	// what it may do: ask these hosts, name these secrets ({{{{secret:NAME}}}}),
	// and read the files of the harness
	permissions: {{ hosts: [], secrets: [], files: true }},
	async run({{ path }}, {{ files }}) {{
		const text = await files.read(path);

		return `${{path}} has ${{text.split('\n').length}} lines`;
	}},
	// with a host: async run({{ id }}, {{ http }}) {{
	//   const answer = await http.get(`https://api.example.com/items/${{id}}`, {{
	//     headers: {{ Authorization: 'Bearer {{{{secret:API_TOKEN}}}}' }},
	//   }});
	//   return answer.json();
	// }}
}});
"#
    )
}

/// Makes the file of a new tool, and gives its path.
pub fn create(folder: &Path, name: &str) -> Result<String, String> {
    use std::io::Write;

    if !is_name(name) {
        return Err("a name has small letters, numbers and _, and starts with a letter".into());
    }

    fs::create_dir_all(folder).map_err(|error| error.to_string())?;

    let path = folder.join(format!("{name}.js"));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|error| match error.kind() {
            std::io::ErrorKind::AlreadyExists => format!("{name} is there already"),
            _ => error.to_string(),
        })?;

    file.write_all(template(name).as_bytes())
        .map_err(|error| error.to_string())?;

    Ok(path.to_string_lossy().replace('\\', "/"))
}

/// The versions of the protocol this server speaks, the last one first.
const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/// What a server gives: the tools as the protocol tells them, and what using one said,
/// with whether it went wrong; nothing for a tool it does not have.
pub trait Served {
    fn told(&self) -> Value;
    fn used(&self, name: &str, input: Value) -> Option<(String, bool)>;
}

/// The tools of the person, for the agents of a harness.
struct Theirs<Tools, Near> {
    tools: Tools,
    around: Near,
}

impl<Tools: Fn() -> Vec<Tool>, Near: Fn() -> Around> Served for Theirs<Tools, Near> {
    fn told(&self) -> Value {
        (self.tools)()
            .iter()
            .map(|tool| told(&tool.declared))
            .collect()
    }

    fn used(&self, name: &str, input: Value) -> Option<(String, bool)> {
        let tools = (self.tools)();
        let tool = tools.iter().find(|tool| tool.declared.name == name)?;
        let called = call(tool, &input, (self.around)());

        Some(match called.error {
            Some(error) => (error, true),
            None => (called.output, false),
        })
    }
}

/// Answers a message of an agent. `None` for a notice, which has no answer. The tools
/// and what was said of them are read each time: taking one back works at once.
pub fn answer(
    message: &Value,
    tools: impl Fn() -> Vec<Tool>,
    around: impl Fn() -> Around,
) -> Option<Value> {
    serve(message, &Theirs { tools, around })
}

/// The same, whoever has the tools.
pub fn serve(message: &Value, served: &dyn Served) -> Option<Value> {
    let id = message.get("id")?.clone();
    let method = message.get("method").and_then(Value::as_str)?;
    let given = message.get("params").cloned().unwrap_or_default();
    let done = match method {
        "initialize" => {
            let asked = given.get("protocolVersion").and_then(Value::as_str);

            Ok(json!({
                "protocolVersion": asked
                    .filter(|asked| VERSIONS.contains(asked))
                    .unwrap_or(VERSIONS[0]),
                "capabilities": { "tools": {} },
                "serverInfo": { "name": SERVER, "version": env!("CARGO_PKG_VERSION") },
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({
            "tools": served.told(),
        })),
        "tools/call" => {
            let name = given.get("name").and_then(Value::as_str).unwrap_or_default();

            match served.used(name, given.get("arguments").cloned().unwrap_or_default()) {
                Some((text, is_wrong)) => Ok(json!({
                    "content": [{ "type": "text", "text": text }],
                    "isError": is_wrong,
                })),
                None => Err((
                    -32602,
                    format!("{name} is not a tool of this harness, or it was not approved"),
                )),
            }
        }
        _ => Err((-32601, format!("{method} is not known here"))),
    };

    Some(match done {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": code, "message": message },
        }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::HarnessAccess;
    use crate::vault::{MemoryStore, Vault};
    use std::sync::Arc;

    const COUNT: &str = "tool({
        name: 'count', description: 'Counts lines',
        input: { path: { type: 'string' }, times: { type: 'integer', optional: true } },
        permissions: { files: true },
        async run({ path, times = 1 }, { files }) {
            console.log('reading', path);
            return { lines: (await files.read(path)).split('\\n').length * times };
        },
    });";

    fn around(root: &Path) -> Around {
        Around {
            root: root.to_path_buf(),
            secrets: Arc::new(Vault::new(root, Box::<MemoryStore>::default())),
            variables: BTreeMap::new(),
            network: Arc::default(),
        }
    }

    fn tool(code: &str) -> Tool {
        let dir = tempfile::tempdir().unwrap();

        fs::write(dir.path().join("one.js"), code).unwrap();

        let tool = list(dir.path(), &AgentsConfig::default()).remove(0);

        assert_eq!(tool.error, "");
        tool
    }

    /// A tool that reads what it is told, with files or not.
    fn reader(permissions: &str) -> Tool {
        tool(&format!(
            "tool({{ name: 'read', description: 'x', input: {{ path: {{ type: 'string' }} }},
               permissions: {permissions}, run: ({{ path }}, {{ files }}) => files.read(path) }})"
        ))
    }

    #[test]
    fn a_tool_works_with_what_it_is_given() {
        let dir = tempfile::tempdir().unwrap();

        fs::write(dir.path().join("a.txt"), "1\n2\n3").unwrap();

        let count = tool(COUNT);
        let called = call(&count, &json!({ "path": "a.txt", "times": 2 }), around(dir.path()));

        assert_eq!(called.error, None);
        assert_eq!(called.output, "{\n  \"lines\": 6\n}");
        assert_eq!(called.logs, ["reading a.txt"]);

        let wrong = |input| call(&count, &input, around(dir.path())).error.unwrap();

        assert_eq!(wrong(json!({})), "`path` is missing");
        assert_eq!(wrong(json!({ "path": 3 })), "`path` is not of type string");
        assert!(wrong(json!({ "path": "no.txt" })).contains("is not there"));
    }

    #[test]
    fn it_reads_nothing_out_of_the_harness_nor_what_may_hold_secrets() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("harness");

        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(dir.path().join("out.txt"), "out").unwrap();
        for name in [".env", ".env.local", "server.key", ".git/config", "docs/ok.txt"] {
            fs::write(root.join(name), "text").unwrap();
        }

        let read = |path: &str| {
            call(
                &reader("{ files: true }"),
                &json!({ "path": path }),
                around(&root),
            )
        };

        assert_eq!(read("docs/ok.txt").output, "text");
        assert_eq!(read("./docs/ok.txt").output, "text");

        for path in [
            "../out.txt",
            "docs/../../out.txt",
            ".env",
            ".ENV",
            ".env.local",
            "server.key",
            ".git/config",
            "docs/ok.txt::$DATA",
            &dir.path().join("out.txt").to_string_lossy(),
        ] {
            assert!(read(path).error.is_some(), "{path}");
        }

        // a link that goes out is followed before it is looked at
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(
            dir.path().join("out.txt"),
            root.join("docs/link.txt"),
        );
        #[cfg(not(windows))]
        let linked =
            std::os::unix::fs::symlink(dir.path().join("out.txt"), root.join("docs/link.txt"));

        // Windows only lets some make them
        if linked.is_ok() {
            assert!(read("docs/link.txt").error.is_some());
        }

        let refused = call(
            &reader("{}"),
            &json!({ "path": "docs/ok.txt" }),
            around(&root),
        );

        assert!(refused.error.unwrap().contains("did not ask to read"));
    }

    #[test]
    fn it_asks_only_the_hosts_and_names_only_the_secrets_it_said() {
        let dir = tempfile::tempdir().unwrap();
        let asks = |permissions: &str, url: &str| {
            let tool = tool(&format!(
                "tool({{ name: 'ask', description: 'x', permissions: {permissions},
                   run: async (_, {{ http }}) => (await http.get('{url}')).status }})"
            ));

            call(&tool, &json!({}), around(dir.path())).error.unwrap()
        };

        assert!(asks("{ hosts: ['a.example'] }", "https://b.example/x")
            .contains("did not ask to use b.example"));
        assert!(asks("{}", "https://b.example/x").contains("did not ask to use b.example"));
        assert!(
            asks("{ hosts: ['a.example'] }", "https://a.example/{{secret:TOKEN}}")
                .contains("did not ask to use the secret TOKEN")
        );
    }

    #[test]
    fn a_tool_that_never_ends_or_has_no_name_is_told() {
        let declared = |code: &str| {
            let dir = tempfile::tempdir().unwrap();

            fs::write(dir.path().join("one.js"), code).unwrap();
            list(dir.path(), &AgentsConfig::default()).remove(0)
        };

        for (code, said) in [
            ("", "calls `tool"),
            ("const = 1", ""),
            ("tool({ name: 'a' })", "`run`"),
            ("tool({ name: 'A b', description: 'x', run() {} })", "not a name"),
            ("tool({ name: 'a', run() {} })", "description"),
            (
                "tool({ name: 'a', description: 'x', permissions: { hosts: ['https://x/'] }, run() {} })",
                "not a host",
            ),
            (
                "tool({ name: 'a', description: 'x', input: { b: 'string' }, run() {} })",
                "has no type",
            ),
        ] {
            let tool = declared(code);

            assert_eq!(tool.trust, Trust::Broken, "{code}");
            assert!(tool.error.contains(said), "{code}: {}", tool.error);
        }
    }

    #[test]
    fn it_is_off_until_said_yes_and_again_when_it_changes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("count.js");
        let mut config = AgentsConfig::default();

        fs::write(&file, COUNT).unwrap();
        config.access.insert(
            "/harness".into(),
            HarnessAccess {
                tools: vec!["count.js".into()],
                ..HarnessAccess::default()
            },
        );

        let first = list(dir.path(), &config).remove(0);

        assert_eq!(first.trust, Trust::New);
        assert!(first.tokens > 10);
        assert!(given(dir.path(), &config, "/harness").is_empty());

        config.approved_tools.insert("count.js".into(), first.hash);
        assert_eq!(given(dir.path(), &config, "/harness").len(), 1);
        assert!(given(dir.path(), &config, "/other").is_empty());

        fs::write(&file, format!("{COUNT}\n// one more line")).unwrap();
        assert_eq!(list(dir.path(), &config)[0].trust, Trust::Changed);
        assert!(given(dir.path(), &config, "/harness").is_empty());
    }

    #[test]
    fn an_agent_is_told_the_tools_and_uses_them() {
        let dir = tempfile::tempdir().unwrap();

        fs::write(dir.path().join("a.txt"), "1\n2").unwrap();

        let say = |message: Value| answer(&message, || vec![tool(COUNT)], || around(dir.path()));
        let hello = say(json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": { "protocolVersion": "2025-06-18" },
        }))
        .unwrap();

        assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(
            say(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })),
            None
        );

        let listed = say(json!({ "id": 2, "method": "tools/list" })).unwrap();
        let first = &listed["result"]["tools"][0];

        assert_eq!(first["name"], "count");
        assert_eq!(first["inputSchema"]["required"], json!(["path"]));
        assert_eq!(first["inputSchema"]["properties"]["times"], json!({ "type": "integer" }));

        let used = say(json!({
            "id": 3, "method": "tools/call",
            "params": { "name": "count", "arguments": { "path": "a.txt" } },
        }))
        .unwrap();

        assert_eq!(used["result"]["isError"], false);
        assert!(used["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("\"lines\": 2"));

        let unknown =
            say(json!({ "id": 4, "method": "tools/call", "params": { "name": "x" } })).unwrap();

        assert_eq!(unknown["error"]["code"], -32602);
        assert_eq!(
            say(json!({ "id": 5, "method": "resources/list" })).unwrap()["error"]["code"],
            -32601
        );
    }

    #[test]
    fn a_new_tool_starts_from_one_that_works() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("tools");

        fs::write(dir.path().join("a.txt"), "1\n2").unwrap();
        assert!(create(&folder, "Bad name").is_err());
        create(&folder, "lines").unwrap();
        assert!(create(&folder, "lines").unwrap_err().contains("already"));

        let made = list(&folder, &AgentsConfig::default()).remove(0);

        assert_eq!(made.error, "");
        assert_eq!(
            call(&made, &json!({ "path": "a.txt" }), around(dir.path())).output,
            "a.txt has 2 lines"
        );
    }
}
