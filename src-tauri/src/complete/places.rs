//! Files and folders, the programs of the machine, the variables and what was run before.

use std::collections::{BTreeSet, HashMap};
use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use parking_lot::Mutex;

use super::{Offer, Place};

/// How long the programs of a `PATH` are kept: they are thousands of files.
const KEPT: Duration = Duration::from_secs(60);

pub fn of(what: &str, place: &Place) -> Vec<Offer> {
    match what {
        "files" => files(place, false),
        "folders" => files(place, true),
        "programs" => programs(place.path, place.word),
        "variables" => variables(),
        "past" => super::past::of(place.data, place.folder),
        _ => Vec::new(),
    }
}

/// The part of a word that is already a folder, with its last separator.
fn folder_part(word: &str) -> &str {
    word.rfind(['/', '\\']).map_or("", |at| &word[..=at])
}

/// Where a written path leads, from the folder of the shell.
fn written(folder: &Path, part: &str) -> Option<PathBuf> {
    let home = part
        .strip_prefix('~')
        .filter(|rest| rest.starts_with(['/', '\\']));

    if let Some(rest) = home {
        return Some(dirs::home_dir()?.join(rest.trim_start_matches(['/', '\\'])));
    }

    // Bash names the drives of Windows so
    #[cfg(windows)]
    if let [b'/', drive, b'/', ..] = part.as_bytes() {
        if drive.is_ascii_alphabetic() {
            return Some(PathBuf::from(format!("{}:{}", *drive as char, &part[2..])));
        }
    }

    Some(folder.join(part))
}

/// What the folder being written holds, each as the whole word it would be.
fn files(place: &Place, only_folders: bool) -> Vec<Offer> {
    let part = folder_part(place.word);
    let Some(dir) = written(place.folder, part) else {
        return Vec::new();
    };

    // the name of a machine is never looked for: it would be told who asks
    if crate::git::leads_to_network(&dir) {
        return Vec::new();
    }

    let is_hidden_wanted = place.word[part.len()..].starts_with('.');

    crate::files::list(&dir)
        .unwrap_or_default()
        .into_iter()
        .filter(|entry| !only_folders || entry.kind == "dir")
        .filter(|entry| is_hidden_wanted || !entry.hidden)
        .map(|entry| {
            Offer::new(format!("{part}{}", entry.name), "").of(if entry.kind == "dir" {
                "folder"
            } else {
                "file"
            })
        })
        .collect()
}

/// The most that are looked for at once: a line names a few.
const NAMED: usize = 40;

/// A file or a folder that a line of a terminal names.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Named {
    pub path: String,
    pub is_dir: bool,
}

/// Which of some written paths are there, each in its place. They are looked for from the
/// folder of the shell and then from the one of its repository, as git and the tools that
/// run from the root write them. Nothing of another machine is asked for.
pub fn named(folder: &Path, words: &[String]) -> Vec<Option<Named>> {
    let is_near = !crate::git::leads_to_network(folder);
    let root = folder
        .ancestors()
        .filter(|_| is_near)
        .find(|up| up.join(".git").symlink_metadata().is_ok());

    words
        .iter()
        .take(NAMED)
        .map(|word| {
            if !is_near || word.trim().is_empty() {
                return None;
            }

            // git puts a letter before the two sides of a change
            let side = word.strip_prefix("a/").or_else(|| word.strip_prefix("b/"));

            std::iter::once(folder)
                .chain(root)
                .flat_map(|from| {
                    [Some(word.as_str()), side]
                        .into_iter()
                        .flatten()
                        .filter_map(move |part| written(from, part))
                })
                .find_map(|path| look(&path))
        })
        .collect()
}

fn look(path: &Path) -> Option<Named> {
    if crate::git::leads_to_network(path) {
        return None;
    }

    let found = std::fs::metadata(path).ok()?;

    (found.is_file() || found.is_dir()).then(|| Named {
        is_dir: found.is_dir(),
        path: tidy(path),
    })
}

/// A path with its `.` and its `..` taken out, as the app names files.
fn tidy(path: &Path) -> String {
    let mut whole = PathBuf::new();

    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                whole.pop();
            }
            part => whole.push(part),
        }
    }

    whole.to_string_lossy().into_owned()
}

