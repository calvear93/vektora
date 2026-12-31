//! The colour themes of the person: one JSON file each, in the folder `themes` beside
//! the settings. A file may come from anybody: what the app writes there is checked,
//! and what it reads is given as text for the interface to make sense of.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// The folder of the themes, in the one of the settings.
const FOLDER: &str = "themes";
/// The largest file that is read; a theme of an editor takes some hundred kilobytes.
const MAX_BYTES: u64 = 512 * 1024;
/// How many files are looked at.
const MAX_FILES: usize = 200;
const MAX_ID: usize = 64;
const MAX_NAME: usize = 120;
/// How many colours each part of a theme can say.
const MAX_COLORS: usize = 64;

/// Names Windows keeps for devices, whatever their extension.
const RESERVED: [&str; 4] = ["con", "prn", "aux", "nul"];

/// A file of the folder: its text, or why it was not read.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeSource {
    /// The name of the file, without its extension.
    pub id: String,
    pub source: Option<String>,
}

/// A theme as the app writes it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Theme {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub colors: BTreeMap<String, String>,
    pub ansi: BTreeMap<String, String>,
    pub syntax: BTreeMap<String, String>,
}

/// Whether an id is the name of a file and nothing else: no path, no device, nothing
/// hidden.
pub fn is_id(id: &str) -> bool {
    let stem = id.split('.').next().unwrap_or_default().to_lowercase();
    let is_device = RESERVED.contains(&stem.as_str())
        || ((stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.len() == 4
            && stem.ends_with(|last: char| last.is_ascii_digit()));

    !id.is_empty()
        && id.chars().count() <= MAX_ID
        && id.starts_with(char::is_alphanumeric)
        && !id.ends_with(['.', ' '])
        && id
            .chars()
            .all(|letter| letter.is_alphanumeric() || matches!(letter, ' ' | '-' | '_' | '.'))
        && !is_device
}

/// Whether a value is a colour, `#rrggbb` or `#rrggbbaa`: never anything else that a
/// style sheet would take.
fn is_color(value: &str) -> bool {
    value.strip_prefix('#').is_some_and(|digits| {
        matches!(digits.len(), 6 | 8) && digits.chars().all(|digit| digit.is_ascii_hexdigit())
    })
}

fn is_part(colors: &BTreeMap<String, String>) -> bool {
    colors.len() <= MAX_COLORS
        && colors.iter().all(|(name, color)| {
            name.len() <= 32 && name.chars().all(|letter| letter.is_ascii_alphanumeric())
                && is_color(color)
        })
}

fn check(theme: &Theme) -> Result<(), crate::error::AppError> {
    if !is_id(&theme.id) {
        return Err(crate::error::AppError::new(
            "themes.file_name",
            "the name of the theme cannot be the name of a file",
        ));
    }
    if theme.name.trim().is_empty() || theme.name.chars().count() > MAX_NAME {
        return Err(crate::error::AppError::new(
            "themes.bad_name",
            "the theme needs a name, and a short one",
        ));
    }
    if !matches!(theme.kind.as_str(), "dark" | "light") {
        return Err(crate::error::AppError::new("themes.bad_kind", "a theme is dark or light"));
    }
    if ![&theme.colors, &theme.ansi, &theme.syntax].into_iter().all(is_part) {
        return Err(crate::error::AppError::new(
            "themes.bad_colors",
            "a theme has colours only, as #rrggbb",
        ));
    }

    Ok(())
}

fn folder(dir: &Path) -> PathBuf {
    dir.join(FOLDER)
}

fn text_of(theme: &Theme) -> Result<String, String> {
    check(theme)?;
    serde_json::to_string_pretty(theme)
        .map(|text| format!("{text}\n"))
        .map_err(|error| error.to_string())
}

/// The files of the folder, by name. One that is too large, or is not text, is told
/// with no source: the rest are read all the same.
pub fn list(dir: &Path) -> Vec<ThemeSource> {
    let Ok(entries) = std::fs::read_dir(folder(dir)) else {
        return Vec::new();
    };
    let mut found: Vec<ThemeSource> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("json"))
        })
        .filter_map(|path| {
            let id = path.file_stem()?.to_str()?.to_string();

            is_id(&id).then_some((id, path))
        })
        .take(MAX_FILES)
        .map(|(id, path)| {
            // a link is not followed: what it leads to is not of this folder
            let is_read = std::fs::symlink_metadata(&path)
                .is_ok_and(|of| of.is_file() && of.len() <= MAX_BYTES);

            ThemeSource {
                id,
                source: is_read
                    .then(|| std::fs::read_to_string(&path).ok())
                    .flatten(),
            }
        })
        .collect();

    found.sort_by_key(|theme| theme.id.to_lowercase());
    found
}

