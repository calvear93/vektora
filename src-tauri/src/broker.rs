//! HTTP requests made for a person or an agent, with secrets put in on the way out
//! and taken out of the answer: who asks names a secret (`{{secret:NAME}}`) and never
//! holds its value.
//!
//! A secret goes only to a host it is allowed for, only over TLS (or to this machine).
//! A redirection is followed only when it is asked for, and what is secret stays behind
//! when it leads to another place: an answer cannot carry a secret elsewhere.

use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use url::Url;

use crate::http_auth::{aws, digest, Signer};
use crate::http_cookies::Jar;
use crate::http_file::Auth;
use crate::http_net::proxy::Proxy;
use crate::http_net::wire::{Clock, Names, Timings, Wire};
use crate::http_net::Way;
use crate::vault::{host_allowed, is_name, SecretSource};

/// The most of an answer that is read.
const MAX_BODY: u64 = 5 * 1024 * 1024;

/// How long a request may take, when it does not say.
const TIMEOUT: Duration = Duration::from_secs(60);

/// The longest a request may ask to take.
const MAX_TIMEOUT: Duration = Duration::from_secs(600);

/// How many redirections are followed.
const MAX_HOPS: usize = 10;

/// The most that is read of an answer that only asks who is there.
const MAX_ASKED: u64 = 64 * 1024;

/// The most of a file that is sent.
const MAX_FILE: u64 = 50 * 1024 * 1024;

/// What stands for a secret while the address is looked at: letters no address needs.
const MARK: &str = "vektora0secret0mark";

const METHODS: [&str; 7] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/// A request, as it is written: with the names of variables and secrets in it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Request {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    /// What `{{name}}` stands for. Not secret.
    pub variables: HashMap<String, String>,
    /// How long it may take; the usual when not given.
    pub timeout_ms: Option<u64>,
    /// Whether a redirection is followed.
    pub follow: bool,
    /// The folder the lines `< file` of the body are read from. Without it they are
    /// text as any other. Said by who read the request, never by a page.
    #[serde(skip)]
    pub files_from: Option<PathBuf>,
    /// Who it says it is, when it is not with a header.
    #[serde(skip)]
    pub auth: Option<Auth>,
    /// Whether that is what its file says for all: a header of its own weighs more.
    #[serde(skip)]
    pub is_auth_common: bool,
    /// The port it goes to, when it is not told by its address as one of http.
    #[serde(skip)]
    pub port: Option<u16>,
    /// How it leaves this machine.
    #[serde(skip)]
    pub way: Way,
}

/// The answer to a request, with the secrets taken out.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
    /// Whether the answer was longer than what is given of it.
    pub truncated: bool,
    /// How many times a secret was taken out of the answer.
    pub redacted: usize,
    pub elapsed_ms: u64,
    /// How long it took until the answer began.
    pub first_byte_ms: u64,
    /// How many bytes the body has, of what was read.
    pub size: usize,
    /// The body of a picture, as base64: as text it would be lost.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// Where it was redirected to, when it was.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub redirects: Vec<String>,
    /// Whether it is a stream of events, told apart as they come: its body is empty.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_stream: bool,
    /// How long each stage of it took.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timings: Option<Timings>,
    /// Whether the certificate of the site was not looked at.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_insecure: bool,
    /// The names of the cookies of the jar it was asked with.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub cookies_sent: Vec<String>,
}

/// A request ready to be sent, and what has to be taken out of its answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prepared {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    pub timeout: Duration,
    pub follow: bool,
    /// Each text to take out of the answer, with what is written in its place. The
    /// longest first.
    pub hidden: Vec<(String, String)>,
    /// What signs it when it goes.
    pub signer: Option<Signer>,
    /// Whether the certificate of the site is not looked at: nothing secret goes there.
    pub is_insecure: bool,
    pub way: Way,
}

/// The names between `{{` and `}}` of a text, each with where it is.
pub(crate) fn placeholders(text: &str) -> Vec<(usize, usize, &str)> {
    let mut found = Vec::new();
    let mut from = 0;

    while let Some(start) = text[from..].find("{{").map(|at| at + from) {
        let Some(end) = text[start..].find("}}").map(|at| at + start) else {
            break;
        };

        found.push((start, end + 2, text[start + 2..end].trim()));
        from = end + 2;
    }

    found
}

/// Puts what each name stands for in a text, in one pass: what is put in is not read
/// again. `resolve` gives nothing for a name that is left as it is.
pub(crate) fn fill(
    text: &str,
    mut resolve: impl FnMut(&str) -> Result<Option<String>, crate::error::AppError>,
) -> Result<String, crate::error::AppError> {
    let mut out = String::with_capacity(text.len());
    let mut from = 0;

    for (start, end, name) in placeholders(text) {
        out.push_str(&text[from..start]);

        match resolve(name)? {
            Some(value) => out.push_str(&value),
            None => out.push_str(&text[start..end]),
        }
        from = end;
    }

    out.push_str(&text[from..]);

    Ok(out)
}

pub(crate) fn secret_name(placeholder: &str) -> Option<&str> {
    placeholder.strip_prefix("secret:").map(str::trim)
}

/// The variables of a text, put in. A secret is left for later.
pub(crate) fn fill_variables(
    text: &str,
    variables: &HashMap<String, String>,
) -> Result<String, crate::error::AppError> {
    fill(text, |name| {
        if secret_name(name).is_some() {
            return Ok(None);
        }

        variables
            .get(name)
            .cloned()
            .map(Some)
            .ok_or_else(|| crate::error::AppError::new(
                "http.no_variable",
                format!("there is no variable called {name}"),
            )
            .with("name", name.to_string()))
    })
}

/// The secrets a text names.
fn secrets_of(text: &str) -> Vec<String> {
    placeholders(text)
        .into_iter()
        .filter_map(|(_, _, name)| secret_name(name).map(String::from))
        .collect()
}

fn fill_secrets(text: &str, values: &BTreeMap<String, String>) -> Result<String, crate::error::AppError> {
    fill(text, |name| {
        Ok(secret_name(name).and_then(|secret| values.get(secret).cloned()))
    })
}

/// Whether a host is this machine.
pub(crate) fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(name)) => name.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(address)) => address.is_loopback(),
        Some(url::Host::Ipv6(address)) => address.is_loopback(),
        None => false,
    }
}

/// Whether what is secret may go to a place.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Safety {
    Safe,
    /// It is not over TLS, nor to this machine.
    Plain,
    /// Its certificate is not looked at: it may be anybody.
    Unchecked,
}

impl Safety {
    fn of(url: &Url, is_insecure: bool) -> Self {
        if is_insecure {
            Self::Unchecked
        } else if url.scheme() == "https" || is_loopback(url) {
            Self::Safe
        } else {
            Self::Plain
        }
    }

    /// Says why a secret does not go to a host.
    fn check(self, host: &str) -> Result<(), crate::error::AppError> {
        match self {
            Self::Safe => Ok(()),
            Self::Plain => Err(format!(
                "a secret is not sent to {host} without TLS: use https"
            ).into()),
            Self::Unchecked => Err(unchecked(host).into()),
        }
    }
}

