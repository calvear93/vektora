//! Where a repository is, and whether git may work in it. Both are asked before every
//! call, and seldom change: they are kept, and looked at again when what they were read
//! from is another.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use parking_lot::Mutex;

use super::{git, same_folder};

/// The most folders something is kept of; past it, all of it is read again.
const KEPT: usize = 256;

/// Whether a folder is on another machine. Opening one hands the login of the person
/// to that machine, and the folder of a terminal is told by what the terminal prints:
/// git is not run there. The folders of WSL look like a network but are this machine.
pub fn is_network(dir: &Path) -> bool {
    let path = dir.to_string_lossy().replace('\\', "/");
    let Some(rest) = path.strip_prefix("//") else {
        return false;
    };

    // \\?\C:\ and \\.\C:\ are ways to write a local folder; anything else behind
    // them (UNC, GLOBALROOT, a device) can lead to another machine
    if let Some(local) = rest.strip_prefix("?/").or_else(|| rest.strip_prefix("./")) {
        let bytes = local.as_bytes();
        let is_drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';

        return !is_drive;
    }

    let host = rest
        .split('/')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();

    !matches!(host.as_str(), "wsl$" | "wsl.localhost")
}

/// Whether following the links of a path would talk to another machine: a link of a folder
/// that came from elsewhere may lead to one, and Windows hands it the login of the person
/// as soon as it is looked at. Each part is looked at without being followed.
pub fn leads_to_network(path: &Path) -> bool {
    fn leads(path: &Path, hops: usize) -> bool {
        if hops == 0 || is_network(path) {
            return true;
        }

        let mut parts: Vec<&Path> = path.ancestors().collect();

        parts.reverse();
        for part in parts {
            let is_link = part
                .symlink_metadata()
                .is_ok_and(|about| about.file_type().is_symlink());

            if !is_link {
                continue;
            }

            let Ok(target) = part.read_link() else {
                return true;
            };
            // where it leads, and what is left of the way from there
            let next = part
                .parent()
                .unwrap_or(part)
                .join(target)
                .join(path.strip_prefix(part).unwrap_or(Path::new("")));

            return leads(&next, hops - 1);
        }

        false
    }

    leads(path, 40)
}

/// The settings of a repository that name a program for git to run, and the hooks it
/// brings. A repository that came from somewhere else can carry them: they are what
/// the person is asked about before git does anything in it.
const RISKY: &str =
    "^(filter\\..*\\.(clean|smudge|process)|diff\\.(external|.*\\.(command|textconv))|\
merge\\..*\\.driver|gpg\\.(.*\\.)?(program|defaultkeycommand)|\
core\\.(sshcommand|hookspath|fsmonitor|gitproxy|askpass|editor|pager|alternaterefscommand)|\
sequence\\.editor|gc\\.recentobjectshook|trailer\\..*\\.(cmd|command)|\
credential\\.(.*\\.)?helper|uploadpack\\..*|receivepack\\..*|alias\\..*|protocol\\..*|\
hook\\..*\\.command|extensions\\.worktreeconfig|\
remote\\..*\\.(uploadpack|receivepack|vcs))$";

/// The nearest folder up from one that has a `.git`: where git would find a repository.
fn marked(dir: &Path) -> Option<&Path> {
    dir.ancestors()
        .find(|folder| folder.join(".git").symlink_metadata().is_ok())
}

/// The folders git said are a repository, by the folder its `.git` is in.
static ROOTS: LazyLock<Mutex<HashMap<PathBuf, PathBuf>>> = LazyLock::new(Mutex::default);

/// The folder of the repository a folder is in.
pub fn root(dir: &Path) -> Option<PathBuf> {
    // looking at a folder of another machine is already talking to it
    if is_network(dir) {
        return None;
    }

    let place = marked(dir)?;

    if let Some(known) = ROOTS.lock().get(place) {
        return Some(known.clone());
    }

    let done = git(dir, &["rev-parse", "--show-toplevel"]).ok()?;
    let path = done.out.trim();

    if !done.ok || path.is_empty() {
        return None;
    }

    let is_same = same_folder(path, &place.to_string_lossy());
    // git names it with no links in the way: the files that are open were reached by them
    let is_behind_link = !is_same
        && matches!(
            (Path::new(path).canonicalize(), place.canonicalize()),
            (Ok(told), Ok(marked)) if told == marked
        );
    let root = if is_behind_link {
        place.to_path_buf()
    } else {
        PathBuf::from(path)
    };

    // one that is worked on somewhere else (`core.worktree`) is asked for each time
    if is_same || is_behind_link {
        let mut roots = ROOTS.lock();

        if roots.len() >= KEPT {
            roots.clear();
        }

        roots.insert(place.to_path_buf(), root.clone());
    }

    Some(root)
}

