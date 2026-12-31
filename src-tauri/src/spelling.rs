//! Whether words are well written, in Spanish and in English, and what they may have meant.
//! It is all done here: the dictionaries are inside the program, and nothing that is
//! written leaves this computer. They are read the first time they are needed.
//!
//! What a person adds is a plain file of words beside their settings; what a project adds,
//! one in its repository (`.vektora/words.txt`), which is only made when they ask for it.
//! The words cSpell has of a project are read too, and never written.

use std::collections::{BTreeSet, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use spellbook::Dictionary;

use crate::error::{AppError, CommandResult};

/// The most words that are looked at in one go, and the longest that is one.
const MOST_WORDS: usize = 5_000;
const LONGEST: usize = 60;

/// How many words are offered in the place of one.
const OFFERED: usize = 6;

/// The most a file of words may weigh, and how many folders up a project is looked for.
const MOST: u64 = 1024 * 1024;
const FOLDERS_UP: usize = 16;

/// The words of a person, beside their settings, and those of a project.
const OWN_FILE: &str = "words.txt";
const PROJECT_FOLDER: &str = ".vektora";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Es,
    En,
}

impl Language {
    fn dictionary(self) -> &'static Dictionary {
        static ES: OnceLock<Dictionary> = OnceLock::new();
        static EN: OnceLock<Dictionary> = OnceLock::new();

        let (cell, aff, dic) = match self {
            Self::Es => (
                &ES,
                include_str!("../dictionaries/es/index.aff"),
                include_str!("../dictionaries/es/index.dic"),
            ),
            Self::En => (
                &EN,
                include_str!("../dictionaries/en/index.aff"),
                include_str!("../dictionaries/en/index.dic"),
            ),
        };

        // they are ours, and a test reads them: one that is wrong never leaves here
        cell.get_or_init(|| Dictionary::new(aff, dic).expect("a dictionary is wrong"))
    }

    fn knows(self, word: &str) -> bool {
        let dictionary = self.dictionary();

        dictionary.check(word)
            || match self {
                Self::Es => verb_of(word).is_some_and(|verb| dictionary.check(&verb)),
                Self::En => americans(word).iter().any(|word| dictionary.check(word)),
            }
    }
}

/// The words of the trade.
fn terms() -> &'static HashSet<&'static str> {
    static TERMS: OnceLock<HashSet<&str>> = OnceLock::new();

    TERMS.get_or_init(|| {
        include_str!("../dictionaries/terms.txt")
            .lines()
            .filter(|line| !line.starts_with('#'))
            .flat_map(str::split_whitespace)
            .collect()
    })
}

fn plain(letter: char) -> char {
    match letter {
        'á' => 'a',
        'é' => 'e',
        'í' => 'i',
        'ó' => 'o',
        'ú' => 'u',
        _ => letter,
    }
}

/// Where the voices of a word are: how many, and which one has the accent.
fn voices(word: &str) -> (usize, Option<usize>) {
    let mut count = 0;
    let mut accent = None;
    let mut before: Option<char> = None;

    for letter in word.chars() {
        if !"aeiouáéíóúü".contains(letter) {
            before = None;
            continue;
        }

        let is_strong = |one: char| "aeoáéíóú".contains(one);
        // `ue`, `ia` are said in one go; `ea`, `ía` in two
        let is_same = before.is_some_and(|last| !(is_strong(last) && is_strong(letter)));

        if !is_same {
            count += 1;
        }
        if plain(letter) != letter {
            accent = Some(count - 1);
        }

        before = Some(letter);
    }

    (count, accent)
}

/// The verb of one with its pronouns at the end (`configúralo`, `llévatelo`), which the
/// dictionary has for few of them. The accent has to be where the verb is said: one that
/// is not there, or is somewhere else, is a mistake.
fn verb_of(word: &str) -> Option<String> {
    const PRONOUNS: [&str; 11] = [
        "me", "te", "se", "nos", "os", "lo", "la", "los", "las", "le", "les",
    ];
    let word = word.to_lowercase();
    let mut verb = word.as_str();

    voices(verb).1?;

    for _ in 0..2 {
        let Some(shorter) = PRONOUNS
            .iter()
            .filter_map(|pronoun| verb.strip_suffix(pronoun))
            .min_by_key(|rest| rest.len())
        else {
            break;
        };

        verb = shorter;

        let (count, accent) = voices(verb);
        let Some(accent) = accent else { break };
        // `envía`: it had an accent of its own
        let is_llana = verb.ends_with(|last: char| "aeiouns".contains(last));
        let said_at = if is_llana { count.checked_sub(2) } else { count.checked_sub(1) };

        if verb.len() > 2 && said_at == Some(accent) {
            let bare: String = verb.chars().map(plain).collect();

            if Language::Es.dictionary().check(&bare) {
                return Some(bare);
            }
            if Language::Es.dictionary().check(verb) {
                return Some(verb.to_string());
            }
        }
    }

    None
}

