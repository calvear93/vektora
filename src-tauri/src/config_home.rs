//! The folder the settings of the person live in, when they choose one of their own: a
//! folder like any other, that may be a repository and go from one machine to another.
//!
//! Which folder it is cannot be said inside it: a small file beside the settings the app
//! starts with (`home.json`) says it. It is read once: a folder chosen now is used from the
//! next start, so that nothing that is open is left writing in two places.
//!
//! The values of the secrets never go in that folder as they are: they stay in the store of
//! the system. They may be put in it sealed with words only the person knows, to be opened
//! on another machine; those words are kept nowhere.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::Aes256Gcm;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::vault::{Secret, Vault};

/// The file that says which folder was chosen, beside the settings the app starts with.
pub const POINTER_FILE: &str = "home.json";

/// The secrets, sealed, in the folder that was chosen.
pub const SEALED_FILE: &str = "secrets.sealed.json";

/// What tells git what is not to be kept of the folder.
const IGNORE_FILE: &str = ".gitignore";

const IGNORED: &str = "# Vektora: copies of what went wrong, and what is half written\n*.bak\n*.broken\n*.tmp\n";

/// The fewest letters the words that seal the secrets have.
pub const SHORTEST_WORDS: usize = 12;

/// How hard the key is to get from the words: what OWASP asks of scrypt.
const LOG_N: u8 = 17;
const BLOCK: u32 = 8;
const PARALLEL: u32 = 1;

/// The most a sealed file may ask of this machine to be opened: one from elsewhere is not
/// believed past it.
const MOST_LOG_N: u8 = 20;

/// What is of one machine, or is made again by itself: it is not taken to the folder.
const LEFT: [&str; 5] = [POINTER_FILE, "data", "webview", "config.schema.json", SEALED_FILE];

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct Pointer {
    folder: String,
}

/// Which folder the settings are in, and which one they will be in.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeState {
    /// The folder the app started with: empty when it is the one of the system.
    pub folder: String,
    /// The one it will start with next: it is another one until Vektora starts again.
    pub next: String,
    /// The folder of the system, where the settings are when none was chosen.
    pub base: String,
    /// Whether the one that was chosen is not there: the app started on the one of the system.
    pub is_missing: bool,
    /// Whether there are sealed secrets in the folder it will start with.
    pub has_sealed: bool,
}

/// What choosing a folder did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chosen {
    /// Whether the folder already had settings: they are the ones used, and nothing was
    /// taken to it.
    pub had_settings: bool,
    /// What was taken to it.
    pub copied: Vec<String>,
}

fn read_pointer(base: &Path) -> Option<PathBuf> {
    let text = std::fs::read_to_string(base.join(POINTER_FILE)).ok()?;
    let pointer: Pointer = serde_json::from_str(&text).ok()?;

    (!pointer.folder.trim().is_empty()).then(|| PathBuf::from(pointer.folder.trim()))
}

/// The folder that was chosen, when it is there: read once, at the first that asks.
pub fn active(base: &Path) -> Option<PathBuf> {
    static ACTIVE: OnceLock<Option<PathBuf>> = OnceLock::new();

    // a test never looks at the folders of who runs it
    if cfg!(test) {
        return None;
    }

    ACTIVE
        .get_or_init(|| read_pointer(base).filter(|folder| folder.is_dir()))
        .clone()
}