/// What is said when something secret would go to who may be anybody.
pub(crate) fn unchecked(host: &str) -> String {
    format!(
        "no secret, token or cookie is sent to {host}: its certificate is not checked, by the settings"
    )
}

/// What the secrets of some names are worth, once it is sure that each may go to a host.
/// With them, what is to be taken out of what comes back.
fn values_for(
    mut names: Vec<String>,
    host: &str,
    safety: Safety,
    vault: &dyn SecretSource,
) -> Result<Values, crate::error::AppError> {
    names.sort();
    names.dedup();

    if !names.is_empty() {
        safety.check(host)?;
    }

    let mut values = BTreeMap::new();
    let mut hidden = Vec::new();

    for name in names {
        if !is_name(&name) {
            return Err(crate::error::AppError::new(
                "http.bad_secret_name",
                format!("`{name}` is not the name of a secret"),
            )
            .with("name", name.to_string()));
        }

        let (secret, value) = vault.value(&name)?;

        if !host_allowed(host, &secret.allowed_hosts) {
            return Err(format!(
                "the secret {name} may not be sent to {host}: it is allowed for {}",
                secret.allowed_hosts.join(", ")
            ).into());
        }

        hidden.extend(disguises(&name, &value));
        values.insert(name, value);
    }

    Ok((values, hidden))
}

/// The secrets of a request by their names, and what is to be taken out because of them.
type Values = (BTreeMap<String, String>, Vec<(String, String)>);

/// A message ready to go, and what is to be taken out of what comes because of it.
type Filled = (Vec<u8>, Vec<(String, String)>);

/// Looks at what goes over a connection that stays open, by the rules of the request it
/// was opened with: its variables, and its secrets only where they may go.
pub struct Guard {
    host: String,
    safety: Safety,
    variables: HashMap<String, String>,
    secrets: Arc<dyn SecretSource + Send + Sync>,
}

impl Guard {
    /// The one of the place a request goes to.
    pub fn new(
        prepared: &Prepared,
        variables: HashMap<String, String>,
        secrets: Arc<dyn SecretSource + Send + Sync>,
    ) -> Result<Self, crate::error::AppError> {
        let url = Url::parse(&prepared.url).map_err(|_| crate::error::AppError::new(
            "http.bad_address",
            "it is not an address",
        ))?;

        Ok(Self {
            host: url.host_str().unwrap_or_default().to_string(),
            safety: Safety::of(&url, prepared.is_insecure),
            variables,
            secrets,
        })
    }

    /// A message with its variables and its secrets in, and what is to be taken out of
    /// what comes from now on. The lines `< file` are read from a folder, when one is
    /// given.
    pub fn fill(&self, text: &str, folder: Option<&std::path::Path>) -> Result<Filled, crate::error::AppError> {
        // the ones that are another each time are so for each message
        let text = fill(text, |name| Ok(crate::http_run::dynamic(name)))?;
        let mut names = Vec::new();

        for line in text.split('\n') {
            names.extend(secrets_of(&fill_variables(line, &self.variables)?));
        }

        let (values, hidden) = values_for(names, &self.host, self.safety, &*self.secrets)?;
        let data = body_bytes(&text, folder, &self.variables, &values, false)?;

        Ok((data, hidden))
    }
}

/// Where a request goes: what must not change when the secrets are put in.
fn destination(url: &Url) -> (String, String, Option<u16>) {
    (
        url.scheme().to_string(),
        url.host_str().unwrap_or_default().to_ascii_lowercase(),
        url.port_or_known_default(),
    )
}

fn percent(text: &str) -> String {
    url::form_urlencoded::byte_serialize(text.as_bytes()).collect()
}

/// As the `encodeURIComponent` of a browser writes it: it leaves some marks as they are.
fn percent_as_scripts(text: &str) -> String {
    text.bytes().fold(String::new(), |mut out, byte| {
        if byte.is_ascii_alphanumeric() || b"-_.~!'()*".contains(&byte) {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }

        out
    })
}

/// The same with `%2f` where it says `%2F`.
fn lower_escapes(text: &str) -> String {
    let mut parts = text.split('%');
    let mut out = parts.next().unwrap_or_default().to_string();

    for part in parts {
        let (code, rest) = part.split_at_checked(2).unwrap_or((part, ""));

        out.push('%');
        out.push_str(&code.to_ascii_lowercase());
        out.push_str(rest);
    }

    out
}

/// A text as it goes between the quotes of JSON, with some letters written by their code.
fn json_escaped(
    text: &str,
    marks: &str,
    has_slashes: bool,
    is_ascii: bool,
    is_upper: bool,
) -> String {
    text.chars().fold(String::new(), |mut out, letter| {
        match letter {
            _ if marks.contains(letter)
                || letter.is_control()
                || (is_ascii && !letter.is_ascii()) =>
            {
                let short = match letter {
                    '\n' => "\\n",
                    '\r' => "\\r",
                    '\t' => "\\t",
                    _ => "",
                };

                out.push_str(short);
                if short.is_empty() {
                    for unit in letter.encode_utf16(&mut [0; 2]) {
                        out.push_str(&if is_upper {
                            format!("\\u{unit:04X}")
                        } else {
                            format!("\\u{unit:04x}")
                        });
                    }
                }
            }
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '/' if has_slashes => out.push_str("\\/"),
            _ => out.push(letter),
        }

        out
    })
}

/// The ways a value may come back in an answer, each with what is written instead.
pub(crate) fn disguises(name: &str, value: &str) -> Vec<(String, String)> {
    let label = format!("[secret:{name}]");
    let quoted = serde_json::to_string(value).unwrap_or_default();
    let mut forms = vec![
        value.to_string(),
        percent_as_scripts(value),
        lower_escapes(&percent(value)),
        lower_escapes(&percent(value)).replace('+', "%20"),
        lower_escapes(&percent_as_scripts(value)),
        crate::files::base64(value.as_bytes()),
        crate::files::base64(value.as_bytes())
            .trim_end_matches('=')
            .to_string(),
        percent(value),
        percent(value).replace('+', "%20"),
        quoted.trim_matches('"').to_string(),
    ];

    // each server writes JSON its way: PHP `\/`, .NET `\u002B`, Go `\u0026`, Python `\u00f1`
    for marks in ["", "<>&", "<>&'+`\""] {
        for (has_slashes, is_ascii, is_upper) in
            (0..8).map(|way| (way & 1 > 0, way & 2 > 0, way & 4 > 0))
        {
            forms.push(json_escaped(value, marks, has_slashes, is_ascii, is_upper));
        }
    }
    forms.sort();
    forms.dedup();
    forms
        .into_iter()
        .filter(|form| !form.is_empty())
        .map(|form| (form, label.clone()))
        .collect()
}

/// The user and the password of `Basic user:password` or `Basic user password`, as it
/// is written; nothing for one that is encoded already.
fn basic_pair(value: &str) -> Option<(&str, &str)> {
    let (scheme, rest) = value.trim().split_once(' ')?;
    let rest = rest.trim();
    let mut depth = 0;

    if !scheme.eq_ignore_ascii_case("basic") {
        return None;
    }

    // what is between braces is a name, whatever it has in it
    let at = rest.char_indices().find_map(|(at, letter)| {
        match letter {
            '{' => depth += 1,
            '}' => depth -= 1,
            ':' | ' ' if depth == 0 => return Some(at),
            _ => {}
        }

        None
    })?;

    Some((&rest[..at], rest[at + 1..].trim_start()))
}