/// A word of the English of England as the dictionary, which is of America, has it.
fn americans(word: &str) -> Vec<String> {
    const OUR: [&str; 21] = [
        "arbour", "armour", "behaviour", "colour", "endeavour", "favour", "flavour", "glamour",
        "harbour", "honour", "humour", "labour", "neighbour", "odour", "parlour", "rigour",
        "rumour", "savour", "tumour", "vapour", "vigour",
    ];
    const ENDS: [(&str, &str); 14] = [
        ("ise", "ize"),
        ("ised", "ized"),
        ("ises", "izes"),
        ("ising", "izing"),
        ("isation", "ization"),
        ("isations", "izations"),
        ("yse", "yze"),
        ("ysed", "yzed"),
        ("ysing", "yzing"),
        ("centre", "center"),
        ("centres", "centers"),
        ("litres", "liters"),
        ("ogue", "og"),
        ("defence", "defense"),
    ];
    let word = word.to_lowercase();
    let mut found = Vec::new();

    if OUR.iter().any(|one| word.contains(one)) {
        found.push(word.replacen("our", "or", 1));
    }

    for (here, there) in ENDS {
        if let Some(start) = word.strip_suffix(here) {
            found.push(format!("{start}{there}"));
        }
    }

    // `cancelled`, `modelling`
    for end in ["elled", "elling", "eller"] {
        if let Some(start) = word.strip_suffix(end) {
            found.push(format!("{start}{}", end.replacen("ll", "l", 1)));
        }
    }

    found
}

fn is_right(word: &str, languages: &[Language]) -> bool {
    word.chars().count() > LONGEST
        || terms().contains(word.to_lowercase().as_str())
        || languages.iter().any(|language| language.knows(word))
}

/// How far a word is from another: how many letters are put, taken, changed or turned. An
/// accent that is missing is hardly anything.
fn distance(one: &str, other: &str) -> usize {
    let one: Vec<char> = one.to_lowercase().chars().collect();
    let other: Vec<char> = other.to_lowercase().chars().collect();
    let mut rows = vec![vec![0; other.len() + 1]; one.len() + 1];

    for (at, row) in rows.iter_mut().enumerate() {
        row[0] = at * 4;
    }
    for (at, cell) in rows[0].iter_mut().enumerate() {
        *cell = at * 4;
    }

    for a in 1..=one.len() {
        for b in 1..=other.len() {
            let (this, that) = (one[a - 1], other[b - 1]);
            let change = if this == that {
                0
            } else if plain(this) == plain(that) {
                1
            } else {
                4
            };
            let mut best = (rows[a - 1][b] + 4)
                .min(rows[a][b - 1] + 4)
                .min(rows[a - 1][b - 1] + change);

            if a > 1 && b > 1 && this == other[b - 2] && that == one[a - 2] {
                best = best.min(rows[a - 2][b - 2] + 3);
            }

            rows[a][b] = best;
        }
    }

    rows[one.len()][other.len()]
}

/// The words that are in no language that was asked for.
#[tauri::command(async)]
pub fn spelling_check(words: Vec<String>, languages: Vec<Language>) -> Vec<String> {
    if languages.is_empty() {
        return Vec::new();
    }

    words
        .into_iter()
        .take(MOST_WORDS)
        .filter(|word| !is_right(word, &languages))
        .collect()
}

/// What a word may have meant, the nearest first.
#[tauri::command(async)]
pub fn spelling_suggest(word: String, languages: Vec<Language>) -> Vec<String> {
    if word.chars().count() > LONGEST {
        return Vec::new();
    }

    let mut found: Vec<String> = Vec::new();

    for language in languages {
        let mut own = Vec::new();

        language.dictionary().suggest(&word, &mut own);
        found.extend(own);
    }

    let mut seen = BTreeSet::new();

    found.retain(|one| seen.insert(one.clone()));
    found.sort_by_key(|one| distance(&word, one));
    found.truncate(OFFERED);

    found
}

