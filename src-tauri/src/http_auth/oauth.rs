//! The tokens of OAuth 2: how each is asked for, kept and renewed. They are only in the
//! store of the system, with the hosts the person said they may go to; nothing of them
//! reaches a page, a file or a log.
//!
//! The first token of a kind is always asked for by the person (`login`). From then on it
//! is renewed on its own, for as long as its settings say the same: who writes the
//! settings cannot have a token sent to another place.

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use url::Url;

use super::{landing, random_text, sha256};
use crate::broker::{self, is_loopback, placeholders, redact, secret_name, Prepared};
use crate::config::{HttpConfig, OauthConfig};
use crate::http_net::{Network, Way};
use crate::vault::{host_allowed, is_host_pattern, Vault, MIN_VALUE};

/// What the tokens are kept as in the store of the system.
pub const KEPT: &str = "token";

/// How long the person has to say yes.
const PATIENCE: Duration = Duration::from_secs(5 * 60);

/// How long the server has to answer.
const TIMEOUT: Duration = Duration::from_secs(30);

/// How long before its end a token is renewed, in seconds.
const MARGIN: i64 = 30;

/// How often what waits looks at whether it was cancelled.
const CHECK: Duration = Duration::from_millis(100);

/// A token, as it is kept.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Held {
    /// What tells the settings it was got with: with others it is not used.
    mark: String,
    token: String,
    refresh: String,
    /// When it ends, in seconds since 1970; nothing when the server did not say.
    ends: Option<i64>,
    scope: String,
}

/// A token ready to go with a request, and the hosts it may go to.
pub struct Token {
    pub value: String,
    pub hosts: Vec<String>,
}

/// Why there is no token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// The person has to log in.
    Login(String),
    Other(String),
}

impl Failure {
    pub fn text(self) -> String {
        match self {
            Self::Login(text) | Self::Other(text) => text,
        }
    }
}

/// How a token is, with nothing of it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    /// There is none, or it was got with other settings: the person has to log in.
    #[default]
    Missing,
    Ready,
    /// It ended, and is renewed when it is needed.
    Renewable,
    /// It ended, and the person has to log in again.
    Ended,
}

/// What the person is told of a token.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenInfo {
    pub name: String,
    pub status: Status,
    /// When it ends, in seconds since 1970, when it is known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ends: Option<i64>,
    /// What the server let it do, when it said so.
    pub scope: String,
    /// What is wrong with its settings.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

/// The code the person writes at the server, in the flow of a device.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCode {
    pub environment: String,
    pub name: String,
    pub user_code: String,
    /// Where it is written.
    pub url: String,
    /// The same with the code in it, when the server gives one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub complete_url: Option<String>,
    /// How long it is good for, in seconds.
    pub seconds: u64,
}

/// How a token is asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Grant {
    Code,
    Client,
    Device,
}

/// The settings of a token, read and with the variables of its environment in.
pub struct Profile {
    config: OauthConfig,
    grant: Grant,
    environment: String,
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

/// An address of the settings a password or a token may be sent to.
fn safe_url(text: &str, what: &str) -> Result<Url, crate::error::AppError> {
    let url = Url::parse(text.trim()).map_err(|_| crate::error::AppError::new(
        "oauth.bad_address",
        format!("{what} is not an address"),
    )
    .with("name", what.to_string()))?;

    if url.scheme() != "https" && !(url.scheme() == "http" && is_loopback(&url)) {
        return Err(crate::error::AppError::new(
            "oauth.not_https",
            format!("{what} has to be https"),
        )
        .with("name", what.to_string()));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(crate::error::AppError::new(
            "oauth.has_user",
            format!("{what} cannot have a user in it"),
        )
        .with("name", what.to_string()));
    }

    Ok(url)
}

/// What the server says of itself, to be told: short, and on one line.
fn said(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(300)
        .collect()
}

impl Profile {
    /// The settings of the token an environment has by a name.
    pub fn of(http: &HttpConfig, environment: &str, name: &str) -> Result<Self, crate::error::AppError> {
        let config = http.oauth(environment, name).ok_or_else(|| {
            format!("there is no token of OAuth 2 called {name}: it is written in the settings")
        })?;
        let mut variables = http.variables(Some(environment).filter(|name| !name.is_empty()))?;

        crate::http_run::expand(&mut variables);

        Self::read(config, environment, &variables.into_iter().collect())
            .map_err(|error| crate::error::AppError::new(
                "oauth.bad_settings",
                format!("the settings of the token {name}: {error}"),
            )
            .with("name", name.to_string()))
    }

