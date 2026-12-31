//! The files of a folder, for the tree of the interface and what it opens.
//!
//! Folders are read one level at a time, as the person unfolds them. A file is read
//! as text up to a limit, written whole and at once, and removed only to the recycle
//! bin. Nothing here goes to a folder on another machine: the folder of a terminal is
//! told by what the terminal prints (`git::is_network`).

use std::collections::VecDeque;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

/// How much of a file is looked at to tell text from anything else.
const SNIFF: usize = 8 * 1024;

/// The folders a search for files does not go into: what tools make, not the person.
const SKIPPED: [&str; 8] = [
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".venv",
    "__pycache__",
    ".next",
];

/// The images the interface can show, by extension, and how each is called. A PDF
/// is among them: it is handed over the same way, to the reader of the web view.
const IMAGES: [(&str, &str); 10] = [
    ("pdf", "application/pdf"),
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("svg", "image/svg+xml"),
    ("bmp", "image/bmp"),
    ("ico", "image/x-icon"),
    ("avif", "image/avif"),
];

/// A file or a folder of a folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    /// Where it is, whole, with `/` between its parts.
    pub path: String,
    /// `dir` or `file`. A link is what it points to.
    pub kind: String,
    /// Its size in bytes; nothing for a folder.
    pub size: u64,
    /// Whether the system keeps it out of sight: a name that starts with a dot, or
    /// the hidden attribute on Windows.
    pub hidden: bool,
    /// When it was last written, in milliseconds since 1970; 0 when it is not known.
    pub modified: u64,
}

/// What a file holds, as text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileText {
    /// Empty when the file is not text.
    pub text: String,
    /// The size of the whole file in bytes.
    pub size: u64,
    /// Whether the file is something else than text.
    pub binary: bool,
    /// Whether the text is only a part of the file: its start, or its end.
    pub truncated: bool,
    /// Whether that part is its end.
    pub from_end: bool,
    /// What tells this version of the file from another: who saves over it gives it back,
    /// and is told when the file is not that one any more.
    pub stamp: String,
    /// How its text was written when it is not UTF-8 (`utf-16`, `windows-1252`): it
    /// is read to be seen, and not written back, which would make it another file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub encoding: Option<&'static str>,
}

/// What tells a version of a file from another: when it was written, and its length.
/// Empty for a file that is not there.
pub fn stamp(path: &Path) -> String {
    let Ok(meta) = fs::metadata(path) else {
        return String::new();
    };
    let written = meta
        .modified()
        .ok()
        .and_then(|at| at.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |since| since.as_nanos());

    format!("{written:x}-{:x}", meta.len())
}

fn slashed(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Refuses a folder on another machine.
fn local(path: &Path) -> Result<(), String> {
    if crate::git::is_network(path) {
        return Err(format!(
            "{} is on another machine: files are not read there",
            path.display()
        ));
    }

    Ok(())
}

fn failed(what: &str, path: &Path, error: &std::io::Error) -> crate::error::AppError {
    format!("could not {what} {}: {error}", path.display()).into()
}

#[cfg(windows)]
fn has_hidden_attribute(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;

    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;

    meta.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0
}

#[cfg(not(windows))]
fn has_hidden_attribute(_meta: &fs::Metadata) -> bool {
    false
}

/// What a folder holds, one level: its folders first, then its files, each by name
/// whatever its case. What cannot be read is left out.
pub fn list(dir: &Path) -> Result<Vec<FileEntry>, String> {
    local(dir)?;

    let entries = fs::read_dir(dir).map_err(|error| failed("read", dir, &error))?;
    let mut found: Vec<FileEntry> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            // what the folder itself says of it: nothing is opened for a plain file
            let own = entry.metadata().ok()?;
            // a link is told by what it points to; one that points nowhere is skipped,
            // and so is one that leads to another machine: looking at it would hand
            // that machine the login of the person
            let meta = if own.file_type().is_symlink() {
                if crate::git::leads_to_network(&path) {
                    return None;
                }

                fs::metadata(&path).ok()?
            } else {
                own.clone()
            };
            let name = entry.file_name().to_string_lossy().to_string();

            Some(FileEntry {
                hidden: name.starts_with('.') || has_hidden_attribute(&own),
                kind: if meta.is_dir() { "dir" } else { "file" }.into(),
                size: if meta.is_dir() { 0 } else { meta.len() },
                modified: meta
                    .modified()
                    .ok()
                    .and_then(|at| at.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |since| since.as_millis() as u64),
                path: slashed(&path),
                name,
            })
        })
        .collect();

    found.sort_by(|one, other| {
        (other.kind == "dir")
            .cmp(&(one.kind == "dir"))
            .then_with(|| one.name.to_lowercase().cmp(&other.name.to_lowercase()))
            .then_with(|| one.name.cmp(&other.name))
    });

    Ok(found)
}

