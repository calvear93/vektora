//! The versions of a file, and the change of a part of one: the interface works out
//! what the file (or what is staged of it) would say, and it is written here, only if
//! nobody changed it since it was shown.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};

use super::{commit_hash, git, git_raw, inner_path, repository, run, run_paths};

/// The most of a version of a file a viewer is given.
pub(super) const VERSION_BYTES: usize = 1024 * 1024;

/// The most new files whose lines are counted, and the longest of them.
const COUNTED_FILES: usize = 200;
const COUNTED_BYTES: u64 = 512 * 1024;

/// A file before and after a change, for a viewer to set side by side.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileVersions {
    pub original: String,
    pub modified: String,
    /// Whether one of them is not text: neither is given then.
    pub binary: bool,
    /// Whether one of them is longer than what is given of it.
    pub truncated: bool,
    /// What tells each from any other text; nothing for one that is not there. It is
    /// given back with a change, which is made only if it still holds.
    pub original_id: Option<String>,
    pub modified_id: Option<String>,
    /// Why the change is taken or left whole, when it cannot be by parts: `binary`,
    /// `truncated`, `encoding`, `filter` or `link`.
    pub whole: Option<String>,
}

/// What git has under a name.
pub(super) struct Blob {
    pub id: String,
    pub bytes: Vec<u8>,
}

/// Reads files as git keeps them (`HEAD:path`, `:path`), all in one run, with no
/// filter of the repository run on them. Nothing for one that is not there.
pub(super) fn blobs(repo: &Path, names: &[String]) -> Result<Vec<Option<Blob>>, String> {
    let done = ask_for(repo, names, &["cat-file", "--batch"])?;

    if !done.ok {
        return Err(done.err);
    }

    Ok(read_batch(&done.out, names)?
        .into_iter()
        .map(|found| match found {
            Found::Blob(blob) => Some(blob),
            Found::Nothing | Found::TooLarge => None,
        })
        .collect())
}

/// What git answers for a name.
pub(super) enum Found {
    Blob(Blob),
    Nothing,
    /// There is one, past the size that was asked for: it was not read.
    TooLarge,
}

/// Asks `git cat-file` for some names.
fn ask_for(repo: &Path, names: &[String], args: &[&str]) -> Result<super::Raw, String> {
    if names.iter().any(|name| name.contains('\n')) {
        return Err("a name with a line break is not read".into());
    }

    git_raw(repo, args, Some((names.join("\n") + "\n").as_bytes()))
}

/// Reads files as git keeps them, but the ones that weigh `limit` or more: git leaves
/// those out by itself, in the same run. One before 2.50 cannot, and is asked twice.
pub(super) fn blobs_under(repo: &Path, names: &[String], limit: u64) -> Result<Vec<Found>, String> {
    static IS_OLD: AtomicBool = AtomicBool::new(false);

    if !IS_OLD.load(Ordering::Relaxed) {
        let filter = format!("--filter=blob:limit={limit}");
        let done = ask_for(repo, names, &["cat-file", "--batch", &filter])?;

        if done.ok {
            return read_batch(&done.out, names);
        }

        if !done.err.contains("filter") {
            return Err(done.err);
        }

        IS_OLD.store(true, Ordering::Relaxed);
    }

    if sizes(repo, names)?.into_iter().flatten().any(|size| size >= limit) {
        return Ok(names.iter().map(|_| Found::TooLarge).collect());
    }

    Ok(blobs(repo, names)?
        .into_iter()
        .map(|blob| blob.map_or(Found::Nothing, Found::Blob))
        .collect())
}

