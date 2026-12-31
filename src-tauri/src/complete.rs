//! What a line being written in a terminal can go on with, when it depends on the
//! machine or on the folder: files, branches, scripts, containers.
//!
//! What is fixed of a program (its subcommands and options) is data of the page. Here only
//! things are looked up, one source at a time, named `module:what`. Nothing of the project
//! is ever run: its files are read as text. The few sources that run a program (the one of
//! the service itself) are of modules that are off until the person turns them on, which
//! is looked at here too.

pub mod past;
mod places;
mod programs;
mod projects;

pub use places::{named, Named};
pub use projects::machines;

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::config::CompletionConfig;

/// The most that is given of a source: nobody reads more, and it is filtered as one types.
const MOST: usize = 2000;

/// Something a line can go on with.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub value: String,
    /// What it is, in what holds it: the command of a script, the commit of a branch.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub note: String,
    /// What tells it from the others of its source: `remote`, `folder`, `modified`…
    #[serde(skip_serializing_if = "String::is_empty")]
    pub kind: String,
    /// When it was used or changed, in milliseconds since 1970 or ISO 8601.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub at: String,
}

impl Offer {
    fn new(value: impl Into<String>, note: impl Into<String>) -> Self {
        Self {
            value: value.into(),
            note: note.into(),
            ..Self::default()
        }
    }

    fn of(mut self, kind: &str) -> Self {
        self.kind = kind.into();
        self
    }
}

/// What is asked while a line is written.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Ask {
    /// Where the shell is; the system is asked when it does not tell it.
    pub folder: Option<String>,
    /// What is wanted, each as `module:what`.
    pub sources: Vec<String>,
    /// The word being written, for the ones that depend on it: a path.
    pub word: String,
}

/// Where things are looked up.
struct Place<'a> {
    folder: &'a Path,
    word: &'a str,
    /// Where the shell looks for programs.
    path: Option<&'a OsString>,
    trusted: &'a [String],
    data: &'a Path,
}

/// Whether a module is on. The ones that ask a service, or go out to the network, are off
/// until the person says so.
pub fn is_on(config: &CompletionConfig, module: &str) -> bool {
    config.modules.get(module).copied().unwrap_or(!matches!(
        module,
        "docker" | "cloud" | "machine" | "own"
    ))
}

/// Whether a source is looked up. The folders that `Tab` goes over are by themselves: the
/// rest may be off.
fn is_given(config: &CompletionConfig, source: &str) -> bool {
    let is_path = matches!(source, "basic:files" | "basic:folders");

    config.paths && is_path
        || config.enabled
            && source
                .split_once(':')
                .is_some_and(|(module, _)| is_on(config, module))
}

/// What each source has. One that is off, or not known, has nothing.
pub fn offers(
    config: &CompletionConfig,
    ask: &Ask,
    folder: &Path,
    path: Option<&OsString>,
    trusted: &[String],
    data: &Path,
) -> BTreeMap<String, Vec<Offer>> {
    if !folder.is_absolute() || crate::git::leads_to_network(folder) {
        return BTreeMap::new();
    }

    let place = Place {
        folder,
        word: &ask.word,
        path,
        trusted,
        data,
    };

    std::thread::scope(|scope| {
        let asked: Vec<_> = ask
            .sources
            .iter()
            .take(12)
            .filter(|source| is_given(config, source))
            .map(|source| {
                let place = &place;

                (source, scope.spawn(move || of(source, place)))
            })
            .collect();

        asked
            .into_iter()
            .map(|(source, one)| {
                let mut found = one.join().unwrap_or_default();

                found.retain(|offer| is_plain(&offer.value));
                found.truncate(MOST);

                (source.clone(), found)
            })
            .collect()
    })
}

