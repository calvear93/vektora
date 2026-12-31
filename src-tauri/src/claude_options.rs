//! The settings of Claude Code that the person changes from the app: a few keys of
//! `settings.json`, the ones they would change with `/config`. Only the text of the keys
//! that change is written, so the rest of the file, with its order and its spaces, stays
//! as it is. It is written only while it says what the person saw, and a copy of what it
//! said is kept first.

use std::collections::BTreeMap;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

/// The largest file that is read.
const FILE_MAX: u64 = 4 * 1024 * 1024;

/// The longest text one of these keys is given.
const TEXT_MAX: usize = 2_000;

/// How many copies of the file are kept.
const COPIES: usize = 20;

/// The folder of the copies, in the one of the data of the app.
const COPIES_FOLDER: &str = "claude-settings";

/// What a key takes.
enum Takes {
    Flag,
    /// A whole number between two.
    Number(u64, u64),
    /// One of these words.
    One(&'static [&'static str]),
    Text,
}

/// The keys that can be changed, by their place in the file, and what each takes. What
/// runs programs, gives access or turns a protection off is not among them: it is told
/// where it is, and changed by hand.
const KEYS: [(&str, Takes); 25] = [
    ("model", Takes::Text),
    ("effortLevel", Takes::One(&["low", "medium", "high", "xhigh"])),
    ("outputStyle", Takes::Text),
    ("language", Takes::Text),
    ("alwaysThinkingEnabled", Takes::Flag),
    ("showThinkingSummaries", Takes::Flag),
    (
        "permissions.defaultMode",
        Takes::One(&["default", "acceptEdits", "plan", "auto", "dontAsk"]),
    ),
    ("autoCompactEnabled", Takes::Flag),
    ("autoMemoryEnabled", Takes::Flag),
    ("fileCheckpointingEnabled", Takes::Flag),
    ("cleanupPeriodDays", Takes::Number(1, 3650)),
    ("includeGitInstructions", Takes::Flag),
    ("attribution.commit", Takes::Text),
    ("attribution.pr", Takes::Text),
    ("respectGitignore", Takes::Flag),
    ("editorMode", Takes::One(&["normal", "vim"])),
    (
        "theme",
        Takes::One(&[
            "auto",
            "light",
            "dark",
            "light-daltonized",
            "dark-daltonized",
            "light-ansi",
            "dark-ansi",
        ]),
    ),
    ("tui", Takes::One(&["default", "fullscreen"])),
    ("viewMode", Takes::One(&["default", "verbose", "focus"])),
    ("spinnerTipsEnabled", Takes::Flag),
    ("showTurnDuration", Takes::Flag),
    ("prefersReducedMotion", Takes::Flag),
    ("inputNeededNotifEnabled", Takes::Flag),
    ("agentPushNotifEnabled", Takes::Flag),
    ("autoUpdatesChannel", Takes::One(&["latest", "stable"])),
];

/// What the file says of these keys.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    pub path: String,
    /// What the file said when it was read: a change is taken only while it still does.
    pub stamp: String,
    /// The value of each key that is there.
    pub values: BTreeMap<String, Value>,
    /// Why the file could not be read; empty when it was.
    pub problem: String,
}

fn stamp(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .take(12)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn read_text(path: &Path) -> Result<String, crate::error::AppError> {
    let held = match std::fs::metadata(path) {
        Ok(held) => held,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(String::new()),
        Err(error) => return Err(error.to_string().into()),
    };

    if !held.is_file() || held.len() > FILE_MAX {
        return Err(crate::error::AppError::new(
            "claude.not_settings",
            "it is not a file of settings",
        ));
    }

    std::fs::read_to_string(path).map_err(|error| error.to_string().into())
}

/// The object the file holds; an empty one for a file with nothing in it.
fn object(text: &str) -> Result<Map<String, Value>, crate::error::AppError> {
    let text = text.trim_start_matches('\u{feff}');

    if text.trim().is_empty() {
        return Ok(Map::new());
    }

    match serde_json::from_str(text) {
        Ok(Value::Object(held)) => Ok(held),
        Ok(_) => Err(crate::error::AppError::new(
            "claude.not_object",
            "it does not hold an object",
        )),
        Err(error) => Err(error.to_string().into()),
    }
}

fn at<'a>(held: &'a Map<String, Value>, key: &str) -> Option<&'a Value> {
    match key.split_once('.') {
        Some((parent, name)) => held.get(parent)?.get(name),
        None => held.get(key),
    }
}

