//! The versions of the files of the person, kept on this computer apart from Git: when
//! one is saved in the app, before Claude edits it, and before something throws away what
//! it had. Nothing of it leaves the machine.
//!
//! Each file has a folder, named by its path, and each version is a file in it whose name
//! says when it was and why: there is no list to keep in step, so the app and the hooks of
//! several agents can write at once. What may hold secrets is never kept.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::config::HistoryConfig;

/// The folder of the versions, in the one of the data of the app.
const FOLDER: &str = "history";

/// The file that says which one the versions of a folder are of.
const OF: &str = "path.txt";

/// The largest file that is kept.
const BYTES_MAX: u64 = 2 * 1024 * 1024;

/// The most files that are told of a folder.
const FILES_MAX: usize = 300;

/// The tools of Claude that change a file.
const EDITS: [&str; 4] = ["Edit", "MultiEdit", "Write", "NotebookEdit"];

/// Why a version was kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    /// The person saved the file in the app.
    Saved,
    /// It is how the file was when something else had changed it.
    Found,
    /// It is how the file was before Claude edited it.
    BeforeClaude,
    /// It is how the file was before its changes were thrown away, or it was put back.
    BeforeUndo,
}

impl Reason {
    const ALL: [(Self, &'static str); 4] = [
        (Self::Saved, "saved"),
        (Self::Found, "found"),
        (Self::BeforeClaude, "claude"),
        (Self::BeforeUndo, "undo"),
    ];

    fn word(self) -> &'static str {
        Self::ALL
            .iter()
            .find(|(reason, _)| *reason == self)
            .map_or("found", |(_, word)| word)
    }

    fn read(word: &str) -> Option<Self> {
        Self::ALL
            .iter()
            .find(|(_, other)| *other == word)
            .map(|(reason, _)| *reason)
    }
}

/// A version of a file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    /// Tells it from the others of the file: the name it is kept under.
    pub id: String,
    /// When it was kept, in milliseconds since 1970.
    pub at: u64,
    pub reason: Reason,
    pub bytes: u64,
}

/// A file that has versions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    pub path: String,
    /// The last of them.
    pub last: Version,
    pub versions: usize,
    /// Whether the file is still there.
    pub exists: bool,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as u64)
}