/// The text of a file, up to a limit. A file that is not text is said to be binary
/// and none of it is given; one over the limit gives its start, cut between two
/// characters.
pub fn read(path: &Path, max_bytes: usize) -> Result<FileText, crate::error::AppError> {
    local(path)?;

    let meta = fs::metadata(path).map_err(|error| failed("read", path, &error))?;

    if meta.is_dir() {
        return Err(crate::error::AppError::new(
            "files.is_folder",
            format!("{} is a folder", path.display()),
        )
        .with("name", path.display().to_string()));
    }

    let size = meta.len();
    let mut bytes = Vec::new();

    fs::File::open(path)
        .map_err(|error| failed("read", path, &error))?
        .take(max_bytes as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| failed("read", path, &error))?;

    let truncated = size > bytes.len() as u64;
    let binary = || FileText {
        text: String::new(),
        size,
        binary: true,
        truncated: false,
        from_end: false,
        stamp: stamp(path),
        encoding: None,
    };

    let other = |text: String, encoding| FileText {
        text,
        size,
        binary: false,
        truncated,
        from_end: false,
        stamp: stamp(path),
        encoding: Some(encoding),
    };

    // two bytes a letter, as Windows writes some of its files: told by its mark, before
    // its zeros make it look like something that is not text
    if let Some(text) = utf16(&bytes) {
        return Ok(other(text, "utf-16"));
    }

    if bytes[..bytes.len().min(SNIFF)].contains(&0) {
        return Ok(binary());
    }

    let valid = match std::str::from_utf8(&bytes) {
        Ok(_) => bytes.len(),
        // the limit fell inside a character: the text ends before it
        Err(error) if truncated && error.error_len().is_none() => error.valid_up_to(),
        // not UTF-8, and with no zeros: a text of before it, one byte a letter
        Err(_) => return Ok(other(windows_1252(&bytes), "windows-1252")),
    };

    bytes.truncate(valid);

    let text = String::from_utf8(bytes).map_err(|error| error.to_string())?;
    // the mark some editors put before the text is not of it
    let text = text
        .strip_prefix('\u{feff}')
        .map(str::to_string)
        .unwrap_or(text);

    Ok(FileText {
        text,
        size,
        binary: false,
        truncated,
        from_end: false,
        stamp: stamp(path),
        encoding: None,
    })
}

/// Whether a file is a log, also one that was put aside (`app.log.1`): what a person
/// looks for in it is at its end.
pub fn is_log(path: &Path) -> bool {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();

    name.ends_with(".log")
        || name.rsplit_once(".log").is_some_and(|(_, rest)| {
            rest.starts_with(['.', '-']) && rest[1..].starts_with(|c: char| c.is_ascii_digit())
        })
}

/// Reads the end of a file that is longer than the limit, from the start of a line; one
/// that is not is read whole.
pub fn read_end(path: &Path, max_bytes: usize) -> Result<FileText, crate::error::AppError> {
    use std::io::{Seek, SeekFrom};

    local(path)?;

    let size = fs::metadata(path)
        .map_err(|error| failed("read", path, &error))?
        .len();

    if size <= max_bytes as u64 {
        return read(path, max_bytes);
    }

    let mut bytes = Vec::with_capacity(max_bytes);
    let mut file = fs::File::open(path).map_err(|error| failed("read", path, &error))?;

    file.seek(SeekFrom::Start(size - max_bytes as u64))
        .and_then(|_| file.take(max_bytes as u64).read_to_end(&mut bytes))
        .map_err(|error| failed("read", path, &error))?;

    let start = bytes
        .iter()
        .position(|byte| *byte == b'\n')
        .map_or(0, |at| at + 1);

    // a program may be writing a letter right now: what is not one yet is left out
    let text = String::from_utf8_lossy(&bytes[start..]).into_owned();

    // it is not text: said the way the start says it
    if bytes[..bytes.len().min(SNIFF)].contains(&0) {
        return read(path, max_bytes);
    }

    Ok(FileText {
        text,
        size,
        binary: false,
        truncated: true,
        from_end: true,
        stamp: stamp(path),
        encoding: None,
    })
}

pub(crate) fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);

    for chunk in bytes.chunks(3) {
        let group = u32::from(chunk[0]) << 16
            | u32::from(*chunk.get(1).unwrap_or(&0)) << 8
            | u32::from(*chunk.get(2).unwrap_or(&0));
        let letter = |shift: u32| LETTERS[((group >> shift) & 63) as usize] as char;

        out.push(letter(18));
        out.push(letter(12));
        out.push(if chunk.len() > 1 { letter(6) } else { '=' });
        out.push(if chunk.len() > 2 { letter(0) } else { '=' });
    }

    out
}

/// An image as a data URL, for the interface to show without reaching for the file.
pub fn read_image(path: &Path, max_bytes: u64) -> Result<String, String> {
    local(path)?;

    let extension = path
        .extension()
        .map(|extension| extension.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let mime = IMAGES
        .iter()
        .find(|(known, _)| *known == extension)
        .map(|(_, mime)| *mime)
        .ok_or_else(|| crate::error::AppError::new(
            "files.not_image",
            format!("{} is not an image the app shows", path.display()),
        )
        .with("name", path.display().to_string()))?;
    let size = fs::metadata(path)
        .map_err(|error| failed("read", path, &error))?
        .len();

    if size > max_bytes {
        return Err(format!(
            "{} is too big to show ({size} bytes)",
            path.display()
        ));
    }

    let bytes = fs::read(path).map_err(|error| failed("read", path, &error))?;

    Ok(format!("data:{mime};base64,{}", base64(&bytes)))
}

/// The text of bytes that start with the mark of UTF-16, either way round; nothing
/// for bytes that do not.
fn utf16(bytes: &[u8]) -> Option<String> {
    let read: fn([u8; 2]) -> u16 = match bytes.get(..2)? {
        [0xFF, 0xFE] => u16::from_le_bytes,
        [0xFE, 0xFF] => u16::from_be_bytes,
        _ => return None,
    };
    let units = bytes[2..].as_chunks::<2>().0.iter().map(|pair| read(*pair));

    Some(char::decode_utf16(units).map(|unit| unit.unwrap_or('\u{fffd}')).collect())
}

/// The letters Windows-1252 has where Latin-1 has controls (0x80 to 0x9F).
const WINDOWS_1252: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}',
    '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

