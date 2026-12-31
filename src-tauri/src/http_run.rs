//! Runs a request of a `.http` file: first what it depends on, then its script, the
//! request itself, what it keeps of its answer, and the script that goes after. The app
//! and `vektora http run` do the same thing, here.
//!
//! What a run leaves (a token, a value a script set, an answer others read) lasts as
//! long as its `Session`: the app, or one run of the program of the console. Each
//! environment has its own: a token of one is never sent as the token of another.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::Serialize;
use serde_json::Value;

use crate::broker::{self, placeholders, redact, secret_name, Request, Response};
use crate::config::{CookiesConfig, HttpConfig};
use crate::http_auth::oauth;
use crate::http_cookies::{self, Jar};
use crate::http_file::{Auth, FileRequest, HttpFile, Save};
use crate::http_net::{Networks, Way};
use crate::http_script::{self, Input, ScriptRequest, ScriptResponse, Test};
use crate::live;
use crate::vault::{is_host_pattern, is_name, Secret, SecretSource, Vault, MIN_VALUE};

/// What is said when a request has something to do with an answer that never ends.
const NO_ANSWER: &str =
    "the script after the answer and the values it keeps are not run: it stays open";

/// What is said of a connection to a site whose certificate is not looked at.
const UNCHECKED: &str = "the certificate of the site was not checked: the settings say so";

/// How deep a variable may name others.
const DEPTH: usize = 10;

/// What is taken off the life an answer says a token has, for it not to end on the way.
const MARGIN: u64 = 30;

/// An answer kept for the requests that depend on it.
#[derive(Debug, Clone)]
struct Kept {
    /// What was asked: when it is written otherwise, it is asked again.
    mark: u64,
    until: Option<Instant>,
    response: Response,
}

/// What the runs of one environment left.
#[derive(Debug, Clone, Default)]
struct Space {
    secrets: BTreeMap<String, (Secret, String)>,
    /// What scripts and `@save` gave; nothing for a variable a script took away.
    variables: BTreeMap<String, Option<String>>,
    /// By the file and the name of the request.
    answers: HashMap<(String, String), Kept>,
}

/// What the runs left, by environment.
#[derive(Debug, Default)]
pub struct Session {
    spaces: HashMap<String, Space>,
    jars: HashMap<String, Arc<Jar>>,
    networks: Arc<Networks>,
    /// Whether the cookies are kept in the store of the system.
    keeps: bool,
}

/// What may be known of what the runs of an environment left.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub secrets: Vec<Secret>,
    pub variables: BTreeMap<String, String>,
}

impl Session {
    /// The one of the app, whose settings say whether the cookies are there the next time.
    pub fn of_app(config: &CookiesConfig) -> Self {
        Self {
            keeps: config.keep,
            ..Self::default()
        }
    }

    /// The network of the settings, and who has the last one that was read.
    pub fn networks(&self) -> Arc<Networks> {
        self.networks.clone()
    }

    /// The cookies of an environment.
    pub fn jar(&mut self, vault: &Vault, environment: &str) -> Arc<Jar> {
        let is_kept = self.keeps;

        self.jars
            .entry(environment.to_string())
            .or_insert_with(|| {
                Arc::new(if is_kept {
                    Jar::kept(vault, environment)
                } else {
                    Jar::default()
                })
            })
            .clone()
    }

    /// Keeps the cookies of an environment, when the settings say so.
    pub fn keep_jar(&self, vault: &Vault, environment: &str) -> Result<(), crate::error::AppError> {
        match self.jars.get(environment) {
            Some(jar) if self.keeps => jar.keep(vault, environment),
            _ => Ok(()),
        }
    }

    /// Follows the settings when they change: what is no longer kept leaves the store of
    /// the system, and so does what was of an environment that is not there any more.
    pub fn follow(
        &mut self,
        before: &HttpConfig,
        now: &HttpConfig,
        vault: &Vault,
    ) -> Result<(), String> {
        fn names(http: &HttpConfig) -> impl Iterator<Item = &str> {
            // with no environment there is one with no name
            http.environments
                .iter()
                .map(|one| one.name.as_str())
                .chain([""])
        }
        fn tokens(http: &HttpConfig) -> HashSet<(&str, &str)> {
            let own = http.environments.iter().flat_map(|one| {
                one.auth.iter().map(|auth| (one.name.as_str(), auth.name.as_str()))
            });
            let shared = names(http)
                .flat_map(|name| http.auth.iter().map(move |auth| (name, auth.name.as_str())));

            own.chain(shared).collect()
        }

        let mut failed = Ok(());
        let mut tell = |done: Result<(), String>| {
            if done.is_err() {
                failed = done;
            }
        };
        let known: HashSet<&str> = names(now).collect();

        self.keeps = now.cookies.keep;
        for name in names(before) {
            if !known.contains(name) {
                self.jars.remove(name);
            }
            if before.cookies.keep && (!now.cookies.keep || !known.contains(name)) {
                tell(vault.forget_long(http_cookies::KEPT, name).map_err(Into::into));
            }
        }
        if now.cookies.keep && !before.cookies.keep {
            for (name, jar) in &self.jars {
                jar.touch();
                tell(jar.keep(vault, name).map_err(Into::into));
            }
        }
        for (environment, name) in tokens(before).difference(&tokens(now)) {
            tell(oauth::forget(vault, environment, name));
        }

        failed
    }

    /// What there is of an environment, with no value of a secret.
    pub fn info(&self, environment: &str) -> SessionInfo {
        self.spaces
            .get(environment)
            .map(|space| SessionInfo {
                secrets: space
                    .secrets
                    .values()
                    .map(|(secret, _)| secret.clone())
                    .collect(),
                variables: space
                    .variables
                    .iter()
                    .filter_map(|(name, value)| Some((name.clone(), value.clone()?)))
                    .collect(),
            })
            .unwrap_or_default()
    }

    /// The secrets the runs of an environment got, in every way they may come back, each
    /// with what is written in its place. The longest first.
    pub(crate) fn hidden(&self, environment: &str) -> Vec<(String, String)> {
        let mut hidden = self
            .spaces
            .get(environment)
            .map(|space| {
                space
                    .secrets
                    .iter()
                    .flat_map(|(name, (_, value))| broker::disguises(name, value))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        broker::longest_first(&mut hidden);

        hidden
    }

    /// Forgets what the runs of an environment left. Its cookies are apart.
    pub fn forget(&mut self, environment: &str) {
        self.spaces.remove(environment);
    }
}

/// The secrets of the person and, over them, the ones the runs got.
#[derive(Clone)]
struct Secrets {
    vault: Arc<Vault>,
    got: BTreeMap<String, (Secret, String)>,
}

impl SecretSource for Secrets {
    fn value(&self, name: &str) -> Result<(Secret, String), crate::error::AppError> {
        match self.got.get(name) {
            Some(held) => Ok(held.clone()),
            None => self.vault.value(name),
        }
    }

    fn hidden(&self) -> Vec<(String, String)> {
        self.got
            .iter()
            .flat_map(|(name, (_, value))| broker::disguises(name, value))
            .collect()
    }
}

/// What to run.
#[derive(Debug, Clone, Default)]
pub struct Call {
    /// What tells the file from others.
    pub file: String,
    /// The folder of the file: what `< file` is read from.
    pub folder: Option<PathBuf>,
    /// The place of the request among the ones of the file.
    pub index: usize,
    /// The environment; the active one when not given.
    pub environment: Option<String>,
    /// Values over any other.
    pub variables: BTreeMap<String, String>,
    /// Whether what it depends on is asked again, even with its answer still good.
    pub fresh: bool,
}

/// A request as it was sent, with the secrets taken out.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sent {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
}

/// How a request of a run went.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub name: String,
    pub index: usize,
    /// Whether it was not sent: the answer it had is still good.
    pub reused: bool,
    pub sent: Option<Sent>,
    pub response: Option<Response>,
    /// Why it did not reach its end.
    pub error: Option<String>,
    /// The same, as a trouble the interface has words for: with its code.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<crate::error::AppError>,
    pub tests: Vec<Test>,
    pub logs: Vec<String>,
    /// The names it kept something under.
    pub saved: Vec<String>,
    /// The token of OAuth 2 the person has to log in for, when it was not sent for that.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub needs_login: Option<String>,
    /// Whether a connection that stays open went to a site whose certificate is not
    /// checked: it has no answer to say it in.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_insecure: bool,
}

