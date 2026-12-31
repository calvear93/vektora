//! "Open with Vektora" in the file manager of Windows, turned on and off by the person.
//!
//! There are two. The one of the classic menu ("Show more options" on Windows 11) is a few
//! keys of the registry of the person; the installer writes the same ones (`hooks.nsh`).
//! The first menu of Windows 11 only takes entries from a package that is signed: that one
//! brings a small library (`shell-menu`), kept in the data folder while it is on, and is
//! trusted because of a certificate of whoever built the app, or because the person has the
//! developer mode of Windows on. Turning it off takes all of it away.

use serde::Serialize;

use crate::error::AppError;

/// How the entries are now.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entries {
    /// Whether the classic menu has it, for this Vektora.
    pub classic: bool,
    /// Whether the first menu of Windows 11 has it.
    pub modern: bool,
    /// Whether it can be there: Windows 11, and a build that brings the package.
    pub can_be_modern: bool,
    /// Whether turning it on trusts a certificate, which an administrator has to allow.
    pub needs_certificate: bool,
}

/// The entries of the file manager; nothing where there is no such file manager.
pub fn entries() -> Option<Entries> {
    #[cfg(windows)]
    return Some(system::entries());

    #[cfg(not(windows))]
    None
}

/// Puts the entry of the classic menu, or takes it away.
pub fn set_classic(_wanted: bool, _label: &str) -> Result<(), AppError> {
    #[cfg(windows)]
    system::set_classic(_wanted, _label)?;

    Ok(())
}

/// Puts the entry of the first menu of Windows 11, or takes it away with all it brought.
pub fn set_modern(_wanted: bool, _label: &str) -> Result<(), AppError> {
    #[cfg(windows)]
    system::set_modern(_wanted, _label)?;

    Ok(())
}

/// The system this runs on.
pub fn system() -> String {
    #[cfg(windows)]
    return system::name();
    #[cfg(not(windows))]
    std::env::consts::OS.to_string()
}

