//! The story of a file: who wrote each line, the commits that changed it, and what is
//! inside of the changes put aside.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::parts::{blobs_under, placed, Found, VERSION_BYTES};
use super::{
    branch_name, changed_files, commit_hash, inner_path, repository, run, run_paths, ChangedFile,
};

/// Lines that follow each other and were written by the same commit.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlamePart {
    /// The first line, from 1, and how many there are.
    pub line: u32,
    pub count: u32,
    /// The hash; nothing for lines that are in no commit yet.
    pub hash: Option<String>,
    pub author: String,
    /// Seconds since 1970.
    pub time: i64,
    pub subject: String,
    /// What the file was called in that commit.
    pub path: String,
    /// The commit before it that has the file, to go on back; none in the one that made it.
    pub previous: Option<String>,
    /// What the file was called there.
    pub previous_path: Option<String>,
}

/// Who wrote each line of a file, and what the file is called in its repository.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileBlame {
    /// The top of the repository.
    pub dir: String,
    pub path: String,
    pub parts: Vec<BlamePart>,
}

/// Reads `git blame --porcelain`.
fn parse_blame(text: &str) -> Vec<BlamePart> {
    // what is said of a commit is said once, the first time it comes up
    let mut known: HashMap<String, BlamePart> = HashMap::new();
    let mut parts: Vec<BlamePart> = Vec::new();
    let mut hash = String::new();
    let mut line = 0;

    for row in text.lines() {
        // the text of the line, which ends what is said of it
        if row.starts_with('\t') {
            let said = known.get(&hash).cloned().unwrap_or_default();
            let own = (!hash.chars().all(|letter| letter == '0')).then(|| hash.clone());

            match parts.last_mut() {
                Some(last) if last.hash == own && last.line + last.count == line => {
                    last.count += 1;
                }
                _ => parts.push(BlamePart {
                    line,
                    count: 1,
                    hash: own,
                    ..said
                }),
            }

            continue;
        }

        let (name, value) = row.split_once(' ').unwrap_or((row, ""));

        if name.len() >= 40 && name.chars().all(|letter| letter.is_ascii_hexdigit()) {
            hash = name.to_string();
            line = value
                .split(' ')
                .nth(1)
                .and_then(|number| number.parse().ok())
                .unwrap_or(0);
            known.entry(hash.clone()).or_default();
        } else if let Some(entry) = known.get_mut(&hash) {
            match name {
                "author" => entry.author = value.into(),
                "author-time" => entry.time = value.parse().unwrap_or(0),
                "summary" => entry.subject = value.into(),
                "filename" => entry.path = value.into(),
                "previous" => {
                    if let Some((hash, path)) = value.split_once(' ') {
                        entry.previous = Some(hash.into());
                        entry.previous_path = Some(path.into());
                    }
                }
                _ => {}
            }
        }
    }

    parts
}

/// Where a file is in its repository, or what it was called there if it is told.
fn place_of(file: &Path, was: Option<&str>) -> Result<(PathBuf, String), String> {
    let (repo, path) =
        placed(file).ok_or_else(|| format!("{} is not in a git repository", file.display()))?;
    let path = match was {
        Some(was) => inner_path(&was.replace('\\', "/")).map(String::from)?,
        None => path,
    };

    Ok((repo, path))
}

/// Who wrote each line of a file, as it is on the disk, or as it was in a commit, where
/// it may have had another name.
pub fn blame(file: &Path, at: Option<&str>, was: Option<&str>) -> Result<FileBlame, String> {
    let (repo, path) = place_of(file, was)?;
    let mut args = vec!["blame", "--porcelain"];

    if let Some(hash) = at {
        args.push(commit_hash(hash)?);
    }

    let text = run_paths(&repo, &args, std::slice::from_ref(&path))?;

    Ok(FileBlame {
        dir: repo.to_string_lossy().replace('\\', "/"),
        path,
        parts: parse_blame(&text),
    })
}