/// Reads what `git cat-file --batch` answers, a name after another.
fn read_batch(out: &[u8], names: &[String]) -> Result<Vec<Found>, String> {
    let mut rest = out;
    let mut found = Vec::with_capacity(names.len());

    for _ in names {
        let end = rest
            .iter()
            .position(|byte| *byte == b'\n')
            .ok_or("git answered less than it was asked")?;
        let head = String::from_utf8_lossy(&rest[..end]).into_owned();

        rest = &rest[end + 1..];

        let fields: Vec<&str> = head.split(' ').collect();

        // `<id> <type> <size>`; anything else says why there is none
        let size = match fields.as_slice() {
            [id, "blob" | "commit" | "tree" | "tag", size]
                if id.len() >= 40 && id.chars().all(|c| c.is_ascii_hexdigit()) =>
            {
                size.parse::<usize>().ok()
            }
            _ => None,
        };
        let Some(size) = size else {
            found.push(if head.ends_with(" excluded") {
                Found::TooLarge
            } else {
                Found::Nothing
            });
            continue;
        };

        if rest.len() < size + 1 {
            return Err("git answered less than it was asked".into());
        }

        found.push(if fields[1] == "blob" {
            Found::Blob(Blob {
                id: fields[0].to_string(),
                bytes: rest[..size].to_vec(),
            })
        } else {
            Found::Nothing
        });
        rest = &rest[size + 1..];
    }

    Ok(found)
}

/// A file past this is not read to be shown: it would be told too long anyway, and a
/// film or a dump of a database is a gigabyte in memory to say so.
const READ_BYTES: u64 = 32 * 1024 * 1024;

/// What files weigh as git keeps them, all in one run and without reading them:
/// nothing for one that is not there.
pub(super) fn sizes(repo: &Path, names: &[String]) -> Result<Vec<Option<u64>>, String> {
    let done = ask_for(repo, names, &["cat-file", "--batch-check"])?;

    if !done.ok {
        return Err(done.err);
    }

    let said = String::from_utf8_lossy(&done.out);
    let mut lines = said.lines();

    Ok(names
        .iter()
        .map(|_| match lines.next()?.split(' ').collect::<Vec<_>>().as_slice() {
            [_, "blob", size] => size.parse().ok(),
            _ => None,
        })
        .collect())
}

/// What tells the text of a file from any other.
pub(super) fn text_id(bytes: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();

    bytes.hash(&mut hasher);

    format!("{:x}-{:016x}", bytes.len(), hasher.finish())
}

/// The file as it is on the disk; nothing when it is not there. A link is where it
/// goes, as git keeps it, and what is past one is not of the repository.
pub(super) fn on_disk(repo: &Path, path: &str) -> Option<Blob> {
    let file = repo.join(path);
    let bytes = match link_in(repo, path) {
        None => std::fs::read(file).ok()?,
        Some(link) if link == file => std::fs::read_link(file)
            .ok()?
            .to_string_lossy()
            .replace('\\', "/")
            .into_bytes(),
        Some(_) => return None,
    };

    Some(Blob {
        id: text_id(&bytes),
        bytes,
    })
}

/// Whether what is on the disk is not what git keeps, but what a program or a setting
/// of the repository makes of it: a part of one is not a part of the other.
fn is_filtered(repo: &Path, path: &str) -> bool {
    run_paths(
        repo,
        &["check-attr", "-z", "filter", "ident", "working-tree-encoding"],
        &[path.to_string()],
    )
    .is_ok_and(|text| {
        text.split('\0')
            .collect::<Vec<_>>()
            .chunks(3)
            .filter_map(|fields| fields.get(2))
            .any(|value| !matches!(*value, "unspecified" | "unset"))
    })
}

/// The first link on the way to a file of the repository, itself included. A junction
/// of Windows is one too.
fn link_in(repo: &Path, path: &str) -> Option<PathBuf> {
    let mut place = repo.to_path_buf();

    path.split('/').find_map(|part| {
        place.push(part);

        place
            .symlink_metadata()
            .is_ok_and(|known| known.is_symlink())
            .then(|| place.clone())
    })
}

pub(super) fn is_link(repo: &Path, path: &str) -> bool {
    link_in(repo, path).is_some()
}

/// Whether a path is of what git keeps for itself, by any of the names Windows takes
/// for that folder.
fn is_of_git(path: &str) -> bool {
    path.split('/').any(|part| {
        let name = part.trim_end_matches(['.', ' ']);

        name.eq_ignore_ascii_case(".git") || name.eq_ignore_ascii_case("git~1")
    })
}

/// Cuts a text at the most a viewer is given, on a whole character.
fn cut(mut text: String) -> String {
    let mut end = text.len().min(VERSION_BYTES);

    while !text.is_char_boundary(end) {
        end -= 1;
    }

    text.truncate(end);
    text
}

