//! What a person set in their own VS Code, for Vektora to take when they ask for it. It
//! is only read, and only a closed list of names leaves this file: those settings also
//! hold keys of licences and servers, which nobody here has to see.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

/// The most a file may weigh: past it, it is not one a person wrote.
const MOST: u64 = 4 * 1024 * 1024;

/// The longest text that is taken as the value of a setting.
const LONGEST: usize = 512;

/// The settings that have a place in Vektora. Nothing else is ever told.
const KEYS: &[&str] = &[
    "editor.bracketPairColorization.enabled",
    "editor.cursorBlinking",
    "editor.cursorStyle",
    "editor.cursorWidth",
    "editor.fontFamily",
    "editor.fontLigatures",
    "editor.fontSize",
    "editor.fontWeight",
    "editor.guides.indentation",
    "editor.letterSpacing",
    "editor.lineHeight",
    "editor.lineNumbers",
    "editor.padding.top",
    "editor.renderLineHighlight",
    "editor.tabSize",
    "editor.wordWrap",
    "editor.wrappingIndent",
    "explorer.fileNesting.enabled",
    "files.insertFinalNewline",
    "files.trimFinalNewlines",
    "files.trimTrailingWhitespace",
    "terminal.integrated.copyOnSelection",
    "terminal.integrated.cursorBlinking",
    "terminal.integrated.cursorStyle",
    "terminal.integrated.fontFamily",
    "terminal.integrated.fontLigatures.enabled",
    "terminal.integrated.fontSize",
    "terminal.integrated.fontWeight",
    "terminal.integrated.fontWeightBold",
    "terminal.integrated.letterSpacing",
    "terminal.integrated.lineHeight",
    "terminal.integrated.mouseWheelScrollSensitivity",
    "terminal.integrated.scrollback",
    "window.zoomLevel",
    "workbench.colorTheme",
];

/// The settings the default profile gives to every other one.
const FOR_ALL: &str = "workbench.settings.applyToAllProfiles";

/// A profile of VS Code, with what it says that Vektora has too.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorProfile {
    /// The folder it is in; empty for the default one.
    pub id: String,
    /// As the person named it; empty for the default one.
    pub name: String,
    pub values: BTreeMap<String, Value>,
    /// How many settings it says that have no place here.
    pub others: usize,
}

type Settings = serde_json::Map<String, Value>;

fn text_of(file: &Path) -> Option<String> {
    let about = std::fs::metadata(file).ok()?;

    (about.is_file() && about.len() <= MOST)
        .then(|| std::fs::read_to_string(file).ok())
        .flatten()
}

fn settings_in(folder: &Path) -> Option<Settings> {
    let text = text_of(&folder.join("settings.json"))?;

    match serde_json::from_str(&crate::fonts::plain_json(&text)).ok()? {
        Value::Object(settings) => Some(settings),
        _ => None,
    }
}

/// Whether a value is one a setting of the list may have: one alone, and short.
fn is_plain(value: &Value) -> bool {
    match value {
        Value::Bool(_) | Value::Number(_) => true,
        Value::String(text) => text.len() <= LONGEST && !text.chars().any(char::is_control),
        _ => false,
    }
}

fn profile(id: &str, name: &str, settings: &Settings) -> EditorProfile {
    let values: BTreeMap<String, Value> = settings
        .iter()
        .filter(|(key, value)| KEYS.contains(&key.as_str()) && is_plain(value))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();

    EditorProfile {
        id: id.to_string(),
        name: name.to_string(),
        others: settings.len() - values.len(),
        values,
    }
}

/// The folder of a profile inside the one of all of them. Its place is written in a file:
/// one that would lead anywhere else is not followed.
fn folder_of(profiles: &Path, location: &str) -> Option<PathBuf> {
    let mut parts = Path::new(location).components();

    match (parts.next(), parts.next()) {
        (Some(Component::Normal(name)), None) => Some(profiles.join(name)),
        _ => None,
    }
}