/// A path as it is written from a folder, with `/`.
pub fn from(folder: &Path, path: &Path) -> Option<String> {
    let tidy = |path: &Path| -> Vec<String> {
        path.components()
            .filter(|part| !matches!(part, Component::RootDir | Component::CurDir))
            .map(|part| part.as_os_str().to_string_lossy().into_owned())
            .collect()
    };
    let (here, there) = (tidy(folder), tidy(path));
    let same = |one: &String, other: &String| {
        if cfg!(windows) {
            one.to_lowercase() == other.to_lowercase()
        } else {
            one == other
        }
    };
    let common = here
        .iter()
        .zip(&there)
        .take_while(|(one, other)| same(one, other))
        .count();

    if common == 0 || common == there.len() {
        return None;
    }

    let up = std::iter::repeat_n("..".to_string(), here.len() - common);

    Some(
        up.chain(there[common..].iter().cloned())
            .collect::<Vec<_>>()
            .join("/"),
    )
}

type Programs = Mutex<HashMap<OsString, (Instant, Vec<Offer>)>>;

static PROGRAMS: LazyLock<Programs> = LazyLock::new(Programs::default);

/// The programs a `PATH` leads to that begin with the letter the word does, by name.
fn programs(path: Option<&OsString>, word: &str) -> Vec<Offer> {
    let first = word.chars().next().map(|one| one.to_ascii_lowercase());
    let those = |all: &[Offer]| -> Vec<Offer> {
        all.iter()
            .filter(|one| {
                first.is_none()
                    || one.value.chars().next().map(|name| name.to_ascii_lowercase()) == first
            })
            .cloned()
            .collect()
    };
    let own = std::env::var_os("PATH").unwrap_or_default();
    let path = path.unwrap_or(&own);

    if let Some((at, found)) = PROGRAMS.lock().get(path) {
        if at.elapsed() < KEPT {
            return those(found);
        }
    }

    let mut names = BTreeSet::new();

    for place in std::env::split_paths(path) {
        if !place.is_absolute() || crate::git::is_network(&place) {
            continue;
        }
        for file in std::fs::read_dir(&place).into_iter().flatten().flatten() {
            if let Some(name) = program_name(&file.path()) {
                names.insert(name);
            }
        }
    }

    let found: Vec<Offer> = names.into_iter().map(|name| Offer::new(name, "")).collect();
    let wanted = those(&found);
    let mut kept = PROGRAMS.lock();

    // a terminal seldom has a PATH of its own
    if kept.len() > 8 {
        kept.clear();
    }
    kept.insert(path.clone(), (Instant::now(), found));

    wanted
}

/// What a file is run by, when it is a program.
fn program_name(path: &Path) -> Option<String> {
    if cfg!(windows) {
        let ending = path.extension()?.to_str()?.to_ascii_lowercase();

        ["exe", "cmd", "bat", "com"]
            .contains(&ending.as_str())
            .then(|| path.file_stem().map(|name| name.to_string_lossy().into_owned()))?
    } else {
        crate::runtime::is_program(path)
            .then(|| path.file_name().map(|name| name.to_string_lossy().into_owned()))?
    }
}

