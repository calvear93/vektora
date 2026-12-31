//! How much memory the app really takes: its own process and the web view processes
//! it starts, apart from what runs inside its terminals.

use std::collections::{HashMap, HashSet};

use serde::Serialize;

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryUsage {
    /// The app itself: the core and the interface.
    pub app_bytes: u64,
    /// What runs in the terminals: shells, agents and their children.
    pub sessions_bytes: u64,
    pub app_processes: usize,
    pub session_processes: usize,
}

/// A process as the measure needs it.
#[derive(Debug, Clone, Copy)]
pub struct ProcessInfo {
    pub pid: u32,
    pub parent: Option<u32>,
    pub memory: u64,
    /// The processor time it has taken since it started, in milliseconds.
    pub cpu: u64,
    /// Whether it is a shell or what hosts one: not something a shell runs.
    pub shell: bool,
}

/// What a tree of processes takes.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeUsage {
    pub bytes: u64,
    pub processes: usize,
    /// The processor time its processes have taken so far, in milliseconds: who
    /// reads it twice knows how busy it was in between.
    pub cpu_ms: u64,
}

/// What a terminal takes: its shell and all it runs.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionUsage {
    /// The terminal, as the core names it.
    pub id: u32,
    /// The notebook it runs the cells of, when it is not a terminal.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notebook: Option<String>,
    #[serde(flatten)]
    pub usage: TreeUsage,
}

/// What the app and each of its terminals take.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Performance {
    /// The app itself: the core and the interface.
    pub app: TreeUsage,
    pub sessions: Vec<SessionUsage>,
    /// How many processors there are: what a full use of one is a share of.
    pub cores: usize,
}

/// The programs a terminal runs to be a terminal: shells, what wraps or hosts them
/// (Git Bash starts its shell from another one; WSL runs its own beside it), and
/// what draws their prompt.
const SHELLS: [&str; 19] = [
    "bash",
    "cmd",
    "conhost",
    "dash",
    "fish",
    "git-bash",
    "ksh",
    "login",
    "nu",
    "oh-my-posh",
    "openconsole",
    "powershell",
    "pwsh",
    "sh",
    "starship",
    "wsl",
    "wslhost",
    "wslrelay",
    "zsh",
];

/// Whether a program is a shell, by the name of its file.
pub fn is_shell(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    let name = name.strip_suffix(".exe").unwrap_or(&name);

    SHELLS.contains(&name)
}

/// Splits the processes under `root` between the app and its terminals.
///
/// Everything under a terminal's process is a session; the rest of the tree is the app.
pub fn measure(processes: &[ProcessInfo], root: u32, session_roots: &[u32]) -> MemoryUsage {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    let memory: HashMap<u32, u64> = processes.iter().map(|p| (p.pid, p.memory)).collect();

    for process in processes {
        if let Some(parent) = process.parent {
            children.entry(parent).or_default().push(process.pid);
        }
    }

    let descendants = |start: &[u32], skip: &HashSet<u32>| {
        let mut seen = HashSet::new();
        let mut pending: Vec<u32> = start.to_vec();

        while let Some(pid) = pending.pop() {
            // a pid reused by the system could close a loop
            if skip.contains(&pid) || !seen.insert(pid) {
                continue;
            }
            pending.extend(children.get(&pid).into_iter().flatten());
        }

        seen
    };

    let sessions = descendants(session_roots, &HashSet::new());
    let app = descendants(&[root], &sessions);
    let total = |pids: &HashSet<u32>| pids.iter().filter_map(|pid| memory.get(pid)).sum();

    MemoryUsage {
        app_bytes: total(&app),
        sessions_bytes: total(&sessions),
        app_processes: app.iter().filter(|pid| memory.contains_key(pid)).count(),
        session_processes: sessions
            .iter()
            .filter(|pid| memory.contains_key(pid))
            .count(),
    }
}

