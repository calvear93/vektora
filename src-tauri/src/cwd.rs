//! The folder a running process is in. A shell tells its terminal where it is only when
//! its prompt is set up to; asking the system works for every shell that runs here. The
//! same goes for where it looks for programs, its `PATH`.

use std::ffi::OsString;
use std::path::PathBuf;

/// What a process of Windows keeps about itself, read from outside.
#[cfg(windows)]
mod process {
    use std::mem::{size_of, zeroed, MaybeUninit};
    use std::ptr::null_mut;

    use ntapi::ntapi_base::CLIENT_ID;
    use ntapi::ntmmapi::NtReadVirtualMemory;
    use ntapi::ntobapi::NtClose;
    use ntapi::ntpebteb::PEB;
    use ntapi::ntpsapi::{
        NtOpenProcess, NtQueryInformationProcess, ProcessBasicInformation,
        PROCESS_BASIC_INFORMATION,
    };
    use ntapi::ntrtl::RTL_USER_PROCESS_PARAMETERS;
    use ntapi::winapi::shared::ntdef::{HANDLE, OBJECT_ATTRIBUTES};

    const PROCESS_VM_READ: u32 = 0x0010;
    const PROCESS_QUERY_INFORMATION: u32 = 0x0400;
    /// The longest path the system gives a process (in UTF-16 units).
    const MAX_UNITS: usize = 32 * 1024;
    /// What is read at a time, never across two pages: the next one may not be there.
    const PAGE: usize = 4096;
    /// The most of an environment that is looked through, in bytes.
    const MAX_ENVIRONMENT: usize = 1024 * 1024;

    /// A process that is open to be read; let go of when it is dropped.
    pub struct Process(HANDLE);

    impl Process {
        pub fn open(pid: u32) -> Option<Self> {
            let mut process: HANDLE = null_mut();
            // SAFETY: plain structs of the system, zeroed as its calls expect them
            let mut attributes: OBJECT_ATTRIBUTES = unsafe { zeroed() };
            attributes.Length = size_of::<OBJECT_ATTRIBUTES>() as u32;
            let mut client = CLIENT_ID {
                UniqueProcess: pid as usize as HANDLE,
                UniqueThread: null_mut(),
            };

            // SAFETY: every pointer is to a local that outlives the call
            let opened = unsafe {
                NtOpenProcess(
                    &mut process,
                    PROCESS_QUERY_INFORMATION | PROCESS_VM_READ,
                    &mut attributes,
                    &mut client,
                )
            };

            (opened >= 0 && !process.is_null()).then_some(Self(process))
        }

        /// Reads a value of the process, whole or not at all.
        ///
        /// SAFETY: `T` must be plain data, valid for any bytes.
        unsafe fn read<T>(&self, address: *mut u8) -> Option<T> {
            let mut value = MaybeUninit::<T>::uninit();
            let mut done = 0usize;
            let status = NtReadVirtualMemory(
                self.0,
                address.cast(),
                value.as_mut_ptr().cast(),
                size_of::<T>(),
                &mut done,
            );

            (status >= 0 && done == size_of::<T>()).then(|| value.assume_init())
        }

        /// Reads some UTF-16 units of the process, all of them or none.
        fn units(&self, address: *mut u8, count: usize) -> Option<Vec<u16>> {
            let mut text = vec![0u16; count];
            let mut done = 0usize;
            // SAFETY: the handle is open while this is here, and what is read goes into
            // a buffer of the size that is told
            let status = unsafe {
                NtReadVirtualMemory(
                    self.0,
                    address.cast(),
                    text.as_mut_ptr().cast(),
                    count * 2,
                    &mut done,
                )
            };

            (status >= 0 && done == count * 2).then_some(text)
        }

        fn parameters(&self) -> Option<RTL_USER_PROCESS_PARAMETERS> {
            // SAFETY: what is read are plain structs of the system, copied into locals of
            // their size, and a short read gives up
            unsafe {
                let mut basic: PROCESS_BASIC_INFORMATION = zeroed();
                let status = NtQueryInformationProcess(
                    self.0,
                    ProcessBasicInformation,
                    (&mut basic as *mut PROCESS_BASIC_INFORMATION).cast(),
                    size_of::<PROCESS_BASIC_INFORMATION>() as u32,
                    null_mut(),
                );

                if status < 0 || basic.PebBaseAddress.is_null() {
                    return None;
                }

                let peb: PEB = self.read(basic.PebBaseAddress.cast())?;

                self.read(peb.ProcessParameters.cast())
            }
        }

