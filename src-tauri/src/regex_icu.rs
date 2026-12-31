//! Expressions run by ICU, the library ObjectScript uses for its own. Windows brings it
//! (`icuin.dll`), so nothing goes with the app; the version is told, since the one of an
//! IRIS may be another.

use serde::{Deserialize, Serialize};

use crate::error::{AppError, CommandResult};

/// The longest text that is read, in units of UTF-16.
const MAX_TEXT: usize = 4_000_000;

/// What is asked: an expression and the texts to try it on.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Ask {
    /// Texts that only have to be told whether they match.
    pub cases: Vec<String>,
    /// `i`, `m`, `s`, `x`, and `g` for all the matches.
    pub flags: String,
    pub pattern: String,
    pub text: String,
}

/// From where to where, in units of UTF-16: the ones the window counts in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Span {
    pub from: i32,
    pub to: i32,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Match {
    pub from: i32,
    pub to: i32,
    /// Where each group is; nothing for one that took no part.
    pub groups: Vec<Option<Span>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub enum Answer {
    Done { cases: Vec<bool>, is_cut: bool, matches: Vec<Match>, ms: f64 },
    Error { message: String, #[serde(skip_serializing_if = "Option::is_none")] at: Option<usize> },
    /// It took too long, and was stopped.
    Late,
}

/// The version of the ICU of the system: `72.1`; nothing where there is none.
#[tauri::command]
pub fn regex_icu_version() -> Option<String> {
    #[cfg(windows)]
    return Some(icu::version());
    #[cfg(not(windows))]
    None
}

/// Runs an expression.
#[tauri::command(async)]
pub fn regex_icu_run(ask: Ask) -> CommandResult<Answer> {
    if ask.text.len() > MAX_TEXT {
        return Err(AppError::new("regex.long", "the text is too long"));
    }

    #[cfg(windows)]
    return Ok(icu::run(&ask));
    #[cfg(not(windows))]
    Err(AppError::new("regex.none", "this system has no ICU"))
}

#[cfg(windows)]
mod icu {
    use std::ffi::CStr;
    use std::time::{Duration, Instant};

    use windows_sys::Win32::Globalization::{
        u_errorName, u_getVersion, uregex_close, uregex_end, uregex_find, uregex_findNext, uregex_groupCount,
        uregex_open, uregex_setText, uregex_setTimeLimit, uregex_start, UErrorCode, UParseError,
        URegularExpression, UREGEX_CASE_INSENSITIVE, UREGEX_COMMENTS, UREGEX_DOTALL,
        UREGEX_ERROR_ON_UNKNOWN_ESCAPES, UREGEX_MULTILINE, U_REGEX_TIME_OUT,
    };

    use super::{Answer, Ask, Match, Span};

    /// The most matches that are told.
    pub const MOST: usize = 2000;

    /// How long all of it may take.
    const LIMIT: Duration = Duration::from_millis(1000);

    pub fn version() -> String {
        let mut parts = [0u8; 4];

        // SAFETY: it writes four bytes, which is what there is
        unsafe { u_getVersion(parts.as_mut_ptr()) };

        format!("{}.{}", parts[0], parts[1])
    }

    /// Why something was not done: too long, or what ICU calls it.
    enum Fault {
        Late,
        Other(UErrorCode),
    }

    fn check(status: UErrorCode) -> Result<(), Fault> {
        match status {
            // the ones under zero are only warnings
            code if code <= 0 => Ok(()),
            U_REGEX_TIME_OUT => Err(Fault::Late),
            code => Err(Fault::Other(code)),
        }
    }

    fn name_of(code: UErrorCode) -> String {
        // SAFETY: it gives a text of its own that is never freed
        let name = unsafe { CStr::from_ptr(u_errorName(code).cast()) };

        name.to_string_lossy().into_owned()
    }

    /// An expression that was read; closed when it goes.
    struct Regex(*mut URegularExpression);

    impl Drop for Regex {
        fn drop(&mut self) {
            // SAFETY: it was opened by `open`, and nothing else closes it
            unsafe { uregex_close(self.0) };
        }
    }

    impl Regex {
        fn open(pattern: &[u16], flags: u32) -> Result<Self, (UErrorCode, UParseError)> {
            // SAFETY: a structure of plain numbers
            let mut place: UParseError = unsafe { std::mem::zeroed() };
            let mut status: UErrorCode = 0;
            // SAFETY: the pattern is as long as it is said, and is copied by ICU
            let regex = unsafe {
                uregex_open(pattern.as_ptr(), pattern.len() as i32, flags, &mut place, &mut status)
            };

            if status > 0 || regex.is_null() {
                return Err((status, place));
            }

            Ok(Self(regex))
        }

        /// Sets the text to look in. ICU does not copy it: the caller keeps it while it
        /// is looked in.
        fn look_in(&self, text: &[u16], until: Instant) -> Result<(), Fault> {
            let left = until.saturating_duration_since(Instant::now()).as_millis() as i32;
            let mut status: UErrorCode = 0;

            if left == 0 {
                return Err(Fault::Late);
            }

            // SAFETY: the text is as long as it is said, and outlives the search
            unsafe {
                uregex_setTimeLimit(self.0, left, &mut status);
                uregex_setText(self.0, text.as_ptr(), text.len() as i32, &mut status);
            }

            check(status)
        }

        fn next(&self, is_first: bool) -> Result<bool, Fault> {
            let mut status: UErrorCode = 0;
            // SAFETY: `look_in` gave it a text that is still there
            let found = unsafe {
                if is_first { uregex_find(self.0, 0, &mut status) } else { uregex_findNext(self.0, &mut status) }
            };

            check(status)?;

            Ok(found != 0)
        }

        /// Where a group of the last match is; the whole of it is the group 0.
        fn span(&self, group: i32) -> Result<Option<Span>, Fault> {
            let mut status: UErrorCode = 0;
            // SAFETY: there is a match: the last search found one
            let (from, to) = unsafe {
                (uregex_start(self.0, group, &mut status), uregex_end(self.0, group, &mut status))
            };

            check(status)?;

            Ok((from >= 0).then_some(Span { from, to }))
        }

        fn groups(&self) -> i32 {
            let mut status: UErrorCode = 0;

            // SAFETY: it only reads the expression
            unsafe { uregex_groupCount(self.0, &mut status) }
        }
    }

    fn flags_of(letters: &str) -> u32 {
        let all = [
            ('i', UREGEX_CASE_INSENSITIVE),
            ('m', UREGEX_MULTILINE),
            ('s', UREGEX_DOTALL),
            ('x', UREGEX_COMMENTS),
        ];

        all.iter()
            .filter(|(letter, _)| letters.contains(*letter))
            .fold(UREGEX_ERROR_ON_UNKNOWN_ESCAPES as u32, |sum, (_, flag)| sum | *flag as u32)
    }

    /// The place of what is wrong, from the start of the expression: ICU tells it by its
    /// line when the expression has several.
    fn place_of(pattern: &[u16], UParseError { line, offset, .. }: &UParseError) -> Option<usize> {
        let offset = usize::try_from(*offset).ok()?;
        let start = match usize::try_from(*line).unwrap_or(0) {
            0 | 1 => 0,
            line => pattern
                .iter()
                .enumerate()
                .filter(|(_, unit)| **unit == u16::from(b'\n'))
                .nth(line - 2)
                .map_or(0, |(at, _)| at + 1),
        };

        // it is after what is wrong
        Some((start + offset).saturating_sub(1).min(pattern.len()))
    }

    fn search(regex: &Regex, ask: &Ask, until: Instant) -> Result<(Vec<Match>, bool, Vec<bool>), Fault> {
        let text: Vec<u16> = ask.text.encode_utf16().collect();
        let most = if ask.flags.contains('g') { MOST } else { 1 };
        let groups = regex.groups();
        let mut matches = Vec::new();
        let mut is_cut = false;

        regex.look_in(&text, until)?;

        while regex.next(matches.is_empty())? {
            if matches.len() == most {
                is_cut = most > 1;
                break;
            }
            // the limit of ICU is of each search: there may be thousands
            if Instant::now() > until {
                return Err(Fault::Late);
            }

            let Some(Span { from, to }) = regex.span(0)? else { break };
            let groups = (1..=groups).map(|group| regex.span(group)).collect::<Result<_, _>>()?;

            matches.push(Match { from, to, groups });

            if most == 1 {
                break;
            }
        }

        let cases = ask
            .cases
            .iter()
            .map(|case| {
                let case: Vec<u16> = case.encode_utf16().collect();

                regex.look_in(&case, until)?;
                regex.next(true)
            })
            .collect::<Result<_, _>>()?;

        Ok((matches, is_cut, cases))
    }

    pub fn run(ask: &Ask) -> Answer {
        let start = Instant::now();
        let pattern: Vec<u16> = ask.pattern.encode_utf16().collect();

        // ICU takes one with nothing in it for a mistake; it matches everywhere, as in the
        // other engine
        let empty: Vec<u16> = "(?:)".encode_utf16().collect();
        let read = if pattern.is_empty() { &empty } else { &pattern };

        let regex = match Regex::open(read, flags_of(&ask.flags)) {
            Ok(regex) => regex,
            Err((code, place)) => {
                return Answer::Error { message: name_of(code), at: place_of(&pattern, &place) }
            }
        };

        match search(&regex, ask, start + LIMIT) {
            Ok((matches, is_cut, cases)) => {
                Answer::Done { cases, is_cut, matches, ms: start.elapsed().as_secs_f64() * 1000.0 }
            }
            Err(Fault::Late) => Answer::Late,
            Err(Fault::Other(code)) => Answer::Error { message: name_of(code), at: None },
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    fn ask(pattern: &str, flags: &str, text: &str, cases: &[&str]) -> Answer {
        icu::run(&Ask {
            cases: cases.iter().map(ToString::to_string).collect(),
            flags: flags.into(),
            pattern: pattern.into(),
            text: text.into(),
        })
    }

    #[test]
    fn it_tells_each_match_and_its_groups() {
        let Answer::Done { cases, is_cut, matches, .. } =
            ask(r"(a)|b(?<n>\d++)", "gi", "ñ😀A b12", &["b1", "x"])
        else {
            panic!("it did not end well");
        };

        // in units of UTF-16: the face takes two
        assert_eq!(
            matches,
            [
                Match { from: 3, to: 4, groups: vec![Some(Span { from: 3, to: 4 }), None] },
                Match { from: 5, to: 8, groups: vec![None, Some(Span { from: 6, to: 8 })] },
            ]
        );
        assert_eq!(cases, [true, false]);
        assert!(!is_cut);
    }

    #[test]
    fn matches_with_nothing_in_them_end() {
        let Answer::Done { matches, .. } = ask("x*", "g", "axb", &[]) else { panic!() };

        assert_eq!(matches.iter().map(|one| (one.from, one.to)).collect::<Vec<_>>(), [(0, 0), (1, 2), (2, 2), (3, 3)]);

        let Answer::Done { matches, .. } = ask("", "", "ab", &[]) else { panic!() };

        assert_eq!(matches.len(), 1);
    }

    #[test]
    fn what_is_wrong_says_where() {
        let Answer::Error { message, at } = ask("ab(c", "", "", &[]) else { panic!() };

        assert_eq!(message, "U_REGEX_MISMATCHED_PAREN");
        assert!(at.is_some_and(|at| at >= 2 && at <= 4), "{at:?}");

        let Answer::Error { at, .. } = ask("ab\nc**", "", "", &[]) else { panic!() };

        assert!(at.is_some_and(|at| at >= 4), "{at:?}");
    }

    #[test]
    fn one_that_never_ends_is_stopped() {
        let start = std::time::Instant::now();

        assert!(matches!(ask("^(a+)+$", "", &format!("{}!", "a".repeat(60)), &[]), Answer::Late));
        assert!(start.elapsed().as_secs() < 5);
    }

    #[test]
    fn the_version_is_told() {
        assert!(regex_icu_version().is_some_and(|version| version.starts_with(|c: char| c.is_ascii_digit())));
    }

    #[test]
    fn it_answers_as_the_window_reads_it() {
        let json = serde_json::to_value(ask("(a)|b", "g", "b", &[])).unwrap();

        assert_eq!(json["kind"], "done");
        assert_eq!(json["isCut"], false);
        assert_eq!(json["matches"][0]["groups"][0], serde_json::Value::Null);
    }
}