/// Reads what the file of the person says of these keys.
pub fn read(home: &Path) -> Options {
    let path = home.join("settings.json");
    let mut options = Options {
        path: path.to_string_lossy().into_owned(),
        ..Options::default()
    };

    match read_text(&path).and_then(|text| Ok((stamp(&text), object(&text)?))) {
        Ok((stamp, held)) => {
            options.stamp = stamp;
            options.values = KEYS
                .iter()
                .filter_map(|(key, _)| Some(((*key).to_string(), at(&held, key)?.clone())))
                .collect();
        }
        Err(problem) => options.problem = problem.detail,
    }

    options
}

/// Whether a key may be given a value.
fn check(key: &str, value: Option<&Value>) -> Result<(), crate::error::AppError> {
    let (_, takes) = KEYS
        .iter()
        .find(|(known, _)| *known == key)
        .ok_or(crate::error::AppError::new(
            "claude.key_locked",
            format!("`{key}` is not changed from here"),
        )
        .with("name", key.to_string()))?;
    let Some(value) = value else { return Ok(()) };
    let is_taken = match takes {
        Takes::Flag => value.is_boolean(),
        Takes::Number(least, most) => value
            .as_u64()
            .is_some_and(|number| (*least..=*most).contains(&number)),
        Takes::One(words) => value.as_str().is_some_and(|word| words.contains(&word)),
        Takes::Text => value.as_str().is_some_and(|text| {
            text.len() <= TEXT_MAX && !text.contains(|c: char| c.is_control() && c != '\n')
        }),
    };

    if is_taken {
        Ok(())
    } else {
        Err(crate::error::AppError::new(
            "claude.bad_value",
            format!("`{key}` does not take that"),
        )
        .with("name", key.to_string()))
    }
}

/// A member of an object, by where it is in the text.
struct Member {
    key: String,
    /// From its name to the end of its value.
    whole: Range<usize>,
    value: Range<usize>,
}

/// The members of the object that starts at `from`, and where it ends. The text is known
/// to be JSON: it was read as such before.
fn members(text: &str, from: usize) -> Option<(Vec<Member>, usize)> {
    let bytes = text.as_bytes();
    let blank = |mut at: usize| {
        while bytes.get(at).is_some_and(u8::is_ascii_whitespace) {
            at += 1;
        }
        at
    };
    let string_end = |from: usize| {
        let mut at = from + 1;

        while *bytes.get(at)? != b'"' {
            at += if bytes[at] == b'\\' { 2 } else { 1 };
        }
        Some(at + 1)
    };
    let value_end = |from: usize| match *bytes.get(from)? {
        b'"' => string_end(from),
        b'{' | b'[' => {
            let mut depth = 0_usize;
            let mut at = from;

            loop {
                match *bytes.get(at)? {
                    b'"' => {
                        at = string_end(at)?;
                        continue;
                    }
                    b'{' | b'[' => depth += 1,
                    b'}' | b']' => depth -= 1,
                    _ => {}
                }
                at += 1;
                if depth == 0 {
                    return Some(at);
                }
            }
        }
        _ => {
            let mut at = from;

            while bytes
                .get(at)
                .is_some_and(|byte| !matches!(byte, b',' | b'}' | b']') && !byte.is_ascii_whitespace())
            {
                at += 1;
            }
            Some(at)
        }
    };
    let mut found = Vec::new();
    let mut at = blank(from + 1);

    while *bytes.get(at)? == b'"' {
        let name_end = string_end(at)?;
        let key = serde_json::from_str(&text[at..name_end]).ok()?;
        let start = blank(blank(name_end) + 1);
        let end = value_end(start)?;

        found.push(Member {
            key,
            value: start..end,
            whole: at..end,
        });
        at = blank(end);
        if *bytes.get(at)? == b',' {
            at = blank(at + 1);
        }
    }

    (bytes.get(at) == Some(&b'}')).then_some((found, at))
}