    fn read(
        config: &OauthConfig,
        environment: &str,
        variables: &HashMap<String, String>,
    ) -> Result<Self, crate::error::AppError> {
        let fill = |text: &str| {
            let filled = broker::fill_variables(text.trim(), variables)?;

            // the only secret there is goes with the client, checked on its own
            if placeholders(&filled).is_empty() {
                Ok(filled)
            } else {
                Err(crate::error::AppError::new(
                    "oauth.only_client_secret",
                    "only the secret of the client is a secret of the store",
                ))
            }
        };
        let grant = match config.grant.as_str() {
            "" | "authorizationCode" => Grant::Code,
            "clientCredentials" => Grant::Client,
            "deviceCode" => Grant::Device,
            other => return Err(crate::error::AppError::new(
                "oauth.bad_grant",
                format!("`{other}` is not a way to get a token"),
            )
            .with("name", other.to_string())),
        };
        let config = OauthConfig {
            name: config.name.clone(),
            grant: config.grant.clone(),
            authorization_url: fill(&config.authorization_url)?,
            token_url: fill(&config.token_url)?,
            device_url: fill(&config.device_url)?,
            client_id: fill(&config.client_id)?,
            client_secret: broker::fill_variables(config.client_secret.trim(), variables)?,
            credentials_in: config.credentials_in.clone(),
            scope: fill(&config.scope)?,
            redirect_url: fill(&config.redirect_url)?,
            parameters: config
                .parameters
                .iter()
                .map(|(name, value)| Ok((name.clone(), fill(value)?)))
                .collect::<Result<BTreeMap<_, _>, String>>()?,
            hosts: config
                .hosts
                .iter()
                .map(|host| fill(host))
                .collect::<Result<Vec<_>, _>>()?,
        };

        if config.client_id.is_empty() {
            return Err(crate::error::AppError::new("oauth.no_client", "it needs a client"));
        }
        if config.hosts.is_empty() {
            return Err(crate::error::AppError::new(
                "oauth.no_host",
                "it needs a host the token may be sent to",
            ));
        }
        if let Some(host) = config.hosts.iter().find(|host| !is_host_pattern(host)) {
            return Err(crate::error::AppError::new(
                "secrets.bad_host",
                format!("`{host}` is not a host: write a name, or *.domain"),
            )
            .with("name", host.to_string()));
        }

        safe_url(&config.token_url, "the address of the token")?;
        match grant {
            Grant::Code => {
                safe_url(&config.authorization_url, "the address to log in")?;
                landing::address(&config.redirect_url)?;
            }
            Grant::Device => {
                safe_url(&config.device_url, "the address of the device")?;
            }
            Grant::Client if config.client_secret.is_empty() => {
                return Err(crate::error::AppError::new(
                    "oauth.no_secret",
                    "the client needs a secret",
                ));
            }
            Grant::Client => {}
        }

        let profile = Self {
            config,
            grant,
            environment: environment.into(),
        };

        profile.secret_name()?;

        Ok(profile)
    }

    /// The name of the secret of the client; nothing when it has none.
    fn secret_name(&self) -> Result<Option<&str>, crate::error::AppError> {
        let text = self.config.client_secret.as_str();

        if text.is_empty() {
            return Ok(None);
        }

        match placeholders(text)[..] {
            [(0, end, name)] if end == text.len() => secret_name(name).map(Some),
            _ => None,
        }
        .ok_or_else(|| crate::error::AppError::new(
            "oauth.secret_written",
            "the secret of the client is named, not written: {{secret:NAME}}",
        ))
    }

    /// What tells these settings from others.
    fn mark(&self) -> String {
        sha256(&serde_json::to_vec(&self.config).unwrap_or_default())
    }