impl Step {
    /// Says why it did not reach its end: the words, and the trouble they are of.
    pub fn fail(&mut self, error: crate::error::AppError) {
        self.error = Some(error.detail.clone());
        self.problem = (error.code != crate::error::OTHER).then_some(error);
    }

    /// Takes the values of the cookies out of what is told apart from the answer.
    fn hide_cookies(&mut self, hidden: &[(String, String)]) {
        let clean = |text: &mut String| *text = redact(text, hidden).0;

        self.logs.iter_mut().for_each(clean);
        self.error.iter_mut().for_each(clean);
        // the same words, as the interface is given them with their code
        if let Some(problem) = &mut self.problem {
            clean(&mut problem.detail);
            problem.args.values_mut().for_each(clean);
        }
        // the same words, as the interface is given them with their code
        for test in &mut self.tests {
            clean(&mut test.name);
            clean(&mut test.error);
        }
    }

    fn hide(&mut self, hidden: &[(String, String)]) {
        let clean = |text: &mut String| {
            let (hidden, count) = redact(text, hidden);

            *text = hidden;

            count
        };

        if let Some(response) = &mut self.response {
            let mut count = clean(&mut response.body);

            for (_, value) in &mut response.headers {
                count += clean(value);
            }
            response.redacted += count;
            if count > 0 {
                response.image = None;
            }
        }
        for test in &mut self.tests {
            clean(&mut test.name);
            clean(&mut test.error);
        }
        self.logs.iter_mut().for_each(|log| {
            clean(log);
        });
        if let Some(error) = &mut self.error {
            clean(error);
        }
        // the same words, as the interface is given them with their code
        if let Some(problem) = &mut self.problem {
            clean(&mut problem.detail);
            for value in problem.args.values_mut() {
                clean(value);
            }
        }
        if let Some(sent) = &mut self.sent {
            clean(&mut sent.url);
            for (_, value) in &mut sent.headers {
                clean(value);
            }
        }
    }

    /// Whether what depends on it may go on.
    fn is_good(&self) -> bool {
        self.error.is_none()
            && self
                .response
                .as_ref()
                .is_some_and(|response| response.status < 400)
    }
}

/// The request of a file another names: by its name, or by its title.
fn find(file: &HttpFile, name: &str) -> Option<usize> {
    file.requests
        .iter()
        .position(|request| request.id == name)
        .or_else(|| file.requests.iter().position(|request| request.name == name))
}

/// The request of a file to run by the name it was given.
pub fn find_request(file: &HttpFile, name: &str) -> Result<usize, crate::error::AppError> {
    find(file, name).ok_or_else(|| crate::error::AppError::new(
        "http.no_such_request",
        format!("there is no request called {name}"),
    )
    .with("name", name.to_string()))
}

/// `login.response.body.$.token` as the request it names and what it takes of it.
fn answer_reference(name: &str) -> Option<(&str, &str)> {
    name.split_once(".response.")
        .filter(|(_, rest)| rest.starts_with("body") || rest.starts_with("headers."))
}

/// The texts of a request that may name others.
fn texts(request: &FileRequest) -> impl Iterator<Item = &str> {
    [
        request.url.as_str(),
        request.body.as_deref().unwrap_or_default(),
    ]
    .into_iter()
    .chain(request.headers.iter().map(|(_, value)| value.as_str()))
    .chain(request.auth.iter().flat_map(Auth::texts))
}

/// What a request needs run before: what it says, and the requests whose answers it
/// reads.
fn needs(file: &HttpFile, index: usize) -> Result<Vec<usize>, String> {
    let request = &file.requests[index];
    let mut found = Vec::new();

    for name in &request.depends {
        found.push(find(file, name).ok_or_else(|| {
            format!("{} depends on {name}, which is not in the file", request.name)
        })?);
    }

    for text in texts(request).chain(file.variables.iter().map(|(_, value)| value.as_str())) {
        for (_, _, name) in placeholders(text) {
            let named = answer_reference(name).and_then(|(id, _)| find(file, id));

            // the variables of a file are for all its requests: also the one they read
            found.extend(named.filter(|other| *other != index));
        }
    }

    let mut seen = HashSet::new();

    found.retain(|other| seen.insert(*other));

    Ok(found)
}

/// The requests to run for one, in order, itself the last.
fn order(file: &HttpFile, index: usize) -> Result<Vec<usize>, String> {
    fn visit(
        file: &HttpFile,
        index: usize,
        path: &mut Vec<usize>,
        done: &mut Vec<usize>,
    ) -> Result<(), String> {
        if done.contains(&index) {
            return Ok(());
        }
        if let Some(start) = path.iter().position(|other| *other == index) {
            let names: Vec<&str> = path[start..]
                .iter()
                .chain([&index])
                .map(|other| file.requests[*other].name.as_str())
                .collect();

            return Err(format!(
                "these requests depend on each other: {}",
                names.join(" → ")
            ));
        }

        path.push(index);
        for other in needs(file, index)? {
            visit(file, other, path, done)?;
        }
        path.pop();
        done.push(index);

        Ok(())
    }

    let mut done = Vec::new();

    visit(file, index, &mut Vec::new(), &mut done)?;

    Ok(done)
}

/// What is at a path of a JSON value: `$.a.b[0]["c d"]`.
fn at_path<'a>(value: &'a Value, path: &str) -> Option<&'a Value> {
    let mut rest = path.trim().strip_prefix('$').unwrap_or(path.trim());
    let mut found = value;

    while !rest.is_empty() {
        if let Some(inside) = rest.strip_prefix('[') {
            let end = inside.find(']')?;
            let key = inside[..end].trim();

            rest = &inside[end + 1..];
            found = match key.trim_matches(['"', '\'']) {
                name if name.len() < key.len() => found.get(name)?,
                place => found.get(place.parse::<usize>().ok()?)?,
            };
        } else {
            let name = rest.strip_prefix('.').unwrap_or(rest);
            let end = name.find(['.', '[']).unwrap_or(name.len());

            if end == 0 {
                return None;
            }
            found = found.get(&name[..end])?;
            rest = &name[end..];
        }
    }

    Some(found)
}

fn as_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

/// What a request takes of an answer: `$.path` of its body, `body` whole, or
/// `headers.Name`.
fn pick(response: &Response, what: &str) -> Result<String, String> {
    let missing = || format!("the answer has no {what}");

    if let Some(name) = what.strip_prefix("headers.") {
        return response
            .headers
            .iter()
            .find(|(other, _)| other.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.clone())
            .ok_or_else(missing);
    }

    let path = what
        .strip_prefix("body")
        .map_or(what, |rest| rest.strip_prefix('.').unwrap_or(rest));

    if path.is_empty() || path == "*" {
        return Ok(response.body.clone());
    }

    let body: Value =
        serde_json::from_str(&response.body).map_err(|_| crate::error::AppError::new(
            "http.not_json",
            "the answer is not JSON",
        ))?;

    at_path(&body, path)
        .filter(|value| !value.is_null())
        .map(as_text)
        .ok_or_else(missing)
}

