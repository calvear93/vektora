//! A file two sides changed at once: what each says, what both started from, and the
//! answer of the person. Nothing is written until there is one, and only over the file
//! that was shown.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::parts::{blobs, on_disk, write_file, Blob};
use super::place::state_folder;
use super::{git, inner_path, repository, run, run_paths};

/// The most of a side that is given.
const SIDE_BYTES: usize = 1024 * 1024;

/// How the two sides of a conflict clash, from the letters of `git status`. "Us" is
/// what the folder is on, whoever wrote it: in a rebase, that is the other branch.
pub(super) fn kind_of(letters: &str) -> Option<&'static str> {
    Some(match letters {
        "UU" => "bothModified",
        "AA" => "bothAdded",
        "DD" => "bothDeleted",
        "UD" => "deletedByThem",
        "DU" => "deletedByUs",
        "AU" => "addedByUs",
        "UA" => "addedByThem",
        _ => return None,
    })
}

/// A side of a conflict, by the name the person knows it by.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Side {
    /// The branch, or the short hash of the commit.
    pub name: String,
    /// The commit it brings, when it is one.
    pub detail: String,
    /// What the file says there; nothing when that side does not have it.
    pub text: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub path: String,
    pub kind: String,
    /// `merge`, `rebase`, `cherryPick` or `revert`; nothing for what came from the
    /// changes put aside.
    pub operation: Option<String>,
    /// What both started from; nothing when the file was not there.
    pub base: Option<String>,
    pub ours: Side,
    pub theirs: Side,
    /// The file as it is, with the marks git left in it.
    pub current: Option<String>,
    /// What tells it from any other text (`parts::text_id`).
    pub current_id: Option<String>,
    /// Why only one side can be taken whole: `binary`, `truncated`, `encoding`, `link`
    /// or `submodule`.
    pub whole: Option<String>,
}

/// What a side is called: a branch, when one points there.
fn name_of(repo: &Path, hash: &str) -> String {
    let named = git(
        repo,
        &[
            "name-rev",
            "--name-only",
            "--no-undefined",
            "--refs=refs/heads/*",
            "--refs=refs/remotes/*",
            hash,
        ],
    );

    match named {
        // `main~3` is a commit of a branch, not the branch
        Ok(done) if done.ok && !done.out.contains(['~', '^']) => {
            let name = done.out.trim();

            name.strip_prefix("remotes/").unwrap_or(name).to_string()
        }
        _ => hash.chars().take(8).collect(),
    }
}

/// What a commit says of itself.
fn subject_of(repo: &Path, hash: &str) -> String {
    run(repo, &["log", "-1", "--format=%s", hash])
        .map(|text| text.trim().to_string())
        .unwrap_or_default()
}

/// The names of both sides, from what git was doing.
fn sides(repo: &Path, operation: Option<&str>) -> (Side, Side) {
    let folder = state_folder(repo);
    let read = |name: &str| {
        std::fs::read_to_string(folder.join(name))
            .ok()
            .and_then(|text| text.lines().next().map(|line| line.trim().to_string()))
            .filter(|line| !line.is_empty())
    };
    let side = |name: String, detail: String| Side {
        name,
        detail,
        text: None,
    };
    let head = || {
        read("HEAD")
            .and_then(|head| head.strip_prefix("ref: refs/heads/").map(String::from))
            .unwrap_or_else(|| name_of(repo, "HEAD"))
    };
    let commit = |name: &str| {
        read(name).map_or_else(Side::default, |hash| {
            side(hash.chars().take(8).collect(), subject_of(repo, &hash))
        })
    };

    match operation {
        Some("merge") => {
            let theirs = read("MERGE_HEAD").unwrap_or_default();

            (
                side(head(), String::new()),
                side(name_of(repo, &theirs), subject_of(repo, &theirs)),
            )
        }
        Some("rebase") => {
            let folder = if folder.join("rebase-merge").is_dir() {
                "rebase-merge"
            } else {
                "rebase-apply"
            };
            let onto = read(&format!("{folder}/onto")).unwrap_or_default();
            let moved = read(&format!("{folder}/head-name")).unwrap_or_default();
            let stopped = read(&format!("{folder}/stopped-sha"))
                .or_else(|| read("REBASE_HEAD"))
                .unwrap_or_default();

            (
                side(name_of(repo, &onto), String::new()),
                side(
                    moved.trim_start_matches("refs/heads/").to_string(),
                    subject_of(repo, &stopped),
                ),
            )
        }
        Some("cherryPick") => (side(head(), String::new()), commit("CHERRY_PICK_HEAD")),
        Some("revert") => (side(head(), String::new()), commit("REVERT_HEAD")),
        _ => (side(head(), String::new()), Side::default()),
    }
}