    /// What its token is kept by.
    fn key(&self) -> String {
        key(&self.environment, &self.config.name)
    }

    fn held(&self, vault: &Vault) -> Result<Option<Held>, String> {
        Ok(vault
            .read_long(KEPT, &self.key())?
            .and_then(|text| serde_json::from_str::<Held>(&text).ok())
            .filter(|held| held.mark == self.mark()))
    }

    fn keep(&self, vault: &Vault, held: &Held) -> Result<(), crate::error::AppError> {
        let text = serde_json::to_string(held).map_err(|error| error.to_string())?;

        vault
            .keep_long(KEPT, &self.key(), &text)
            .map_err(|error| crate::error::AppError::new(
                "oauth.no_keep",
                format!("the token could not be kept: {error}"),
            ))
    }

    /// Asks the server something, with who the client is. Gives the status of its answer
    /// and what it says.
    fn ask(
        &self,
        address: &str,
        mut form: Vec<(&str, String)>,
        around: &Around,
    ) -> Result<(u16, Value), String> {
        let url = safe_url(address, "the address of the token")?;
        let host = url.host_str().unwrap_or_default().to_string();

        if around.network.is_insecure_url(&url) {
            return Err(format!(
                "no token is asked to {host}: its certificate is not checked, by the settings"
            ));
        }

        let mut headers = vec![
            ("Accept".to_string(), "application/json".to_string()),
            (
                "Content-Type".into(),
                "application/x-www-form-urlencoded".into(),
            ),
        ];
        let mut hidden = Vec::new();
        let escape =
            |text: &str| url::form_urlencoded::byte_serialize(text.as_bytes()).collect::<String>();

        match self.secret_name()? {
            Some(name) => {
                let (secret, value) = around.vault.value(name)?;

                if !host_allowed(&host, &secret.allowed_hosts) {
                    return Err(format!(
                        "the secret {name} may not be sent to {host}: it is allowed for {}",
                        secret.allowed_hosts.join(", ")
                    ));
                }

                hidden.extend(broker::disguises(name, &value));
                if self.config.credentials_in == "body" {
                    form.push(("client_id", self.config.client_id.clone()));
                    form.push(("client_secret", value));
                } else {
                    let pair = format!("{}:{}", escape(&self.config.client_id), escape(&value));
                    let pair = crate::files::base64(pair.as_bytes());

                    hidden.push((pair.clone(), "[secret]".into()));
                    headers.push(("Authorization".into(), format!("Basic {pair}")));
                }
            }
            None => form.push(("client_id", self.config.client_id.clone())),
        }
        broker::longest_first(&mut hidden);

        let body = url::form_urlencoded::Serializer::new(String::new())
            .extend_pairs(&form)
            .finish();
        let answer = broker::deliver(&Prepared {
            method: "POST".into(),
            url: url.into(),
            headers,
            body: Some(body.into_bytes()),
            timeout: TIMEOUT,
            // who is asked is who the person wrote
            follow: false,
            hidden,
            signer: None,
            is_insecure: false,
            way: Way {
                network: around.network.clone(),
                cookies: None,
            },
        })?;

        Ok((
            answer.status,
            serde_json::from_str(&answer.body).unwrap_or(Value::Null),
        ))
    }

    /// Asks for a token.
    fn token(
        &self,
        form: Vec<(&str, String)>,
        before: Option<&Held>,
        around: &Around,
    ) -> Result<Held, Refusal> {
        // nothing that was sent is told, whatever the server says back
        let sent: Vec<(String, String)> = form
            .iter()
            .filter(|(name, _)| ["code", "refresh_token", "code_verifier", "device_code"].contains(name))
            .map(|(name, value)| (value.clone(), format!("[{name}]")))
            .collect();
        let (status, answer) = self
            .ask(&self.config.token_url, form, around)
            .map_err(Refusal::other)?;

        if !(200..300).contains(&status) {
            let get = |name: &str| said(answer.get(name).and_then(Value::as_str).unwrap_or_default());
            let (code, more) = (get("error"), get("error_description"));
            let text = match (code.as_str(), more.as_str()) {
                ("", _) => format!("the server gave no token: it answered {status}"),
                (code, "") => format!("the server gave no token: {code}"),
                (code, more) => format!("the server gave no token: {code}: {more}"),
            };

            return Err(Refusal {
                text: redact(&text, &sent).0,
                code,
            });
        }

        read_token(&answer, before, self.mark()).map_err(|error| Refusal::other(error.into()))
    }

