//! The folders a repository is worked on in at once, each on a branch of its own: an
//! agent in one does not step on what another does in the next.

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::place::common_folder;
use super::{branch_name, repository, run, state_folder};

/// A folder a repository is worked on in.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    /// The branch it is on; nothing when it is on a commit.
    pub branch: Option<String>,
    /// Whether it is the first one: the one that has the repository in it.
    pub is_main: bool,
    /// Whether it is the one that was asked from.
    pub is_current: bool,
    /// Whether its folder is not there any more.
    pub is_gone: bool,
}

/// Whether two paths are the same place.
fn is_same(one: &Path, other: &Path) -> bool {
    match (one.canonicalize(), other.canonicalize()) {
        (Ok(one), Ok(other)) => one == other,
        _ => false,
    }
}

fn parse(text: &str, current: &Path) -> Vec<Worktree> {
    text.split("\n\n")
        .filter(|part| !part.trim().is_empty())
        .enumerate()
        .filter_map(|(at, part)| {
            let of = |name: &str| part.lines().find_map(|line| line.strip_prefix(name));
            let path = of("worktree ")?;

            // the one of a bare repository has no files
            if part.lines().any(|line| line == "bare") {
                return None;
            }

            Some(Worktree {
                path: path.replace('\\', "/"),
                branch: of("branch ")
                    .map(|name| name.trim_start_matches("refs/heads/").to_string()),
                is_main: at == 0,
                is_current: is_same(Path::new(path), current),
                is_gone: !Path::new(path).is_dir(),
            })
        })
        .collect()
}

/// The folders a repository is worked on in, the one that has it first.
pub fn worktrees(dir: &Path) -> Result<Vec<Worktree>, String> {
    let repo = repository(dir)?;

    Ok(parse(&run(&repo, &["worktree", "list", "--porcelain"])?, &repo))
}

/// Makes a folder for a new branch, that starts where the current one is, and gives the
/// path of `dir` in it. All of them are kept beside the repository, never in it.
pub fn worktree_add(dir: &Path, name: &str) -> Result<String, crate::error::AppError> {
    let name = branch_name(name)?;
    let repo = repository(dir)?;

    // told before anything is written
    run(&repo, &["check-ref-format", "--branch", name])?;

    let all = worktrees(&repo)?;
    let main = all
        .iter()
        .find(|worktree| worktree.is_main)
        .map_or_else(|| repo.clone(), |worktree| PathBuf::from(&worktree.path));
    let called = main
        .file_name()
        .ok_or_else(|| crate::error::AppError::new(
            "git.worktree_no_place",
            format!("{} has no folder beside it", main.display()),
        )
        .with("name", main.display().to_string()))?
        .to_string_lossy()
        .into_owned();
    let folder: String = name
        .chars()
        .map(|letter| {
            if letter.is_alphanumeric() || matches!(letter, '-' | '_' | '.') {
                letter
            } else {
                '-'
            }
        })
        .collect();
    let place = main
        .with_file_name(format!("{called}.worktrees"))
        .join(folder.trim_matches('.'));

    if place.exists() {
        return Err(crate::error::AppError::new(
            "files.exists",
            format!("{} is there already", place.display()),
        )
        .with("name", place.display().to_string()));
    }

    let path = place.to_string_lossy().into_owned();

    run(&repo, &["worktree", "add", "-b", name, "--", &path, "HEAD"])?;

    // a harness may be a folder inside of the repository
    let inner = match (dir.canonicalize(), repo.canonicalize()) {
        (Ok(dir), Ok(repo)) => dir.strip_prefix(repo).map(PathBuf::from).unwrap_or_default(),
        _ => PathBuf::new(),
    };
    let within = place.join(&inner);
    let given = if within.is_dir() { within } else { place };

    Ok(given
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_string())
}

/// Takes a folder away, never the one that has the repository. Git says no when
/// something in it is not in a commit; its branch stays.
pub fn worktree_remove(dir: &Path, path: &str) -> Result<(), crate::error::AppError> {
    let repo = repository(dir)?;
    let all = worktrees(&repo)?;
    let found = all
        .iter()
        .find(|worktree| worktree.path == path)
        .ok_or_else(|| crate::error::AppError::new(
            "git.worktree_not_one",
            format!("{path} is not a folder of this repository"),
        )
        .with("name", path.to_string()))?;

    if found.is_main {
        return Err(crate::error::AppError::new(
            "git.worktree_main",
            format!("{path} has the repository in it"),
        )
        .with("name", path.to_string()));
    }
    if found.is_gone {
        return run(&repo, &["worktree", "prune"])
            .map(|_| ())
            .map_err(Into::into);
    }

    // from the first one: git does not take away the folder it runs in
    let main = all
        .iter()
        .find(|worktree| worktree.is_main)
        .map_or(repo, |worktree| PathBuf::from(&worktree.path));

    run(&main, &["worktree", "remove", "--", path])
        .map(|_| ())
        .map_err(Into::into)
}

