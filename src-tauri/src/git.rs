//! Git: what the repository of a folder holds and the everyday changes to it, done
//! by running the `git` of the machine. Nothing here can lose work without naming
//! it: there is no forced push, no hard reset, and a branch is only deleted when its
//! commits are somewhere else. Every call goes through one door that refuses the rest.

mod conflict;
mod parts;
mod place;
mod proposal;
mod story;
mod worktree;

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

pub use conflict::{conflict, reopen, resolve, Conflict, Resolution};
pub use parts::{base_of, counts, stage_over, versions, write_part, FileCounts, FileVersions, PartTarget};
pub use place::{is_network, leads_to_network, risks, root, state_folder};
pub use proposal::{proposal_lines, proposal_prompt, Clash};
pub use story::{blame, file_log, stash_files, text_at, BlamePart, FileBlame, FileCommit};
pub use worktree::{origin_of, worktree_add, worktree_remove, worktrees, Worktree};

/// The most of a diff that is shown.
const DIFF_LIMIT: usize = 200 * 1024;

/// What tells that a diff was cut.
const CUT_MARK: &str = "… the diff is cut here";

/// Where the diff stands in the prompt of a commit message.
const DIFF: &str = "{diff}";

/// Where the hooks are said to be when git only reads: nowhere.
#[cfg(windows)]
const NO_HOOKS: &str = "core.hooksPath=NUL";
#[cfg(not(windows))]
const NO_HOOKS: &str = "core.hooksPath=/dev/null";

/// The subcommands that only read: they leave the locks of the repository alone.
const READS: [&str; 12] = [
    "blame",
    "cat-file",
    "check-attr",
    "name-rev",
    "show",
    "config",
    "status",
    "diff",
    "log",
    "rev-parse",
    "for-each-ref",
    "ls-files",
];

/// What the AI tool is asked for a commit message in the standard of the settings:
/// Conventional Commits with the gitmoji of each type, or without it.
pub fn standard_prompt(style: &str) -> String {
    if style == "plain" {
        return COMMIT_PROMPT.to_string();
    }

    format!(
        "Write ONE git commit message for the staged changes below.\n\nRules:\n{}\n- The subject \
         is in English.\n- Answer with the message alone: no code fences, no quotes, no preamble, no \
         explanation.\n\nStaged changes:\n\n{DIFF}",
        crate::commit::GITMOJI_RULES
    )
}

/// What the AI tool is asked for a commit message with no emoji.
pub const COMMIT_PROMPT: &str = "Write ONE git commit message for the staged changes below.

Rules:
- Conventional Commits: `<type>(<optional scope>): <summary>`, with a type among feat, fix, \
refactor, docs, test, chore, perf, build, ci, style.
- The subject is in English, imperative, at most 72 characters, with no final period.
- Add a short body (a blank line, then a few lines) only when the subject cannot say why.
- Answer with the message alone: no code fences, no quotes, no preamble, no explanation.

Staged changes:

{diff}";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    /// The folder of the repository.
    pub root: String,
    /// The branch; none when the head is detached.
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub detached: bool,
    /// The commit the head is on, to tell when it moved: none before the first one.
    pub head: Option<String>,
    pub files: Vec<GitFile>,
    /// What was left halfway, waiting for the person: `merge`, `rebase`, `cherryPick`
    /// or `revert`.
    pub operation: Option<String>,
    /// What the repository would have git run, when the person has not said they
    /// trust it: nothing else of it is read until they do.
    pub untrusted: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    /// From the root of the repository, with `/`.
    pub path: String,
    /// Where a renamed file was.
    pub original_path: Option<String>,
    /// `added`, `modified`, `deleted` or `renamed`.
    pub staged: Option<String>,
    /// The same, or `untracked`.
    pub unstaged: Option<String>,
    pub conflict: bool,
    /// How the two sides of a conflict clash (`conflict::kind_of`): `bothModified`,
    /// `deletedByUs`…
    pub conflict_kind: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranch {
    /// `main`, or `origin/main` for a remote one.
    pub name: String,
    pub current: bool,
    pub remote: bool,
    pub upstream: Option<String>,
    /// Commits it has that its upstream does not, and the other way round.
    pub ahead: u32,
    pub behind: u32,
    /// Whether the branch it follows is not in the remote any more.
    pub gone: bool,
    /// When its last commit was made (ISO 8601), and what it says.
    pub date: String,
    pub subject: String,
}

/// A commit, as the graph of the branches draws it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphCommit {
    /// The whole hash.
    pub hash: String,
    pub parents: Vec<String>,
    /// The branches and tags that point at it: `main`, `origin/main`, `tag: v1`; `HEAD`
    /// first when it is where the folder is.
    pub refs: Vec<String>,
    pub author: String,
    /// ISO 8601.
    pub date: String,
    pub subject: String,
}

/// A file a commit changed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub state: String,
    /// The commit it is read from, when it is not the one that was asked for: the new
    /// files of what is put aside have one of their own.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStash {
    pub index: u32,
    pub message: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit {
    /// The short hash.
    pub hash: String,
    pub subject: String,
    pub author: String,
    /// ISO 8601.
    pub date: String,
}

/// How a run of git ended.
struct Done {
    ok: bool,
    /// The exit code; none when a signal ended it.
    code: Option<i32>,
    out: String,
    err: String,
}

#[cfg(test)]
static CALLS: std::sync::Mutex<Vec<Vec<String>>> = std::sync::Mutex::new(Vec::new());

/// Why these arguments are never run, when they could lose work without naming it.
fn refusal(args: &[&str]) -> Option<String> {
    let command = args.first().copied().unwrap_or_default();
    let is_short = |arg: &str, letter: char| {
        arg.starts_with('-') && !arg.starts_with("--") && arg.contains(letter)
    };
    // what follows `--` are paths and names, not options
    let options = args.split(|arg| *arg == "--").next().unwrap_or_default();

    if options.iter().any(|arg| arg.starts_with("--force")) {
        return Some("a forced operation is never run".into());
    }

    if options.contains(&"--hard") {
        return Some("a hard reset is never run".into());
    }

    if command == "push"
        && options
            .iter()
            .any(|arg| is_short(arg, 'f') || arg.starts_with('+'))
    {
        return Some("a forced push is never run".into());
    }

    if command == "branch"
        && options
            .iter()
            .any(|arg| is_short(arg, 'D') || is_short(arg, 'M') || is_short(arg, 'f'))
    {
        // `-d` stays: git itself refuses it for commits that are nowhere else
        return Some("a branch is never deleted, renamed or moved by force".into());
    }

    if command == "clean" {
        let paths = args.iter().position(|arg| *arg == "--");
        let has_paths = paths.is_some_and(|at| at + 1 < args.len());

        if !has_paths
            || options
                .iter()
                .any(|arg| is_short(arg, 'x') || is_short(arg, 'd'))
        {
            return Some("only the files that are named are removed".into());
        }
    }

    None
}

/// Settings every call goes with, over those of the repository. A repository can name
/// programs for git to run (a file system monitor, a pager, an editor): reading a
/// folder must not run what the folder says.
const OVERRIDES: [&str; 16] = [
    // a remote of the kind `ext::` is a command line: never one of ours
    "-c",
    "protocol.ext.allow=never",
    // a signature is checked by a program the repository can name
    "-c",
    "log.showSignature=false",
    // a folder that only looks like a repository is not one
    "-c",
    "safe.bareRepository=explicit",
    // paths are told as they are, not escaped
    "-c",
    "core.quotepath=false",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.pager=cat",
    "-c",
    "core.editor=true",
    "-c",
    "diff.external=",
];

/// How a run of git ended, with what it printed as it is: a file need not be text.
struct Raw {
    ok: bool,
    code: Option<i32>,
    out: Vec<u8>,
    err: String,
}

/// Runs git in a folder and reads what it prints as text.
fn git(dir: &Path, args: &[&str]) -> Result<Done, String> {
    let done = git_raw(dir, args, None)?;

    Ok(Done {
        ok: done.ok,
        code: done.code,
        out: String::from_utf8(done.out)
            .unwrap_or_else(|error| String::from_utf8_lossy(error.as_bytes()).into_owned()),
        err: done.err,
    })
}

/// Runs git in a folder, with something to read when it asks for it. Every call of
/// this module goes through here.
fn git_raw(dir: &Path, args: &[&str], input: Option<&[u8]>) -> Result<Raw, String> {
    if let Some(reason) = refusal(args) {
        return Err(reason);
    }

    if is_network(dir) {
        return Err(format!(
            "{} is on another machine: git is not run there",
            dir.display()
        ));
    }

    #[cfg(test)]
    CALLS
        .lock()
        .unwrap()
        .push(args.iter().map(ToString::to_string).collect());

    let mut command = Command::new("git");
    let is_read = args.first().is_some_and(|name| READS.contains(name))
        || args.starts_with(&["stash", "list"]);

    command.current_dir(dir).args(OVERRIDES);

    if is_read {
        // reading runs no hook: there is none where this points
        command.args(["-c", NO_HOOKS]);
    }

    if matches!(args.first().copied(), Some("fetch" | "pull" | "merge" | "rebase")) {
        // the upkeep git does by itself holds these for seconds here: see `tidy`
        command.args(["-c", "maintenance.auto=false"]);
    }

    command
        .args(args)
        // a question nobody can answer must fail, not wait
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        // over `core.editor`: a merge that goes on must not open one
        .env("GIT_EDITOR", "true")
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if is_read {
        command.env("GIT_OPTIONAL_LOCKS", "0");
    }

    if args.contains(&"--") {
        // a path is that file and no other: `[id].tsx` would be a pattern too. Only where
        // paths are named: git uses patterns of its own inside of others (`stash`)
        command.env("GIT_LITERAL_PATHSPECS", "1");
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        // no console window flashes next to the app
        command.creation_flags(0x0800_0000);
    }

    let failed = |error: std::io::Error| format!("git could not be run: {error}");
    let mut child = command.spawn().map_err(failed)?;

    // one that talks to another machine may never come back: it is given a time, and
    // the person can stop it
    if matches!(args.first().copied(), Some("fetch" | "pull" | "push")) {
        return wait_remote(child, REMOTE_LIMIT, &STOPS);
    }

    let output = std::thread::scope(|scope| {
        // written beside the reading: a long input and a long answer would wait for
        // each other
        if let (Some(input), Some(mut pipe)) = (input, child.stdin.take()) {
            scope.spawn(move || pipe.write_all(input));
        }

        child.wait_with_output()
    })
    .map_err(failed)?;

    Ok(Raw {
        ok: output.status.success(),
        code: output.status.code(),
        out: output.stdout,
        err: String::from_utf8_lossy(&output.stderr).trim().to_string(),
    })
}

/// What git said went wrong, as a trouble the app has words for when it is one of the
/// few that happen every week; what git said stays as its detail, for under them.
pub fn coded(said: String) -> crate::error::AppError {
    let low = said.to_lowercase();
    let has = |parts: &[&str]| parts.iter().any(|part| low.contains(part));
    let code = if said == CANCELLED {
        "git.cancelled"
    } else if low.starts_with("the server did not answer") {
        "git.no_answer"
    } else if has(&["[rejected]", "non-fast-forward", "fetch first"]) {
        "git.push_rejected"
    } else if has(&["has no upstream branch", "no tracking information"]) {
        "git.no_upstream"
    } else if has(&[
        "authentication failed",
        "could not read username",
        "could not read password",
        "permission denied (publickey",
        "terminal prompts disabled",
    ]) {
        "git.auth"
    } else if has(&[
        "could not resolve host",
        "failed to connect",
        "connection timed out",
        "connection refused",
        "network is unreachable",
        "could not read from remote repository",
    ]) {
        "git.network"
    } else if has(&["would be overwritten", "commit your changes or stash them"]) {
        "git.local_changes"
    } else if has(&["divergent branches", "not possible to fast-forward"]) {
        "git.diverged"
    } else {
        return said.into();
    };

    crate::error::AppError::new(code, said)
}

/// How long git may talk to another machine: a large push over a slow line is minutes,
/// a server that does not answer is for ever.
const REMOTE_LIMIT: std::time::Duration = std::time::Duration::from_secs(10 * 60);

/// What a run that talks to another machine says when the person stopped it.
pub const CANCELLED: &str = "it was stopped before git finished";

/// How many times the person asked to stop what talks to another machine.
static STOPS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Stops the fetch, pull or push that is running, if one is: what it had not done
/// yet is left undone, as when its window is closed.
pub fn cancel() {
    STOPS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
}

/// Waits for a run of git that talks to another machine, reading what it prints,
/// until it ends, is stopped or runs out of time: then it is ended with the programs
/// it started (the one that talks to the server is a child of it).
fn wait_remote(
    mut child: std::process::Child,
    limit: std::time::Duration,
    stops: &std::sync::atomic::AtomicU64,
) -> Result<Raw, String> {
    use std::io::Read;
    use std::sync::atomic::Ordering;

    #[cfg(windows)]
    let job = crate::kernels::job::Job::of(&child);
    let asked = stops.load(Ordering::SeqCst);
    let started = std::time::Instant::now();
    let (mut out, mut err) = (child.stdout.take(), child.stderr.take());

    std::thread::scope(|scope| {
        let printed = scope.spawn(move || {
            let mut bytes = Vec::new();

            if let Some(pipe) = out.as_mut() {
                let _ = pipe.read_to_end(&mut bytes);
            }

            bytes
        });
        let complained = scope.spawn(move || {
            let mut bytes = Vec::new();

            if let Some(pipe) = err.as_mut() {
                let _ = pipe.read_to_end(&mut bytes);
            }

            bytes
        });
        let status = loop {
            let why = match child.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Err(error) => Some(format!("git could not be run: {error}")),
                Ok(None) if stops.load(Ordering::SeqCst) != asked => Some(CANCELLED.to_string()),
                Ok(None) if started.elapsed() >= limit => Some(format!(
                    "the server did not answer in {} minutes: git was stopped",
                    limit.as_secs() / 60
                )),
                Ok(None) => None,
            };

            if let Some(why) = why {
                #[cfg(windows)]
                if let Some(job) = &job {
                    job.end();
                }

                let _ = child.kill();
                let _ = child.wait();

                break Err(why);
            }

            std::thread::sleep(std::time::Duration::from_millis(50));
        };
        let (out, err) = (
            printed.join().unwrap_or_default(),
            complained.join().unwrap_or_default(),
        );
        let status = status?;

        Ok(Raw {
            ok: status.success(),
            code: status.code(),
            out,
            err: String::from_utf8_lossy(&err).trim().to_string(),
        })
    })
}

/// Runs git and gives what it printed, or what it said went wrong.
fn run(dir: &Path, args: &[&str]) -> Result<String, String> {
    let done = git(dir, args)?;

    if done.ok {
        return Ok(done.out);
    }

    let said = if done.err.is_empty() {
        done.out.trim().to_string()
    } else {
        done.err
    };

    Err(if said.is_empty() {
        format!("git {} failed", args.first().copied().unwrap_or_default())
    } else {
        said
    })
}

