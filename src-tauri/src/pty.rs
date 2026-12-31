//! Terminal sessions: one pseudo-terminal per tab, owned by the Rust core.
//!
//! The UI never talks to a process directly: it asks for a session, receives its
//! output as raw bytes, and writes keystrokes back.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use parking_lot::Mutex;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Deserialize;

/// How long what a terminal prints waits to go with what comes next, after a first part
/// that did not wait.
const BURST_GAP: std::time::Duration = std::time::Duration::from_millis(4);

/// The most that waits to be sent: a program that prints faster than it is shown waits
/// too.
const BURST_BYTES: usize = 1024 * 1024;

/// The most that was sent to a window and it did not say it has shown: past it, nothing
/// more is sent, and the program waits as it would in any terminal that is slow. Without
/// it, a program that prints without end fills the memory of the window, and Ctrl+C
/// waits behind all of it.
const SHOWN_BYTES: usize = 2 * 1024 * 1024;

/// How long a window is waited for to say it has shown what it was sent. One that never
/// says so (it is busy, or it is gone) does not stop its terminal for good.
const SHOWN_WAIT: std::time::Duration = std::time::Duration::from_secs(2);

/// How long the end of a process waits for what it printed last to be sent.
const LAST_WORDS: std::time::Duration = std::time::Duration::from_millis(150);

/// Bytes read from a terminal per chunk sent to the UI.
const READ_CHUNK: usize = 16 * 1024;

/// The most a terminal keeps of what it prints while no window shows it: past it, the
/// oldest goes.
const HELD_BYTES: usize = 4 * 1024 * 1024;

type DataSink = Box<dyn Fn(Vec<u8>) + Send>;

/// Where what a terminal prints goes: to the window that shows it, or kept while it
/// moves from one window to another.
enum Output {
    Live(DataSink),
    Held(Vec<u8>),
}

/// Keeps what was printed, dropping the oldest past the limit.
fn hold(kept: &mut Vec<u8>, bytes: &[u8], limit: usize) {
    kept.extend_from_slice(bytes);

    if kept.len() > limit {
        kept.drain(..kept.len() - limit);
    }
}

#[derive(Debug, thiserror::Error)]
pub enum PtyError {
    #[error("could not open a terminal: {0}")]
    Open(String),
    #[error("could not start `{command}`: {reason}")]
    Spawn { command: String, reason: String },
    #[error("terminal {0} is not running")]
    NotFound(u32),
    #[error("terminal I/O failed: {0}")]
    Io(#[from] std::io::Error),
}

/// What to run in a new terminal.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnOptions {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    /// The pane it is for: what lets its programs speak to the app.
    #[serde(default)]
    pub pane_id: Option<String>,
    /// The account of Claude of its programs; the main one when none is named.
    #[serde(default)]
    pub account_id: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

struct Session {
    master: Box<dyn MasterPty + Send>,
    /// Its own lock: a program that does not read keeps only its own terminal waiting.
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pid: Option<u32>,
    /// The window that shows it: its terminals end with it.
    owner: String,
    output: Arc<Mutex<Output>>,
    /// What it printed and waits to be sent, and how much of what was sent was shown.
    burst: Arc<Burst>,
}

/// The running terminals, by id.
#[derive(Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<u32, Session>>>,
    next_id: AtomicU32,
}

impl PtyManager {
    /// Starts a process in a new terminal.
    ///
    /// `on_data` receives its output as it comes; `on_exit` its exit code, once.
    pub fn spawn(
        &self,
        options: SpawnOptions,
        owner: &str,
        on_data: impl Fn(Vec<u8>) + Send + 'static,
        on_exit: impl FnOnce(u32, Option<u32>) + Send + 'static,
    ) -> Result<u32, PtyError> {
        let pair = native_pty_system()
            .openpty(size(options.cols, options.rows))
            .map_err(|error| PtyError::Open(error.to_string()))?;

        let mut command = CommandBuilder::new(&options.command);
        command.args(&options.args);
        if let Some(cwd) = options.cwd.as_deref().and_then(start_folder) {
            command.cwd(cwd);
        }
        // programs read these to know they can draw colours
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        command.env("TERM_PROGRAM", "vektora");
        // where an agent finds the broker: `"$VEKTORA_CLI" http …`
        if let Ok(program) = std::env::current_exe() {
            command.env(crate::cli::CLI_ENV, crate::cli::program(&program));
        }
        for (key, value) in &options.env {
            command.env(key, value);
        }

        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| PtyError::Spawn {
                command: options.command.clone(),
                reason: error.to_string(),
            })?;
        // the child holds its own end: ours would keep the terminal open after it exits
        drop(pair.slave);