fn shown(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Which folder the settings are in, and which one they will be in.
pub fn state(base: &Path, active: Option<&Path>) -> HomeState {
    let next = read_pointer(base);

    HomeState {
        folder: active.map(shown).unwrap_or_default(),
        base: shown(base),
        is_missing: next.as_deref().is_some_and(|folder| !folder.is_dir()),
        has_sealed: next
            .as_deref()
            .is_some_and(|folder| folder.join(SEALED_FILE).is_file()),
        next: next.as_deref().map(shown).unwrap_or_default(),
    }
}

fn write_whole(path: &Path, text: &str) -> Result<(), AppError> {
    let half = path.with_extension("tmp");

    std::fs::write(&half, text)
        .and_then(|()| std::fs::rename(&half, path))
        .map_err(|error| {
            AppError::new("home.not_written", format!("{}: {error}", path.display()))
                .with("name", shown(path))
        })
}

fn copy_all(from: &Path, to: &Path) -> std::io::Result<()> {
    if from.is_dir() {
        std::fs::create_dir_all(to)?;

        for entry in std::fs::read_dir(from)? {
            let entry = entry?;

            copy_all(&entry.path(), &to.join(entry.file_name()))?;
        }

        return Ok(());
    }

    std::fs::copy(from, to).map(|_| ())
}

fn is_left(name: &str) -> bool {
    LEFT.contains(&name)
        || [".bak", ".broken", ".tmp"]
            .iter()
            .any(|end| name.ends_with(end))
}

/// Makes a folder the one of the settings, from the next start. One that has settings
/// already (it comes from another machine) is used as it is; to an empty one the settings
/// of now are taken. Nothing is taken away from where they were.
pub fn choose(base: &Path, from: &Path, folder: &Path) -> Result<Chosen, AppError> {
    let named = || AppError::new("home.not_folder", "it is not a folder").with("name", shown(folder));

    if !folder.is_absolute() {
        return Err(named());
    }

    std::fs::create_dir_all(folder).map_err(|_| named())?;

    let whole = folder.canonicalize().map_err(|_| named())?;

    // inside the folder of the system it would be taken into itself, and deleted with it
    if base
        .canonicalize()
        .is_ok_and(|base| whole.starts_with(&base))
    {
        return Err(AppError::new(
            "home.inside",
            "the folder is inside the one of the settings of the system",
        ));
    }

    let mut chosen = Chosen {
        had_settings: folder.join(crate::config::CONFIG_FILE).is_file(),
        copied: Vec::new(),
    };

    if !chosen.had_settings && from.canonicalize().ok().as_deref() != Some(&whole) {
        let entries = std::fs::read_dir(from)
            .map(|entries| entries.flatten().collect::<Vec<_>>())
            .unwrap_or_default();

        for entry in entries {
            let name = entry.file_name().to_string_lossy().into_owned();

            if is_left(&name) {
                continue;
            }

            copy_all(&entry.path(), &folder.join(&name)).map_err(|error| {
                AppError::new("home.not_written", format!("{name}: {error}")).with("name", name.clone())
            })?;
            chosen.copied.push(name);
        }
        chosen.copied.sort();
    }

    let ignore = folder.join(IGNORE_FILE);

    if !ignore.exists() {
        write_whole(&ignore, IGNORED)?;
    }

    std::fs::create_dir_all(base).ok();
    write_whole(
        &base.join(POINTER_FILE),
        &serde_json::to_string_pretty(&Pointer {
            folder: shown(folder),
        })
        .unwrap_or_default(),
    )?;

    Ok(chosen)
}

/// Goes back to the folder of the system, from the next start. The folder that was chosen
/// stays as it is.
pub fn leave(base: &Path) -> Result<(), AppError> {
    let pointer = base.join(POINTER_FILE);

    if !pointer.exists() {
        return Ok(());
    }

    std::fs::remove_file(&pointer).map_err(|error| {
        AppError::new("home.not_written", format!("{}: {error}", pointer.display()))
            .with("name", shown(&pointer))
    })
}

/// The folder that was chosen: where the secrets are sealed, and what git is run in.
pub fn chosen_folder(base: &Path) -> Result<PathBuf, AppError> {
    read_pointer(base)
        .filter(|folder| folder.is_dir())
        .ok_or_else(|| AppError::new("home.none", "no folder of your own was chosen"))
}

/// A secret with its value: only ever written sealed.
#[derive(Serialize, Deserialize)]
struct Kept {
    #[serde(flatten)]
    secret: Secret,
    value: String,
}

/// What a server gave to go on being known by it: a token of OAuth 2, or the cookies of an
/// environment. Only ever written sealed, and only when the person asks for it.
#[derive(Clone, Serialize, Deserialize)]
pub struct Session {
    kind: String,
    of: String,
    text: String,
}

/// What is shut in the file.
#[derive(Default, Serialize, Deserialize)]
struct Inside {
    secrets: Vec<Kept>,
    sessions: Vec<Session>,
}

/// The kinds of session there are: a file from elsewhere puts nothing else in the store.
const SESSIONS: [&str; 2] = [crate::http_auth::oauth::KEPT, crate::http_cookies::KEPT];

/// The sessions that are kept for the environments of the person.
pub fn sessions(http: &crate::config::HttpConfig, secrets: &Vault) -> Vec<Session> {
    let environments = || std::iter::once("").chain(http.environments.iter().map(|one| one.name.as_str()));
    let tokens = environments().flat_map(|environment| {
        let own = http
            .environments
            .iter()
            .filter(move |one| one.name == environment)
            .flat_map(|one| &one.auth);

        own.chain(&http.auth)
            .map(move |token| (SESSIONS[0], crate::http_auth::oauth::key(environment, &token.name)))
    });
    let cookies = environments().map(|environment| (SESSIONS[1], environment.to_string()));
    let mut places: Vec<_> = tokens.chain(cookies).collect();

    places.sort();
    places.dedup();
    places
        .into_iter()
        .filter_map(|(kind, of)| {
            let text = secrets.read_long(kind, &of).ok()??;

            Some(Session { kind: kind.into(), of, text })
        })
        .collect()
}

/// The secrets, sealed: how the key is made of the words, and what it shuts.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Sealed {
    version: u32,
    kdf: String,
    log_n: u8,
    r: u32,
    p: u32,
    salt: String,
    cipher: String,
    nonce: String,
    sealed: String,
    /// How many there are: it may be known without the words.
    count: usize,
    sealed_at: String,
}