/// The text of bytes written one a letter, as Windows did in the west before UTF-8.
fn windows_1252(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|byte| match byte {
            0x80..=0x9F => WINDOWS_1252[usize::from(byte - 0x80)],
            _ => char::from(*byte),
        })
        .collect()
}

/// Whether a file starts with the mark of UTF-8 some editors write.
fn has_mark(path: &Path) -> bool {
    let mut start = [0_u8; 3];

    fs::File::open(path)
        .and_then(|mut file| file.read_exact(&mut start))
        .is_ok_and(|()| start == [0xEF, 0xBB, 0xBF])
}

/// Writes a file whole: beside it first, then in its place, so that a file is never
/// left half written.
pub fn write(path: &Path, text: &str) -> Result<(), crate::error::AppError> {
    local(path)?;

    // a link is written where it leads: put in its place, the file would no longer
    // be the one the link was made for
    let is_link = fs::symlink_metadata(path).is_ok_and(|about| about.file_type().is_symlink());
    let target = if is_link {
        if crate::git::leads_to_network(path) {
            return Err(crate::error::AppError::new(
                "files.network",
                format!("{} leads to another machine", path.display()),
            )
            .with("name", path.display().to_string()));
        }

        fs::canonicalize(path).map_err(|error| failed("write", path, &error))?
    } else {
        path.to_path_buf()
    };
    let path = target.as_path();
    // the mark some editors put before the text is taken off when it is read: a file
    // that had it keeps it
    let marked;
    let text = if has_mark(path) && !text.starts_with('\u{feff}') {
        marked = format!("{}{text}", '\u{feff}');
        marked.as_str()
    } else {
        text
    };

    if path.is_dir() {
        return Err(crate::error::AppError::new(
            "files.is_folder",
            format!("{} is a folder", path.display()),
        )
        .with("name", path.display().to_string()));
    }

    let parent = path
        .parent()
        .filter(|parent| parent.is_dir())
        .ok_or_else(|| crate::error::AppError::new(
            "files.no_folder",
            format!("the folder of {} does not exist", path.display()),
        )
        .with("name", path.display().to_string()))?;
    let name = path
        .file_name()
        .ok_or_else(|| crate::error::AppError::new(
            "files.bad_name",
            format!("{} names no file", path.display()),
        )
        .with("name", path.display().to_string()))?
        .to_string_lossy();
    // a name no one can have put there first: the draft is made anew or not at all
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_nanos());
    let temp = parent.join(format!(".{name}.vektora-{}-{stamp:x}.tmp", std::process::id()));
    let put = || -> std::io::Result<()> {
        let mut options = fs::OpenOptions::new();

        options.write(true).create_new(true);
        // only the person reads the draft, whatever the folder lets others do
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;

            options.mode(0o600);
        }

        let mut file = options.open(&temp)?;

        file.write_all(text.as_bytes())?;
        // the file keeps who may read it: a private one stays private
        if let Ok(known) = fs::metadata(path) {
            file.set_permissions(known.permissions())?;
        }
        file.sync_all()?;
        drop(file);

        fs::rename(&temp, path)
    };

    put().map_err(|error| {
        let _ = fs::remove_file(&temp);

        failed("write", path, &error)
    })
}

/// The name of a file or folder, when it is one the system takes. It is read from
/// the path as it is written: `a/.` and `a/..` name nothing new.
fn new_name(path: &Path) -> Result<String, crate::error::AppError> {
    let whole = path.to_string_lossy();
    let name = whole.rsplit(['/', '\\']).next().unwrap_or_default();
    let is_refused = name.trim().is_empty()
        || name == "."
        || name == ".."
        || name
            .chars()
            .any(|letter| letter.is_control() || "<>:\"|?*".contains(letter));

    if is_refused {
        return Err(crate::error::AppError::new(
            "files.bad_name",
            format!("{name:?} is not a name for a file"),
        )
        .with("name", name.to_string()));
    }

    Ok(name.to_string())
}

fn parent_of(path: &Path) -> Result<&Path, crate::error::AppError> {
    path.parent()
        .filter(|parent| parent.is_dir())
        .ok_or_else(|| crate::error::AppError::new(
            "files.no_folder",
            format!("the folder of {} does not exist", path.display()),
        )
        .with("name", path.display().to_string()))
}

/// Makes an empty file, or a folder. What is already there is left alone.
pub fn create(path: &Path, is_dir: bool) -> Result<(), crate::error::AppError> {
    local(path)?;
    new_name(path)?;
    parent_of(path)?;

    if fs::symlink_metadata(path).is_ok() {
        return Err(crate::error::AppError::new(
            "files.exists",
            format!("{} already exists", path.display()),
        )
        .with("name", path.display().to_string()));
    }

    if is_dir {
        fs::create_dir(path).map_err(|error| failed("create", path, &error))
    } else {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map(|_| ())
            .map_err(|error| failed("create", path, &error))
    }
}