        let burst = Arc::new(Burst::default());
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| PtyError::Open(error.to_string()))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|error| PtyError::Open(error.to_string()))?;

        let output = Arc::new(Mutex::new(Output::Live(Box::new(on_data))));
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        self.sessions.lock().insert(
            id,
            Session {
                master: pair.master,
                writer: Arc::new(Mutex::new(writer)),
                killer: child.clone_killer(),
                pid: child.process_id(),
                owner: owner.to_string(),
                output: Arc::clone(&output),
                burst: Arc::clone(&burst),
            },
        );

        let filled = Arc::clone(&burst);

        std::thread::Builder::new()
            .name(format!("pty-read-{id}"))
            .spawn(move || {
                let mut buffer = vec![0u8; READ_CHUNK];
                loop {
                    match reader.read(&mut buffer) {
                        Ok(0) | Err(_) => break,
                        Ok(read) => filled.add(&buffer[..read]),
                    }
                }
                filled.end();
            })?;

        let taken = Arc::clone(&burst);

        std::thread::Builder::new()
            .name(format!("pty-send-{id}"))
            .spawn(move || {
                while let Some(bytes) = taken.take() {
                    let length = bytes.len();

                    match &mut *output.lock() {
                        Output::Live(send) => {
                            send(bytes);
                            taken.owed(length);
                        }
                        Output::Held(kept) => hold(kept, &bytes, HELD_BYTES),
                    }
                    taken.sent();
                    // what comes meanwhile goes together: a program that prints a lot
                    // is a few messages, and a key that is echoed never waits
                    std::thread::sleep(BURST_GAP);
                }
            })?;

        let sessions = Arc::clone(&self.sessions);
        std::thread::Builder::new()
            .name(format!("pty-wait-{id}"))
            .spawn(move || {
                let code = child.wait().ok().map(|status| status.exit_code());
                // its last words go before the news that it ended
                burst.settle(LAST_WORDS);
                // on Windows the reader only ends once the terminal is closed, so the
                // session is dropped here, when the process is gone
                sessions.lock().remove(&id);
                on_exit(id, code);
            })?;

        Ok(id)
    }

    /// Sends what the person typed.
    pub fn write(&self, id: u32, data: &[u8]) -> Result<(), PtyError> {
        // the list is let go before writing: a write may wait for the program to read
        let writer = {
            let sessions = self.sessions.lock();

            Arc::clone(&sessions.get(&id).ok_or(PtyError::NotFound(id))?.writer)
        };
        let mut writer = writer.lock();

        writer.write_all(data)?;
        writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), PtyError> {
        let sessions = self.sessions.lock();
        let session = sessions.get(&id).ok_or(PtyError::NotFound(id))?;
        session
            .master
            .resize(size(cols, rows))
            .map_err(|error| PtyError::Open(error.to_string()))
    }

    /// A window says how much of what it was sent it has shown.
    pub fn shown(&self, id: u32, bytes: usize) {
        let burst = self.sessions.lock().get(&id).map(|session| Arc::clone(&session.burst));

        if let Some(burst) = burst {
            burst.shown(bytes);
        }
    }

    /// Ends the process of a terminal. One that already ended is not an error.
    pub fn kill(&self, id: u32) {
        // taken out first: ending a process takes a while, and the list is not held for it
        let session = self.sessions.lock().remove(&id);

        if let Some(mut session) = session {
            let _ = session.killer.kill();
        }
    }

    /// Ends every terminal: the app is closing.
    /// Stops sending what a terminal prints: it is kept until a window takes it.
    pub fn detach(&self, id: u32) -> Result<(), PtyError> {
        let mut sessions = self.sessions.lock();
        let session = sessions.get_mut(&id).ok_or(PtyError::NotFound(id))?;

        // it is on its way: the window it leaves may close before the other takes it,
        // and must not end it
        session.owner.clear();
        // the window it leaves will not say what it has shown
        session.burst.shown(usize::MAX);

        let mut output = session.output.lock();

        if matches!(*output, Output::Live(_)) {
            *output = Output::Held(Vec::new());
        }

        Ok(())
    }

    /// Gives a terminal to a window: what it printed meanwhile first, in order, then
    /// what it prints from now on.
    pub fn attach(
        &self,
        id: u32,
        owner: &str,
        on_data: impl Fn(Vec<u8>) + Send + 'static,
    ) -> Result<(), PtyError> {
        let output = {
            let mut sessions = self.sessions.lock();
            let session = sessions.get_mut(&id).ok_or(PtyError::NotFound(id))?;

            session.owner = owner.to_string();
            Arc::clone(&session.output)
        };
        // held while the kept bytes are sent: nothing new gets ahead of them
        let mut output = output.lock();

        if let Output::Held(kept) = &mut *output {
            if !kept.is_empty() {
                on_data(std::mem::take(kept));
            }
        }
        *output = Output::Live(Box::new(on_data));

        Ok(())
    }

    /// Ends the terminals a window shows.
    pub fn kill_owned(&self, owner: &str) {
        let ended: Vec<Session> = {
            let mut sessions = self.sessions.lock();
            let ids: Vec<u32> = sessions
                .iter()
                .filter(|(_, session)| session.owner == owner)
                .map(|(id, _)| *id)
                .collect();

            ids.iter().filter_map(|id| sessions.remove(id)).collect()
        };

        for mut session in ended {
            let _ = session.killer.kill();
        }
    }

    pub fn kill_all(&self) {
        let ended: Vec<Session> = self.sessions.lock().drain().map(|(_, session)| session).collect();

        for mut session in ended {
            let _ = session.killer.kill();
        }
    }

    /// The process of a terminal.
    pub fn pid(&self, id: u32) -> Option<u32> {
        self.sessions
            .lock()
            .get(&id)
            .and_then(|session| session.pid)
    }

    /// The process ids of the running terminals.
    pub fn pids(&self) -> Vec<u32> {
        self.sessions
            .lock()
            .values()
            .filter_map(|session| session.pid)
            .collect()
    }

    /// Each running terminal with the id of its process.
    pub fn roots(&self) -> Vec<(u32, u32)> {
        self.sessions
            .lock()
            .iter()
            .filter_map(|(id, session)| session.pid.map(|pid| (*id, pid)))
            .collect()
    }

    /// How much a terminal that no window shows has kept.
    #[cfg(test)]
    fn held(&self, id: u32) -> usize {
        match self
            .sessions
            .lock()
            .get(&id)
            .map(|session| session.output.lock())
        {
            Some(output) => match &*output {
                Output::Held(kept) => kept.len(),
                Output::Live(_) => 0,
            },
            None => 0,
        }
    }

    pub fn count(&self) -> usize {
        self.sessions.lock().len()
    }
}