/// Numbers no two requests share: enough for an identifier, not for a key.
fn random() -> u64 {
    use std::hash::BuildHasher;

    std::collections::hash_map::RandomState::new().hash_one(std::time::SystemTime::now())
}

/// The values the names that start with `$` have: another each time.
pub(crate) fn dynamic(name: &str) -> Option<String> {
    let now = chrono::Utc::now();

    match name {
        "$guid" | "$uuid" | "$randomUUID" => {
            let (a, b) = (random(), random());

            Some(format!(
                "{:08x}-{:04x}-4{:03x}-{:04x}-{:012x}",
                a >> 32,
                (a >> 16) & 0xffff,
                a & 0xfff,
                ((b >> 48) & 0x3fff) | 0x8000,
                b & 0xffff_ffff_ffff
            ))
        }
        "$timestamp" => Some(now.timestamp().to_string()),
        "$isoTimestamp" => Some(now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)),
        "$randomInt" => Some((random() % 1000).to_string()),
        _ => None,
    }
}

/// Puts into each variable what the names in it stand for. What names itself, or
/// nothing there is, stays as it is written.
pub(crate) fn expand(variables: &mut BTreeMap<String, String>) {
    for _ in 0..DEPTH {
        let held = variables.clone();
        let mut has_changed = false;

        for (own, value) in variables.iter_mut() {
            if !value.contains("{{") {
                continue;
            }

            let filled = broker::fill(value, |name| {
                Ok(if name == own || secret_name(name).is_some() {
                    None
                } else {
                    held.get(name).cloned()
                })
            })
            .unwrap_or_default();

            has_changed |= filled != *value;
            *value = filled;
        }

        if !has_changed {
            break;
        }
    }
}

fn mark_of(request: &FileRequest, variables: &BTreeMap<String, String>) -> u64 {
    let mut hasher = DefaultHasher::new();

    request.hash(&mut hasher);
    variables.hash(&mut hasher);

    hasher.finish()
}

/// How long an answer is good for: what it says a token lasts, a little less.
fn good_until(response: &Response) -> Option<Instant> {
    let body: Value = serde_json::from_str(&response.body).ok()?;
    let seconds = match body.get("expires_in")? {
        Value::String(text) => text.parse().ok()?,
        other => other.as_u64()?,
    };

    Instant::now().checked_add(Duration::from_secs(seconds.saturating_sub(MARGIN)))
}

/// A run under way.
struct Runner<'a> {
    file: &'a HttpFile,
    call: &'a Call,
    /// The name of the environment what is left is kept under.
    environment: String,
    /// The values of the settings and of the file.
    given: BTreeMap<String, String>,
    /// What scripts set for this run only.
    local: BTreeMap<String, Option<String>>,
    vault: Arc<Vault>,
    session: &'a Mutex<Session>,
    http: &'a HttpConfig,
    /// How its requests leave this machine.
    way: Way,
    /// What takes the answer when it is a stream of events.
    streams: Option<&'a Streams<'a>>,
    /// The secrets its requests went with: a later answer may say one it was not asked with.
    used: Vec<(String, String)>,
}

/// What takes an answer that goes on for as long as the server wants, with the request it
/// is of: it is read apart, and the run ends without waiting for it.
pub struct Streams<'a> {
    /// What breaks the request by.
    pub closer: Arc<broker::Closer>,
    pub open: &'a Opens<'a>,
}

/// Takes a stream of events and what is left to read of it.
pub type Opens<'a> = dyn Fn(Response, Box<dyn std::io::Read + Send>, &broker::Prepared) -> Result<(), String>
    + Sync
    + 'a;

