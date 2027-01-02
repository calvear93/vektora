//! What the app is asked from outside its windows: a folder to open (given when it
//! is started, as the file manager does for "Open with Vektora") and what the menu of
//! the tray offers. A request waits here until a window takes it.
//!
//! A Vektora that is started with a folder hands it to the one that is already running
//! on the same settings, and ends: the folder opens where the person already works.
//! The two talk over the loopback, with a word only they can read (it is kept in the
//! data folder of the person). Nothing but a folder of this machine is taken.

use std::io::{BufRead, BufReader, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::{windows, AppState};

/// Told to the window that has something to take (`requests_take`).
pub const EVENT: &str = "vektora://request";
/// Where the Vektora that is running says how to reach it, in the data folder.
const INSTANCE_FILE: &str = "instance.json";
/// How long the two wait for each other: they are on the same machine.
const PATIENCE: Duration = Duration::from_millis(600);
/// The most a hand-over says: a path and a word.
const LONGEST: u64 = 8 * 1024;
/// How many are heard at once.
const MOST_HEARD: usize = 16;

/// Something the app is asked to do in one of its windows.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Request {
    /// Open a folder as the project: its files, and a terminal in it.
    Folder { path: String },
    /// Open a file, beside what is open already.
    File { path: String },
    /// Start an agent from a harness.
    Agent { harness_id: String },
    /// Show the runs of the tasks.
    Runs,
    /// Open a terminal.
    Terminal,
}

/// How to reach the Vektora that is running.
#[derive(Serialize, Deserialize)]
struct Instance {
    port: u16,
    word: String,
}

/// What one Vektora tells another.
#[derive(Serialize, Deserialize)]
struct HandOver {
    word: String,
    folder: String,
}

/// The folder the app was started with, when it was: the first thing given that is
/// not an option. Only a folder that exists on this machine is one.
pub fn folder_given(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter()
        .skip(1)
        .find(|arg| !arg.starts_with("--"))
        .and_then(|arg| local_folder(&arg))
}

/// What the app was started with, when it was: the first thing given that is not an
/// option, a folder or a file ("Open with Vektora" on either).
pub fn place_given(args: impl IntoIterator<Item = String>) -> Option<Request> {
    args.into_iter()
        .skip(1)
        .find(|arg| !arg.starts_with("--"))
        .and_then(|arg| local_place(&arg))
}

/// A folder or a file as the app takes it from outside: one that exists, on this
/// machine. It is only opened to be looked at: nothing of it is run.
pub fn local_place(given: &str) -> Option<Request> {
    if let Some(path) = local_folder(given) {
        return Some(Request::Folder { path });
    }

    let cleaned = given.trim().trim_end_matches('"');
    let path = PathBuf::from(cleaned);

    (!cleaned.is_empty() && !crate::git::is_network(&path) && path.is_file()).then(|| {
        Request::File {
            path: path.to_string_lossy().into_owned(),
        }
    })
}

impl Request {
    /// The folder or the file it opens, when it opens one.
    pub fn path(&self) -> Option<&str> {
        match self {
            Self::Folder { path } | Self::File { path } => Some(path),
            _ => None,
        }
    }
}

/// A folder as the app takes it from outside: one that exists, on this machine.
pub fn local_folder(given: &str) -> Option<String> {
    // the root of a drive arrives as `C:"` when it was written `"C:\"`: the system
    // reads the last two as a quote that is kept
    let cleaned = given.trim().trim_end_matches('"');
    let path = if cleaned.len() == 2 && cleaned.ends_with(':') {
        PathBuf::from(format!("{cleaned}\\"))
    } else {
        PathBuf::from(cleaned)
    };

    if cleaned.is_empty() || crate::git::is_network(&path) || !path.is_dir() {
        return None;
    }

    Some(path.to_string_lossy().into_owned())
}

/// Whether what was dropped on a window is a folder, a file, or nothing the app
/// opens (a folder of the network, something that is gone).
pub fn kind_of(path: &Path) -> &'static str {
    if crate::git::is_network(path) {
        "none"
    } else if path.is_dir() {
        "folder"
    } else if path.is_file() {
        "file"
    } else {
        "none"
    }
}

/// Has a window do what is asked: the one the person is on, or the main one. With no
/// window open, the ones of the last session open and take it as they start.
pub fn deliver(app: &AppHandle, request: Request) {
    app.state::<AppState>().requests.lock().push(request);

    let open = app.webview_windows();
    let window = open
        .values()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| open.get(windows::MAIN))
        .or_else(|| open.values().next());

    match window {
        Some(window) => {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = app.emit_to(window.label(), EVENT, ());
        }
        None => {
            let _ = crate::open_windows(app);
        }
    }
}

