//! Images pasted into a terminal: a program in a terminal takes text, so the image is
//! kept as a file and what is pasted is its path. The files live in a folder of the
//! app among the caches of the person, which only they can read, and old ones are
//! dropped when the app starts.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime};

/// The most an image may weigh: a screenshot of a large screen is far under it.
pub const MAX_BYTES: usize = 25 * 1024 * 1024;

/// How long a pasted image is kept: what was pasted last week is of no use.
const KEPT_FOR: Duration = Duration::from_secs(7 * 24 * 60 * 60);

static NEXT: AtomicU32 = AtomicU32::new(1);

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum PasteError {
    #[error("what was pasted is not an image")]
    NotAnImage,
    #[error("the image is too large to paste")]
    TooLarge,
    #[error("the image could not be saved: {0}")]
    Io(String),
}

/// The folder the pasted images are kept in: among the caches of the person, not in
/// a temporary folder every account of the machine shares.
pub fn folder() -> PathBuf {
    dirs::cache_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("vektora")
        .join("paste")
}

/// The files copied in the file manager of the system: none when the clipboard holds
/// something else, or another program has it.
#[cfg(windows)]
pub fn copied_files() -> Vec<String> {
    use windows_sys::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, OpenClipboard,
    };

    /// The format of a list of files (`CF_HDROP`).
    const FILES: u32 = 15;

    // another program may be reading it for a moment
    let is_open = (0..5).any(|turn| {
        if turn > 0 {
            std::thread::sleep(Duration::from_millis(20));
        }

        unsafe { OpenClipboard(std::ptr::null_mut()) != 0 }
    });

    if !is_open {
        return Vec::new();
    }

    // the handle is of the clipboard: it is read before it is closed, and not freed
    let files = unsafe { listed_files(GetClipboardData(FILES)) };

    unsafe { CloseClipboard() };

    files
}

#[cfg(not(windows))]
pub fn copied_files() -> Vec<String> {
    Vec::new()
}

/// The paths a list of files of the system holds.
///
/// # Safety
/// `list` is null, or a list of files (`HDROP`) that lives while this runs.
#[cfg(windows)]
unsafe fn listed_files(list: *mut std::ffi::c_void) -> Vec<String> {
    use windows_sys::Win32::UI::Shell::DragQueryFileW;

    /// Asks how many there are, instead of for one of them.
    const COUNT: u32 = u32::MAX;

    if list.is_null() {
        return Vec::new();
    }

    (0..DragQueryFileW(list, COUNT, std::ptr::null_mut(), 0))
        .map(|place| {
            let length = DragQueryFileW(list, place, std::ptr::null_mut(), 0);
            let mut path = vec![0_u16; length as usize + 1];
            let read = DragQueryFileW(list, place, path.as_mut_ptr(), length + 1);

            String::from_utf16_lossy(&path[..read as usize])
        })
        .filter(|path| !path.is_empty())
        .collect()
}

/// Makes the folder, for the person alone where the system has such a thing, and
/// refuses one that is a link to somewhere else.
pub(crate) fn private_dir(dir: &Path) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();

    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;

        builder.mode(0o700);
    }
    builder.create(dir)?;

    if std::fs::symlink_metadata(dir)?.file_type().is_symlink() {
        return Err(std::io::Error::other("the folder is a link"));
    }

    Ok(())
}

/// Writes a file that is not there yet, for the person alone: a name that is taken,
/// or a link left under it, is refused.
pub(crate) fn write_new(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;

    let mut options = std::fs::OpenOptions::new();

    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;

        options.mode(0o600);
    }

    options.open(path)?.write_all(bytes)
}

/// The extension of an image, told by how its bytes begin: what the clipboard says
/// it is is not trusted.
pub fn kind_of(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, ..] => Some("png"),
        [0xFF, 0xD8, 0xFF, ..] => Some("jpg"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("webp"),
        _ => None,
    }
}

/// Keeps an image in `dir`, under a name of the app's own, and gives its path.
pub fn save(dir: &Path, bytes: &[u8]) -> Result<PathBuf, PasteError> {
    if bytes.len() > MAX_BYTES {
        return Err(PasteError::TooLarge);
    }

    let kind = kind_of(bytes).ok_or(PasteError::NotAnImage)?;
    let io = |error: std::io::Error| PasteError::Io(error.to_string());

    private_dir(dir).map_err(io)?;

    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let path = dir.join(format!(
        "paste-{stamp}-{}.{kind}",
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));

    write_new(&path, bytes).map_err(io)?;

    Ok(path)
}

/// Drops the images of `dir` that were pasted long ago. Only files the app names as
/// its own are touched.
pub fn clean(dir: &Path) {
    clean_older(dir, KEPT_FOR);
}

/// What is kept of what was pasted: how many images, and what they weigh together.
#[derive(Debug, Default, PartialEq, serde::Serialize)]
pub struct Kept {
    pub bytes: u64,
    pub count: u32,
}

/// Counts the images kept in `dir`: only the files the app names as its own.
pub fn kept(dir: &Path) -> Kept {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Kept::default();
    };

    entries
        .flatten()
        .filter(|entry| entry.file_name().to_string_lossy().starts_with("paste-"))
        .fold(Kept::default(), |kept, entry| Kept {
            bytes: kept.bytes + entry.metadata().map(|metadata| metadata.len()).unwrap_or(0),
            count: kept.count + 1,
        })
}