impl Runner<'_> {
    fn space<T>(&self, read: impl FnOnce(&mut Space) -> T) -> T {
        read(
            self.session
                .lock()
                .spaces
                .entry(self.environment.clone())
                .or_default(),
        )
    }

    fn secrets(&self) -> Secrets {
        Secrets {
            vault: self.vault.clone(),
            got: self.space(|space| space.secrets.clone()),
        }
    }

    /// What is taken out of all that is told: the secrets the runs got, and the ones the
    /// requests of this one went with.
    fn hidden(&self) -> Vec<(String, String)> {
        let mut hidden = self.secrets().hidden();

        hidden.extend(self.used.iter().cloned());
        broker::longest_first(&mut hidden);

        hidden
    }

    /// Every variable in use, the ones that weigh more over the others.
    fn variables(&self) -> BTreeMap<String, String> {
        let mut variables = self.given.clone();
        let session = self.space(|space| space.variables.clone());

        for (name, value) in session.into_iter().chain(self.local.clone()) {
            match value {
                Some(value) => variables.insert(name, value),
                None => variables.remove(&name),
            };
        }
        variables.extend(self.call.variables.clone());
        expand(&mut variables);

        variables
    }

    /// Adds to the variables what the answers of other requests give, and the values
    /// that are another each time, for the names that some text has.
    fn add_named(
        &self,
        request: &ScriptRequest,
        auth: Option<&Auth>,
        variables: &mut BTreeMap<String, String>,
    ) -> Result<(), crate::error::AppError> {
        let mut texts: Vec<String> = variables.values().cloned().collect();

        texts.extend(auth.iter().flat_map(|auth| auth.texts()).map(String::from));

        texts.push(request.url.clone());
        texts.extend(request.body.clone());
        texts.extend(request.headers.iter().map(|(_, value)| value.clone()));

        for text in &texts {
            for (_, _, name) in placeholders(text) {
                if variables.contains_key(name) {
                    continue;
                }
                if let Some(value) = dynamic(name) {
                    variables.insert(name.into(), value);

                    continue;
                }

                let Some((id, what)) = answer_reference(name) else {
                    continue;
                };
                let Some(index) = find(self.file, id) else {
                    return Err(crate::error::AppError::new(
                        "http.no_such_request",
                        format!("there is no request called {id}"),
                    )
                    .with("name", id.to_string()));
                };
                let key = self.key(index);
                let Some(value) = self.space(|space| {
                    space
                        .answers
                        .get(&key)
                        .map(|kept| pick(&kept.response, what))
                }) else {
                    // a variable of the file that this request may not even use
                    continue;
                };
                let value = value.map_err(|error| format!("{id}: {error}"))?;
                // out of its JSON it may be one that was not known by how it was written
                let value = redact(&value, &self.hidden()).0;

                if value.contains("[secret") {
                    return Err(format!(
                        "{name} is kept as a secret: name it {{{{secret:NAME}}}}"
                    ).into());
                }
                // an answer may not name a secret for it to be put in
                if value.contains("{{") {
                    return Err(crate::error::AppError::new(
                        "http.unfilled",
                        format!("{name} has {{{{ in it, and is not used"),
                    )
                    .with("name", name.to_string()));
                }
                variables.insert(name.into(), value);
            }
        }
        expand(variables);

        Ok(())
    }

    fn key(&self, index: usize) -> (String, String) {
        let request = &self.file.requests[index];
        let name = if request.id.is_empty() {
            &request.name
        } else {
            &request.id
        };

        (self.call.file.clone(), name.clone())
    }

    fn keep_secret(&self, name: &str, value: String, hosts: &[String]) -> Result<(), crate::error::AppError> {
        if !is_name(name) {
            return Err(format!(
                "`{name}` is not a name for a secret: capitals, digits and _, a letter first"
            ).into());
        }
        if hosts.is_empty() {
            return Err(crate::error::AppError::new(
                "http.needs_host",
                format!("{name} needs a host it may be sent to"),
            )
            .with("name", name.to_string()));
        }
        if let Some(host) = hosts.iter().find(|host| !is_host_pattern(host)) {
            return Err(crate::error::AppError::new(
                "secrets.bad_host",
                format!("`{host}` is not a host: write a name, or *.domain"),
            )
            .with("name", host.to_string()));
        }
        if value.chars().count() < MIN_VALUE {
            return Err(format!(
                "{name} is too short to be kept as a secret: {MIN_VALUE} characters at least"
            ).into());
        }

        self.space(|space| {
            space.secrets.insert(
                name.into(),
                (
                    Secret {
                        name: name.into(),
                        allowed_hosts: hosts.to_vec(),
                        ..Secret::default()
                    },
                    value,
                ),
            )
        });

        Ok(())
    }

    /// Keeps what a request says of its answer.
    fn save(&self, save: &Save, response: &Response) -> Result<(), crate::error::AppError> {
        let value = pick(response, &save.path)?;

        if save.is_secret {
            return self.keep_secret(&save.name, value, &save.hosts);
        }
        if value.contains("{{") {
            return Err(crate::error::AppError::new(
                "http.unfilled_kept",
                format!("{} has {{{{ in it, and is not kept", save.path),
            )
            .with("name", save.path.to_string()));
        }

        let value = redact(&value, &self.hidden()).0;

        self.space(|space| space.variables.insert(save.name.clone(), Some(value)));

        Ok(())
    }

    /// The way of a request: one may go with no cookies.
    fn way(&self, index: usize) -> Way {
        Way {
            network: self.way.network.clone(),
            cookies: self
                .way
                .cookies
                .clone()
                .filter(|_| !self.file.requests[index].no_cookies),
        }
    }

    /// Who a request says it is, and the secrets it may name. A token of OAuth 2 is one of
    /// them, renewed when it is needed.
    fn auth(
        &self,
        request: &FileRequest,
        asked: &ScriptRequest,
        variables: &BTreeMap<String, String>,
        step: &mut Step,
    ) -> Result<(Option<Auth>, Secrets), crate::error::AppError> {
        let mut secrets = self.secrets();
        let is_written = asked
            .headers
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case("authorization"));
        let Some(Auth::Oauth2 { name }) = &request.auth else {
            return Ok((request.auth.clone(), secrets));
        };

        // the broker says what is wrong with both, or takes the header
        if is_written {
            return Ok((request.auth.clone(), secrets));
        }

        let variables: HashMap<String, String> = variables.clone().into_iter().collect();
        let name = broker::fill_variables(name, &variables)?;
        let around = oauth::Around {
            vault: self.vault.clone(),
            network: self.way.network.clone(),
        };
        let token = oauth::Profile::of(self.http, &self.environment, &name)
            .map_err(|error| oauth::Failure::Other(error.into()))
            .and_then(|profile| oauth::token(&profile, &around))
            .map_err(|failure| {
                if matches!(failure, oauth::Failure::Login(_)) {
                    step.needs_login = Some(name.clone());
                }

                failure.text()
            })?;
        // for the broker it is a secret as any other: it goes to its hosts, over TLS
        let secret = format!(
            "OAUTH__{}",
            name.to_ascii_uppercase()
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                .take(40)
                .collect::<String>()
        );

        secrets.got.insert(
            secret.clone(),
            (
                Secret {
                    name: secret.clone(),
                    allowed_hosts: token.hosts,
                    ..Secret::default()
                },
                token.value,
            ),
        );

        Ok((
            Some(Auth::Bearer {
                token: format!("{{{{secret:{secret}}}}}"),
            }),
            secrets,
        ))
    }

    /// Runs a script of a request, and keeps what it leaves.
    fn script(
        &mut self,
        script: &str,
        request: &mut ScriptRequest,
        step: &mut Step,
    ) -> Result<(), crate::error::AppError> {
        let variables = self.variables();
        let secrets = self.secrets();
        let way = self.way(step.index);
        let input = Input {
            name: &step.name,
            environment_name: &self.environment,
            request: request.clone(),
            response: step.response.as_ref().map(for_script),
            variables: variables.clone(),
        };
        let send = move |asked: ScriptRequest| {
            broker::send(
                &Request {
                    method: asked.method,
                    url: asked.url,
                    headers: asked.headers,
                    body: asked.body,
                    variables: variables.clone().into_iter().collect(),
                    way: way.clone(),
                    ..Request::default()
                },
                &secrets,
            )
            .map_err(String::from)
            .map(|response| for_script(&response))
        };
        let left = http_script::run(script, &input, send)?;

        *request = left.request;
        step.tests.extend(left.tests);
        step.logs.extend(left.logs);
        self.local.extend(left.variables);
        step.saved.extend(
            left.environment
                .iter()
                .filter(|(_, value)| value.is_some())
                .map(|(name, _)| name.clone()),
        );
        self.space(|space| space.variables.extend(left.environment));

        for secret in left.secrets {
            self.keep_secret(&secret.name, secret.value, &secret.hosts)?;
            step.saved.push(secret.name);
        }

        left.error
            .map_or(Ok(()), |error| Err(crate::error::AppError::new(
                "http.script_failed",
                format!("the script failed: {error}"),
            )))
    }

    /// Reads a request that stays open into what it asks for, after its script.
    fn ask(&mut self, index: usize, step: &mut Step) -> Result<live::Ask, crate::error::AppError> {
        let request = &self.file.requests[index];
        let protocol = live::Protocol::of(&request.method)
            .ok_or_else(|| crate::error::AppError::new(
                "http.not_live",
                format!("{} is not one that stays open", request.name),
            )
            .with("name", request.name.to_string()))?;
        let mut asked = ScriptRequest {
            method: request.method.clone(),
            url: request.url.clone(),
            headers: request.headers.clone(),
            body: request.body.clone(),
        };

        if !request.before.is_empty() {
            self.script(&request.before, &mut asked, step)?;
        }

        let mut variables = self.variables();

        self.add_named(&asked, request.auth.as_ref(), &mut variables)?;

        let (auth, secrets) = self.auth(request, &asked, &variables, step)?;
        let mut ask = live::Ask::new(
            protocol,
            // who it says it is, with its token already there
            &FileRequest {
                auth,
                ..request.clone()
            },
            asked,
            variables.into_iter().collect(),
            Arc::new(secrets),
            self.call.folder.clone(),
            self.way(index),
        )?;

        self.used.extend(ask.prepared.hidden.iter().cloned());
        ask.prepared.hidden = self.hidden();

        let clean = |text: &str| redact(text, &ask.prepared.hidden).0;

        step.sent = Some(Sent {
            method: request.method.clone(),
            url: clean(&live::net::as_shown(protocol, &ask.prepared.url)),
            headers: ask
                .prepared
                .headers
                .iter()
                .map(|(name, value)| (name.clone(), clean(value)))
                .collect(),
        });
        // after it was told what goes: they are not told
        ask.put_cookies();
        if ask.prepared.is_insecure {
            step.is_insecure = true;
            step.logs.push(UNCHECKED.into());
        }
        if !request.after.is_empty() || !request.saves.is_empty() {
            step.logs.push(NO_ANSWER.into());
        }

        Ok(ask)
    }

    fn send(&mut self, index: usize, step: &mut Step) -> Result<(), crate::error::AppError> {
        let request = &self.file.requests[index];

        if request.is_live() {
            return Err(format!(
                "{} stays open: it is opened in the app, and nothing can wait for its answer",
                request.name
            ).into());
        }

        let mut asked = ScriptRequest {
            method: request.method.clone(),
            url: request.url.clone(),
            headers: request.headers.clone(),
            body: request.body.clone(),
        };

        if !request.before.is_empty() {
            self.script(&request.before, &mut asked, step)?;
        }

        let mut variables = self.variables();

        self.add_named(&asked, request.auth.as_ref(), &mut variables)?;

        let (auth, secrets) = self.auth(request, &asked, &variables, step)?;
        let prepared = broker::prepare(
            &Request {
                method: asked.method.clone(),
                url: asked.url.clone(),
                headers: asked.headers.clone(),
                body: asked.body.clone(),
                variables: variables.into_iter().collect(),
                timeout_ms: request.timeout_ms,
                follow: request.follow,
                files_from: self.call.folder.clone(),
                auth,
                is_auth_common: request.is_auth_common,
                port: None,
                way: self.way(index),
            },
            &secrets,
        )?;

        self.used.extend(prepared.hidden.iter().cloned());

        let clean = |text: &str| redact(text, &prepared.hidden).0;

        step.sent = Some(Sent {
            method: prepared.method.clone(),
            url: clean(&prepared.url),
            headers: prepared
                .headers
                .iter()
                .map(|(name, value)| (name.clone(), clean(value)))
                .collect(),
        });

        let streams = self.streams.filter(|_| index == self.call.index);
        let response = match streams {
            None => broker::deliver(&prepared)?,
            Some(streams) => match broker::exchange(&prepared, Some(&streams.closer))? {
                broker::Answer::Whole(response) => response,
                broker::Answer::Stream(response, body) => {
                    (streams.open)(response.clone(), body, &prepared)?;
                    step.response = Some(response);
                    if !request.after.is_empty() || !request.saves.is_empty() {
                        step.logs.push(NO_ANSWER.into());
                    }

                    return Ok(());
                }
            },
        };
        let is_good = response.status < 400;

        step.response = Some(response.clone());

        if is_good {
            for save in &request.saves {
                self.save(save, &response)?;
                step.saved.push(save.name.clone());
            }
            // what was just kept as a secret is out of what the script reads
            step.hide(&self.hidden());
        }

        if !request.after.is_empty() {
            self.script(&request.after, &mut asked, step)?;
        }

        Ok(())
    }

    /// Keeps the cookies the run left, when the settings say so. It does not make the run
    /// go wrong: it is told in the logs of the app.
    fn end<T>(&self, done: T) -> T {
        if let Err(error) = self
            .session
            .lock()
            .keep_jar(&self.vault, &self.environment)
        {
            eprintln!("vektora: {error}");
        }

        done
    }

    /// The answer a request had, when it is still good to depend on.
    fn reusable(&self, index: usize, mark: u64) -> Option<Response> {
        let key = self.key(index);

        self.space(|space| space.answers.get(&key).cloned())
            .filter(|kept| {
                kept.mark == mark && kept.until.is_none_or(|until| Instant::now() < until)
            })
            .map(|kept| kept.response)
    }

    fn step(&mut self, index: usize, mark: u64) -> Step {
        let mut step = Step {
            name: self.file.requests[index].name.clone(),
            index,
            ..Step::default()
        };

        if let Err(error) = self.send(index, &mut step) {
            step.fail(error);
        }

        let until = step.response.as_ref().and_then(good_until);

        step.hide(&self.hidden());
        if let Some(jar) = &self.way.cookies {
            step.hide_cookies(&jar.hidden());
        }

        let key = self.key(index);

        // only a good answer is one to depend on
        // nor is one with nothing in it yet
        let answer = step
            .response
            .clone()
            .filter(|answer| step.is_good() && !answer.is_stream);

        self.space(|space| match answer {
            Some(response) => {
                space.answers.insert(
                    key,
                    Kept {
                        mark,
                        until,
                        response,
                    },
                );
            }
            None => {
                space.answers.remove(&key);
            }
        });

        step
    }
}