/// The text of a file in a commit (`HEAD`, a hash) or in the last one of a branch.
/// Nothing when it was not there; it fails for one that is not text or is too long.
pub fn text_at(file: &Path, at: &str, was: Option<&str>) -> Result<Option<String>, String> {
    let (repo, path) = place_of(file, was)?;
    let names = if at == "HEAD" || commit_hash(at).is_ok() {
        vec![format!("{at}:{path}")]
    } else {
        let name = branch_name(at)?;

        ["refs/heads", "refs/remotes"]
            .iter()
            .map(|kind| format!("{kind}/{name}:{path}"))
            .collect()
    };

    for found in blobs_under(&repo, &names, VERSION_BYTES as u64 + 1)? {
        match found {
            Found::Nothing => {}
            Found::TooLarge => return Err(format!("{path} is too long to compare")),
            Found::Blob(blob) => {
                if blob.bytes.contains(&0) {
                    return Err(format!("{path} is not text"));
                }

                return Ok(Some(String::from_utf8_lossy(&blob.bytes).into_owned()));
            }
        }
    }

    Ok(None)
}

/// A commit that changed a file, and what the file was called there.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCommit {
    pub hash: String,
    pub author: String,
    /// ISO 8601.
    pub date: String,
    pub subject: String,
    pub path: String,
    /// Where it was before, in the commit that moved it.
    pub original_path: Option<String>,
}

/// The commits that changed a file, the latest first, also under the names it had, past
/// the ones skipped. Git would skip commits that did not touch it too, and miss the names
/// it had: they are read from the start, and left out here.
pub fn file_log(
    dir: &Path,
    path: &str,
    limit: usize,
    skip: usize,
) -> Result<Vec<FileCommit>, String> {
    let repo = repository(dir)?;
    let path = inner_path(&path.replace('\\', "/")).map(String::from)?;
    let count = format!("-n{}", limit.saturating_add(skip));
    let text = run_paths(
        &repo,
        &[
            "log",
            &count,
            "--follow",
            "--name-status",
            "--no-ext-diff",
            "--no-textconv",
            "--format=%x1e%H%x09%an%x09%aI%x09%s",
        ],
        &[path],
    )?;

    Ok(text
        .split('\u{1e}')
        .filter_map(|entry| {
            let mut lines = entry.lines();
            let mut fields = lines.next()?.splitn(4, '\t');
            let mut commit = FileCommit {
                hash: fields.next().filter(|hash| !hash.is_empty())?.into(),
                author: fields.next()?.into(),
                date: fields.next()?.into(),
                subject: fields.next()?.into(),
                ..FileCommit::default()
            };
            // `M\tpath`, or `R100\twas\tis`
            let mut names = lines.find(|line| line.contains('\t'))?.split('\t');
            let letter = names.next()?;

            commit.path = names.next()?.into();

            if letter.starts_with(['R', 'C']) {
                let was = std::mem::replace(&mut commit.path, names.next()?.into());

                commit.original_path = Some(was);
            }

            Some(commit)
        })
        .skip(skip)
        .collect())
}

/// The files of what is put aside. The ones git did not know are in a commit of their
/// own, which each names.
pub fn stash_files(dir: &Path, index: u32) -> Result<(String, Vec<ChangedFile>), String> {
    let repo = repository(dir)?;
    let name = format!("stash@{{{index}}}");
    let hash = run(&repo, &["rev-parse", "--verify", "--quiet", &name])?
        .trim()
        .to_string();
    let mut files = changed_files(&run(
        &repo,
        &[
            "diff",
            "--no-renames",
            "--name-status",
            "--no-ext-diff",
            "--no-textconv",
            "--ignore-submodules=all",
            &format!("{hash}^1"),
            &hash,
        ],
    )?);
    let new = format!("{hash}^3");

    if let Ok(own) = run(&repo, &["rev-parse", "--verify", "--quiet", &new]) {
        let own = own.trim().to_string();
        let names = run(
            &repo,
            &[
                "show",
                "--no-renames",
                "--name-status",
                "--format=",
                "--ignore-submodules=all",
                &own,
            ],
        )?;

        files.extend(changed_files(&names).into_iter().map(|file| ChangedFile {
            source: Some(own.clone()),
            ..file
        }));
    }

    Ok((hash, files))
}