/// Whether a text can be written in a terminal as it is seen: a name with something a
/// terminal acts on is not offered.
fn is_plain(text: &str) -> bool {
    !text.is_empty()
        && !text.chars().any(|one| {
            one.is_control()
                || matches!(one, '\u{2028}' | '\u{2029}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

fn of(source: &str, place: &Place) -> Vec<Offer> {
    let (module, what) = source.split_once(':').unwrap_or_default();

    match module {
        "basic" => places::of(what, place),
        "docker" | "cloud" | "machine" => programs::of(module, what, place),
        "git" => git(what, place).unwrap_or_default(),
        _ => projects::of(module, what, place),
    }
}

/// What a repository has. One the person has not trusted yet is not read.
fn git(what: &str, place: &Place) -> Result<Vec<Offer>, String> {
    use crate::git;

    git::guard(place.folder, place.trusted)?;

    let dir = place.folder;

    Ok(match what {
        "branches" | "local" => {
            let mut branches = git::branches(dir)?;

            branches.retain(|one| what == "branches" || !one.remote);
            branches.sort_by(|one, other| {
                // the one it is on is seldom the one that is wanted
                (one.remote, one.current)
                    .cmp(&(other.remote, other.current))
                    .then_with(|| other.date.cmp(&one.date))
            });
            branches
                .into_iter()
                .map(|one| Offer {
                    at: one.date,
                    kind: if one.current {
                        "current"
                    } else if one.remote {
                        "remote"
                    } else {
                        "local"
                    }
                    .into(),
                    note: one.subject,
                    value: one.name,
                })
                .collect()
        }
        "remotes" => git::remotes(dir)?
            .into_iter()
            .map(|(name, url)| Offer::new(name, url))
            .collect(),
        "tags" => git::tags(dir)?
            .into_iter()
            .map(|(name, subject)| Offer::new(name, subject))
            .collect(),
        "commits" => git::log(dir, 40, 0)?
            .into_iter()
            .map(|one| Offer {
                at: one.date,
                ..Offer::new(one.hash, one.subject)
            })
            .collect(),
        "stashes" => git::stashes(dir)?
            .into_iter()
            .map(|one| Offer::new(format!("stash@{{{}}}", one.index), one.message))
            .collect(),
        "changed" | "staged" => {
            let status = git::status(dir)?;
            let root = PathBuf::from(&status.root);

            status
                .files
                .into_iter()
                .filter_map(|file| {
                    let state = if what == "staged" {
                        file.staged
                    } else {
                        file.unstaged
                    }?;
                    let value = places::from(dir, &root.join(&file.path))?;

                    Some(Offer::new(value, "").of(&state))
                })
                .collect()
        }
        _ => Vec::new(),
    })
}

/// Which of some programs a shell started now would find.
pub fn installed(names: &[String]) -> Vec<String> {
    let path = std::env::var_os("PATH").unwrap_or_default();

    names
        .iter()
        .take(100)
        .filter(|name| crate::runtime::find(name, &path).is_some())
        .cloned()
        .collect()
}

/// The folder of the files of the person, one for each program of their own.
pub fn own_dir() -> PathBuf {
    crate::config::config_dir().join("completions")
}

/// What the person wrote of their own programs: the text of each file, by its name. The
/// page reads it, and says which ones it could not.
pub fn own(dir: &Path) -> BTreeMap<String, String> {
    let Ok(files) = std::fs::read_dir(dir) else {
        return BTreeMap::new();
    };

    files
        .flatten()
        .map(|file| file.path())
        .filter(|path| path.extension().is_some_and(|ending| ending == "json"))
        .take(100)
        .filter_map(|path| {
            Some((
                path.file_stem()?.to_string_lossy().into_owned(),
                projects::text(&path)?,
            ))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on() -> CompletionConfig {
        CompletionConfig {
            enabled: true,
            ..CompletionConfig::default()
        }
    }

    fn asked(config: &CompletionConfig, folder: &Path, source: &str) -> Vec<Offer> {
        let ask = Ask {
            sources: vec![source.into()],
            ..Ask::default()
        };

        offers(config, &ask, folder, None, &[], folder)
            .remove(source)
            .unwrap_or_default()
    }

    #[test]
    fn nothing_is_looked_up_while_it_is_off() {
        let dir = tempfile::tempdir().unwrap();

        std::fs::write(dir.path().join("a.txt"), "").unwrap();

        assert_eq!(asked(&on(), dir.path(), "basic:files").len(), 1);
        let off = CompletionConfig {
            enabled: false,
            paths: false,
            ..CompletionConfig::default()
        };

        assert_eq!(asked(&off, dir.path(), "basic:files"), []);

        // the folders are gone over with the rest off, and nothing else is told
        let paths = CompletionConfig { paths: true, ..off };

        assert_eq!(asked(&paths, dir.path(), "basic:files").len(), 1);
        assert_eq!(asked(&paths, dir.path(), "basic:variables"), []);

        let mut without = on();

        without.paths = false;
        without.modules.insert("basic".into(), false);
        assert_eq!(asked(&without, dir.path(), "basic:files"), []);
    }

    #[test]
    fn what_asks_a_service_is_off_until_it_is_turned_on() {
        let mut config = on();

        for module in ["docker", "cloud", "machine", "own"] {
            assert!(!is_on(&config, module), "{module}");
        }
        assert!(is_on(&config, "git"));

        config.modules.insert("docker".into(), true);
        assert!(is_on(&config, "docker"));
    }

    #[test]
    fn a_name_a_terminal_would_act_on_is_not_offered() {
        for bad in ["", "a\u{1b}[2J", "a\nb", "a\u{202e}gpj.exe"] {
            assert!(!is_plain(bad), "{bad:?}");
        }
        assert!(is_plain("Año nuevo (1).txt"));
    }

    #[test]
    fn a_repository_tells_its_branches_its_tags_and_what_changed() {
        let dir = tempfile::tempdir().unwrap();
        let run = |args: &[&str]| {
            let done = std::process::Command::new("git")
                .args(["-c", "user.name=x", "-c", "user.email=x@x", "-c", "commit.gpgsign=false"])
                .args(args)
                .current_dir(dir.path())
                .output()
                .unwrap();

            assert!(done.status.success(), "{args:?} {done:?}");
        };

        run(&["init", "-q", "-b", "main"]);
        std::fs::create_dir(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("src/one.ts"), "1").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "first"]);
        run(&["branch", "feature/users"]);
        run(&["tag", "v1"]);
        run(&["remote", "add", "origin", "https://example.com/x.git"]);
        std::fs::write(dir.path().join("src/one.ts"), "2").unwrap();
        std::fs::write(dir.path().join("two words.md"), "").unwrap();

        let values = |source: &str, folder: &Path| -> Vec<String> {
            asked(&on(), folder, source)
                .into_iter()
                .map(|one| one.value)
                .collect()
        };
        let branches = values("git:branches", dir.path());

        assert_eq!(branches, ["feature/users", "main"]);
        assert_eq!(values("git:tags", dir.path()), ["v1"]);
        assert_eq!(values("git:remotes", dir.path()), ["origin"]);
        assert_eq!(values("git:commits", dir.path()).len(), 1);

        let mut changed = values("git:changed", dir.path());

        changed.sort();
        assert_eq!(changed, ["src/one.ts", "two words.md"]);
        // as it is written from the folder one is in
        let mut inside = values("git:changed", &dir.path().join("src"));

        inside.sort();
        assert_eq!(inside, ["../two words.md", "one.ts"]);
    }

    #[test]
    fn the_files_of_the_person_are_read_by_their_name() {
        let dir = tempfile::tempdir().unwrap();

        std::fs::write(dir.path().join("deploy.json"), "{}").unwrap();
        std::fs::write(dir.path().join("notes.txt"), "x").unwrap();

        assert_eq!(own(dir.path()).into_keys().collect::<Vec<_>>(), ["deploy"]);
        assert!(own(&dir.path().join("none")).is_empty());
    }
}