/// A file before and after a change. `source` is `unstaged` (what is staged against
/// the file as it is), `staged` (the last commit against what is staged) or the hash
/// of a commit (its parent against it). A file that was renamed is read from where it
/// was.
/// The text of a file as the repository has it staged: what the changes of an open file
/// are told against, line by line. Empty for a file that is new; nothing for one that is
/// in no repository, that git ignores, or that is not a text short enough to compare.
pub fn base_of(file: &Path) -> Option<String> {
    let (repo, path) = placed(file)?;
    let path = path.as_str();

    match blobs_under(&repo, &[format!(":{path}")], VERSION_BYTES as u64 + 1).ok()?.pop()? {
        // one too long to compare is not read to find that out
        Found::TooLarge => None,
        Found::Blob(blob) => (!blob.bytes.contains(&0))
            .then(|| String::from_utf8(blob.bytes).ok())
            .flatten(),
        // one that git is told to leave alone has no changes to show. No `--` here:
        // with it the path is taken literally, which this command of git does not take;
        // a path of the repository never starts as an option does
        Found::Nothing => git(&repo, &["check-ignore", "--quiet", path])
            .is_ok_and(|done| done.code == Some(1))
            .then(String::new),
    }
}

pub fn versions(
    dir: &Path,
    path: &str,
    source: &str,
    original_path: Option<&str>,
) -> Result<FileVersions, String> {
    let repo = repository(dir)?;
    let path = inner_path(&path.replace('\\', "/")).map(String::from)?;
    let before = match original_path {
        Some(before) => inner_path(&before.replace('\\', "/")).map(String::from)?,
        None => path.clone(),
    };
    let names = match source {
        "unstaged" => vec![format!(":{path}")],
        "staged" => vec![format!("HEAD:{before}"), format!(":{path}")],
        hash => {
            let hash = commit_hash(hash)?;

            vec![format!("{hash}^:{before}"), format!("{hash}:{path}")]
        }
    };
    // weighed before it is read: what is too large to show is not brought to say so
    let on_disk_size = (source == "unstaged" && link_in(&repo, &path).is_none())
        .then(|| std::fs::metadata(repo.join(&path)).ok().map(|about| about.len()))
        .flatten();

    let too_large = || FileVersions {
        truncated: true,
        whole: Some("truncated".into()),
        ..FileVersions::default()
    };

    if on_disk_size.is_some_and(|size| size > READ_BYTES) {
        return Ok(too_large());
    }

    let is_change = matches!(source, "unstaged" | "staged");
    // two questions that do not wait for each other: starting git is most of what a
    // change takes to be shown
    let (found, is_filtered) = std::thread::scope(|scope| {
        let filtered = is_change.then(|| scope.spawn(|| is_filtered(&repo, &path)));

        (
            blobs_under(&repo, &names, READ_BYTES + 1),
            filtered.is_some_and(|asked| asked.join().unwrap_or(true)),
        )
    });
    let found = found?;

    if found.iter().any(|one| matches!(one, Found::TooLarge)) {
        return Ok(too_large());
    }

    let mut read = found.into_iter().map(|one| match one {
        Found::Blob(blob) => Some(blob),
        Found::Nothing | Found::TooLarge => None,
    });
    let original = read.next().flatten();
    let modified = if source == "unstaged" {
        on_disk(&repo, &path)
    } else {
        read.next().flatten()
    };
    let ids = (
        original.as_ref().map(|blob| blob.id.clone()),
        modified.as_ref().map(|blob| blob.id.clone()),
    );
    let bytes = [original, modified].map(|blob| blob.map(|blob| blob.bytes).unwrap_or_default());

    if bytes.iter().any(|bytes| bytes.contains(&0)) {
        return Ok(FileVersions {
            binary: true,
            original_id: ids.0,
            modified_id: ids.1,
            whole: Some("binary".into()),
            ..FileVersions::default()
        });
    }

    let truncated = bytes.iter().any(|bytes| bytes.len() > VERSION_BYTES);
    let is_text = bytes.iter().all(|bytes| std::str::from_utf8(bytes).is_ok());
    let whole = if truncated {
        Some("truncated")
    } else if !is_text {
        Some("encoding")
    } else if is_change && is_link(&repo, &path) {
        Some("link")
    } else if is_filtered {
        Some("filter")
    } else {
        None
    };
    let [original, modified] =
        bytes.map(|bytes| cut(String::from_utf8_lossy(&bytes).into_owned()));

    Ok(FileVersions {
        original,
        modified,
        binary: false,
        truncated,
        original_id: ids.0,
        modified_id: ids.1,
        whole: whole.map(String::from),
    })
}