/// Runs git with paths after its arguments.
fn run_paths(dir: &Path, args: &[&str], paths: &[String]) -> Result<String, String> {
    let mut all = args.to_vec();

    all.push("--");
    all.extend(paths.iter().map(String::as_str));

    run(dir, &all)
}

fn same_folder(one: &str, other: &str) -> bool {
    let tidy = |path: &str| path.replace('\\', "/").trim_end_matches('/').to_lowercase();

    tidy(one) == tidy(other)
}

/// What stands between a folder and git: nothing for most repositories; for one that
/// would have git run programs of its own, that the person trusts it.
pub fn guard(dir: &Path, trusted: &[String]) -> Result<(), String> {
    let repo = repository(dir)?;
    let name = repo.to_string_lossy();

    if trusted.iter().any(|other| same_folder(other, &name)) || risks(&repo).is_empty() {
        return Ok(());
    }

    Err(format!(
        "{name} is not trusted: it has git run programs of its own"
    ))
}

/// The repository of a folder, or why there is none.
fn repository(dir: &Path) -> Result<PathBuf, String> {
    root(dir).ok_or_else(|| format!("{} is not in a git repository", dir.display()))
}

/// Whether a folder is the top of a repository of its own, not a folder inside one.
pub fn is_own_repository(dir: &Path) -> bool {
    let same = |one: &Path, other: &Path| match (one.canonicalize(), other.canonicalize()) {
        (Ok(one), Ok(other)) => one == other,
        _ => false,
    };

    root(dir).is_some_and(|top| same(&top, dir))
}

/// Makes a folder a repository of its own, on `main`. One that is already is left alone;
/// one inside another repository is refused: its changes would be the ones of that one.
pub fn init(dir: &Path) -> Result<(), String> {
    if is_own_repository(dir) {
        return Ok(());
    }
    if let Some(top) = root(dir) {
        return Err(format!("{} is inside the repository {}", dir.display(), top.display()));
    }

    run(dir, &["init", "--quiet", "-b", "main"]).map(|_| ())
}

/// Says where a repository of its own is pushed to (`origin`).
pub fn set_remote(dir: &Path, url: &str) -> Result<(), String> {
    let url = url.trim();

    if url.is_empty() || url.starts_with('-') || url.chars().any(char::is_whitespace) {
        return Err(format!("{url:?} is not an address of a repository"));
    }
    if !is_own_repository(dir) {
        return Err(format!("{} is not a repository of its own", dir.display()));
    }

    let has = git(dir, &["remote", "get-url", "origin"]).is_ok_and(|done| done.ok);

    run(dir, &["remote", if has { "set-url" } else { "add" }, "origin", url]).map(|_| ())
}

