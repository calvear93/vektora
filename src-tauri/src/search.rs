//! A text looked for inside the files of a folder.
//!
//! It goes through the same files as "go to file" (`files::walk`), reads the ones that
//! are text and not too big, and stops at a number of lines, at a time, or as soon as
//! another search starts. What it gives says where it stopped: the next part goes on there.

use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::files;

/// The biggest file that is read.
const FILE_BYTES: u64 = 1024 * 1024;

/// How much of a file is looked at to tell text from anything else.
const SNIFF: usize = 8 * 1024;

/// The lines a part has, give or take those of its last file, and the most of one file.
const HITS: usize = 200;
const HITS_PER_FILE: usize = 5;

/// The most of a line that is given, and how much of it goes before what was found.
const EXCERPT: usize = 200;
const BEFORE: usize = 40;

/// The most time a part of a search takes.
pub const TIME: Duration = Duration::from_secs(2);

/// How many files are read at a time.
const READERS: usize = 4;

/// A line that has the text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    /// The file, as its path from the folder with `/`.
    pub path: String,
    /// The line, from 1.
    pub line: usize,
    /// The line, or the part of it around what was found.
    pub text: String,
}

/// A part of what a search finds.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub hits: Vec<Hit>,
    /// The last file that was looked into, when there are more after it.
    pub after: Option<String>,
}

/// A letter as it is compared: in lower case and without the accents of the languages
/// of western Europe. One letter gives one, so a place in a text stays the same.
fn fold_letter(letter: char) -> char {
    if letter.is_ascii() {
        return letter.to_ascii_lowercase();
    }

    let lower = letter.to_lowercase().next().unwrap_or(letter);

    match lower {
        'à'..='å' => 'a',
        'ç' => 'c',
        'è'..='ë' => 'e',
        'ì'..='ï' => 'i',
        'ñ' => 'n',
        'ò'..='ö' => 'o',
        'ù'..='ü' => 'u',
        'ý' | 'ÿ' => 'y',
        _ => lower,
    }
}

fn fold(text: &str) -> String {
    text.chars().map(fold_letter).collect()
}

/// The part of a line around what was found, with no blanks at its ends.
fn excerpt(line: &str, at: usize) -> String {
    let start = at.saturating_sub(BEFORE);
    let blanks = line.chars().take_while(|letter| letter.is_whitespace()).count();
    let start = if start <= blanks { 0 } else { start };

    line.chars()
        .skip(start)
        .take(EXCERPT)
        .collect::<String>()
        .trim()
        .to_string()
}

/// The lines of a file that have the text; none for what is no text, or too big.
fn search_file(root: &Path, path: &str, wanted: &str) -> Vec<Hit> {
    let file = root.join(path);

    if !fs::metadata(&file).is_ok_and(|meta| meta.len() <= FILE_BYTES) {
        return Vec::new();
    }

    let Ok(bytes) = fs::read(&file) else {
        return Vec::new();
    };

    if bytes[..bytes.len().min(SNIFF)].contains(&0) {
        return Vec::new();
    }

    let text = String::from_utf8_lossy(&bytes);
    let folded = fold(&text);

    // most files do not have it: they are told apart before their lines are
    if !folded.contains(wanted) {
        return Vec::new();
    }

    folded
        .lines()
        .zip(text.lines())
        .enumerate()
        .filter_map(|(index, (folded, line))| {
            let at = folded.find(wanted)?;

            Some(Hit {
                path: path.to_string(),
                line: index + 1,
                text: excerpt(line, folded[..at].chars().count()),
            })
        })
        .take(HITS_PER_FILE)
        .collect()
}

/// The lines that have a text, in the files under a folder, the nearest files first.
/// Case and accents aside; the text is taken as it is, not as a pattern.
///
/// `after` is where the part before stopped. When that file is gone it starts over: some
/// lines come twice, and none is missed.
///
/// `is_wanted` says whether somebody still waits for it: once nobody does, it stops
/// and gives nothing.
pub fn search(
    root: &Path,
    query: &str,
    after: Option<&str>,
    limit: usize,
    time: Duration,
    is_wanted: impl Fn() -> bool + Sync,
) -> Result<Found, String> {
    let wanted = fold(query.trim());

    if wanted.is_empty() {
        return Ok(Found::default());
    }

    let start = Instant::now();
    let paths = files::walk(root, limit)?;
    let from = after
        .and_then(|last| paths.iter().position(|path| path == last))
        .map_or(0, |last| last + 1);
    let next = AtomicUsize::new(from);
    let found = AtomicUsize::new(0);
    let is_over = AtomicBool::new(false);
    let read = || {
        let mut hits = Vec::new();

        while !is_over.load(Ordering::Relaxed) {
            let index = next.fetch_add(1, Ordering::Relaxed);
            let Some(path) = paths.get(index) else {
                break;
            };
            let of_file = search_file(root, path, &wanted);
            let count = found.fetch_add(of_file.len(), Ordering::Relaxed) + of_file.len();

            hits.extend(of_file.into_iter().map(|hit| (index, hit)));

            if count >= HITS || start.elapsed() >= time || !is_wanted() {
                is_over.store(true, Ordering::Relaxed);
            }
        }

        hits
    };
    let mut hits: Vec<(usize, Hit)> = thread::scope(|scope| {
        let readers: Vec<_> = (0..READERS).map(|_| scope.spawn(read)).collect();

        readers
            .into_iter()
            .flat_map(|reader| reader.join().unwrap_or_default())
            .collect()
    });

    if !is_wanted() {
        return Ok(Found::default());
    }

    // each reader took its files as they came: they go back to the order of the folder
    hits.sort_by_key(|(index, hit)| (*index, hit.line));

    // every file that was taken was read whole: the next part starts at the one after
    let mut end = next.into_inner().min(paths.len());

    // the files past the one that fills the part are left for the next
    if let Some(&(last, _)) = hits.get(HITS - 1) {
        end = last + 1;
        hits.retain(|(index, _)| *index < end);
    }

    Ok(Found {
        hits: hits.into_iter().map(|(_, hit)| hit).collect(),
        after: (end > 0 && end < paths.len()).then(|| paths[end - 1].clone()),
    })
}