/// The body to send: its text with the variables and the secrets in, and in the place of
/// each line `< file` what the file holds, as it is.
fn body_bytes(
    body: &str,
    from: Option<&std::path::Path>,
    variables: &HashMap<String, String>,
    values: &BTreeMap<String, String>,
    is_multipart: bool,
) -> Result<Vec<u8>, crate::error::AppError> {
    let line_end: &[u8] = if is_multipart { b"\r\n" } else { b"\n" };
    let mut out = Vec::new();

    for (index, line) in body.split('\n').enumerate() {
        if index > 0 {
            out.extend_from_slice(line_end);
        }

        let line = line.strip_suffix('\r').unwrap_or(line);
        let file = from.zip(line.trim_end().strip_prefix("< "));

        if let Some((from, name)) = file {
            let path = from.join(fill_variables(name.trim(), variables)?);
            let length = std::fs::metadata(&path)
                .map_err(|error| crate::error::AppError::new(
                    "files.no_read",
                    format!("could not read {}: {error}", path.display()),
                )
                .with("name", path.display().to_string()))?
                .len();

            if length > MAX_FILE {
                return Err(crate::error::AppError::new(
                    "http.file_too_large",
                    format!("{} is too large to be sent", path.display()),
                )
                .with("name", path.display().to_string()));
            }

            out.extend(
                std::fs::read(&path)
                    .map_err(|error| crate::error::AppError::new(
                        "files.no_read",
                        format!("could not read {}: {error}", path.display()),
                    )
                    .with("name", path.display().to_string()))?,
            );
        } else {
            out.extend(fill_secrets(&fill_variables(line, variables)?, values)?.into_bytes());
        }
    }

    Ok(out)
}

/// Who a request says it is, with its variables in. A token is a header like any other;
/// what else there is, is given back.
fn read_auth(
    request: &Request,
    headers: &mut Vec<(String, String)>,
) -> Result<Option<Auth>, crate::error::AppError> {
    let is_written = headers
        .iter()
        .any(|(name, _)| name.eq_ignore_ascii_case("authorization"));
    let auth = match &request.auth {
        None | Some(Auth::None) => return Ok(None),
        // who asks says it otherwise
        Some(_) if is_written && request.is_auth_common => return Ok(None),
        Some(_) if is_written => {
            return Err(
                "it says who it is twice, with `# @auth` and with the header Authorization: leave one"
                    .into(),
            )
        }
        Some(auth) => auth,
    };
    let fill = |text: &String| fill_variables(text.trim(), &request.variables);

    Ok(Some(match auth {
        Auth::None => return Ok(None),
        Auth::Bearer { token } => {
            headers.push(("Authorization".into(), format!("Bearer {}", fill(token)?)));

            return Ok(None);
        }
        Auth::Basic { user, password } => Auth::Basic {
            user: fill(user)?,
            password: fill(password)?,
        },
        Auth::Digest { user, password } => Auth::Digest {
            user: fill(user)?,
            password: fill(password)?,
        },
        Auth::Aws {
            access_key,
            secret_key,
            region,
            service,
            session,
        } => Auth::Aws {
            access_key: fill(access_key)?,
            secret_key: fill(secret_key)?,
            region: fill(region)?,
            service: fill(service)?,
            session: fill(session)?,
        },
        Auth::Oauth2 { name } => {
            return Err(crate::error::AppError::new(
                "http.token_needs_file",
                format!("the token {name} of OAuth 2 is only for a request of a file"),
            )
            .with("name", name.to_string()))
        }
        Auth::Unknown { text } => {
            return Err(format!(
                "`# @auth {text}` is not understood: it is none, bearer, basic, digest, oauth2 or aws"
            ).into())
        }
    }))
}