fn broken() -> AppError {
    AppError::new("home.sealed_broken", "the sealed secrets cannot be read")
}

fn key_of(words: &str, salt: &[u8], log_n: u8, r: u32, p: u32) -> Result<[u8; 32], AppError> {
    let params = scrypt::Params::new(log_n, r, p).map_err(|_| broken())?;
    let mut key = [0_u8; 32];

    scrypt::scrypt(words.as_bytes(), salt, &params, &mut key).map_err(|_| broken())?;

    Ok(key)
}

fn seal_with(inside: &Inside, words: &str, log_n: u8) -> Result<String, AppError> {
    let failed = || AppError::new("home.not_sealed", "the secrets could not be sealed");
    let (mut salt, mut nonce) = ([0_u8; 16], [0_u8; 12]);

    getrandom::fill(&mut salt).map_err(|_| failed())?;
    getrandom::fill(&mut nonce).map_err(|_| failed())?;

    let key = key_of(words, &salt, log_n, BLOCK, PARALLEL)?;
    // with no session it is the file of always, that any version opens
    let plain = if inside.sessions.is_empty() {
        serde_json::to_vec(&inside.secrets)
    } else {
        serde_json::to_vec(inside)
    }
    .map_err(|_| failed())?;
    let sealed = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| failed())?
        .encrypt(&nonce.into(), plain.as_ref())
        .map_err(|_| failed())?;

    serde_json::to_string_pretty(&Sealed {
        version: if inside.sessions.is_empty() { 1 } else { 2 },
        kdf: "scrypt".into(),
        log_n,
        r: BLOCK,
        p: PARALLEL,
        salt: STANDARD.encode(salt),
        cipher: "aes-256-gcm".into(),
        nonce: STANDARD.encode(nonce),
        sealed: STANDARD.encode(sealed),
        count: inside.secrets.len(),
        sealed_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    })
    .map_err(|_| failed())
}

