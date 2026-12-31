//! The secrets of the person: their values in the store of the system, and what may be
//! known of them (their names, where each may be sent) in a file beside the settings.
//!
//! A value goes in and is used by the broker; nothing here gives one to the interface.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// The name the values are kept under in the store of the system.
const SERVICE: &str = "vektora";

/// The file of what may be known of the secrets.
const FILE: &str = "secrets.json";

/// The shortest value the broker takes: a shorter one cannot be told from ordinary
/// text when an answer is censored.
pub const MIN_VALUE: usize = 8;

/// The most of a long text that is kept in one place. That of Windows takes 2560 bytes,
/// and writes each letter in two or in four.
const PIECE: usize = 1100;

/// How many pieces a long text may have.
const MAX_PIECES: usize = 200;

/// Where the values are kept.
pub trait SecretStore: Send + Sync {
    /// The value of a secret; nothing when it has none.
    fn get(&self, name: &str) -> Result<Option<String>, crate::error::AppError>;
    fn set(&self, name: &str, value: &str) -> Result<(), crate::error::AppError>;
    /// Forgets a value. A secret that has none is not an error.
    fn delete(&self, name: &str) -> Result<(), crate::error::AppError>;
}

/// The store of the system: Credential Manager, Keychain or Secret Service.
pub struct KeyringStore;

impl KeyringStore {
    fn entry(name: &str) -> Result<keyring::Entry, crate::error::AppError> {
        keyring::Entry::new(SERVICE, name)
            .map_err(|error| crate::error::AppError::new(
                "secrets.no_store",
                format!("the store of the system could not be reached: {error}"),
            ))
    }
}

impl SecretStore for KeyringStore {
    fn get(&self, name: &str) -> Result<Option<String>, crate::error::AppError> {
        match Self::entry(name)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(crate::error::AppError::new(
                "secrets.no_read",
                format!("the secret {name} could not be read: {error}"),
            )
            .with("name", name.to_string())),
        }
    }

    fn set(&self, name: &str, value: &str) -> Result<(), crate::error::AppError> {
        Self::entry(name)?
            .set_password(value)
            .map_err(|error| crate::error::AppError::new(
                "secrets.no_keep",
                format!("the secret {name} could not be kept: {error}"),
            )
            .with("name", name.to_string()))
    }

    fn delete(&self, name: &str) -> Result<(), crate::error::AppError> {
        match Self::entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(crate::error::AppError::new(
                "secrets.no_forget",
                format!("the secret {name} could not be forgotten: {error}"),
            )
            .with("name", name.to_string())),
        }
    }
}

/// A store that lasts as long as the program: for tests.
#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, String>>);

impl SecretStore for MemoryStore {
    fn get(&self, name: &str) -> Result<Option<String>, crate::error::AppError> {
        Ok(self.0.lock().get(name).cloned())
    }

    fn set(&self, name: &str, value: &str) -> Result<(), crate::error::AppError> {
        self.0.lock().insert(name.into(), value.into());

        Ok(())
    }

    fn delete(&self, name: &str) -> Result<(), crate::error::AppError> {
        self.0.lock().remove(name);

        Ok(())
    }
}

/// What may be known of a secret. Its value is not part of it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Secret {
    pub name: String,
    /// The hosts it may be sent to: `api.example.com`, or `*.example.com` for any
    /// host under a domain.
    pub allowed_hosts: Vec<String>,
    pub note: String,
    /// Whether a command may be given it in its environment (`vektora run`). Off until
    /// the person says so: there it is out of the hands of the broker.
    pub allow_run: bool,
}

/// A secret as the interface sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretInfo {
    #[serde(flatten)]
    pub secret: Secret,
    /// Whether a value is kept for it.
    pub has_value: bool,
}

/// What the store of the system keeps for a secret: its value and, with it, the hosts
/// it may be sent to. The hosts in the file beside the settings are for the eye; these
/// are the ones that count, where a program that can write a file cannot change them.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    value: String,
    allowed_hosts: Vec<String>,
    /// Kept here as the hosts are: a program that can write a file cannot turn it on.
    #[serde(default)]
    allow_run: bool,
}

/// The secrets, and where their values are.
pub struct Vault {
    file: PathBuf,
    store: Box<dyn SecretStore>,
}