/// The folder a terminal starts in: `~` is the home folder. A folder that is not
/// there is left out, so the terminal still opens, in the folder of the app.
fn start_folder(cwd: &str) -> Option<std::path::PathBuf> {
    let cwd = cwd.trim();
    let path = match cwd.strip_prefix('~') {
        Some(rest) => dirs::home_dir()?.join(rest.trim_start_matches(['/', '\\'])),
        None => std::path::PathBuf::from(cwd),
    };

    (!cwd.is_empty() && path.is_dir()).then_some(path)
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.max(2),
        rows: rows.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// What a terminal printed and was not sent yet.
#[derive(Default)]
struct Burst {
    state: Mutex<Waiting>,
    /// Told when something is added, sent or ended.
    turned: parking_lot::Condvar,
}

#[derive(Default)]
struct Waiting {
    bytes: Vec<u8>,
    is_ended: bool,
    /// Whether some of it was taken and is being sent.
    is_sending: bool,
    /// How much was sent to a window that has not said it has shown it.
    owed: usize,
}

impl Burst {
    fn add(&self, bytes: &[u8]) {
        let mut state = self.state.lock();

        while state.bytes.len() >= BURST_BYTES {
            self.turned.wait(&mut state);
        }

        state.bytes.extend_from_slice(bytes);
        self.turned.notify_all();
    }

    fn end(&self) {
        self.state.lock().is_ended = true;
        self.turned.notify_all();
    }

    /// Takes all that waits, once there is something; nothing when no more will come.
    fn take(&self) -> Option<Vec<u8>> {
        let mut state = self.state.lock();

        while state.bytes.is_empty() {
            if state.is_ended {
                return None;
            }
            self.turned.wait(&mut state);
        }

        // a window that is behind is waited for, while the program goes on printing into
        // what waits here, until that is full too and it is the program that waits
        let limit = std::time::Instant::now() + SHOWN_WAIT;

        while state.owed >= SHOWN_BYTES && !state.is_ended {
            if self.turned.wait_until(&mut state, limit).timed_out() {
                state.owed = 0;
            }
        }

        state.is_sending = true;
        self.turned.notify_all();

        Some(std::mem::take(&mut state.bytes))
    }

    /// Counts what was sent to a window, until it says it has shown it.
    fn owed(&self, bytes: usize) {
        let mut state = self.state.lock();

        state.owed = state.owed.saturating_add(bytes);
    }

    /// A window has shown so much of what it was sent.
    fn shown(&self, bytes: usize) {
        let mut state = self.state.lock();

        state.owed = state.owed.saturating_sub(bytes);
        drop(state);
        self.turned.notify_all();
    }

    fn sent(&self) {
        self.state.lock().is_sending = false;
        self.turned.notify_all();
    }

    /// Waits until all of it was sent, for so long at the most.
    fn settle(&self, longest: std::time::Duration) {
        let limit = std::time::Instant::now() + longest;
        let mut state = self.state.lock();

        while !state.bytes.is_empty() || state.is_sending {
            if self.turned.wait_until(&mut state, limit).timed_out() {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_more_is_sent_to_a_window_that_has_not_shown_what_it_has() {
        let burst = Arc::new(Burst::default());

        burst.add(b"first");
        assert_eq!(burst.take().as_deref(), Some(&b"first"[..]));
        burst.owed(SHOWN_BYTES);
        burst.sent();
        burst.add(b"second");

        let taker = Arc::clone(&burst);
        // from here: a busy machine may be a while to start the other one
        let started = std::time::Instant::now();
        let taken = std::thread::spawn(move || {
            (taker.take(), started.elapsed())
        });

        // it waits for the window, and goes on as soon as the window says so
        std::thread::sleep(std::time::Duration::from_millis(150));
        burst.shown(SHOWN_BYTES);

        let (bytes, waited) = taken.join().unwrap();

        assert_eq!(bytes.as_deref(), Some(&b"second"[..]));
        assert!(waited >= std::time::Duration::from_millis(100), "{waited:?}");
        assert!(waited < SHOWN_WAIT, "{waited:?}");
    }

    #[test]
    fn a_window_that_never_answers_does_not_stop_its_terminal_for_good() {
        let burst = Burst::default();

        burst.owed(SHOWN_BYTES * 2);
        burst.add(b"x");

        let started = std::time::Instant::now();

        assert_eq!(burst.take().as_deref(), Some(&b"x"[..]));
        assert!(started.elapsed() >= SHOWN_WAIT);
    }

    #[test]
    fn what_comes_together_is_sent_together_and_all_of_it() {
        let burst = Arc::new(Burst::default());
        let writer = Arc::clone(&burst);

        burst.add(b"first");
        assert_eq!(burst.take().unwrap(), b"first");
        burst.sent();

        let written = std::thread::spawn(move || {
            for part in 0..2000u32 {
                writer.add(&[u8::try_from(part % 251).unwrap(); 1024]);
            }
            writer.end();
        });
        let mut all = Vec::new();
        let mut messages = 0;

        while let Some(bytes) = burst.take() {
            all.extend(bytes);
            messages += 1;
            burst.sent();
            std::thread::sleep(std::time::Duration::from_millis(1));
        }

        written.join().unwrap();
        assert_eq!(all.len(), 2000 * 1024);
        assert!(all.chunks(1024).enumerate().all(|(part, bytes)| bytes
            .iter()
            .all(|byte| usize::from(*byte) == part % 251)));
        assert!(messages < 200, "{messages} messages");
        burst.settle(LAST_WORDS);
    }
    use std::sync::mpsc;
    use std::time::Duration;

    fn echo(text: &str) -> SpawnOptions {
        let (command, args) = if cfg!(windows) {
            ("cmd.exe", vec!["/C".to_string(), format!("echo {text}")])
        } else {
            ("sh", vec!["-c".to_string(), format!("echo {text}")])
        };

        SpawnOptions {
            account_id: None,
            command: command.to_string(),
            args,
            cwd: None,
            env: HashMap::new(),
            cols: 80,
            rows: 24,
            pane_id: None,
        }
    }

    #[test]
    fn runs_a_command_and_reports_its_output_and_exit() {
        let manager = PtyManager::default();
        let (data_tx, data_rx) = mpsc::channel::<Vec<u8>>();
        let (exit_tx, exit_rx) = mpsc::channel::<Option<u32>>();

        let id = manager
            .spawn(
                echo("vektora-ok"),
                "main",
                move |bytes| {
                    let _ = data_tx.send(bytes);
                },
                move |_, code| {
                    let _ = exit_tx.send(code);
                },
            )
            .expect("the shell starts");

        let started = std::time::Instant::now();
        let mut output = String::new();
        let mut answered = false;
        let mut code = None;

        while code.is_none() || !output.contains("vektora-ok") {
            assert!(
                started.elapsed() < Duration::from_secs(20),
                "no output and exit in time; got {output:?}"
            );
            if let Ok(bytes) = data_rx.recv_timeout(Duration::from_millis(50)) {
                output.push_str(&String::from_utf8_lossy(&bytes));
            }
            // a Windows pseudo-console asks where the cursor is and waits for the
            // answer before it runs anything: a terminal emulator gives it
            if !answered && output.contains("\u{1b}[6n") {
                answered = true;
                manager.write(id, b"\x1b[1;1R\x1b[?61c").expect("the answer is sent");
            }
            if let Ok(exit) = exit_rx.try_recv() {
                code = Some(exit);
            }
        }

        assert_eq!(code, Some(Some(0)));

        assert_eq!(manager.count(), 0, "a finished session is forgotten");
        assert!(matches!(
            manager.write(id, b"x"),
            Err(PtyError::NotFound(_))
        ));
    }

    #[test]
    #[cfg(windows)]
    fn the_last_line_comes_before_the_news_of_the_end() {
        let dir = tempfile::TempDir::new().unwrap();
        let file = dir.path().join("long.txt");
        let lines: String = (0..4000).map(|line| format!("line {line} of a long file\r\n")).collect();

        std::fs::write(&file, lines + "the very last line\r\n").unwrap();

        for _ in 0..4 {
            let manager = PtyManager::default();
            let heard = Arc::new(Mutex::new(String::new()));
            let (exit_tx, exit_rx) = mpsc::channel::<String>();
            let (data, end) = (Arc::clone(&heard), Arc::clone(&heard));
            let id = manager
                .spawn(
                    SpawnOptions {
            account_id: None,
                        command: "cmd.exe".into(),
                        args: vec!["/c".into(), format!("type {} & exit 1", file.display())],
                        ..echo("")
                    },
                    "main",
                    move |bytes| data.lock().push_str(&String::from_utf8_lossy(&bytes)),
                    move |_, _| {
                        let _ = exit_tx.send(end.lock().clone());
                    },
                )
                .expect("the shell starts");
            let started = std::time::Instant::now();
            let mut answered = false;
            let mut shown = 0;
            let at_the_end = loop {
                assert!(started.elapsed() < Duration::from_secs(20), "it did not end");

                let length = heard.lock().len();

                manager.shown(id, length - shown);
                shown = length;
                if !answered && heard.lock().contains("\u{1b}[6n") {
                    answered = true;
                    manager.write(id, b"\x1b[1;1R\x1b[?61c").expect("the answer is sent");
                }
                if let Ok(text) = exit_rx.recv_timeout(Duration::from_millis(5)) {
                    break text;
                }
            };

            assert!(
                at_the_end.contains("the very last line"),
                "it ended with {:?}",
                &at_the_end[at_the_end.len().saturating_sub(120)..]
            );
        }
    }

    #[test]
    fn a_start_folder_expands_home_and_skips_what_is_not_there() {
        let home = dirs::home_dir().expect("a home folder");

        assert_eq!(start_folder("~"), Some(home.clone()));
        assert_eq!(start_folder(" ~/ "), Some(home));
        assert_eq!(start_folder(""), None);
        assert_eq!(start_folder("/vektora/no/such/folder"), None);
    }

    #[test]
    fn fails_with_the_name_of_a_missing_program() {
        let manager = PtyManager::default();
        let mut options = echo("x");
        options.command = "vektora-no-such-program".to_string();

        let error = manager
            .spawn(options, "main", |_| {}, |_, _| {})
            .expect_err("the program does not exist");

        assert!(error.to_string().contains("vektora-no-such-program"));
        assert_eq!(manager.count(), 0);
    }

    #[test]
    fn what_is_kept_drops_the_oldest_past_its_limit() {
        let mut kept = Vec::new();

        hold(&mut kept, b"abcdef", 8);
        hold(&mut kept, b"ghij", 8);

        assert_eq!(kept, b"cdefghij");
    }

    /// A shell that prints `text` once it is given a line, and then waits.
    fn waits_then_says(text: &str) -> SpawnOptions {
        let (command, args) = if cfg!(windows) {
            (
                "cmd.exe",
                vec![
                    "/C".to_string(),
                    format!("pause >nul & echo {text} & ping -n 60 127.0.0.1 >nul"),
                ],
            )
        } else {
            (
                "sh",
                // the line it is given is two ends of line to it: `cat` takes what is
                // left and goes on waiting, where a second `read` would end the shell
                vec!["-c".to_string(), format!("read x; echo {text}; cat")],
            )
        };

        SpawnOptions {
            account_id: None,
            command: command.to_string(),
            args,
            cwd: None,
            env: HashMap::new(),
            cols: 80,
            rows: 24,
            pane_id: None,
        }
    }

    #[test]
    fn a_terminal_moves_to_another_window_with_what_it_printed_meanwhile() {
        let manager = PtyManager::default();
        let (first_tx, first_rx) = mpsc::channel::<Vec<u8>>();
        let (second_tx, second_rx) = mpsc::channel::<Vec<u8>>();
        let id = manager
            .spawn(
                waits_then_says("vektora-moved"),
                "main",
                move |bytes| {
                    let _ = first_tx.send(bytes);
                },
                |_, _| {},
            )
            .expect("the shell starts");
        let started = std::time::Instant::now();
        let late = || started.elapsed() > Duration::from_secs(20);
        let mut first = String::new();

        // a Windows pseudo-console asks where the cursor is before it runs anything
        if cfg!(windows) {
            while !first.contains("\u{1b}[6n") {
                assert!(!late(), "the console never asked; got {first:?}");
                if let Ok(bytes) = first_rx.recv_timeout(Duration::from_millis(50)) {
                    first.push_str(&String::from_utf8_lossy(&bytes));
                }
            }
            manager.write(id, b"\x1b[1;1R\x1b[?61c").expect("the answer is sent");
            std::thread::sleep(Duration::from_millis(400));
        }

        manager.detach(id).expect("it is detached");
        // the window it leaves closes before the other takes it
        manager.kill_owned("main");
        assert_eq!(manager.count(), 1, "a terminal on its way is not ended");

        // a line that comes before the shell is up is lost, and nobody sees when it is
        while manager.held(id) < "vektora-moved".len() {
            assert!(!late(), "nothing was kept");
            manager.write(id, b"\r").expect("a line is sent");
            std::thread::sleep(Duration::from_millis(400));
        }

        manager
            .attach(id, "vektora-2", move |bytes| {
                let _ = second_tx.send(bytes);
            })
            .expect("it is attached");

        let mut second = String::new();

        while !second.contains("vektora-moved") {
            assert!(!late(), "the new window got {second:?}");
            if let Ok(bytes) = second_rx.recv_timeout(Duration::from_millis(50)) {
                second.push_str(&String::from_utf8_lossy(&bytes));
            }
        }
        while let Ok(bytes) = first_rx.try_recv() {
            first.push_str(&String::from_utf8_lossy(&bytes));
        }

        assert!(
            !first.contains("vektora-moved"),
            "the old window got {first:?}"
        );

        // it ends with the window that has it now, not with the one it left
        manager.kill_owned("main");
        assert_eq!(manager.count(), 1);
        manager.kill_owned("vektora-2");
        assert_eq!(manager.count(), 0);
    }

    #[test]
    fn a_terminal_that_is_gone_cannot_be_moved() {
        let manager = PtyManager::default();

        assert!(manager.detach(7).is_err());
        assert!(manager.attach(7, "main", |_| {}).is_err());
    }
}
