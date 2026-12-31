//! The fonts installed on this machine, for the font settings.

use std::collections::BTreeMap;

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFamily {
    pub name: String,
    /// Every character as wide as the next: what a terminal needs.
    pub monospace: bool,
}

/// The families of a list of font faces, by name, each told monospace when one of its
/// faces is.
fn families(faces: impl Iterator<Item = (String, bool)>) -> Vec<FontFamily> {
    let mut found: BTreeMap<String, bool> = BTreeMap::new();

    for (name, monospace) in faces {
        // a name that starts with a dot or an at sign is a font of the system itself
        if name.is_empty() || name.starts_with(['.', '@']) {
            continue;
        }
        *found.entry(name).or_default() |= monospace;
    }

    let mut families: Vec<FontFamily> = found
        .into_iter()
        .map(|(name, monospace)| FontFamily { name, monospace })
        .collect();

    families.sort_by_key(|family| family.name.to_lowercase());
    families
}

/// The font families installed here, read once: the index of fonts is dropped and
/// their names are kept, so the settings open at once the next time.
pub fn installed() -> &'static [FontFamily] {
    static FAMILIES: std::sync::OnceLock<Vec<FontFamily>> = std::sync::OnceLock::new();

    FAMILIES.get_or_init(read)
}

fn read() -> Vec<FontFamily> {
    let mut database = fontdb::Database::new();

    database.load_system_fonts();

    families(database.faces().filter_map(|face| {
        face.families
            .first()
            .map(|(name, _)| (name.clone(), face.monospaced))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn groups_faces_by_family_and_sorts_them() {
        let faces = [
            ("Zed Mono".to_string(), true),
            ("arial".to_string(), false),
            ("Cascadia Code".to_string(), false),
            ("Cascadia Code".to_string(), true),
            (".SystemFont".to_string(), false),
            ("@Vertical".to_string(), false),
            (String::new(), false),
        ];

        let found = families(faces.into_iter());

        let names: Vec<_> = found.iter().map(|family| family.name.as_str()).collect();
        assert_eq!(names, ["arial", "Cascadia Code", "Zed Mono"]);
        assert!(
            found[1].monospace,
            "one monospace face makes the family one"
        );
        assert!(!found[0].monospace);
    }

    #[test]
    fn finds_the_fonts_of_this_machine() {
        let found = installed();

        assert!(!found.is_empty());
        assert!(found.iter().any(|family| family.monospace));
        assert!(std::ptr::eq(found, installed()), "read once");
    }
}

/// The fonts another editor of the person is set to, for whoever wants the same here.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorFonts {
    /// A CSS list of fonts.
    pub font_family: String,
    pub font_size: Option<f32>,
    pub font_ligatures: bool,
}

/// Takes the comments and the commas before a closing bracket out of a text of
/// settings: VS Code allows both in its file, and JSON neither. What is inside a
/// string is left as it is.
pub(crate) fn plain_json(text: &str) -> String {
    let mut plain = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut in_string = false;

    while let Some(current) = chars.next() {
        if in_string {
            plain.push(current);

            if current == '\\' {
                if let Some(escaped) = chars.next() {
                    plain.push(escaped);
                }
            } else if current == '"' {
                in_string = false;
            }

            continue;
        }

        match (current, chars.peek()) {
            ('"', _) => {
                in_string = true;
                plain.push(current);
            }
            ('/', Some('/')) => {
                for skipped in chars.by_ref() {
                    if skipped == '\n' {
                        plain.push('\n');
                        break;
                    }
                }
            }
            ('/', Some('*')) => {
                chars.next();

                let mut before = ' ';

                for skipped in chars.by_ref() {
                    if before == '*' && skipped == '/' {
                        break;
                    }
                    before = skipped;
                }
            }
            (']' | '}', _) => {
                // a comma left hanging before it is not JSON
                let kept = plain.trim_end().len();

                if plain[..kept].ends_with(',') {
                    plain.truncate(kept - 1);
                }
                plain.push(current);
            }
            _ => plain.push(current),
        }
    }

    plain
}

/// The fonts a file of settings of VS Code asks for: the ones of its terminal, or
/// those of its editor where the terminal says nothing. Nothing when it names no font.
pub fn editor_fonts(settings: &str) -> Option<EditorFonts> {
    let settings: serde_json::Value = serde_json::from_str(&plain_json(settings)).ok()?;
    let text = |key: &str| {
        settings
            .get(key)
            .and_then(|value| value.as_str())
            .map(str::trim)
            .filter(|value| !value.is_empty())
    };
    let font_family = text("terminal.integrated.fontFamily").or_else(|| text("editor.fontFamily"))?;
    let font_size = ["terminal.integrated.fontSize", "editor.fontSize"]
        .iter()
        .find_map(|key| settings.get(*key)?.as_f64())
        .filter(|size| (6.0..=64.0).contains(size))
        .map(|size| size as f32);
    // on or off, or the features of the font written out: those are ligatures too
    let font_ligatures = ["terminal.integrated.fontLigatures.enabled", "editor.fontLigatures"]
        .iter()
        .find_map(|key| settings.get(*key))
        .is_some_and(|value| match value {
            serde_json::Value::Bool(on) => *on,
            serde_json::Value::String(features) => {
                !matches!(features.trim(), "" | "normal" | "none")
            }
            _ => false,
        });

    Some(EditorFonts {
        // a list of CSS: its quotes are kept out, as the settings here write it
        font_family: font_family.replace(['\'', '"'], ""),
        font_size,
        font_ligatures,
    })
}

/// The fonts VS Code is set to for this person; nothing when it is not installed, or
/// its settings name none.
pub fn vscode() -> Option<EditorFonts> {
    let file = dirs::config_dir()?
        .join("Code")
        .join("User")
        .join("settings.json");

    editor_fonts(&std::fs::read_to_string(file).ok()?)
}

#[cfg(test)]
mod editor_tests {
    use super::*;

    #[test]
    fn the_fonts_of_the_editor_are_read_from_settings_with_comments() {
        let settings = r#"{
            // what I write with
            "editor.fontFamily": "'Cascadia Code', 'JetBrainsMono Nerd Font Mono'",
            "editor.fontLigatures": "'calt', 'liga'", /* on */
            "editor.fontSize": 16,
            "files.exclude": { "**/.git": true, },
            "url": "https://example.com/a//b",
        }"#;

        assert_eq!(
            editor_fonts(settings),
            Some(EditorFonts {
                font_family: "Cascadia Code, JetBrainsMono Nerd Font Mono".into(),
                font_size: Some(16.0),
                font_ligatures: true,
            })
        );
    }

    #[test]
    fn the_terminal_of_the_editor_comes_before_its_text() {
        let settings = r#"{
            "editor.fontFamily": "Consolas",
            "editor.fontSize": 16,
            "editor.fontLigatures": true,
            "terminal.integrated.fontFamily": "MesloLGS NF",
            "terminal.integrated.fontSize": 13,
            "terminal.integrated.fontLigatures.enabled": false
        }"#;
        let fonts = editor_fonts(settings).unwrap();

        assert_eq!(fonts.font_family, "MesloLGS NF");
        assert_eq!(fonts.font_size, Some(13.0));
        assert!(!fonts.font_ligatures);
    }

    #[test]
    fn settings_that_name_no_font_or_are_not_settings_give_nothing() {
        assert_eq!(editor_fonts(r#"{ "editor.fontSize": 16 }"#), None);
        assert_eq!(editor_fonts("not json"), None);
        assert_eq!(editor_fonts(r#"{ "editor.fontFamily": "  " }"#), None);
        // a size nobody could read is left out, the font is still taken
        assert_eq!(
            editor_fonts(r#"{ "editor.fontFamily": "Consolas", "editor.fontSize": 900 }"#)
                .unwrap()
                .font_size,
            None
        );
    }

    #[test]
    fn what_is_inside_a_string_is_not_a_comment() {
        assert_eq!(
            plain_json(r#"{ "a": "x // y", "b": "\"/*", }"#),
            // the space that followed the comma goes with it
            r#"{ "a": "x // y", "b": "\"/*"}"#
        );
    }
}