/// Reads a request as it is written into one ready to send: variables and secrets put
/// in, after checking that every secret may go where the request goes.
pub fn prepare(request: &Request, vault: &dyn SecretSource) -> Result<Prepared, crate::error::AppError> {
    let method = request.method.trim().to_ascii_uppercase();

    if !METHODS.contains(&method.as_str()) {
        return Err(format!(
            "`{}` is not a method the broker sends",
            request.method
        ).into());
    }

    let variables = &request.variables;
    let url = fill_variables(request.url.trim(), variables)?;
    let mut headers = request
        .headers
        .iter()
        .map(|(name, value)| {
            let name = fill_variables(name.trim(), variables)?;

            if !secrets_of(&name).is_empty() {
                return Err(crate::error::AppError::new(
                    "http.secret_header_name",
                    "a secret cannot be the name of a header",
                ));
            }

            Ok((name, fill_variables(value.trim(), variables)?))
        })
        .collect::<Result<Vec<_>, crate::error::AppError>>()?;
    // where it goes is read with the secrets still out: none of them may be part of it
    let marked = fill(&url, |name| Ok(secret_name(name).map(|_| MARK.to_string())))?;
    let target =
        Url::parse(&marked).map_err(|error| crate::error::AppError::new(
            "http.bad_address_of",
            format!("`{marked}` is not an address: {error}"),
        )
        .with("name", marked.to_string()))?;

    if !matches!(target.scheme(), "http" | "https") {
        return Err(format!(
            "the broker sends over http or https, not {}",
            target.scheme()
        ).into());
    }

    let host = target
        .host_str()
        .ok_or_else(|| crate::error::AppError::new(
            "http.no_host",
            format!("`{marked}` has no host"),
        )
        .with("name", marked.to_string()))?
        .to_string();

    if host.contains(MARK)
        || target.username().contains(MARK)
        || target
            .password()
            .is_some_and(|password| password.contains(MARK))
    {
        return Err(
            "a secret cannot be part of the host of an address, nor a password before it".into(),
        );
    }

    let auth = read_auth(request, &mut headers)?;
    let is_insecure = target.scheme() == "https"
        && request.way.network.is_insecure(
            host.trim_matches(['[', ']']),
            request.port.or(target.port()).unwrap_or(443),
        );

    if is_insecure
        && (auth.is_some()
            // the ones of the address go as a header
            || !target.username().is_empty()
            || target.password().is_some()
            || headers
                .iter()
                .any(|(name, _)| PERSONAL.contains(&name.to_ascii_lowercase().as_str())))
    {
        return Err(unchecked(&host).into());
    }

    let mut names: Vec<String> = secrets_of(&url);

    names.extend(
        auth.iter()
            .flat_map(Auth::texts)
            .flat_map(secrets_of),
    );
    names.extend(headers.iter().flat_map(|(_, value)| secrets_of(value)));
    if let Some(body) = &request.body {
        // a variable may stand for a secret: both are looked for once it is in
        for line in body.split('\n') {
            names.extend(secrets_of(&fill_variables(line, variables)?));
        }
    }

    let (values, mut hidden) =
        values_for(names, &host, Safety::of(&target, is_insecure), vault)?;
    let url = fill_secrets(&url, &values)?;
    let sent =
        Url::parse(&url).map_err(|_| crate::error::AppError::new(
            "http.bad_address_secrets",
            "the address is not one with its secrets in",
        ))?;

    // a value with `@` or `/` in it could have moved the address somewhere else
    if destination(&sent) != destination(&target) {
        return Err(crate::error::AppError::new(
            "http.secret_moves",
            "a secret would change where the request goes",
        ));
    }

    let mut headers = headers
        .into_iter()
        .map(|(name, value)| {
            let filled = fill_secrets(&value, &values)?;
            let is_basic = name.eq_ignore_ascii_case("authorization");

            // a user and a password as a person writes them: they go encoded
            if let Some((user, password)) = basic_pair(&value).filter(|_| is_basic) {
                let user = fill_secrets(user, &values)?;
                let password = fill_secrets(password, &values)?;
                let encoded = crate::files::base64(format!("{user}:{password}").as_bytes());

                if filled != value {
                    hidden.push((encoded.clone(), "[secret]".to_string()));
                }

                return Ok((name, format!("Basic {encoded}")));
            }

            // `Basic` and its like wrap a secret in a text of their own: the wrapped
            // text is hidden too
            if filled != value {
                hidden.extend(
                    filled
                        .split_whitespace()
                        .filter(|part| part.len() >= crate::vault::MIN_VALUE)
                        .map(|part| (part.to_string(), "[secret]".to_string())),
                );
            }

            Ok((name, filled))
        })
        .collect::<Result<Vec<_>, String>>()?;
    let secret = |text: &String| fill_secrets(text, &values);
    let signer = match &auth {
        Some(Auth::Basic { user, password }) => {
            let encoded =
                crate::files::base64(format!("{}:{}", secret(user)?, secret(password)?).as_bytes());

            if secret(user)? != *user || secret(password)? != *password {
                hidden.push((encoded.clone(), "[secret]".to_string()));
            }
            headers.push(("Authorization".into(), format!("Basic {encoded}")));

            None
        }
        Some(Auth::Digest { user, password }) => Some(Signer::Digest {
            user: secret(user)?,
            password: secret(password)?,
        }),
        Some(Auth::Aws {
            access_key,
            secret_key,
            region,
            service,
            session,
        }) => {
            headers.retain(|(name, _)| !aws::OWN.contains(&name.to_ascii_lowercase().as_str()));

            Some(Signer::Aws(aws::Key {
                access_key: secret(access_key)?,
                secret_key: secret(secret_key)?,
                region: secret(region)?,
                service: secret(service)?,
                session: secret(session)?,
            }))
        }
        _ => None,
    };
    let is_multipart = headers.iter().any(|(name, value)| {
        name.eq_ignore_ascii_case("content-type")
            && value.to_ascii_lowercase().starts_with("multipart/")
    });
    let body = request
        .body
        .as_deref()
        .map(|body| {
            body_bytes(
                body,
                request.files_from.as_deref(),
                variables,
                &values,
                is_multipart,
            )
        })
        .transpose()?;

    // what is known to be secret is taken out too when this request did not use it
    hidden.extend(vault.hidden());
    hidden.extend(request.way.network.hidden());
    longest_first(&mut hidden);

    Ok(Prepared {
        method,
        url,
        headers,
        body,
        timeout: request
            .timeout_ms
            .map_or(TIMEOUT, Duration::from_millis)
            .min(MAX_TIMEOUT),
        follow: request.follow,
        hidden,
        signer,
        is_insecure,
        way: request.way.clone(),
    })
}

/// Puts what is to be taken out in order: a longer text first, for one inside another
/// not to break it.
pub(crate) fn longest_first(hidden: &mut Vec<(String, String)>) {
    hidden.sort_by(|a, b| b.0.len().cmp(&a.0.len()).then_with(|| a.0.cmp(&b.0)));
    hidden.dedup_by(|a, b| a.0 == b.0);
}

/// Takes the secrets out of a text. Says how many times one was found.
pub fn redact(text: &str, hidden: &[(String, String)]) -> (String, usize) {
    let mut out = text.to_string();
    let mut count = 0;

    for (form, label) in hidden {
        let found = out.matches(form.as_str()).count();

        if found > 0 {
            out = out.replace(form.as_str(), label);
            count += found;
        }
    }

    (out, count)
}

/// Headers that say who asks: they never go along to another place.
const PERSONAL: [&str; 3] = ["authorization", "cookie", "proxy-authorization"];

/// The request a redirection leads to; nothing when it is not one to follow. What is
/// secret stays behind when it leads to another place.
fn next_hop(prepared: &Prepared, status: u16, location: &str) -> Result<Option<Prepared>, crate::error::AppError> {
    if !matches!(status, 301 | 302 | 303 | 307 | 308) {
        return Ok(None);
    }

    let from = Url::parse(&prepared.url).map_err(|error| error.to_string())?;
    let to = from
        .join(location)
        .map_err(|error| crate::error::AppError::new(
            "http.redirect_bad",
            format!("it was redirected to what is not an address: {error}"),
        ))?;
    let holds_secret = |text: &str| prepared.hidden.iter().any(|(form, _)| text.contains(form));
    let mut next = prepared.clone();

    if !matches!(to.scheme(), "http" | "https") {
        return Err(crate::error::AppError::new(
            "http.redirect_not_site",
            format!("it was redirected to {}, not to a site", to.scheme()),
        )
        .with("name", to.scheme().to_string()));
    }

    // a form that was taken is looked at, not sent again
    if status == 303 || (matches!(status, 301 | 302) && prepared.method == "POST") {
        next.method = if prepared.method == "HEAD" { "HEAD" } else { "GET" }.into();
        next.body = None;
        next.headers
            .retain(|(name, _)| !name.to_ascii_lowercase().starts_with("content-"));
    }

    if destination(&from) != destination(&to) {
        if holds_secret(to.as_str()) {
            return Err(crate::error::AppError::new(
                "http.redirect_secret_address",
                "it was redirected to another place with a secret in the address",
            ));
        }
        if next
            .body
            .as_deref()
            .is_some_and(|body| holds_secret(&String::from_utf8_lossy(body)))
        {
            return Err(crate::error::AppError::new(
                "http.redirect_secret_body",
                "it was redirected to another place, and its body has a secret",
            ));
        }

        next.headers.retain(|(name, value)| {
            !PERSONAL.contains(&name.to_ascii_lowercase().as_str()) && !holds_secret(value)
        });
        next.signer = None;
        next.is_insecure = prepared.way.network.is_insecure_url(&to);
    }

    next.url = to.into();

    Ok(Some(next))
}

fn millis(since: Instant) -> u64 {
    u64::try_from(since.elapsed().as_millis()).unwrap_or(u64::MAX)
}

/// Breaks a request that is under way: from another thread, or because it took too long.
#[derive(Default)]
pub struct Closer {
    agent: Mutex<Option<ureq::Agent>>,
    is_closed: AtomicBool,
    is_late: AtomicBool,
}