/// Renames or moves a file or a folder. What is already at the new place is left
/// alone; the same name in another case is the same file, renamed.
pub fn rename(from: &Path, to: &Path) -> Result<(), crate::error::AppError> {
    local(from)?;
    local(to)?;
    new_name(to)?;
    parent_of(to)?;

    if fs::symlink_metadata(from).is_err() {
        return Err(crate::error::AppError::new(
            "files.missing",
            format!("{} does not exist", from.display()),
        )
        .with("name", from.display().to_string()));
    }

    let is_same_but_case = from != to && slashed(from).to_lowercase() == slashed(to).to_lowercase();

    if fs::symlink_metadata(to).is_ok() && !is_same_but_case {
        return Err(crate::error::AppError::new(
            "files.exists",
            format!("{} already exists", to.display()),
        )
        .with("name", to.display().to_string()));
    }

    fs::rename(from, to).map_err(|error| failed("rename", from, &error))
}

/// Copies what a folder holds, and what is under it. A link is left out: what it leads to
/// is somewhere else, and may be the folder itself. Gives how many were.
fn copy_all(from: &Path, to: &Path) -> std::io::Result<u32> {
    if !from.is_dir() {
        return fs::copy(from, to).map(|_| 0);
    }

    let mut links = 0;

    fs::create_dir(to)?;

    for entry in fs::read_dir(from)? {
        let entry = entry?;

        if entry.file_type()?.is_symlink() {
            links += 1;
        } else {
            links += copy_all(&entry.path(), &to.join(entry.file_name()))?;
        }
    }

    Ok(links)
}

/// Puts a file or a folder at a new place: moved there, or copied. What is there already
/// is left alone unless it is to be replaced, and then it goes to the recycle bin once the
/// new one is whole. Gives how many links were left out of the copy.
pub fn put(from: &Path, to: &Path, moves: bool, replaces: bool) -> Result<u32, crate::error::AppError> {
    local(from)?;
    local(to)?;

    let name = new_name(to)?;
    let real = |path: &Path| fs::canonicalize(path).map_err(|error| failed("find", path, &error));
    let source = real(from)?;
    let folder = real(parent_of(to)?)?;
    let goal = folder.join(&name);
    let there = fs::symlink_metadata(&goal).is_ok();

    if folder.starts_with(&source) {
        return Err(crate::error::AppError::new(
            "files.into_itself",
            format!("{} cannot go into itself", from.display()),
        )
        .with("name", from.display().to_string()));
    }

    if there {
        // with what holds it out of the way, there would be nothing left to put
        if source.starts_with(fs::canonicalize(&goal).unwrap_or_else(|_| goal.clone())) {
            return Err(crate::error::AppError::new(
                "files.exists",
                format!("{} is there already", from.display()),
            )
            .with("name", from.display().to_string()));
        }
        if !replaces {
            return Err(crate::error::AppError::new(
                "files.exists",
                format!("{} already exists", to.display()),
            )
            .with("name", to.display().to_string()));
        }
    }

    if moves {
        if there {
            trash(to)?;
        }

        return fs::rename(from, to)
            .map(|()| 0)
            .map_err(|error| failed("move", from, &error));
    }

    let draft = folder.join(format!(".{name}.vektora-{}", std::process::id()));
    let undo = |error: crate::error::AppError| {
        let _ = if draft.is_dir() {
            fs::remove_dir_all(&draft)
        } else {
            fs::remove_file(&draft)
        };

        error
    };

    if fs::symlink_metadata(&draft).is_ok() {
        return Err(crate::error::AppError::new(
            "files.busy",
            format!("{} is being copied", from.display()),
        )
        .with("name", from.display().to_string()));
    }

    let links = copy_all(&source, &draft).map_err(|error| undo(failed("copy", from, &error)))?;

    if there {
        trash(to).map_err(undo)?;
    }

    fs::rename(&draft, &goal).map_err(|error| undo(failed("copy", from, &error)))?;

    Ok(links)
}

/// Sends a file or a folder to the recycle bin. Nothing is ever deleted outright.
pub fn trash(path: &Path) -> Result<(), crate::error::AppError> {
    local(path)?;

    if fs::symlink_metadata(path).is_err() {
        return Err(crate::error::AppError::new(
            "files.missing",
            format!("{} does not exist", path.display()),
        )
        .with("name", path.display().to_string()));
    }

    ::trash::delete(path).map_err(|error| {
        format!(
            "could not send {} to the recycle bin: {error}",
            path.display()
        )
        .into()
    })
}

/// Shows a file in the file manager of the system.
pub fn reveal(path: &Path) -> Result<(), crate::error::AppError> {
    local(path)?;

    if fs::symlink_metadata(path).is_err() {
        return Err(crate::error::AppError::new(
            "files.missing",
            format!("{} does not exist", path.display()),
        )
        .with("name", path.display().to_string()));
    }

    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;

        let mut command = Command::new("explorer");

        // a folder is opened; a file is shown chosen in its own
        let how = if path.is_dir() { "" } else { "/select," };

        // explorer reads its own command line: the path goes whole, with its `\`
        command.raw_arg(format!(
            "{how}\"{}\"",
            path.to_string_lossy().replace('/', "\\")
        ));
        // no console window flashes next to the app
        command.creation_flags(0x0800_0000);

        command
    };

    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");

        if !path.is_dir() {
            command.arg("-R");
        }
        command.arg(path);

        command
    };

    #[cfg(all(not(windows), not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");

        command.arg(if path.is_dir() {
            path
        } else {
            path.parent().unwrap_or(path)
        });

        command
    };

    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| crate::error::AppError::new(
            "files.no_show",
            format!("could not show {}: {error}", path.display()),
        )
        .with("name", path.display().to_string()))
}

