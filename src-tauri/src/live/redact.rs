//! Takes the secrets out of what a connection gives, message by message.
//!
//! A secret may come cut in two: the end of one message and the start of the next. What a
//! message ends with is kept in mind, and when it could be the start of a secret it is
//! hidden there and then: what was shown cannot be taken back. A start of fewer than
//! `START` letters says nothing, and is shown; the rest of it is hidden when it comes.

use std::collections::HashMap;
use std::ops::Range;

/// How many letters of a secret are enough to hide them before the rest comes.
const START: usize = 4;

/// The most places a secret is followed through at once.
const MAX_STREAMS: usize = 256;

/// The texts to take out, and how each place of a connection ended.
#[derive(Default)]
pub struct Redactor {
    /// The longest first, for one inside another not to break it.
    hidden: Vec<(String, String)>,
    /// The first byte of each: most of what comes is none of them.
    firsts: Vec<bool>,
    /// What the last message of a place ended with, when a secret may start like that.
    ends: HashMap<String, Vec<u8>>,
}

impl Redactor {
    pub fn new(hidden: Vec<(String, String)>) -> Self {
        let mut redactor = Self::default();

        redactor.hide(hidden);

        redactor
    }

    /// Adds texts to take out from now on.
    pub fn hide(&mut self, hidden: Vec<(String, String)>) {
        self.hidden.extend(hidden);
        crate::broker::longest_first(&mut self.hidden);
        self.firsts = vec![false; 256];
        for (form, _) in &self.hidden {
            if let Some(first) = form.as_bytes().first() {
                self.firsts[usize::from(*first)] = true;
            }
        }
    }

    /// A text that is whole in itself, as an error: nothing is kept of how it ends.
    pub fn whole(&self, text: &str) -> String {
        crate::broker::redact(text, &self.hidden).0
    }

    /// The next bytes of a place, with the secrets out. Says how many were found.
    pub fn bytes(&mut self, place: &str, data: &[u8]) -> (Vec<u8>, usize) {
        let before = self.ends.remove(place).unwrap_or_default();
        let shown = before.len();
        let mut all = before;

        all.extend_from_slice(data);

        let mut out = Vec::with_capacity(data.len());
        let mut count = 0;
        let mut at = 0;
        // where what is not written yet starts
        let mut from = shown;

        while at < all.len() {
            let found = self.firsts.get(usize::from(all[at])) == Some(&true);
            let found = found
                .then(|| {
                    self.hidden
                        .iter()
                        .find(|(form, _)| all[at..].starts_with(form.as_bytes()))
                })
                .flatten();
            let Some((form, label)) = found else {
                at += 1;
                continue;
            };

            out.extend_from_slice(&all[from.min(at.max(shown))..at.max(shown)]);
            out.extend_from_slice(label.as_bytes());
            count += 1;
            at += form.len();
            from = at.max(shown);
        }

        // nothing of a secret that was found is the start of another
        let start = self.start_of_secret(&all[from.min(all.len())..], from == shown, &all);

        if let Some((length, label)) = start {
            let start = all.len() - length;

            if length >= START {
                out.extend_from_slice(&all[from..start.max(from)]);
                out.extend_from_slice(label.as_bytes());
                count += 1;
                from = all.len();
            }

            if self.ends.len() >= MAX_STREAMS {
                self.ends.clear();
            }
            self.ends.insert(place.to_string(), all[start..].to_vec());
        }

        out.extend_from_slice(&all[from.min(all.len())..]);

        (out, count)
    }

    /// How long the start of a secret that a text ends with is, and what is written in its
    /// place. It may have begun in the messages before when none was found in this one.
    fn start_of_secret(
        &self,
        rest: &[u8],
        is_whole: bool,
        all: &[u8],
    ) -> Option<(usize, String)> {
        let text = if is_whole { all } else { rest };
        let longest = self.hidden.first()?.0.len().saturating_sub(1);

        (1..=longest.min(text.len())).rev().find_map(|length| {
            let end = &text[text.len() - length..];

            if !self.firsts[usize::from(end[0])] {
                return None;
            }

            self.hidden
                .iter()
                .find(|(form, _)| form.len() > length && form.as_bytes().starts_with(end))
                .map(|(_, label)| (length, label.clone()))
        })
    }

    /// The next text of a place, with the secrets out. In JSON each value is followed by
    /// its name too: what a service says a word at a time comes in one message each.
    pub fn text(&mut self, place: &str, text: &str) -> (String, usize) {
        if self.hidden.is_empty() {
            return (text.to_string(), 0);
        }

        let (clean, mut count) = self.bytes(place, text.as_bytes());
        // a form starts and ends where a letter does, so what is left is still text
        let mut clean = String::from_utf8_lossy(&clean).into_owned();

        if !clean.trim_start().starts_with(['{', '[']) {
            return (clean, count);
        }

        let mut parts = Vec::new();

        for (name, range) in strings_of(&clean) {
            let (part, found) = self.bytes(&format!("{place}\n{name}"), &clean.as_bytes()[range.clone()]);

            if found > 0 {
                parts.push((range, String::from_utf8_lossy(&part).into_owned()));
                count += found;
            }
        }
        for (range, part) in parts.into_iter().rev() {
            clean.replace_range(range, &part);
        }

        (clean, count)
    }
}