/// Every process of the system, with the memory that is its own.
///
/// On Windows that is the private working set, the figure Task Manager shows: the
/// plain working set counts the pages the web view processes share once per process,
/// and their sum says the app takes twice what it does.
#[cfg(windows)]
fn processes() -> Vec<ProcessInfo> {
    use ntapi::ntexapi::{
        NtQuerySystemInformation, SystemProcessInformation, SYSTEM_PROCESS_INFORMATION,
    };

    // the list grows between the call that sizes it and the call that fills it
    let mut buffer: Vec<u64> = vec![0; 64 * 1024];

    for _ in 0..4 {
        let mut needed = 0u32;
        let bytes = (buffer.len() * 8) as u32;
        // SAFETY: the buffer is ours, aligned to 8 bytes, and its true size is given
        let status = unsafe {
            NtQuerySystemInformation(
                SystemProcessInformation,
                buffer.as_mut_ptr().cast(),
                bytes,
                &mut needed,
            )
        };

        if status >= 0 {
            let mut found = Vec::new();
            let mut offset = 0usize;

            loop {
                // SAFETY: the system wrote a chain of entries inside the buffer, each
                // giving the offset of the next one; the last one gives zero
                let entry = unsafe {
                    &*(buffer.as_ptr().cast::<u8>().add(offset)
                        as *const SYSTEM_PROCESS_INFORMATION)
                };
                let parent = entry.InheritedFromUniqueProcessId as usize as u32;

                // SAFETY: the name is a string of the system inside the same buffer,
                // with its length in bytes; an entry without one has a null pointer
                let name = if entry.ImageName.Buffer.is_null() {
                    String::new()
                } else {
                    String::from_utf16_lossy(unsafe {
                        std::slice::from_raw_parts(
                            entry.ImageName.Buffer,
                            entry.ImageName.Length as usize / 2,
                        )
                    })
                };

                found.push(ProcessInfo {
                    pid: entry.UniqueProcessId as usize as u32,
                    shell: is_shell(&name),
                    parent: (parent != 0).then_some(parent),
                    // SAFETY: a plain 64-bit number behind a union
                    memory: unsafe { *entry.WorkingSetPrivateSize.QuadPart() }.max(0) as u64,
                    // SAFETY: the same; the times are in units of 100 nanoseconds
                    cpu: unsafe {
                        (*entry.KernelTime.QuadPart()).max(0) as u64
                            + (*entry.UserTime.QuadPart()).max(0) as u64
                    } / 10_000,
                });

                if entry.NextEntryOffset == 0 {
                    break;
                }
                offset += entry.NextEntryOffset as usize;
            }

            return found;
        }

        buffer.resize((needed as usize / 8) + 16 * 1024, 0);
    }

    Vec::new()
}

/// Whether a process is there.
pub fn is_running(pid: u32) -> bool {
    processes().iter().any(|process| process.pid == pid)
}

/// Every process of the system, with the memory it holds (resident set size).
#[cfg(not(windows))]
fn processes() -> Vec<ProcessInfo> {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

    let Ok(mut system) = System::new() else {
        return Vec::new();
    };

    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        // a thread is one more process for Linux, with all the memory of its own
        ProcessRefreshKind::nothing()
            .with_memory()
            .with_cpu()
            .without_tasks(),
    );

    system
        .processes()
        .iter()
        .map(|(pid, process)| ProcessInfo {
            pid: pid.as_u32(),
            parent: process.parent().map(Pid::as_u32),
            memory: process.memory(),
            cpu: process.accumulated_cpu_time(),
            shell: is_shell(&process.name().to_string_lossy()),
        })
        .collect()
}

/// Measures the app and each terminal apart. `roots` pairs each terminal with the id
/// of its process.
pub fn measure_each(processes: &[ProcessInfo], root: u32, roots: &[(u32, u32)]) -> Performance {
    let by_pid: HashMap<u32, &ProcessInfo> = processes.iter().map(|p| (p.pid, p)).collect();
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();

    for process in processes {
        if let Some(parent) = process.parent {
            children.entry(parent).or_default().push(process.pid);
        }
    }

    // every process is counted once: a terminal first, the app with what is left
    let mut taken: HashSet<u32> = HashSet::new();
    let tree = |start: u32, taken: &mut HashSet<u32>| {
        let mut usage = TreeUsage::default();
        let mut pending = vec![start];

        while let Some(pid) = pending.pop() {
            // a pid reused by the system could close a loop
            if !taken.insert(pid) {
                continue;
            }
            if let Some(process) = by_pid.get(&pid) {
                usage.bytes += process.memory;
                usage.cpu_ms += process.cpu;
                usage.processes += 1;
            }
            pending.extend(children.get(&pid).into_iter().flatten());
        }

        usage
    };

    let mut sessions: Vec<SessionUsage> = roots
        .iter()
        .map(|(id, pid)| SessionUsage {
            id: *id,
            notebook: None,
            usage: tree(*pid, &mut taken),
        })
        .collect();

    sessions.sort_by_key(|session| session.id);

    Performance {
        app: tree(root, &mut taken),
        sessions,
        cores: std::thread::available_parallelism().map_or(1, usize::from),
    }
}

