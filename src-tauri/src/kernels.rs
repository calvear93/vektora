//! Runs the cells of a notebook.
//!
//! Each notebook has a program of its own, which lives until it is ended: what a cell
//! leaves, the next one finds. It is the Python or the Node of the person, with a short
//! program of this app inside (`kernels/`) that takes a cell per line and answers a JSON
//! object per line. It runs with the permissions of the person, as a terminal does:
//! whether a notebook may run is asked before anything gets here.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::{Condvar, Mutex};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const PYTHON: &str = include_str!("kernels/python_kernel.py");
const NODE: &str = include_str!("kernels/node_kernel.mjs");

/// How often what a cell prints is told: a loop that prints would bury the page.
const TOLD_EVERY: Duration = Duration::from_millis(50);
/// How long a program may take to be ready.
const START: Duration = Duration::from_secs(30);
/// How much a cell may give, in bytes: more than this is left out.
const GIVEN: usize = 10 * 1024 * 1024;
/// How much of it may be text that is printed.
const PRINTED: usize = 1024 * 1024;
/// The longest line taken from a program.
const LINE: u64 = 32 * 1024 * 1024;
/// How much of what a program said before it ended is kept, in bytes.
const LAST_WORDS: usize = 2000;
/// The oldest Node that has what the cells need.
const NODE_FROM: (u32, u32) = (22, 13);

/// What runs the cells.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Runtime {
    Node,
    Python,
}

/// Why a cell did not run. The page says it in the language of the person.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case", tag = "kind", content = "detail")]
pub enum KernelError {
    /// Another cell of the notebook is running.
    Busy,
    /// The program ended, by itself or because it was asked to: its last words.
    Ended(String),
    /// The program is not on this machine.
    Missing(Runtime),
    /// The Node here is older than what is needed: the version it has.
    Old(String),
    /// It is here, and does not start.
    Start(String),
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellRun {
    /// The notebook, as the page names it.
    pub id: String,
    pub runtime: Runtime,
    /// The folder it runs in: the one of the notebook.
    pub folder: String,
    pub code: String,
    /// What the cell is called where it fails.
    pub name: String,
    #[serde(default)]
    pub typescript: bool,
}

/// How a cell ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CellEnd {
    pub ok: bool,
    /// Whether it gave more than what is taken.
    pub is_cut: bool,
}

/// What tells the page what a cell gives, a few things at a time.
type Tell = Arc<dyn Fn(Vec<Value>) + Send + Sync>;

#[derive(Default)]
struct State {
    is_ready: bool,
    /// The last cell: what comes once it is done is still of it.
    tell: Option<Tell>,
    is_running: bool,
    end: Option<bool>,
    pending: Vec<Value>,
    given: usize,
    printed: usize,
    is_cut: bool,
    is_gone: bool,
    last_words: String,
}

impl State {
    /// Keeps something a cell gave, joined to what came before when both are text of
    /// the same kind.
    fn keep(&mut self, message: Value) {
        let size = message.to_string().len();
        let stream = |value: &Value| value["type"] == "stream";

        if self.given + size > GIVEN || (stream(&message) && self.printed + size > PRINTED) {
            self.is_cut = true;
            return;
        }

        self.given += size;

        if stream(&message) {
            self.printed += size;

            if let Some(last) = self.pending.last_mut() {
                if stream(last) && last["name"] == message["name"] {
                    if let (Value::String(kept), Some(more)) =
                        (&mut last["text"], message["text"].as_str())
                    {
                        kept.push_str(more);
                        return;
                    }
                }
            }
        }

        self.pending.push(message);
    }
}

struct Shared {
    state: Mutex<State>,
    changed: Condvar,
}

impl Shared {
    /// Tells the page what is waiting to be told.
    fn tell(&self) {
        let told = {
            let mut state = self.state.lock();

            if state.pending.is_empty() {
                return;
            }

            let pending = std::mem::take(&mut state.pending);

            state.tell.clone().map(|tell| (tell, pending))
        };

        if let Some((tell, pending)) = told {
            tell(pending);
        }
    }

    fn take(&self, message: Value) {
        let mut state = self.state.lock();

        match message["type"].as_str() {
            Some("ready") => state.is_ready = true,
            Some("done") => state.end = Some(message["ok"] == true),
            _ => state.keep(message),
        }

        let is_late = !state.is_running && state.is_ready;

        drop(state);
        self.changed.notify_all();

        // a cell that is running tells by itself; what comes later has nobody else
        if is_late {
            self.tell();
        }
    }
}