/// The spaces a line starts with, for the place it is at; nothing when something else is
/// before it in its line.
fn indent(text: &str, at: usize) -> Option<&str> {
    let line = text[..at].rfind('\n')? + 1;
    let before = &text[line..at];

    before.trim().is_empty().then_some(before)
}

/// The text with a key of the object at `from` given a value, or taken away.
fn put(text: &str, from: usize, key: &str, value: Option<&str>) -> Option<String> {
    let (held, end) = members(text, from)?;
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    // the last one of a name is the one that counts
    let place = held.iter().rposition(|member| member.key == key);
    let replace = |range: Range<usize>, with: &str| {
        format!("{}{with}{}", &text[..range.start], &text[range.end..])
    };

    Some(match (place, value) {
        (Some(place), Some(value)) => replace(held[place].value.clone(), value),
        (None, None) => text.to_string(),
        (Some(place), None) => {
            let whole = &held[place].whole;

            match (held.get(place + 1), place.checked_sub(1)) {
                // with the comma after it, up to the next one
                (Some(next), _) => replace(whole.start..next.whole.start, ""),
                // the last one, with the comma before it
                (None, Some(before)) => replace(held[before].whole.end..whole.end, ""),
                (None, None) => replace(from..end + 1, "{}"),
            }
        }
        (None, Some(value)) => {
            let name = Value::from(key).to_string();

            if let Some(last) = held.last() {
                let gap = match indent(text, last.whole.start) {
                    Some(spaces) => format!("{newline}{spaces}"),
                    None => " ".into(),
                };

                replace(last.whole.end..last.whole.end, &format!(",{gap}{name}: {value}"))
            } else {
                let outer = indent(text, from).map_or_else(
                    || {
                        // its line starts with the name of the object
                        let line = text[..from].rfind('\n').map_or(0, |at| at + 1);
                        let start = &text[line..from];

                        start[..start.len() - start.trim_start().len()].to_string()
                    },
                    ToString::to_string,
                );

                replace(
                    from..end + 1,
                    &format!("{{{newline}{outer}  {name}: {value}{newline}{outer}}}"),
                )
            }
        }
    })
}

/// The text of the file with a key changed, or taken away, and nothing else.
fn edit(text: &str, key: &str, value: Option<&Value>) -> Result<String, crate::error::AppError> {
    let before = object(text)?;
    let text = if text.trim_start_matches('\u{feff}').trim().is_empty() {
        "{}\n"
    } else {
        text
    };
    let start = text.find('{').ok_or(crate::error::AppError::new(
        "claude.not_object",
        "it does not hold an object",
    ))?;
    let written = value.map(Value::to_string);
    let changed = match key.split_once('.') {
        None => put(text, start, key, written.as_deref()),
        Some((parent, name)) => {
            let inner = members(text, start)
                .and_then(|(held, _)| held.into_iter().rfind(|member| member.key == parent));

            match (inner, written) {
                (Some(inner), written) => {
                    if !text[inner.value.clone()].starts_with('{') {
                        return Err(crate::error::AppError::new(
                            "claude.bad_shape",
                            format!("`{parent}` is not written as expected"),
                        )
                        .with("name", parent.to_string()));
                    }
                    put(text, inner.value.start, name, written.as_deref())
                }
                (None, None) => Some(text.to_string()),
                (None, Some(written)) => put(text, start, parent, Some("{}")).and_then(|text| {
                    let (held, _) = members(&text, text.find('{')?)?;
                    let inner = held.into_iter().rfind(|member| member.key == parent)?;

                    put(&text, inner.value.start, name, Some(&written))
                }),
            }
        }
    }
    .ok_or(crate::error::AppError::new("claude.no_change", "it could not be changed"))?;

    // what was asked, and nothing else: the text is not trusted until it is read again
    let mut wanted = before;

    match (key.split_once('.'), value) {
        (None, Some(value)) => {
            wanted.insert(key.into(), value.clone());
        }
        (None, None) => {
            wanted.remove(key);
        }
        (Some((parent, name)), value) => {
            if value.is_some() || wanted.contains_key(parent) {
                let inner = wanted
                    .entry(parent)
                    .or_insert_with(|| Value::Object(Map::new()));

                if let (Some(inner), Some(value)) = (inner.as_object_mut(), value) {
                    inner.insert(name.into(), value.clone());
                } else if let Some(inner) = inner.as_object_mut() {
                    inner.remove(name);
                }
            }
        }
    }

    if object(&changed)? == wanted {
        Ok(changed)
    } else {
        Err(crate::error::AppError::new(
            "claude.no_clean_change",
            "it could not be changed without touching the rest",
        ))
    }
}