    fn scope(&self) -> Option<(&'static str, String)> {
        (!self.config.scope.is_empty()).then(|| ("scope", self.config.scope.clone()))
    }

    fn parameters(&self) -> impl Iterator<Item = (&str, String)> {
        self.config
            .parameters
            .iter()
            .map(|(name, value)| (name.as_str(), value.clone()))
    }

    fn by_client(&self, around: &Around) -> Result<Held, Refusal> {
        let mut form = vec![("grant_type", "client_credentials".to_string())];

        form.extend(self.scope());
        form.extend(self.parameters());

        self.token(form, None, around)
    }

    /// Has the person say yes in the browser, and takes what the server gives for it.
    fn by_code(&self, around: &Around, asking: &Asking) -> Result<Held, String> {
        let landing = landing::Landing::open(&self.config.redirect_url)?;
        let (state, verifier) = (random_text(32)?, random_text(48)?);
        let mut url = safe_url(&self.config.authorization_url, "the address to log in")?;

        {
            use base64::Engine;
            use sha2::Digest;

            let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD
                .encode(sha2::Sha256::digest(verifier.as_bytes()));
            let mut query = url.query_pairs_mut();

            query
                .extend_pairs(self.parameters())
                .append_pair("response_type", "code")
                .append_pair("client_id", &self.config.client_id)
                .append_pair("redirect_uri", landing.url())
                .append_pair("state", &state)
                .append_pair("code_challenge", &challenge)
                .append_pair("code_challenge_method", "S256");
            if let Some((name, scope)) = self.scope() {
                query.append_pair(name, &scope);
            }
        }

        (asking.open)(url.as_str())?;

        let code = landing.wait(&state, asking.language, asking.patience, asking.is_cancelled)?;

        self.token(
            vec![
                ("grant_type", "authorization_code".into()),
                ("code", code),
                ("redirect_uri", landing.url().into()),
                ("code_verifier", verifier),
            ],
            None,
            around,
        )
        .map_err(|refusal| refusal.text)
    }