impl Closer {
    /// Breaks the request, whatever it is waiting for. One that has not begun never does.
    pub fn close(&self) {
        self.is_closed.store(true, Ordering::Relaxed);

        if let Some(agent) = self.agent.lock().take() {
            agent.shutdown();
        }
    }

    pub fn is_closed(&self) -> bool {
        self.is_closed.load(Ordering::Relaxed)
    }

    /// Takes the request that will be broken.
    fn hold(&self, agent: &ureq::Agent) -> Result<(), crate::error::AppError> {
        *self.agent.lock() = Some(agent.clone());

        // it was closed just before
        if self.is_closed() {
            self.close();

            return Err(crate::error::AppError::new("cancelled", "it was cancelled"));
        }

        Ok(())
    }

    /// Breaks the request when what is given is still held after a time.
    fn after(self: &Arc<Self>, time: Duration) -> std::sync::mpsc::Sender<()> {
        let (held, wait) = std::sync::mpsc::channel();
        let closer = self.clone();

        std::thread::spawn(move || {
            if wait.recv_timeout(time) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
                closer.is_late.store(true, Ordering::Relaxed);
                closer.close();
            }
        });

        held
    }
}

/// The headers a request goes with to an address, its cookies and its signature with them;
/// the address as it is written; and the names of the cookies of the jar.
type Signed = (Vec<(String, String)>, String, Vec<String>);

fn sign(
    prepared: &Prepared,
    url: &Url,
    jar: Option<&Jar>,
    challenge: Option<&digest::Challenge>,
) -> Result<Signed, crate::error::AppError> {
    let mut headers = prepared.headers.clone();
    let mut address = prepared.url.clone();
    let mut names = Vec::new();

    if let Some(jar) = jar {
        let own: Vec<&str> = headers
            .iter()
            .filter(|(name, _)| name.eq_ignore_ascii_case("cookie"))
            .map(|(_, value)| value.as_str())
            .collect();

        if let Some((header, put)) = jar.header(url, Some(&own.join("; "))) {
            headers.retain(|(name, _)| !name.eq_ignore_ascii_case("cookie"));
            headers.push(("Cookie".into(), header));
            names = put;
        }
    }

    match &prepared.signer {
        Some(Signer::Digest { user, password }) => {
            if let Some(challenge) = challenge {
                // as it is written on the request itself
                let uri = address
                    .parse::<ureq::http::Uri>()
                    .ok()
                    .and_then(|uri| uri.path_and_query().map(ToString::to_string))
                    .unwrap_or_else(|| "/".into());

                headers.push((
                    "Authorization".into(),
                    digest::answer(challenge, user, password, &prepared.method, &uri)?,
                ));
            }
        }
        Some(Signer::Aws(key)) => {
            // what is signed is what is sent, letter by letter
            address = url.as_str().into();
            headers.extend(aws::sign(
                key,
                &prepared.method,
                url,
                &headers,
                prepared.body.as_deref().unwrap_or_default(),
                chrono::Utc::now(),
            ));
        }
        None => {}
    }

    Ok((headers, address, names))
}

/// What answers a request.
pub enum Answer {
    Whole(Response),
    /// One that goes on for as long as the server wants, with nothing of its body read:
    /// who reads it takes the secrets out.
    Stream(Response, Box<dyn Read + Send>),
}

/// Sends a prepared request and reads its answer, with the secrets taken out.
pub fn deliver(prepared: &Prepared) -> Result<Response, crate::error::AppError> {
    match exchange(prepared, None)? {
        Answer::Whole(response) => Ok(response),
        // only given to who may close it
        Answer::Stream(response, _) => Ok(response),
    }
}

