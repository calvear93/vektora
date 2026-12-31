//! What only a program can tell: the containers of Docker, the requests of GitHub, the
//! versions of Node there are. Each of these modules is off until the person turns it on.
//!
//! What is run is fixed, with nothing of the line that is written in it; the program is
//! looked for as `runtime.rs` does, never in the folder of a project; and it is ended when
//! it takes too long. What it said is kept a moment, so that a key is not a question.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use parking_lot::Mutex;

use super::{Offer, Place};

/// How long a service of this machine, or of its cluster, may take; and the network.
const NEAR: Duration = Duration::from_secs(3);
const FAR: Duration = Duration::from_secs(10);
/// How long what each of them said is good for.
const KEPT_NEAR: Duration = Duration::from_secs(10);
const KEPT_FAR: Duration = Duration::from_secs(120);
/// The most that is read of what a program says, in bytes.
const SAID: u64 = 512 * 1024;

/// What is asked of a program: its name and its arguments. Each line it says is a value,
/// with its note after a tab.
struct Question {
    program: &'static str,
    args: &'static [&'static str],
    /// Whether what it says depends on the folder it is asked in.
    is_here: bool,
    is_far: bool,
}

const fn near(program: &'static str, args: &'static [&'static str]) -> Question {
    Question {
        program,
        args,
        is_here: false,
        is_far: false,
    }
}

const fn far(program: &'static str, args: &'static [&'static str], is_here: bool) -> Question {
    Question {
        program,
        args,
        is_here,
        is_far: true,
    }
}

const NAMES: &str = "-o=custom-columns=:metadata.name,:metadata.namespace";

fn question(module: &str, what: &str) -> Option<Question> {
    Some(match (module, what) {
        ("docker", "containers") => {
            near("docker", &["ps", "-a", "--format", "{{.Names}}\t{{.Image}} · {{.Status}}"])
        }
        ("docker", "running") => {
            near("docker", &["ps", "--format", "{{.Names}}\t{{.Image}} · {{.Status}}"])
        }
        ("docker", "images") => {
            near("docker", &["images", "--format", "{{.Repository}}:{{.Tag}}\t{{.Size}}"])
        }
        ("docker", "volumes") => near("docker", &["volume", "ls", "--format", "{{.Name}}\t{{.Driver}}"]),
        ("docker", "networks") => near("docker", &["network", "ls", "--format", "{{.Name}}\t{{.Driver}}"]),
        ("docker", "contexts") => near("docker", &["context", "ls", "--format", "{{.Name}}\t{{.Description}}"]),
        ("docker", "kube-contexts") => near("kubectl", &["config", "get-contexts", "-o=name"]),
        ("docker", "namespaces") => near("kubectl", &["get", "namespaces", "--request-timeout=3s", NAMES]),
        ("docker", "pods") => near("kubectl", &["get", "pods", "--request-timeout=3s", NAMES]),
        ("docker", "deployments") => near("kubectl", &["get", "deployments", "--request-timeout=3s", NAMES]),
        ("docker", "nodes") => near("kubectl", &["get", "nodes", "--request-timeout=3s", NAMES]),
        ("docker", "releases") => near("helm", &["list", "--short"]),
        // this one is read from its own files, but with the time its Python takes to start
        ("cloud", "subscriptions") => far(
            "az",
            &["account", "list", "--query", "[].[name,id]", "-o", "tsv"],
            false,
        ),
        ("cloud", "groups") => far(
            "az",
            &["group", "list", "--query", "[].[name,location]", "-o", "tsv"],
            false,
        ),
        ("cloud", "pulls") => far(
            "gh",
            &["pr", "list", "--limit", "40", "--json", "number,title", "--template", "{{range .}}{{.number}}{{\"\\t\"}}{{.title}}{{\"\\n\"}}{{end}}"],
            true,
        ),
        ("cloud", "issues") => far(
            "gh",
            &["issue", "list", "--limit", "40", "--json", "number,title", "--template", "{{range .}}{{.number}}{{\"\\t\"}}{{.title}}{{\"\\n\"}}{{end}}"],
            true,
        ),
        ("machine", "distros") => near("wsl", &["--list", "--quiet"]),
        _ => return None,
    })
}

pub fn of(module: &str, what: &str, place: &Place) -> Vec<Offer> {
    match (module, what) {
        ("machine", "node-versions") => node_versions(),
        ("machine", "scoop-apps") => dirs::home_dir()
            .map(|home| names_in(&home.join("scoop/apps")))
            .unwrap_or_default(),
        _ => question(module, what)
            .map(|question| asked(&question, place))
            .unwrap_or_default(),
    }
}

type Said = Mutex<HashMap<(PathBuf, String), (Instant, Vec<Offer>)>>;

static SAID_BEFORE: LazyLock<Said> = LazyLock::new(Said::default);

fn asked(question: &Question, place: &Place) -> Vec<Offer> {
    // the requests of a repository are asked in it; anything else, in a folder of no one
    let folder = if question.is_here {
        // `gh` has git read the repository
        if crate::git::guard(place.folder, place.trusted).is_err() {
            return Vec::new();
        }
        place.folder.to_path_buf()
    } else {
        crate::runtime::neutral()
    };
    let key = (
        folder.clone(),
        format!("{} {}", question.program, question.args.join(" ")),
    );
    let (limit, kept) = if question.is_far {
        (FAR, KEPT_FAR)
    } else {
        (NEAR, KEPT_NEAR)
    };

    if let Some((at, found)) = SAID_BEFORE.lock().get(&key) {
        if at.elapsed() < kept {
            return found.clone();
        }
    }

    let own = std::env::var_os("PATH").unwrap_or_default();
    let found = crate::runtime::find(question.program, place.path.unwrap_or(&own))
        .and_then(|program| {
            let mut command = Command::new(program);

            command
                .args(question.args)
                .current_dir(&folder)
                .env("WSL_UTF8", "1")
                .env("GH_PROMPT_DISABLED", "1")
                .env("GH_NO_UPDATE_NOTIFIER", "1")
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null());
            crate::kernels::quiet(&mut command);

            crate::runtime::said(command, limit, SAID)
        })
        .map(|text| lines(&text))
        .unwrap_or_default();
    let mut before = SAID_BEFORE.lock();

    if before.len() > 60 {
        before.clear();
    }
    // one that did not answer is not asked again with each key either
    before.insert(key, (Instant::now(), found.clone()));

    found
}

fn lines(text: &str) -> Vec<Offer> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.contains("<none>:"))
        .map(|line| {
            let (value, note) = line
                .split_once('\t')
                .or_else(|| line.split_once("   "))
                .unwrap_or((line, ""));

            Offer::new(value.trim(), note.trim())
        })
        .collect()
}