/// The repository a file is in, and its path in it.
pub(super) fn placed(file: &Path) -> Option<(std::path::PathBuf, String)> {
    let repo = repository(file.parent()?).ok()?;
    let tidy = |path: &Path| path.to_string_lossy().replace('\\', "/");
    let (whole, root) = (tidy(file), tidy(&repo));
    // the same folder may be written with other capitals where the system does not care
    let inner = whole
        .get(..root.len())
        .filter(|start| start.eq_ignore_ascii_case(&root))
        .and_then(|_| whole.get(root.len()..))?
        .trim_start_matches('/');
    let path = inner_path(inner).ok()?.to_string();

    Some((repo, path))
}

/// Stages a text for a file, over the one its changes were told against (`base_of`).
/// Tells whether it did: not when what is staged was another by then, and nothing was
/// written. The file itself is never touched.
pub fn stage_over(file: &Path, base: &str, text: &str) -> Result<bool, crate::error::AppError> {
    let (repo, path) = placed(file)
        .ok_or_else(|| format!("{} is not in a git repository", file.display()))?;

    if is_link(&repo, &path) {
        return Err(format!("{path} is a link: it is taken whole").into());
    }

    // what tells the text that was shown, as git names it: nothing is written for it
    let told = git_raw(&repo, &["hash-object", "--stdin"], Some(base.as_bytes()))?;

    if !told.ok {
        return Err(told.err.into());
    }

    let id = String::from_utf8_lossy(&told.out).trim().to_string();

    if stage_text(&repo, &path, text, Some(&id))?.is_some() {
        return Ok(true);
    }

    // a file git does not know yet has nothing staged, which was shown as an empty text
    Ok(base.is_empty() && stage_text(&repo, &path, text, None)?.is_some())
}

/// What a change of a part is written to: what is staged, or the file itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PartTarget {
    Index,
    File,
}

/// Writes a file, or what is staged of it, with some of its changes taken or left.
/// `expected` is what it was when it was shown. Gives what tells the new text; nothing
/// when it was another by then, and nothing was written.
pub fn write_part(
    dir: &Path,
    path: &str,
    target: PartTarget,
    text: &str,
    expected: Option<&str>,
) -> Result<Option<String>, crate::error::AppError> {
    let repo = repository(dir)?;
    let path = inner_path(&path.replace('\\', "/")).map(String::from)?;

    if is_link(&repo, &path) {
        return Err(format!("{path} is a link: it is taken whole").into());
    }

    match target {
        PartTarget::Index => stage_text(&repo, &path, text, expected),
        PartTarget::File => write_file(&repo, &path, text, expected).map_err(Into::into),
    }
}

/// Writes the file itself, if it is still the one that was shown. Never through a link:
/// it could go out of the repository, or into what git keeps for itself.
pub(super) fn write_file(
    repo: &Path,
    path: &str,
    text: &str,
    expected: Option<&str>,
) -> Result<Option<String>, String> {
    if is_link(repo, path) {
        return Err(format!("{path} is a link, or is past one: it is not written"));
    }
    if is_of_git(path) {
        return Err(format!("{path} is of git itself: it is not written"));
    }
    if on_disk(repo, path).map(|blob| blob.id).as_deref() != expected {
        return Ok(None);
    }

    let file = repo.join(path);

    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder).map_err(|error| format!("{path}: {error}"))?;
    }

    crate::files::write(&file, text)?;

    Ok(Some(text_id(text.as_bytes())))
}

