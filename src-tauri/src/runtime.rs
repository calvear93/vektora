//! Which Node a terminal would run, and which one its project asks for.
//!
//! The programs are looked for where the shell of the terminal looks for them: its
//! `PATH` (`cwd.rs`), the only thing of its environment that is read. Bun, Deno and
//! Python are looked for too, where a project of theirs is.
//!
//! A program is run to know its version, so where from is chosen with care: only what is
//! in a whole path of this machine, in a folder that is not the one of the project,
//! with nothing of the environment that has it load something, and not for long.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::LazyLock;
use std::time::{Duration, Instant, SystemTime};

use parking_lot::Mutex;
use serde::Serialize;

use crate::git::is_network;

/// How long a program may take to say its version.
const LIMIT: Duration = Duration::from_secs(3);
/// How much of what it says is read, in bytes.
const SAID: u64 = 4 * 1024;
/// How long one that did not say it is left alone.
const ASK_AGAIN: Duration = Duration::from_secs(60);
/// The most programs whose version is kept; past it, they are asked again.
const KEPT: usize = 64;
/// The most of a file that says a version, and of a `package.json`, in bytes.
const VERSION_FILE: u64 = 4 * 1024;
const PACKAGE_FILE: u64 = 1024 * 1024;
/// The longest version that is shown, in characters.
const TEXT: usize = 40;

/// What of the environment has a program load something else as it starts.
const LOADS_MORE: [&str; 2] = ["NODE_OPTIONS", "BUN_OPTIONS"];

/// The files that ask for a Node, in the order they are read.
const ASKS_NODE: [&str; 2] = [".nvmrc", ".node-version"];

/// What runs the code of a project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Node,
    Bun,
    Deno,
    Python,
}

impl Kind {
    /// The names it is run by.
    fn names(self) -> &'static [&'static str] {
        match self {
            Self::Node => &["node"],
            Self::Bun => &["bun"],
            Self::Deno => &["deno"],
            Self::Python if cfg!(windows) => &["python"],
            Self::Python => &["python3", "python"],
        }
    }

    /// The files that tell a project of its own.
    fn marks(self) -> &'static [&'static str] {
        match self {
            // it is told of everywhere
            Self::Node => &[],
            Self::Bun => &["bun.lock", "bun.lockb", "bunfig.toml"],
            Self::Deno => &["deno.json", "deno.jsonc", "deno.lock"],
            Self::Python => &[
                "pyproject.toml",
                "requirements.txt",
                "setup.py",
                "Pipfile",
                "uv.lock",
                ".python-version",
            ],
        }
    }
}

/// A program the terminal would run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub kind: Kind,
    pub path: String,
    /// Nothing when it did not say it.
    pub version: Option<String>,
}

/// The Node a project asks for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Asked {
    /// The name of the file that says it.
    pub file: String,
    pub text: String,
}

/// What a terminal runs the code of its folder with.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellRuntime {
    pub programs: Vec<Found>,
    pub asked: Option<Asked>,
    /// The Node the `engines` of the `package.json` admit.
    pub engines: Option<String>,
    /// Whether the `PATH` is the one the shell started with, whatever it did since.
    pub is_initial: bool,
}

/// What a shell with this `PATH` runs in a folder.
pub fn of(path: &OsStr, folder: Option<&Path>) -> ShellRuntime {
    // a folder of another machine is not looked at: it would be talking to it
    let folder = folder.filter(|folder| folder.is_absolute() && !is_network(folder));
    let places = folder.map(project).unwrap_or_default();
    let programs = std::thread::scope(|scope| {
        let asked: Vec<_> = [Kind::Node, Kind::Bun, Kind::Deno, Kind::Python]
            .into_iter()
            .filter(|kind| *kind == Kind::Node || is_marked(&places, kind.marks()))
            .map(|kind| scope.spawn(move || found(kind, path)))
            .collect();

        asked
            .into_iter()
            .filter_map(|one| one.join().ok().flatten())
            .collect()
    });

    ShellRuntime {
        programs,
        asked: folder.and_then(asked),
        engines: places.iter().find_map(|place| engines(place)),
        is_initial: !cfg!(windows),
    }
}