/// The modes a file in conflict has: a link and a repository inside of another are not
/// text to join.
fn special(modes: &str) -> Option<&'static str> {
    let has = |mode: &str| {
        modes
            .split('\0')
            .any(|entry| entry.starts_with(&format!("{mode} ")))
    };

    if has("160000") {
        Some("submodule")
    } else if has("120000") {
        Some("link")
    } else {
        None
    }
}

/// What there is to settle in a file.
pub fn conflict(dir: &Path, path: &str) -> Result<Conflict, String> {
    let repo = repository(dir)?;
    let path = inner_path(&path.replace('\\', "/")).map(String::from)?;
    let status = super::status(&repo)?;
    let kind = status
        .files
        .iter()
        .find(|file| file.path == path)
        .and_then(|file| file.conflict_kind.clone())
        .ok_or_else(|| crate::error::AppError::new(
            "git.no_conflict",
            format!("{path} has no conflict"),
        )
        .with("name", path.to_string()))?;
    let modes = run_paths(
        &repo,
        &["ls-files", "--unmerged", "-z"],
        std::slice::from_ref(&path),
    )?;
    let stages: Vec<Option<Blob>> = blobs(
        &repo,
        &[1, 2, 3].map(|stage| format!(":{stage}:{path}")).to_vec(),
    )?;
    let current = on_disk(&repo, &path);
    let all = || stages.iter().flatten().chain(current.as_ref());
    let whole = special(&modes).or_else(|| {
        if all().any(|blob| blob.bytes.contains(&0)) {
            Some("binary")
        } else if all().any(|blob| blob.bytes.len() > SIDE_BYTES) {
            Some("truncated")
        } else if all().any(|blob| std::str::from_utf8(&blob.bytes).is_err()) {
            Some("encoding")
        } else {
            None
        }
    });
    // whether each side has it is told even when what it says is not
    let text = |blob: &Option<Blob>| {
        blob.as_ref().map(|blob| {
            if whole.is_some() {
                String::new()
            } else {
                String::from_utf8_lossy(&blob.bytes).into_owned()
            }
        })
    };
    let (ours, theirs) = sides(&repo, status.operation.as_deref());

    Ok(Conflict {
        kind,
        operation: status.operation,
        base: text(&stages[0]),
        ours: Side {
            text: text(&stages[1]),
            ..ours
        },
        theirs: Side {
            text: text(&stages[2]),
            ..theirs
        },
        current: text(&current),
        current_id: current.map(|blob| blob.id),
        whole: whole.map(String::from),
        path,
    })
}

/// How the person settles a conflict.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Resolution {
    /// The file says this. `expected` is what it was when it was shown.
    Text {
        text: String,
        expected: Option<String>,
    },
    /// The file of one side, whole.
    Ours,
    Theirs,
    /// The file goes away.
    Delete,
}

/// Settles a conflict, and tells git so. Gives whether it was: not when the file was
/// changed by someone else since it was shown.
pub fn resolve(dir: &Path, path: &str, resolution: &Resolution) -> Result<bool, String> {
    let known = conflict(dir, path)?;
    let repo = repository(dir)?;
    let paths = std::slice::from_ref(&known.path);

    if known.whole.as_deref() == Some("submodule") {
        return Err(format!(
            "{path} is another repository: it is settled in a terminal"
        ));
    }

    let take = |side: &Side, option: &str| {
        if side.text.is_none() {
            return run_paths(&repo, &["rm", "--quiet"], paths);
        }

        run_paths(&repo, &["checkout", option], paths)?;
        run_paths(&repo, &["add"], paths)
    };

    match resolution {
        Resolution::Text { text, expected } => {
            if write_file(&repo, &known.path, text, expected.as_deref())?.is_none() {
                return Ok(false);
            }

            run_paths(&repo, &["add"], paths)?;
        }
        Resolution::Ours => {
            take(&known.ours, "--ours")?;
        }
        Resolution::Theirs => {
            take(&known.theirs, "--theirs")?;
        }
        Resolution::Delete => {
            run_paths(&repo, &["rm", "--quiet"], paths)?;
        }
    }

    Ok(true)
}

/// Puts a conflict back as git left it, marks and all: what was written to settle it is
/// lost, and the interface asks first.
pub fn reopen(dir: &Path, path: &str) -> Result<(), String> {
    let repo = repository(dir)?;
    let path = inner_path(&path.replace('\\', "/")).map(String::from)?;

    run_paths(&repo, &["checkout", "--merge"], &[path])?;

    Ok(())
}