/// Stages a text for a file, whatever the file says.
fn stage_text(
    repo: &Path,
    path: &str,
    text: &str,
    expected: Option<&str>,
) -> Result<Option<String>, crate::error::AppError> {
    let listed = run_paths(repo, &["ls-files", "--stage", "-z"], &[path.to_string()])?;
    // `<mode> <id> <stage>\t<path>`
    let entries: Vec<Vec<&str>> = listed
        .split('\0')
        .filter_map(|line| line.split_once('\t'))
        .filter(|(_, name)| *name == path)
        .map(|(fields, _)| fields.split(' ').collect())
        .collect();
    let (mode, known) = match entries.as_slice() {
        [] => (new_mode(&repo.join(path)), None),
        [entry] if entry.len() == 3 && entry[2] == "0" => (entry[0], Some(entry[1])),
        _ => return Err(crate::error::AppError::new(
            "git.conflict_first",
            format!("{path} has a conflict to settle first"),
        )
        .with("name", path.to_string())),
    };

    if known != expected {
        return Ok(None);
    }

    if !matches!(mode, "100644" | "100755") {
        return Err(format!("{path} is taken whole").into());
    }

    // with no path there is no filter: the text is kept as it is given. Where what is staged
    // has no break that says how its lines end, git is asked, as it is for a whole file
    let asks = text.contains("\r\n")
        && match known {
            Some(id) => !git_raw(repo, &["cat-file", "blob", id], None)?.out.contains(&b'\n'),
            None => true,
        };
    let named = format!("--path={path}");
    let mut args = vec!["hash-object", "-w", "--stdin"];

    if asks {
        args.push(&named);
    }

    let done = git_raw(repo, &args, Some(text.as_bytes()))?;

    if !done.ok {
        return Err(done.err.into());
    }

    let id = String::from_utf8_lossy(&done.out).trim().to_string();

    run(
        repo,
        &[
            "update-index",
            "--add",
            "--cacheinfo",
            &format!("{mode},{id},{path}"),
        ],
    )?;

    Ok(Some(id))
}

/// How a file git does not know yet is kept.
fn new_mode(file: &Path) -> &'static str {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        if std::fs::metadata(file).is_ok_and(|known| known.permissions().mode() & 0o100 != 0) {
            return "100755";
        }
    }

    let _ = file;

    "100644"
}

/// The lines a file gained and lost, staged or not.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCounts {
    pub path: String,
    pub staged: bool,
    pub added: u32,
    pub removed: u32,
}

/// Reads `git diff --numstat -z --no-renames`.
fn parse_counts(text: &str, staged: bool) -> Vec<FileCounts> {
    text.split('\0')
        .filter_map(|line| {
            let mut fields = line.splitn(3, '\t');
            // a file that is not text has a dash for each
            let added = fields.next()?.trim().parse().ok()?;
            let removed = fields.next()?.parse().ok()?;

            Some(FileCounts {
                path: fields.next()?.into(),
                staged,
                added,
                removed,
            })
        })
        .collect()
}

/// How many lines each changed file gained and lost. `untracked` are the files git does
/// not know yet: it does not count them.
pub fn counts(dir: &Path, untracked: &[String]) -> Result<Vec<FileCounts>, String> {
    let repo = repository(dir)?;
    let ask = |staged: bool| {
        let mut args = vec![
            "diff",
            "--numstat",
            "-z",
            "--no-renames",
            "--no-ext-diff",
            "--no-textconv",
            "--ignore-submodules=all",
        ];

        if staged {
            args.push("--cached");
        }

        run(&repo, &args).map(|text| parse_counts(&text, staged))
    };
    // two questions that do not wait for each other
    let (staged, unstaged) = std::thread::scope(|scope| {
        let staged = scope.spawn(|| ask(true));

        (staged.join(), ask(false))
    });
    let mut all = staged.map_err(|_| "git could not be asked")??;

    all.extend(unstaged?);

    for path in untracked.iter().take(COUNTED_FILES) {
        let Ok(inner) = inner_path(path) else {
            continue;
        };
        let file = repo.join(inner);
        let is_short = !is_link(&repo, inner)
            && file
                .symlink_metadata()
                .is_ok_and(|known| known.is_file() && known.len() <= COUNTED_BYTES);

        if let Some(bytes) = is_short.then(|| std::fs::read(&file).ok()).flatten() {
            if !bytes.contains(&0) {
                let ends = bytes.iter().filter(|byte| **byte == b'\n').count();
                let is_open = bytes.last().is_some_and(|byte| *byte != b'\n');

                all.push(FileCounts {
                    path: path.clone(),
                    staged: false,
                    added: u32::try_from(ends + usize::from(is_open)).unwrap_or(u32::MAX),
                    removed: 0,
                });
            }
        }
    }

    Ok(all)
}