/// Sends a prepared request. With something to break it by, an answer that is a stream of
/// events is given as soon as it begins.
pub fn exchange(prepared: &Prepared, closer: Option<&Arc<Closer>>) -> Result<Answer, crate::error::AppError> {
    let started = Instant::now();
    // one that may go on has no end of its own: it is broken when it is late to begin
    let deadline = closer.map(|closer| closer.after(prepared.timeout));
    let clock = Clock::default();
    let network = &prepared.way.network;
    // the way is of a site: one it is redirected to may have another
    let agent_by = |proxy: Option<&Proxy>| -> Result<ureq::Agent, String> {
        let config = ureq::Agent::config_builder()
            // the ones that are followed are followed here, where what is secret is known
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .timeout_global(closer.is_none().then_some(prepared.timeout))
            // neither of these is broken from outside
            .timeout_resolve(closer.is_some().then_some(prepared.timeout))
            .timeout_connect(closer.is_some().then_some(prepared.timeout))
            .proxy(proxy.map(Proxy::for_broker).transpose()?)
            .user_agent("vektora")
            .build();

        Ok(ureq::Agent::with_parts(
            config,
            Wire {
                network: network.clone(),
                clock: clock.clone(),
            },
            Names {
                clock: clock.clone(),
            },
        ))
    };
    // what went wrong may quote the request: it is said with the secrets taken out
    let failed = |error: &dyn std::fmt::Display| match closer {
        Some(closer) if closer.is_late.load(Ordering::Relaxed) => "timeout: global".to_string(),
        Some(closer) if closer.is_closed() => "it was cancelled".to_string(),
        _ => redact(&error.to_string(), &prepared.hidden).0,
    };

    let mut current = prepared.clone();
    let mut redirects = Vec::new();
    let mut held: Option<(ureq::Agent, Option<Arc<Proxy>>)> = None;
    // what a site asked for its Digest, and how many times it was answered
    let mut challenge: Option<digest::Challenge> = None;
    let mut tries = 0;

    let (answer, asked, cookies_sent) = loop {
        let asked = Instant::now();
        let url = Url::parse(&current.url).map_err(|error| failed(&error))?;
        let proxy = network.proxy(
            url.host_str().unwrap_or_default(),
            url.port_or_known_default().unwrap_or(80),
            url.scheme() == "https",
        )?;
        let agent = match &held {
            Some((agent, by)) if *by == proxy => agent.clone(),
            _ => {
                let agent = agent_by(proxy.as_deref())?;

                if let Some(closer) = closer {
                    closer.hold(&agent)?;
                }
                held = Some((agent.clone(), proxy));

                agent
            }
        };
        // nobody knows who is there: nothing goes to it, and what it gives is not kept
        let jar = prepared.way.cookies.as_ref().filter(|_| !current.is_insecure);
        let (headers, address, cookies_sent) =
            sign(&current, &url, jar.map(|jar| &**jar), challenge.as_ref())
                .map_err(|error| failed(&error))?;

        clock.begin();

        let mut builder = ureq::http::Request::builder()
            .method(current.method.as_str())
            .uri(address.as_str());

        for (name, value) in &headers {
            builder = builder.header(name.as_str(), value.as_str());
        }

        let answer = match &current.body {
            Some(body) => agent.run(builder.body(body.clone()).map_err(|error| failed(&error))?),
            // one that may have a body says it has none: a length of zero, not a stream
            None if matches!(current.method.as_str(), "POST" | "PUT" | "PATCH") => {
                agent.run(builder.body(Vec::new()).map_err(|error| failed(&error))?)
            }
            None => agent.run(builder.body(()).map_err(|error| failed(&error))?),
        }
        .map_err(|error| crate::error::AppError::new(
            "http.no_request",
            format!("the request could not be made: {}", failed(&error)),
        ))?;
        let texts = |name: &str| -> Vec<String> {
            answer
                .headers()
                .get_all(name)
                .iter()
                .map(|value| String::from_utf8_lossy(value.as_bytes()).into_owned())
                .collect()
        };

        if let Some(jar) = jar {
            for text in texts("set-cookie") {
                jar.take(&url, &text);
            }
        }

        // it asks who is there: it is answered once, and once more when only what it
        // asked with was too old
        if answer.status().as_u16() == 401
            && matches!(current.signer, Some(Signer::Digest { .. }))
            && tries < 2
        {
            let asks = texts("www-authenticate");

            match digest::asked(asks.iter().map(String::as_str)) {
                Ok(asked) if tries == 0 || asked.is_stale => {
                    challenge = Some(asked);
                    tries += 1;
                    // read to its end, for its connection to be used again
                    std::io::copy(
                        &mut answer.into_body().into_reader().take(MAX_ASKED),
                        &mut std::io::sink(),
                    )
                    .ok();

                    continue;
                }
                Err(error) if tries == 0 => return Err(error),
                _ => {}
            }
        }

        let location = texts("location").into_iter().next();
        let next = match location.filter(|_| prepared.follow) {
            Some(location) => next_hop(&current, answer.status().as_u16(), &location)
                .map_err(|error| failed(&error))?,
            None => None,
        };

        match next {
            Some(_) if redirects.len() == MAX_HOPS => {
                return Err(crate::error::AppError::new(
                    "http.redirect_loop",
                    "it was redirected too many times",
                ));
            }
            Some(next) => {
                redirects.push(redact(&next.url, &prepared.hidden).0);
                current = next;
                challenge = None;
                tries = 0;
            }
            None => break (answer, asked, cookies_sent),
        }
    };

    let first_byte_ms = millis(started);
    let status = answer.status().as_u16();
    let mut redacted = 0;
    let headers: Vec<(String, String)> = answer
        .headers()
        .iter()
        .map(|(name, value)| {
            let (value, count) =
                redact(&String::from_utf8_lossy(value.as_bytes()), &prepared.hidden);

            redacted += count;

            (name.as_str().to_string(), value)
        })
        .collect();

    if closer.is_some()
        && (200..300).contains(&status)
        && prepared.method != "HEAD"
        && crate::live::sse::is_stream(&headers)
    {
        // it began in time: from here it may take what it wants
        drop(deadline);

        return Ok(Answer::Stream(
            Response {
                status,
                headers,
                redacted,
                elapsed_ms: first_byte_ms,
                first_byte_ms,
                redirects,
                is_stream: true,
                timings: Some(clock.timings(started, asked, None)),
                is_insecure: current.is_insecure,
                cookies_sent,
                ..Response::default()
            },
            Box::new(answer.into_body().into_reader()),
        ));
    }

    let mut bytes = Vec::new();

    answer
        .into_body()
        .into_reader()
        .take(MAX_BODY + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| crate::error::AppError::new(
            "http.no_answer",
            format!("the answer could not be read: {}", failed(&error)),
        ))?;

    let timings = clock.timings(started, asked, Some(Instant::now()));
    let truncated = bytes.len() as u64 > MAX_BODY;

    bytes.truncate(usize::try_from(MAX_BODY).unwrap_or(usize::MAX));

    let (body, count) = if truncated {
        // it may have been cut in the middle of a secret
        let (clean, count) =
            crate::live::redact::Redactor::new(prepared.hidden.clone()).bytes("", &bytes);

        (String::from_utf8_lossy(&clean).into_owned(), count)
    } else {
        redact(&String::from_utf8_lossy(&bytes), &prepared.hidden)
    };
    let is_image = headers.iter().any(|(name, value)| {
        name.eq_ignore_ascii_case("content-type") && value.starts_with("image/")
    });

    Ok(Answer::Whole(Response {
        status,
        headers,
        truncated,
        redacted: redacted + count,
        elapsed_ms: millis(started),
        first_byte_ms,
        size: bytes.len(),
        // a picture with a secret in it is not one to give
        image: (is_image && count == 0 && !truncated).then(|| crate::files::base64(&bytes)),
        body,
        redirects,
        is_stream: false,
        timings: Some(timings),
        is_insecure: current.is_insecure,
        cookies_sent,
    }))
}