/// A word nobody can guess, from the random source of the system. Nothing when it gives
/// none: a word that could be guessed is worse than no word.
pub(crate) fn word() -> Option<String> {
    let mut bytes = [0u8; 32];

    getrandom::fill(&mut bytes).ok()?;

    Some(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Writes a file only the person can read: the word in it is what lets another
/// program ask this one to open a folder. The one of an earlier run is taken away
/// first, since who may read a file is said when it is made.
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    let _ = std::fs::remove_file(path);
    let mut options = std::fs::OpenOptions::new();

    options.write(true).create_new(true);

    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;

        options.mode(0o600);
    }

    options.open(path)?.write_all(text.as_bytes())
}

/// Listens for the folders other Vektoras are started with, for as long as the app
/// runs. A Vektora that cannot listen still works: folders then open in a new one.
pub fn listen(app: &AppHandle, data_dir: &Path) {
    let Ok(listener) = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)) else {
        return;
    };
    let Ok(port) = listener.local_addr().map(|address| address.port()) else {
        return;
    };
    let Some(word) = word() else {
        return;
    };
    let instance = Instance { port, word };
    let written = std::fs::create_dir_all(data_dir).is_ok()
        && serde_json::to_string(&instance)
            .ok()
            .is_some_and(|text| write_private(&data_dir.join(INSTANCE_FILE), &text).is_ok());

    if !written {
        return;
    }

    let app = app.clone();

    std::thread::spawn(move || {
        let word: Arc<str> = instance.word.into();

        hear_all(&listener, &word, move |request| deliver(&app, request));
    });
}

/// Hears everyone who comes, each apart: one that says nothing keeps nobody waiting. Past
/// the most that are heard at once, who comes is let go.
fn hear_all(
    listener: &TcpListener,
    word: &Arc<str>,
    take: impl Fn(Request) + Clone + Send + 'static,
) {
    let hearing = Arc::new(AtomicUsize::new(0));

    for stream in listener.incoming().flatten() {
        if hearing.fetch_add(1, Ordering::SeqCst) >= MOST_HEARD {
            hearing.fetch_sub(1, Ordering::SeqCst);

            continue;
        }

        let (hearing, word, take) = (hearing.clone(), word.clone(), take.clone());

        std::thread::spawn(move || {
            let request = heard(stream, &word);

            hearing.fetch_sub(1, Ordering::SeqCst);
            if let Some(request) = request {
                take(request);
            }
        });
    }
}

/// What another Vektora said, when it is one of ours and names a folder to open.
fn heard(stream: TcpStream, word: &str) -> Option<Request> {
    use std::io::Read;

    stream.set_read_timeout(Some(PATIENCE)).ok()?;
    stream.set_write_timeout(Some(PATIENCE)).ok()?;

    let mut line = String::new();

    BufReader::new((&stream).take(LONGEST))
        .read_line(&mut line)
        .ok()?;

    let said: HandOver = serde_json::from_str(line.trim()).ok()?;

    if !crate::ide::is_same(said.word.as_bytes(), word.as_bytes()) {
        return None;
    }

    let place = local_place(&said.folder)?;
    let mut stream = stream;

    stream.write_all(b"ok\n").ok()?;

    Some(place)
}