/// Opens a file with the program the system opens it with. Who calls says which files
/// may be: a program would be run.
pub fn launch(path: &Path) -> Result<(), crate::error::AppError> {
    local(path)?;

    if !path.is_file() {
        return Err(crate::error::AppError::new(
            "files.missing",
            format!("{} does not exist", path.display()),
        )
        .with("name", path.display().to_string()));
    }

    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;

        // no shell reads the path: it is handed over as it is
        let mut command = Command::new("rundll32.exe");

        command
            .arg("url.dll,FileProtocolHandler")
            .arg(path.to_string_lossy().replace('/', "\\"))
            .creation_flags(0x0800_0000);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");

        command.arg(path);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");

        command.arg(path);
        command
    };

    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| crate::error::AppError::new(
            "files.no_open",
            format!("could not open {}: {error}", path.display()),
        )
        .with("name", path.display().to_string()))
}

/// Every file under a folder, as its path from it with `/`, the nearest first. It
/// leaves out what tools make and hidden folders, follows no link to a folder, and
/// stops at a number of files.
pub fn walk(root: &Path, limit: usize) -> Result<Vec<String>, crate::error::AppError> {
    local(root)?;

    if !root.is_dir() {
        return Err(crate::error::AppError::new(
            "files.not_folder",
            format!("{} is not a folder", root.display()),
        )
        .with("name", root.display().to_string()));
    }

    let mut found = Vec::new();
    let mut folders: VecDeque<PathBuf> = VecDeque::from([root.to_path_buf()]);

    while let Some(folder) = folders.pop_front() {
        let Ok(entries) = fs::read_dir(&folder) else {
            continue;
        };
        let mut entries: Vec<_> = entries.flatten().collect();

        entries.sort_by_key(|entry| entry.file_name().to_string_lossy().to_lowercase());

        let mut inner = Vec::new();

        for entry in entries {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let Ok(kind) = entry.file_type() else {
                continue;
            };

            if kind.is_dir() {
                if !name.starts_with('.') && !SKIPPED.contains(&name.as_str()) {
                    inner.push(path);
                }

                continue;
            }

            // a link to a file is a file; a link to a folder is not gone into
            if kind.is_symlink() && !fs::metadata(&path).is_ok_and(|meta| meta.is_file()) {
                continue;
            }

            if found.len() >= limit {
                return Ok(found);
            }

            if let Ok(relative) = path.strip_prefix(root) {
                found.push(slashed(relative));
            }
        }

        folders.extend(inner);
    }

    Ok(found)
}

/// What a picture is written as: an SVG as its text, a PNG from its base64. Nothing else
/// is written by what asks for one.
pub fn picture_bytes(kind: &str, data: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;

    let wrong = || "that is not a picture".to_string();

    match kind {
        "svg" if data.trim_start().starts_with("<svg") => Ok(data.as_bytes().to_vec()),
        "png" => base64::engine::general_purpose::STANDARD
            .decode(data)
            .ok()
            .filter(|bytes| bytes.starts_with(b"\x89PNG\r\n\x1a\n"))
            .ok_or_else(wrong),
        _ => Err(wrong()),
    }
}

#[cfg(test)]
mod tests {
    use tempfile::TempDir;

    use super::*;

    #[test]
    fn only_a_picture_is_written_as_one() {
        assert_eq!(picture_bytes("svg", "<svg/>"), Ok(b"<svg/>".to_vec()));
        assert_eq!(
            picture_bytes("png", "iVBORw0KGgo="),
            Ok(b"\x89PNG\r\n\x1a\n".to_vec())
        );
        assert!(picture_bytes("svg", "@echo off").is_err());
        assert!(picture_bytes("png", "QGVjaG8gb2Zm").is_err());
        assert!(picture_bytes("exe", "<svg/>").is_err());
    }

    #[test]
    fn what_cannot_be_done_says_which_trouble_it_is_and_with_what() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.md");

        fs::write(&path, "x").unwrap();

        let taken = create(&path, false).unwrap_err();

        assert_eq!(taken.code, "files.exists");
        assert_eq!(taken.args["name"], path.display().to_string());
        assert!(taken.detail.ends_with("already exists"), "{}", taken.detail);

        let gone = rename(&dir.path().join("none.md"), &dir.path().join("b.md")).unwrap_err();