/// The processes as they were a moment ago, for what is asked together: the use of each
/// terminal and the ports they listen on. Reading them all is the dear part.
fn recent_processes() -> std::sync::Arc<Vec<ProcessInfo>> {
    use parking_lot::Mutex;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    static LAST: Mutex<Option<(Instant, Arc<Vec<ProcessInfo>>)>> = Mutex::new(None);

    let mut last = LAST.lock();

    if let Some((at, processes)) = last.as_ref() {
        if at.elapsed() < Duration::from_millis(500) {
            return Arc::clone(processes);
        }
    }

    let read = Arc::new(processes());

    *last = Some((Instant::now(), Arc::clone(&read)));

    read
}

/// The terminal each process runs in: its shell, and everything under it.
///
/// `roots` pairs each terminal with the id of its process.
pub fn owners(roots: &[(u32, u32)]) -> HashMap<u32, u32> {
    owners_in(&recent_processes(), roots)
}

fn owners_in(processes: &[ProcessInfo], roots: &[(u32, u32)]) -> HashMap<u32, u32> {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();

    for process in processes {
        if let Some(parent) = process.parent {
            children.entry(parent).or_default().push(process.pid);
        }
    }

    let mut owners = HashMap::new();
    let mut pending: Vec<(u32, u32)> = roots.to_vec();

    while let Some((id, pid)) = pending.pop() {
        // a pid reused by the system could close a loop
        if owners.contains_key(&pid) {
            continue;
        }
        owners.insert(pid, id);
        pending.extend(children.get(&pid).into_iter().flatten().map(|child| (id, *child)));
    }

    owners
}

/// Reads the processes of the system and measures the app and each terminal.
pub fn performance(roots: &[(u32, u32)]) -> Performance {
    measure_each(&recent_processes(), std::process::id(), roots)
}

/// The terminals that run something: those with a process under theirs that is not a
/// shell. A shell at its prompt has none, and the shell another shell starts to be
/// itself does not count. What runs inside WSL is not seen from here.
///
/// `roots` pairs each terminal with the id of its process.
pub fn busy(processes: &[ProcessInfo], roots: &[(u32, u32)]) -> Vec<u32> {
    let mut children: HashMap<u32, Vec<&ProcessInfo>> = HashMap::new();

    for process in processes {
        if let Some(parent) = process.parent {
            children.entry(parent).or_default().push(process);
        }
    }

    let works = |root: u32| {
        let mut seen = HashSet::from([root]);
        let mut pending = vec![root];

        while let Some(pid) = pending.pop() {
            for child in children.get(&pid).into_iter().flatten() {
                // a pid reused by the system could close a loop
                if !seen.insert(child.pid) {
                    continue;
                }
                if !child.shell {
                    return true;
                }
                pending.push(child.pid);
            }
        }

        false
    };

    roots
        .iter()
        .filter(|(_, pid)| works(*pid))
        .map(|(id, _)| *id)
        .collect()
}

/// Reads the processes of the system and tells which terminals run something.
pub fn busy_sessions(roots: &[(u32, u32)]) -> Vec<u32> {
    busy(&processes(), roots)
}