/// Hands a folder to the Vektora that is running on the same settings. False when
/// there is none, or it did not answer: this one then opens it.
pub fn hand_over(data_dir: &Path, folder: &str) -> bool {
    let told = (|| -> Option<bool> {
        let text = std::fs::read_to_string(data_dir.join(INSTANCE_FILE)).ok()?;
        let instance: Instance = serde_json::from_str(&text).ok()?;
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, instance.port));
        let mut stream = TcpStream::connect_timeout(&address, PATIENCE).ok()?;

        stream.set_read_timeout(Some(PATIENCE)).ok()?;
        stream.set_write_timeout(Some(PATIENCE)).ok()?;

        let said = serde_json::to_string(&HandOver {
            word: instance.word,
            folder: folder.to_string(),
        })
        .ok()?;

        stream.write_all(format!("{said}\n").as_bytes()).ok()?;

        let mut answer = String::new();

        BufReader::new(stream).read_line(&mut answer).ok()?;

        Some(answer.trim() == "ok")
    })();

    told.unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(given: &[&str]) -> Vec<String> {
        given.iter().map(|arg| arg.to_string()).collect()
    }

    #[test]
    fn the_folder_the_app_is_started_with_is_the_first_thing_that_is_not_an_option() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_string_lossy().into_owned();

        assert_eq!(
            folder_given(args(&["vektora.exe", "--hidden", &folder])),
            Some(folder.clone())
        );
        assert_eq!(folder_given(args(&["vektora.exe"])), None);
        assert_eq!(folder_given(args(&["vektora.exe", "--hidden"])), None);
        // the program itself is not what it was started with
        assert_eq!(folder_given(args(&[&folder])), None);
    }

    #[test]
    fn only_a_folder_that_exists_on_this_machine_is_taken() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("notes.txt");

        std::fs::write(&file, "x").unwrap();

        assert!(local_folder(&dir.path().to_string_lossy()).is_some());
        assert_eq!(local_folder(&file.to_string_lossy()), None);
        assert_eq!(local_folder(&dir.path().join("gone").to_string_lossy()), None);
        assert_eq!(local_folder(r"\\server\share\project"), None);
        assert_eq!(local_folder(""), None);
    }

    #[test]
    fn the_app_is_started_with_a_folder_or_with_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("notes.txt");

        std::fs::write(&file, "x").unwrap();

        let folder = dir.path().to_string_lossy().into_owned();
        let notes = file.to_string_lossy().into_owned();

        assert_eq!(
            place_given(args(&["vektora.exe", "--hidden", &notes]))
                .as_ref()
                .and_then(Request::path),
            Some(notes.as_str())
        );
        assert!(matches!(local_place(&notes), Some(Request::File { .. })));
        assert!(matches!(local_place(&folder), Some(Request::Folder { .. })));
        assert!(local_place(&dir.path().join("gone").to_string_lossy()).is_none());
        assert!(local_place(r"\\server\share\notes.txt").is_none());
        assert!(local_place("").is_none());
        assert!(place_given(args(&["vektora.exe", "--hidden"])).is_none());
    }

    #[test]
    fn what_is_dropped_is_a_folder_a_file_or_nothing_to_open() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("notes.txt");

        std::fs::write(&file, "x").unwrap();

        assert_eq!(kind_of(dir.path()), "folder");
        assert_eq!(kind_of(&file), "file");
        assert_eq!(kind_of(&dir.path().join("gone")), "none");
        assert_eq!(kind_of(Path::new(r"\\server\share")), "none");
    }

    #[test]
    fn a_request_reaches_the_page_as_it_reads_it() {
        assert_eq!(
            serde_json::to_value(Request::Agent {
                harness_id: "h".into()
            })
            .unwrap(),
            serde_json::json!({ "kind": "agent", "harnessId": "h" })
        );
        assert_eq!(
            serde_json::to_value(Request::Runs).unwrap(),
            serde_json::json!({ "kind": "runs" })
        );
    }

    #[test]
    fn a_folder_is_handed_over_only_with_the_word_of_the_one_that_listens() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_string_lossy().into_owned();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let write = |word: &str| {
            std::fs::write(
                dir.path().join(INSTANCE_FILE),
                serde_json::to_string(&Instance {
                    port,
                    word: word.into(),
                })
                .unwrap(),
            )
            .unwrap();
        };
        let served = std::thread::spawn(move || {
            (0..2)
                .map(|_| heard(listener.accept().unwrap().0, "right"))
                .collect::<Vec<_>>()
        });

        write("right");
        assert!(hand_over(dir.path(), &folder));
        write("wrong");
        assert!(!hand_over(dir.path(), &folder));

        assert_eq!(
            served.join().unwrap(),
            vec![Some(Request::Folder { path: folder }), None]
        );
    }

    #[test]
    fn one_that_says_nothing_keeps_nobody_waiting() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_string_lossy().into_owned();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let (told, heard) = std::sync::mpsc::channel();

        std::fs::write(
            dir.path().join(INSTANCE_FILE),
            format!(r#"{{"port":{},"word":"w"}}"#, address.port()),
        )
        .unwrap();
        std::thread::spawn(move || {
            hear_all(&listener, &"w".into(), move |request| {
                let _ = told.send(request);
            });
        });

        let _silent: Vec<_> = (0..4)
            .map(|_| TcpStream::connect(address).unwrap())
            .collect();

        assert!(hand_over(dir.path(), &folder));
        assert_eq!(
            heard.recv_timeout(Duration::from_secs(5)).unwrap(),
            Request::Folder { path: folder }
        );
    }

    #[test]
    fn with_no_vektora_running_the_folder_is_not_handed_over() {
        let dir = tempfile::tempdir().unwrap();

        assert!(!hand_over(dir.path(), "C:/x"));

        // a Vektora that is gone left its file behind: nobody answers there
        let gone = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = gone.local_addr().unwrap().port();

        drop(gone);
        std::fs::write(
            dir.path().join(INSTANCE_FILE),
            format!(r#"{{"port":{port},"word":"w"}}"#),
        )
        .unwrap();

        assert!(!hand_over(dir.path(), "C:/x"));
    }

    #[test]
    fn the_file_of_the_word_is_made_anew_and_for_the_person_alone() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(INSTANCE_FILE);

        std::fs::write(&file, "old").unwrap();
        write_private(&file, "new").unwrap();

        assert_eq!(std::fs::read_to_string(&file).unwrap(), "new");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;

            let mode = std::fs::metadata(&file).unwrap().permissions().mode();

            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[test]
    fn the_word_is_long_and_not_the_same_twice() {
        assert_eq!(word().unwrap().len(), 64);
        assert_ne!(word(), word());
    }
}
