//! Tells the windows when something changes in the repository they show, so that they
//! ask git then, and not every few seconds. Each window follows one folder at a time.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use serde::Serialize;

pub const CHANGED_EVENT: &str = "watch:changed";

/// The same, of the files a window shows: they may be in no repository.
pub const FILES_EVENT: &str = "watch:files";

/// How long nothing must change for it to be told: a program writes many files at once.
const QUIET: Duration = Duration::from_millis(250);

/// The most it waits while things keep changing.
const LONGEST: Duration = Duration::from_millis(1500);

/// The folders whose changes say nothing: what was installed, or built.
const SKIPPED: [&str; 7] = [
    "node_modules",
    "target",
    ".venv",
    "__pycache__",
    ".vs",
    ".next",
    ".turbo",
];

/// Something changed in the folder a window follows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    /// The folder, as it was asked for.
    pub root: String,
    /// Whether a file of the person changed, and not only what git keeps.
    pub files: bool,
}

/// What a change of a path is about: a file, or what git keeps. Nothing when it does
/// not matter.
fn meaning(path: &Path, root: &Path, git: &[PathBuf]) -> Option<bool> {
    if let Some(inner) = git.iter().find_map(|git| path.strip_prefix(git).ok()) {
        let first = inner.components().next()?.as_os_str().to_string_lossy();
        let name = path.file_name()?.to_string_lossy();
        // the objects come before the reference that names them, and a lock before the
        // file it is for
        let is_noise = matches!(first.as_ref(), "objects" | "logs" | "lfs")
            || Path::new(name.as_ref())
                .extension()
                .is_some_and(|extension| extension == "lock");

        return (!is_noise).then_some(false);
    }

    // the names over the repository are not of it: it may be in a folder called `target`
    let is_skipped = path.strip_prefix(root).unwrap_or(path).components().any(|part| match part {
        Component::Normal(name) => SKIPPED.iter().any(|skipped| name == *skipped),
        _ => false,
    });

    (!is_skipped).then_some(true)
}

/// A path with no `..` in it, as the system tells the ones that change.
fn dunce_of(path: &Path) -> Option<PathBuf> {
    let mut whole = PathBuf::new();

    for part in path.components() {
        if part == Component::ParentDir {
            whole.pop();
        } else {
            whole.push(part);
        }
    }

    whole.is_dir().then_some(whole)
}

/// A folder that is followed. It stops when it is dropped.
struct Followed {
    root: String,
    _watcher: RecommendedWatcher,
}

/// What each window follows, by its label.
#[derive(Default)]
pub struct FolderWatch {
    windows: Mutex<HashMap<String, Followed>>,
}