/// Whether the repository has a commit yet.
fn has_commits(repo: &Path) -> bool {
    git(repo, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok_and(|done| done.ok)
}

/// A name of a branch that cannot be taken for an option.
fn branch_name(name: &str) -> Result<&str, String> {
    let name = name.trim();

    if name.is_empty() || name.starts_with('-') {
        return Err(format!("{name:?} is not a name for a branch"));
    }

    Ok(name)
}

/// What a letter of the status says of a file.
fn state(letter: char) -> Option<String> {
    let name = match letter {
        'M' | 'T' => "modified",
        'A' | 'C' => "added",
        'D' => "deleted",
        'R' => "renamed",
        _ => return None,
    };

    Some(name.into())
}

/// Reads `git status --porcelain=v2 --branch -z`.
pub fn parse_status(root: &str, text: &str) -> GitStatus {
    let mut status = GitStatus {
        root: root.into(),
        ..GitStatus::default()
    };
    let mut entries = text.split('\0');

    while let Some(entry) = entries.next() {
        if let Some(header) = entry.strip_prefix("# ") {
            let (name, value) = header.split_once(' ').unwrap_or((header, ""));

            match name {
                "branch.oid" if value != "(initial)" => status.head = Some(value.into()),
                "branch.head" if value == "(detached)" => status.detached = true,
                "branch.head" => status.branch = Some(value.into()),
                "branch.upstream" => status.upstream = Some(value.into()),
                "branch.ab" => {
                    let count = |sign: char| {
                        value
                            .split(' ')
                            .find_map(|part| part.strip_prefix(sign))
                            .and_then(|number| number.parse().ok())
                            .unwrap_or(0)
                    };

                    status.ahead = count('+');
                    status.behind = count('-');
                }
                _ => {}
            }

            continue;
        }

        let Some((kind, rest)) = entry.split_once(' ') else {
            continue;
        };
        // the path is last, and may have spaces: the fields before it are counted
        let field = |count: usize| rest.splitn(count + 1, ' ').nth(count);
        let letters = || {
            let mut letters = rest.chars();

            (letters.next().unwrap_or('.'), letters.next().unwrap_or('.'))
        };

        match kind {
            "1" => {
                let (staged, unstaged) = letters();

                if let Some(path) = field(7) {
                    status.files.push(GitFile {
                        path: path.into(),
                        staged: state(staged),
                        unstaged: state(unstaged),
                        ..GitFile::default()
                    });
                }
            }
            "2" => {
                let (staged, unstaged) = letters();
                let original = entries.next().map(String::from);

                if let Some(path) = field(8) {
                    status.files.push(GitFile {
                        path: path.into(),
                        original_path: original,
                        staged: state(staged),
                        unstaged: state(unstaged),
                        ..GitFile::default()
                    });
                }
            }
            "u" => {
                if let Some(path) = field(9) {
                    status.files.push(GitFile {
                        path: path.into(),
                        unstaged: Some("modified".into()),
                        conflict: true,
                        conflict_kind: rest
                            .get(..2)
                            .and_then(conflict::kind_of)
                            .map(String::from),
                        ..GitFile::default()
                    });
                }
            }
            "?" => status.files.push(GitFile {
                path: rest.into(),
                unstaged: Some("untracked".into()),
                ..GitFile::default()
            }),
            _ => {}
        }
    }

    status
}

/// What git was doing when it stopped for the person to settle something.
fn operation(repo: &Path) -> Option<String> {
    let folder = place::state_folder(repo);

    [
        ("rebase-merge", "rebase"),
        ("rebase-apply", "rebase"),
        ("MERGE_HEAD", "merge"),
        ("CHERRY_PICK_HEAD", "cherryPick"),
        ("REVERT_HEAD", "revert"),
    ]
    .into_iter()
    .find(|(name, _)| folder.join(name).exists())
    .map(|(_, operation)| operation.to_string())
}

/// The state of the repository of a folder.
pub fn status(dir: &Path) -> Result<GitStatus, String> {
    let repo = repository(dir)?;
    let text = run(
        &repo,
        &[
            "status",
            "--ignore-submodules=all",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--untracked-files=all",
        ],
    )?;

    let mut status = parse_status(&repo.to_string_lossy(), &text);

    status.operation = operation(&repo);

    Ok(status)
}

/// The folders git leaves out under one, whole. One that is left out is not gone into:
/// what `node_modules` holds is not listed.
pub fn ignored_folders(dir: &Path) -> Result<Vec<String>, String> {
    let text = run(
        dir,
        &[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
            "-z",
        ],
    )?;
    let base = dir.to_string_lossy().replace('\\', "/");

    Ok(text
        .split('\0')
        .filter_map(|path| path.strip_suffix('/'))
        .map(|path| format!("{}/{path}", base.trim_end_matches('/')))
        .collect())
}

/// Cuts a text at a size, on a whole character, and says so.
fn bounded(mut text: String, limit: usize) -> String {
    if text.len() <= limit {
        return text;
    }

    let mut end = limit;

    while !text.is_char_boundary(end) {
        end -= 1;
    }

    text.truncate(end);

    if !text.ends_with('\n') {
        text.push('\n');
    }

    text.push_str(CUT_MARK);
    text.push('\n');
    text
}

/// A file git does not know yet, as a diff where every line is new.
fn untracked_diff(repo: &Path, path: &str) -> Result<String, String> {
    let path = &inner_path(path)?.replace('\\', "/");
    let bytes = parts::on_disk(repo, path)
        .ok_or_else(|| format!("{path} is not there to be read"))?
        .bytes;

    if bytes.iter().take(8000).any(|byte| *byte == 0) {
        return Ok(format!("Binary file {path}\n"));
    }

    let text = String::from_utf8_lossy(&bytes);
    let count = text.lines().count();
    let mut diff = format!("--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{count} @@\n");

    for line in text.lines() {
        diff.push('+');
        diff.push_str(line);
        diff.push('\n');

        if diff.len() > DIFF_LIMIT {
            break;
        }
    }

    Ok(diff)
}

/// What changed in a file: what is staged, or what is not yet.
pub fn diff(dir: &Path, path: &str, staged: bool) -> Result<String, String> {
    let repo = repository(dir)?;
    let paths = [path.to_string()];
    let is_tracked =
        git(&repo, &["ls-files", "--error-unmatch", "--", path]).is_ok_and(|done| done.ok);

    let text = if !staged && !is_tracked {
        untracked_diff(&repo, path)?
    } else if staged {
        run_paths(
            &repo,
            &[
                "diff",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--ignore-submodules=all",
                "--cached",
            ],
            &paths,
        )?
    } else {
        run_paths(
            &repo,
            &[
                "diff",
                "--no-color",
                "--no-ext-diff",
                "--no-textconv",
                "--ignore-submodules=all",
            ],
            &paths,
        )?
    };

    Ok(bounded(text, DIFF_LIMIT))
}

/// Stages files; all the changes when none is named.
pub fn stage(dir: &Path, paths: &[String]) -> Result<(), String> {
    let repo = repository(dir)?;

    if paths.is_empty() {
        run(&repo, &["add", "-A"])?;
    } else {
        run_paths(&repo, &["add", "-A"], paths)?;
    }

    Ok(())
}

/// Takes files out of what is staged; everything when none is named. Their changes stay.
pub fn unstage(dir: &Path, paths: &[String]) -> Result<(), String> {
    let repo = repository(dir)?;
    let everything = [".".to_string()];
    let paths = if paths.is_empty() { &everything } else { paths };

    if has_commits(&repo) {
        run_paths(&repo, &["restore", "--staged"], paths)?;
    } else {
        // before the first commit there is nothing to restore from
        run_paths(&repo, &["rm", "--cached", "-r", "--quiet"], paths)?;
    }

    Ok(())
}

/// Throws away the changes of the files that are named, which cannot be undone: a
/// file git knows goes back to what is staged, one it does not know is removed.
pub fn discard(
    dir: &Path,
    paths: &[String],
    remove: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    if paths.is_empty() {
        return Err("name the files whose changes are thrown away".into());
    }

    let repo = repository(dir)?;
    let current = status(&repo)?;
    let (untracked, tracked): (Vec<String>, Vec<String>) =
        paths.iter().cloned().partition(|path| {
            current
                .files
                .iter()
                .any(|file| file.path == *path && file.unstaged.as_deref() == Some("untracked"))
        });

    if !tracked.is_empty() {
        run_paths(&repo, &["restore", "--worktree"], &tracked)?;
    }

    // git has no copy of a file it never followed: it goes where it can be taken back
    // from (the recycle bin), and is never deleted here
    for path in &untracked {
        let file = repo.join(path);

        if parts::is_link(&repo, path) {
            return Err(format!("{path} is past a link: it is not removed"));
        }
        if file.symlink_metadata().is_ok() {
            remove(&file)?;
        }
    }

    Ok(())
}

/// Commits what is staged, and gives the short hash of the commit.
pub fn commit(dir: &Path, message: &str) -> Result<String, String> {
    let message = message.trim();

    if message.is_empty() {
        return Err("a commit needs a message".into());
    }

    let repo = repository(dir)?;

    // quiet and with nothing to tell: nothing is staged
    if git(
        &repo,
        &[
            "diff",
            "--cached",
            "--quiet",
            "--no-ext-diff",
            "--no-textconv",
            "--ignore-submodules=all",
        ],
    )?
    .ok
    {
        return Err("nothing is staged to commit".into());
    }

    run(&repo, &["commit", "--quiet", "-m", message])?;

    Ok(run(&repo, &["rev-parse", "--short", "HEAD"])?
        .trim()
        .to_string())
}

/// Sends the branch to its remote; a branch with none is sent to `origin`, and follows it.
pub fn push(dir: &Path) -> Result<(), String> {
    let current = status(dir)?;
    let repo = PathBuf::from(&current.root);

    if current.upstream.is_some() {
        run(&repo, &["push"])?;

        return Ok(());
    }

    let branch = current
        .branch
        .ok_or("the head is detached: there is no branch to push")?;

    run(&repo, &["push", "-u", "origin", branch_name(&branch)?])?;

    Ok(())
}

/// The branches of the repository: its own, then those of its remotes.
pub fn branches(dir: &Path) -> Result<Vec<GitBranch>, String> {
    let repo = repository(dir)?;
    let text = run(
        &repo,
        &[
            "for-each-ref",
            "--format=%(refname)%09%(HEAD)%09%(upstream:short)%09%(upstream:track)%09%(committerdate:iso-strict)%09%(contents:subject)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;

    Ok(text
        .lines()
        .filter_map(|line| {
            let mut fields = line.splitn(6, '\t');
            let reference = fields.next()?;
            let current = fields.next() == Some("*");
            let upstream = fields.next().filter(|name| !name.is_empty());
            let track = fields.next().unwrap_or_default();
            let (name, remote) = match reference.strip_prefix("refs/heads/") {
                Some(name) => (name, false),
                None => (reference.strip_prefix("refs/remotes/")?, true),
            };

            // `origin/HEAD` points at a branch, it is not one
            if remote && name.ends_with("/HEAD") {
                return None;
            }

            Some(GitBranch {
                name: name.into(),
                current,
                remote,
                upstream: upstream.map(String::from),
                ahead: tracked(track, "ahead "),
                behind: tracked(track, "behind "),
                gone: track.contains("gone"),
                date: fields.next().unwrap_or_default().into(),
                subject: fields.next().unwrap_or_default().into(),
            })
        })
        .collect())
}

/// A count out of what git says of a branch and its upstream: `[ahead 2, behind 1]`.
fn tracked(track: &str, word: &str) -> u32 {
    track
        .split_once(word)
        .map(|(_, rest)| {
            rest.chars()
                .take_while(char::is_ascii_digit)
                .collect::<String>()
        })
        .and_then(|count| count.parse().ok())
        .unwrap_or(0)
}

/// Moves to a branch. A branch of a remote (`origin/x`) is followed by one of its
/// own (`x`), made when there is none.
pub fn switch(dir: &Path, name: &str) -> Result<(), String> {
    let name = branch_name(name)?;
    let repo = repository(dir)?;
    let all = branches(&repo)?;
    let is_remote = all
        .iter()
        .any(|branch| branch.remote && branch.name == name)
        && !all
            .iter()
            .any(|branch| !branch.remote && branch.name == name);

    if !is_remote {
        run(&repo, &["switch", name])?;

        return Ok(());
    }

    let local = name.split_once('/').map_or(name, |(_, local)| local);

    if all
        .iter()
        .any(|branch| !branch.remote && branch.name == local)
    {
        run(&repo, &["switch", branch_name(local)?])?;
    } else {
        run(&repo, &["switch", "--track", name])?;
    }

    Ok(())
}

/// Something git is told to do, besides what has a command of its own. Nothing is
/// forced; the interface asks before `Abort` and `StashDrop`, which cannot be undone.
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GitAction {
    /// Reads what the remote of the current branch has, and forgets the branches it no
    /// longer does.
    Fetch,
    /// The same, of every remote.
    FetchAll,
    /// Brings what the remote has. `how` settles a branch that went its own way:
    /// `ff` leaves it alone, `merge` joins both, `rebase` puts the commits that were
    /// not sent after the ones of the remote.
    Pull {
        how: String,
    },
    /// Joins what was fetched of the remote already, as `Pull` would: the server is not
    /// asked again.
    Integrate {
        how: String,
    },
    /// Puts the commits of the current branch after the ones of another.
    Rebase {
        name: String,
    },
    /// Joins a branch to the current one.
    Merge {
        name: String,
    },
    Rename {
        from: String,
        to: String,
    },
    /// Deletes a branch whose commits are all somewhere else.
    Delete {
        name: String,
    },
    /// Makes a branch from another, or from a commit, and moves to it.
    Branch {
        name: String,
        from: String,
    },
    Tag {
        name: String,
        hash: String,
    },
    CherryPick {
        hash: String,
    },
    Revert {
        hash: String,
    },
    /// Goes on with what was left halfway, or puts everything back.
    Continue,
    Abort,
    /// Leaves out the commit a rebase stopped at, and goes on with the next.
    Skip,
    StashApply {
        index: u32,
    },
    StashPop {
        index: u32,
    },
    StashDrop {
        index: u32,
    },
    /// Changes the last commit: what is staged goes in, under this message.
    Amend {
        message: String,
    },
}

/// What the current branch follows, by the name git has for it.
const UPSTREAM: &str = "@{upstream}";

/// Has git do its upkeep, if it is due, after something was brought. Git would do it
/// inside of a fetch, and on Windows the fetch does not end until it does.
pub fn tidy(dir: &Path) {
    // a person who turned it off does not want it
    let is_off = git(dir, &["config", "--type=bool", "--get", "maintenance.auto"])
        .is_ok_and(|done| done.out.trim() == "false");

    if !is_off {
        let _ = git(dir, &["maintenance", "run", "--auto", "--quiet"]);
    }
}

/// Does what is asked of the repository of a folder.
pub fn act(dir: &Path, action: &GitAction) -> Result<(), String> {
    let repo = repository(dir)?;
    let stash = |what: &str, index: &u32| {
        let name = format!("stash@{{{index}}}");

        run(&repo, &["stash", what, &name])
    };

    match action {
        GitAction::Fetch => run(&repo, &["fetch", "--prune"]),
        GitAction::FetchAll => run(&repo, &["fetch", "--all", "--prune", "--jobs=0"]),
        GitAction::Pull { how } => {
            let how = match how.as_str() {
                "merge" => "--no-rebase",
                "rebase" => "--rebase",
                _ => "--ff-only",
            };

            run(&repo, &["pull", how])
        }
        GitAction::Integrate { how } => {
            let args: &[&str] = match how.as_str() {
                "merge" => &["merge", "--no-edit", UPSTREAM],
                "rebase" => &["rebase", UPSTREAM],
                _ => &["merge", "--ff-only", UPSTREAM],
            };

            run(&repo, args)
        }
        GitAction::Rebase { name } => rebase(&repo, branch_name(name)?),
        GitAction::Merge { name } => run(&repo, &["merge", "--no-edit", branch_name(name)?]),
        GitAction::Rename { from, to } => run(
            &repo,
            &["branch", "-m", branch_name(from)?, branch_name(to)?],
        ),
        GitAction::Delete { name } => run(&repo, &["branch", "-d", branch_name(name)?]),
        GitAction::Branch { name, from } => run(
            &repo,
            &[
                "switch",
                "--no-track",
                "-c",
                branch_name(name)?,
                branch_name(from)?,
            ],
        ),
        GitAction::Tag { name, hash } => {
            run(&repo, &["tag", branch_name(name)?, commit_hash(hash)?])
        }
        GitAction::CherryPick { hash } => run(&repo, &["cherry-pick", commit_hash(hash)?]),
        GitAction::Revert { hash } => run(&repo, &["revert", "--no-edit", commit_hash(hash)?]),
        GitAction::Continue => settle(&repo, "--continue"),
        GitAction::Abort => settle(&repo, "--abort"),
        GitAction::Skip => settle(&repo, "--skip"),
        GitAction::StashApply { index } => stash("apply", index),
        GitAction::StashPop { index } => stash("pop", index),
        GitAction::StashDrop { index } => stash("drop", index),
        GitAction::Amend { message } => amend(&repo, message),
    }
    .map(|_| ())
}

/// Puts the commits of the branch after those of another. The ones that were sent stay
/// as they are: others have them, and changing them would ask for a forced push.
fn rebase(repo: &Path, name: &str) -> Result<String, String> {
    let moved = run(repo, &["rev-list", "--count", "HEAD", "--not", name])?;
    let unsent = run(
        repo,
        &["rev-list", "--count", "HEAD", "--not", name, "--remotes"],
    )?;

    if moved.trim() != unsent.trim() {
        return Err("some of these commits were sent already: merge instead".into());
    }

    run(repo, &["rebase", name])
}

/// Ends what git left halfway.
fn settle(repo: &Path, how: &str) -> Result<String, String> {
    let command = match operation(repo).as_deref() {
        Some("merge") if how == "--skip" => return Err("a merge has nothing to skip".into()),
        Some("merge") => "merge",
        Some("rebase") => "rebase",
        Some("cherryPick") => "cherry-pick",
        Some("revert") => "revert",
        _ => return Err("nothing was left halfway".into()),
    };

    run(repo, &[command, how])
}

/// Changes the last commit, when it is only here: one that was sent is what others
/// have, and changing it would ask for a forced push.
fn amend(repo: &Path, message: &str) -> Result<String, String> {
    let message = message.trim();

    if message.is_empty() {
        return Err("a commit needs a message".into());
    }

    let sent = run(repo, &["branch", "--remotes", "--contains", "HEAD"])?;

    if !sent.trim().is_empty() {
        return Err("the last commit was sent already: make a new one".into());
    }

    run(repo, &["commit", "--quiet", "--amend", "-m", message])
}

/// The whole message of a commit; of the last one when none is named.
pub fn message(dir: &Path, hash: Option<&str>) -> Result<String, String> {
    let object = hash.map_or(Ok("HEAD"), commit_hash)?;

    Ok(run(
        &repository(dir)?,
        &["show", "--no-patch", "--format=%B", object],
    )?
    .trim()
    .to_string())
}

/// Makes a branch from where the repository is, and moves to it.
pub fn create_branch(dir: &Path, name: &str) -> Result<(), String> {
    run(&repository(dir)?, &["switch", "-c", branch_name(name)?])?;

    Ok(())
}

/// The remotes of a repository, with the address each one is brought from. What an address
/// may say of the person before its host is left out.
pub fn remotes(dir: &Path) -> Result<Vec<(String, String)>, String> {
    let text = run(&repository(dir)?, &["remote", "-v"])?;

    Ok(text
        .lines()
        .filter_map(|line| {
            let (name, rest) = line.split_once(" (fetch)")?.0.split_once('\t')?;
            let url = match rest.split_once("://") {
                Some((kind, place)) => {
                    let host = place.split('/').next().unwrap_or_default();
                    let bare = host.rfind('@').map_or(place, |at| &place[at + 1..]);

                    format!("{kind}://{bare}")
                }
                None => rest.to_string(),
            };

            Some((name.to_string(), url))
        })
        .collect())
}

/// The tags of a repository, the newest first, with what each one says.
pub fn tags(dir: &Path) -> Result<Vec<(String, String)>, String> {
    let text = run(
        &repository(dir)?,
        &[
            "for-each-ref",
            "--sort=-creatordate",
            "--count=200",
            "--format=%(refname:short)%09%(contents:subject)",
            "refs/tags",
        ],
    )?;

    Ok(text
        .lines()
        .map(|line| line.split_once('\t').unwrap_or((line, "")))
        .map(|(name, subject)| (name.to_string(), subject.to_string()))
        .collect())
}

/// What is put aside, the latest first.
pub fn stashes(dir: &Path) -> Result<Vec<GitStash>, String> {
    let text = run(&repository(dir)?, &["stash", "list", "--format=%gd%x09%gs"])?;

    Ok(text
        .lines()
        .filter_map(|line| {
            let (name, message) = line.split_once('\t')?;
            let index = name
                .strip_prefix("stash@{")?
                .strip_suffix('}')?
                .parse()
                .ok()?;

            Some(GitStash {
                index,
                message: message.into(),
            })
        })
        .collect())
}

/// Puts the changes aside, new files included.
pub fn stash(dir: &Path, message: Option<&str>) -> Result<(), String> {
    let repo = repository(dir)?;
    let mut args = vec!["stash", "push", "--include-untracked"];
    let message = message.map(str::trim).filter(|text| !text.is_empty());

    if let Some(message) = message {
        args.extend(["-m", message]);
    }

    run(&repo, &args)?;

    Ok(())
}

/// The latest commits of the branch, past the ones skipped.
pub fn log(dir: &Path, limit: usize, skip: usize) -> Result<Vec<GitCommit>, String> {
    let repo = repository(dir)?;

    if !has_commits(&repo) {
        return Ok(Vec::new());
    }

    let count = format!("-n{limit}");
    let skipped = format!("--skip={skip}");
    let text = run(
        &repo,
        &["log", &count, &skipped, "--format=%h%x09%an%x09%aI%x09%s"],
    )?;

    Ok(text
        .lines()
        .filter_map(|line| {
            let mut fields = line.splitn(4, '\t');

            Some(GitCommit {
                hash: fields.next()?.into(),
                author: fields.next()?.into(),
                date: fields.next()?.into(),
                subject: fields.next()?.into(),
            })
        })
        .collect())
}

/// The commits of every branch and tag, newest first, each with its parents: what a
/// graph of the branches is drawn from. A part of them goes on where the one before
/// ended: the order is that of the whole, so the lines of the graph meet.
pub fn graph(dir: &Path, limit: usize, skip: usize) -> Result<Vec<GraphCommit>, String> {
    let repo = repository(dir)?;

    if !has_commits(&repo) {
        return Ok(Vec::new());
    }

    let count = format!("-n{limit}");
    let skipped = format!("--skip={skip}");
    let text = run(
        &repo,
        &[
            "log",
            &count,
            &skipped,
            "--date-order",
            "--branches",
            "--remotes",
            "--tags",
            "HEAD",
            "--format=%H%x09%P%x09%D%x09%an%x09%aI%x09%s",
        ],
    )?;

    Ok(text.lines().filter_map(parse_graph_line).collect())
}

/// One line of the log the graph is read from.
pub fn parse_graph_line(line: &str) -> Option<GraphCommit> {
    let mut fields = line.splitn(6, '\t');
    let hash = fields.next().filter(|hash| !hash.is_empty())?;
    let parents = fields.next()?;
    let refs = fields.next()?;

    Some(GraphCommit {
        hash: hash.into(),
        parents: parents.split_whitespace().map(String::from).collect(),
        refs: refs
            .split(", ")
            .filter(|name| !name.is_empty() && !name.ends_with("/HEAD"))
            // `HEAD -> main` is the branch the folder is on
            .flat_map(|name| match name.strip_prefix("HEAD -> ") {
                Some(branch) => vec!["HEAD".to_string(), branch.to_string()],
                None => vec![name.to_string()],
            })
            .collect(),
        author: fields.next()?.into(),
        date: fields.next()?.into(),
        subject: fields.next().unwrap_or_default().into(),
    })
}

/// A commit, named by its hash and nothing else: what is given is handed to git.
fn commit_hash(hash: &str) -> Result<&str, String> {
    let is_hash = (7..=64).contains(&hash.len()) && hash.chars().all(|c| c.is_ascii_hexdigit());

    is_hash
        .then_some(hash)
        .ok_or_else(|| format!("`{hash}` is not a commit"))
}

/// A path inside the repository, as git writes it: no way out of it.
fn inner_path(path: &str) -> Result<&str, String> {
    let is_inner = !path.is_empty()
        && !path.contains('\0')
        && !path.starts_with(['/', '\\', '-'])
        && !path.contains(':')
        && path
            .split(['/', '\\'])
            .all(|part| part != ".." && !part.is_empty());

    is_inner
        .then_some(path)
        .ok_or_else(|| format!("`{path}` is not a file of the repository"))
}

/// The files a commit changed.
pub fn commit_files(dir: &Path, hash: &str) -> Result<Vec<ChangedFile>, String> {
    let repo = repository(dir)?;
    let hash = commit_hash(hash)?;
    let text = run(
        &repo,
        &[
            "show",
            "--no-renames",
            "--name-status",
            "--format=",
            "--ignore-submodules=all",
            // a merge is told by what it brought to its branch
            "-m",
            "--first-parent",
            hash,
        ],
    )?;

    Ok(changed_files(&text))
}

/// All a commit says of itself, and how much it changed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitSummary {
    pub hash: String,
    pub author: String,
    /// ISO 8601.
    pub date: String,
    pub refs: Vec<String>,
    /// The whole message: its first line is the subject.
    pub message: String,
    pub files: u32,
    pub insertions: u32,
    pub deletions: u32,
}

/// What a commit says of itself and how much it changed, in one run of git. A merge is
/// counted by what it brought to its branch.
pub fn commit_summary(dir: &Path, hash: &str) -> Result<CommitSummary, String> {
    let repo = repository(dir)?;
    let hash = commit_hash(hash)?;
    let text = run(
        &repo,
        &[
            "show",
            "--shortstat",
            "--no-renames",
            "--no-ext-diff",
            "--no-textconv",
            "--ignore-submodules=all",
            "-m",
            "--first-parent",
            // the message ends where the byte that no message has is
            "--format=%H%x09%P%x09%D%x09%an%x09%aI%x09%n%B%x1f",
            hash,
        ],
    )?;

    parse_summary(&text).ok_or_else(|| format!("`{hash}` could not be read"))
}

/// Reads what `commit_summary` asks for.
fn parse_summary(text: &str) -> Option<CommitSummary> {
    let (said, counts) = text.rsplit_once('\u{1f}')?;
    let (head, message) = said.split_once('\n')?;
    let commit = parse_graph_line(head)?;
    // ` 52 files changed, 8495 insertions(+), 33 deletions(-)`, without what is none
    let count = |word: &str| {
        counts
            .split(',')
            .find(|part| part.contains(word))
            .and_then(|part| part.split_whitespace().next())
            .and_then(|number| number.parse().ok())
            .unwrap_or(0)
    };

    Some(CommitSummary {
        hash: commit.hash,
        author: commit.author,
        date: commit.date,
        refs: commit.refs,
        message: message.trim().to_string(),
        files: count("file"),
        insertions: count("insertion"),
        deletions: count("deletion"),
    })
}

/// Reads `--name-status`.
fn changed_files(text: &str) -> Vec<ChangedFile> {
    text.lines()
        .filter_map(|line| {
            let (letter, path) = line.split_once('\t')?;

            Some(ChangedFile {
                path: path.into(),
                state: state(letter.chars().next()?)?,
                source: None,
            })
        })
        .collect()
}

/// What is staged, for whoever writes its commit message: a summary of the files,
/// then the changes, cut at a size.
pub fn staged_diff(dir: &Path, max_bytes: usize) -> Result<String, String> {
    let repo = repository(dir)?;
    let summary = run(
        &repo,
        &[
            "diff",
            "--cached",
            "--stat",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--ignore-submodules=all",
        ],
    )?;
    let patch = run(
        &repo,
        &[
            "diff",
            "--cached",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--ignore-submodules=all",
        ],
    )?;

    Ok(bounded(format!("{summary}\n{patch}"), max_bytes))
}

/// The prompt for a commit message, with the diff where the template wants it (at
/// its end when it does not say).
pub fn commit_prompt(template: &str, diff: &str) -> String {
    if template.contains(DIFF) {
        template.replace(DIFF, diff)
    } else {
        format!("{}\n\n{diff}", template.trim_end())
    }
}

/// Whether a line starts a Conventional Commits message (`feat(scope)!: …`).
fn is_subject(line: &str) -> bool {
    let Some((head, rest)) = line.split_once(':') else {
        return false;
    };
    let head = head.strip_suffix('!').unwrap_or(head);
    let kind = head.split_once('(').map_or(
        head,
        |(kind, scope)| {
            if scope.ends_with(')') {
                kind
            } else {
                ""
            }
        },
    );

    !kind.is_empty()
        && kind.chars().all(|letter| letter.is_ascii_alphabetic())
        && rest.starts_with(' ')
        && !rest.trim().is_empty()
}

/// The commit message in what an AI tool answered: without the code fences, the
/// quotes or the sentence of introduction it may add around it.
pub fn clean_message(raw: &str) -> String {
    let unfenced: Vec<&str> = raw
        .lines()
        .filter(|line| !line.trim_start().starts_with("```"))
        .collect();
    let mut lines: &[&str] = &unfenced;

    while lines.first().is_some_and(|line| line.trim().is_empty()) {
        lines = &lines[1..];
    }

    // what comes before the message is not part of it
    let subject_at = lines
        .iter()
        .position(|line| is_subject(line.trim().trim_matches(['"', '\'', '`'])));

    match subject_at {
        Some(at) => lines = &lines[at..],
        None if lines.len() > 1 && lines[0].trim_end().ends_with(':') => lines = &lines[1..],
        None => {}
    }

    let text = lines.join("\n");
    let mut text = text.trim();

    for quote in ['"', '\'', '`'] {
        if text.len() >= 2 && text.starts_with(quote) && text.ends_with(quote) {
            text = text[1..text.len() - 1].trim();
        }
    }

    // a quote opened on the subject alone
    let text = match text.split_once('\n') {
        None => text.to_string(),
        Some((subject, body)) => {
            format!("{}\n{}", subject.trim_matches(['"', '`']).trim_end(), body)
        }
    };

    text.trim().to_string()
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::TempDir;

    use super::*;

    /// Removes a file for good, where a person would have it go to the recycle bin.
    fn remove_for_good(path: &Path) -> Result<(), String> {
        std::fs::remove_file(path).map_err(|error| error.to_string())
    }

    /// Runs git for the setup of a test, outside the door of the module.
    pub(super) fn setup(dir: &Path, args: &[&str]) {
        let output = Command::new("git")
            .current_dir(dir)
            .args(args)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .unwrap();

        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    /// Settings of its own, so the repository of a test owes nothing to the machine.
    pub(super) fn configure(dir: &Path) {
        for (name, value) in [
            ("user.name", "Vektora Test"),
            ("user.email", "test@vektora.invalid"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
            ("core.hooksPath", ".git/no-hooks"),
            ("init.defaultBranch", "main"),
        ] {
            setup(dir, &["config", name, value]);
        }
    }

    fn repo() -> TempDir {
        let dir = TempDir::new().unwrap();

        setup(dir.path(), &["init", "--quiet", "-b", "main"]);
        configure(dir.path());

        dir
    }

    fn write(dir: &Path, path: &str, text: &str) {
        let file = dir.join(path);

        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }

    /// A repository with one commit.
    fn repo_with_commit() -> TempDir {
        let dir = repo();

        write(dir.path(), "readme.md", "one\n");
        stage(dir.path(), &[]).unwrap();
        commit(dir.path(), "docs: start").unwrap();

        dir
    }

    #[test]
    fn a_folder_on_another_machine_is_told_from_a_local_one() {
        for path in [
            r"\\evil\share\repo",
            "//evil/share",
            r"\\?\UNC\evil\share",
            r"\\.\UNC\evil\share",
            r"\\.\GLOBALROOT\Device\Mup\evil\share",
            r"\\?\GLOBALROOT\Device\Mup\evil\share",
        ] {
            assert!(is_network(Path::new(path)), "{path}");
            assert!(git(Path::new(path), &["status"]).is_err(), "{path}");
        }

        for path in [
            r"C:\work\repo",
            "/home/me/repo",
            r"\\?\C:\work",
            r"\\.\C:\work",
            r"\\wsl$\Ubuntu\home",
            r"\\wsl.localhost\Ubuntu\home",
        ] {
            assert!(!is_network(Path::new(path)), "{path}");
        }
    }

    #[test]
    fn a_link_to_another_machine_is_told_without_being_followed() {
        let dir = TempDir::new().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let leads = |path: &str| leads_to_network(&root.join(path));

        fs::create_dir(root.join("real")).unwrap();
        link_folder(&root.join("near"), &root.join("real"));
        assert!(!leads("real/a.txt") && !leads("near/a.txt") && !leads("not/there"));

        // one that turns around itself leads nowhere: it is not followed for ever
        link_folder(&root.join("around"), &root.join("around"));
        assert!(leads("around/a.txt"));

        #[cfg(windows)]
        {
            let far = std::os::windows::fs::symlink_dir(r"\\127.0.0.1\none", root.join("far"));

            // Windows only lets some make them
            if far.is_ok() {
                link_folder(&root.join("next"), &root.join("far"));
                assert!(leads("far/a.txt") && leads("far") && leads("next/a.txt"));
            }
        }
    }

    #[test]
    fn the_folders_git_leaves_out_are_told_whole() {
        let dir = repo_with_commit();

        write(dir.path(), ".gitignore", "out/\n*.log\n");
        for path in ["out/deep/a.txt", "src/out/b.txt", "src/a.log", "src/c.txt"] {
            fs::create_dir_all(dir.path().join(path).parent().unwrap()).unwrap();
            write(dir.path(), path, "x\n");
        }

        let base = dir.path().to_string_lossy().replace('\\', "/");

        assert_eq!(
            ignored_folders(dir.path()).unwrap(),
            [format!("{base}/out"), format!("{base}/src/out")]
        );
        assert_eq!(
            ignored_folders(&dir.path().join("src")).unwrap(),
            [format!("{base}/src/out")]
        );
    }

    #[test]
    fn a_repository_that_names_programs_asks_for_trust() {
        let dir = repo_with_commit();
        let root = root(dir.path()).unwrap().to_string_lossy().to_string();

        // the repositories of these tests put their hooks aside: that is one
        assert_eq!(risks(dir.path()), ["core.hookspath"]);

        setup(dir.path(), &["config", "--unset", "core.hooksPath"]);
        assert!(risks(dir.path()).is_empty());
        assert!(guard(dir.path(), &[]).is_ok());

        setup(
            dir.path(),
            &["config", "filter.trap.clean", "echo ran > ran.txt"],
        );
        setup(dir.path(), &["config", "gpg.program", "trap"]);
        write(dir.path(), ".git/hooks/pre-commit", "#!/bin/sh\n");
        write(dir.path(), ".git/hooks/pre-push.sample", "#!/bin/sh\n");

        assert_eq!(
            risks(dir.path()),
            ["filter.trap.clean", "gpg.program", "hook: pre-commit"]
        );
        assert!(guard(dir.path(), &[]).is_err());
        assert!(guard(dir.path(), &["C:/somewhere/else".into()]).is_err());
        // however the folder is written
        assert!(guard(dir.path(), &[root.replace('/', "\\").to_uppercase()]).is_ok());
        // a worktree has settings of its own, read too
        setup(dir.path(), &["config", "--unset", "gpg.program"]);
        setup(dir.path(), &["config", "extensions.worktreeConfig", "true"]);
        setup(
            dir.path(),
            &["config", "--worktree", "core.sshCommand", "trap"],
        );
        assert_eq!(
            risks(dir.path()),
            [
                "core.sshcommand",
                "extensions.worktreeconfig",
                "filter.trap.clean",
                "hook: pre-commit"
            ]
        );
        for name in [
            "core.alternateRefsCommand",
            "gc.recentObjectsHook",
            "sequence.editor",
            "trailer.sign.cmd",
            "trailer.sign.command",
        ] {
            setup(dir.path(), &["config", name, "trap"]);
            assert!(
                risks(dir.path()).contains(&name.to_lowercase()),
                "{name} is not asked about"
            );
            setup(dir.path(), &["config", "--unset", name]);
        }
        // what cannot be read counts as a risk
        assert!(!risks(&dir.path().join("no-such-folder")).is_empty());
        // asking ran nothing
        assert!(!dir.path().join("ran.txt").exists());
    }

    /// A repository can name programs for git to run. Reading one must not run them.
    #[test]
    fn reading_a_repository_does_not_run_what_its_settings_name() {
        let dir = repo_with_commit();
        let marker = dir.path().join("ran.txt");

        write(dir.path(), "readme.md", "two\n");
        // each leaves a file behind when git runs it; `#` drops what git adds after
        setup(
            dir.path(),
            &["config", "diff.external", "echo ran > ran.txt #"],
        );
        setup(
            dir.path(),
            &["config", "core.fsmonitor", "echo ran > ran.txt #"],
        );

        // git as it comes does run them: the trap is a real one
        Command::new("git")
            .current_dir(dir.path())
            .args(["diff"])
            .output()
            .unwrap();
        assert!(marker.exists(), "the settings of the test run nothing");
        fs::remove_file(&marker).unwrap();

        status(dir.path()).unwrap();
        let shown = diff(dir.path(), "readme.md", false).unwrap();
        stage(dir.path(), &[]).unwrap();
        diff(dir.path(), "readme.md", true).unwrap();
        staged_diff(dir.path(), 20_000).ok();
        log(dir.path(), 3, 0).unwrap();
        branches(dir.path()).unwrap();
        unstage(dir.path(), &[]).unwrap();

        assert!(shown.contains("+two"), "{shown}");
        assert!(
            !marker.exists(),
            "git ran a program named by the repository"
        );
    }

    fn paths(names: &[&str]) -> Vec<String> {
        names.iter().map(ToString::to_string).collect()
    }

    fn file<'a>(status: &'a GitStatus, path: &str) -> &'a GitFile {
        status
            .files
            .iter()
            .find(|file| file.path == path)
            .unwrap_or_else(|| panic!("{path} is not in {:?}", status.files))
    }

    #[test]
    fn the_status_text_is_read() {
        let text = [
            "# branch.oid 1234",
            "# branch.head feature/x",
            "# branch.upstream origin/feature/x",
            "# branch.ab +2 -1",
            "1 M. N... 100644 100644 100644 aaa bbb src/staged.rs",
            "1 .M N... 100644 100644 100644 aaa bbb with space.txt",
            "1 AM N... 000000 100644 100644 aaa bbb both.txt",
            "1 .D N... 100644 100644 000000 aaa bbb gone.txt",
            "2 R. N... 100644 100644 100644 aaa bbb R100 new name.txt",
            "old name.txt",
            "u UU N... 100644 100644 100644 100644 aaa bbb ccc clash.txt",
            "? new file.txt",
            "! ignored.log",
            "",
        ]
        .join("\0");
        let status = parse_status("/repo", &text);

        assert_eq!(status.root, "/repo");
        assert_eq!(status.branch.as_deref(), Some("feature/x"));
        assert_eq!(status.upstream.as_deref(), Some("origin/feature/x"));
        assert_eq!((status.ahead, status.behind), (2, 1));
        assert!(!status.detached);
        assert_eq!(status.files.len(), 7);

        assert_eq!(
            file(&status, "src/staged.rs").staged.as_deref(),
            Some("modified")
        );
        assert_eq!(file(&status, "src/staged.rs").unstaged, None);
        assert_eq!(
            file(&status, "with space.txt").unstaged.as_deref(),
            Some("modified")
        );
        assert_eq!(file(&status, "both.txt").staged.as_deref(), Some("added"));
        assert_eq!(
            file(&status, "both.txt").unstaged.as_deref(),
            Some("modified")
        );
        assert_eq!(
            file(&status, "gone.txt").unstaged.as_deref(),
            Some("deleted")
        );

        let renamed = file(&status, "new name.txt");

        assert_eq!(renamed.staged.as_deref(), Some("renamed"));
        assert_eq!(renamed.original_path.as_deref(), Some("old name.txt"));

        assert!(file(&status, "clash.txt").conflict);
        assert_eq!(
            file(&status, "new file.txt").unstaged.as_deref(),
            Some("untracked")
        );
    }

    #[test]
    fn a_detached_head_has_no_branch() {
        let status = parse_status("/repo", "# branch.oid 1234\0# branch.head (detached)\0");

        assert!(status.detached);
        // the commit it is on tells a commit made elsewhere, with no branch to count by
        assert_eq!(status.head.as_deref(), Some("1234"));
        assert_eq!(parse_status("/repo", "# branch.oid (initial)\0").head, None);
        assert_eq!(status.branch, None);
        assert_eq!(status.upstream, None);
    }

    #[test]
    fn a_folder_outside_a_repository_has_no_status() {
        let dir = TempDir::new().unwrap();

        // a temp folder could sit inside a repository: only then is there a root
        if root(dir.path()).is_none() {
            assert!(status(dir.path())
                .unwrap_err()
                .contains("not in a git repository"));
        }
    }

    #[test]
    fn the_status_of_a_repository_follows_its_files() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "one\ntwo\n");
        write(dir.path(), "docs/new file.md", "new\n");

        // from a folder inside it, the repository is the same
        let status = status(&dir.path().join("docs")).unwrap();

        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(status.upstream, None);
        assert!(root(dir.path()).is_some());
        assert_eq!(
            file(&status, "readme.md").unstaged.as_deref(),
            Some("modified")
        );
        assert_eq!(
            file(&status, "docs/new file.md").unstaged.as_deref(),
            Some("untracked")
        );
    }

    #[test]
    fn files_are_staged_and_unstaged() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "changed\n");
        write(dir.path(), "a b.txt", "new\n");

        stage(dir.path(), &paths(&["a b.txt"])).unwrap();

        let staged = status(dir.path()).unwrap();

        assert_eq!(file(&staged, "a b.txt").staged.as_deref(), Some("added"));
        assert_eq!(file(&staged, "readme.md").staged, None);

        stage(dir.path(), &[]).unwrap();
        assert_eq!(
            file(&status(dir.path()).unwrap(), "readme.md")
                .staged
                .as_deref(),
            Some("modified")
        );

        unstage(dir.path(), &paths(&["a b.txt"])).unwrap();

        let partly = status(dir.path()).unwrap();

        assert_eq!(
            file(&partly, "a b.txt").unstaged.as_deref(),
            Some("untracked")
        );
        assert_eq!(
            file(&partly, "readme.md").staged.as_deref(),
            Some("modified")
        );

        unstage(dir.path(), &[]).unwrap();
        assert!(status(dir.path())
            .unwrap()
            .files
            .iter()
            .all(|file| file.staged.is_none()));
    }

    fn pull(dir: &Path) -> Result<(), String> {
        act(dir, &GitAction::Pull { how: "ff".into() })
    }

    fn stash_pop(dir: &Path) -> Result<(), String> {
        act(dir, &GitAction::StashPop { index: 0 })
    }

    /// What each branch is called, the current one marked.
    fn names(dir: &Path) -> Vec<String> {
        branches(dir)
            .unwrap()
            .into_iter()
            .map(|branch| format!("{}{}", if branch.current { "*" } else { "" }, branch.name))
            .collect()
    }

    fn commit_file(dir: &Path, name: &str, text: &str) -> String {
        write(dir, name, text);
        stage(dir, &[]).unwrap();
        commit(dir, &format!("{name}: {}", text.trim())).unwrap();
        run(dir, &["rev-parse", "HEAD"]).unwrap().trim().to_string()
    }

    #[test]
    fn a_commit_says_its_whole_message_and_how_much_it_changed() {
        let dir = repo_with_commit();
        let dir = dir.path();
        let first = run(dir, &["rev-parse", "HEAD"]).unwrap().trim().to_string();

        // the first one of all is counted from nothing
        let summary = commit_summary(dir, &first).unwrap();

        assert_eq!((summary.files, summary.insertions, summary.deletions), (1, 1, 0));

        write(dir, "readme.md", "two\nthree\n");
        stage(dir, &[]).unwrap();
        commit(dir, "docs: more\n\nWhy, with 9 files changed, 7 insertions(+)\n\nEnd").unwrap();
        setup(dir, &["tag", "v1"]);

        let summary = commit_summary(dir, "HEAD").map(|_| ());

        // only a hash names a commit: nothing else is handed to git
        assert!(summary.is_err());

        let second = run(dir, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        let summary = commit_summary(dir, &second[..9]).unwrap();

        assert_eq!(summary.hash, second);
        assert_eq!(
            summary.message,
            "docs: more\n\nWhy, with 9 files changed, 7 insertions(+)\n\nEnd"
        );
        assert_eq!((summary.files, summary.insertions, summary.deletions), (1, 2, 1));
        assert!(summary.refs.contains(&"tag: v1".to_string()));

        // a merge is what it brought
        let home = status(dir).unwrap().branch.unwrap();

        setup(dir, &["switch", "-c", "side", &first]);
        commit_file(dir, "side.txt", "a\nb\nc\n");
        setup(dir, &["switch", &home]);
        setup(dir, &["merge", "--no-ff", "-m", "Merge side", "side"]);

        let merge = run(dir, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        let summary = commit_summary(dir, &merge).unwrap();

        assert_eq!((summary.files, summary.insertions), (1, 3));
        assert_eq!(summary.message, "Merge side");
    }

    #[test]
    fn a_branch_is_made_from_another_renamed_merged_and_deleted_once_merged() {
        let dir = repo_with_commit();
        let dir = dir.path();
        let home = status(dir).unwrap().branch.unwrap();
        let act = |action: GitAction| super::act(dir, &action);

        act(GitAction::Branch {
            name: "side".into(),
            from: home.clone(),
        })
        .unwrap();
        commit_file(dir, "side.txt", "one\n");
        act(GitAction::Rename {
            from: "side".into(),
            to: "other".into(),
        })
        .unwrap();
        switch(dir, &home).unwrap();
        assert_eq!(names(dir).len(), 2);

        // its commit is nowhere else: git does not delete it
        assert!(act(GitAction::Delete {
            name: "other".into()
        })
        .is_err());
        act(GitAction::Merge {
            name: "other".into(),
        })
        .unwrap();
        assert!(dir.join("side.txt").exists());
        act(GitAction::Delete {
            name: "other".into(),
        })
        .unwrap();
        assert_eq!(names(dir), [format!("*{home}")]);

        let branch = &branches(dir).unwrap()[0];

        assert_eq!(branch.subject, "side.txt: one");
        assert!(branch.date.starts_with("20"), "{}", branch.date);
    }

    #[test]
    fn a_merge_that_stops_is_told_and_put_back_or_gone_on_with() {
        let dir = repo_with_commit();
        let dir = dir.path();
        let home = status(dir).unwrap().branch.unwrap();

        act(
            dir,
            &GitAction::Branch {
                name: "side".into(),
                from: home.clone(),
            },
        )
        .unwrap();
        commit_file(dir, "readme.md", "theirs\n");
        switch(dir, &home).unwrap();
        commit_file(dir, "readme.md", "ours\n");
        assert_eq!(status(dir).unwrap().operation, None);

        let merge = GitAction::Merge {
            name: "side".into(),
        };

        assert!(act(dir, &merge).is_err());

        let stopped = status(dir).unwrap();

        assert_eq!(stopped.operation.as_deref(), Some("merge"));
        assert!(file(&stopped, "readme.md").conflict);

        act(dir, &GitAction::Abort).unwrap();
        assert_eq!(status(dir).unwrap().operation, None);
        assert!(act(dir, &GitAction::Abort).is_err(), "nothing is halfway");

        act(dir, &merge).unwrap_err();
        write(dir, "readme.md", "both\n");
        stage(dir, &paths(&["readme.md"])).unwrap();
        act(dir, &GitAction::Continue).unwrap();
        assert_eq!(status(dir).unwrap().operation, None);
        assert!(status(dir).unwrap().files.is_empty());
    }

    #[test]
    fn the_last_commit_is_changed_only_while_it_was_not_sent() {
        let dir = repo_with_commit();
        let dir = dir.path();
        let remote = TempDir::new().unwrap();

        run(remote.path(), &["init", "--quiet", "--bare"]).unwrap();
        commit_file(dir, "a.txt", "one\n");
        write(dir, "a.txt", "two\n");
        stage(dir, &[]).unwrap();
        act(
            dir,
            &GitAction::Amend {
                message: "said better".into(),
            },
        )
        .unwrap();
        assert_eq!(message(dir, None).unwrap(), "said better");
        assert!(status(dir).unwrap().files.is_empty());

        run(
            dir,
            &["remote", "add", "origin", &remote.path().to_string_lossy()],
        )
        .unwrap();
        push(dir).unwrap();
        assert!(act(
            dir,
            &GitAction::Amend {
                message: "again".into()
            }
        )
        .unwrap_err()
        .contains("sent already"));
        assert_eq!(message(dir, None).unwrap(), "said better");

        // what was sent is not moved after another branch; what was not, is
        let home = status(dir).unwrap().branch.unwrap();
        let start = run(dir, &["rev-parse", "HEAD~1"])
            .unwrap()
            .trim()
            .to_string();

        act(
            dir,
            &GitAction::Branch {
                name: "side".into(),
                from: start,
            },
        )
        .unwrap();
        commit_file(dir, "side.txt", "one\n");
        switch(dir, &home).unwrap();
        assert!(act(
            dir,
            &GitAction::Rebase {
                name: "side".into()
            }
        )
        .unwrap_err()
        .contains("sent already"));
        switch(dir, "side").unwrap();
        act(dir, &GitAction::Rebase { name: home.clone() }).unwrap();
        assert!(dir.join("a.txt").exists() && dir.join("side.txt").exists());
        switch(dir, &home).unwrap();
        act(dir, &GitAction::Fetch).unwrap();
        act(dir, &GitAction::Pull { how: "ff".into() }).unwrap();
    }

    #[test]
    fn a_commit_is_taken_undone_and_named_by_its_hash_alone() {
        let dir = repo_with_commit();
        let dir = dir.path();
        let home = status(dir).unwrap().branch.unwrap();

        act(
            dir,
            &GitAction::Branch {
                name: "side".into(),
                from: home.clone(),
            },
        )
        .unwrap();

        let hash = commit_file(dir, "side.txt", "one\n");

        switch(dir, &home).unwrap();
        act(dir, &GitAction::CherryPick { hash: hash.clone() }).unwrap();
        assert!(dir.join("side.txt").exists());

        let taken = run(dir, &["rev-parse", "HEAD"]).unwrap().trim().to_string();

        act(
            dir,
            &GitAction::Tag {
                name: "v1".into(),
                hash: taken.clone(),
            },
        )
        .unwrap();
        act(dir, &GitAction::Revert { hash: taken }).unwrap();
        assert!(!dir.join("side.txt").exists());

        for wrong in ["--abort", "HEAD", "side"] {
            assert!(act(dir, &GitAction::CherryPick { hash: wrong.into() }).is_err());
        }
        assert!(act(
            dir,
            &GitAction::Merge {
                name: "--abort".into()
            }
        )
        .is_err());
    }

    #[test]
    fn what_is_put_aside_is_brought_back_or_dropped_by_its_place() {
        let dir = repo_with_commit();
        let dir = dir.path();

        for name in ["one.txt", "two.txt"] {
            write(dir, name, "new\n");
            stash(dir, Some(name)).unwrap();
        }

        // the latest is the first
        act(dir, &GitAction::StashApply { index: 1 }).unwrap();
        assert!(dir.join("one.txt").exists());
        assert_eq!(stashes(dir).unwrap().len(), 2);
        act(dir, &GitAction::StashDrop { index: 1 }).unwrap();
        act(dir, &GitAction::StashPop { index: 0 }).unwrap();
        assert!(dir.join("two.txt").exists());
        assert!(stashes(dir).unwrap().is_empty());
    }

    #[test]
    fn files_are_unstaged_before_the_first_commit() {
        let dir = repo();

        write(dir.path(), "first.txt", "one\n");
        stage(dir.path(), &[]).unwrap();
        assert_eq!(
            file(&status(dir.path()).unwrap(), "first.txt")
                .staged
                .as_deref(),
            Some("added")
        );

        unstage(dir.path(), &paths(&["first.txt"])).unwrap();

        let after = status(dir.path()).unwrap();

        assert_eq!(file(&after, "first.txt").staged, None);
        assert_eq!(
            file(&after, "first.txt").unstaged.as_deref(),
            Some("untracked")
        );
        assert!(dir.path().join("first.txt").exists());
        assert!(log(dir.path(), 5, 0).unwrap().is_empty());
        assert!(branches(dir.path()).unwrap().is_empty());
    }

    #[test]
    fn a_renamed_file_is_told_with_where_it_was() {
        let dir = repo_with_commit();

        fs::rename(dir.path().join("readme.md"), dir.path().join("read me.md")).unwrap();
        stage(dir.path(), &[]).unwrap();

        let status = status(dir.path()).unwrap();
        let renamed = file(&status, "read me.md");

        assert_eq!(renamed.staged.as_deref(), Some("renamed"));
        assert_eq!(renamed.original_path.as_deref(), Some("readme.md"));
    }

    #[test]
    fn the_diff_of_a_file_is_what_changed() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "one\ntwo\n");

        let unstaged = diff(dir.path(), "readme.md", false).unwrap();

        assert!(unstaged.contains("+two"), "{unstaged}");
        assert_eq!(diff(dir.path(), "readme.md", true).unwrap(), "");

        stage(dir.path(), &paths(&["readme.md"])).unwrap();
        assert!(diff(dir.path(), "readme.md", true)
            .unwrap()
            .contains("+two"));
        assert_eq!(diff(dir.path(), "readme.md", false).unwrap(), "");
    }

    #[test]
    fn a_new_file_is_a_diff_of_added_lines() {
        let dir = repo_with_commit();

        write(dir.path(), "new file.txt", "alpha\nbeta\n");
        write(dir.path(), "image.bin", "ab\0cd");

        let text = diff(dir.path(), "new file.txt", false).unwrap();

        assert!(text.contains("+++ b/new file.txt"), "{text}");
        assert!(text.contains("@@ -0,0 +1,2 @@"));
        assert!(text.contains("+alpha\n+beta\n"));
        assert!(diff(dir.path(), "image.bin", false)
            .unwrap()
            .starts_with("Binary file"));
    }

    #[test]
    fn a_long_diff_is_cut_and_says_so() {
        let dir = repo_with_commit();
        let long = "a line of some length to fill the diff\n".repeat(8000);

        write(dir.path(), "long.txt", &long);
        write(dir.path(), "readme.md", &long);

        for path in ["long.txt", "readme.md"] {
            let text = diff(dir.path(), path, false).unwrap();

            assert!(text.len() <= DIFF_LIMIT + 200, "{}", text.len());
            assert!(text.trim_end().ends_with(CUT_MARK));
        }

        assert_eq!(bounded("añb".into(), 2), format!("a\n{CUT_MARK}\n"));
        assert_eq!(bounded("short".into(), 10), "short");
    }

    #[test]
    fn changes_are_discarded_only_for_the_files_named() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "changed\n");
        write(dir.path(), "keep.txt", "kept\n");
        write(dir.path(), "drop me.txt", "dropped\n");

        assert!(discard(dir.path(), &[], &remove_for_good).is_err());
        assert_eq!(
            fs::read_to_string(dir.path().join("readme.md")).unwrap(),
            "changed\n"
        );

        discard(dir.path(), &paths(&["readme.md", "drop me.txt"]), &remove_for_good).unwrap();

        assert_eq!(
            fs::read_to_string(dir.path().join("readme.md")).unwrap(),
            "one\n"
        );
        assert!(!dir.path().join("drop me.txt").exists());
        assert!(dir.path().join("keep.txt").exists());
    }

    #[test]
    fn a_commit_needs_a_message_and_something_staged() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "two\n");

        assert!(commit(dir.path(), "  \n").unwrap_err().contains("message"));
        assert!(commit(dir.path(), "fix: two")
            .unwrap_err()
            .contains("nothing is staged"));

        stage(dir.path(), &[]).unwrap();

        let hash = commit(dir.path(), "fix: two\n\nWhy it is two.").unwrap();
        let commits = log(dir.path(), 10, 0).unwrap();

        assert!(hash.len() >= 7);
        assert_eq!(commits.len(), 2);
        assert_eq!(commits[0].hash, hash);
        assert_eq!(commits[0].subject, "fix: two");
        assert_eq!(commits[0].author, "Vektora Test");
        assert!(commits[0].date.contains('T'), "{}", commits[0].date);
        assert_eq!(log(dir.path(), 1, 0).unwrap().len(), 1);
        assert_eq!(log(dir.path(), 10, 1).unwrap(), commits[1..]);
        assert!(log(dir.path(), 10, commits.len()).unwrap().is_empty());
        assert!(status(dir.path()).unwrap().files.is_empty());
    }

    #[test]
    fn branches_are_made_and_switched() {
        let dir = repo_with_commit();

        create_branch(dir.path(), "feature/tabs").unwrap();
        assert_eq!(
            status(dir.path()).unwrap().branch.as_deref(),
            Some("feature/tabs")
        );

        switch(dir.path(), "main").unwrap();

        let all = branches(dir.path()).unwrap();
        let names: Vec<&str> = all.iter().map(|branch| branch.name.as_str()).collect();

        assert_eq!(names, ["feature/tabs", "main"]);
        assert!(
            all.iter()
                .find(|branch| branch.name == "main")
                .unwrap()
                .current
        );
        assert!(all.iter().all(|branch| !branch.remote));

        assert!(switch(dir.path(), "-c").is_err());
        assert!(create_branch(dir.path(), "--force").is_err());
        assert!(create_branch(dir.path(), " ").is_err());
        assert!(switch(dir.path(), "nowhere").is_err());
    }

    #[test]
    fn changes_are_put_aside_and_brought_back() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "changed\n");
        write(dir.path(), "new.txt", "new\n");

        stash(dir.path(), Some("half done")).unwrap();

        assert!(status(dir.path()).unwrap().files.is_empty());
        assert!(!dir.path().join("new.txt").exists());

        let aside = stashes(dir.path()).unwrap();

        assert_eq!(aside.len(), 1);
        assert_eq!(aside[0].index, 0);
        assert!(
            aside[0].message.contains("half done"),
            "{}",
            aside[0].message
        );

        stash_pop(dir.path()).unwrap();

        assert!(stashes(dir.path()).unwrap().is_empty());
        assert_eq!(
            fs::read_to_string(dir.path().join("readme.md")).unwrap(),
            "changed\n"
        );
        assert!(dir.path().join("new.txt").exists());
        assert!(stash_pop(dir.path()).is_err());
    }

    #[test]
    fn a_fetch_is_of_the_remote_of_the_branch_or_of_all() {
        let dir = repo_with_commit();
        let dir = dir.path();
        let remotes = [TempDir::new().unwrap(), TempDir::new().unwrap()];

        for (name, remote) in ["origin", "other"].iter().zip(&remotes) {
            setup(remote.path(), &["init", "--quiet", "--bare", "-b", "main"]);
            setup(dir, &["remote", "add", name, &remote.path().to_string_lossy().replace('\\', "/")]);
            // it is there, and nothing of it is known here
            setup(dir, &["push", "--quiet", name, "HEAD:news"]);
            setup(dir, &["update-ref", "-d", &format!("refs/remotes/{name}/news")]);
        }

        let known = |name: &str| branches(dir).unwrap().iter().any(|branch| branch.name == name);

        act(dir, &GitAction::Fetch).unwrap();
        assert!(known("origin/news") && !known("other/news"));

        act(dir, &GitAction::FetchAll).unwrap();
        assert!(known("other/news"));
    }

    /// A repository with one commit of its own (`mine`) or none, behind its remote by one.
    fn behind_its_remote(mine: bool) -> (TempDir, TempDir) {
        let remote = TempDir::new().unwrap();

        setup(remote.path(), &["init", "--quiet", "--bare", "-b", "main"]);

        let dir = repo_with_commit();
        let url = remote.path().to_string_lossy().replace('\\', "/");

        setup(dir.path(), &["remote", "add", "origin", &url]);
        push(dir.path()).unwrap();

        let other = TempDir::new().unwrap();

        setup(other.path(), &["clone", "--quiet", &url, "."]);
        configure(other.path());
        write(other.path(), "theirs.txt", "theirs\n");
        stage(other.path(), &[]).unwrap();
        commit(other.path(), "feat: theirs").unwrap();
        push(other.path()).unwrap();

        if mine {
            write(dir.path(), "mine.txt", "mine\n");
            stage(dir.path(), &[]).unwrap();
            commit(dir.path(), "feat: mine").unwrap();
        }

        (dir, remote)
    }

    #[test]
    fn what_was_fetched_is_joined_without_the_remote() {
        for (how, mine) in [("ff", false), ("merge", true), ("rebase", true)] {
            let (dir, remote) = behind_its_remote(mine);
            let dir = dir.path();

            act(dir, &GitAction::Fetch).unwrap();
            // with no remote to ask, only what was fetched can be joined
            drop(remote);
            act(dir, &GitAction::Integrate { how: how.into() }).unwrap();

            let now = status(dir).unwrap();

            assert_eq!(now.behind, 0, "{how}");
            assert!(dir.join("theirs.txt").exists(), "{how}");
            assert_eq!(
                now.ahead,
                match how {
                    "ff" => 0,
                    // the commit of the person, and the one that joins both
                    "merge" => 2,
                    _ => 1,
                },
                "{how}"
            );
        }

        // both went their own way: nothing is joined unasked
        let (dir, _remote) = behind_its_remote(true);

        act(dir.path(), &GitAction::Fetch).unwrap();
        assert!(act(dir.path(), &GitAction::Integrate { how: "ff".into() }).is_err());
    }

    #[test]
    fn a_branch_is_pushed_and_pulled_with_a_remote_beside_it() {
        let remote = TempDir::new().unwrap();

        setup(remote.path(), &["init", "--quiet", "--bare", "-b", "main"]);

        let dir = repo_with_commit();
        let url = remote.path().to_string_lossy().replace('\\', "/");

        setup(dir.path(), &["remote", "add", "origin", &url]);

        // the first push makes the branch follow its remote
        push(dir.path()).unwrap();

        let pushed = status(dir.path()).unwrap();

        assert_eq!(pushed.upstream.as_deref(), Some("origin/main"));
        assert_eq!((pushed.ahead, pushed.behind), (0, 0));

        write(dir.path(), "readme.md", "two\n");
        stage(dir.path(), &[]).unwrap();
        commit(dir.path(), "docs: two").unwrap();
        assert_eq!(status(dir.path()).unwrap().ahead, 1);

        push(dir.path()).unwrap();
        assert_eq!(status(dir.path()).unwrap().ahead, 0);

        // someone else, from a clone of their own
        let other = TempDir::new().unwrap();

        setup(other.path(), &["clone", "--quiet", &url, "."]);
        configure(other.path());
        create_branch(other.path(), "feature").unwrap();
        write(other.path(), "feature.txt", "feature\n");
        stage(other.path(), &[]).unwrap();
        commit(other.path(), "feat: feature").unwrap();
        push(other.path()).unwrap();
        switch(other.path(), "main").unwrap();
        write(other.path(), "readme.md", "three\n");
        stage(other.path(), &[]).unwrap();
        commit(other.path(), "docs: three").unwrap();
        push(other.path()).unwrap();

        setup(dir.path(), &["fetch", "--quiet"]);
        assert_eq!(status(dir.path()).unwrap().behind, 1);

        pull(dir.path()).unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join("readme.md")).unwrap(),
            "three\n"
        );

        // a branch of the remote is followed by one of its own
        let all = branches(dir.path()).unwrap();

        assert!(all
            .iter()
            .any(|branch| branch.remote && branch.name == "origin/feature"));
        assert!(all.iter().all(|branch| !branch.name.ends_with("/HEAD")));
        assert_eq!(
            all.iter()
                .find(|branch| branch.name == "main")
                .unwrap()
                .upstream
                .as_deref(),
            Some("origin/main")
        );

        switch(dir.path(), "origin/feature").unwrap();

        let followed = status(dir.path()).unwrap();

        assert_eq!(followed.branch.as_deref(), Some("feature"));
        assert_eq!(followed.upstream.as_deref(), Some("origin/feature"));

        // and once it has its own, that one is taken
        switch(dir.path(), "main").unwrap();
        switch(dir.path(), "origin/feature").unwrap();
        assert_eq!(
            status(dir.path()).unwrap().branch.as_deref(),
            Some("feature")
        );
    }

    #[test]
    fn what_is_staged_is_told_for_a_commit_message() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "one\ntwo\n");
        write(dir.path(), "not staged.txt", "secret\n");
        stage(dir.path(), &paths(&["readme.md"])).unwrap();

        let text = staged_diff(dir.path(), 10_000).unwrap();

        assert!(text.contains("readme.md | 1 +"), "{text}");
        assert!(text.contains("+two"));
        assert!(!text.contains("secret"));
        assert!(text.find("readme.md |").unwrap() < text.find("+two").unwrap());

        let cut = staged_diff(dir.path(), 40).unwrap();

        assert!(cut.trim_end().ends_with(CUT_MARK));
        assert!(cut.len() < 40 + CUT_MARK.len() + 4);
    }

    #[test]
    fn the_prompt_of_a_commit_message_holds_the_diff() {
        assert!(COMMIT_PROMPT.contains(DIFF));
        assert!(COMMIT_PROMPT.contains("Conventional Commits"));
        assert_eq!(standard_prompt("plain"), COMMIT_PROMPT);
        assert!(standard_prompt("gitmoji").contains("feat ✨"));
        assert!(standard_prompt("").ends_with(DIFF));

        let prompt = commit_prompt(COMMIT_PROMPT, "+two");

        assert!(prompt.ends_with("+two"));
        assert!(!prompt.contains(DIFF));
        assert_eq!(commit_prompt("Say it: {diff}!", "x"), "Say it: x!");
        assert_eq!(
            commit_prompt("No place for it\n", "x"),
            "No place for it\n\nx"
        );
    }

    #[test]
    fn a_commit_message_is_taken_out_of_what_was_answered() {
        assert_eq!(clean_message("feat(ui): add tabs\n"), "feat(ui): add tabs");
        assert_eq!(
            clean_message("```\nfeat(ui): add tabs\n\nWith groups.\n```\n"),
            "feat(ui): add tabs\n\nWith groups."
        );
        assert_eq!(
            clean_message("Here is the commit message:\n\n```text\nfix: close the pane\n```"),
            "fix: close the pane"
        );
        assert_eq!(
            clean_message("Sure! Based on the diff:\n\"refactor!: drop the old store\""),
            "refactor!: drop the old store"
        );
        assert_eq!(clean_message("`chore: bump`"), "chore: bump");
        assert_eq!(
            clean_message("Here it is:\nUpdate the readme"),
            "Update the readme"
        );
        assert_eq!(clean_message("Update the readme"), "Update the readme");
        assert_eq!(
            clean_message("fix(core): keep the note: it matters\n\n- one\n- two"),
            "fix(core): keep the note: it matters\n\n- one\n- two"
        );
        assert_eq!(clean_message("  \n"), "");
        assert_eq!(
            clean_message("```\nfeat(git) ✨: add the type picker\n```"),
            "feat(git) ✨: add the type picker"
        );
        assert_eq!(
            clean_message("Here it is:\nfix 🐛: close the pane"),
            "fix 🐛: close the pane"
        );
    }

    #[test]
    fn what_could_lose_work_is_refused() {
        for args in [
            vec!["push", "--force"],
            vec!["push", "--force-with-lease"],
            vec!["push", "-f"],
            vec!["push", "-uf", "origin", "main"],
            vec!["push", "origin", "+main"],
            vec!["reset", "--hard"],
            vec!["reset", "--hard", "HEAD~1"],
            vec!["branch", "-D", "main"],
            vec!["branch", "-df", "main"],
            vec!["branch", "--delete", "--force", "main"],
            vec!["branch", "-M", "main", "other"],
            vec!["branch", "-f", "main", "HEAD~1"],
            vec!["clean", "-f"],
            vec!["clean", "-f", "--"],
            vec!["clean", "-fd", "--", "x"],
            vec!["clean", "-fx", "--", "x"],
            vec!["switch", "--force", "main"],
        ] {
            assert!(refusal(&args).is_some(), "{args:?}");
            assert!(git(Path::new("."), &args).is_err(), "{args:?}");
        }

        for args in [
            vec!["push"],
            vec!["branch", "-d", "main"],
            vec!["branch", "-m", "main", "other"],
            vec!["push", "-u", "origin", "main"],
            vec!["clean", "-f", "--", "a file.txt"],
            vec!["restore", "--worktree", "--", "--force"],
            vec!["switch", "-c", "feature"],
            vec!["add", "-A", "--", "-f"],
        ] {
            assert_eq!(refusal(&args), None, "{args:?}");
        }
    }

    #[test]
    fn nothing_the_module_runs_could_lose_work_unasked() {
        // every operation of the module, once
        let remote = TempDir::new().unwrap();

        setup(remote.path(), &["init", "--quiet", "--bare", "-b", "main"]);

        let dir = repo_with_commit();
        let url = remote.path().to_string_lossy().replace('\\', "/");

        setup(dir.path(), &["remote", "add", "origin", &url]);
        push(dir.path()).unwrap();
        push(dir.path()).unwrap();
        pull(dir.path()).unwrap();
        write(dir.path(), "readme.md", "two\n");
        write(dir.path(), "new.txt", "new\n");
        diff(dir.path(), "readme.md", false).unwrap();
        diff(dir.path(), "new.txt", false).unwrap();
        stage(dir.path(), &[]).unwrap();
        staged_diff(dir.path(), 1000).unwrap();
        unstage(dir.path(), &[]).unwrap();
        stash(dir.path(), None).unwrap();
        stashes(dir.path()).unwrap();
        stash_pop(dir.path()).unwrap();
        discard(dir.path(), &paths(&["readme.md", "new.txt"]), &remove_for_good).unwrap();
        create_branch(dir.path(), "other").unwrap();
        switch(dir.path(), "main").unwrap();
        branches(dir.path()).unwrap();
        log(dir.path(), 3, 0).unwrap();

        let calls = CALLS.lock().unwrap().clone();

        assert!(calls.len() > 20);

        for call in &calls {
            let args: Vec<&str> = call.iter().map(String::as_str).collect();
            let options = args.split(|arg| *arg == "--").next().unwrap();

            assert!(
                !options.iter().any(|arg| arg.starts_with("--force")),
                "{call:?}"
            );
            assert!(!options.contains(&"--hard"), "{call:?}");
            assert_ne!(args[0], "reset", "{call:?}");

            if args[0] == "branch" {
                // git refuses `-d` for commits that are nowhere else
                assert!(["-d", "-m", "--remotes"].contains(&args[1]), "{call:?}");
            }

            if args[0] == "push" {
                assert!(!options.contains(&"-f"), "{call:?}");
            }

            if args[0] == "clean" {
                let at = args.iter().position(|arg| *arg == "--").unwrap();

                assert_eq!(&args[..at], ["clean", "-f"], "{call:?}");
                assert!(args.len() > at + 1, "{call:?}");
            }
        }
    }

    #[test]
    fn a_branch_says_how_far_it_is_from_its_upstream() {
        assert_eq!(tracked("[ahead 2, behind 13]", "ahead "), 2);
        assert_eq!(tracked("[ahead 2, behind 13]", "behind "), 13);
        assert_eq!(tracked("[gone]", "ahead "), 0);
        assert_eq!(tracked("", "behind "), 0);
    }

    #[test]
    fn the_graph_has_each_commit_with_its_parents_and_what_points_at_it() {
        let dir = repo_with_commit();

        create_branch(dir.path(), "feature").unwrap();
        write(dir.path(), "a.txt", "a\n");
        stage(dir.path(), &[]).unwrap();
        commit(dir.path(), "feat: a").unwrap();
        switch(dir.path(), "main").unwrap();
        write(dir.path(), "b.txt", "b\n");
        stage(dir.path(), &[]).unwrap();
        commit(dir.path(), "feat: b, with\ta tab").unwrap();

        let commits = graph(dir.path(), 50, 0).unwrap();
        let by_subject = |subject: &str| {
            commits
                .iter()
                .find(|commit| commit.subject.starts_with(subject))
                .unwrap()
        };
        let root = by_subject("docs: start");

        assert_eq!(commits.len(), 3);
        assert!(root.parents.is_empty());
        assert_eq!(by_subject("feat: a").parents, [root.hash.clone()]);
        assert_eq!(by_subject("feat: a").refs, ["feature"]);
        assert_eq!(by_subject("feat: b").refs, ["HEAD", "main"]);
        assert_eq!(by_subject("feat: b").subject, "feat: b, with\ta tab");
        assert_eq!(root.hash.len(), 40);
        assert!(
            graph(repo().path(), 50, 0).unwrap().is_empty(),
            "no commit yet"
        );
    }

    #[test]
    fn the_graph_by_parts_is_the_whole_one() {
        let dir = repo_with_commit();

        create_branch(dir.path(), "feature").unwrap();

        // two lines of history side by side, and a merge of them
        for turn in 0..4 {
            for branch in ["main", "feature"] {
                switch(dir.path(), branch).unwrap();
                write(dir.path(), &format!("{branch}{turn}.txt"), "x\n");
                stage(dir.path(), &[]).unwrap();
                commit(dir.path(), &format!("feat: {branch} {turn}")).unwrap();
            }
        }

        let whole = graph(dir.path(), 50, 0).unwrap();
        let mut parts = Vec::new();

        while let Some(part) = Some(graph(dir.path(), 4, parts.len()).unwrap())
            .filter(|part| !part.is_empty())
        {
            parts.extend(part);
        }

        assert_eq!(whole.len(), 9);
        assert_eq!(parts, whole);
    }

    /// A program that would run for half a minute, with what it prints read.
    fn slow() -> std::process::Child {
        let mut command = if cfg!(windows) {
            let mut ping = Command::new("ping");

            ping.args(["-n", "30", "127.0.0.1"]);
            ping
        } else {
            let mut sleep = Command::new("sleep");

            sleep.arg("30");
            sleep
        };

        command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap()
    }

    #[test]
    fn what_talks_to_another_machine_is_stopped_when_asked_or_out_of_time() {
        use std::sync::atomic::{AtomicU64, Ordering};
        use std::time::{Duration, Instant};

        let stops = AtomicU64::new(0);
        let started = Instant::now();
        let late = wait_remote(slow(), Duration::from_millis(200), &stops).err().unwrap();

        assert!(late.contains("did not answer"), "{late}");

        let stopped = std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(200));
                stops.fetch_add(1, Ordering::SeqCst);
            });

            wait_remote(slow(), Duration::from_secs(60), &stops)
        });

        assert_eq!(stopped.err().as_deref(), Some(CANCELLED));
        // neither waited for the program to end by itself
        assert!(started.elapsed() < Duration::from_secs(15));

        // one that ends by itself is read whole
        let done = wait_remote(
            Command::new("git").arg("--version").stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap(),
            Duration::from_secs(60),
            &stops,
        )
        .unwrap();

        assert!(done.ok && String::from_utf8_lossy(&done.out).starts_with("git version"));
    }

    #[test]
    fn what_git_says_every_week_has_a_code_and_keeps_its_words() {
        let code = |said: &str| coded(said.to_string()).code;

        assert_eq!(code(" ! [rejected]        main -> main (fetch first)"), "git.push_rejected");
        assert_eq!(code("fatal: The current branch x has no upstream branch."), "git.no_upstream");
        assert_eq!(code("fatal: Authentication failed for 'https://example.com/a.git/'"), "git.auth");
        assert_eq!(code("fatal: unable to access 'https://x/': Could not resolve host: x"), "git.network");
        assert_eq!(
            code("error: Your local changes to the following files would be overwritten by merge:"),
            "git.local_changes"
        );
        assert_eq!(code("fatal: Need to specify how to reconcile divergent branches."), "git.diverged");
        assert_eq!(code(CANCELLED), "git.cancelled");
        assert_eq!(code("the server did not answer in 10 minutes: git was stopped"), "git.no_answer");
        // anything else is told as git told it
        assert_eq!(code("fatal: bad object HEAD"), crate::error::OTHER);
        assert_eq!(coded("fatal: Authentication failed".into()).detail, "fatal: Authentication failed");
    }

    #[test]
    fn a_file_too_large_to_show_is_weighed_and_not_read() {
        let dir = repo_with_commit();

        write(dir.path(), "small.txt", "one\ntwo\n");
        stage(dir.path(), &[]).unwrap();
        std::fs::write(dir.path().join("film.bin"), vec![0_u8; 33 * 1024 * 1024]).unwrap();

        assert_eq!(
            parts::sizes(dir.path(), &[":small.txt".into(), ":none.txt".into()]).unwrap(),
            vec![Some(8), None]
        );

        let shown = versions(dir.path(), "film.bin", "unstaged", None).unwrap();

        // told too long, with nothing of it brought: not even that it is no text
        assert!(shown.truncated && !shown.binary);
        assert_eq!(shown.whole.as_deref(), Some("truncated"));
        assert_eq!(shown.modified_id, None);
        // one of an ordinary size is read as before
        assert_eq!(versions(dir.path(), "small.txt", "staged", None).unwrap().modified, "one\ntwo\n");

        // and so is one that git keeps, in the same run that reads the others
        stage(dir.path(), &["film.bin".into()]).unwrap();

        let kept = versions(dir.path(), "film.bin", "staged", None).unwrap();

        assert!(kept.truncated && !kept.binary);
        assert_eq!(kept.modified_id, None);
        assert_eq!(base_of(&dir.path().join("film.bin")), None);
    }

    #[test]
    fn the_staged_text_of_a_file_is_what_its_changes_are_told_against() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "one\ntwo\n");
        stage(dir.path(), &[]).unwrap();
        write(dir.path(), "readme.md", "one\ntwo\nthree\n");
        write(dir.path(), "src/new.txt", "new\n");
        write(dir.path(), ".gitignore", "out/\n");
        write(dir.path(), "out/built.js", "built\n");

        // what is staged, not what was committed nor what the file says now
        assert_eq!(
            base_of(&dir.path().join("readme.md")).as_deref(),
            Some("one\ntwo\n")
        );
        // a new file: all of it is a change
        assert_eq!(base_of(&dir.path().join("src/new.txt")).as_deref(), Some(""));
        // one that git leaves alone has no changes to show
        assert_eq!(base_of(&dir.path().join("out/built.js")), None);
    }

    /// The temporary folder of macOS is behind a link, and so are many folders of a person.
    #[cfg(unix)]
    #[test]
    fn a_repository_behind_a_link_is_named_as_it_was_reached() {
        let dir = repo_with_commit();
        let other = tempfile::tempdir().unwrap();
        let link = other.path().join("link");

        std::os::unix::fs::symlink(dir.path(), &link).unwrap();
        write(dir.path(), "src/deep.txt", "one\n");
        stage(dir.path(), &[]).unwrap();

        assert_eq!(root(&link.join("src")), Some(link.clone()));
        assert_eq!(base_of(&link.join("src/deep.txt")).as_deref(), Some("one\n"));
    }

    #[test]
    fn a_change_of_an_open_file_is_staged_over_what_was_shown() {
        let dir = repo_with_commit();
        let file = dir.path().join("readme.md");

        write(dir.path(), "readme.md", "one\ntwo\n");
        stage(dir.path(), &[]).unwrap();
        write(dir.path(), "readme.md", "ONE\ntwo\nthree\n");

        // one of its two changes: the file stays as it is
        assert!(stage_over(&file, "one\ntwo\n", "one\ntwo\nthree\n").unwrap());
        assert_eq!(base_of(&file).as_deref(), Some("one\ntwo\nthree\n"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "ONE\ntwo\nthree\n");
        // told against a text that is staged no more: nothing is written
        assert!(!stage_over(&file, "one\ntwo\n", "ONE\ntwo\n").unwrap());
        assert_eq!(base_of(&file).as_deref(), Some("one\ntwo\nthree\n"));

        // a file git did not know is staged from nothing
        let new = dir.path().join("new.txt");

        write(dir.path(), "new.txt", "new\n");
        assert!(stage_over(&new, "", "new\n").unwrap());
        assert_eq!(base_of(&new).as_deref(), Some("new\n"));
    }

    #[test]
    fn a_file_is_given_before_and_after_each_kind_of_change() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "one\ntwo\n");
        stage(dir.path(), &[]).unwrap();
        write(dir.path(), "readme.md", "one\ntwo\nthree\n");

        let staged = versions(dir.path(), "readme.md", "staged", None).unwrap();
        let unstaged = versions(dir.path(), "readme.md", "unstaged", None).unwrap();

        assert_eq!(staged.original, "one\n");
        assert_eq!(staged.modified, "one\ntwo\n");
        assert_eq!(unstaged.original, "one\ntwo\n");
        assert_eq!(unstaged.modified, "one\ntwo\nthree\n");

        commit(dir.path(), "docs: two").unwrap();

        let hash = graph(dir.path(), 1, 0).unwrap().remove(0).hash;
        let committed = versions(dir.path(), "readme.md", &hash, None).unwrap();

        assert_eq!(committed.original, "one\n");
        assert_eq!(committed.modified, "one\ntwo\n");
        assert_eq!(
            commit_files(dir.path(), &hash).unwrap(),
            [ChangedFile {
                path: "readme.md".into(),
                state: "modified".into(),
                source: None,
            }]
        );

        // a file that is new has nothing before it
        write(dir.path(), "new.txt", "new\n");
        assert_eq!(
            versions(dir.path(), "new.txt", "unstaged", None).unwrap(),
            FileVersions {
                modified: "new\n".into(),
                modified_id: Some(parts::text_id(b"new\n")),
                ..FileVersions::default()
            }
        );
    }

    #[test]
    fn a_file_that_is_not_text_is_not_given() {
        let dir = repo_with_commit();

        fs::write(dir.path().join("image.bin"), [0u8, 159, 146, 150]).unwrap();

        assert!(
            versions(dir.path(), "image.bin", "unstaged", None)
                .unwrap()
                .binary
        );
    }

    #[test]
    fn only_a_file_of_the_repository_and_a_real_commit_are_read() {
        let dir = repo_with_commit();

        for path in [
            "../outside.txt",
            "/etc/passwd",
            "-p",
            "a/../../b",
            "HEAD:x",
            "",
        ] {
            assert!(versions(dir.path(), path, "unstaged", None).is_err(), "{path}");
        }
        for source in ["--output=x", "HEAD", "main; rm", "abc"] {
            assert!(
                versions(dir.path(), "readme.md", source, None).is_err(),
                "{source}"
            );
            assert!(commit_files(dir.path(), source).is_err(), "{source}");
        }
    }

    /// A repository where two branches changed the same line of a file.
    fn repo_with_conflict() -> TempDir {
        let dir = repo_with_commit();

        create_branch(dir.path(), "other").unwrap();
        write(dir.path(), "readme.md", "theirs\n");
        stage(dir.path(), &[]).unwrap();
        commit(dir.path(), "feat: theirs").unwrap();
        switch(dir.path(), "main").unwrap();
        write(dir.path(), "readme.md", "ours\n");
        stage(dir.path(), &[]).unwrap();
        commit(dir.path(), "feat: ours").unwrap();

        dir
    }

    fn merge_of(name: &str) -> GitAction {
        GitAction::Merge { name: name.into() }
    }

    fn staged_text(dir: &Path, path: &str) -> String {
        run(dir, &["cat-file", "blob", &format!(":{path}")]).unwrap()
    }

    #[test]
    fn a_path_with_brackets_is_that_file_and_no_other() {
        let dir = repo();

        write(dir.path(), "[id].tsx", "one\n");
        write(dir.path(), "i.tsx", "one\n");
        stage(dir.path(), &paths(&["[id].tsx"])).unwrap();
        assert_eq!(
            staged(&status(dir.path()).unwrap()),
            ["[id].tsx"],
            "only the one that was named"
        );
        stage(dir.path(), &[]).unwrap();
        commit(dir.path(), "feat: start").unwrap();
        write(dir.path(), "[id].tsx", "two\n");
        write(dir.path(), "i.tsx", "two\n");
        discard(dir.path(), &paths(&["[id].tsx"]), &remove_for_good).unwrap();

        assert_eq!(
            fs::read_to_string(dir.path().join("i.tsx")).unwrap(),
            "two\n"
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("[id].tsx"))
                .unwrap()
                .trim(),
            "one"
        );
    }

    /// A folder that is a link to another. On Windows, a junction: anyone can make one.
    fn link_folder(from: &Path, to: &Path) {
        #[cfg(windows)]
        let is_made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(from)
            .arg(to)
            .output()
            .is_ok_and(|done| done.status.success());
        #[cfg(not(windows))]
        let is_made = std::os::unix::fs::symlink(to, from).is_ok();

        assert!(is_made, "the link is there");
    }

    #[test]
    fn nothing_is_read_or_written_past_a_link() {
        let dir = repo();
        let out = TempDir::new().unwrap();
        let is_same = || fs::read_to_string(out.path().join("a.txt")).unwrap() == "private\n";

        write(out.path(), "a.txt", "private\n");
        write(dir.path(), "docs/a.txt", "one\n");
        stage(dir.path(), &[]).unwrap();
        commit(dir.path(), "docs: start").unwrap();
        fs::remove_dir_all(dir.path().join("docs")).unwrap();
        link_folder(&dir.path().join("docs"), out.path());

        let known = versions(dir.path(), "docs/a.txt", "unstaged", None).unwrap();

        assert_eq!(known.modified, "", "what is out is not shown");
        assert_eq!(known.whole.as_deref(), Some("link"));

        let id = parts::text_id(b"private\n");
        let repo = repository(dir.path()).unwrap();

        for expected in [None, Some(id.as_str())] {
            for target in [PartTarget::File, PartTarget::Index] {
                assert!(write_part(dir.path(), "docs/a.txt", target, "two\n", expected).is_err());
            }
            // the way a conflict is settled, which asks nothing before
            assert!(parts::write_file(&repo, "docs/a.txt", "two\n", expected).is_err());
            assert!(parts::write_file(&repo, "docs/new/b.txt", "two\n", expected).is_err());
        }

        assert!(is_same(), "what is out is as it was");
        assert!(!out.path().join("new").exists());
        assert!(untracked_diff(&repo, "docs/a.txt").is_err());

        // nor what git keeps for itself, with a link or without
        link_folder(&dir.path().join("hooks"), &dir.path().join(".git"));

        for path in ["hooks/x", ".git/x", ".GIT/x", ".git./x", "git~1/x"] {
            assert!(
                write_part(dir.path(), path, PartTarget::File, "x\n", None).is_err(),
                "{path}"
            );
        }

        assert!(!dir.path().join(".git/x").exists());
    }

    fn staged(status: &GitStatus) -> Vec<&str> {
        status
            .files
            .iter()
            .filter(|file| file.staged.is_some())
            .map(|file| file.path.as_str())
            .collect()
    }

    #[test]
    fn what_is_kept_of_a_repository_is_read_again_when_it_changes() {
        let dir = TempDir::new().unwrap();

        setup(dir.path(), &["init", "--quiet", "-b", "main"]);
        write(dir.path(), "src/one.txt", "one\n");

        let inside = dir.path().join("src");
        let repo = root(&inside).unwrap();

        assert!(risks(&repo).is_empty());
        assert!(risks(&repo).is_empty(), "the second time, from what is kept");

        // a program, in its settings; then in a file they take in
        setup(dir.path(), &["config", "filter.x.clean", "do-something"]);
        assert_eq!(risks(&repo), ["filter.x.clean"]);
        setup(dir.path(), &["config", "--unset", "filter.x.clean"]);
        assert!(risks(&repo).is_empty());
        write(dir.path(), ".git/extra", "");
        setup(dir.path(), &["config", "include.path", "extra"]);
        assert!(risks(&repo).is_empty());
        write(dir.path(), ".git/extra", "[core]\n\tsshCommand = other\n");
        assert_eq!(risks(&repo), ["core.sshcommand"]);

        // a hook
        write(dir.path(), ".git/hooks/pre-commit", "#!/bin/sh\n");
        assert_eq!(risks(&repo), ["core.sshcommand", "hook: pre-commit"]);

        // a repository inside of another is its own, and one that goes is not one
        fs::create_dir_all(inside.join("deep")).unwrap();
        setup(&inside, &["init", "--quiet"]);
        assert!(root(&inside.join("deep")).unwrap().ends_with("src"));
        fs::remove_dir_all(inside.join(".git")).unwrap();
        assert_eq!(root(&inside.join("deep")).unwrap(), repo);
        fs::remove_dir_all(dir.path().join(".git")).unwrap();
        assert!(root(&inside).is_none());
    }

    #[test]
    fn a_part_of_a_file_is_staged_and_taken_back() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "one\r\ntwo\r\nthree\r\n");

        let shown = versions(dir.path(), "readme.md", "unstaged", None).unwrap();

        assert_eq!(shown.whole, None);

        let id = write_part(
            dir.path(),
            "readme.md",
            PartTarget::Index,
            "one\ntwo\n",
            shown.original_id.as_deref(),
        )
        .unwrap();

        assert!(id.is_some());
        assert_eq!(staged_text(dir.path(), "readme.md"), "one\ntwo\n");
        // the file was not touched
        assert_eq!(
            fs::read_to_string(dir.path().join("readme.md")).unwrap(),
            "one\r\ntwo\r\nthree\r\n"
        );
        // what is staged is not what was shown any more
        assert_eq!(
            write_part(
                dir.path(),
                "readme.md",
                PartTarget::Index,
                "lost\n",
                shown.original_id.as_deref(),
            )
            .unwrap(),
            None
        );
        assert_eq!(staged_text(dir.path(), "readme.md"), "one\ntwo\n");

        // the file itself: with what was shown, and not once somebody wrote in it
        let write_shown = |text: &str| {
            write_part(
                dir.path(),
                "readme.md",
                PartTarget::File,
                text,
                shown.modified_id.as_deref(),
            )
            .unwrap()
        };

        write(dir.path(), "readme.md", "an agent wrote here\n");
        assert_eq!(write_shown("one\r\n"), None);
        write(dir.path(), "readme.md", "one\r\ntwo\r\nthree\r\n");
        assert!(write_shown("one\r\ntwo\r\n").is_some());
        assert_eq!(
            fs::read_to_string(dir.path().join("readme.md")).unwrap(),
            "one\r\ntwo\r\n"
        );
    }

    #[test]
    fn a_part_of_a_new_file_is_staged() {
        let dir = repo_with_commit();

        write(dir.path(), "src/new.txt", "one\ntwo\n");

        let shown = versions(dir.path(), "src/new.txt", "unstaged", None).unwrap();

        assert_eq!(shown.original_id, None);
        assert!(write_part(
            dir.path(),
            "src/new.txt",
            PartTarget::Index,
            "one\n",
            None
        )
        .unwrap()
        .is_some());
        assert_eq!(staged_text(dir.path(), "src/new.txt"), "one\n");
        assert!(write_part(dir.path(), "../out.txt", PartTarget::File, "", None).is_err());
    }

    #[test]
    fn a_file_a_program_makes_is_taken_whole() {
        let dir = repo_with_commit();

        write(dir.path(), ".gitattributes", "*.big filter=lfs\n");
        write(dir.path(), "a.big", "one\n");
        fs::write(dir.path().join("latin.txt"), b"a\xf1o\n").unwrap();

        let whole = |path: &str| {
            versions(dir.path(), path, "unstaged", None)
                .unwrap()
                .whole
                .unwrap()
        };

        assert_eq!(whole("a.big"), "filter");
        assert_eq!(whole("latin.txt"), "encoding");
    }

    #[test]
    fn a_renamed_file_is_compared_with_where_it_was() {
        let dir = repo_with_commit();

        setup(dir.path(), &["mv", "readme.md", "guide.md"]);

        let shown = versions(dir.path(), "guide.md", "staged", Some("readme.md")).unwrap();

        assert_eq!((shown.original, shown.modified), ("one\n".into(), "one\n".into()));
    }

    #[test]
    fn a_conflict_is_told_by_its_sides_and_settled() {
        let dir = repo_with_conflict();

        assert!(act(dir.path(), &merge_of("other")).is_err());

        let known = conflict(dir.path(), "readme.md").unwrap();

        assert_eq!(known.kind, "bothModified");
        assert_eq!(known.operation.as_deref(), Some("merge"));
        assert_eq!(known.base.as_deref(), Some("one\n"));
        assert_eq!(known.ours.name, "main");
        assert_eq!(known.ours.text.as_deref(), Some("ours\n"));
        assert_eq!(known.theirs.name, "other");
        assert_eq!(known.theirs.detail, "feat: theirs");
        assert_eq!(known.theirs.text.as_deref(), Some("theirs\n"));
        assert!(known.current.unwrap().contains("<<<<<<<"));

        let settle_as = |expected: Option<String>| {
            resolve(
                dir.path(),
                "readme.md",
                &Resolution::Text {
                    text: "both\n".into(),
                    expected,
                },
            )
            .unwrap()
        };

        assert!(!settle_as(Some("another".into())), "it was not what was shown");
        assert!(settle_as(known.current_id));
        assert_eq!(staged_text(dir.path(), "readme.md"), "both\n");
        assert!(conflict(dir.path(), "readme.md").is_err());

        // and back as git left it
        reopen(dir.path(), "readme.md").unwrap();
        assert_eq!(conflict(dir.path(), "readme.md").unwrap().kind, "bothModified");
        assert!(resolve(dir.path(), "readme.md", &Resolution::Theirs).unwrap());
        assert_eq!(staged_text(dir.path(), "readme.md"), "theirs\n");
    }

    #[test]
    fn the_sides_of_a_rebase_are_named_by_whose_they_are() {
        let dir = repo_with_conflict();

        assert!(act(
            dir.path(),
            &GitAction::Rebase {
                name: "other".into()
            }
        )
        .is_err());

        let known = conflict(dir.path(), "readme.md").unwrap();

        assert_eq!(known.operation.as_deref(), Some("rebase"));
        // git turns them around: "ours" is the branch it goes on top of
        assert_eq!(known.ours.name, "other");
        assert_eq!(known.ours.text.as_deref(), Some("theirs\n"));
        assert_eq!(known.theirs.name, "main");
        assert_eq!(known.theirs.detail, "feat: ours");
        act(dir.path(), &GitAction::Skip).unwrap();
        assert_eq!(status(dir.path()).unwrap().operation, None);
        assert_eq!(
            fs::read_to_string(dir.path().join("readme.md"))
                .unwrap()
                .trim(),
            "theirs"
        );
    }

    #[test]
    fn a_file_one_side_deleted_is_kept_or_goes() {
        for keeps in [true, false] {
            let dir = repo_with_commit();

            create_branch(dir.path(), "other").unwrap();
            setup(dir.path(), &["rm", "--quiet", "readme.md"]);
            commit(dir.path(), "feat: gone").unwrap();
            switch(dir.path(), "main").unwrap();
            write(dir.path(), "readme.md", "ours\n");
            stage(dir.path(), &[]).unwrap();
            commit(dir.path(), "feat: ours").unwrap();
            assert!(act(dir.path(), &merge_of("other")).is_err());

            let known = conflict(dir.path(), "readme.md").unwrap();

            assert_eq!(known.kind, "deletedByThem");
            assert_eq!(known.theirs.text, None);

            let how = if keeps {
                Resolution::Ours
            } else {
                Resolution::Theirs
            };

            assert!(resolve(dir.path(), "readme.md", &how).unwrap());
            assert_eq!(dir.path().join("readme.md").exists(), keeps);
            assert!(!status(dir.path())
                .unwrap()
                .files
                .iter()
                .any(|file| file.conflict));
        }
    }

    #[test]
    fn a_conflict_of_what_is_not_text_takes_a_side() {
        let dir = repo();
        let put = |bytes: &[u8], message: &str| {
            fs::write(dir.path().join("image.bin"), bytes).unwrap();
            stage(dir.path(), &[]).unwrap();
            commit(dir.path(), message).unwrap();
        };

        put(b"\0one", "feat: one");
        create_branch(dir.path(), "other").unwrap();
        put(b"\0theirs", "feat: theirs");
        switch(dir.path(), "main").unwrap();
        put(b"\0ours", "feat: ours");
        assert!(act(dir.path(), &merge_of("other")).is_err());

        let known = conflict(dir.path(), "image.bin").unwrap();

        assert_eq!(known.whole.as_deref(), Some("binary"));
        assert_eq!(known.theirs.text.as_deref(), Some(""));
        assert!(resolve(dir.path(), "image.bin", &Resolution::Theirs).unwrap());
        assert_eq!(
            fs::read(dir.path().join("image.bin")).unwrap(),
            b"\0theirs"
        );
    }

    #[test]
    fn the_lines_of_each_change_are_counted() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "one\ntwo\nthree\n");
        stage(dir.path(), &[]).unwrap();
        write(dir.path(), "readme.md", "two\nthree\n");
        write(dir.path(), "new.txt", "a\nb");

        let all = counts(dir.path(), &paths(&["new.txt"])).unwrap();
        let count = |path: &str, staged: bool| {
            all.iter()
                .find(|count| count.path == path && count.staged == staged)
                .map(|count| (count.added, count.removed))
        };

        assert_eq!(count("readme.md", true), Some((2, 0)));
        assert_eq!(count("readme.md", false), Some((0, 1)));
        assert_eq!(count("new.txt", false), Some((2, 0)));
    }

    #[test]
    fn the_story_of_a_file_is_told() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "one\ntwo\n");
        stage(dir.path(), &[]).unwrap();
        commit(dir.path(), "docs: two").unwrap();
        setup(dir.path(), &["mv", "readme.md", "guide.md"]);
        commit(dir.path(), "docs: rename").unwrap();
        write(dir.path(), "guide.md", "one\ntwo\nthree\n");

        let told = blame(&dir.path().join("guide.md"), None, None).unwrap();

        assert_eq!(told.path, "guide.md");

        let parts = told.parts;
        let told: Vec<_> = parts
            .iter()
            .map(|part| (part.line, part.count, part.subject.as_str()))
            .collect();

        assert_eq!(told[..2], [(1, 1, "docs: start"), (2, 1, "docs: two")]);
        assert_eq!((parts[2].line, &parts[2].hash), (3, &None));

        // back from a line, commit by commit, also under the name it had
        let two = &parts[1];

        assert_eq!(two.path, "readme.md");
        assert_eq!(two.previous.as_deref(), parts[0].hash.as_deref());
        assert_eq!(parts[0].previous, None);

        let file = dir.path().join("guide.md");
        let before = blame(&file, two.previous.as_deref(), two.previous_path.as_deref()).unwrap();

        assert_eq!(before.path, "readme.md");
        assert_eq!(before.parts.len(), 1);
        assert_eq!(before.parts[0].subject, "docs: start");
        assert!(blame(&file, Some("--output=x"), None).is_err());
        assert!(blame(&file, None, Some("../out")).is_err());

        let first = two.previous.as_deref().unwrap();
        let home = status(dir.path()).unwrap().branch.unwrap();

        assert_eq!(text_at(&file, first, Some("readme.md")).unwrap().as_deref(), Some("one\n"));
        assert_eq!(text_at(&file, "HEAD", None).unwrap().as_deref(), Some("one\ntwo\n"));
        assert_eq!(text_at(&file, &home, None).unwrap().as_deref(), Some("one\ntwo\n"));
        // under that name it was not there yet
        assert_eq!(text_at(&file, first, None).unwrap(), None);
        assert!(text_at(&file, "--output=x", None).is_err());

        let log = file_log(dir.path(), "guide.md", 10, 0).unwrap();

        assert_eq!(log.len(), 3);
        assert_eq!(log[0].original_path.as_deref(), Some("readme.md"));
        assert_eq!(log[2].path, "readme.md");
        // a part goes on where the one before ended, past the rename too
        assert_eq!(file_log(dir.path(), "guide.md", 2, 1).unwrap(), log[1..]);
        assert!(file_log(dir.path(), "guide.md", 2, 3).unwrap().is_empty());
    }

    #[test]
    fn what_is_put_aside_is_looked_into() {
        let dir = repo_with_commit();

        write(dir.path(), "readme.md", "two\n");
        write(dir.path(), "new.txt", "new\n");
        stash(dir.path(), None).unwrap();

        let (hash, files) = stash_files(dir.path(), 0).unwrap();
        let new = files.iter().find(|file| file.path == "new.txt").unwrap();

        assert_eq!(files.len(), 2);
        assert_eq!(
            versions(dir.path(), "readme.md", &hash, None)
                .unwrap()
                .modified,
            "two\n"
        );
        assert_eq!(
            versions(dir.path(), "new.txt", new.source.as_deref().unwrap(), None)
                .unwrap()
                .modified,
            "new\n"
        );
    }

    #[test]
    fn a_folder_becomes_a_repository_of_its_own_and_is_told_where_it_is_pushed() {
        let dir = TempDir::new().unwrap();
        let folder = dir.path().join("mine");

        fs::create_dir_all(folder.join("deep")).unwrap();
        assert!(!is_own_repository(&folder));
        init(&folder).unwrap();
        assert!(is_own_repository(&folder));
        // again, and it is left as it is
        init(&folder).unwrap();

        // a folder inside it is of that repository: it is not made one, nor given a remote
        let deep = folder.join("deep");

        assert!(!is_own_repository(&deep));
        assert!(init(&deep).unwrap_err().contains("is inside the repository"));
        assert!(set_remote(&deep, "https://example.com/a.git").is_err());

        set_remote(&folder, "https://example.com/a.git").unwrap();
        set_remote(&folder, " https://example.com/b.git ").unwrap();
        assert_eq!(
            run(&folder, &["remote", "get-url", "origin"]).unwrap().trim(),
            "https://example.com/b.git"
        );

        // what could be taken for an option, or is two things, is not an address
        for url in ["", "--upload-pack=x", "a b"] {
            assert!(set_remote(&folder, url).is_err(), "{url:?}");
        }
    }
}