/// The profiles of a folder of VS Code (`Code/User`) that say something of their own, the
/// default one first. One that cannot be read is left out.
pub fn profiles_in(user: &Path) -> Vec<EditorProfile> {
    let usual = settings_in(user).unwrap_or_default();
    let shared: Vec<&str> = usual
        .get(FOR_ALL)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let known: Value = text_of(&user.join("globalStorage").join("storage.json"))
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    let mut found = Vec::new();

    if !usual.is_empty() {
        found.push(profile("", "", &usual));
    }

    for about in known
        .get("userDataProfiles")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let text = |name: &str| about.get(name).and_then(Value::as_str);
        // one that uses the settings of the default one has nothing of its own
        let is_usual = about
            .pointer("/useDefaultFlags/settings")
            .and_then(Value::as_bool)
            == Some(true);
        let (Some(location), Some(name)) = (text("location"), text("name")) else {
            continue;
        };
        let Some(mut settings) = (!is_usual)
            .then(|| folder_of(&user.join("profiles"), location))
            .flatten()
            .and_then(|folder| settings_in(&folder))
        else {
            continue;
        };

        for key in &shared {
            if let Some(value) = usual.get(*key) {
                settings.insert((*key).to_string(), value.clone());
            }
        }

        found.push(profile(location, name, &settings));
    }

    found
}

/// The profiles of the VS Code of this person; none when it is not installed.
pub fn profiles() -> Vec<EditorProfile> {
    dirs::config_dir()
        .map(|dir| profiles_in(&dir.join("Code").join("User")))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(file: &Path, text: &str) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    #[test]
    fn gives_only_what_has_a_place_here() {
        let user = tempfile::tempdir().unwrap();

        write(
            &user.path().join("settings.json"),
            r#"{
                // the letters
                "editor.fontSize": 16,
                "editor.fontFamily": "'Cascadia Code'",
                "editor.fontLigatures": { "not": "one value" },
                "some.licenseKey": "SECRET-KEY",
                "intersystems.servers": { "prod": { "host": "10.0.0.1" } },
            }"#,
        );

        let found = profiles_in(user.path());

        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, "");
        assert_eq!(found[0].values.len(), 2);
        assert_eq!(found[0].values["editor.fontSize"], 16);
        assert_eq!(found[0].others, 3);

        let told = serde_json::to_string(&found).unwrap();

        for hidden in ["SECRET", "license", "10.0.0.1", "servers"] {
            assert!(!told.contains(hidden), "{hidden} left the file");
        }
    }

    #[test]
    fn each_profile_has_its_own_and_what_is_for_all() {
        let user = tempfile::tempdir().unwrap();
        let root = user.path();

        write(
            &root.join("settings.json"),
            r#"{
                "editor.fontSize": 14,
                "window.zoomLevel": 1,
                "workbench.settings.applyToAllProfiles": ["window.zoomLevel"]
            }"#,
        );
        write(&root.join("profiles/abc/settings.json"), r#"{ "editor.fontSize": 18 }"#);
        write(&root.join("profiles/bad/settings.json"), "not settings");
        write(&root.join("outside.d/settings.json"), r#"{ "editor.fontSize": 99 }"#);
        write(
            &root.join("globalStorage/storage.json"),
            r#"{ "userDataProfiles": [
                { "location": "abc", "name": "Node" },
                { "location": "bad", "name": "Broken" },
                { "location": "gone", "name": "Gone" },
                { "location": "../outside.d", "name": "Outside" },
                { "location": "same", "name": "Same", "useDefaultFlags": { "settings": true } }
            ] }"#,
        );

        let found = profiles_in(root);

        assert_eq!(
            found.iter().map(|one| one.name.as_str()).collect::<Vec<_>>(),
            ["", "Node"]
        );
        assert_eq!(found[1].values["editor.fontSize"], 18);
        assert_eq!(found[1].values["window.zoomLevel"], 1);
    }

    #[test]
    fn with_no_vs_code_there_are_none() {
        let nowhere = tempfile::tempdir().unwrap();

        assert!(profiles_in(&nowhere.path().join("Code")).is_empty());
    }
}