fn mark(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .take(8)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// One spelling of a path: a file is the same however it is written.
fn spelled(path: &Path) -> String {
    let path = path.to_string_lossy().replace('\\', "/");
    let path = path.strip_prefix("//?/").unwrap_or(&path);

    if cfg!(windows) {
        path.to_lowercase()
    } else {
        path.to_string()
    }
}

/// Whether the versions of a file may be kept: a whole path of this machine, with nothing
/// private in it.
fn may_keep(path: &Path) -> bool {
    path.is_absolute()
        && !crate::git::is_network(path)
        && !path.to_string_lossy().to_lowercase().starts_with(r"\\?\unc\")
        && !path
            .components()
            .any(|part| part.as_os_str().to_str().is_none_or(crate::tools::is_private))
}

/// The versions of the files, in a folder of the data of the app.
pub struct History {
    root: PathBuf,
    config: HistoryConfig,
}

impl History {
    pub fn new(data_dir: &Path, config: HistoryConfig) -> Self {
        Self {
            root: data_dir.join(FOLDER),
            config,
        }
    }

    /// The one of this person, as their settings are now: for a program that is not the
    /// app, like the hooks of an agent.
    pub fn of_person() -> Self {
        let text = fs::read_to_string(
            crate::config::config_dir().join(crate::config::CONFIG_FILE),
        )
        .unwrap_or_default();
        let config = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}'))
            .ok()
            .and_then(|settings| serde_json::from_value(settings.get("history")?.clone()).ok())
            .unwrap_or_default();

        Self::new(&crate::config::data_dir(), config)
    }

    fn folder(&self, path: &Path) -> PathBuf {
        self.root.join(mark(spelled(path).as_bytes()))
    }

    /// Keeps how a file is now. Nothing is kept of one that is as its last version, that
    /// is too long or is not a text, or that may hold secrets.
    pub fn keep(&self, path: &Path, reason: Reason) -> Option<Version> {
        if !self.config.enabled || !may_keep(path) {
            return None;
        }

        // what a link leads to may be private, whatever the link is called, or one of the
        // folders on the way
        let known = fs::symlink_metadata(path).ok()?;

        if !known.is_file() || !may_keep(&fs::canonicalize(path).ok()?) || known.len() > BYTES_MAX {
            return None;
        }

        let bytes = fs::read(path).ok()?;

        if bytes.contains(&0) {
            return None;
        }

        self.put(path, &bytes, reason).ok().flatten()
    }

    fn put(&self, path: &Path, bytes: &[u8], reason: Reason) -> std::io::Result<Option<Version>> {
        let folder = self.folder(path);
        let mark = mark(bytes);

        if self
            .versions(path)
            .first()
            .is_some_and(|last| last.id.ends_with(&mark))
        {
            return Ok(None);
        }

        crate::paste::private_dir(&folder)?;

        let of = folder.join(OF);

        if !of.exists() {
            let shown = path.to_string_lossy().replace('\\', "/");

            fs::write(of, shown.strip_prefix("//?/").unwrap_or(&shown))?;
        }

        // two in the same instant are told apart by what they hold
        let at = now();
        let id = format!("{at:013}-{}-{mark}", reason.word());
        let draft = folder.join(format!(".{id}.tmp"));
        let mut file = fs::File::create(&draft)?;

        file.write_all(bytes)?;
        drop(file);
        fs::rename(&draft, folder.join(&id))?;
        self.trim(&folder);

        Ok(Some(Version {
            id,
            at,
            reason,
            bytes: bytes.len() as u64,
        }))
    }

    /// The versions in a folder, the last one first.
    fn read(folder: &Path) -> Vec<Version> {
        let mut versions: Vec<Version> = fs::read_dir(folder)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| {
                let id = entry.file_name().into_string().ok()?;
                let mut parts = id.split('-');
                let at = parts.next()?.parse().ok()?;
                let reason = Reason::read(parts.next()?)?;

                Some(Version {
                    at,
                    reason,
                    bytes: entry.metadata().ok()?.len(),
                    id,
                })
            })
            .collect();

        versions.sort_by(|one, other| other.id.cmp(&one.id));
        versions
    }

    /// Takes away what is over the number or the days the person chose.
    fn trim(&self, folder: &Path) -> usize {
        let oldest = now().saturating_sub(
            Duration::from_secs(u64::from(self.config.days.max(1)) * 86_400).as_millis() as u64,
        );
        let versions = Self::read(folder);
        let kept = versions
            .iter()
            .take(self.config.versions.max(1) as usize)
            .take_while(|version| version.at >= oldest)
            .count();

        for version in &versions[kept..] {
            let _ = fs::remove_file(folder.join(&version.id));
        }

        kept
    }

    /// The versions of a file, the last one first.
    pub fn versions(&self, path: &Path) -> Vec<Version> {
        Self::read(&self.folder(path))
    }

    /// The text of a version.
    pub fn text(&self, path: &Path, id: &str) -> Result<String, crate::error::AppError> {
        // the id names a file: only one that is told is read
        let version = self
            .versions(path)
            .into_iter()
            .find(|version| version.id == id)
            .ok_or(crate::error::AppError::new(
                "history.gone",
                "that version is not kept any more",
            ))?;

        fs::read(self.folder(path).join(version.id))
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
            .map_err(|error| crate::error::AppError::new(
                "history.no_read",
                format!("the version could not be read: {error}"),
            ))
    }

    /// Puts a file back as it was in a version. How it is now is kept first, so this can be
    /// undone too; when it cannot be, the file is left as it is.
    pub fn restore(&self, path: &Path, id: &str) -> Result<(), crate::error::AppError> {
        let text = self.text(path, id)?;

        if path.exists() {
            self.keep(path, Reason::BeforeUndo);

            let now = fs::read(path).map_err(|error| error.to_string())?;
            let is_kept = self
                .versions(path)
                .first()
                .is_some_and(|last| last.id.ends_with(&mark(&now)));

            if !is_kept {
                return Err(format!(
                    "{} is not as any version: it was left as it is",
                    path.display()
                )
                .into());
            }
        }

        crate::files::write(path, &text)
    }

    /// The files under a folder that have versions, the last changed first.
    pub fn files(&self, under: &Path) -> Vec<Kept> {
        let mut root = spelled(under);

        if !root.ends_with('/') {
            root.push('/');
        }

        let mut files: Vec<Kept> = fs::read_dir(&self.root)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| {
                let folder = entry.path();
                let path = fs::read_to_string(folder.join(OF)).ok()?;

                if !spelled(Path::new(&path)).starts_with(&root) {
                    return None;
                }

                let versions = Self::read(&folder);

                Some(Kept {
                    last: versions.first()?.clone(),
                    versions: versions.len(),
                    exists: Path::new(&path).is_file(),
                    path,
                })
            })
            .collect();

        files.sort_by(|one, other| other.last.at.cmp(&one.last.at));
        files.truncate(FILES_MAX);
        files
    }

    /// Forgets the versions of a file.
    pub fn forget(&self, path: &Path) -> Result<(), crate::error::AppError> {
        remove(&self.folder(path))
    }

    /// Forgets every version of every file.
    pub fn clear(&self) -> Result<(), crate::error::AppError> {
        remove(&self.root)
    }

    /// Takes away what is too old, once per run, and the folders that are left with
    /// nothing in them.
    pub fn sweep(&self) {
        for entry in fs::read_dir(&self.root).into_iter().flatten().flatten() {
            let folder = entry.path();

            if folder.is_dir() && self.trim(&folder) == 0 {
                let _ = fs::remove_dir_all(folder);
            }
        }
    }
}

