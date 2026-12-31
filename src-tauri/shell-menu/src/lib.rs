//! "Open with Vektora" in the first menu of the file manager of Windows 11, which only
//! takes entries from a signed package: this library is what that package gives it. It is
//! loaded in a process of the system apart from the file manager, asks for the name of the
//! entry, and starts Vektora with what was clicked. It does nothing else.
//!
//! Which program to start and what the entry says are written by the app when the person
//! turns the entry on (`explorer.rs`), under `HKCU\Software\Vektora\Menu`.

#![cfg(windows)]
#![allow(non_snake_case)]

use std::ffi::c_void;
use std::mem::size_of;

use windows::core::{implement, IUnknown, Interface, BOOL, GUID, HRESULT, PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    CloseHandle, CLASS_E_CLASSNOTAVAILABLE, CLASS_E_NOAGGREGATION, E_NOTIMPL, E_POINTER, S_FALSE,
    S_OK,
};
use windows::Win32::System::Com::{CoTaskMemFree, IBindCtx, IClassFactory, IClassFactory_Impl};
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
use windows::Win32::System::Threading::{
    CreateProcessW, DeleteProcThreadAttributeList, InitializeProcThreadAttributeList,
    UpdateProcThreadAttribute, EXTENDED_STARTUPINFO_PRESENT, LPPROC_THREAD_ATTRIBUTE_LIST,
    PROCESS_INFORMATION, STARTUPINFOEXW,
};
use windows::Win32::UI::Shell::{
    IEnumExplorerCommand, IExplorerCommand, IExplorerCommand_Impl, IShellItemArray, SHStrDupW,
    ECF_DEFAULT, ECS_ENABLED, ECS_HIDDEN, SIGDN_FILESYSPATH,
};

/// The class of the entry, as the manifest of the package names it.
const CLASS: GUID = GUID::from_u128(0xc5e5e322_31b9_4be2_8304_6dde256e52cc);
const SETTINGS: &str = "Software\\Vektora\\Menu";

/// `PROC_THREAD_ATTRIBUTE_DESKTOP_APP_POLICY`, and the value that starts a program outside
/// the package this library is of: Vektora is not of it, and what it writes stays its own.
const APP_POLICY: usize = 0x0002_0012;
const OUTSIDE: u32 = 0x01;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn setting(name: &str) -> Option<String> {
    let mut held = vec![0u16; 2048];
    let mut size = u32::try_from(held.len() * 2).ok()?;
    let (path, name) = (wide(SETTINGS), wide(name));
    // SAFETY: the names end in zero, and the size is that of what is written on
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            PCWSTR(path.as_ptr()),
            PCWSTR(name.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            Some(held.as_mut_ptr().cast()),
            Some(&raw mut size),
        )
    };

    if status.is_err() {
        return None;
    }

    let end = held.iter().position(|letter| *letter == 0)?;

    (end > 0).then(|| String::from_utf16_lossy(&held[..end]))
}

/// The first of what was clicked, when it is in a disk.
fn first_of(items: &IShellItemArray) -> Option<String> {
    // SAFETY: the text the shell gives is copied and given back
    unsafe {
        let name = items.GetItemAt(0).ok()?.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path = name.to_string().ok();

        CoTaskMemFree(Some(name.0.cast()));
        path
    }
}

fn start(program: &str, path: &str) -> windows::core::Result<()> {
    // the root of a drive ends in the letter that would keep the quote after it
    let path = if path.ends_with('\\') { format!("{path}\\") } else { path.to_string() };
    let mut line = wide(&format!("\"{program}\" \"{path}\""));
    let program = wide(program);
    let mut size = 0;

    // SAFETY: the list is as long as the system asked, and what it points to outlives it
    unsafe {
        let _ = InitializeProcThreadAttributeList(None, 1, None, &raw mut size);
        let mut room = vec![0usize; size.div_ceil(size_of::<usize>())];
        let list = LPPROC_THREAD_ATTRIBUTE_LIST(room.as_mut_ptr().cast());

        InitializeProcThreadAttributeList(Some(list), 1, None, &raw mut size)?;

        let policy = OUTSIDE;

        UpdateProcThreadAttribute(
            list,
            0,
            APP_POLICY,
            Some((&raw const policy).cast()),
            size_of::<u32>(),
            None,
            None,
        )?;

        let mut about = STARTUPINFOEXW::default();
        let mut started = PROCESS_INFORMATION::default();

        about.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
        about.lpAttributeList = list;

        let made = CreateProcessW(
            PCWSTR(program.as_ptr()),
            Some(PWSTR(line.as_mut_ptr())),
            None,
            None,
            false,
            EXTENDED_STARTUPINFO_PRESENT,
            None,
            PCWSTR::null(),
            &raw const about.StartupInfo,
            &raw mut started,
        );

        DeleteProcThreadAttributeList(list);
        made?;
        let _ = CloseHandle(started.hThread);
        let _ = CloseHandle(started.hProcess);
    }

    Ok(())
}