struct Kernel {
    child: Mutex<Child>,
    input: Mutex<ChildStdin>,
    /// The window it was last used from.
    owner: Mutex<String>,
    /// What it is measured by, among the terminals.
    number: u32,
    pid: u32,
    shared: Arc<Shared>,
    #[cfg(windows)]
    _job: Option<job::Job>,
}

impl Kernel {
    fn order(&self, order: &Value) -> std::io::Result<()> {
        let mut input = self.input.lock();

        input.write_all(format!("{order}\n").as_bytes())?;
        input.flush()
    }

    /// Ends the program, and what it started.
    fn end(&self) {
        #[cfg(windows)]
        if let Some(job) = &self._job {
            job.end();
        }
        #[cfg(unix)]
        let _ = Command::new("kill")
            .args(["-KILL", "--", &format!("-{}", self.pid)])
            .stderr(Stdio::null())
            .status();

        let mut child = self.child.lock();
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// A notebook, and what runs some of its cells: one may have cells of both.
type Key = (String, Runtime);

/// The first number a program is measured by: the terminals count from one.
const FIRST_NUMBER: u32 = 0x8000_0000;

/// The programs of the notebooks that are open.
#[derive(Default)]
pub struct KernelManager {
    kernels: Mutex<HashMap<Key, Arc<Kernel>>>,
    started: AtomicU32,
}

impl KernelManager {
    /// Runs a cell, and waits for it to end. The program is started when it is not there.
    pub fn run(
        &self,
        run: &CellRun,
        owner: &str,
        tell: impl Fn(Vec<Value>) + Send + Sync + 'static,
    ) -> Result<CellEnd, KernelError> {
        let kernel = self.kernel(run, owner)?;
        let shared = &kernel.shared;
        let key = (run.id.clone(), run.runtime);

        // a tab may have gone to another window, with its notebook
        *kernel.owner.lock() = owner.to_string();

        {
            let mut state = shared.state.lock();
            let started = Instant::now();

            if state.is_running {
                return Err(KernelError::Busy);
            }

            state.is_running = true;

            while !state.is_ready && !state.is_gone && started.elapsed() < START {
                shared.changed.wait_for(&mut state, TOLD_EVERY);
            }

            if !state.is_ready {
                state.is_running = false;

                let said = state.last_words.trim().to_string();

                drop(state);
                self.forget(&key, &kernel);
                kernel.end();

                return Err(KernelError::Start(said));
            }

            *state = State {
                is_gone: state.is_gone,
                is_ready: true,
                is_running: true,
                tell: Some(Arc::new(tell)),
                ..State::default()
            };
        }

        let order = json!({
            "run": { "code": run.code, "name": run.name, "typescript": run.typescript }
        });

        if kernel.order(&order).is_err() {
            shared.state.lock().is_gone = true;
        }

        loop {
            let mut state = shared.state.lock();

            if state.end.is_none() && !state.is_gone {
                shared.changed.wait_for(&mut state, TOLD_EVERY);
            }

            let end = state.end;
            let is_gone = state.is_gone;
            let is_cut = state.is_cut;

            if end.is_some() || is_gone {
                state.is_running = false;
            }

            let said = state.last_words.trim().to_string();

            drop(state);
            shared.tell();

            if let Some(ok) = end {
                return Ok(CellEnd { ok, is_cut });
            }
            if is_gone {
                self.forget(&key, &kernel);

                return Err(KernelError::Ended(said));
            }

            // what is printed in a row is told together
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// Asks the cell of a notebook that is running to stop. What the cells left stays.
    pub fn stop(&self, id: &str) {
        let kernels: Vec<Arc<Kernel>> = self
            .kernels
            .lock()
            .iter()
            .filter(|((notebook, _), _)| notebook == id)
            .map(|(_, kernel)| Arc::clone(kernel))
            .collect();

        for kernel in kernels {
            if kernel.shared.state.lock().is_running {
                let _ = kernel.order(&json!({ "stop": true }));
            }
        }
    }

    /// Ends the programs of a notebook, and all that its cells left.
    pub fn end(&self, id: &str) {
        self.end_where(|(notebook, _), _| notebook == id);
    }

    /// Ends the programs of the notebooks of a window.
    pub fn end_owned(&self, owner: &str) {
        self.end_where(|_, kernel| *kernel.owner.lock() == owner);
    }

    fn end_where(&self, is_one: impl Fn(&Key, &Kernel) -> bool) {
        let ended: Vec<Arc<Kernel>> = {
            let mut kernels = self.kernels.lock();
            let keys: Vec<Key> = kernels
                .iter()
                .filter(|(key, kernel)| is_one(key, kernel))
                .map(|(key, _)| key.clone())
                .collect();

            keys.iter().filter_map(|key| kernels.remove(key)).collect()
        };

        for kernel in ended {
            kernel.end();
        }
    }

    /// What each program is measured by, its process, and the notebook it is of.
    pub fn roots(&self) -> Vec<(u32, u32, String)> {
        self.kernels
            .lock()
            .iter()
            .map(|((notebook, _), kernel)| (kernel.number, kernel.pid, notebook.clone()))
            .collect()
    }

    /// Forgets a program that ended, unless another one took its place.
    fn forget(&self, key: &Key, gone: &Arc<Kernel>) {
        let mut kernels = self.kernels.lock();

        if kernels
            .get(key)
            .is_some_and(|kernel| Arc::ptr_eq(kernel, gone))
        {
            kernels.remove(key);
        }
    }

    fn kernel(&self, run: &CellRun, owner: &str) -> Result<Arc<Kernel>, KernelError> {
        let key = (run.id.clone(), run.runtime);
        let found = self.kernels.lock().get(&key).cloned();

        if let Some(kernel) = found {
            if !kernel.shared.state.lock().is_gone {
                return Ok(kernel);
            }
        }

        let kernel = Arc::new(start(
            run,
            owner,
            FIRST_NUMBER + self.started.fetch_add(1, Ordering::Relaxed),
        )?);
        let mut kernels = self.kernels.lock();

        // it was asked twice at once: the first one stays
        if let Some(first) = kernels.get(&key) {
            if !first.shared.state.lock().is_gone {
                let first = Arc::clone(first);

                drop(kernels);
                kernel.end();

                return Ok(first);
            }
        }

        kernels.insert(key, Arc::clone(&kernel));

        Ok(kernel)
    }
}

/// The program that runs the cells of a notebook in a folder. Nothing is run to know it.
///
/// For Python, the one of the nearest virtual environment goes first.
pub fn find(runtime: Runtime, folder: &Path) -> Option<PathBuf> {
    match runtime {
        Runtime::Python => folder
            .ancestors()
            .flat_map(|place| [place.join(".venv"), place.join("venv")])
            .map(|place| {
                place.join(if cfg!(windows) {
                    "Scripts/python.exe"
                } else {
                    "bin/python"
                })
            })
            // the empty folder of a draft would be the one of this app
            .find(|program| folder.is_absolute() && program.is_file())
            .or_else(|| {
                installed(if cfg!(windows) {
                    &["python", "py"]
                } else {
                    &["python3", "python"]
                })
            }),
        Runtime::Node => installed(&["node"]).or_else(|| {
            // it is only on the path of the shells: the one it starts them with
            let base = if cfg!(windows) {
                dirs::config_dir()
            } else {
                dirs::data_dir()
            }?;
            let program = base.join(if cfg!(windows) {
                "fnm/aliases/default/node.exe"
            } else {
                "fnm/aliases/default/bin/node"
            });

            program.is_file().then_some(program)
        }),
    }
}

/// The first of these programs that is installed.
fn installed(names: &[&str]) -> Option<PathBuf> {
    let found: Vec<PathBuf> = names
        .iter()
        .filter_map(|name| which::which_all(name).ok())
        .flatten()
        // a script of the shell does not take a program as an argument
        .filter(|program| {
            !cfg!(windows)
                || program
                    .extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
        })
        .collect();

    // where Windows keeps a name that only opens its store: the last resort
    let is_alias = |program: &&PathBuf| {
        program
            .components()
            .any(|part| part.as_os_str() == "WindowsApps")
    };

    found
        .iter()
        .find(|program| !is_alias(program))
        .or(found.first())
        .cloned()
}

pub(crate) fn quiet(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        // no console window flashes next to the app
        command.creation_flags(0x0800_0000);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;

        // what it starts ends with it
        command.process_group(0);
    }
}

/// The version of a Node, when it is older than what is needed.
fn old_node(program: &Path) -> Option<String> {
    let mut command = Command::new(program);

    command.arg("--version").stdin(Stdio::null());
    quiet(&mut command);

    let said = String::from_utf8_lossy(&command.output().ok()?.stdout)
        .trim()
        .to_string();

    is_old(&said).then_some(said)
}

fn is_old(version: &str) -> bool {
    let mut parts = version
        .trim_start_matches('v')
        .split('.')
        .map(|part| part.parse::<u32>().unwrap_or(0));
    let found = (parts.next().unwrap_or(0), parts.next().unwrap_or(0));

    // the ones between two long lived versions came before what is needed
    found < NODE_FROM || found == (23, 0) || found == (23, 1)
}

fn start(run: &CellRun, owner: &str, number: u32) -> Result<Kernel, KernelError> {
    let folder = Path::new(&run.folder);
    let program = find(run.runtime, folder).ok_or(KernelError::Missing(run.runtime))?;
    let mark = format!("\u{1e}{:x}:", mark());
    let mut command = Command::new(&program);

    match run.runtime {
        Runtime::Python => {
            command.args(["-c", PYTHON, &mark]);
        }
        Runtime::Node => {
            if let Some(version) = old_node(&program) {
                return Err(KernelError::Old(version));
            }

            command.args([
                "--disable-warning=ExperimentalWarning",
                "--input-type=module",
                "-e",
                NODE,
                &mark,
            ]);
        }
    }

    if folder.is_dir() {
        command.current_dir(folder);
    } else if let Some(home) = dirs::home_dir() {
        command.current_dir(home);
    }

    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    quiet(&mut command);

    let mut child = command
        .spawn()
        .map_err(|error| KernelError::Start(error.to_string()))?;
    let pid = child.id();
    #[cfg(windows)]
    let job = job::Job::of(&child);
    let pipes = (child.stdin.take(), child.stdout.take(), child.stderr.take());
    let (Some(input), Some(output), Some(errors)) = pipes else {
        return Err(KernelError::Start(String::new()));
    };
    let shared = Arc::new(Shared {
        changed: Condvar::new(),
        state: Mutex::new(State::default()),
    });

    let errors = {
        let shared = Arc::clone(&shared);

        std::thread::spawn(move || read_errors(errors, &shared))
    };

    {
        let shared = Arc::clone(&shared);

        std::thread::spawn(move || {
            read_output(output, &mark, &shared);
            // its last words are on the other side
            wait_a_little(&errors);
            shared.state.lock().is_gone = true;
            shared.changed.notify_all();
        });
    }

    Ok(Kernel {
        child: Mutex::new(child),
        input: Mutex::new(input),
        owner: Mutex::new(owner.to_string()),
        number,
        pid,
        shared,
        #[cfg(windows)]
        _job: job,
    })
}

/// Waits for a thread, unless something it reads from is still open somewhere else.
fn wait_a_little(thread: &std::thread::JoinHandle<()>) {
    let started = Instant::now();

    while !thread.is_finished() && started.elapsed() < Duration::from_millis(500) {
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Something that what a cell prints does not have in it by chance.
fn mark() -> u64 {
    use std::hash::{BuildHasher, Hasher};

    std::collections::hash_map::RandomState::new()
        .build_hasher()
        .finish()
}

fn printed(name: &str, text: &str) -> Value {
    json!({ "type": "stream", "name": name, "text": text })
}

/// Reads what a program answers. What comes with no mark was printed by something a cell
/// started, right into the output of the program.
fn read_output(output: impl Read, mark: &str, shared: &Shared) {
    let mut reader = BufReader::new(output);
    let mut line = Vec::new();

    loop {
        line.clear();

        match (&mut reader).take(LINE).read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }

        let text = String::from_utf8_lossy(&line);
        let (raw, answer) = match text.split_once(mark) {
            Some((raw, answer)) => (raw, Some(answer)),
            None => (text.as_ref(), None),
        };

        if !raw.is_empty() {
            shared.take(printed("stdout", &raw.replace("\r\n", "\n")));
        }
        if let Some(message) = answer.and_then(|answer| serde_json::from_str(answer).ok()) {
            shared.take(message);
        }
    }
}

fn read_errors(errors: impl Read, shared: &Shared) {
    let mut reader = BufReader::new(errors);
    let mut line = Vec::new();

    loop {
        line.clear();

        match (&mut reader).take(LINE).read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => return,
            Ok(_) => {}
        }

        let text = String::from_utf8_lossy(&line).replace("\r\n", "\n");

        {
            let mut state = shared.state.lock();

            state.last_words.push_str(&text);

            let extra = state.last_words.len().saturating_sub(LAST_WORDS);
            let from = (extra..=state.last_words.len())
                .find(|at| state.last_words.is_char_boundary(*at))
                .unwrap_or(0);

            state.last_words.drain(..from);
        }

        shared.take(printed("stderr", &text));
    }
}

/// What a program of Windows starts ends with it, also when this app is ended.
#[cfg(windows)]
pub(crate) mod job {
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;

    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub struct Job(HANDLE);

    // SAFETY: a handle of the system may be used and closed from any thread
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn of(child: &Child) -> Option<Self> {
            // SAFETY: the names may be null; the limits are a plain structure of the
            // size that is told, and the handle of the child is open while it is here
            unsafe {
                let job = Self(CreateJobObjectW(std::ptr::null(), std::ptr::null()));

                if job.0.is_null() {
                    return None;
                }

                let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();

                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

                let is_set = SetInformationJobObject(
                    job.0,
                    JobObjectExtendedLimitInformation,
                    std::ptr::from_ref(&limits).cast(),
                    u32::try_from(std::mem::size_of_val(&limits)).ok()?,
                );
                let is_in = AssignProcessToJobObject(job.0, child.as_raw_handle().cast());

                (is_set != 0 && is_in != 0).then_some(job)
            }
        }

        pub fn end(&self) {
            // SAFETY: the handle is open as long as this is here
            unsafe {
                TerminateJobObject(self.0, 1);
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: nothing else has this handle
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shared() -> Shared {
        Shared {
            changed: Condvar::new(),
            state: Mutex::new(State::default()),
        }
    }

    #[test]
    fn what_a_cell_gives_is_told_from_what_its_programs_print() {
        let shared = shared();
        let output = "raw\n#{\"type\":\"stream\",\"name\":\"stdout\",\"text\":\"a\"}\n\
            half#{\"type\":\"result\",\"data\":{}}\n#not json\n#{\"type\":\"done\",\"ok\":true}\n";

        read_output(output.as_bytes(), "#", &shared);

        let state = shared.state.lock();

        // what is printed in a row is one text
        assert_eq!(
            state.pending,
            vec![
                printed("stdout", "raw\nahalf"),
                json!({ "type": "result", "data": {} }),
            ]
        );
        assert_eq!(state.end, Some(true));
    }

    #[test]
    fn a_cell_that_gives_too_much_is_cut() {
        let shared = shared();

        for _ in 0..40 {
            shared.take(printed("stdout", &"x".repeat(50_000)));
        }
        shared.take(json!({ "type": "result", "data": { "text/plain": "1" } }));

        let state = shared.state.lock();

        assert!(state.is_cut);
        assert!(state.pending[0]["text"].as_str().unwrap().len() <= PRINTED);
        // the value is still there
        assert_eq!(state.pending[1]["type"], "result");
    }

    #[test]
    fn the_last_words_are_kept_short_and_whole() {
        let shared = shared();

        read_errors("ñ".repeat(3000).as_bytes(), &shared);

        assert!(shared.state.lock().last_words.len() <= LAST_WORDS);
    }

    #[test]
    fn the_nearest_virtual_environment_goes_first() {
        let root = tempfile::tempdir().unwrap();
        let inner = root.path().join("a/b");
        let program = root.path().join(if cfg!(windows) {
            "a/.venv/Scripts/python.exe"
        } else {
            "a/.venv/bin/python"
        });

        std::fs::create_dir_all(&inner).unwrap();
        std::fs::create_dir_all(program.parent().unwrap()).unwrap();
        std::fs::write(&program, "").unwrap();

        assert_eq!(
            find(Runtime::Python, &inner).map(|found| found.canonicalize().unwrap()),
            Some(program.canonicalize().unwrap())
        );
    }

    #[test]
    fn an_old_node_is_told() {
        for version in ["v18.20.1", "v22.12.0", "v23.0.0", ""] {
            assert!(is_old(version), "{version}");
        }
        for version in ["v22.13.0", "v23.2.0", "v24.0.0", "v26.13.1"] {
            assert!(!is_old(version), "{version}");
        }
    }
}
