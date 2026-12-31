//! What the window had open, kept between runs: its tabs, their names, colours and
//! groups. The interface decides what goes in it; the core only keeps the file.

use std::path::Path;

use std::collections::BTreeMap;

use serde_json::{json, Value};

use crate::windows::Bounds;

pub const SESSION_FILE: &str = "session.json";

/// The field of the file that holds the windows other than the main one.
const WINDOWS: &str = "windows";

/// The most a session may weigh: more than that is not a list of tabs.
const MAX_BYTES: usize = 512 * 1024;

/// The session of the last run; nothing when there is none, or it cannot be read.
pub fn load(dir: &Path) -> Value {
    std::fs::read_to_string(dir.join(SESSION_FILE))
        .ok()
        .filter(|text| text.len() <= MAX_BYTES)
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(Value::Null)
}

/// Keeps the session. It is written beside its file and moved over it, so a run that
/// ends half-way leaves the last whole one.
pub fn save(dir: &Path, session: &Value) -> Result<(), crate::error::AppError> {
    let text = serde_json::to_string(session).map_err(|error| error.to_string())?;

    if text.len() > MAX_BYTES {
        return Err(crate::error::AppError::new(
            "session.too_large",
            "the session is too large to keep",
        ));
    }

    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;

    let file = dir.join(SESSION_FILE);
    let draft = dir.join(format!("{SESSION_FILE}.tmp"));

    std::fs::write(&draft, text).map_err(|error| error.to_string())?;
    std::fs::rename(&draft, &file).map_err(|error| error.to_string().into())
}

/// What the windows had open: the main one, and each of the others with where it was.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Sessions {
    pub main: Value,
    pub others: BTreeMap<String, (Value, Option<Bounds>)>,
}

impl Sessions {
    /// One value for the file: the session of the main window, as it always was, with
    /// the other windows beside its fields.
    pub fn compose(&self) -> Value {
        let mut whole = match &self.main {
            Value::Object(fields) => fields.clone(),
            _ => serde_json::Map::new(),
        };
        let windows: Vec<Value> = self
            .others
            .values()
            .map(|(session, bounds)| json!({ "session": session, "bounds": bounds }))
            .collect();

        whole.remove(WINDOWS);
        if !windows.is_empty() {
            whole.insert(WINDOWS.into(), Value::Array(windows));
        }

        if whole.is_empty() {
            Value::Null
        } else {
            Value::Object(whole)
        }
    }

    /// Reads what the file holds: the session of the main window and those of the
    /// others, in the order they were kept. When the main window was closed before
    /// the others, the first of them is what the main window opens on.
    pub fn split(saved: Value) -> (Value, Vec<(Value, Option<Bounds>)>) {
        let Value::Object(mut fields) = saved else {
            return (Value::Null, Vec::new());
        };
        let mut others: Vec<(Value, Option<Bounds>)> = match fields.remove(WINDOWS) {
            Some(Value::Array(windows)) => windows
                .into_iter()
                .filter_map(|mut window| {
                    let session = window.get_mut("session")?.take();
                    let bounds = window
                        .get_mut("bounds")
                        .and_then(|bounds| serde_json::from_value(bounds.take()).ok());

                    session.is_object().then_some((session, bounds))
                })
                .collect(),
            _ => Vec::new(),
        };

        if fields.is_empty() && !others.is_empty() {
            return (others.remove(0).0, others);
        }

        let main = if fields.is_empty() {
            Value::Null
        } else {
            Value::Object(fields)
        };

        (main, others)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_a_session_between_runs() {
        let dir = tempfile::tempdir().expect("a folder");
        let session = json!({ "version": 1, "tabs": [{ "name": "api", "color": "green" }] });

        assert_eq!(load(dir.path()), Value::Null, "no file yet");

        save(dir.path(), &session).expect("saved");

        assert_eq!(load(dir.path()), session);
        assert!(!dir.path().join("session.json.tmp").exists());
    }

    #[test]
    fn a_broken_file_is_no_session() {
        let dir = tempfile::tempdir().expect("a folder");

        std::fs::write(dir.path().join(SESSION_FILE), "{ not json").expect("written");

        assert_eq!(load(dir.path()), Value::Null);
    }

    #[test]
    fn refuses_what_is_not_a_list_of_tabs() {
        let dir = tempfile::tempdir().expect("a folder");
        let huge = json!({ "blob": "x".repeat(MAX_BYTES) });

        assert!(save(dir.path(), &huge).is_err());
        assert_eq!(load(dir.path()), Value::Null);
    }

    #[test]
    fn the_other_windows_are_kept_beside_the_main_one() {
        let bounds = Bounds {
            x: 10.0,
            y: 20.0,
            width: 800.0,
            height: 600.0,
        };
        let mut sessions = Sessions {
            main: json!({ "version": 1, "tabs": [{ "name": "api" }] }),
            ..Sessions::default()
        };

        sessions.others.insert(
            "vektora-2".into(),
            (json!({ "tabs": [{ "name": "logs" }] }), Some(bounds)),
        );
        sessions
            .others
            .insert("vektora-3".into(), (json!({ "tabs": [] }), None));

        let whole = sessions.compose();

        assert_eq!(
            whole["tabs"][0]["name"], "api",
            "the main one reads as before"
        );

        let (main, others) = Sessions::split(whole);

        assert_eq!(main, sessions.main);
        assert_eq!(others.len(), 2);
        assert_eq!(others[0].0["tabs"][0]["name"], "logs");
        assert_eq!(others[0].1, Some(bounds));
        assert_eq!(others[1].1, None);
    }

    #[test]
    fn with_the_main_window_closed_first_the_next_one_takes_its_place() {
        let mut sessions = Sessions::default();

        sessions.others.insert(
            "vektora-2".into(),
            (json!({ "tabs": [{ "name": "logs" }] }), None),
        );

        let (main, others) = Sessions::split(sessions.compose());

        assert_eq!(main["tabs"][0]["name"], "logs");
        assert!(others.is_empty());
    }

    #[test]
    fn a_file_of_before_the_windows_is_the_main_window_alone() {
        let old = json!({ "version": 1, "tabs": [] });

        assert_eq!(Sessions::split(old.clone()), (old, Vec::new()));
        assert_eq!(Sessions::split(Value::Null), (Value::Null, Vec::new()));
        assert_eq!(Sessions::default().compose(), Value::Null);
    }
}