fn remove(folder: &Path) -> Result<(), crate::error::AppError> {
    match fs::remove_dir_all(folder) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(crate::error::AppError::new(
                "history.no_clear",
                format!("the history could not be cleared: {error}"),
            ))
        }
        _ => Ok(()),
    }
}

/// The text of a field in what a provider gives a hook. It is searched and not parsed:
/// what a tool is given can be cut short. In a text of its own the quotes of the name
/// would be escaped, so it is not taken for the field.
fn field(input: &str, name: &str) -> Option<String> {
    let name = format!("\"{name}\"");
    let after = input[input.find(&name)? + name.len()..]
        .trim_start()
        .strip_prefix(':')?;

    serde_json::Deserializer::from_str(after)
        .into_iter::<String>()
        .next()?
        .ok()
}

/// The file Claude is about to change, from what its hook is given before it uses a tool.
pub fn edited(input: &str) -> Option<PathBuf> {
    let tool = crate::agents::tool_name(input)?;

    if !EDITS.contains(&tool.as_str()) {
        return None;
    }

    let path = PathBuf::from(field(input, "file_path").or_else(|| field(input, "notebook_path"))?);

    if path.is_absolute() {
        return Some(path);
    }

    Some(Path::new(&field(input, "cwd")?).join(path))
}