/// The words that are right for a person, and for the project a file is in.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Words {
    pub own: Vec<String>,
    /// The folder of the project; empty out of one.
    pub folder: String,
    pub project: Vec<String>,
    /// The ones of cSpell, which are only read.
    pub others: Vec<String>,
}

fn small_text(path: &Path) -> Option<String> {
    let about = std::fs::metadata(path).ok()?;

    if !about.is_file() || about.len() > MOST || crate::git::leads_to_network(path) {
        return None;
    }

    std::fs::read_to_string(path).ok()
}

fn words_in(text: &str) -> Vec<String> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(String::from)
        .collect()
}

/// The folder of the project a file is in: the nearest one up that is a repository, or has
/// words of its own.
fn project_of(path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() || crate::git::is_network(path) {
        return None;
    }

    path.ancestors()
        .take(FOLDERS_UP)
        .find(|folder| {
            folder.join(".git").exists() || folder.join(PROJECT_FOLDER).join(OWN_FILE).is_file()
        })
        .map(Path::to_path_buf)
}

fn listed(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(String::from)
        .collect()
}

/// The words cSpell has of a project, in its own file or in the settings of VS Code.
fn cspell_words(folder: &Path) -> Vec<String> {
    let read = |name: &str| -> Option<Value> {
        serde_json::from_str(&crate::fonts::plain_json(&small_text(&folder.join(name))?)).ok()
    };
    let mut found = Vec::new();

    for name in ["cspell.json", ".cspell.json", "cSpell.json"] {
        if let Some(own) = read(name) {
            found.extend(listed(own.get("words")));
        }
    }
    if let Some(settings) = read(".vscode/settings.json") {
        found.extend(listed(settings.get("cSpell.words")));
    }

    found.sort();
    found.dedup();

    found
}

fn words_of(dir: &Path, path: Option<&Path>) -> Words {
    let read = |file: PathBuf| words_in(&small_text(&file).unwrap_or_default());
    let project = path.and_then(project_of);

    Words {
        own: read(dir.join(OWN_FILE)),
        folder: project
            .as_deref()
            .map(|folder| folder.to_string_lossy().into_owned())
            .unwrap_or_default(),
        project: project
            .as_deref()
            .map(|folder| read(folder.join(PROJECT_FOLDER).join(OWN_FILE)))
            .unwrap_or_default(),
        others: project.as_deref().map(cspell_words).unwrap_or_default(),
    }
}

/// Adds a word to a file of them, or takes it out, and leaves the rest of it as it is.
fn keep_word(file: &Path, word: &str, is_kept: bool) -> Result<(), AppError> {
    let failed = |error: std::io::Error| {
        AppError::new("spelling.not_written", format!("{}: {error}", file.display()))
            .with("name", file.to_string_lossy())
    };
    let word = word.trim();

    if word.is_empty() || word.starts_with('#') || word.contains(['\n', '\r']) {
        return Ok(());
    }

    // one that cannot be read is not taken for an empty one, and written over
    let text = match std::fs::read_to_string(file) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(failed(error)),
    };
    let is_it = |line: &str| line.trim().to_lowercase() == word.to_lowercase();
    let next = if is_kept {
        if text.lines().any(is_it) {
            return Ok(());
        }

        let end = if text.contains("\r\n") { "\r\n" } else { "\n" };
        let gap = if text.is_empty() || text.ends_with('\n') { "" } else { end };

        format!("{text}{gap}{word}{end}")
    } else {
        text.split_inclusive('\n').filter(|line| !is_it(line)).collect()
    };

    if next == text {
        return Ok(());
    }
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder).map_err(failed)?;
    }

    let half = file.with_extension("tmp");

    std::fs::write(&half, next)
        .and_then(|()| std::fs::rename(&half, file))
        .map_err(failed)
}

/// The words that are right for the person, and for the project a file is in.
#[tauri::command(async)]
pub fn spelling_words(path: Option<String>) -> Words {
    words_of(&crate::config::config_dir(), path.as_deref().map(Path::new))
}