fn for_script(response: &Response) -> ScriptResponse {
    ScriptResponse {
        code: response.status,
        headers: response.headers.clone(),
        body: response.body.clone(),
        response_time: response.elapsed_ms,
    }
}

/// Runs a request of a file and what it depends on. Gives how each went, the one that
/// was asked for the last; when one it depends on goes wrong, that is the last.
pub fn run(
    file: &HttpFile,
    call: &Call,
    http: &HttpConfig,
    vault: &Arc<Vault>,
    session: &Mutex<Session>,
    is_cancelled: &AtomicBool,
) -> Result<Vec<Step>, crate::error::AppError> {
    run_streaming(file, call, http, vault, session, is_cancelled, None)
}

/// Runs a request as `run` does. An answer that is a stream of events is left to who
/// follows it, when there is one.
pub fn run_streaming(
    file: &HttpFile,
    call: &Call,
    http: &HttpConfig,
    vault: &Arc<Vault>,
    session: &Mutex<Session>,
    is_cancelled: &AtomicBool,
    streams: Option<&Streams>,
) -> Result<Vec<Step>, crate::error::AppError> {
    let file = &file.inherited();
    let mut runner = start(file, call, http, vault, session)?;

    runner.streams = streams;
    let order = order(file, call.index)?;
    let done = walk(&mut runner, &order, is_cancelled).map(|(steps, _)| steps);

    runner.end(done)
}

/// Runs what a request that stays open depends on, and reads what it asks for. Gives how
/// each went, itself the last; and nothing to open when one of them went wrong.
pub fn prepare_live(
    file: &HttpFile,
    call: &Call,
    http: &HttpConfig,
    vault: &Arc<Vault>,
    session: &Mutex<Session>,
    is_cancelled: &AtomicBool,
) -> Result<(Vec<Step>, Option<live::Ask>), String> {
    let file = &file.inherited();
    let mut runner = start(file, call, http, vault, session)?;
    let mut order = order(file, call.index)?;

    order.retain(|index| *index != call.index);

    let done = walk(&mut runner, &order, is_cancelled);
    let (mut steps, is_good) = runner.end(done)?;

    if !is_good {
        return Ok((steps, None));
    }

    let mut step = Step {
        name: file.requests[call.index].name.clone(),
        index: call.index,
        ..Step::default()
    };
    let ask = match runner.ask(call.index, &mut step) {
        Ok(ask) => Some(ask),
        Err(error) => {
            step.fail(error);

            None
        }
    };

    step.hide(&runner.hidden());
    if let Some(jar) = &runner.way.cookies {
        step.hide_cookies(&jar.hidden());
    }
    steps.push(step);

    Ok((steps, ask))
}

/// What the runs of a request share, before any is made.
fn start<'a>(
    file: &'a HttpFile,
    call: &'a Call,
    http: &'a HttpConfig,
    vault: &Arc<Vault>,
    session: &'a Mutex<Session>,
) -> Result<Runner<'a>, crate::error::AppError> {
    if call.index >= file.requests.len() {
        return Err(crate::error::AppError::new(
            "http.request_gone",
            "there is no such request in the file",
        ));
    }

    let mut given = http.variables(call.environment.as_deref())?;

    given.extend(file.variables.iter().cloned());

    let environment = call
        .environment
        .clone()
        .unwrap_or_else(|| http.active_environment.clone());
    // the store of the system may take its time: nobody waits for it
    let networks = session.lock().networks();
    let network = networks.get(&http.network, vault);
    let cookies = http
        .cookies
        .enabled
        .then(|| session.lock().jar(vault, &environment));

    Ok(Runner {
        environment,
        http,
        file,
        call,
        given,
        local: BTreeMap::new(),
        vault: vault.clone(),
        session,
        way: Way { network, cookies },
        streams: None,
        used: Vec::new(),
    })
}