/// The folder git keeps the state of a repository in. In a worktree, `.git` is a file
/// that says where it is.
pub fn state_folder(repo: &Path) -> PathBuf {
    let place = repo.join(".git");

    std::fs::read_to_string(&place)
        .ok()
        .and_then(|text| {
            text.strip_prefix("gitdir:")
                .map(|path| repo.join(path.trim()))
        })
        .unwrap_or(place)
}

/// The folder a repository shares with its worktrees: where its settings and its hooks
/// are.
pub(super) fn common_folder(state: &Path) -> PathBuf {
    std::fs::read_to_string(state.join("commondir")).map_or_else(
        |_| state.to_path_buf(),
        |path| state.join(path.trim()),
    )
}

/// The names of the settings of a repository that have git run a program, by the text
/// of those settings when they were read.
type Named = (Vec<u8>, Vec<String>);

static NAMED: LazyLock<Mutex<HashMap<PathBuf, Named>>> = LazyLock::new(Mutex::default);

/// What the settings of a repository are, word for word; nothing when they take in
/// other files, whose changes would not be seen.
fn settings_text(state: &Path, common: &Path) -> Option<Vec<u8>> {
    let mut text = std::fs::read(common.join("config")).ok()?;

    // told apart from none at all: one that appears is another text
    if let Ok(own) = std::fs::read(state.join("config.worktree")) {
        text.push(0);
        text.extend(own);
    }

    let has_others = text
        .windows(b"include".len())
        .any(|part| part.eq_ignore_ascii_case(b"include"));

    (!has_others).then_some(text)
}

/// The settings a repository brings that name a program. Nothing when they could not
/// be read.
fn read_settings(repo: &Path) -> Option<Vec<String>> {
    let done = git(
        repo,
        &[
            "config",
            "--includes",
            "--show-scope",
            "--name-only",
            "--get-regexp",
            RISKY,
        ],
    )
    .ok()?;

    // 1 is how git says that nothing matches
    (done.ok || done.code == Some(1)).then(|| {
        done.out
            .lines()
            .filter_map(|line| line.split_once('\t'))
            .filter(|(scope, _)| matches!(*scope, "local" | "worktree"))
            .map(|(_, name)| name.to_string())
            .collect()
    })
}

/// The same, read again only when the settings are not those of the last time.
fn named_programs(repo: &Path, state: &Path, common: &Path) -> Option<Vec<String>> {
    let Some(text) = settings_text(state, common) else {
        return read_settings(repo);
    };

    if let Some((known, names)) = NAMED.lock().get(repo) {
        if *known == text {
            return Some(names.clone());
        }
    }

    let names = read_settings(repo)?;
    let mut kept = NAMED.lock();

    if kept.len() >= KEPT {
        kept.clear();
    }

    // the text from before it was read: a change in between is seen the next time
    kept.insert(repo.to_path_buf(), (text, names.clone()));

    Some(names)
}

/// What a repository would have git run: the names of its own settings that name a
/// program, and of its hooks. Empty for most repositories.
pub fn risks(repo: &Path) -> Vec<String> {
    let state = state_folder(repo);
    let common = common_folder(&state);
    // every scope a repository writes: its own settings and those of a worktree. What
    // cannot be read is taken for a risk: the question is asked, not skipped
    let mut found = if state.is_dir() && common.is_dir() {
        named_programs(repo, &state, &common)
    } else {
        None
    }
    .unwrap_or_else(|| vec!["settings that could not be read".to_string()]);

    // the hooks are looked at every time: a folder is all there is to read
    if let Ok(entries) = std::fs::read_dir(common.join("hooks")) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();

            // git ships examples, which it does not run
            if !name.ends_with(".sample") && entry.path().is_file() {
                found.push(format!("hook: {name}"));
            }
        }
    }

    found.sort();
    found.dedup();

    found
}