/// Where the values of a JSON text that are strings are, each with the name it goes by.
/// What is not JSON gives what it gives: nothing here depends on it being so.
fn strings_of(text: &str) -> Vec<(String, Range<usize>)> {
    let bytes = text.as_bytes();
    let mut found = Vec::new();
    let mut name = String::new();
    let mut at = 0;

    while at < bytes.len() {
        if bytes[at] != b'"' {
            at += 1;
            continue;
        }

        let start = at + 1;
        let mut end = start;

        while end < bytes.len() && bytes[end] != b'"' {
            end += if bytes[end] == b'\\' { 2 } else { 1 };
        }
        // an escape at the very end leaves no closing mark
        if end >= bytes.len() {
            break;
        }

        let after = bytes[end + 1..]
            .iter()
            .find(|byte| !byte.is_ascii_whitespace());

        if after == Some(&b':') {
            name = text[start..end].to_string();
        } else {
            found.push((name.clone(), start..end));
        }
        at = end + 1;
    }

    found
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "tok_9f8e7d6c5b";

    fn redactor() -> Redactor {
        Redactor::new(crate::broker::disguises("TOKEN", SECRET))
    }

    /// What is shown of a secret that comes in pieces.
    fn shown(pieces: &[&str]) -> Vec<String> {
        let mut redactor = redactor();

        pieces
            .iter()
            .map(|piece| redactor.text("", piece).0)
            .collect()
    }

    #[test]
    fn a_whole_secret_is_taken_out_in_any_of_its_forms() {
        let mut redactor = redactor();
        let encoded = crate::files::base64(SECRET.as_bytes());

        assert_eq!(
            redactor.text("", &format!("a {SECRET} b {encoded}, {SECRET}{SECRET}")),
            (
                "a [secret:TOKEN] b [secret:TOKEN], [secret:TOKEN][secret:TOKEN]".into(),
                4
            )
        );
        assert_eq!(redactor.text("", "nothing here"), ("nothing here".into(), 0));
    }

    #[test]
    fn a_secret_cut_between_messages_is_never_whole() {
        for cut in 1..SECRET.len() {
            let (first, second) = SECRET.split_at(cut);
            let all = shown(&[&format!("is {first}"), &format!("{second} end")]);

            // up to three letters of it say nothing, and the rest is not shown
            assert!(all[0].len() <= "is [secret:TOKEN]".len(), "{all:?}");
            assert!(cut < START || all[0] == "is [secret:TOKEN]", "{all:?}");
            assert_eq!(all[1], "[secret:TOKEN] end", "{all:?}");
        }
    }

    #[test]
    fn a_secret_a_letter_at_a_time_shows_its_first_three_at_most() {
        let letters: Vec<String> = SECRET.chars().map(String::from).collect();
        let pieces: Vec<&str> = letters.iter().map(String::as_str).collect();
        let all = shown(&pieces);

        assert_eq!(&all[..3], ["t", "o", "k"]);
        assert!(all[3..].iter().all(|one| one == "[secret:TOKEN]"), "{all:?}");
    }

    #[test]
    fn a_text_that_only_looked_like_one_goes_on_as_it_is() {
        assert_eq!(shown(&["a to", "wn", "to", "ok"]), ["a to", "wn", "to", "ok"]);
        // two in a row, the second one cut
        assert_eq!(
            shown(&[&format!("{SECRET}tok_9f"), "8e7d6c5b."]),
            ["[secret:TOKEN][secret:TOKEN]", "[secret:TOKEN]."]
        );
    }

    #[test]
    fn a_secret_cut_between_the_values_of_two_json_messages_is_taken_out() {
        assert_eq!(
            shown(&[
                r#"{"id":1,"delta":{"content":"it is tok_9f8"}}"#,
                r#"{"id":2,"delta":{"content":"e7d6c5b, ok"}}"#,
            ]),
            [
                r#"{"id":1,"delta":{"content":"it is [secret:TOKEN]"}}"#,
                r#"{"id":2,"delta":{"content":"[secret:TOKEN], ok"}}"#,
            ]
        );
    }

    #[test]
    fn each_place_is_followed_on_its_own() {
        let mut redactor = redactor();

        redactor.text("a", "tok_9f8e");

        assert_eq!(redactor.text("b", "7d6c5b").0, "7d6c5b");
        assert_eq!(redactor.text("a", "7d6c5b").0, "[secret:TOKEN]");
    }

    #[test]
    fn bytes_that_are_no_text_are_cleaned_as_well() {
        let mut redactor = redactor();
        let (first, second) = SECRET.as_bytes().split_at(6);
        let one = [&[0xff, 0x00], first].concat();
        let two = [second, &[0xfe]].concat();

        assert_eq!(
            redactor.bytes("", &one).0,
            [&[0xff, 0x00], &b"[secret:TOKEN]"[..]].concat()
        );
        assert_eq!(
            redactor.bytes("", &two).0,
            [&b"[secret:TOKEN]"[..], &[0xfe]].concat()
        );
    }

    #[test]
    fn a_broken_json_is_read_without_trouble() {
        for text in ["{\"a", "{\"a\\", "[\"\\\"", "{\"ñ\":\"tok_9f\\", "{\"a\":\"é\"}"] {
            redactor().text("", text);
        }
    }
}