    /// Gives the person a code to write at the server, and asks until it is written.
    fn by_device(&self, around: &Around, asking: &Asking) -> Result<Held, crate::error::AppError> {
        let mut form = Vec::new();

        form.extend(self.scope());
        form.extend(self.parameters());

        let (status, answer) = self.ask(&self.config.device_url, form, around)?;
        let text = |name: &str| {
            answer
                .get(name)
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
                .map(said)
        };
        // a page is opened with it: only one of the web
        let link = |name: &str| {
            text(name).filter(|link| {
                Url::parse(link).is_ok_and(|url| safe_url(url.as_str(), "").is_ok())
            })
        };
        let missing = || format!("the server gave no code for the device: it answered {status}");
        let device = answer
            .get("device_code")
            .and_then(Value::as_str)
            .ok_or_else(missing)?
            .to_string();
        let seconds = |name: &str, usual: u64| {
            answer.get(name).and_then(as_seconds).unwrap_or(usual)
        };
        let life = Duration::from_secs(seconds("expires_in", 300)).min(asking.patience.max(PATIENCE));
        let mut pause = Duration::from_secs(seconds("interval", 5).clamp(1, 60));

        (asking.tell)(DeviceCode {
            environment: self.environment.clone(),
            name: self.config.name.clone(),
            user_code: text("user_code").ok_or_else(missing)?,
            url: link("verification_uri")
                // as some servers write it
                .or_else(|| link("verification_url"))
                .ok_or_else(missing)?,
            complete_url: link("verification_uri_complete"),
            seconds: life.as_secs(),
        });

        let started = Instant::now();

        loop {
            let next = Instant::now() + pause;

            while Instant::now() < next {
                if asking.is_cancelled.load(Ordering::Relaxed) {
                    return Err(CANCELLED.into());
                }
                std::thread::sleep(CHECK.min(next.saturating_duration_since(Instant::now())));
            }
            if started.elapsed() > life {
                return Err(crate::error::AppError::new(
                    "oauth.late",
                    "the code was not written in time",
                ));
            }

            let answer = self.token(
                vec![
                    (
                        "grant_type",
                        "urn:ietf:params:oauth:grant-type:device_code".into(),
                    ),
                    ("device_code", device.clone()),
                ],
                None,
                around,
            );

            match answer {
                Ok(held) => return Ok(held),
                Err(refusal) => match refusal.code.as_str() {
                    "authorization_pending" => {}
                    "slow_down" => pause += Duration::from_secs(5),
                    "access_denied" => return Err(crate::error::AppError::new(
                        "oauth.denied",
                        "the server was told no",
                    )),
                    "expired_token" => return Err(crate::error::AppError::new(
                        "oauth.late",
                        "the code was not written in time",
                    )),
                    _ => return Err(refusal.text.into()),
                },
            }
        }
    }
}

const CANCELLED: &str = "it was cancelled";

/// Why the server gave no token: its own word for it, and what is told.
struct Refusal {
    code: String,
    text: String,
}

impl Refusal {
    fn other(text: String) -> Self {
        Self {
            code: String::new(),
            text,
        }
    }
}

/// A number of seconds, however it is written.
fn as_seconds(value: &Value) -> Option<u64> {
    match value {
        Value::String(text) => text.trim().parse().ok(),
        other => other.as_u64(),
    }
}

/// The token of an answer.
fn read_token(answer: &Value, before: Option<&Held>, mark: String) -> Result<Held, crate::error::AppError> {
    let text = |name: &str| answer.get(name).and_then(Value::as_str).unwrap_or_default();
    let token = text("access_token");

    if token.is_empty() {
        return Err(crate::error::AppError::new("oauth.no_token", "the server gave no token"));
    }
    // it goes in a header, and is taken out of what comes back by looking for it
    if token.chars().count() < MIN_VALUE || !token.chars().all(|c| c.is_ascii_graphic()) {
        return Err(crate::error::AppError::new(
            "oauth.bad_token",
            "the token of the server is not one that can be used",
        ));
    }
    if !matches!(text("token_type").to_ascii_lowercase().as_str(), "" | "bearer") {
        return Err(format!(
            "the server gave a token of the kind {}, and only Bearer is used",
            said(text("token_type"))
        )
        .into());
    }

    let refresh = Some(text("refresh_token"))
        .filter(|text| !text.is_empty())
        // one that is not given again is still good
        .or(before.map(|held| held.refresh.as_str()))
        .unwrap_or_default();

    Ok(Held {
        mark,
        token: token.into(),
        refresh: refresh.into(),
        ends: answer
            .get("expires_in")
            .and_then(as_seconds)
            .and_then(|seconds| now().checked_add(i64::try_from(seconds).ok()?)),
        scope: Some(text("scope"))
            .filter(|text| !text.is_empty())
            .or(before.map(|held| held.scope.as_str()))
            .map(said)
            .unwrap_or_default(),
    })
}

/// What asking for a token needs.
pub struct Around {
    pub vault: Arc<Vault>,
    pub network: Arc<Network>,
}

/// How the person is asked to log in.
pub struct Asking<'a> {
    /// Opens the browser.
    pub open: &'a dyn Fn(&str) -> Result<(), String>,
    /// Tells the code of a device.
    pub tell: &'a dyn Fn(DeviceCode),
    /// The language of the page the browser ends at.
    pub language: &'a str,
    pub is_cancelled: &'a AtomicBool,
    /// How long the person has.
    pub patience: Duration,
}

impl Asking<'_> {
    /// How long the person has, when nothing else is said.
    pub const PATIENCE: Duration = PATIENCE;
}

/// The keys of the tokens that are being renewed: two requests at once ask for one.
static RENEWED: Mutex<BTreeMap<String, Arc<Mutex<()>>>> = Mutex::new(BTreeMap::new());

pub fn key(environment: &str, name: &str) -> String {
    format!("{environment}\n{name}")
}