/// Runs some requests of a file in order, until one goes wrong. Says whether none did.
fn walk(
    runner: &mut Runner,
    order: &[usize],
    is_cancelled: &AtomicBool,
) -> Result<(Vec<Step>, bool), crate::error::AppError> {
    let (file, call) = (runner.file, runner.call);
    // an answer got with other values (another row of data) is not one to depend on
    let mut known = runner.given.clone();

    known.extend(call.variables.clone());

    let mut steps = Vec::new();
    let mut asked = HashSet::new();

    for &index in order {
        if is_cancelled.load(Ordering::Relaxed) {
            return Err(crate::error::AppError::new("cancelled", "it was cancelled"));
        }

        let is_target = index == call.index;
        let mark = mark_of(&file.requests[index], &known);
        // one is asked again when something it depends on was
        let is_stale = call.fresh
            || needs(file, index)?
                .iter()
                .any(|other| asked.contains(other));
        let reused = (!is_target && !is_stale)
            .then(|| runner.reusable(index, mark))
            .flatten();

        if let Some(response) = reused {
            steps.push(Step {
                name: file.requests[index].name.clone(),
                index,
                reused: true,
                response: Some(response),
                ..Step::default()
            });

            continue;
        }

        let step = runner.step(index, mark);
        let is_good = step.is_good();

        asked.insert(index);
        steps.push(step);

        if !is_good {
            return Ok((steps, false));
        }
    }

    Ok((steps, true))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::HttpEnvironment;
    use crate::http_file::parse;
    use crate::vault::MemoryStore;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use tempfile::TempDir;

    const TOKEN: &str = "fresh-token-0123456789";

    type Seen = Arc<Mutex<Vec<String>>>;

    /// A server that gives a token at `/token` and answers anything else with what it was
    /// asked. Keeps every request it got.
    fn server(expires: &'static str) -> (String, Seen) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let seen: Seen = Arc::default();
        let heard = seen.clone();

        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut head = String::new();
                let mut length = 0;

                loop {
                    let mut line = String::new();

                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = value.trim().parse().unwrap_or(0);
                    }
                    head.push_str(&line);
                }

                let mut body = vec![0; length];

                reader.read_exact(&mut body).ok();

                let whole = format!("{head}\n{}", String::from_utf8_lossy(&body));
                let (status, text) = if head.contains(" /token") {
                    (
                        "200 OK",
                        format!(r#"{{"access_token":"{TOKEN}","user":{{"ids":[4,5]}}{expires}}}"#),
                    )
                } else if head.contains(" /odd") {
                    ("200 OK", r#"{"key":"\u0063lient-secret-value"}"#.to_string())
                } else if head.contains(" /broken") {
                    ("401 Unauthorized", "{}".to_string())
                } else {
                    ("200 OK", serde_json::json!({ "asked": whole }).to_string())
                };

                heard.lock().push(whole);
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                    text.len()
                )
                .ok();
            }
        });

        (format!("http://{address}"), seen)
    }

    struct Bench {
        _dir: TempDir,
        vault: Arc<Vault>,
        http: HttpConfig,
        session: Mutex<Session>,
    }

    impl Bench {
        fn new(site: &str) -> Self {
            let dir = TempDir::new().unwrap();
            let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());

            vault
                .save(
                    Secret {
                        name: "CLIENT".into(),
                        allowed_hosts: vec!["127.0.0.1".into()],
                        ..Secret::default()
                    },
                    Some("client-secret-value"),
                )
                .unwrap();

            let environment = |name: &str| HttpEnvironment {
                name: name.into(),
                variables: BTreeMap::from([
                    ("site".into(), site.into()),
                    ("client".into(), "{{secret:CLIENT}}".into()),
                ]),
                ..Default::default()
            };

            Self {
                _dir: dir,
                vault: Arc::new(vault),
                http: HttpConfig {
                    environments: vec![environment("qa"), environment("prod")],
                    active_environment: "qa".into(),
                    variables: BTreeMap::from([
                        ("site".into(), "http://nowhere.invalid".into()),
                        ("base".into(), "{{site}}/api".into()),
                    ]),
                    ..Default::default()
                },
                session: Mutex::default(),
            }
        }

        fn run(
            &self,
            text: &str,
            name: &str,
            change: impl Fn(&mut Call),
        ) -> Result<Vec<Step>, crate::error::AppError> {
            let file = parse(text);
            let mut call = Call {
                file: "a.http".into(),
                index: find_request(&file, name)?,
                ..Call::default()
            };

            change(&mut call);

            run(
                &file,
                &call,
                &self.http,
                &self.vault,
                &self.session,
                &AtomicBool::new(false),
            )
        }
    }

    const CHAIN: &str = "### Log in
# @name login
# @save TOKEN = $.access_token secret 127.0.0.1
# @save second = $.user.ids[1]
POST {{site}}/token

key={{secret:CLIENT}}