impl FolderWatch {
    /// Has a window follow a repository instead of the one before. `git` is where git
    /// keeps its state, which in a worktree is another place.
    ///
    /// Gives whether it is followed: not on Linux, where each folder takes a watch of
    /// the few the system has, nor inside of WSL, which does not tell. Who asks looks
    /// every so often then.
    pub fn follow(
        &self,
        window: &str,
        root: &str,
        git: &Path,
        tell: impl Fn(Changed) + Send + 'static,
    ) -> bool {
        let mut windows = self.windows.lock();

        if windows.get(window).is_some_and(|known| known.root == root) {
            return true;
        }

        windows.remove(window);

        if cfg!(target_os = "linux") || root.replace('\\', "/").starts_with("//") {
            return false;
        }

        // the paths are told in the way the folder is written: it is written once
        let folder: PathBuf = Path::new(root).components().collect();
        let state: PathBuf = git.components().collect();
        let (sender, receiver) = channel::<bool>();
        // a worktree keeps apart only what is its own: the references are of the repository
        let common = std::fs::read_to_string(state.join("commondir"))
            .ok()
            .and_then(|said| dunce_of(&state.join(said.trim())));
        let kept: Vec<PathBuf> = [Some(state.clone()), common.clone()]
            .into_iter()
            .flatten()
            .collect();
        let whole = folder.clone();
        let made = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            match event {
                Ok(event) if event.kind.is_access() => {}
                // some were lost: anything may have changed
                Ok(event) if event.need_rescan() => {
                    let _ = sender.send(true);
                }
                Ok(event) => {
                    for path in &event.paths {
                        if let Some(is_file) = meaning(path, &whole, &kept) {
                            let _ = sender.send(is_file);
                        }
                    }
                }
                Err(_) => {
                    let _ = sender.send(true);
                }
            }
        });
        let Ok(mut watcher) = made else {
            return false;
        };

        if watcher.watch(&folder, RecursiveMode::Recursive).is_err() {
            return false;
        }

        if !state.starts_with(&folder) {
            let _ = watcher.watch(&state, RecursiveMode::Recursive);
        }
        if let Some(common) = common.filter(|common| !common.starts_with(&folder)) {
            let _ = watcher.watch(&common.join("refs"), RecursiveMode::Recursive);
            let _ = watcher.watch(&common, RecursiveMode::NonRecursive);
        }

        let name = root.to_string();
        let spawned = std::thread::Builder::new()
            .name("folder-watch".into())
            .spawn(move || {
                // ends when the watcher, which holds the other end, is dropped
                while let Ok(mut files) = receiver.recv() {
                    let since = Instant::now();

                    loop {
                        match receiver.recv_timeout(QUIET) {
                            Ok(is_file) => files |= is_file,
                            Err(RecvTimeoutError::Timeout) => break,
                            Err(RecvTimeoutError::Disconnected) => return,
                        }

                        if since.elapsed() >= LONGEST {
                            break;
                        }
                    }

                    tell(Changed {
                        root: name.clone(),
                        files,
                    });
                }
            });

        if spawned.is_err() {
            return false;
        }

        windows.insert(
            window.to_string(),
            Followed {
                root: root.to_string(),
                _watcher: watcher,
            },
        );

        true
    }

    /// Has a window tell the changes of the files it shows, which may be in no
    /// repository. Not of a folder that holds the ones of the system or all of a
    /// person's: something changes in them all the time, and nobody looks at it.
    pub fn follow_files(
        &self,
        window: &str,
        root: &str,
        tell: impl Fn(Changed) + Send + 'static,
    ) -> bool {
        let folder = Path::new(root);

        if is_wide(folder, dirs::home_dir().as_deref()) || !folder.is_dir() {
            self.windows.lock().remove(&files_of(window));

            return false;
        }

        self.follow(&files_of(window), root, &folder.join(".git"), tell)
    }

    /// Has a window follow no files.
    pub fn leave_files(&self, window: &str) {
        self.windows.lock().remove(&files_of(window));
    }

    /// Has a window follow nothing: it went to a folder with no repository, or closed.
    pub fn leave(&self, window: &str) {
        self.windows.lock().remove(window);
    }
}

/// What the files a window shows are followed by, apart from its repository.
fn files_of(window: &str) -> String {
    format!("{window}/files")
}

/// Whether a folder is a drive, the root, or one the home folder is in.
fn is_wide(folder: &Path, home: Option<&Path>) -> bool {
    let whole: PathBuf = folder.components().collect();
    let parts = |path: &Path| {
        path.components()
            .map(|part| part.as_os_str().to_string_lossy().to_lowercase())
            .collect::<Vec<_>>()
    };

    whole.parent().is_none() || home.is_some_and(|home| parts(home).starts_with(&parts(&whole)))
}

/// Rings when something is written in a folder.
pub struct Bell {
    rung: std::sync::mpsc::Receiver<()>,
    _watcher: RecommendedWatcher,
}

impl Bell {
    /// Waits for a change, for so long at the most. What changed at once is one change.
    pub fn wait(&self, longest: Duration) {
        if self.rung.recv_timeout(longest).is_ok() {
            // a line is written in more than one step
            std::thread::sleep(Duration::from_millis(30));
            while self.rung.try_recv().is_ok() {}
        }
    }
}