/// A token for a request, renewed when it is about to end.
pub fn token(profile: &Profile, around: &Around) -> Result<Token, Failure> {
    let turn = RENEWED.lock().entry(profile.key()).or_default().clone();
    let _turn = turn.lock();
    let name = &profile.config.name;
    let login = |why: &str| Failure::Login(format!("log in to get the token {name}: {why}"));
    let ready = |held: Held| Token {
        value: held.token,
        hosts: profile.config.hosts.clone(),
    };
    let held = profile
        .held(&around.vault)
        .map_err(Failure::Other)?
        .ok_or_else(|| login("there is none, or its settings changed"))?;

    if held.ends.is_none_or(|end| now() + MARGIN < end) {
        return Ok(ready(held));
    }

    let renewed = if held.refresh.is_empty() {
        if profile.grant != Grant::Client {
            return Err(login("it ended, and the server gave no way to renew it"));
        }

        profile.by_client(around)
    } else {
        profile.token(
            vec![
                ("grant_type", "refresh_token".into()),
                ("refresh_token", held.refresh.clone()),
            ],
            Some(&held),
            around,
        )
    };

    match renewed {
        Ok(held) => {
            profile.keep(&around.vault, &held).map_err(|error| Failure::Other(error.into()))?;

            Ok(ready(held))
        }
        Err(refusal) if refusal.code == "invalid_grant" => {
            // it is not asked again with what is of no use
            let spent = Held {
                refresh: String::new(),
                ..held
            };

            profile.keep(&around.vault, &spent).map_err(|error| Failure::Other(error.into()))?;

            Err(login("the server does not renew it any more"))
        }
        Err(refusal) => Err(Failure::Other(format!(
            "the token {name} could not be renewed: {}",
            refusal.text
        ))),
    }
}

/// Gets a token with the person, and keeps it.
pub fn login(profile: &Profile, around: &Around, asking: &Asking) -> Result<TokenInfo, String> {
    let held = match profile.grant {
        Grant::Code => profile.by_code(around, asking)?,
        Grant::Client => profile.by_client(around).map_err(|refusal| refusal.text)?,
        Grant::Device => profile.by_device(around, asking)?,
    };

    if asking.is_cancelled.load(Ordering::Relaxed) {
        return Err(CANCELLED.into());
    }
    profile.keep(&around.vault, &held)?;

    Ok(told(profile, Some(&held)))
}

fn told(profile: &Profile, held: Option<&Held>) -> TokenInfo {
    let status = match held {
        None => Status::Missing,
        Some(held) if held.ends.is_none_or(|end| now() + MARGIN < end) => Status::Ready,
        Some(held) if profile.grant == Grant::Client || !held.refresh.is_empty() => {
            Status::Renewable
        }
        Some(_) => Status::Ended,
    };

    TokenInfo {
        name: profile.config.name.clone(),
        status,
        ends: held.and_then(|held| held.ends),
        scope: held.map(|held| held.scope.clone()).unwrap_or_default(),
        problem: None,
    }
}

/// The tokens an environment may use, and how each is.
pub fn list(http: &HttpConfig, environment: &str, vault: &Vault) -> Vec<TokenInfo> {
    let own = http
        .environments
        .iter()
        .filter(|one| one.name == environment)
        .flat_map(|one| &one.auth);
    let mut names: Vec<&str> = Vec::new();

    for config in own.chain(&http.auth) {
        if !names.contains(&config.name.as_str()) {
            names.push(&config.name);
        }
    }

    names
        .into_iter()
        .map(|name| {
            let read = Profile::of(http, environment, name)
                .and_then(|profile| Ok(told(&profile, profile.held(vault)?.as_ref())));

            read.unwrap_or_else(|problem| TokenInfo {
                name: name.into(),
                problem: Some(problem.into()),
                ..TokenInfo::default()
            })
        })
        .collect()
}

/// Forgets a token. The server is not told: it is good there until it ends.
pub fn forget(vault: &Vault, environment: &str, name: &str) -> Result<(), String> {
    vault
        .forget_long(KEPT, &key(environment, name))
        .map_err(Into::into)
}

#[cfg(test)]
#[path = "oauth_tests.rs"]
mod tests;