### users
# @depends login
GET {{base}}/users/{{second}}
Authorization: Bearer {{secret:TOKEN}}
";

    fn count(seen: &Seen, path: &str) -> usize {
        seen.lock().iter().filter(|one| one.contains(path)).count()
    }

    #[test]
    fn a_request_uses_the_token_of_another_and_nobody_sees_it() {
        let (site, seen) = server("");
        let bench = Bench::new(&site);
        let steps = bench.run(CHAIN, "users", |_| {}).unwrap();

        assert_eq!(steps.len(), 2, "{steps:?}");
        assert!(steps.iter().all(|step| step.error.is_none()), "{steps:?}");
        assert_eq!(steps[0].saved, vec!["TOKEN", "second"]);
        // it was sent, to the place the environment says over the one of all of them
        assert!(seen.lock()[0].contains("key=client-secret-value"));
        assert!(seen.lock()[1].contains("GET /api/users/5"));
        assert!(seen.lock()[1].contains(&format!("Bearer {TOKEN}")));

        // and it is nowhere in what is told, nor in the answer it came from
        let told = serde_json::to_string(&steps).unwrap();

        assert!(!told.contains(TOKEN), "{told}");
        assert!(!told.contains("client-secret-value"), "{told}");
        assert!(told.contains("[secret:TOKEN]"));

        let info = bench.session.lock().info("qa");

        assert_eq!(info.secrets[0].name, "TOKEN");
        assert_eq!(info.variables["second"], "5");
    }

    #[test]
    fn what_it_depends_on_is_asked_once_while_it_is_good() {
        let (site, seen) = server("");
        let bench = Bench::new(&site);

        bench.run(CHAIN, "users", |_| {}).unwrap();

        let steps = bench.run(CHAIN, "users", |_| {}).unwrap();

        assert!(steps[0].reused);
        assert_eq!(count(&seen, "/token"), 1);

        // until it is asked again, it is written otherwise, or it is another environment
        bench.run(CHAIN, "users", |call| call.fresh = true).unwrap();
        assert_eq!(count(&seen, "/token"), 2);

        bench
            .run(&CHAIN.replace("key=", "other="), "users", |_| {})
            .unwrap();
        assert_eq!(count(&seen, "/token"), 3);

        bench
            .run(CHAIN, "users", |call| call.environment = Some("prod".into()))
            .unwrap();
        assert_eq!(count(&seen, "/token"), 4);

        bench.session.lock().forget("prod");
        assert_eq!(bench.session.lock().info("prod"), SessionInfo::default());
    }

    #[test]
    fn a_token_that_ended_is_asked_again() {
        let (site, seen) = server(r#","expires_in":20"#);
        let bench = Bench::new(&site);

        bench.run(CHAIN, "users", |_| {}).unwrap();
        bench.run(CHAIN, "users", |_| {}).unwrap();

        assert_eq!(count(&seen, "/token"), 2);
    }

    #[test]
    fn a_token_only_goes_where_it_was_said() {
        let (site, _) = server("");
        let bench = Bench::new(&site);
        let steps = bench
            .run(
                &CHAIN.replace("secret 127.0.0.1", "secret api.example.com"),
                "users",
                |_| {},
            )
            .unwrap();

        assert!(steps[1].error.as_ref().unwrap().contains("may not be sent"));
        assert!(steps[1].response.is_none());
    }

    #[test]
    fn it_stops_when_what_it_depends_on_goes_wrong() {
        let (site, seen) = server("");
        let bench = Bench::new(&site);
        let steps = bench
            .run(&CHAIN.replace("/token", "/broken"), "users", |_| {})
            .unwrap();

        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0].response.as_ref().unwrap().status, 401);
        assert_eq!(count(&seen, "/users"), 0);

        let error = bench
            .run(&CHAIN.replace("$.access_token", "$.nothing"), "users", |_| {})
            .unwrap()[0]
            .error
            .clone()
            .unwrap();

        assert!(error.contains("$.nothing"), "{error}");
    }

    #[test]
    fn requests_that_depend_on_each_other_are_told() {
        let bench = Bench::new("http://127.0.0.1:1");
        let error = bench
            .run(
                "### a\n# @depends b\nGET http://x\n### b\n# @depends a\nGET http://x\n",
                "a",
                |_| {},
            )
            .unwrap_err();

        assert!(error.detail.contains("a → b → a"), "{error}");
        assert!(bench
            .run("### a\n# @depends z\nGET http://x\n", "a", |_| {})
            .unwrap_err()
            .detail.contains('z'));
    }

    #[test]
    fn an_answer_is_read_by_its_name_with_no_script() {
        let (site, seen) = server("");
        let bench = Bench::new(&site);
        let text = "### one\n# @name one\nPOST {{site}}/token\n### two\nGET {{site}}/x/{{one.response.body.$.user.ids[0]}}/{{$guid}}\n";
        let steps = bench.run(text, "two", |_| {}).unwrap();

        assert_eq!(steps.len(), 2, "{steps:?}");
        assert!(seen.lock()[1].contains("GET /x/4/"));
    }

    #[test]
    fn scripts_go_before_and_after_and_see_no_secret() {
        let (site, seen) = server("");
        let bench = Bench::new(&site);
        let text = "### go
< {%
pm.variables.set('page', 3);
pm.request.headers.upsert('X-Key', '{{secret:CLIENT}}');
const login = await pm.sendRequest({ url: pm.variables.get('site') + '/token', method: 'POST' });
pm.secrets.set('GOT', login.json().access_token, { hosts: '127.0.0.1' });
pm.request.headers.upsert('Authorization', 'Bearer {{secret:GOT}}');
%}
GET {{site}}/list?page={{page}}

> {%
pm.environment.set('seen', pm.response.json().asked);
pm.test('ok', () => pm.expect(pm.response.code).to.equal(200));
console.log(pm.response.text());
%}
";
        let steps = bench.run(text, "go", |_| {}).unwrap();
        let told = serde_json::to_string(&steps).unwrap();

        assert_eq!(steps[0].error, None);
        assert!(steps[0].tests[0].passed);
        assert!(seen.lock()[1].contains("page=3"));
        assert!(seen.lock()[1].contains("client-secret-value"));
        assert!(seen.lock()[1].contains(TOKEN));
        assert!(!told.contains(TOKEN), "{told}");
        assert!(!told.contains("client-secret-value"), "{told}");

        let kept = bench.session.lock().info("qa").variables["seen"].clone();

        assert!(!kept.contains(TOKEN), "{kept}");
        assert!(!kept.contains("client-secret-value"), "{kept}");
    }

    #[test]
    fn a_variable_may_stand_for_a_secret() {
        let (site, seen) = server("");
        let bench = Bench::new(&site);
        let text = "### go\nPOST {{site}}/x\nX-Key: {{client}}\n\n{{client}}\n";
        let steps = bench.run(text, "go", |_| {}).unwrap();
        let told = serde_json::to_string(&steps).unwrap();

        assert_eq!(steps[0].error, None);
        assert_eq!(seen.lock()[0].matches("client-secret-value").count(), 2);
        assert!(!told.contains("client-secret-value"), "{told}");
    }

    #[test]
    fn a_secret_of_a_request_is_out_of_the_ones_after_it() {
        let (site, _) = server("");
        let bench = Bench::new(&site);
        let text = "### one\n# @name one\nGET {{site}}/x\nX-Key: {{client}}\n\n\
            ### go\n# @depends one\nGET {{site}}/y\nX-Said: client-secret-value\n";
        let steps = bench.run(text, "go", |_| {}).unwrap();
        let answer = steps[1].response.as_ref().unwrap();

        assert!(!answer.body.contains("client-secret-value"), "{}", answer.body);
        assert!(answer.redacted > 0);
    }

    #[test]
    fn a_secret_written_in_an_odd_way_is_no_variable() {
        let (site, _) = server("");
        let bench = Bench::new(&site);
        let text = "### go\n# @save KEPT = $.key\nGET {{site}}/odd\nX-Key: {{client}}\n";
        let steps = bench.run(text, "go", |_| {}).unwrap();
        let kept = bench.session.lock().info("qa").variables;

        assert_eq!(steps[0].error, None);
        assert_eq!(kept["KEPT"], "[secret:CLIENT]");
    }

    #[test]
    fn a_request_that_cannot_be_made_says_which_trouble_it_is() {
        let (site, _seen) = server("");
        let bench = Bench::new(&site);
        // nothing listens there
        let steps = bench
            .run("### go\nGET http://127.0.0.1:9/x\n", "go", |_| {})
            .unwrap();
        let problem = steps[0].problem.as_ref().expect("a problem with a code");

        assert_eq!(problem.code, "http.no_request");
        assert_eq!(steps[0].error.as_deref(), Some(problem.detail.as_str()));
    }

    #[test]
    fn a_script_that_fails_before_sends_nothing() {
        let (site, seen) = server("");
        let bench = Bench::new(&site);
        let steps = bench
            .run("### go\n< {% throw new Error('no') %}\nGET {{site}}/x\n", "go", |_| {})
            .unwrap();

        assert_eq!(
            steps[0].error.as_deref(),
            Some("the script failed: no")
        );
        // the interface has words for it, and the words of the script stay under them
        assert_eq!(
            steps[0].problem.as_ref().map(|problem| problem.code),
            Some("http.script_failed")
        );
        assert!(seen.lock().is_empty());
    }

    #[test]
    fn paths_reach_into_an_answer() {
        let value = serde_json::json!({ "a": [{ "b c": 1 }], "d": { "e": "x" } });

        assert_eq!(at_path(&value, "$.a[0][\"b c\"]"), Some(&1.into()));
        assert_eq!(at_path(&value, "$.d.e"), Some(&"x".into()));
        assert_eq!(at_path(&value, "d['e']"), Some(&"x".into()));
        assert_eq!(at_path(&value, "$"), Some(&value));
        assert_eq!(at_path(&value, "$.a[7]"), None);
        assert_eq!(at_path(&value, "$..a"), None);
    }

    #[test]
    fn values_that_change_look_as_they_should() {
        let guid = dynamic("$guid").unwrap();

        assert_eq!(guid.len(), 36);
        assert_eq!(guid.as_bytes()[14], b'4');
        assert_ne!(guid, dynamic("$guid").unwrap());
        assert_eq!(dynamic("$nothing"), None);
    }

    /// A file whose requests have something in common, read and run on this machine.
    #[test]
    fn what_a_file_says_for_all_goes_with_each() {
        let (site, seen) = server("");
        let bench = Bench::new(&site);
        let text = "# @common-header X-Tenant: {{tenant}}
# @common-auth bearer {{login.response.body.$.user.ids[0]}}
@tenant = north

### login
# @name login
# @auth none
# @without x-tenant
POST {{site}}/token

### all of it
GET {{site}}/a

### its own
# @auth basic ana {{secret:CLIENT}}
GET {{site}}/b
X-Tenant: south
";
        let steps = bench.run(text, "all of it", |_| {}).unwrap();

        assert!(steps.iter().all(Step::is_good), "{steps:?}");
        {
            let seen = seen.lock();
            let has = |index: usize, text: &str| {
                seen[index].to_lowercase().contains(&text.to_lowercase())
            };

            assert!(!has(0, "authorization") && !has(0, "x-tenant"));
            assert!(has(1, "authorization: Bearer 4") && has(1, "x-tenant: north"));
        }

        // what is sent is told as it went
        let sent = steps[1].sent.as_ref().unwrap();

        assert!(sent.headers.contains(&("X-Tenant".into(), "north".into())));

        let steps = bench.run(text, "its own", |_| {}).unwrap();
        let last = seen.lock().last().unwrap().to_lowercase();

        assert!(last.contains("authorization: basic") && last.contains("x-tenant: south"));
        assert!(!last.contains("north"));
        assert!(steps.last().unwrap().sent.as_ref().unwrap().headers.contains(&(
            "Authorization".into(),
            "Basic [secret]".into()
        )));

        let steps = bench
            .run("# @auth magic\nGET {{site}}/a", "GET {{site}}/a", |_| {})
            .unwrap();

        assert!(steps[0].error.as_ref().unwrap().contains("not understood"));
    }

    #[test]
    fn the_cookies_are_of_their_environment_and_nobody_is_told_of_them() {
        use crate::http_net::bench::{reply, site};

        let (port, seen) = site(|asked| {
            let sent = asked.header("cookie").unwrap_or("none").to_string();

            reply("200 OK", &[("Set-Cookie", "id=a-long-value-of-a-cookie; Path=/")], &sent)
        });
        let bench = Bench::new(&format!("http://127.0.0.1:{port}"));
        let text = "### a
GET {{site}}/a

> {% console.log(pm.response.text()); pm.test(pm.response.text(), () => { throw new Error('x'); }); %}

### b
# @no-cookie-jar
GET {{site}}/b

### c
GET {{site}}/c

> {% throw new Error(pm.response.text()); %}
";
        let run = |name: &str, environment: &str| {
            bench
                .run(text, name, |call| call.environment = Some(environment.into()))
                .unwrap()
                .remove(0)
        };

        run("a", "qa");

        let step = run("a", "qa");

        assert_eq!(step.response.as_ref().unwrap().cookies_sent, ["id"]);
        assert_eq!(step.logs, ["id=[cookie:id]"]);
        assert_eq!(step.tests[0].name, "id=[cookie:id]");

        // what a script throws is told with its code too, and the cookie is in neither
        let thrown = run("c", "qa");
        let told = serde_json::to_string(&thrown.problem).unwrap();

        assert_eq!(thrown.problem.as_ref().unwrap().code, "http.script_failed");
        assert!(thrown.error.as_ref().unwrap().contains("[cookie:id]"), "{told}");
        assert!(!told.contains("a-long-value-of-a-cookie"), "{told}");

        assert_eq!(run("b", "qa").response.unwrap().body, "none");
        assert_eq!(run("a", "prod").response.unwrap().body, "none");
        assert_eq!(seen.lock().len(), 5);
        // the store has nothing of them until it is asked for
        assert_eq!(bench.vault.read_long(http_cookies::KEPT, "qa").unwrap(), None);
    }

    #[test]
    fn what_is_kept_follows_the_settings() {
        let bench = Bench::new("http://x");
        let mut kept = bench.http.clone();
        let mut session = Session::default();
        let url = url::Url::parse("https://a.example.com/").unwrap();
        let count = |environment: &str| Jar::kept(&bench.vault, environment).list().len();

        kept.cookies.keep = true;
        for environment in ["qa", "prod"] {
            session.jar(&bench.vault, environment).take(&url, "a=1");
            session.keep_jar(&bench.vault, environment).unwrap();
        }
        assert_eq!(count("qa"), 0);

        // what there was already is kept from then on
        session.follow(&bench.http, &kept, &bench.vault).unwrap();
        assert_eq!((count("qa"), count("prod")), (1, 1));

        let mut again = Session::of_app(&kept.cookies);

        assert_eq!(again.jar(&bench.vault, "qa").list().len(), 1);

        let mut fewer = kept.clone();

        fewer.environments.truncate(1);
        session.follow(&kept, &fewer, &bench.vault).unwrap();
        assert_eq!((count("qa"), count("prod")), (1, 0));

        session.follow(&fewer, &bench.http, &bench.vault).unwrap();
        assert_eq!(count("qa"), 0);
    }

    #[test]
    fn a_token_of_oauth_goes_with_the_request_once_somebody_logs_in() {
        use crate::config::OauthConfig;
        use crate::http_net::bench::{reply, site};

        let (port, seen) = site(|asked| {
            if asked.path() == "/token" {
                reply("200 OK", &[], r#"{"access_token":"the-access-token","expires_in":900}"#)
            } else {
                reply("200 OK", &[], &asked.head)
            }
        });
        let mut bench = Bench::new(&format!("http://127.0.0.1:{port}"));

        bench.http.auth = vec![OauthConfig {
            name: "main one".into(),
            grant: "clientCredentials".into(),
            token_url: "{{site}}/token".into(),
            client_id: "me".into(),
            client_secret: "{{secret:CLIENT}}".into(),
            hosts: vec!["127.0.0.1".into()],
            ..OauthConfig::default()
        }];

        let text = "# @common-auth oauth2 main one\n### a\nGET {{site}}/a\n";
        let step = bench.run(text, "a", |_| {}).unwrap().remove(0);

        assert_eq!(step.needs_login.as_deref(), Some("main one"));
        assert!(step.sent.is_none() && seen.lock().is_empty());

        let around = oauth::Around {
            vault: bench.vault.clone(),
            network: Arc::default(),
        };

        oauth::login(
            &oauth::Profile::of(&bench.http, "qa", "main one").unwrap(),
            &around,
            &oauth::Asking {
                open: &|_| Ok(()),
                tell: &|_| {},
                language: "en",
                is_cancelled: &AtomicBool::new(false),
                patience: Duration::from_secs(5),
            },
        )
        .unwrap();

        let step = bench.run(text, "a", |_| {}).unwrap().remove(0);
        let told = serde_json::to_string(&step).unwrap();

        assert!(seen.lock()[1].head.contains("Bearer the-access-token"));
        assert!(!told.contains("the-access-token"), "{told}");
        assert!(told.contains("Bearer [secret:OAUTH__MAIN_ONE]"), "{told}");

        // of another environment it is another
        let step = bench
            .run(text, "a", |call| call.environment = Some("prod".into()))
            .unwrap()
            .remove(0);

        assert!(step.needs_login.is_some());

        // it does not go to a host it is not for
        bench.http.auth[0].hosts = vec!["api.example.com".into()];
        assert!(bench.run(text, "a", |_| {}).unwrap()[0].needs_login.is_some());
    }
}