fn names_in(dir: &Path) -> Vec<Offer> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();

    names.sort();
    names.reverse();
    names.into_iter().map(|name| Offer::new(name, "")).collect()
}

/// The versions of Node that fnm and nvm keep.
fn node_versions() -> Vec<Offer> {
    let of_env = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let mut places = Vec::new();

    if let Some(dir) = of_env("FNM_DIR").or_else(|| dirs::data_dir().map(|dir| dir.join("fnm"))) {
        places.push(dir.join("node-versions"));
    }
    if let Some(dir) = of_env("NVM_HOME") {
        places.push(dir);
    }
    if let Some(dir) = of_env("NVM_DIR") {
        places.push(dir.join("versions/node"));
    }

    places
        .iter()
        .filter(|place| place.is_absolute() && !crate::git::is_network(place))
        .flat_map(|place| names_in(place))
        .filter(|one| {
            one.value
                .trim_start_matches('v')
                .starts_with(|first: char| first.is_ascii_digit())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_line_a_program_says_is_a_value_with_its_note() {
        let told: Vec<_> = lines("web\tnginx · Up 2 hours\n\n<none>:<none>\t1 MB\npod-1   default\nubuntu\r\n")
            .into_iter()
            .map(|one| (one.value, one.note))
            .collect();

        assert_eq!(
            told,
            [
                ("web".to_string(), "nginx · Up 2 hours".to_string()),
                ("pod-1".into(), "default".into()),
                ("ubuntu".into(), String::new()),
            ]
        );
    }

    #[test]
    fn a_program_is_asked_with_words_of_the_app_alone() {
        assert!(question("docker", "containers").is_some());
        assert!(question("docker", "rm -rf").is_none());
        assert!(question("git", "branches").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn what_a_program_said_is_kept_a_moment() {
        let bin = tempfile::tempdir().unwrap();
        let log = bin.path().join("log.txt");

        std::fs::write(
            bin.path().join("docker.cmd"),
            format!("@echo off\r\necho asked>>\"{}\"\r\necho web\r\n", log.display()),
        )
        .unwrap();

        let path = bin.path().as_os_str().to_os_string();
        let place = Place {
            folder: bin.path(),
            word: "",
            path: Some(&path),
            trusted: &[],
            data: bin.path(),
        };

        for _ in 0..2 {
            assert_eq!(of("docker", "volumes", &place)[0].value, "web");
        }
        assert_eq!(std::fs::read_to_string(&log).unwrap().lines().count(), 1);
    }
}