/// The same folder in the first place the repository is worked on in, for one that is
/// in another. Only when that repository says it is one of its own: a folder cannot say
/// so by itself, and be given what the person lets the other one do.
pub fn origin_of(folder: &Path) -> Option<PathBuf> {
    let root = folder.ancestors().find(|dir| dir.join(".git").exists())?;

    if !root.join(".git").is_file() {
        return None;
    }

    let state = state_folder(root);
    let told = std::fs::read_to_string(state.join("gitdir")).ok()?;

    if !is_same(&state.join(told.trim()), &root.join(".git")) {
        return None;
    }

    let common = common_folder(&state).canonicalize().ok()?;

    // the state of one of its own is in its folder of them
    if state.canonicalize().ok()?.parent()? != common.join("worktrees")
        || common.file_name()? != ".git"
    {
        return None;
    }

    let main = common.parent()?;
    let place = main.join(folder.strip_prefix(root).ok()?);
    let text = place.to_string_lossy();

    Some(PathBuf::from(
        text.strip_prefix(r"\\?\").unwrap_or(&text).to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::super::tests::{configure, setup};
    use super::*;
    use std::fs;

    fn made(repo: &Path) {
        setup(repo, &["init", "--quiet", "-b", "main"]);
        configure(repo);
    }

    #[test]
    fn a_folder_is_made_for_a_branch_and_taken_away() {
        let outer = tempfile::tempdir().unwrap();
        let repo = outer.path().join("api");

        fs::create_dir_all(repo.join("app")).unwrap();
        made(&repo);
        fs::write(repo.join("app/a.txt"), "one\n").unwrap();
        setup(&repo, &["add", "."]);
        setup(&repo, &["commit", "-m", "app"]);

        // the harness is a folder inside of the repository
        let place = worktree_add(&repo.join("app"), "agent/one").unwrap();

        assert!(place.ends_with("api.worktrees/agent-one/app"), "{place}");
        assert!(Path::new(&place).join("a.txt").is_file());

        let all = worktrees(&repo).unwrap();

        assert_eq!(all.len(), 2);
        assert!(all[0].is_main && all[0].is_current && !all[1].is_main);
        assert_eq!(all[1].branch.as_deref(), Some("agent/one"));
        assert!(worktrees(Path::new(&place)).unwrap()[1].is_current);

        // what it may do is what the first one may
        assert!(is_same(
            &origin_of(Path::new(&place)).unwrap(),
            &repo.join("app")
        ));
        assert_eq!(origin_of(&repo), None);

        // the same again, a bad name, and an option
        assert!(worktree_add(&repo, "agent/one").is_err());
        assert!(worktree_add(&repo, "a..b").is_err());
        assert!(worktree_add(&repo, "--force").is_err());

        // what is not in a commit is not lost
        fs::write(Path::new(&place).join("a.txt"), "two\n").unwrap();
        assert!(worktree_remove(&repo, &all[1].path).is_err());
        assert!(Path::new(&place).is_dir());
        fs::write(Path::new(&place).join("a.txt"), "one\n").unwrap();
        assert!(worktree_remove(&repo, &all[0].path).is_err());
        assert!(worktree_remove(&repo, "C:/other").is_err());
        worktree_remove(&repo, &all[1].path).unwrap();
        assert!(!Path::new(&all[1].path).exists());
        assert_eq!(worktrees(&repo).unwrap().len(), 1);
    }

    #[test]
    fn a_folder_that_only_says_it_is_of_a_repository_is_not() {
        let outer = tempfile::tempdir().unwrap();
        let repo = outer.path().join("api");
        let other = outer.path().join("other");

        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&other).unwrap();
        made(&repo);
        setup(&repo, &["commit", "--allow-empty", "-m", "one"]);

        let place = worktree_add(&repo, "one").unwrap();

        fs::copy(Path::new(&place).join(".git"), other.join(".git")).unwrap();
        assert!(origin_of(Path::new(&place)).is_some());
        assert_eq!(origin_of(&other), None);
    }
}