/// Reads the processes of the system and measures this app.
pub fn usage(session_roots: &[u32]) -> MemoryUsage {
    measure(&processes(), std::process::id(), session_roots)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn process(pid: u32, parent: Option<u32>, memory: u64) -> ProcessInfo {
        ProcessInfo {
            pid,
            parent,
            memory,
            cpu: memory / 10,
            shell: false,
        }
    }

    fn shell(pid: u32, parent: Option<u32>) -> ProcessInfo {
        ProcessInfo {
            shell: true,
            ..process(pid, parent, 1)
        }
    }

    #[test]
    fn splits_the_tree_between_the_app_and_its_terminals() {
        let processes = [
            process(1, None, 1000),    // another program
            process(10, Some(1), 30),  // the app
            process(11, Some(10), 50), // web view
            process(12, Some(11), 20), // web view renderer
            process(20, Some(10), 5),  // a shell
            process(21, Some(20), 70), // an agent in it
            process(99, Some(1), 400), // unrelated
        ];

        let usage = measure(&processes, 10, &[20]);

        assert_eq!(usage.app_bytes, 100);
        assert_eq!(usage.app_processes, 3);
        assert_eq!(usage.sessions_bytes, 75);
        assert_eq!(usage.session_processes, 2);
    }

    #[test]
    fn survives_a_loop_and_a_missing_terminal() {
        let processes = [process(10, Some(11), 1), process(11, Some(10), 2)];

        let usage = measure(&processes, 10, &[777]);

        assert_eq!(usage.app_bytes, 3);
        assert_eq!(usage.sessions_bytes, 0);
        assert_eq!(usage.session_processes, 0);
    }

    #[test]
    fn a_terminal_is_busy_while_it_runs_something_that_is_not_a_shell() {
        let processes = [
            shell(20, Some(10)),       // a shell at its prompt
            shell(30, Some(10)),       // a shell that runs something
            process(31, Some(30), 70), // what it runs
            shell(40, Some(10)),       // a shell that starts another to be itself
            shell(41, Some(40)),
            shell(50, Some(10)), // and that one runs something
            shell(51, Some(50)),
            process(52, Some(51), 9),
        ];

        assert_eq!(
            busy(&processes, &[(1, 20), (2, 30), (3, 999), (4, 40), (5, 50)]),
            vec![2, 5]
        );
    }

    #[test]
    fn measures_the_app_and_each_terminal_apart() {
        let processes = [
            process(10, Some(1), 30),  // the app
            process(11, Some(10), 50), // web view
            process(20, Some(10), 10), // a shell
            process(21, Some(20), 70), // what it runs
            process(30, Some(10), 20), // another shell
        ];

        let measured = measure_each(&processes, 10, &[(2, 30), (1, 20)]);

        assert_eq!(measured.app.bytes, 80);
        assert_eq!(measured.app.processes, 2);
        assert_eq!(
            measured.sessions,
            vec![
                SessionUsage {
                    id: 1,
                    notebook: None,
                    usage: TreeUsage {
                        bytes: 80,
                        processes: 2,
                        cpu_ms: 8
                    }
                },
                SessionUsage {
                    id: 2,
                    notebook: None,
                    usage: TreeUsage {
                        bytes: 20,
                        processes: 1,
                        cpu_ms: 2
                    }
                },
            ]
        );
        assert!(measured.cores >= 1);
    }

    #[test]
    fn a_shell_is_told_by_the_name_of_its_file() {
        assert!(is_shell("bash.exe"));
        assert!(is_shell("PWSH.EXE"));
        assert!(is_shell("zsh"));
        assert!(!is_shell("node.exe"));
        assert!(!is_shell("bashful"));
    }

    /// Linux gives each thread an id among the ones of the processes, and says it holds all
    /// the memory of its process.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_thread_is_not_a_process() {
        let (tell, told) = std::sync::mpsc::channel();
        let (end, wait) = std::sync::mpsc::channel::<()>();
        let thread = std::thread::spawn(move || {
            let own = std::fs::read_link("/proc/thread-self").unwrap();

            tell.send(own.file_name().unwrap().to_string_lossy().parse::<u32>().unwrap())
                .unwrap();
            let _ = wait.recv();
        });
        let id = told.recv().unwrap();
        let found = processes();

        drop(end);
        thread.join().unwrap();
        assert!(found.iter().any(|one| one.pid == std::process::id()));
        assert!(!found.iter().any(|one| one.pid == id));
    }

    #[test]
    fn measures_this_process() {
        let usage = usage(&[]);

        assert!(usage.app_bytes > 0);
        assert!(usage.app_processes >= 1);
    }
}