/// The names of the variables. Never what they hold.
fn variables() -> Vec<Offer> {
    let names: BTreeSet<String> = std::env::vars_os()
        .map(|(name, _)| name.to_string_lossy().into_owned())
        .filter(|name| !name.starts_with(['=', '_']) && !name.starts_with("VEKTORA_"))
        .collect();

    names.into_iter().map(|name| Offer::new(name, "")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at<'a>(folder: &'a Path, word: &'a str) -> Place<'a> {
        Place {
            folder,
            word,
            path: None,
            trusted: &[],
            data: folder,
        }
    }

    fn values(what: &str, folder: &Path, word: &str) -> Vec<String> {
        of(what, &at(folder, word))
            .into_iter()
            .map(|one| one.value)
            .collect()
    }

    #[test]
    fn what_a_folder_holds_is_told_as_it_would_be_written() {
        let dir = tempfile::tempdir().unwrap();

        std::fs::create_dir_all(dir.path().join("src/app")).unwrap();
        std::fs::write(dir.path().join("src/main.ts"), "").unwrap();
        std::fs::write(dir.path().join("read me.md"), "").unwrap();

        assert_eq!(values("files", dir.path(), ""), ["src", "read me.md"]);
        assert_eq!(values("folders", dir.path(), ""), ["src"]);
        assert_eq!(values("files", dir.path(), "src/m"), ["src/app", "src/main.ts"]);
        assert_eq!(values("folders", dir.path(), "./src/"), ["./src/app"]);
        assert!(values("files", dir.path(), "none/x").is_empty());
    }

    #[test]
    fn the_programs_are_the_ones_that_begin_as_the_word_does() {
        let dir = tempfile::tempdir().unwrap();

        for name in ["Alpha", "beta", "able"] {
            let file = dir.path().join(if cfg!(windows) {
                format!("{name}.exe")
            } else {
                name.into()
            });

            std::fs::write(&file, "").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }

        let path = dir.path().as_os_str().to_owned();
        let found = |word: &str| -> Vec<String> {
            programs(Some(&path), word).into_iter().map(|one| one.value).collect()
        };

        assert_eq!(found("a"), ["Alpha", "able"]);
        // from what was kept
        assert_eq!(found("B"), ["beta"]);
        assert_eq!(found("").len(), 3);
    }

    #[test]
    fn a_folder_of_another_machine_is_never_looked_at() {
        let dir = tempfile::tempdir().unwrap();

        for word in ["//server/share/", r"\\server\share\"] {
            if cfg!(windows) {
                assert!(values("files", dir.path(), word).is_empty(), "{word}");
            }
        }
    }

    #[test]
    fn what_a_line_names_is_looked_for_from_the_folder_and_from_its_repository() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let root = PathBuf::from(root.to_string_lossy().trim_start_matches(r"\\?\"));
        let deep = root.join("web").join("src");

        std::fs::create_dir_all(&deep).unwrap();
        std::fs::create_dir(root.join(".git")).unwrap();
        std::fs::write(deep.join("a.ts"), "").unwrap();
        std::fs::write(root.join("b.md"), "").unwrap();

        let words = [
            "a.ts",
            "../src/./a.ts",
            "web/src/a.ts",
            "b/web/src/a.ts",
            "web",
            "b.md",
            "gone.ts",
            "",
            "//127.0.0.1/none/a.ts",
        ]
        .map(String::from);
        let found = named(&deep, &words);
        let file = |path: PathBuf| {
            Some(Named {
                is_dir: false,
                path: path.to_string_lossy().into_owned(),
            })
        };

        for at in 0..4 {
            assert_eq!(found[at], file(deep.join("a.ts")), "{}", words[at]);
        }
        assert!(found[4].as_ref().unwrap().is_dir);
        assert_eq!(found[5], file(root.join("b.md")));
        assert_eq!(found[6..], [None, None, None]);
        // a file with all of its path, from anywhere
        let whole = deep.join("a.ts").to_string_lossy().into_owned();
        assert_eq!(named(&std::env::temp_dir(), &[whole])[0], file(deep.join("a.ts")));
    }

    #[test]
    fn a_path_is_told_from_the_folder_one_is_in() {
        let root = if cfg!(windows) { "C:/p" } else { "/p" };
        let told = |folder: &str, path: &str| {
            from(
                &Path::new(root).join(folder),
                &Path::new(root).join(path),
            )
        };

        assert_eq!(told("", "a/b.ts").as_deref(), Some("a/b.ts"));
        assert_eq!(told("a", "a/b.ts").as_deref(), Some("b.ts"));
        assert_eq!(told("a/c", "b.ts").as_deref(), Some("../../b.ts"));
        assert_eq!(told("a", "a"), None);
    }

    #[test]
    fn a_variable_is_told_by_its_name_only() {
        let all = variables();

        assert!(all.iter().any(|one| one.value.eq_ignore_ascii_case("path")));
        assert!(all.iter().all(|one| one.note.is_empty()));
    }
}