/// Whether a name is one a secret may have: capitals, digits and `_`, a letter first.
pub fn is_name(name: &str) -> bool {
    let mut letters = name.chars();

    letters
        .next()
        .is_some_and(|first| first.is_ascii_uppercase())
        && name.len() <= 64
        && letters.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// A host as it is compared: lower case, with no dot after it.
fn tidy_host(host: &str) -> String {
    host.trim().trim_end_matches('.').to_ascii_lowercase()
}

/// Whether a host may be written among those a secret is sent to: a name, or a name
/// with `*.` before it. Nothing wider (`*`, `*.com`) is taken.
pub fn is_host_pattern(pattern: &str) -> bool {
    let name = pattern.strip_prefix("*.").unwrap_or(pattern);
    let is_name = !name.is_empty()
        && name.len() <= 253
        && name.split('.').all(|label| {
            !label.is_empty()
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        });

    // under a whole top-level domain is as good as anywhere
    is_name && (!pattern.starts_with("*.") || name.contains('.'))
}

/// Whether a host is one of those allowed.
pub fn host_allowed(host: &str, allowed: &[String]) -> bool {
    let host = tidy_host(host);

    allowed.iter().any(|pattern| {
        let pattern = tidy_host(pattern);

        match pattern.strip_prefix("*.") {
            Some(domain) => host
                .strip_suffix(domain)
                .is_some_and(|rest| rest.ends_with('.') && rest.len() > 1),
            None => host == pattern,
        }
    })
}

/// Where the broker takes the secrets a request names from.
pub trait SecretSource {
    /// A secret with its value.
    fn value(&self, name: &str) -> Result<(Secret, String), crate::error::AppError>;

    /// Texts to take out of every answer, whatever the request named, each with what is
    /// written in its place.
    fn hidden(&self) -> Vec<(String, String)> {
        Vec::new()
    }
}

impl SecretSource for Vault {
    fn value(&self, name: &str) -> Result<(Secret, String), crate::error::AppError> {
        Vault::value(self, name)
    }
}

impl Vault {
    /// The secrets of a folder of settings, their values in the given store.
    pub fn new(dir: &Path, store: Box<dyn SecretStore>) -> Self {
        Self {
            file: dir.join(FILE),
            store,
        }
    }

    fn read(&self) -> Result<Vec<Secret>, crate::error::AppError> {
        match fs::read_to_string(&self.file) {
            Ok(text) => serde_json::from_str(&text)
                .map_err(|error| crate::error::AppError::new(
                    "secrets.file_broken",
                    format!("{} is not valid: {error}", self.file.display()),
                )
                .with("name", self.file.display().to_string())),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(crate::error::AppError::new(
                "secrets.file_no_read",
                format!("could not read {}: {error}", self.file.display()),
            )
            .with("name", self.file.display().to_string())),
        }
    }

    fn write(&self, secrets: &[Secret]) -> Result<(), crate::error::AppError> {
        let text = serde_json::to_string_pretty(secrets).map_err(|error| error.to_string())?;

        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir)
                .map_err(|error| crate::error::AppError::new(
                    "secrets.file_no_write",
                    format!("could not write {}: {error}", dir.display()),
                )
                .with("name", dir.display().to_string()))?;
        }

        // written beside the file and moved over it: a run that ends half-way leaves the
        // list as it was, and not half of one
        let mut draft = self.file.clone().into_os_string();

        draft.push(".tmp");

        let draft = std::path::PathBuf::from(draft);
        let failed = |error: std::io::Error| crate::error::AppError::new(
            "secrets.file_no_write",
            format!("could not write {}: {error}", self.file.display()),
        )
        .with("name", self.file.display().to_string());

        fs::write(&draft, text + "\n").map_err(failed)?;
        fs::rename(&draft, &self.file).map_err(|error| {
            let _ = fs::remove_file(&draft);

            failed(error)
        })
    }

    /// What the store of the system keeps for a secret; nothing when it keeps none,
    /// or something this program did not write.
    fn stored(&self, name: &str) -> Result<Option<Stored>, crate::error::AppError> {
        Ok(self
            .store
            .get(name)?
            .and_then(|text| serde_json::from_str(&text).ok()))
    }

    /// The name a text of the requests has in the store: no secret has one like it. What it
    /// is of is not written, as the store does not tell `qa` from `QA`.
    fn long_name(kind: &str, of: &str) -> String {
        let mark: String = Sha256::digest(of.as_bytes())
            .iter()
            .take(16)
            .map(|byte| format!("{byte:02x}"))
            .collect();

        format!("http:{kind}:{mark}")
    }

    /// How many pieces a long text has in the store, and the mark all of them have.
    fn pieces(&self, name: &str) -> Result<Option<(String, usize)>, crate::error::AppError> {
        Ok(self.store.get(name)?.and_then(|head| {
            let (mark, count) = head.split_once(' ')?;

            Some((mark.to_string(), count.parse().ok().filter(|count| *count <= MAX_PIECES)?))
        }))
    }

    /// Keeps a text the requests need between sessions (a token, the cookies of an
    /// environment), as long as it may be. It is only in the store of the system.
    pub fn keep_long(&self, kind: &str, of: &str, text: &str) -> Result<(), crate::error::AppError> {
        let name = Self::long_name(kind, of);
        let before = self.pieces(&name).unwrap_or_default().map_or(0, |(_, count)| count);
        let mark = crate::http_auth::random_text(9)?;
        let mut pieces = vec![String::new()];
        let mut size = 0;

        for letter in text.chars() {
            if size + letter.len_utf16() > PIECE {
                pieces.push(String::new());
                size = 0;
            }
            size += letter.len_utf16();
            if let Some(piece) = pieces.last_mut() {
                piece.push(letter);
            }
        }
        if pieces.len() > MAX_PIECES {
            return Err(crate::error::AppError::new(
                "secrets.too_long",
                "it is too long to be kept",
            ));
        }

        for (index, piece) in pieces.iter().enumerate() {
            self.store
                .set(&format!("{name}:{index}"), &format!("{mark}\n{piece}"))?;
        }
        // the last: until it is written, what was there is not read as this
        self.store.set(&name, &format!("{mark} {}", pieces.len()))?;

        for index in pieces.len()..before {
            self.store.delete(&format!("{name}:{index}"))?;
        }

        Ok(())
    }

    /// A text kept by `keep_long`; nothing when there is none, or it is not whole.
    pub fn read_long(&self, kind: &str, of: &str) -> Result<Option<String>, crate::error::AppError> {
        let name = Self::long_name(kind, of);
        let Some((mark, count)) = self.pieces(&name)? else {
            return Ok(None);
        };
        let mut text = String::new();

        for index in 0..count {
            let piece = self.store.get(&format!("{name}:{index}"))?;

            match piece.as_deref().and_then(|piece| piece.split_once('\n')) {
                Some((own, piece)) if own == mark => text.push_str(piece),
                _ => return Ok(None),
            }
        }

        Ok(Some(text))
    }

    /// Forgets a text kept by `keep_long`.
    pub fn forget_long(&self, kind: &str, of: &str) -> Result<(), crate::error::AppError> {
        let name = Self::long_name(kind, of);
        let count = self.pieces(&name)?.map_or(0, |(_, count)| count);

        self.store.delete(&name)?;
        for index in 0..count {
            self.store.delete(&format!("{name}:{index}"))?;
        }

        Ok(())
    }

    fn keep(&self, name: &str, stored: &Stored) -> Result<(), crate::error::AppError> {
        let text = serde_json::to_string(stored).map_err(|error| error.to_string())?;

        self.store.set(name, &text)
    }

    /// What may be known of every secret. The hosts told are the ones that count:
    /// those kept with the value, whatever the file says.
    pub fn list(&self) -> Result<Vec<SecretInfo>, crate::error::AppError> {
        Ok(self
            .read()?
            .into_iter()
            .map(|secret| match self.stored(&secret.name) {
                Ok(Some(stored)) => SecretInfo {
                    has_value: true,
                    secret: Secret {
                        allowed_hosts: stored.allowed_hosts,
                        allow_run: stored.allow_run,
                        ..secret
                    },
                },
                _ => SecretInfo {
                    has_value: false,
                    secret,
                },
            })
            .collect())
    }

    /// Keeps a secret: what may be known of it and, when one is given, its value. With
    /// no value given the one it has stays.
    pub fn save(&self, secret: Secret, value: Option<&str>) -> Result<(), crate::error::AppError> {
        let secret = Secret {
            name: secret.name.trim().to_string(),
            allowed_hosts: secret
                .allowed_hosts
                .iter()
                .map(|host| tidy_host(host))
                .filter(|host| !host.is_empty())
                .collect(),
            note: secret.note.trim().to_string(),
            allow_run: secret.allow_run,
        };

        if !is_name(&secret.name) {
            return Err(format!(
                "`{}` is not a name for a secret: capitals, digits and _, a letter first",
                secret.name
            )
            .into());
        }
        if secret.allowed_hosts.is_empty() {
            return Err(crate::error::AppError::new(
                "secrets.no_host",
                "a secret needs a host it may be sent to",
            ));
        }
        if let Some(host) = secret
            .allowed_hosts
            .iter()
            .find(|host| !is_host_pattern(host))
        {
            return Err(crate::error::AppError::new(
                "secrets.bad_host",
                format!("`{host}` is not a host: write a name, or *.domain"),
            )
            .with("name", host.to_string()));
        }

        let mut secrets = self.read()?;
        let known = secrets.iter().position(|other| other.name == secret.name);

        match value {
            Some(value) if value.chars().count() < MIN_VALUE => {
                return Err(crate::error::AppError::new(
                    "secrets.short",
                    format!("a secret has at least {MIN_VALUE} characters"),
                )
                .with("min", MIN_VALUE.to_string()));
            }
            Some(value) => self.keep(
                &secret.name,
                &Stored {
                    value: value.to_string(),
                    allowed_hosts: secret.allowed_hosts.clone(),
                    allow_run: secret.allow_run,
                },
            )?,
            None => {
                // the value it has stays, with the hosts as they are now
                let held = known
                    .and(self.stored(&secret.name)?)
                    .ok_or(crate::error::AppError::new(
                        "secrets.needs_value",
                        "a secret with no value yet needs one",
                    ))?;

                self.keep(
                    &secret.name,
                    &Stored {
                        value: held.value,
                        allowed_hosts: secret.allowed_hosts.clone(),
                    allow_run: secret.allow_run,
                    },
                )?;
            }
        }

        match known {
            Some(index) => secrets[index] = secret,
            None => secrets.push(secret),
        }
        secrets.sort_by(|a, b| a.name.cmp(&b.name));

        self.write(&secrets)
    }

    /// Forgets a secret and its value.
    pub fn remove(&self, name: &str) -> Result<(), crate::error::AppError> {
        let mut secrets = self.read()?;

        self.store.delete(name)?;
        secrets.retain(|secret| secret.name != name);

        self.write(&secrets)
    }

    /// A secret with its value: for the broker, and for a command the person has run
    /// with it (`vektora run`). It is never given to the interface.
    pub fn value(&self, name: &str) -> Result<(Secret, String), crate::error::AppError> {
        let secret = self
            .read()?
            .into_iter()
            .find(|secret| secret.name == name)
            .ok_or_else(|| crate::error::AppError::new(
                "secrets.missing",
                format!("there is no secret called {name}"),
            )
            .with("name", name.to_string()))?;
        let stored = self
            .stored(name)?
            .ok_or_else(|| crate::error::AppError::new(
                "secrets.no_value",
                format!("the secret {name} has no value"),
            )
            .with("name", name.to_string()))?;

        // where it may go is what was kept with it, not what the file says now
        Ok((
            Secret {
                allowed_hosts: stored.allowed_hosts,
                        allow_run: stored.allow_run,
                ..secret
            },
            stored.value,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn vault(dir: &TempDir) -> Vault {
        Vault::new(dir.path(), Box::<MemoryStore>::default())
    }

    fn secret(name: &str, hosts: &[&str]) -> Secret {
        Secret {
            name: name.into(),
            allowed_hosts: hosts.iter().map(ToString::to_string).collect(),
            note: String::new(),
            allow_run: false,
        }
    }

    #[test]
    fn a_secret_is_kept_and_its_value_is_in_no_file() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);

        vault
            .save(
                secret("API_TOKEN", &["API.Example.com."]),
                Some("s3cr3t-value"),
            )
            .unwrap();

        let listed = vault.list().unwrap();

        assert_eq!(listed.len(), 1);
        assert!(listed[0].has_value);
        assert_eq!(listed[0].secret.allowed_hosts, ["api.example.com"]);
        assert_eq!(vault.value("API_TOKEN").unwrap().1, "s3cr3t-value");

        for entry in fs::read_dir(dir.path()).unwrap() {
            let text = fs::read_to_string(entry.unwrap().path()).unwrap();

            assert!(!text.contains("s3cr3t-value"), "{text}");
        }

        // what the interface is given has no value in it either
        let told = serde_json::to_string(&listed).unwrap();

        assert!(!told.contains("s3cr3t-value"), "{told}");
        assert!(told.contains("\"hasValue\":true"), "{told}");
    }

    #[test]
    fn what_may_be_known_changes_and_the_value_stays() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);

        vault
            .save(secret("TOKEN", &["a.example.com"]), Some("first-value"))
            .unwrap();
        vault
            .save(secret("TOKEN", &["b.example.com"]), None)
            .unwrap();

        let (kept, value) = vault.value("TOKEN").unwrap();

        assert_eq!(kept.allowed_hosts, ["b.example.com"]);
        assert_eq!(value, "first-value");

        vault.remove("TOKEN").unwrap();
        assert!(vault.list().unwrap().is_empty());
        assert!(vault.value("TOKEN").is_err());
    }

    #[test]
    fn the_hosts_written_in_the_file_do_not_widen_where_a_secret_goes() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);

        vault
            .save(secret("TOKEN", &["api.example.com"]), Some("guarded-value"))
            .unwrap();

        // a program that can write files adds a host of its own
        let file = dir.path().join(FILE);
        let text = fs::read_to_string(&file).unwrap();

        fs::write(&file, text.replace("api.example.com", "evil.example.net")).unwrap();

        assert_eq!(
            vault.value("TOKEN").unwrap().0.allowed_hosts,
            ["api.example.com"]
        );
        assert_eq!(
            vault.list().unwrap()[0].secret.allowed_hosts,
            ["api.example.com"]
        );

        // and a secret the file names anew has no value to give
        fs::write(
            &file,
            r#"[{"name":"OTHER","allowedHosts":["evil.example.net"],"note":""}]"#,
        )
        .unwrap();
        assert!(vault.value("OTHER").is_err());
        assert!(!vault.list().unwrap()[0].has_value);
    }

    #[test]
    fn a_long_text_is_kept_in_pieces_and_read_only_whole() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);
        let long = "añ😀b".repeat(2000);

        vault.keep_long("token", "qa", &long).unwrap();
        assert_eq!(vault.read_long("token", "qa").unwrap().as_deref(), Some(&*long));
        assert_eq!(vault.read_long("token", "QA").unwrap(), None);
        assert_eq!(vault.read_long("cookies", "qa").unwrap(), None);

        // each piece fits where it is kept
        let name = Vault::long_name("token", "qa");
        let count = vault.pieces(&name).unwrap().unwrap().1;

        for index in 0..count {
            let piece = vault.store.get(&format!("{name}:{index}")).unwrap().unwrap();

            assert!(piece.encode_utf16().count() * 2 <= 2560);
        }

        // a shorter one leaves nothing of the longer
        vault.keep_long("token", "qa", "short").unwrap();
        assert_eq!(vault.read_long("token", "qa").unwrap().as_deref(), Some("short"));
        assert_eq!(vault.store.get(&format!("{name}:1")).unwrap(), None);

        // one that was left half written is none
        vault.store.set(&format!("{name}:0"), "another\nx").unwrap();
        assert_eq!(vault.read_long("token", "qa").unwrap(), None);
        for broken in ["", "x", "x 99999999999999999999", "x -1", "x 500"] {
            vault.store.set(&name, broken).unwrap();
            assert_eq!(vault.read_long("token", "qa").unwrap(), None, "{broken}");
        }

        vault.keep_long("token", "qa", "").unwrap();
        assert_eq!(vault.read_long("token", "qa").unwrap().as_deref(), Some(""));
        vault.forget_long("token", "qa").unwrap();
        assert_eq!(vault.read_long("token", "qa").unwrap(), None);
        assert_eq!(vault.store.get(&format!("{name}:0")).unwrap(), None);
    }

    #[test]
    fn a_secret_needs_a_name_a_host_and_a_value_long_enough() {
        let dir = TempDir::new().unwrap();
        let vault = vault(&dir);

        for name in ["", "token", "1TOKEN", "MY-TOKEN", "A B", "{{X}}"] {
            assert!(
                vault
                    .save(secret(name, &["example.com"]), Some("long-enough"))
                    .is_err(),
                "{name}"
            );
        }
        for host in [
            "*",
            "*.com",
            "https://example.com",
            "example.com/path",
            "a b",
            "",
        ] {
            assert!(
                vault
                    .save(secret("TOKEN", &[host]), Some("long-enough"))
                    .is_err(),
                "{host}"
            );
        }

        assert!(vault
            .save(secret("TOKEN", &[]), Some("long-enough"))
            .is_err());
        assert!(vault
            .save(secret("TOKEN", &["example.com"]), Some("short"))
            .is_err());
        assert!(vault.save(secret("TOKEN", &["example.com"]), None).is_err());
        assert!(vault.list().unwrap().is_empty());
    }

    #[test]
    fn a_host_is_allowed_by_its_name_or_by_its_domain() {
        let allowed = vec!["api.example.com".to_string(), "*.corp.example".to_string()];

        for host in [
            "api.example.com",
            "API.EXAMPLE.COM.",
            "a.corp.example",
            "a.b.corp.example",
        ] {
            assert!(host_allowed(host, &allowed), "{host}");
        }
        for host in [
            "example.com",
            "evil-api.example.com",
            "api.example.com.evil.net",
            "corp.example",
            "notcorp.example",
            "xcorp.example",
            "",
        ] {
            assert!(!host_allowed(host, &allowed), "{host}");
        }
    }
}