        pub fn folder(&self) -> Option<String> {
            let folder = self.parameters()?.CurrentDirectory.DosPath;
            let units = (folder.Length as usize / 2).min(MAX_UNITS);

            if units == 0 || folder.Buffer.is_null() {
                return None;
            }

            self.units(folder.Buffer.cast(), units)
                .map(|text| String::from_utf16_lossy(&text))
        }

        /// One variable of its environment, as it is now. The others are passed over.
        pub fn variable(&self, name: &str) -> Option<String> {
            // the block moves when the process changes it: what was read from one that is
            // no longer there is not believed, and is read again
            for _ in 0..3 {
                let block = self.parameters()?.Environment;
                let found = self.look_for(block.cast(), name);

                if self.parameters()?.Environment == block {
                    return found;
                }
            }

            None
        }

        /// Looks for a variable in a block of `NAME=value`, each ended by a zero, and the
        /// last one by two.
        fn look_for(&self, block: *mut u8, name: &str) -> Option<String> {
            let mut address = block as usize;
            let end = address.checked_add(MAX_ENVIRONMENT)?;
            let mut entry: Vec<u16> = Vec::new();

            if address == 0 || address % 2 != 0 {
                return None;
            }

            while address < end {
                let size = PAGE - address % PAGE;

                for unit in self.units(address as *mut u8, size / 2)? {
                    if unit != 0 {
                        entry.push(unit);
                        continue;
                    }
                    if entry.is_empty() {
                        return None;
                    }
                    if let Some(value) = super::value_of(&entry, name) {
                        return Some(value);
                    }
                    entry.clear();
                }

                address += size;
            }

            None
        }
    }

    impl Drop for Process {
        fn drop(&mut self) {
            // SAFETY: nothing else has this handle
            unsafe {
                NtClose(self.0);
            }
        }
    }
}

/// The value of `NAME=value`, when it is of that name. Nothing of another variable is
/// made into a text.
#[cfg(windows)]
fn value_of(entry: &[u16], name: &str) -> Option<String> {
    let at = name.len();
    let is_it = entry.len() > at
        && entry[at] == u16::from(b'=')
        && entry[..at].iter().zip(name.bytes()).all(|(unit, byte)| {
            u8::try_from(*unit).is_ok_and(|unit| unit.eq_ignore_ascii_case(&byte))
        });

    is_it.then(|| String::from_utf16_lossy(&entry[at + 1..]))
}

/// The current folder of a process, when the system lets this one read it.
#[cfg(windows)]
pub fn of(pid: u32) -> Option<PathBuf> {
    let path = process::Process::open(pid)?.folder()?;

    Some(PathBuf::from(tidy(&path)))
}

/// Where a process looks for programs: its `PATH`, and nothing else of its environment.
/// What a shell of Windows changes in its own is seen here.
#[cfg(windows)]
pub fn path_variable(pid: u32) -> Option<OsString> {
    process::Process::open(pid)?
        .variable("PATH")
        .map(OsString::from)
}

/// Where a process looks for programs: its `PATH`, and nothing else of its environment.
/// It is the one it was started with: what it changed since is not told.
#[cfg(target_os = "linux")]
pub fn path_variable(pid: u32) -> Option<OsString> {
    use std::os::unix::ffi::OsStrExt;

    std::fs::read(format!("/proc/{pid}/environ"))
        .ok()?
        .split(|byte| *byte == 0)
        .find_map(|entry| entry.strip_prefix(b"PATH="))
        .map(|value| std::ffi::OsStr::from_bytes(value).to_os_string())
}

/// Where a process looks for programs: this system does not say.
#[cfg(not(any(windows, target_os = "linux")))]
pub fn path_variable(_pid: u32) -> Option<OsString> {
    None
}

/// The current folder of a process, when the system lets this one read it.
#[cfg(target_os = "linux")]
pub fn of(pid: u32) -> Option<PathBuf> {
    std::fs::read_link(format!("/proc/{pid}/cwd")).ok()
}

/// The current folder of a process: this system does not say without more than the
/// app asks of it, so a shell has to tell (OSC 7).
#[cfg(not(any(windows, target_os = "linux")))]
pub fn of(_pid: u32) -> Option<PathBuf> {
    None
}