/// Drops every image kept in `dir`, however recent, when the person asks for it.
pub fn clear(dir: &Path) {
    clean_older(dir, Duration::ZERO);
}

fn clean_older(dir: &Path, kept_for: Duration) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();

    for entry in entries.flatten() {
        let is_own = entry.file_name().to_string_lossy().starts_with("paste-");
        let is_old = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age >= kept_for);

        if is_own && is_old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn the_files_of_the_file_manager_are_read_with_their_accents() {
        use windows_sys::Win32::Foundation::GlobalFree;
        use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GHND};

        // a list as the system makes it: where the names start, a point, two flags (the
        // last one, wide letters), and the names, each ended, with one more end after all
        let mut bytes: Vec<u8> = Vec::new();

        for field in [20_u32, 0, 0, 0, 1] {
            bytes.extend(field.to_le_bytes());
        }
        for letter in "C:\\Ficha Clínica\\a.png\0C:\\b.txt\0\0".encode_utf16() {
            bytes.extend(letter.to_le_bytes());
        }

        let read = unsafe {
            let list = GlobalAlloc(GHND, bytes.len());
            let place = GlobalLock(list).cast::<u8>();

            std::ptr::copy_nonoverlapping(bytes.as_ptr(), place, bytes.len());
            GlobalUnlock(list);

            let read = listed_files(list);

            GlobalFree(list);
            read
        };

        assert_eq!(read, ["C:\\Ficha Clínica\\a.png", "C:\\b.txt"]);
        assert!(unsafe { listed_files(std::ptr::null_mut()) }.is_empty());
    }

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];

    #[test]
    fn an_image_is_told_by_its_bytes() {
        assert_eq!(kind_of(PNG), Some("png"));
        assert_eq!(kind_of(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("jpg"));
        assert_eq!(kind_of(b"GIF89a.."), Some("gif"));
        assert_eq!(kind_of(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        // a script, whatever it is said to be, is no image
        assert_eq!(kind_of(b"#!/bin/sh\nrm -rf ~"), None);
        assert_eq!(kind_of(b"<svg onload=..>"), None);
        assert_eq!(kind_of(&[]), None);
    }

    #[test]
    fn an_image_is_kept_under_a_name_of_the_app() {
        let dir = tempfile::tempdir().expect("a folder");
        let first = save(dir.path(), PNG).expect("saved");
        let second = save(dir.path(), PNG).expect("saved");
        let name = first.file_name().expect("a name").to_string_lossy().to_string();

        assert!(name.starts_with("paste-") && name.ends_with(".png"), "{name}");
        assert_eq!(first.parent(), Some(dir.path()));
        assert_ne!(first, second);
        assert_eq!(std::fs::read(&first).expect("read"), PNG);
    }

    #[test]
    fn a_name_that_is_taken_is_never_written_over() {
        let dir = tempfile::tempdir().expect("a folder");
        let taken = dir.path().join("paste-taken.png");

        std::fs::write(&taken, "mine").expect("written");

        assert!(write_new(&taken, PNG).is_err());
        assert_eq!(std::fs::read(&taken).expect("read"), b"mine");
        // the images are kept with the person's own files, not in a shared folder
        assert!(!folder().starts_with(std::env::temp_dir()) || dirs::cache_dir().is_none());
    }

    #[test]
    fn what_is_no_image_or_too_large_is_not_kept() {
        let dir = tempfile::tempdir().expect("a folder");
        let mut large = PNG.to_vec();

        large.resize(MAX_BYTES + 1, 0);

        assert_eq!(save(dir.path(), b"just text"), Err(PasteError::NotAnImage));
        assert_eq!(save(dir.path(), &large), Err(PasteError::TooLarge));
        assert_eq!(std::fs::read_dir(dir.path()).expect("list").count(), 0);
    }

    #[test]
    fn what_is_kept_is_counted_and_dropped_when_asked() {
        let dir = tempfile::tempdir().expect("a folder");
        let other = dir.path().join("notes.txt");

        save(dir.path(), PNG).expect("saved");
        save(dir.path(), PNG).expect("saved");
        std::fs::write(&other, "mine").expect("written");

        assert_eq!(kept(dir.path()), Kept { bytes: 2 * PNG.len() as u64, count: 2 });

        clear(dir.path());

        assert_eq!(kept(dir.path()), Kept::default());
        assert!(other.exists());
        // a folder that is not there keeps nothing
        assert_eq!(kept(&dir.path().join("none")), Kept::default());
    }

    #[test]
    fn old_images_are_dropped_and_nothing_else() {
        let dir = tempfile::tempdir().expect("a folder");
        let pasted = save(dir.path(), PNG).expect("saved");
        let other = dir.path().join("notes.txt");

        std::fs::write(&other, "mine").expect("written");
        // kept while it is recent
        clean(dir.path());
        assert!(pasted.exists());
        // dropped once it is as old as what is kept, and only what the app named
        clean_older(dir.path(), Duration::ZERO);
        assert!(!pasted.exists());
        assert!(other.exists());
    }
}
