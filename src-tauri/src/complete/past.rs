//! What was run in each folder, kept on this computer for it to be offered there again.
//!
//! A line that looks like it holds a secret is never kept, nor one that begins with a
//! space: shells take that as a wish not to be remembered.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use super::Offer;

const FILE: &str = "terminal-lines.json";
/// The most lines of a folder, the most folders, and the longest line.
const LINES: usize = 200;
const FOLDERS: usize = 300;
const LONGEST: usize = 400;

/// What the name of something secret has in it.
const SECRETS: [&str; 17] = [
    "password", "passwd", "passphrase", "secret", "token", "apikey", "api_key", "api-key",
    "accesskey", "access_key", "access-key", "authorization", "bearer", "credential", "pwd=",
    "private_key", "sas=",
];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Line {
    text: String,
    at: u64,
    times: u32,
}

type Kept = BTreeMap<String, Vec<Line>>;

/// One at a time: two windows write in the same file.
static WRITING: LazyLock<Mutex<()>> = LazyLock::new(Mutex::default);

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as u64)
}

fn name_of(folder: &Path) -> String {
    let name = folder.to_string_lossy().replace('\\', "/");
    let name = name.trim_end_matches('/');

    if cfg!(windows) {
        name.to_lowercase()
    } else {
        name.into()
    }
}

/// Whether a word is one a person does not write: long, and of letters and digits mixed.
fn looks_made_up(word: &str) -> bool {
    word.split(|one: char| !one.is_ascii_alphanumeric() && !"_+-".contains(one))
        .any(|part| {
            part.len() >= 20
                && part.contains(|one: char| one.is_ascii_digit())
                && part.contains(|one: char| one.is_ascii_uppercase())
                && part.contains(|one: char| one.is_ascii_lowercase())
        })
}

/// Whether a line looks like it holds something that must not be kept.
pub fn has_secret(line: &str) -> bool {
    let low = line.to_lowercase();
    // `https://user:password@host`
    let has_login = low.split("://").skip(1).any(|rest| {
        rest.split(['/', ' '])
            .next()
            .is_some_and(|host| host.contains('@') && host.contains(':'))
    });
    // `mysql -pSECRET`, `curl -u user:secret`, `sshpass -p secret`
    let mut words = low.split_whitespace();
    let program = words.next().unwrap_or_default();
    let has_flag = match program.trim_end_matches(".exe") {
        "mysql" | "mysqldump" | "mariadb" => words.any(|word| word.starts_with("-p")),
        "curl" => words.any(|word| word.starts_with("-u") || word == "--user"),
        "sshpass" | "plink" | "pscp" | "sqlcmd" | "bcp" => {
            low.split_whitespace().any(|word| word.starts_with("-p") || word.starts_with("-pw"))
        }
        _ => false,
    };

    has_login
        || has_flag
        || SECRETS.iter().any(|name| low.contains(name))
        || line.split_whitespace().any(looks_made_up)
}

fn read(data: &Path) -> Kept {
    std::fs::read_to_string(data.join(FILE))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write(data: &Path, kept: &Kept) -> std::io::Result<()> {
    std::fs::create_dir_all(data)?;

    let whole = data.join(format!("{FILE}.new"));

    std::fs::write(&whole, serde_json::to_string(kept)?)?;
    std::fs::rename(whole, data.join(FILE))
}

/// Keeps a line that was run in a folder.
pub fn remember(data: &Path, folder: &Path, line: &str) -> std::io::Result<()> {
    let text = line.trim_end();

    if text.is_empty()
        || text.starts_with(char::is_whitespace)
        || text.chars().count() > LONGEST
        || !super::is_plain(text)
        || has_secret(text)
    {
        return Ok(());
    }

    let _one = WRITING.lock();
    let mut kept = read(data);
    let lines = kept.entry(name_of(folder)).or_default();
    let times = lines
        .iter()
        .position(|one| one.text == text)
        .map_or(0, |at| lines.remove(at).times);

    lines.insert(
        0,
        Line {
            at: now(),
            text: text.into(),
            times: times.saturating_add(1),
        },
    );
    lines.truncate(LINES);

    while kept.len() > FOLDERS {
        let oldest = kept
            .iter()
            .min_by_key(|(_, lines)| lines.first().map_or(0, |one| one.at))
            .map(|(name, _)| name.clone());
        let Some(oldest) = oldest else { break };

        kept.remove(&oldest);
    }

    write(data, &kept)
}

/// What was run in a folder, the last one first.
pub fn of(data: &Path, folder: &Path) -> Vec<Offer> {
    read(data)
        .remove(&name_of(folder))
        .unwrap_or_default()
        .into_iter()
        .map(|line| Offer {
            at: line.at.to_string(),
            note: line.times.to_string(),
            value: line.text,
            ..Offer::default()
        })
        .collect()
}

/// How many lines are kept.
pub fn count(data: &Path) -> usize {
    read(data).values().map(Vec::len).sum()
}

/// Forgets every line.
pub fn forget(data: &Path) -> std::io::Result<()> {
    let _one = WRITING.lock();

    match std::fs::remove_file(data.join(FILE)) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_is_offered_in_the_folder_it_was_run_in() {
        let data = tempfile::tempdir().unwrap();
        let (one, other) = (Path::new("/one"), Path::new("/other"));

        for line in ["pnpm test", "git status ", "pnpm test"] {
            remember(data.path(), one, line).unwrap();
        }

        let told: Vec<_> = of(data.path(), one)
            .into_iter()
            .map(|line| (line.value, line.note))
            .collect();

        assert_eq!(
            told,
            [
                ("pnpm test".to_string(), "2".to_string()),
                ("git status".into(), "1".into())
            ]
        );
        assert!(of(data.path(), other).is_empty());
        assert_eq!(count(data.path()), 2);

        forget(data.path()).unwrap();
        forget(data.path()).unwrap();
        assert_eq!(count(data.path()), 0);
    }

    #[test]
    fn what_may_be_secret_is_never_kept() {
        let data = tempfile::tempdir().unwrap();

        for line in [
            "$env:GITHUB_TOKEN = 'x'",
            "curl -H 'Authorization: x' https://a",
            "curl -u me:x https://a",
            "git clone https://me:x@example.com/a.git",
            "mysql -u root -pabc",
            "az login --password x",
            "tool ghp_a1B2c3D4e5F6g7H8i9J0kk",
            " git status",
            "",
        ] {
            remember(data.path(), Path::new("/one"), line).unwrap();
        }

        assert_eq!(count(data.path()), 0);
    }

    #[test]
    fn what_a_person_writes_every_day_is_kept() {
        for line in [
            "git commit -m 'feat: list the sessions'",
            "git show 24fe4ac105bcb40c7bfc787f3c2275c3744a1b2c",
            "cd D:/Personal/Repositories/vektora-2026",
            "docker compose up -d --build",
            "curl https://example.com/a?b=1",
        ] {
            assert!(!has_secret(line), "{line}");
        }
    }
}