/// Makes a request for who wrote it.
pub fn send(request: &Request, vault: &dyn SecretSource) -> Result<Response, crate::error::AppError> {
    deliver(&prepare(request, vault)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::{MemoryStore, Secret, Vault};
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use tempfile::TempDir;

    const VALUE: &str = "tok_9f8e7d6c/5b+4a==";

    fn vault(dir: &TempDir) -> Vault {
        let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());

        for (name, hosts, value) in [
            ("API_TOKEN", vec!["api.example.com", "127.0.0.1"], VALUE),
            ("OTHER", vec!["*.corp.example"], "other-secret-value"),
            ("TRICKY", vec!["api.example.com"], "evil.example.net/x@y"),
        ] {
            vault
                .save(
                    Secret {
                        name: name.into(),
                        allowed_hosts: hosts.into_iter().map(String::from).collect(),
                        note: String::new(),
                        allow_run: false,
                    },
                    Some(value),
                )
                .unwrap();
        }

        vault
    }

    fn request(method: &str, url: &str) -> Request {
        Request {
            method: method.into(),
            url: url.into(),
            ..Request::default()
        }
    }

    /// A server of this machine that answers each request with the request itself.
    /// Says its address.
    fn echo(status: &'static str, extra: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();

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

                let text = format!("{head}\n{}", String::from_utf8_lossy(&body));

                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n{extra}\r\n{text}",
                    text.len()
                )
                .ok();
            }
        });

        format!("http://{address}")
    }

    #[test]
    fn a_secret_cut_by_the_end_of_an_answer_is_hidden() {
        let dir = TempDir::new().unwrap();
        let limit = usize::try_from(MAX_BODY).unwrap();
        let (address, _) = site(vec![(
            "/",
            format!("200 OK\r\n\r\n{}{VALUE}", "x".repeat(limit - 10)),
        )]);
        let answer = send(
            &Request {
                method: "GET".into(),
                url: address,
                headers: vec![("X-Key".into(), "{{secret:API_TOKEN}}".into())],
                ..Request::default()
            },
            &vault(&dir),
        )
        .unwrap();

        assert!(answer.truncated);
        assert!(answer.body.ends_with("x[secret:API_TOKEN]"));
    }

    #[test]
    fn variables_and_secrets_are_put_in_where_they_are_named() {
        let dir = TempDir::new().unwrap();
        let prepared = prepare(
            &Request {
                method: "post".into(),
                url: "https://{{host}}/v1/{{ path }}?key={{secret:API_TOKEN}}".into(),
                headers: vec![(
                    "Authorization".into(),
                    "Bearer {{ secret:API_TOKEN }}".into(),
                )],
                body: Some(r#"{"token":"{{secret:API_TOKEN}}","who":"{{who}}"}"#.into()),
                variables: HashMap::from([
                    ("host".into(), "api.example.com".into()),
                    ("path".into(), "users".into()),
                    // what a variable stands for is not read again
                    ("who".into(), "{{host}}".into()),
                ]),
                ..Request::default()
            },
            &vault(&dir),
        )
        .unwrap();

        assert_eq!(prepared.method, "POST");
        assert_eq!(
            prepared.url,
            format!("https://api.example.com/v1/users?key={VALUE}")
        );
        assert_eq!(
            prepared.headers,
            [("Authorization".to_string(), format!("Bearer {VALUE}"))]
        );
        assert_eq!(
            String::from_utf8(prepared.body.unwrap()).unwrap(),
            format!(r#"{{"token":"{VALUE}","who":"{{{{host}}}}"}}"#)
        );
    }

    #[test]
    fn a_variable_kept_as_a_secret_is_sent_as_one() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);
        let to = |host: &str| {
            let mut asked = request("GET", &format!("https://{host}/users"));

            asked.headers = vec![("Authorization".into(), "Bearer {{token}}".into())];
            // how an environment keeps a value that is a secret
            asked.variables = HashMap::from([("token".into(), "{{secret:API_TOKEN}}".into())]);
            prepare(&asked, &vault)
        };

        assert_eq!(
            to("api.example.com").unwrap().headers,
            [("Authorization".to_string(), format!("Bearer {VALUE}"))]
        );
        // with the hosts of the secret, as when it is named in the request itself
        assert!(to("elsewhere.example.com")
            .unwrap_err()
            .detail.contains("API_TOKEN"));
    }

    #[test]
    fn a_secret_goes_only_where_it_is_allowed() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);
        let with = |url: &str| {
            let mut request = request("GET", url);

            request.headers = vec![("X-Key".into(), "{{secret:API_TOKEN}}".into())];
            prepare(&request, &vault)
        };

        assert!(with("https://api.example.com/x").is_ok());
        assert!(with("https://API.example.com:8443/x").is_ok());

        for url in [
            "https://evil.example.net/x",
            "https://api.example.com.evil.net/x",
            "https://api.example.com@evil.net/x",
            "https://evil.net/api.example.com",
            "https://evil.net/?h=api.example.com#api.example.com",
            // not without TLS, even where it is allowed
            "http://api.example.com/x",
            "ftp://api.example.com/x",
            "api.example.com/x",
        ] {
            let error = with(url).unwrap_err();

            assert!(!error.detail.contains(VALUE), "{error}");
        }

        // this machine is reached without TLS, when the secret is allowed there
        assert!(with("http://127.0.0.1:8080/x").is_ok());
        assert!(with("http://localhost:8080/x").is_err());

        // a domain allows what is under it, and not itself
        let other = |url: &str| {
            prepare(
                &request("GET", &format!("{url}?k={{{{secret:OTHER}}}}")),
                &vault,
            )
        };

        assert!(other("https://a.corp.example/").is_ok());
        assert!(other("https://corp.example/").is_err());
    }

    #[test]
    fn a_secret_cannot_say_where_the_request_goes() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);

        for url in [
            "https://{{secret:API_TOKEN}}/x",
            "https://{{secret:API_TOKEN}}.example.com/x",
            "https://{{secret:API_TOKEN}}@api.example.com/x",
            "https://user:{{secret:API_TOKEN}}@api.example.com/x",
            "{{secret:API_TOKEN}}",
            // its value would end the host and start another
            "https://api.example.com{{secret:TRICKY}}",
        ] {
            assert!(prepare(&request("GET", url), &vault).is_err(), "{url}");
        }

        let mut named = request("GET", "https://api.example.com/");

        named.headers = vec![("{{secret:API_TOKEN}}".into(), "x".into())];
        assert!(prepare(&named, &vault).is_err());
    }

    #[test]
    fn what_is_not_known_is_said_and_nothing_is_sent() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);

        for url in [
            "https://api.example.com/{{missing}}",
            "https://api.example.com/{{secret:MISSING}}",
            "https://api.example.com/{{secret:not a name}}",
        ] {
            assert!(prepare(&request("GET", url), &vault).is_err(), "{url}");
        }

        assert!(prepare(&request("TRACE", "https://api.example.com/"), &vault).is_err());
        // with no secret in it, a request goes anywhere
        assert!(prepare(&request("GET", "http://plain.example.org/"), &vault).is_ok());
    }

    #[test]
    fn a_secret_is_taken_out_of_an_answer_however_it_comes_back() {
        let hidden = disguises("API_TOKEN", VALUE);

        // as PHP, .NET, Go, a browser and Python write them
        for (value, written) in [
            ("ab/cd+ef", r"ab\/cd+ef"),
            ("ab/cd+ef", r"ab/cd\u002Bef"),
            ("a&b<cd\"", r#"a\u0026b\u003ccd\""#),
            ("a&b<cd\"", r"a\u0026b\u003Ccd\u0022"),
            ("contraseña", r"contrase\u00f1a"),
            ("ab/cd+ef", "ab%2fcd%2bef"),
            ("ab~cd ef(1)", "ab~cd%20ef(1)"),
        ] {
            let (told, count) = redact(written, &{
                let mut hidden = disguises("X", value);

                longest_first(&mut hidden);

                hidden
            });

            assert_eq!((told.as_str(), count), ("[secret:X]", 1), "{written}");
        }
        let coded = crate::files::base64(VALUE.as_bytes());
        let text = format!(
            "plain {VALUE} base64 {coded} url {} json {}",
            percent(VALUE),
            serde_json::to_string(VALUE).unwrap()
        );
        let (clean, count) = redact(&text, &hidden);

        assert!(count >= 3, "{clean}");
        assert!(!clean.contains(VALUE), "{clean}");
        assert!(!clean.contains(&coded), "{clean}");
        assert!(!clean.contains("tok_9f8e7d6c"), "{clean}");
        assert!(clean.contains("[secret:API_TOKEN]"), "{clean}");
        assert_eq!(
            redact("nothing here", &hidden),
            ("nothing here".to_string(), 0)
        );
    }

    #[test]
    fn a_request_is_sent_with_the_secret_and_answered_without_it() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);
        let server = echo("200 OK", "X-Seen: tok_9f8e7d6c/5b+4a==\r\n");
        let basic = crate::files::base64(format!("user:{VALUE}").as_bytes());
        let answer = send(
            &Request {
                method: "POST".into(),
                url: format!("{server}/echo?who={{{{who}}}}"),
                headers: vec![
                    ("Authorization".into(), "Bearer {{secret:API_TOKEN}}".into()),
                    ("X-Plain".into(), "kept".into()),
                ],
                body: Some(r#"{"token":"{{secret:API_TOKEN}}"}"#.into()),
                variables: HashMap::from([("who".into(), "me".into())]),
                ..Request::default()
            },
            &vault,
        )
        .unwrap();

        assert_eq!(answer.status, 200);
        // the server did get the value: it is in what it echoed, taken out
        assert!(answer.body.contains("POST /echo?who=me"), "{}", answer.body);
        assert!(answer.body.contains("Bearer [secret"), "{}", answer.body);
        assert!(
            answer.body.contains(r#"{"token":"[secret:API_TOKEN]"}"#),
            "{}",
            answer.body
        );
        assert!(
            answer.body.to_ascii_lowercase().contains("x-plain: kept"),
            "{}",
            answer.body
        );
        assert!(answer.redacted >= 3, "{}", answer.redacted);

        let told = serde_json::to_string(&answer).unwrap();

        assert!(!told.contains(VALUE), "{told}");
        assert!(!told.contains("tok_9f8e7d6c"), "{told}");

        // a user and a password as they are written go encoded, and stay hidden
        let mut pair = request("GET", &format!("{server}/basic"));

        pair.headers = vec![(
            "Authorization".into(),
            "Basic user:{{ secret:API_TOKEN }}".into(),
        )];

        let paired = send(&pair, &vault).unwrap();

        assert!(paired.body.contains("Basic [secret"), "{}", paired.body);
        assert!(!paired.body.contains(&basic), "{}", paired.body);
        assert_eq!(basic_pair("Basic dXNlcjpw"), None);
        assert_eq!(
            basic_pair("basic {{secret:A}} b c"),
            Some(("{{secret:A}}", "b c"))
        );

        // wrapped as `Basic` does, the wrapped text is hidden as well
        let mut wrapped = request("GET", &format!("{server}/basic"));

        wrapped.headers = vec![("Authorization".into(), format!("Basic {basic}"))];

        let plain = send(&wrapped, &vault).unwrap();

        // no secret was named: the broker has nothing to hide, and says so
        assert_eq!(plain.redacted, 0);
    }

    #[test]
    fn an_answer_that_points_elsewhere_is_not_followed() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);
        let elsewhere = echo("200 OK", "");
        let location: &'static str =
            Box::leak(format!("Location: {elsewhere}/stolen\r\n").into_boxed_str());
        let server = echo("302 Found", location);
        let mut asked = request("GET", &format!("{server}/start"));

        asked.headers = vec![("X-Key".into(), "{{secret:API_TOKEN}}".into())];

        let answer = send(&asked, &vault).unwrap();

        assert_eq!(answer.status, 302);
        assert!(answer.body.contains("GET /start"), "{}", answer.body);
        assert!(!answer.body.contains("/stolen"), "{}", answer.body);
    }

    #[test]
    fn a_server_that_is_not_there_is_said_without_the_secret() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);
        // a port nothing listens on, and that is never given to who asks for a free one: a
        // server of another test would take it
        let port = 1;
        let error = send(
            &request(
                "GET",
                &format!("http://127.0.0.1:{port}/?k={{{{secret:API_TOKEN}}}}"),
            ),
            &vault,
        )
        .unwrap_err();

        assert!(!error.detail.contains(VALUE), "{error}");
        assert!(!error.detail.contains("tok_9f8e7d6c"), "{error}");
    }

    /// A server that answers each path with what is written for it, and keeps the head
    /// of each request it got.
    fn site(pages: Vec<(&'static str, String)>) -> (String, std::sync::Arc<parking_lot::Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let seen = std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));
        let heard = seen.clone();

        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut head = String::new();

                loop {
                    let mut line = String::new();

                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                        break;
                    }
                    head.push_str(&line);
                }

                // all of what is sent is read: a socket closed with some of it waiting is
                // cut off, and the answer with it
                let length = head
                    .lines()
                    .filter_map(|line| line.split_once(':'))
                    .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
                    .and_then(|(_, value)| value.trim().parse().ok())
                    .unwrap_or(0);

                std::io::copy(&mut reader.by_ref().take(length), &mut std::io::sink()).ok();

                let path = head.split(' ').nth(1).unwrap_or_default().to_string();
                let page = pages
                    .iter()
                    .find(|(at, _)| *at == path)
                    .map_or("404 Not Found\r\n", |(_, page)| page.as_str());

                heard.lock().push(head);
                write!(stream, "HTTP/1.1 {page}Content-Length: 0\r\nConnection: close\r\n\r\n").ok();
            }
        });

        (format!("http://{address}"), seen)
    }

    #[test]
    fn a_redirection_is_followed_only_when_asked_and_in_the_same_place_keeps_the_secret() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);
        let (site, seen) = site(vec![
            ("/old", "302 Found\r\nLocation: /new\r\n".into()),
            ("/new", "200 OK\r\n".into()),
        ]);
        let mut asked = request("GET", &format!("{site}/old"));

        asked
            .headers
            .push(("Authorization".into(), "Bearer {{secret:API_TOKEN}}".into()));

        assert_eq!(send(&asked, &vault).unwrap().status, 302);

        asked.follow = true;

        let answer = send(&asked, &vault).unwrap();

        assert_eq!(answer.status, 200);
        assert_eq!(answer.redirects, vec![format!("{site}/new")]);
        assert!(seen.lock()[2].contains(VALUE));
    }

    #[test]
    fn a_redirection_to_another_place_leaves_the_secret_behind() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);
        let (other, seen) = site(vec![("/in", "200 OK\r\n".into())]);
        let (site, _) = site(vec![(
            "/old",
            format!("302 Found\r\nLocation: {other}/in\r\n"),
        )]);
        let mut asked = request("GET", &format!("{site}/old"));

        asked.follow = true;
        asked
            .headers
            .push(("X-Key".into(), "{{secret:API_TOKEN}}".into()));
        asked.headers.push(("Cookie".into(), "a=b".into()));
        asked.headers.push(("X-Plain".into(), "kept".into()));

        assert_eq!(send(&asked, &vault).unwrap().status, 200);

        let head = seen.lock()[0].clone();

        assert!(!head.contains(VALUE), "{head}");
        assert!(!head.to_lowercase().contains("cookie"), "{head}");
        assert!(head.contains("kept"), "{head}");

        // nor in its body
        asked.headers.clear();
        asked.method = "PUT".into();
        asked.body = Some("{{secret:API_TOKEN}}".into());

        let (site, _) = self::site(vec![(
            "/old",
            format!("307 Temporary Redirect\r\nLocation: {other}/in\r\n"),
        )]);

        asked.url = format!("{site}/old");
        assert!(send(&asked, &vault).unwrap_err().detail.contains("secret"));
        assert_eq!(seen.lock().len(), 1);
    }

    #[test]
    fn a_body_takes_the_files_it_names_only_from_a_folder_it_was_given() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);

        std::fs::write(dir.path().join("a.bin"), [0, 159, 146, 150]).unwrap();

        let mut asked = request("POST", "https://api.example.com/");

        asked.body = Some("one\n< {{file}}\ntwo".into());
        asked.variables = HashMap::from([("file".into(), "a.bin".into())]);

        assert_eq!(
            prepare(&asked, &vault).unwrap().body.unwrap(),
            b"one\n< a.bin\ntwo"
        );

        asked.files_from = Some(dir.path().into());
        asked
            .headers
            .push(("Content-Type".into(), "multipart/form-data; boundary=x".into()));

        assert_eq!(
            prepare(&asked, &vault).unwrap().body.unwrap(),
            [b"one\r\n".as_slice(), &[0, 159, 146, 150], b"\r\ntwo"].concat()
        );
    }
}