/// Keeps how a file is before Claude changes it. It is done by the hook itself, which
/// Claude waits for: later the file is already another.
pub fn before_edit(input: &str) {
    if let Some(path) = edited(input) {
        History::of_person().keep(&path, Reason::BeforeClaude);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_that_leads_to_something_private_is_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let private = dir.path().join(".aws");
        let link = dir.path().join("notes");

        fs::create_dir_all(&private).unwrap();
        fs::write(private.join("config"), "a = 1").unwrap();
        // one made with no privileges: what `mklink /J` makes
        #[cfg(windows)]
        let is_linked = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .args([&link, &private])
            .output()
            .is_ok_and(|done| done.status.success());
        #[cfg(unix)]
        let is_linked = std::os::unix::fs::symlink(&private, &link).is_ok();

        assert!(is_linked);

        let history = History::new(&dir.path().join("data"), HistoryConfig::default());

        assert!(history.keep(&link.join("config"), Reason::Saved).is_none());
        fs::write(dir.path().join("open.txt"), "a = 1").unwrap();
        assert!(history.keep(&dir.path().join("open.txt"), Reason::Saved).is_some());
    }

    struct Place {
        dir: tempfile::TempDir,
        history: History,
    }

    fn place(config: HistoryConfig) -> Place {
        let dir = tempfile::tempdir().unwrap();
        let history = History::new(&dir.path().join("data"), config);

        fs::create_dir(dir.path().join("repo")).unwrap();

        Place { dir, history }
    }

    impl Place {
        fn write(&self, name: &str, text: &str) -> PathBuf {
            let path = self.dir.path().join("repo").join(name);

            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, text).unwrap();
            path
        }

        fn texts(&self, path: &Path) -> Vec<String> {
            self.history
                .versions(path)
                .iter()
                .map(|version| self.history.text(path, &version.id).unwrap())
                .collect()
        }
    }

    #[test]
    fn each_version_is_kept_once_and_the_last_goes_first() {
        let place = place(HistoryConfig::default());
        let path = place.write("a.txt", "one");

        assert!(place.history.keep(&path, Reason::Found).is_some());
        // as it was: nothing new to keep
        assert!(place.history.keep(&path, Reason::Saved).is_none());

        for text in ["two", "one"] {
            std::thread::sleep(Duration::from_millis(2));
            place.write("a.txt", text);
            assert!(place.history.keep(&path, Reason::Saved).is_some());
        }

        assert_eq!(place.texts(&path), ["one", "two", "one"]);
        assert_eq!(place.history.versions(&path)[2].reason, Reason::Found);

        // the same file, however its path is written
        #[cfg(windows)]
        assert_eq!(
            place
                .history
                .versions(Path::new(&path.to_string_lossy().to_uppercase().replace('\\', "/")))
                .len(),
            3
        );
    }

    #[test]
    fn what_may_hold_secrets_or_is_no_text_is_not_kept() {
        let place = place(HistoryConfig::default());

        for name in [".env", ".env.local", "server.key", ".git/config"] {
            let path = place.write(name, "KEY=1");

            assert!(place.history.keep(&path, Reason::Saved).is_none(), "{name}");
        }

        let binary = place.write("a.bin", "a\0b");
        let long = place.write("long.txt", &"x".repeat(BYTES_MAX as usize + 1));

        assert!(place.history.keep(&binary, Reason::Saved).is_none());
        assert!(place.history.keep(&long, Reason::Saved).is_none());
        assert!(place.history.keep(Path::new("a.txt"), Reason::Saved).is_none());
        assert!(!place.dir.path().join("data").exists());
    }

    #[test]
    fn it_can_be_off_and_has_an_end() {
        let off = place(HistoryConfig {
            enabled: false,
            ..HistoryConfig::default()
        });
        let path = off.write("a.txt", "one");

        assert!(off.history.keep(&path, Reason::Saved).is_none());

        let few = place(HistoryConfig {
            versions: 2,
            ..HistoryConfig::default()
        });
        let path = few.write("a.txt", "");

        for text in ["one", "two", "three"] {
            std::thread::sleep(Duration::from_millis(2));
            fs::write(&path, text).unwrap();
            few.history.keep(&path, Reason::Saved);
        }

        assert_eq!(few.texts(&path), ["three", "two"]);

        // one of years ago goes in the next run, and its folder with it
        let old = few.write("old.txt", "x");
        few.history.keep(&old, Reason::Saved).unwrap();
        let folder = few.history.folder(&old);
        let version = few.history.versions(&old).remove(0);

        fs::rename(
            folder.join(&version.id),
            folder.join(version.id.replace(&format!("{:013}", version.at), "0000000001000")),
        )
        .unwrap();
        few.history.sweep();
        assert!(!folder.exists());
        assert_eq!(few.texts(&path).len(), 2);
    }

    #[test]
    fn a_file_put_back_can_be_undone_and_only_told_versions_are_read() {
        let place = place(HistoryConfig::default());
        let path = place.write("a.txt", "one");
        let first = place.history.keep(&path, Reason::Saved).unwrap();

        std::thread::sleep(Duration::from_millis(2));
        place.write("a.txt", "changed elsewhere");
        place.history.restore(&path, &first.id).unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "one");
        assert_eq!(place.texts(&path), ["changed elsewhere", "one"]);

        for id in ["../../repo/a.txt", OF, "", "nothing"] {
            assert!(place.history.text(&path, id).is_err(), "{id}");
            assert!(place.history.restore(&path, id).is_err(), "{id}");
        }

        // a file that is gone comes back
        fs::remove_file(&path).unwrap();
        place.history.restore(&path, &first.id).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "one");

        // with no way to keep how it is, it is left alone
        fs::write(&path, "a\0b").unwrap();
        assert!(place.history.restore(&path, &first.id).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"a\0b");
    }

    #[test]
    fn the_files_of_a_folder_are_told_and_forgotten() {
        let place = place(HistoryConfig::default());
        let one = place.write("one.txt", "1");
        let two = place.write("deep/two.txt", "2");

        place.history.keep(&one, Reason::Saved);
        std::thread::sleep(Duration::from_millis(2));
        place.history.keep(&two, Reason::BeforeClaude);

        let repo = place.dir.path().join("repo");
        let told: Vec<_> = place
            .history
            .files(&repo)
            .into_iter()
            .map(|file| (file.path.rsplit('/').next().unwrap().to_string(), file.versions))
            .collect();

        assert_eq!(told, [("two.txt".to_string(), 1), ("one.txt".to_string(), 1)]);
        // a folder whose name goes on is another
        assert!(place.history.files(&place.dir.path().join("rep")).is_empty());

        place.history.forget(&one).unwrap();
        place.history.forget(&one).unwrap();
        assert_eq!(place.history.files(&repo).len(), 1);
        place.history.clear().unwrap();
        assert!(place.history.files(&repo).is_empty());
    }

    #[test]
    fn the_file_claude_is_about_to_change_is_told_by_its_hook() {
        let root = if cfg!(windows) { "C:/repo" } else { "/repo" };
        let asked = |tool: &str, input: Value| {
            serde_json::json!({ "cwd": root, "tool_name": tool, "tool_input": input }).to_string()
        };
        let path = format!("{root}/a \"b\".ts");

        assert_eq!(
            edited(&asked("Edit", serde_json::json!({ "file_path": path }))),
            Some(PathBuf::from(&path))
        );
        assert_eq!(
            edited(&asked("NotebookEdit", serde_json::json!({ "notebook_path": path }))),
            Some(PathBuf::from(&path))
        );
        assert_eq!(
            edited(&asked("Write", serde_json::json!({ "file_path": "src/a.ts" }))),
            Some(Path::new(root).join("src/a.ts"))
        );
        // the words of a text are not the field, and other tools change no file
        assert_eq!(
            edited(&asked(
                "Edit",
                serde_json::json!({ "aaa": "\"file_path\": \"/etc/x\"", "file_path": path })
            )),
            Some(PathBuf::from(&path))
        );
        assert_eq!(edited(&asked("Read", serde_json::json!({ "file_path": path }))), None);
        assert_eq!(edited("{\"tool_name\":\"Edit\",\"file_pa"), None);
    }
}
