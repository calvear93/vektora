//! The theme of Claude Code that follows the one of the app: `themes/vektora.json`
//! in the folder of Claude, with its base (light or dark) and the colours that are
//! changed in it. Claude Code reads its themes from there and draws again as one is
//! written, so an agent that runs follows the app as its theme changes.
//!
//! Its settings are not touched: an agent of the app is told of the theme by the
//! settings of its own session. The file is written when an agent starts, and again
//! only where it is already: nothing is left in a folder of Claude no agent of the
//! app ran with.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::json;

/// The name of the file, and what Claude Code knows the theme by (`custom:vektora`).
pub const SLUG: &str = "vektora";
/// How many colours a theme may change: Claude Code has some eighty.
const MOST: usize = 120;

/// What the app wears now: what an agent that starts is given.
static WORN: Mutex<Option<Theme>> = Mutex::new(None);

/// A theme of Claude Code, as the interface makes it from the one of the app.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Theme {
    /// The theme of Claude Code it starts from: `light` or `dark`.
    pub base: String,
    /// The colours that are changed, each `#rrggbb`, by the name Claude Code has for it.
    pub overrides: BTreeMap<String, String>,
}

/// Whether a text is a colour as `#rrggbb`.
fn is_color(text: &str) -> bool {
    text.len() == 7
        && text.starts_with('#')
        && text[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Whether a text is a name Claude Code could have for a colour.
fn is_name(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 64
        && text
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

impl Theme {
    /// The theme, when it is one that can be written: the file goes to a folder of
    /// another program, so nothing but a base and colours gets there.
    pub fn checked(self) -> Result<Self, String> {
        if self.base != "light" && self.base != "dark" {
            return Err(format!("{} is not a base of a theme of Claude", self.base));
        }
        if self.overrides.len() > MOST {
            return Err("a theme of Claude does not change that many colours".into());
        }
        if let Some((name, color)) = self
            .overrides
            .iter()
            .find(|(name, color)| !is_name(name) || !is_color(color))
        {
            return Err(format!("{name}: {color} is not a colour of a theme"));
        }

        Ok(self)
    }

    /// The file of the theme, as Claude Code reads it.
    pub fn text(&self) -> String {
        let theme = json!({
            "name": "Vektora",
            "base": self.base,
            "overrides": self.overrides,
        });

        format!("{theme:#}\n")
    }
}

/// Where the theme is kept in a folder of Claude.
pub fn file(home: &Path) -> PathBuf {
    home.join("themes").join(format!("{SLUG}.json"))
}

/// Writes the theme in a folder of Claude, when it is not there as it is.
fn write(home: &Path, theme: &Theme) -> io::Result<()> {
    let file = file(home);
    let text = theme.text();

    if fs::read_to_string(&file).is_ok_and(|had| had == text) {
        return Ok(());
    }
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }

    // whole or not at all: Claude Code reads it as soon as it changes
    let fresh = file.with_extension("json.new");

    fs::write(&fresh, text)?;
    fs::rename(&fresh, &file)
}

/// Takes what the app wears now, and writes it where the theme already is: the
/// agents that run there draw again with it.
pub fn wear(theme: Theme, homes: &[PathBuf]) -> Result<(), String> {
    let theme = theme.checked()?;

    for home in homes {
        if file(home).is_file() {
            write(home, &theme).map_err(|error| error.to_string())?;
        }
    }

    *WORN.lock() = Some(theme);

    Ok(())
}

/// Whether an agent that starts with a folder of Claude can be told of the theme: it
/// is written there now, or it was before and the app has not said its colours yet.
pub fn ready(home: &Path) -> bool {
    let worn = WORN.lock().clone();

    match worn {
        // a folder of Claude that is not there is not made: Claude makes its own
        Some(theme) => home.is_dir() && write(home, &theme).is_ok(),
        None => file(home).is_file(),
    }
}

#[cfg(test)]
mod tests {
    use tempfile::TempDir;

    use super::*;

    fn theme(base: &str, colors: &[(&str, &str)]) -> Theme {
        Theme {
            base: base.into(),
            overrides: colors
                .iter()
                .map(|(name, color)| (name.to_string(), color.to_string()))
                .collect(),
        }
    }

    #[test]
    fn only_a_base_and_colours_are_a_theme() {
        assert!(theme("light", &[("text", "#1f2430")]).checked().is_ok());
        assert!(theme("dark", &[]).checked().is_ok());
        assert!(theme("dark-ansi", &[]).checked().is_err());
        assert!(theme("light", &[("text", "red")]).checked().is_err());
        assert!(theme("light", &[("text", "#12345")]).checked().is_err());
        assert!(theme("light", &[("text", "#12345g")]).checked().is_err());
        assert!(theme("light", &[("te xt", "#123456")]).checked().is_err());
        assert!(theme("light", &[("../x", "#123456")]).checked().is_err());
    }

    #[test]
    fn the_file_is_what_claude_reads() {
        let text = theme("light", &[("userMessageBackground", "#e8ecfb")]).text();
        let read: serde_json::Value = serde_json::from_str(&text).unwrap();

        assert_eq!(read["name"], "Vektora");
        assert_eq!(read["base"], "light");
        assert_eq!(read["overrides"]["userMessageBackground"], "#e8ecfb");
    }

    // one test: what the app wears is kept for all of them
    #[test]
    fn it_is_written_as_an_agent_starts_and_again_only_where_it_is() {
        let used = TempDir::new().unwrap();
        let unused = TempDir::new().unwrap();
        let homes = [used.path().to_path_buf(), unused.path().to_path_buf()];
        let light = theme("light", &[("text", "#1f2430")]);
        let dark = theme("dark", &[("text", "#e6e9f0")]);

        // a theme that is not one is not worn
        assert!(wear(theme("other", &[]), &homes).is_err());

        wear(light.clone(), &homes).unwrap();
        // no agent started yet: nothing is left in a folder of Claude
        assert!(!file(used.path()).exists());
        assert!(!file(unused.path()).exists());

        // an agent starts with one of them
        assert!(ready(used.path()));
        assert_eq!(fs::read_to_string(file(used.path())).unwrap(), light.text());
        // a folder that is not there is not made
        assert!(!ready(&used.path().join("none")));
        assert!(!used.path().join("none").exists());

        // the app changes its theme: the one that has it follows, the other stays clean
        wear(dark.clone(), &homes).unwrap();
        assert_eq!(fs::read_to_string(file(used.path())).unwrap(), dark.text());
        assert!(!file(unused.path()).exists());
        // and nothing is left beside it
        assert_eq!(fs::read_dir(used.path().join("themes")).unwrap().count(), 1);
    }
}