/// Keeps a copy of what the file said, and lets the oldest ones go.
fn keep_copy(data: &Path, text: &str) -> Result<(), String> {
    let folder = data.join(COPIES_FOLDER);
    let mut now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();

    // it may have a token among its variables
    crate::paste::private_dir(&folder).map_err(|error| error.to_string())?;
    while let Err(error) = crate::paste::write_new(
        &folder.join(format!("settings.{now:015}.json")),
        text.as_bytes(),
    ) {
        if error.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(error.to_string());
        }
        now += 1;
    }

    let mut copies: Vec<PathBuf> = std::fs::read_dir(&folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();

            name.starts_with("settings.") && name.ends_with(".json")
        })
        .map(|entry| entry.path())
        .collect();

    copies.sort();
    for old in copies.iter().rev().skip(COPIES) {
        let _ = std::fs::remove_file(old);
    }

    Ok(())
}

/// Changes these keys, all or none, while the file says what the person saw. A key with
/// no value is taken away: Claude goes back to what it does by itself.
pub fn write(
    home: &Path,
    data: &Path,
    changes: &BTreeMap<String, Option<Value>>,
    seen: &str,
) -> Result<Options, crate::error::AppError> {
    for (key, value) in changes {
        check(key, value.as_ref())?;
    }

    // one that is a link to another place is written there
    let path = home.join("settings.json");
    let path = path.canonicalize().unwrap_or(path);
    let text = read_text(&path)?;

    if stamp(&text) != seen {
        return Err(crate::error::AppError::new(
            "claude.changed",
            "the file changed meanwhile: look at it again",
        ));
    }

    let mut changed = text.clone();

    for (key, value) in changes {
        changed = edit(&changed, key, value.as_ref())?;
    }

    if changed != text {
        if !text.is_empty() {
            keep_copy(data, &text)?;
        }

        std::fs::create_dir_all(home).map_err(|error| error.to_string())?;
        crate::files::write(&path, &changed)?;
    }

    Ok(read(home))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const FILE: &str = "{\n    \"$schema\": \"x\",\n    \"model\": \"opus\",\n    \"permissions\": {\n        \"allow\": [\"Bash(a \\\"}\\\" b)\"]\n    },\n    \"env\": { \"A\": \"1\" }\n}\n";

    #[test]
    fn only_the_text_of_a_key_changes() {
        assert_eq!(
            edit(FILE, "model", Some(&json!("sonnet"))).unwrap(),
            FILE.replace("\"opus\"", "\"sonnet\"")
        );
        assert_eq!(
            edit(FILE, "model", None).unwrap(),
            FILE.replace("\"model\": \"opus\",\n    ", "")
        );
        assert_eq!(
            edit(FILE, "verbose", Some(&json!(true))).unwrap(),
            FILE.replace("\"1\" }", "\"1\" },\n    \"verbose\": true")
        );
        assert_eq!(
            edit(FILE, "permissions.defaultMode", Some(&json!("plan"))).unwrap(),
            FILE.replace(
                "b)\"]",
                "b)\"],\n        \"defaultMode\": \"plan\""
            )
        );
        assert_eq!(edit(FILE, "language", None).unwrap(), FILE);
    }

    #[test]
    fn a_file_with_nothing_or_little_in_it_is_filled() {
        assert_eq!(
            edit("", "model", Some(&json!("opus"))).unwrap(),
            "{\n  \"model\": \"opus\"\n}\n"
        );
        assert_eq!(
            edit("{}", "attribution.commit", Some(&json!(""))).unwrap(),
            "{\n  \"attribution\": {\n    \"commit\": \"\"\n  }\n}"
        );
        assert_eq!(
            edit("{\"a\": 1}", "b.c", Some(&json!(2))).unwrap(),
            "{\"a\": 1, \"b\": {\n  \"c\": 2\n}}"
        );
        // the last one goes with the comma that was before it
        assert_eq!(edit("{\"a\": 1, \"b\": 2}", "b", None).unwrap(), "{\"a\": 1}");
        assert_eq!(edit("{ \"a\": 1 }", "a", None).unwrap(), "{}");
    }

    #[test]
    fn what_is_not_understood_is_left_as_it_is() {
        assert!(edit("{ // mine\n}", "model", Some(&json!("x"))).is_err());
        assert!(edit("[]", "model", Some(&json!("x"))).is_err());
        assert!(edit("{\"permissions\": 1}", "permissions.defaultMode", Some(&json!("plan"))).is_err());
    }

    #[test]
    fn a_key_takes_only_what_it_should() {
        assert!(check("model", Some(&json!("opus"))).is_ok());
        assert!(check("model", None).is_ok());
        for (key, value) in [
            ("hooks", json!({})),
            ("env", json!({})),
            ("model", json!(1)),
            ("model", json!("a\u{1b}[2J")),
            ("cleanupPeriodDays", json!(0)),
            ("effortLevel", json!("max")),
            ("permissions.defaultMode", json!("bypassPermissions")),
            ("permissions.allow", json!(["Bash"])),
        ] {
            assert!(check(key, Some(&value)).is_err(), "{key} took {value}");
        }
    }

    #[test]
    fn it_is_written_only_while_it_says_what_was_seen() {
        let home = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let file = home.path().join("settings.json");

        std::fs::write(&file, FILE).unwrap();

        let seen = read(home.path());
        let change = BTreeMap::from([
            ("model".to_string(), Some(json!("sonnet"))),
            ("tui".to_string(), Some(json!("fullscreen"))),
        ]);

        assert_eq!(seen.values["model"], "opus");

        let after = write(home.path(), data.path(), &change, &seen.stamp).unwrap();

        assert_eq!(after.values["tui"], "fullscreen");

        let copies: Vec<_> = std::fs::read_dir(data.path().join(COPIES_FOLDER))
            .unwrap()
            .flatten()
            .collect();

        assert_eq!(copies.len(), 1);
        assert_eq!(std::fs::read_to_string(copies[0].path()).unwrap(), FILE);

        // someone else wrote it: what was seen is not what is there
        assert!(write(home.path(), data.path(), &change, &seen.stamp).is_err());

        // one that is not taken leaves all the others as they were
        let wrong = BTreeMap::from([
            ("model".to_string(), Some(json!("haiku"))),
            ("tui".to_string(), Some(json!("sideways"))),
        ]);

        assert!(write(home.path(), data.path(), &wrong, &after.stamp).is_err());
        assert_eq!(read(home.path()), after);
    }

    #[test]
    fn a_file_that_is_not_there_is_made() {
        let home = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let seen = read(home.path());
        let change = BTreeMap::from([("language".to_string(), Some(json!("español")))]);

        assert_eq!((seen.problem.as_str(), seen.values.len()), ("", 0));
        assert_eq!(
            write(home.path(), data.path(), &change, &seen.stamp)
                .unwrap()
                .values["language"],
            "español"
        );
    }
}