        assert_eq!(gone.code, "files.missing");
        assert_eq!(read(dir.path(), 100).unwrap_err().code, "files.is_folder");
    }

    #[test]
    fn a_long_log_shows_its_end_from_the_start_of_a_line() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.log.1");
        let lines: String = (0..200).map(|line| format!("line {line} ñ\n")).collect();

        fs::write(&path, &lines).unwrap();

        let end = read_end(&path, 100).unwrap();

        assert!(end.truncated && end.from_end);
        assert!(end.text.starts_with("line "), "{:?}", end.text);
        assert!(end.text.ends_with("line 199 ñ\n"));

        let whole = read_end(&path, lines.len()).unwrap();

        assert!(!whole.truncated && !whole.from_end);
        assert_eq!(whole.text, lines);
    }

    #[test]
    fn a_log_is_known_by_its_name() {
        for name in ["app.log", "APP.LOG", "app.log.1", "app.log-20261225"] {
            assert!(is_log(Path::new(name)), "{name}");
        }
        for name in ["catalog", "app.logo", "log.txt", "app.log.txt"] {
            assert!(!is_log(Path::new(name)), "{name}");
        }
    }

    const NETWORK: &str = r"\\evil\share\x";

    fn put_file(dir: &Path, path: &str, bytes: &[u8]) -> PathBuf {
        let file = dir.join(path);

        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, bytes).unwrap();

        file
    }

    #[test]
    fn a_folder_lists_its_folders_first_then_its_files_by_name() {
        let dir = TempDir::new().unwrap();

        put_file(dir.path(), "zeta.txt", b"12345");
        put_file(dir.path(), "Alpha.txt", b"");
        put_file(dir.path(), "beta.txt", b"");
        put_file(dir.path(), ".env", b"");
        put_file(dir.path(), "src/main.rs", b"");
        put_file(dir.path(), "Docs/readme.md", b"");

        let entries = list(dir.path()).unwrap();
        let names: Vec<&str> = entries.iter().map(|entry| entry.name.as_str()).collect();

        assert_eq!(
            names,
            ["Docs", "src", ".env", "Alpha.txt", "beta.txt", "zeta.txt"]
        );
        assert_eq!(entries[0].kind, "dir");
        assert_eq!(entries[0].size, 0);
        assert_eq!(entries[5].kind, "file");
        assert_eq!(entries[5].size, 5);
        // written a moment ago, in milliseconds
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;

        assert!(entries.iter().all(|entry| {
            entry.modified <= now + 2_000 && entry.modified + 120_000 > now
        }));
        assert!(entries[2].hidden);
        assert!(!entries[3].hidden);
        // one level, and whole paths with `/`
        assert!(entries[1].path.ends_with("/src"));
        assert!(!entries[1].path.contains('\\'));
        assert!(list(&dir.path().join("none")).is_err());
    }

    #[test]
    fn a_file_is_read_as_text_up_to_a_limit() {
        let dir = TempDir::new().unwrap();
        let file = put_file(dir.path(), "a.txt", "héllo wörld".as_bytes());

        let whole = read(&file, 1024).unwrap();

        assert_eq!(whole.text, "héllo wörld");
        assert_eq!(whole.size, 13);
        assert!(!whole.binary && !whole.truncated);

        // the limit falls inside `é` (bytes 1 and 2): the text ends before it
        let cut = read(&file, 2).unwrap();

        assert_eq!(cut.text, "h");
        assert!(cut.truncated && !cut.binary);
        assert_eq!(cut.size, 13);

        assert!(read(dir.path(), 10).is_err());
        assert!(read(&dir.path().join("none.txt"), 10).is_err());
    }

    #[test]
    fn the_mark_before_a_text_is_dropped_and_what_is_not_text_is_said_so() {
        let dir = TempDir::new().unwrap();
        let marked = put_file(dir.path(), "bom.txt", b"\xEF\xBB\xBFhi");
        let zeros = put_file(dir.path(), "a.bin", b"ab\0cd");
        let latin = put_file(dir.path(), "latin.txt", b"caf\xE9 au lait");
        let empty = put_file(dir.path(), "empty.txt", b"");

        assert_eq!(read(&marked, 100).unwrap().text, "hi");

        let told = read(&zeros, 100).unwrap();

        assert!(told.binary && told.text.is_empty() && !told.truncated);
        // a text of before UTF-8 is read as what it is, and says so
        assert_eq!(read(&latin, 100).unwrap().text, "café au lait");

        // and so is its start, when the limit cuts it
        assert_eq!(read(&latin, 6).unwrap().text, "café a");
        assert!(read(&latin, 6).unwrap().truncated);
        assert_eq!(read(&empty, 100).unwrap().text, "");
        assert!(!read(&empty, 100).unwrap().binary);
    }

    #[test]
    fn an_image_is_given_as_a_data_url() {
        let dir = TempDir::new().unwrap();
        let image = put_file(dir.path(), "dot.PNG", b"\x89PNG!");
        let text = put_file(dir.path(), "notes.txt", b"hi");

        assert_eq!(
            read_image(&image, 100).unwrap(),
            "data:image/png;base64,iVBORyE="
        );
        assert!(read_image(&image, 4).is_err());
        assert!(read_image(&text, 100).is_err());
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn a_file_is_written_whole_and_leaves_nothing_beside_it() {
        let dir = TempDir::new().unwrap();
        let file = put_file(dir.path(), "a.txt", b"old");

        write(&file, "new text\n").unwrap();
        write(&dir.path().join("made.txt"), "made").unwrap();

        assert_eq!(fs::read_to_string(&file).unwrap(), "new text\n");
        assert_eq!(
            fs::read_to_string(dir.path().join("made.txt")).unwrap(),
            "made"
        );

        let names: Vec<String> = list(dir.path())
            .unwrap()
            .into_iter()
            .map(|entry| entry.name)
            .collect();

        assert_eq!(names, ["a.txt", "made.txt"]);

        // a folder is not written over, and no folder is made on the way
        assert!(write(dir.path(), "x").is_err());
        assert!(write(&dir.path().join("none/a.txt"), "x").is_err());
        assert!(!dir.path().join("none").exists());
    }

    #[test]
    fn a_file_that_was_written_again_is_another_version() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("a.txt");

        // one that is not there has nothing to tell it by
        assert_eq!(stamp(&path), "");

        fs::write(&path, "one").unwrap();

        let read = read(&path, 1024).unwrap().stamp;

        assert!(!read.is_empty());
        assert_eq!(stamp(&path), read);

        // an agent writes it meanwhile: it is not the version that was read
        fs::write(&path, "one, and more").unwrap();
        assert_ne!(stamp(&path), read);
    }

    #[test]
    fn files_and_folders_are_made_only_where_there_is_nothing() {
        let dir = TempDir::new().unwrap();

        create(&dir.path().join("a.txt"), false).unwrap();
        create(&dir.path().join("src"), true).unwrap();

        assert!(dir.path().join("a.txt").is_file());
        assert!(dir.path().join("src").is_dir());

        fs::write(dir.path().join("a.txt"), "kept").unwrap();

        assert!(create(&dir.path().join("a.txt"), false).is_err());
        assert!(create(&dir.path().join("src"), true).is_err());
        assert_eq!(
            fs::read_to_string(dir.path().join("a.txt")).unwrap(),
            "kept"
        );
        // its folder must be there
        assert!(create(&dir.path().join("none/b.txt"), false).is_err());

        for name in ["a?.txt", "a:b", "a*b", "a|b", "a<b", "a\"b", " ", "a\tb"] {
            assert!(create(&dir.path().join(name), false).is_err(), "{name:?}");
        }

        for path in ["", ".", ".."] {
            assert!(new_name(Path::new(path)).is_err(), "{path:?}");
        }

        assert!(create(&dir.path().join(".."), true).is_err());
        assert!(create(&dir.path().join("src").join("."), true).is_err());
    }

    #[test]
    fn a_file_is_renamed_only_to_a_name_that_is_free() {
        let dir = TempDir::new().unwrap();
        let one = put_file(dir.path(), "one.txt", b"1");
        let two = put_file(dir.path(), "two.txt", b"2");

        assert!(rename(&one, &two).is_err());
        assert_eq!(fs::read_to_string(&two).unwrap(), "2");
        assert!(rename(&dir.path().join("none.txt"), &dir.path().join("x.txt")).is_err());
        assert!(rename(&one, &dir.path().join("bad?.txt")).is_err());
        assert!(rename(&one, &dir.path().join("none/one.txt")).is_err());

        rename(&one, &dir.path().join("three.txt")).unwrap();
        assert!(!one.exists());
        assert_eq!(
            fs::read_to_string(dir.path().join("three.txt")).unwrap(),
            "1"
        );

        // the same name in another case is the same file
        rename(&dir.path().join("three.txt"), &dir.path().join("Three.txt")).unwrap();

        let names: Vec<String> = list(dir.path())
            .unwrap()
            .into_iter()
            .map(|entry| entry.name)
            .collect();

        assert_eq!(names, ["Three.txt", "two.txt"]);
    }

    #[test]
    fn what_is_removed_goes_to_the_recycle_bin() {
        let dir = TempDir::new().unwrap();
        let file = put_file(dir.path(), "gone.txt", b"x");

        assert!(trash(&dir.path().join("none.txt")).is_err());

        // a machine with no recycle bin (a bare CI box) has nowhere to send it
        if trash(&file).is_ok() {
            assert!(!file.exists());
        } else {
            assert!(file.exists(), "a failed removal must leave the file");
        }
    }

    #[test]
    fn a_search_lists_the_files_of_the_person_nearest_first() {
        let dir = TempDir::new().unwrap();

        for path in [
            "src/app/main.ts",
            "src/b.ts",
            "readme.md",
            ".env",
            ".git/config",
            ".cache/x",
            "node_modules/pkg/index.js",
            "target/debug/app",
            "src/dist/out.js",
            "src/__pycache__/a.pyc",
        ] {
            put_file(dir.path(), path, b"");
        }

        assert_eq!(
            walk(dir.path(), 100).unwrap(),
            [".env", "readme.md", "src/b.ts", "src/app/main.ts"]
        );
        assert_eq!(walk(dir.path(), 2).unwrap(), [".env", "readme.md"]);
        assert!(walk(dir.path(), 0).unwrap().is_empty());
        assert!(walk(&dir.path().join("readme.md"), 10).is_err());
    }

    #[test]
    fn what_is_put_in_a_folder_is_whole_and_never_loses_what_was() {
        let dir = TempDir::new().unwrap();
        let root = dir.path();
        let file = put_file(root, "out/a.txt", b"new");

        put_file(root, "out/deep/b.txt", b"b");
        put_file(root, "in/a.txt", b"old");

        // copied whole, and what it came from stays
        assert_eq!(put(&root.join("out"), &root.join("in/out"), false, false), Ok(0));
        assert_eq!(fs::read(root.join("in/out/deep/b.txt")).unwrap(), b"b");
        assert!(file.exists());

        // what is there is not written over without being asked to
        assert!(put(&file, &root.join("in/a.txt"), false, false).is_err());
        assert_eq!(fs::read(root.join("in/a.txt")).unwrap(), b"old");

        // into itself, over itself, or over what holds it: nothing changes
        assert!(put(&root.join("out"), &root.join("out/deep/out"), true, true).is_err());
        assert!(put(&file, &file, false, true).is_err());
        assert!(put(&file, &file, true, true).is_err());
        assert!(put(&root.join("out/deep/b.txt"), &root.join("out"), true, true).is_err());
        assert!(root.join("out/deep/b.txt").exists());

        assert_eq!(put(&file, &root.join("in/deep.txt"), true, false), Ok(0));
        assert!(!file.exists() && root.join("in/deep.txt").exists());
        assert!(put(&root.join("in/deep.txt"), &root.join("in/../x:y"), true, false).is_err());

        let left = |path: &str| {
            fs::read_dir(root.join(path))
                .unwrap()
                .flatten()
                .any(|entry| entry.file_name().to_string_lossy().contains("vektora-"))
        };

        assert!(!left("in") && !left("out"), "a draft of a copy is left");
    }

    #[test]
    fn nothing_is_done_in_a_folder_of_another_machine() {
        let path = Path::new(NETWORK);
        let here = TempDir::new().unwrap();
        let file = put_file(here.path(), "a.txt", b"x");

        assert!(list(path).is_err());
        assert!(read(path, 10).is_err());
        assert!(read_image(Path::new(r"\\evil\share\x.png"), 10).is_err());
        assert!(write(path, "x").is_err());
        assert!(create(path, false).is_err());
        assert!(rename(path, &here.path().join("b.txt")).is_err());
        assert!(rename(&file, path).is_err());
        assert!(trash(path).is_err());
        assert!(put(path, &here.path().join("b.txt"), false, false).is_err());
        assert!(put(&file, path, false, false).is_err());
        assert!(reveal(path).is_err());
        assert!(walk(path, 10).is_err());

        let said = list(path).unwrap_err();

        assert!(said.contains("another machine"), "{said}");
        assert!(file.exists());
    }

    #[test]
    fn writing_leaves_no_draft_and_keeps_who_may_read_the_file() {
        let dir = tempfile::tempdir().expect("a folder");
        let path = dir.path().join("secret.env");

        fs::write(&path, "old").expect("written");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;

            fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).expect("private");
        }

        write(&path, "new").expect("saved");

        assert_eq!(fs::read_to_string(&path).expect("read"), "new");
        assert_eq!(
            fs::read_dir(dir.path()).expect("listed").count(),
            1,
            "no draft is left beside it"
        );

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;

            let mode = fs::metadata(&path).expect("known").permissions().mode();

            assert_eq!(mode & 0o777, 0o600, "a private file stays private");
        }
    }
    #[test]
    fn a_text_that_is_not_utf8_is_read_and_says_how_it_was_written() {
        let dir = tempfile::tempdir().unwrap();
        // «año €5» as Windows-1252, and «añ» as UTF-16 with its mark, both ways round
        let old = put_file(dir.path(), "old.txt", b"a\xF1o \x805");
        let wide = put_file(dir.path(), "wide.txt", b"\xFF\xFEa\x00\xF1\x00");
        let big = put_file(dir.path(), "big.txt", b"\xFE\xFF\x00a\x00\xF1");
        let read_of = |file: &Path| {
            let read = read(file, 1024).unwrap();

            (read.text, read.encoding, read.binary)
        };

        assert_eq!(read_of(&old), ("año €5".into(), Some("windows-1252"), false));
        assert_eq!(read_of(&wide), ("añ".into(), Some("utf-16"), false));
        assert_eq!(read_of(&big), ("añ".into(), Some("utf-16"), false));
        // UTF-8 says nothing of it, and what has zeros and no mark is still no text
        assert_eq!(read(&put_file(dir.path(), "new.txt", "año".as_bytes()), 1024).unwrap().encoding, None);
        assert!(read(&put_file(dir.path(), "bin", b"\x89PNG\x00\x01"), 1024).unwrap().binary);
    }

    #[test]
    fn a_file_keeps_its_mark_and_a_link_keeps_being_one_when_written() {
        let dir = tempfile::tempdir().unwrap();
        let marked = put_file(dir.path(), "bom.txt", b"\xEF\xBB\xBFhi");

        // read without the mark, and written back with it
        assert_eq!(read(&marked, 1024).unwrap().text, "hi");
        write(&marked, "hello").unwrap();
        assert_eq!(fs::read(&marked).unwrap(), b"\xEF\xBB\xBFhello");
        // not twice, and one that had none gets none
        write(&marked, "\u{feff}again").unwrap();
        assert_eq!(fs::read(&marked).unwrap(), b"\xEF\xBB\xBFagain");

        let plain = put_file(dir.path(), "plain.txt", b"hi");

        write(&plain, "hello").unwrap();
        assert_eq!(fs::read(&plain).unwrap(), b"hello");

        // where links can be made (not on every Windows), the file it leads to is
        // the one written, and the link stays a link
        let link = dir.path().join("link.txt");

        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&plain, &link).is_ok();
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(&plain, &link).is_ok();

        if made {
            write(&link, "through").unwrap();
            assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
            assert_eq!(fs::read(&plain).unwrap(), b"through");
        }
    }
}