/// The program of a kind that a `PATH` leads to, with its version.
fn found(kind: Kind, path: &OsStr) -> Option<Found> {
    let program = kind.names().iter().find_map(|name| find(name, path))?;
    let version = VERSIONS.of(&program, LIMIT);

    // where Windows keeps a name that only opens its store: it is no program
    if version.is_none() && is_store_name(&program) {
        return None;
    }

    Some(Found {
        kind,
        path: program.to_string_lossy().into_owned(),
        version,
    })
}

fn is_store_name(program: &Path) -> bool {
    cfg!(windows)
        && program
            .components()
            .any(|part| part.as_os_str() == "WindowsApps")
}

/// The first program of a name in a `PATH`, as a shell would find it. Only whole paths
/// of this machine are looked in: another one depends on where one stands, and what a
/// folder brings is not to be run for being in it.
pub(crate) fn find(name: &str, path: &OsStr) -> Option<PathBuf> {
    let endings: &[&str] = if cfg!(windows) {
        &[".exe", ".bat", ".cmd"]
    } else {
        &[""]
    };

    std::env::split_paths(path)
        .filter(|place| place.is_absolute() && !is_network(place))
        .flat_map(|place| {
            endings
                .iter()
                .map(move |ending| place.join(format!("{name}{ending}")))
        })
        .find(|program| is_program(program))
}