fn open_with(text: &str, words: &str) -> Result<Inside, AppError> {
    let sealed: Sealed = serde_json::from_str(text).map_err(|_| broken())?;

    if !matches!(sealed.version, 1 | 2)
        || sealed.kdf != "scrypt"
        || sealed.cipher != "aes-256-gcm"
        || sealed.log_n > MOST_LOG_N
        || sealed.r > 16
        || sealed.p > 4
    {
        return Err(broken());
    }

    let salt = STANDARD.decode(&sealed.salt).map_err(|_| broken())?;
    let nonce: [u8; 12] = STANDARD
        .decode(&sealed.nonce)
        .ok()
        .and_then(|nonce| nonce.try_into().ok())
        .ok_or_else(broken)?;
    let shut = STANDARD.decode(&sealed.sealed).map_err(|_| broken())?;
    let key = key_of(words, &salt, sealed.log_n, sealed.r, sealed.p)?;
    // words that are not the ones, and a file that was touched, look the same: on purpose
    let plain = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| broken())?
        .decrypt(&nonce.into(), shut.as_ref())
        .map_err(|_| AppError::new("home.words", "those are not the words they were sealed with"))?;

    if sealed.version == 1 {
        let secrets = serde_json::from_slice(&plain).map_err(|_| broken())?;

        return Ok(Inside { secrets, sessions: Vec::new() });
    }

    serde_json::from_slice(&plain).map_err(|_| broken())
}

fn check_words(words: &str) -> Result<(), AppError> {
    if words.chars().count() < SHORTEST_WORDS {
        return Err(AppError::new(
            "home.words_short",
            format!("the words have {SHORTEST_WORDS} letters or more"),
        )
        .with("least", SHORTEST_WORDS.to_string()));
    }

    Ok(())
}

/// Writes every secret that has a value, sealed with the words, in the folder. Gives how
/// many. The words are kept nowhere: without them the file cannot be opened by anyone.
pub fn seal(
    folder: &Path,
    secrets: &Vault,
    words: &str,
    sessions: Vec<Session>,
) -> Result<usize, AppError> {
    check_words(words)?;

    let kept = secrets
        .list()?
        .into_iter()
        .filter(|info| info.has_value)
        .filter_map(|info| secrets.value(&info.secret.name).ok())
        .map(|(secret, value)| Kept { secret, value })
        .collect();
    let inside = Inside { secrets: kept, sessions };

    write_whole(&folder.join(SEALED_FILE), &seal_with(&inside, words, LOG_N)?)?;

    Ok(inside.secrets.len())
}