/// A folder as the system gives it, without the separator it ends with (a drive keeps
/// its own: `C:\`).
#[cfg_attr(not(windows), allow(dead_code))]
fn tidy(path: &str) -> &str {
    let trimmed = path.trim_end_matches(['\\', '/']);

    if trimmed.ends_with(':') || trimmed.is_empty() {
        path
    } else {
        trimmed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_the_separator_a_folder_ends_with() {
        assert_eq!(tidy(r"C:\Users\someone\"), r"C:\Users\someone");
        assert_eq!(tidy(r"C:\"), r"C:\");
        assert_eq!(tidy("/"), "/");
        assert_eq!(tidy(r"D:\Work"), r"D:\Work");
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn reads_the_folder_of_a_running_process() {
        let dir = tempfile::tempdir().expect("a folder");
        let program = if cfg!(windows) { "cmd" } else { "sleep" };
        let args: &[&str] = if cfg!(windows) {
            &["/d", "/c", "ping -n 6 127.0.0.1 >nul"]
        } else {
            &["5"]
        };
        let mut child = std::process::Command::new(program)
            .args(args)
            .current_dir(dir.path())
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .spawn()
            .expect("a process");

        // the process sets itself up for a moment before its folder can be read
        let mut found = None;
        for _ in 0..40 {
            found = of(child.id());
            if found.is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }

        let _ = child.kill();
        let _ = child.wait();

        let found = found.expect("the folder of the process");
        assert_eq!(
            found.canonicalize().expect("a real folder"),
            dir.path().canonicalize().expect("a real folder")
        );
    }

    #[test]
    fn a_process_that_is_not_there_has_no_folder() {
        assert_eq!(of(u32::MAX - 7), None);
        assert_eq!(path_variable(u32::MAX - 7), None);
    }

    /// The `PATH` of a process, once it is what is waited for.
    #[cfg(any(windows, target_os = "linux"))]
    fn path_once(child: &mut std::process::Child, wanted: &str) -> Option<OsString> {
        let mut found = None;

        for _ in 0..300 {
            found = path_variable(child.id());
            if found.as_deref() == Some(std::ffi::OsStr::new(wanted)) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }

        let _ = child.kill();
        let _ = child.wait();

        found
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn reads_the_path_a_process_was_started_with() {
        let (program, args): (_, &[&str]) = if cfg!(windows) {
            (
                "cmd",
                &[
                    "/d",
                    "/c",
                    "%SystemRoot%\\System32\\ping -n 6 127.0.0.1 >nul",
                ],
            )
        } else {
            ("/bin/sleep", &["5"])
        };
        let mut child = std::process::Command::new(program)
            .args(args)
            .env("PATH", "/vektora-first")
            // a long one before it: it is found past the first page
            .env("AAA_LONG", "x".repeat(20_000))
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .spawn()
            .expect("a process");

        assert_eq!(
            path_once(&mut child, "/vektora-first"),
            Some(OsString::from("/vektora-first"))
        );
    }

    /// What a version manager does: the shell changes its own.
    #[cfg(windows)]
    #[test]
    fn sees_the_path_a_shell_changed() {
        let mut child = std::process::Command::new("cmd")
            .args([
                "/d",
                "/c",
                "set PATH=C:\\vektora-second&& %SystemRoot%\\System32\\ping -n 6 127.0.0.1 >nul",
            ])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .spawn()
            .expect("a process");

        assert_eq!(
            path_once(&mut child, "C:\\vektora-second"),
            Some(OsString::from("C:\\vektora-second"))
        );
    }

    /// The same in PowerShell, which keeps its folder to itself but not this.
    #[cfg(windows)]
    #[test]
    fn sees_the_path_a_powershell_changed() {
        let Ok(mut child) = std::process::Command::new("powershell.exe")
            .args([
                "-NoLogo",
                "-NoProfile",
                "-Command",
                "$env:PATH = 'C:\\vektora-third'; Start-Sleep 20",
            ])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .spawn()
        else {
            return;
        };

        assert_eq!(
            path_once(&mut child, "C:\\vektora-third"),
            Some(OsString::from("C:\\vektora-third"))
        );
    }

    #[cfg(windows)]
    #[test]
    fn only_the_variable_that_is_asked_for_is_taken() {
        let entry = |text: &str| text.encode_utf16().collect::<Vec<_>>();

        assert_eq!(
            value_of(&entry("Path=C:\\a;D:\\ñ"), "PATH").as_deref(),
            Some("C:\\a;D:\\ñ")
        );
        assert_eq!(value_of(&entry("PATH="), "PATH").as_deref(), Some(""));
        for other in ["PATHEXT=.EXE", "PSModulePath=x", "=C:=C:\\", "PATH", ""] {
            assert_eq!(value_of(&entry(other), "PATH"), None, "{other}");
        }
    }
}