#[cfg(test)]
mod tests {
    use tempfile::TempDir;

    use super::*;

    fn folder(files: &[(&str, &[u8])]) -> TempDir {
        let dir = TempDir::new().unwrap();

        for (path, bytes) in files {
            let file = dir.path().join(path);

            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, bytes).unwrap();
        }

        dir
    }

    fn find(dir: &TempDir, query: &str) -> Vec<Hit> {
        search(dir.path(), query, None, 1000, TIME, || true)
            .unwrap()
            .hits
    }

    #[test]
    fn gives_the_lines_that_have_the_text_case_and_accents_aside() {
        let dir = folder(&[
            ("notes.md", "# Title\n\n   La sesión quedó abierta\r\n".as_bytes()),
            ("src/deep.rs", b"let SESION = 1;\n"),
        ]);

        assert_eq!(
            find(&dir, "sesion"),
            [
                Hit {
                    path: "notes.md".into(),
                    line: 3,
                    text: "La sesión quedó abierta".into()
                },
                Hit {
                    path: "src/deep.rs".into(),
                    line: 1,
                    text: "let SESION = 1;".into()
                },
            ]
        );
        assert_eq!(find(&dir, "SESIÓN QUEDÓ").len(), 1);
        // it is a text, not a pattern
        assert!(find(&dir, "ses.on").is_empty());
        assert!(find(&dir, "  ").is_empty());
    }

    #[test]
    fn leaves_out_what_is_no_text_what_is_too_big_and_what_tools_make() {
        let big = vec![b'a'; FILE_BYTES as usize + 1];
        let dir = folder(&[
            ("image.bin", b"\0\0needle aaaa"),
            ("big.txt", &big),
            ("node_modules/x/index.js", b"needle aaaa"),
            ("kept.txt", b"needle aaaa"),
        ]);
        let paths: Vec<_> = find(&dir, "aaaa").into_iter().map(|hit| hit.path).collect();

        assert_eq!(paths, ["kept.txt"]);
    }

    #[test]
    fn gives_a_few_lines_of_each_file_by_parts() {
        let many = "needle\n".repeat(50);
        let names: Vec<String> = (0..60).map(|index| format!("{index:02}.txt")).collect();
        let files: Vec<(&str, &[u8])> = names
            .iter()
            .map(|name| (name.as_str(), many.as_bytes()))
            .collect();
        let dir = folder(&files);
        let part = |after: Option<&str>| {
            search(dir.path(), "needle", after, 1000, TIME, || true).unwrap()
        };
        let Found { hits, after } = part(None);

        assert_eq!(hits.len(), HITS);
        assert_eq!(after.as_deref(), Some("39.txt"));
        assert_eq!(
            hits.iter().filter(|hit| hit.path == "00.txt").count(),
            HITS_PER_FILE
        );
        assert_eq!(hits[HITS_PER_FILE].path, "01.txt");

        // it goes on where it stopped, up to the last file
        let rest = part(after.as_deref());

        assert_eq!(rest.hits.len(), 20 * HITS_PER_FILE);
        assert_eq!(rest.hits[0].path, "40.txt");
        assert_eq!(rest.after, None);
        // the file it stopped at is gone: it starts over
        assert_eq!(part(Some("gone.txt")).hits[0].path, "00.txt");
    }

    #[test]
    fn goes_on_after_what_it_had_time_for() {
        let names: Vec<String> = (0..30).map(|index| format!("{index:02}.txt")).collect();
        let files: Vec<(&str, &[u8])> = names
            .iter()
            .map(|name| (name.as_str(), b"needle".as_slice()))
            .collect();
        let dir = folder(&files);
        let mut after = None;
        let mut found = Vec::new();

        // with no time at all, each part still reads a file for each reader
        loop {
            let part = search(
                dir.path(),
                "needle",
                after.as_deref(),
                1000,
                Duration::ZERO,
                || true,
            )
            .unwrap();

            found.extend(part.hits.into_iter().map(|hit| hit.path));
            after = part.after;

            if after.is_none() {
                break;
            }
        }

        assert_eq!(found, names);
    }

    #[test]
    fn cuts_a_long_line_around_what_was_found() {
        let line = format!("{}needle{}", "x".repeat(500), "y".repeat(500));
        let hits = find(&folder(&[("min.js", line.as_bytes())]), "needle");

        assert_eq!(hits[0].text.chars().count(), EXCERPT);
        assert!(hits[0].text[..BEFORE + 6].ends_with("needle"));
    }

    #[test]
    fn stops_when_nobody_waits_for_it_any_more() {
        let dir = folder(&[("a.txt", b"needle")]);

        assert_eq!(
            search(dir.path(), "needle", None, 10, TIME, || false).unwrap(),
            Found::default()
        );
    }

    #[test]
    fn looks_in_no_folder_of_another_machine() {
        assert!(search(Path::new(r"\\evil\share"), "x", None, 10, TIME, || true).is_err());
    }
}