/// Adds a word to the ones of the person, or of the project a file is in; or takes it out.
#[tauri::command(async)]
pub fn spelling_keep(
    word: String,
    path: Option<String>,
    is_project: bool,
    is_kept: bool,
) -> CommandResult<Words> {
    let dir = crate::config::config_dir();
    let path = path.map(PathBuf::from);
    let file = if is_project {
        let folder = path.as_deref().and_then(project_of).ok_or_else(|| {
            AppError::new("spelling.no_project", "the file is in no project")
        })?;
        let file = folder.join(PROJECT_FOLDER).join(OWN_FILE);

        // a link of a repository is not followed out of it
        if crate::git::leads_to_network(&file) {
            return Err(AppError::new("spelling.no_project", "the file is on a network"));
        }

        file
    } else {
        dir.join(OWN_FILE)
    };

    keep_word(&file, &word, is_kept)?;

    Ok(words_of(&dir, path.as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOTH: [Language; 2] = [Language::Es, Language::En];

    fn wrong(text: &str, languages: &[Language]) -> Vec<String> {
        spelling_check(
            text.split_whitespace().map(String::from).collect(),
            languages.to_vec(),
        )
    }

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vektora-words-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);

        std::fs::create_dir_all(&dir).unwrap();

        dir
    }

    #[test]
    fn what_is_well_written_is_not_marked() {
        let es = "El paciente no pudo asistir a la atención porque estaba en el hospital Dígame si \
            debería reemplazarlo configúralo llévatelo envíaselo pregúntales guárdalo hacérselo \
            Ángela diagnósticos hubiéramos además según también rápidamente está cómo";
        let en = "The patient couldn't attend because of the colour of unavailable files behaviour \
            organised cancelled centre";

        assert_eq!(wrong(es, &[Language::Es]), Vec::<String>::new());
        assert_eq!(wrong(en, &[Language::En]), Vec::<String>::new());
        // a word is right in either
        assert_eq!(wrong(&format!("{es} {en}"), &BOTH), Vec::<String>::new());
        assert_eq!(wrong("webhook ObjectScript FHIR interconsulta", &BOTH), Vec::<String>::new());
    }

    #[test]
    fn what_is_not_is_and_the_nearest_is_offered_first() {
        assert_eq!(
            wrong("camion digame configuralo configuraló llevatelo recieve", &BOTH),
            ["camion", "digame", "configuralo", "configuraló", "llevatelo", "recieve"]
        );

        for (word, first) in [
            ("camion", "camión"),
            ("atencion", "atención"),
            ("ospital", "hospital"),
            ("diagnosticos", "diagnósticos"),
            ("recieve", "receive"),
            ("teh", "the"),
        ] {
            assert_eq!(
                spelling_suggest(word.into(), BOTH.to_vec()).first().map(String::as_str),
                Some(first),
                "{word}"
            );
        }
    }

    #[test]
    fn with_no_language_nothing_is_wrong() {
        assert!(wrong("asdf", &[]).is_empty());
        assert_eq!(wrong("hospital camión", &[Language::En]), ["camión"]);
    }

    #[test]
    fn a_word_is_kept_and_the_rest_of_the_file_stays() {
        let dir = folder("own");
        let file = dir.join(OWN_FILE);

        std::fs::write(&file, "# mine\r\nAcme").unwrap();
        keep_word(&file, "zurdito", true).unwrap();
        keep_word(&file, "acme", true).unwrap();

        assert_eq!(std::fs::read_to_string(&file).unwrap(), "# mine\r\nAcme\r\nzurdito\r\n");
        assert_eq!(words_of(&dir, None).own, ["Acme", "zurdito"]);

        keep_word(&file, "ACME", false).unwrap();
        // never one that hides the next, nor two of them
        keep_word(&file, "a\nb", true).unwrap();
        keep_word(&file, "#a", true).unwrap();

        assert_eq!(std::fs::read_to_string(&file).unwrap(), "# mine\r\nzurdito\r\n");

        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_project_has_its_own_and_the_ones_of_cspell() {
        let dir = folder("project");
        let deep = dir.join("src/a");

        std::fs::create_dir_all(&deep).unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::create_dir_all(dir.join(".vscode")).unwrap();
        std::fs::write(dir.join(".vscode/settings.json"), "{ // mine\n\"cSpell.words\": [\"uno\"] }")
            .unwrap();
        std::fs::write(dir.join("cspell.json"), "{ \"words\": [\"dos\"] }").unwrap();

        let path = deep.join("file.md");
        let found = words_of(&folder("none"), Some(&path));

        assert_eq!(found.folder, dir.to_string_lossy());
        assert_eq!(found.others, ["dos", "uno"]);
        // it is not made by being read
        assert!(found.project.is_empty() && !dir.join(PROJECT_FOLDER).exists());

        std::fs::remove_dir_all(dir).unwrap();
    }
}