/// Writes a theme in the folder, over the one of the same id.
pub fn save(dir: &Path, theme: &Theme) -> Result<(), String> {
    let text = text_of(theme)?;
    let folder = folder(dir);

    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;

    // whole beside the file, then renamed: a crash never leaves half a theme
    let temporary = folder.join(format!("{}.tmp", theme.id));

    std::fs::write(&temporary, text).map_err(|error| error.to_string())?;
    std::fs::rename(&temporary, folder.join(format!("{}.json", theme.id)))
        .map_err(|error| error.to_string())
}

/// Sends a theme of the folder to the bin of the system.
pub fn remove(dir: &Path, id: &str) -> Result<(), crate::error::AppError> {
    if !is_id(id) {
        return Err(crate::error::AppError::new("themes.missing", "there is no such theme"));
    }

    crate::files::trash(&folder(dir).join(format!("{id}.json")))
}

/// Writes a theme where the person said, to give it to somebody.
pub fn export(path: &Path, theme: &Theme) -> Result<(), String> {
    std::fs::write(path, text_of(theme)?).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn theme(id: &str) -> Theme {
        let one = |name: &str| BTreeMap::from([(name.to_string(), "#112233".to_string())]);

        Theme {
            id: id.into(),
            name: "Mine".into(),
            kind: "dark".into(),
            colors: one("background"),
            ansi: one("brightBlue"),
            syntax: one("comment"),
        }
    }

    #[test]
    fn an_id_never_leaves_the_folder() {
        for id in [
            "", ".", "..", "../a", "a/b", "a\\b", "C:x", ".hidden", "a.", "a ", "con", "NUL",
            "com1", "lpt9.x", "a\0b", "a:stream", "-a",
        ] {
            assert!(!is_id(id), "{id:?}");
            assert!(save(Path::new("nowhere"), &theme(id)).is_err(), "{id:?}");
            assert!(remove(Path::new("nowhere"), id).is_err(), "{id:?}");
        }
        for id in ["nord", "my-theme-2", "Mi Tema", "Año_1", "a..b"] {
            assert!(is_id(id), "{id:?}");
        }
    }

    #[test]
    fn a_theme_is_saved_and_listed() {
        let dir = tempfile::tempdir().unwrap();

        assert!(list(dir.path()).is_empty());
        save(dir.path(), &theme("zeta")).unwrap();
        save(dir.path(), &theme("Alfa")).unwrap();
        save(dir.path(), &theme("zeta")).unwrap();

        let found = list(dir.path());

        assert_eq!(
            found.iter().map(|one| one.id.as_str()).collect::<Vec<_>>(),
            ["Alfa", "zeta"]
        );

        let read: Theme = serde_json::from_str(found[1].source.as_ref().unwrap()).unwrap();

        assert_eq!(read, theme("zeta"));
    }

    #[test]
    fn a_file_that_cannot_be_read_does_not_hide_the_others() {
        let dir = tempfile::tempdir().unwrap();

        save(dir.path(), &theme("good")).unwrap();
        std::fs::write(folder(dir.path()).join("binary.json"), [0xff, 0xfe, 0x00]).unwrap();
        std::fs::write(
            folder(dir.path()).join("huge.json"),
            vec![b' '; MAX_BYTES as usize + 1],
        )
        .unwrap();
        std::fs::write(folder(dir.path()).join("notes.txt"), "no").unwrap();

        let found: Vec<_> = list(dir.path())
            .into_iter()
            .map(|one| (one.id, one.source.is_some()))
            .collect();

        assert_eq!(
            found,
            [
                ("binary".to_string(), false),
                ("good".to_string(), true),
                ("huge".to_string(), false)
            ]
        );
    }

    #[test]
    fn only_colours_are_written() {
        let dir = tempfile::tempdir().unwrap();

        for wrong in ["red", "#12345", "#1234567", "url(x)", "#112233;}", "#gggggg"] {
            let mut bad = theme("bad");

            bad.colors.insert("page".into(), wrong.into());
            assert!(save(dir.path(), &bad).is_err(), "{wrong}");
            assert!(export(&dir.path().join("x.json"), &bad).is_err(), "{wrong}");
        }

        let mut named = theme("bad");

        named.syntax.insert("a:b".into(), "#112233".into());
        assert!(save(dir.path(), &named).is_err());
        assert!(list(dir.path()).is_empty());
    }
}