#[cfg(unix)]
pub(crate) fn is_program(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;

    path.metadata()
        .is_ok_and(|file| file.is_file() && file.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
pub(crate) fn is_program(path: &Path) -> bool {
    // a program of the store is a name whose file cannot be opened
    path.metadata()
        .or_else(|_| path.symlink_metadata())
        .is_ok_and(|file| file.is_file())
}

/// A program as it was when it said its version: another one in its place is asked again.
#[derive(PartialEq, Eq, Hash)]
struct Key {
    path: PathBuf,
    /// What it is a link to: a version manager changes only that.
    real: PathBuf,
    changed: Option<SystemTime>,
}

/// The versions that programs said.
#[derive(Default)]
struct Versions(Mutex<HashMap<Key, (Option<String>, Instant)>>);

static VERSIONS: LazyLock<Versions> = LazyLock::new(Versions::default);

impl Versions {
    fn of(&self, program: &Path, limit: Duration) -> Option<String> {
        let key = Key {
            path: program.to_path_buf(),
            real: program
                .canonicalize()
                .unwrap_or_else(|_| program.to_path_buf()),
            changed: program.metadata().and_then(|file| file.modified()).ok(),
        };

        if let Some((version, at)) = self.0.lock().get(&key) {
            if version.is_some() || at.elapsed() < ASK_AGAIN {
                return version.clone();
            }
        }

        // not held while it runs: another terminal does not wait for this one
        let version = said(question(program), limit, SAID)
            .as_deref()
            .and_then(version_of);
        let mut kept = self.0.lock();

        if kept.len() >= KEPT {
            kept.clear();
        }

        kept.insert(key, (version.clone(), Instant::now()));

        version
    }
}

/// A folder that is of no project, and that only the system writes in.
pub(crate) fn neutral() -> PathBuf {
    if cfg!(windows) {
        std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .filter(|folder| folder.is_absolute() && folder.is_dir())
            .unwrap_or_else(std::env::temp_dir)
    } else {
        PathBuf::from("/")
    }
}

/// How a program is asked for its version.
fn question(program: &Path) -> Command {
    let mut command = Command::new(program);

    command
        .arg("--version")
        .current_dir(neutral())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for name in LOADS_MORE {
        command.env_remove(name);
    }
    crate::kernels::quiet(&mut command);

    command
}

/// What a program says, up to some bytes; nothing when it takes longer than it may. It is
/// ended then, with what it started.
pub(crate) fn said(mut command: Command, limit: Duration, most: u64) -> Option<String> {
    let mut child = command.spawn().ok()?;
    #[cfg(windows)]
    let job = crate::kernels::job::Job::of(&child);
    let output = child.stdout.take()?;
    let (told, heard) = mpsc::channel();

    std::thread::spawn(move || {
        let mut said = Vec::new();
        let _ = output.take(most).read_to_end(&mut said);
        let _ = told.send(String::from_utf8_lossy(&said).into_owned());
    });

    let said = heard.recv_timeout(limit).ok();

    // it said all it had to, or it will not: nothing of it stays
    #[cfg(windows)]
    if let Some(job) = &job {
        job.end();
    }
    end(&mut child);

    said
}

/// Ends a program, and on Unix what it started.
fn end(child: &mut Child) {
    #[cfg(unix)]
    let _ = Command::new("kill")
        .args(["-KILL", "--", &format!("-{}", child.id())])
        .stderr(Stdio::null())
        .status();

    let _ = child.kill();
    let _ = child.wait();
}

/// The version in what a program says: `v22.11.0`, `Python 3.12.1`, `deno 2.1.4 (…)`.
fn version_of(said: &str) -> Option<String> {
    said.split_whitespace()
        .map(|word| word.trim_start_matches('v'))
        .find(|word| {
            word.starts_with(|first: char| first.is_ascii_digit())
                && word.contains('.')
                && word
                    .chars()
                    .all(|one| one.is_ascii_alphanumeric() || ".-+".contains(one))
        })
        .map(clipped)
}

fn clipped(text: &str) -> String {
    text.chars().take(TEXT).collect()
}

/// The folders of the project a folder is in, from it up to its repository. With no
/// repository, only the folder: what is over it may have nothing to do with it.
fn project(folder: &Path) -> Vec<&Path> {
    let up: Vec<&Path> = folder.ancestors().collect();
    let last = up
        .iter()
        .position(|place| place.join(".git").symlink_metadata().is_ok())
        .unwrap_or(0);

    up[..=last].to_vec()
}

fn is_marked(places: &[&Path], marks: &[&str]) -> bool {
    places
        .iter()
        .any(|place| marks.iter().any(|mark| place.join(mark).is_file()))
}

/// The start of a file, when it is one.
fn start_of(path: &Path, limit: u64) -> Option<String> {
    // not opened before it is known to be a file: a pipe would never end
    if !path.metadata().ok()?.is_file() {
        return None;
    }

    let mut bytes = Vec::new();

    std::fs::File::open(path)
        .ok()?
        .take(limit)
        .read_to_end(&mut bytes)
        .ok()?;

    Some(String::from_utf8_lossy(&bytes).into_owned())
}

/// The Node the nearest file up from a folder asks for, as the version managers look
/// for it.
fn asked(folder: &Path) -> Option<Asked> {
    folder.ancestors().find_map(|place| {
        ASKS_NODE.iter().find_map(|file| {
            let text = start_of(&place.join(file), VERSION_FILE)?;
            let line = text
                .trim_start_matches('\u{feff}')
                .lines()
                .map(|line| line.split('#').next().unwrap_or_default().trim())
                .find(|line| !line.is_empty())?;

            shown(line).map(|text| Asked {
                file: (*file).to_string(),
                text,
            })
        })
    })
}

/// The Node the `package.json` of a folder admits.
fn engines(place: &Path) -> Option<String> {
    let text = start_of(&place.join("package.json"), PACKAGE_FILE)?;
    let package: serde_json::Value =
        serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;

    package["engines"]["node"].as_str().and_then(shown)
}

/// A text of a file of the project, when it can be shown as a version.
fn shown(text: &str) -> Option<String> {
    let text = text.trim();

    (!text.is_empty() && !text.contains(char::is_control)).then(|| clipped(text))
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::fs;

    /// A program that is not the one its name says: a script that does what is told.
    fn fake(folder: &Path, name: &str, windows: &str, unix: &str) -> PathBuf {
        fs::create_dir_all(folder).unwrap();

        if cfg!(windows) {
            let program = folder.join(format!("{name}.cmd"));

            fs::write(&program, format!("@echo off\r\n{windows}\r\n")).unwrap();
            program
        } else {
            let program = folder.join(name);

            fs::write(&program, format!("#!/bin/sh\n{unix}\n")).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;

                fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
            }
            program
        }
    }

    fn says(folder: &Path, name: &str, version: &str) -> PathBuf {
        let line = format!("echo {version}");

        fake(folder, name, &line, &line)
    }

    fn path_of(places: &[&Path]) -> std::ffi::OsString {
        std::env::join_paths(places).unwrap()
    }

    #[test]
    fn the_first_program_of_the_path_is_the_one() {
        let root = tempfile::tempdir().unwrap();
        let (one, two) = (root.path().join("one"), root.path().join("two"));

        says(&one, "node", "v20.9.0");
        says(&two, "node", "v22.11.0");

        let version = |path: &OsStr| {
            let runtime = of(path, None);

            assert_eq!(runtime.programs.len(), 1);
            runtime.programs[0].version.clone().unwrap()
        };

        assert_eq!(version(&path_of(&[&one, &two])), "20.9.0");
        assert_eq!(version(&path_of(&[&two, &one])), "22.11.0");
        assert!(of(&path_of(&[root.path()]), None).programs.is_empty());
    }

    #[test]
    fn what_is_not_a_whole_path_of_this_machine_is_not_looked_in() {
        // the tests run in the folder of the crate: a relative one leads somewhere
        let inside = tempfile::tempdir_in(".").unwrap();
        let relative = Path::new(inside.path().file_name().unwrap());

        says(inside.path(), "node", "v1.2.3");
        assert!(relative.is_dir());

        for path in [relative, &Path::new(".").join(relative), Path::new("")] {
            assert_eq!(find("node", path.as_os_str()), None, "{path:?}");
        }
        assert_eq!(find("node", OsStr::new(r"\\server\share")), None);
        assert!(find("node", &path_of(&[&inside.path().canonicalize().unwrap()])).is_some());
    }

    #[test]
    fn a_program_that_does_not_answer_is_ended() {
        let root = tempfile::tempdir().unwrap();
        // it leaves a file behind if it is let to go on
        let left = root.path().join("left");
        let program = fake(
            root.path(),
            "node",
            &format!(
                "%SystemRoot%\\System32\\ping -n 4 127.0.0.1 >nul\r\necho x>\"{}\"",
                left.display()
            ),
            &format!("sleep 3\necho x >'{}'", left.display()),
        );
        let started = Instant::now();
        let versions = Versions::default();

        assert_eq!(versions.of(&program, Duration::from_millis(400)), None);
        assert!(started.elapsed() < Duration::from_secs(2));

        // nor is it asked again at once
        let again = Instant::now();

        assert_eq!(versions.of(&program, Duration::from_secs(20)), None);
        assert!(again.elapsed() < Duration::from_millis(300));

        std::thread::sleep(Duration::from_secs(4));
        assert!(!left.exists(), "it went on after its time");
    }

    #[test]
    fn a_program_is_asked_once_until_it_changes() {
        let root = tempfile::tempdir().unwrap();
        let count = root.path().join("count");
        let write = |version: &str| {
            fake(
                root.path(),
                "node",
                &format!("echo x>>\"{}\"\r\necho {version}", count.display()),
                &format!("echo x >>'{}'\necho {version}", count.display()),
            )
        };
        let versions = Versions::default();
        let program = write("v20.9.0");
        let asked = || fs::read_to_string(&count).unwrap().lines().count();

        for _ in 0..3 {
            assert_eq!(versions.of(&program, LIMIT).as_deref(), Some("20.9.0"));
        }
        assert_eq!(asked(), 1);

        write("v22.11.0");
        fs::File::options()
            .write(true)
            .open(&program)
            .unwrap()
            .set_modified(SystemTime::now() + Duration::from_secs(5))
            .unwrap();
        assert_eq!(versions.of(&program, LIMIT).as_deref(), Some("22.11.0"));
        assert_eq!(asked(), 2);
    }

    #[test]
    fn a_program_is_asked_away_from_the_project() {
        let root = tempfile::tempdir().unwrap();
        let program = fake(root.path(), "node", "echo %CD%", "pwd");
        let said = said(question(&program), LIMIT, SAID).unwrap();

        assert_eq!(
            Path::new(said.trim()).canonicalize().unwrap(),
            neutral().canonicalize().unwrap()
        );

        // and nothing has it load something
        let command = question(&program);
        let dropped: Vec<_> = command
            .get_envs()
            .filter(|(_, value)| value.is_none())
            .map(|(name, _)| name.to_string_lossy().into_owned())
            .collect();

        assert!(dropped.contains(&"NODE_OPTIONS".to_string()), "{dropped:?}");
    }

    #[test]
    fn the_version_is_read_from_what_each_program_says() {
        for (said, version) in [
            ("v22.11.0\n", Some("22.11.0")),
            ("Python 3.12.1", Some("3.12.1")),
            (
                "deno 2.1.4 (stable, release, x86_64)\nv8 13.0.245",
                Some("2.1.4"),
            ),
            ("1.1.34", Some("1.1.34")),
            ("v23.0.0-nightly2024", Some("23.0.0-nightly2024")),
            ("Python was not found; run without arguments", None),
            ("", None),
        ] {
            assert_eq!(version_of(said).as_deref(), version, "{said}");
        }
    }

    #[test]
    fn a_project_says_the_node_it_wants() {
        let root = tempfile::tempdir().unwrap();
        let inner = root.path().join("api/src");

        fs::create_dir_all(&inner).unwrap();
        fs::create_dir(root.path().join(".git")).unwrap();
        fs::write(
            root.path().join(".nvmrc"),
            "# the one of the team\nv22.11 # lts\n",
        )
        .unwrap();
        fs::write(
            root.path().join("package.json"),
            r#"{ "engines": { "node": ">=20" } }"#,
        )
        .unwrap();

        let runtime = of(OsStr::new(""), Some(&inner));

        assert_eq!(
            runtime.asked,
            Some(Asked {
                file: ".nvmrc".into(),
                text: "v22.11".into()
            })
        );
        assert_eq!(runtime.engines.as_deref(), Some(">=20"));

        // the nearest one goes first
        fs::write(root.path().join("api/.node-version"), "20").unwrap();
        assert_eq!(asked(&inner).unwrap().file, ".node-version");
    }

    #[test]
    fn a_file_that_says_no_version_says_nothing() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path();

        fs::create_dir(folder.join(".git")).unwrap();
        fs::write(folder.join("package.json"), "{ not json").unwrap();
        assert_eq!(engines(folder), None);
        fs::write(folder.join("package.json"), r#"{"engines":{"node":20}}"#).unwrap();
        assert_eq!(engines(folder), None);
        fs::create_dir(folder.join(".nvmrc")).unwrap();
        assert_eq!(start_of(&folder.join(".nvmrc"), 10), None);
        assert_eq!(shown("\u{1b}[31m"), None);
        assert_eq!(shown(&"1".repeat(500)).unwrap().len(), TEXT);
    }

    #[test]
    fn the_others_are_told_only_in_a_project_of_theirs() {
        let root = tempfile::tempdir().unwrap();
        let bin = root.path().join("bin");
        let inner = root.path().join("project/src");
        let python = Kind::Python.names()[0];

        fs::create_dir_all(&inner).unwrap();
        for (name, version) in [("node", "v22.1.0"), ("bun", "1.2.3"), (python, "3.12.1")] {
            says(&bin, name, version);
        }

        let kinds = || {
            of(&path_of(&[&bin]), Some(&inner))
                .programs
                .into_iter()
                .map(|found| found.kind)
                .collect::<Vec<_>>()
        };

        // with no repository, what is over the folder is not of its project
        fs::write(root.path().join("project/bun.lock"), "").unwrap();
        assert_eq!(kinds(), [Kind::Node]);
        fs::create_dir(root.path().join("project/.git")).unwrap();
        assert_eq!(kinds(), [Kind::Node, Kind::Bun]);
        fs::write(inner.join("requirements.txt"), "").unwrap();
        assert_eq!(kinds(), [Kind::Node, Kind::Bun, Kind::Python]);
    }
}