/// Has a folder, and not what is under it, tell its changes. None when the system
/// cannot.
pub fn bell(folder: &Path) -> Option<Bell> {
    let (sender, rung) = channel();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if !event.is_ok_and(|event| event.kind.is_access()) {
            let _ = sender.send(());
        }
    })
    .ok()?;

    watcher.watch(folder, RecursiveMode::NonRecursive).ok()?;

    Some(Bell {
        rung,
        _watcher: watcher,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_was_installed_or_locked_says_nothing() {
        let git = [PathBuf::from("/repo/.git")];
        let about = |path: &str| meaning(Path::new(path), Path::new("/repo"), &git);

        assert_eq!(about("/repo/src/one.ts"), Some(true));
        assert_eq!(about("/repo/.git/HEAD"), Some(false));
        assert_eq!(about("/repo/.git/refs/heads/main"), Some(false));
        assert_eq!(about("/repo/.git/index.lock"), None);
        assert_eq!(about("/repo/.git/objects/ab/cd"), None);
        assert_eq!(about("/repo/app/node_modules/x/index.js"), None);
        assert_eq!(about("/repo/target/debug/app"), None);

        let inside = |path: &str| {
            meaning(
                Path::new(path),
                Path::new("/target/app"),
                &[
                    PathBuf::from("/repo/.git/worktrees/app"),
                    PathBuf::from("/repo/.git"),
                ],
            )
        };

        assert_eq!(inside("/target/app/src/one.ts"), Some(true));
        assert_eq!(inside("/target/app/target/one.o"), None);
        assert_eq!(inside("/repo/.git/refs/remotes/origin/main"), Some(false));
        assert_eq!(inside("/repo/.git/worktrees/app/HEAD"), Some(false));
        assert_eq!(inside("/repo/.git/objects/ab"), None);
    }

    #[cfg(not(target_os = "linux"))]
    #[test]
    fn a_change_is_told_once_and_only_while_it_is_followed() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce(dir.path());
        let git = dir.path().join(".git");

        std::fs::create_dir(&git).unwrap();

        let watch = FolderWatch::default();
        let (sender, told) = channel();

        assert!(watch.follow("main", &root, &git, move |change| {
            let _ = sender.send(change);
        }));

        for name in ["one.txt", "two.txt", "three.txt"] {
            std::fs::write(dir.path().join(name), "text").unwrap();
        }

        let change = told.recv_timeout(Duration::from_secs(5)).unwrap();

        assert!(change.files);
        assert_eq!(change.root, root);
        assert!(
            told.recv_timeout(Duration::from_millis(600)).is_err(),
            "the three of them are one change"
        );

        watch.leave("main");
        std::fs::write(dir.path().join("four.txt"), "text").unwrap();
        assert!(told.recv_timeout(Duration::from_millis(600)).is_err());
    }

    #[test]
    fn a_folder_with_everything_in_it_is_not_followed() {
        let home = Path::new("/home/ana");
        let wide = |path: &str| is_wide(Path::new(path), Some(home));

        assert!(wide("/"));
        assert!(wide("/home"));
        assert!(wide("/home/ana/"));
        assert!(!wide("/home/ana/code"));
        assert!(!wide("/srv"));
    }

    #[cfg(not(target_os = "linux"))]
    #[test]
    fn the_files_of_a_window_are_followed_apart_from_its_repository() {
        let dir = tempfile::tempdir().unwrap();
        // the folder of temporary files is in the home folder, and not the other way
        let root = dunce(dir.path());
        let watch = FolderWatch::default();
        let (sender, told) = channel();

        assert!(watch.follow_files("main", &root, move |change| {
            let _ = sender.send(change);
        }));
        // the window goes to a folder with no repository
        watch.leave("main");
        std::fs::write(dir.path().join("one.txt"), "text").unwrap();
        assert!(told.recv_timeout(Duration::from_secs(5)).unwrap().files);

        watch.leave_files("main");
        std::fs::write(dir.path().join("two.txt"), "text").unwrap();
        assert!(told.recv_timeout(Duration::from_millis(600)).is_err());
    }

    #[test]
    fn a_folder_rings_when_something_is_written_in_it() {
        let dir = tempfile::tempdir().unwrap();
        let bell = bell(dir.path()).unwrap();
        let file = dir.path().join("a.state");
        let long = Duration::from_secs(5);
        let since = Instant::now();

        std::fs::write(&file, "working").unwrap();
        bell.wait(long);
        assert!(since.elapsed() < long, "it did not wait for nothing");
    }

    #[cfg(not(target_os = "linux"))]
    fn dunce(path: &Path) -> String {
        path.to_string_lossy().replace('\\', "/")
    }
}