#[implement(IExplorerCommand)]
struct Entry;

impl IExplorerCommand_Impl for Entry_Impl {
    fn GetTitle(&self, _items: windows::core::Ref<'_, IShellItemArray>) -> windows::core::Result<PWSTR> {
        let label = wide(&setting("Label").unwrap_or_else(|| "Open with Vektora".into()));

        // SAFETY: the text ends in zero; the shell frees the copy
        unsafe { SHStrDupW(PCWSTR(label.as_ptr())) }
    }

    fn GetIcon(&self, _items: windows::core::Ref<'_, IShellItemArray>) -> windows::core::Result<PWSTR> {
        let icon = wide(&format!("{},0", setting("Program").ok_or(E_NOTIMPL)?));

        // SAFETY: as above
        unsafe { SHStrDupW(PCWSTR(icon.as_ptr())) }
    }

    fn GetToolTip(&self, _items: windows::core::Ref<'_, IShellItemArray>) -> windows::core::Result<PWSTR> {
        Err(E_NOTIMPL.into())
    }

    fn GetCanonicalName(&self) -> windows::core::Result<GUID> {
        Ok(CLASS)
    }

    fn GetState(
        &self,
        _items: windows::core::Ref<'_, IShellItemArray>,
        _may_be_slow: BOOL,
    ) -> windows::core::Result<u32> {
        // a program that is gone has no entry
        let is_there =
            setting("Program").is_some_and(|program| std::path::Path::new(&program).is_file());

        Ok(if is_there { ECS_ENABLED.0 } else { ECS_HIDDEN.0 } as u32)
    }

    fn Invoke(
        &self,
        items: windows::core::Ref<'_, IShellItemArray>,
        _context: windows::core::Ref<'_, IBindCtx>,
    ) -> windows::core::Result<()> {
        let path = items.as_ref().and_then(first_of).ok_or(E_POINTER)?;

        start(&setting("Program").ok_or(E_NOTIMPL)?, &path)
    }

    fn GetFlags(&self) -> windows::core::Result<u32> {
        Ok(ECF_DEFAULT.0 as u32)
    }

    fn EnumSubCommands(&self) -> windows::core::Result<IEnumExplorerCommand> {
        Err(E_NOTIMPL.into())
    }
}

#[implement(IClassFactory)]
struct Factory;

impl IClassFactory_Impl for Factory_Impl {
    fn CreateInstance(
        &self,
        outer: windows::core::Ref<'_, IUnknown>,
        id: *const GUID,
        object: *mut *mut c_void,
    ) -> windows::core::Result<()> {
        if object.is_null() || id.is_null() {
            return Err(E_POINTER.into());
        }

        // SAFETY: both were just looked at; the caller owns what it is given
        unsafe {
            *object = std::ptr::null_mut();

            if outer.is_some() {
                return Err(CLASS_E_NOAGGREGATION.into());
            }

            IUnknown::from(Entry).query(id, object).ok()
        }
    }

    fn LockServer(&self, _lock: BOOL) -> windows::core::Result<()> {
        Ok(())
    }
}

/// What the system asks the library for: the factory of its one class.
///
/// # Safety
///
/// Called by the system, with places it can write in.
#[no_mangle]
pub unsafe extern "system" fn DllGetClassObject(
    class: *const GUID,
    id: *const GUID,
    object: *mut *mut c_void,
) -> HRESULT {
    if class.is_null() || id.is_null() || object.is_null() {
        return E_POINTER;
    }

    *object = std::ptr::null_mut();

    if *class != CLASS {
        return CLASS_E_CLASSNOTAVAILABLE;
    }

    IUnknown::from(Factory).query(id, object)
}

/// Its process ends by itself a while after its last use: until then it stays.
#[no_mangle]
pub extern "system" fn DllCanUnloadNow() -> HRESULT {
    let _ = S_OK;

    S_FALSE
}