/// Reads the sealed secrets of the folder with the words and keeps each in the store of
/// the system, over the one of the same name. Gives how many.
pub fn unseal(folder: &Path, secrets: &Vault, words: &str) -> Result<usize, AppError> {
    let text = std::fs::read_to_string(folder.join(SEALED_FILE))
        .map_err(|_| AppError::new("home.no_sealed", "there are no sealed secrets in the folder"))?;
    let inside = open_with(&text, words)?;

    for one in &inside.secrets {
        secrets.save(one.secret.clone(), Some(&one.value))?;
    }
    for one in &inside.sessions {
        if SESSIONS.contains(&one.kind.as_str()) {
            secrets.keep_long(&one.kind, &one.of, &one.text)?;
        }
    }

    Ok(inside.secrets.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::MemoryStore;
    use tempfile::TempDir;

    const WORDS: &str = "correct horse battery";

    fn secrets(dir: &Path) -> Vault {
        Vault::new(dir, Box::<MemoryStore>::default())
    }

    fn keep(vault: &Vault, name: &str, value: &str) {
        vault
            .save(
                Secret {
                    name: name.into(),
                    allowed_hosts: vec!["api.example.com".into()],
                    ..Secret::default()
                },
                Some(value),
            )
            .unwrap();
    }

    #[test]
    fn a_folder_is_chosen_and_the_settings_of_now_are_taken_to_it() {
        let (base, home) = (TempDir::new().unwrap(), TempDir::new().unwrap());
        let folder = home.path().join("mine");

        std::fs::write(base.path().join("config.json"), "{\"a\":1}").unwrap();
        std::fs::write(base.path().join("config.json.bak"), "old").unwrap();
        std::fs::write(base.path().join("config.schema.json"), "{}").unwrap();
        std::fs::create_dir_all(base.path().join("themes")).unwrap();
        std::fs::write(base.path().join("themes/night.json"), "{}").unwrap();
        std::fs::create_dir_all(base.path().join("data")).unwrap();
        std::fs::write(base.path().join("data/session.json"), "{}").unwrap();

        let chosen = choose(base.path(), base.path(), &folder).unwrap();

        assert_eq!(
            chosen,
            Chosen {
                had_settings: false,
                copied: vec!["config.json".into(), "themes".into()],
            }
        );
        assert_eq!(std::fs::read_to_string(folder.join("config.json")).unwrap(), "{\"a\":1}");
        assert!(folder.join("themes/night.json").is_file());
        // what is of this machine, and the copies, stay where they were
        assert!(!folder.join("data").exists() && !folder.join("config.json.bak").exists());
        assert!(std::fs::read_to_string(folder.join(".gitignore")).unwrap().contains("*.bak"));
        // nothing was taken away
        assert!(base.path().join("config.json").is_file());

        let told = state(base.path(), None);

        assert_eq!(told.next, shown(&folder));
        assert_eq!(told.folder, "", "it is used from the next start");
        assert!(!told.is_missing && !told.has_sealed);

        leave(base.path()).unwrap();
        assert_eq!(state(base.path(), None).next, "");
        assert!(folder.join("config.json").is_file(), "the folder stays as it is");
    }

    #[test]
    fn a_folder_that_has_settings_is_used_as_it_is() {
        let (base, home) = (TempDir::new().unwrap(), TempDir::new().unwrap());

        std::fs::write(base.path().join("config.json"), "{\"from\":\"here\"}").unwrap();
        std::fs::write(home.path().join("config.json"), "{\"from\":\"there\"}").unwrap();
        std::fs::write(home.path().join(".gitignore"), "mine\n").unwrap();

        let chosen = choose(base.path(), base.path(), home.path()).unwrap();

        assert!(chosen.had_settings && chosen.copied.is_empty());
        assert_eq!(
            std::fs::read_to_string(home.path().join("config.json")).unwrap(),
            "{\"from\":\"there\"}"
        );
        assert_eq!(std::fs::read_to_string(home.path().join(".gitignore")).unwrap(), "mine\n");
    }

    #[test]
    fn a_folder_that_cannot_be_the_one_says_which_trouble_it_is() {
        let base = TempDir::new().unwrap();

        assert_eq!(
            choose(base.path(), base.path(), Path::new("relative/folder")).unwrap_err().code,
            "home.not_folder"
        );
        assert_eq!(
            choose(base.path(), base.path(), &base.path().join("inside")).unwrap_err().code,
            "home.inside"
        );
        assert_eq!(chosen_folder(base.path()).unwrap_err().code, "home.none");

        // one that was chosen and is gone is told, and is not used
        std::fs::write(
            base.path().join(POINTER_FILE),
            serde_json::json!({ "folder": base.path().join("gone") }).to_string(),
        )
        .unwrap();
        assert!(state(base.path(), None).is_missing);
        assert_eq!(chosen_folder(base.path()).unwrap_err().code, "home.none");
    }

    #[test]
    fn secrets_are_sealed_with_words_and_opened_only_with_them() {
        let (here, there, folder) = (
            TempDir::new().unwrap(),
            TempDir::new().unwrap(),
            TempDir::new().unwrap(),
        );
        let mine = secrets(here.path());

        keep(&mine, "API_KEY", "value-of-the-key-0123456789");
        keep(&mine, "TOKEN", "value-of-the-token");

        let kept: Vec<Kept> = ["API_KEY", "TOKEN"]
            .into_iter()
            .map(|name| mine.value(name).unwrap())
            .map(|(secret, value)| Kept { secret, value })
            .collect();
        // lighter than what is written for real: a test does not wait for it
        let inside = Inside { secrets: kept, sessions: Vec::new() };
        let text = seal_with(&inside, WORDS, 10).unwrap();

        assert!(!text.contains("value-of-the-key") && !text.contains("value-of-the-token"));
        assert!(!text.contains(WORDS) && !text.contains("API_KEY"));
        std::fs::write(folder.path().join(SEALED_FILE), &text).unwrap();

        let other = secrets(there.path());

        assert_eq!(
            unseal(folder.path(), &other, "not the words at all").unwrap_err().code,
            "home.words"
        );
        assert!(other.list().unwrap().is_empty(), "nothing is kept of what did not open");
        assert_eq!(unseal(folder.path(), &other, WORDS).unwrap(), 2);

        let (secret, value) = other.value("API_KEY").unwrap();

        assert_eq!(value, "value-of-the-key-0123456789");
        assert_eq!(secret.allowed_hosts, ["api.example.com"]);

        // a file that was touched does not open, whatever the words
        let touched = text.replace("\"count\": 2", "\"count\": 2,\n  \"more\": 1");
        let mut sealed: serde_json::Value = serde_json::from_str(&touched).unwrap();
        let shut = sealed["sealed"].as_str().unwrap().to_string();

        let other = if shut.starts_with('A') { 'B' } else { 'A' };

        sealed["sealed"] = format!("{other}{}", &shut[1..]).into();
        assert!(open_with(&sealed.to_string(), WORDS).is_err());

        // one that asks too much of this machine is not believed
        sealed["sealed"] = shut.into();
        sealed["logN"] = 40.into();
        assert_eq!(
            open_with(&sealed.to_string(), WORDS).err().unwrap().code,
            "home.sealed_broken"
        );
    }

    #[test]
    fn the_open_sessions_go_only_when_they_are_asked_for() {
        let (here, there, folder) = (
            TempDir::new().unwrap(),
            TempDir::new().unwrap(),
            TempDir::new().unwrap(),
        );
        let mine = secrets(here.path());
        let mut http = crate::config::HttpConfig::default();

        http.environments.push(serde_json::from_value(serde_json::json!({ "name": "qa" })).unwrap());
        http.auth.push(serde_json::from_value(serde_json::json!({ "name": "main" })).unwrap());
        mine.keep_long("token", &crate::http_auth::oauth::key("qa", "main"), "the-token").unwrap();
        mine.keep_long("cookies", "qa", "the-cookies").unwrap();
        // of an environment that is not there any more
        mine.keep_long("cookies", "old", "nobody").unwrap();

        let mut found = sessions(&http, &mine);

        assert_eq!(found.len(), 2);
        // a file that was made by hand puts nothing else in the store
        found.push(Session { kind: "proxy".into(), of: "x".into(), text: "y".into() });

        let text = seal_with(&Inside { secrets: Vec::new(), sessions: found }, WORDS, 10).unwrap();

        assert!(text.contains("\"version\": 2") && !text.contains("the-token"));
        std::fs::write(folder.path().join(SEALED_FILE), &text).unwrap();

        let other = secrets(there.path());

        unseal(folder.path(), &other, WORDS).unwrap();
        assert_eq!(other.read_long("cookies", "qa").unwrap().as_deref(), Some("the-cookies"));
        assert_eq!(
            other.read_long("token", &crate::http_auth::oauth::key("qa", "main")).unwrap().as_deref(),
            Some("the-token")
        );
        assert_eq!(other.read_long("proxy", "x").unwrap(), None);
    }

    #[test]
    fn sealing_needs_long_words_and_a_file_to_open() {
        let (here, folder) = (TempDir::new().unwrap(), TempDir::new().unwrap());
        let mine = secrets(here.path());

        assert_eq!(seal(folder.path(), &mine, "short", Vec::new()).unwrap_err().code, "home.words_short");
        assert!(!folder.path().join(SEALED_FILE).exists());
        assert_eq!(unseal(folder.path(), &mine, WORDS).unwrap_err().code, "home.no_sealed");

        std::fs::write(folder.path().join(SEALED_FILE), "not json").unwrap();
        assert_eq!(
            unseal(folder.path(), &mine, WORDS).unwrap_err().code,
            "home.sealed_broken"
        );
    }
}