#[cfg(windows)]
mod system {
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Command, Output};

    use windows_sys::Win32::System::Registry::{
        RegDeleteTreeW, RegGetValueW, RegSetKeyValueW, HKEY, HKEY_CURRENT_USER,
        HKEY_LOCAL_MACHINE, REG_SZ, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
    };

    use super::{AppError, Entries};

    /// Where the entry goes in the classic menu, and what the file manager puts in the
    /// place of the path. The same as in `hooks.nsh`.
    const PLACES: [(&str, &str); 4] = [
        ("Directory", "%V"),
        ("Directory\\Background", "%V"),
        ("Drive", "%V"),
        ("*", "%1"),
    ];
    const CLASSES: &str = "Software\\Classes";
    /// What the library of the first menu reads. Beside it is what the installer keeps:
    /// only this key is ever taken away.
    const MENU: &str = "Software\\Vektora\\Menu";
    /// Says that the person turned the classic entry off, so that an update leaves it so.
    const OFF: &str = "NoClassic";
    const CHOICES: &str = "Software\\Vektora\\Choices";

    /// The package, as its manifest names it, and what a build brings of it.
    const PACKAGE: &str = "Vektora.Menu";
    const LIBRARY: &str = "vektora_menu.dll";
    const SIGNED: &str = "vektora-menu.msix";
    const CERTIFICATE: &str = "vektora-menu.cer";
    const THUMBPRINT: &str = "vektora-menu.thumbprint";
    /// With these the package is registered as it is, in the developer mode.
    const LOOSE: [&str; 2] = ["AppxManifest.xml", "StoreLogo.png"];
    /// The first Windows with that menu.
    const WINDOWS_11: u32 = 22000;

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    fn text(path: &str, name: &str) -> Option<String> {
        text_in(HKEY_CURRENT_USER, path, name)
    }

    fn text_in(root: HKEY, path: &str, name: &str) -> Option<String> {
        let mut held = vec![0u16; 2048];
        let mut size = u32::try_from(held.len() * 2).ok()?;
        let (path, name) = (wide(path), wide(name));
        // SAFETY: the names end in zero, and the size is that of what is written on
        let status = unsafe {
            RegGetValueW(
                root,
                path.as_ptr(),
                name.as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                held.as_mut_ptr().cast(),
                &raw mut size,
            )
        };

        if status != 0 {
            return None;
        }

        let end = held.iter().position(|letter| *letter == 0)?;

        Some(String::from_utf16_lossy(&held[..end]))
    }

    fn number(root: HKEY, path: &str, name: &str) -> Option<u32> {
        let mut held = 0u32;
        let mut size = 4u32;
        let (path, name) = (wide(path), wide(name));
        // SAFETY: as above, over a number of four bytes
        let status = unsafe {
            RegGetValueW(
                root,
                path.as_ptr(),
                name.as_ptr(),
                RRF_RT_REG_DWORD,
                std::ptr::null_mut(),
                (&raw mut held).cast(),
                &raw mut size,
            )
        };

        (status == 0).then_some(held)
    }

    fn write(path: &str, name: &str, value: &str) -> Result<(), AppError> {
        let (path, name, value) = (wide(path), wide(name), wide(value));
        // SAFETY: the texts end in zero, and the size counts that zero, in bytes
        let status = unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                path.as_ptr(),
                name.as_ptr(),
                REG_SZ,
                value.as_ptr().cast(),
                u32::try_from(value.len() * 2).unwrap_or(0),
            )
        };

        if status == 0 {
            return Ok(());
        }

        Err(failed(
            std::io::Error::from_raw_os_error(i32::try_from(status).unwrap_or(0)).to_string(),
        ))
    }

    /// Takes a key away with all it holds. One that is not there is not an error.
    fn erase(path: &str) {
        let path = wide(path);

        // SAFETY: the path ends in zero
        unsafe {
            RegDeleteTreeW(HKEY_CURRENT_USER, path.as_ptr());
        }
    }

    fn failed(detail: impl Into<String>) -> AppError {
        AppError::new("windows.no_menu", detail)
    }

    fn program() -> Result<PathBuf, AppError> {
        std::env::current_exe().map_err(|error| failed(error.to_string()))
    }

    /// The Windows this is, as a person would say it, and its build.
    pub fn name() -> String {
        let of = |value: &str| {
            text_in(
                HKEY_LOCAL_MACHINE,
                "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion",
                value,
            )
            .unwrap_or_default()
        };
        let build = of("CurrentBuildNumber");
        // the name it keeps there is still the one of Windows 10
        let is_11 = build.parse().is_ok_and(|build: u32| build >= WINDOWS_11);

        format!(
            "Windows {} {} ({build})",
            if is_11 { "11" } else { "10" },
            of("DisplayVersion")
        )
        .replace("  ", " ")
    }

    fn is_modern_windows() -> bool {
        text_in(
            HKEY_LOCAL_MACHINE,
            "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion",
            "CurrentBuildNumber",
        )
        .and_then(|build| build.parse().ok())
        .is_some_and(|build: u32| build >= WINDOWS_11)
    }

    fn is_developer() -> bool {
        number(
            HKEY_LOCAL_MACHINE,
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModelUnlock",
            "AllowDevelopmentWithoutDevLicense",
        ) == Some(1)
    }

    /// What the build brings of the package, beside the program.
    fn brought() -> Option<PathBuf> {
        let folder = std::env::current_exe().ok()?.parent()?.join("menu");

        [LIBRARY, SIGNED, CERTIFICATE, THUMBPRINT]
            .iter()
            .chain(&LOOSE)
            .all(|name| folder.join(name).is_file())
            .then_some(folder)
    }

    /// The folder the package is registered with. Not the one of the program: what is in
    /// the folder of a package runs as part of it, and Vektora is not.
    fn home() -> PathBuf {
        crate::config::data_dir().join("menu")
    }

    pub fn classic_in(classes: &str, program: &Path) -> bool {
        text(&format!("{classes}\\Directory\\shell\\Vektora\\command"), "").is_some_and(
            |command| {
                command
                    .to_lowercase()
                    .starts_with(&format!("\"{}\"", program.display()).to_lowercase())
            },
        )
    }

    pub fn put_classic(classes: &str, program: &Path, label: &str) -> Result<(), AppError> {
        for (place, given) in PLACES {
            let key = format!("{classes}\\{place}\\shell\\Vektora");

            write(&key, "", label)?;
            write(&key, "Icon", &program.to_string_lossy())?;
            write(
                &format!("{key}\\command"),
                "",
                &format!("\"{}\" \"{given}\"", program.display()),
            )?;
        }

        Ok(())
    }

    pub fn take_classic(classes: &str) {
        for (place, _) in PLACES {
            erase(&format!("{classes}\\{place}\\shell\\Vektora"));
        }
    }

    pub fn entries() -> Entries {
        Entries {
            classic: program().is_ok_and(|program| classic_in(CLASSES, &program)),
            modern: text(MENU, "Program").is_some() && home().join(LIBRARY).is_file(),
            can_be_modern: is_modern_windows() && brought().is_some(),
            needs_certificate: !is_developer(),
        }
    }

    pub fn set_classic(wanted: bool, label: &str) -> Result<(), AppError> {
        if wanted {
            put_classic(CLASSES, &program()?, label)?;
            erase(CHOICES);

            return Ok(());
        }

        take_classic(CLASSES);
        write(CHOICES, OFF, "1")
    }

    fn system_tool(name: &str) -> PathBuf {
        PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()))
            .join("System32")
            .join(name)
    }

    /// Runs a script of the PowerShell of the system, with what it needs given apart: a
    /// path is never part of what it runs.
    fn powershell(script: &str, given: &[(&str, &Path)]) -> Result<Output, AppError> {
        let whole = format!(
            "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; \
             [Console]::OutputEncoding=[Text.Encoding]::UTF8; \
             try {{ {script} }} catch {{ [Console]::Error.WriteLine($_.Exception.Message); exit 1 }}"
        );

        Command::new(system_tool("WindowsPowerShell\\v1.0\\powershell.exe"))
            .args(["-NoProfile", "-NonInteractive", "-Command", &whole])
            // the modules of another PowerShell are not for this one
            .env_remove("PSModulePath")
            .envs(given.iter().map(|(name, path)| (name, path.as_os_str())))
            .creation_flags(0x0800_0000)
            .output()
            .map_err(|error| failed(error.to_string()))
    }

    fn done(output: &Output) -> Result<(), AppError> {
        if output.status.success() {
            return Ok(());
        }

        Err(failed(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ))
    }

    fn is_trusted(thumbprint: &str) -> bool {
        Command::new(system_tool("certutil.exe"))
            .args(["-store", "TrustedPeople", thumbprint])
            .creation_flags(0x0800_0000)
            .output()
            .is_ok_and(|output| output.status.success())
    }

    /// Has the administrator trust the certificate, or stop trusting it: the system asks.
    fn change_trust(change: &str, what: &Path) -> Result<(), AppError> {
        let output = powershell(
            "$done = Start-Process -FilePath $env:DB_TOOL -Verb RunAs -Wait -PassThru -WindowStyle Hidden \
             -ArgumentList @($env:DB_CHANGE, 'TrustedPeople', ('\"' + $env:DB_WHAT + '\"')); \
             if ($done.ExitCode) { throw \"certutil: $($done.ExitCode)\" }",
            &[
                ("DB_TOOL", &system_tool("certutil.exe")),
                ("DB_CHANGE", Path::new(change)),
                ("DB_WHAT", what),
            ],
        )?;

        done(&output)
    }

    /// The thumbprint a file keeps, when it is one.
    pub fn thumbprint_of(folder: &Path) -> Option<String> {
        let written = std::fs::read_to_string(folder.join(THUMBPRINT)).ok()?;
        let thumbprint = written.trim();

        (thumbprint.len() == 40 && thumbprint.bytes().all(|byte| byte.is_ascii_hexdigit()))
            .then(|| thumbprint.to_string())
    }

    /// Takes the package of the system away. Its library is let go a while after it is
    /// last used, and the system waits for it.
    fn unregister() -> Result<(), AppError> {
        done(&powershell(
            &format!("Get-AppxPackage -Name '{PACKAGE}' | Remove-AppxPackage"),
            &[],
        )?)
    }

    pub fn set_modern(wanted: bool, label: &str) -> Result<(), AppError> {
        let home = home();

        // one of before is taken away first: the same version is not registered twice
        unregister()?;

        if !wanted {
            let trusted = thumbprint_of(&home).filter(|thumbprint| is_trusted(thumbprint));

            // a certificate that stays is told, and the entry is still on: turning it off
            // again takes it away
            if let Some(thumbprint) = trusted {
                change_trust("-delstore", Path::new(&thumbprint))?;
            }
            erase(MENU);

            let _ = std::fs::remove_dir_all(&home);

            return Ok(());
        }

        let brought = brought().ok_or_else(|| failed("this build does not bring the package"))?;
        let program = program()?;
        let put = || -> Result<(), AppError> {
            std::fs::create_dir_all(&home).map_err(|error| failed(error.to_string()))?;

            for name in [LIBRARY, SIGNED, CERTIFICATE, THUMBPRINT].iter().chain(&LOOSE) {
                std::fs::copy(brought.join(name), home.join(name))
                    .map_err(|error| failed(error.to_string()))?;
            }

            write(MENU, "Program", &program.to_string_lossy())?;
            write(MENU, "Label", label)?;

            let is_loose = is_developer();

            if !is_loose {
                let thumbprint = thumbprint_of(&home)
                    .ok_or_else(|| failed("the certificate of the package is not known"))?;

                if !is_trusted(&thumbprint) {
                    change_trust("-addstore", &home.join(CERTIFICATE))?;
                }
            }

            let package = home.join(if is_loose { LOOSE[0] } else { SIGNED });
            let script = if is_loose {
                "Add-AppxPackage -Register $env:DB_PACKAGE -ExternalLocation $env:DB_HOME"
            } else {
                "Add-AppxPackage -Path $env:DB_PACKAGE -ExternalLocation $env:DB_HOME"
            };

            done(&powershell(
                script,
                &[("DB_PACKAGE", &package), ("DB_HOME", &home)],
            )?)
        };

        put().inspect_err(|_| {
            // nothing is left half on; the folder stays, for what it says of the certificate
            erase(MENU);
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn the_classic_entry_is_put_and_taken_away_with_nothing_else() {
            let classes = format!("Software\\Vektora-test-{}", std::process::id());
            let program = Path::new("C:\\My apps\\vektora.exe");
            let other = format!("{classes}\\Directory\\shell\\Other");

            write(&other, "", "Other").unwrap();
            assert!(!classic_in(&classes, program));

            put_classic(&classes, program, "Abrir con Vektora").unwrap();

            let command = text(&format!("{classes}\\*\\shell\\Vektora\\command"), "");

            assert_eq!(
                command.as_deref(),
                Some("\"C:\\My apps\\vektora.exe\" \"%1\"")
            );
            assert!(classic_in(&classes, Path::new("c:\\my apps\\VEKTORA.exe")));
            // the one of another Vektora is not this one's
            assert!(!classic_in(&classes, Path::new("D:\\vektora.exe")));

            take_classic(&classes);

            assert!(!classic_in(&classes, program));
            assert_eq!(text(&other, "").as_deref(), Some("Other"));
            erase(&classes);
        }

        #[test]
        fn windows_is_told_with_its_build() {
            let name = name();

            assert!(name.starts_with("Windows 1") && name.ends_with(')'), "{name}");
            assert!(!name.contains("()"), "{name}");
        }

        #[test]
        fn a_thumbprint_is_only_letters_of_a_number() {
            let folder = tempfile::tempdir().unwrap();

            std::fs::write(folder.path().join(THUMBPRINT), "* & calc\n").unwrap();
            assert_eq!(thumbprint_of(folder.path()), None);

            let good = "8D95E74FE52EC48FC9E287C6C909E63358D4339D";

            std::fs::write(folder.path().join(THUMBPRINT), format!("{good}\r\n")).unwrap();
            assert_eq!(thumbprint_of(folder.path()).as_deref(), Some(good));
        }
    }
}
