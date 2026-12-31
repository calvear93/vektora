//! What a statement gives: columns, and rows of cells a page can show with no digit lost.
//! How much of it is taken is decided here, the same for every engine.

use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

use super::error::DbError;
use super::risk::Risk;

/// The largest whole number a page keeps every digit of.
const SAFE: i64 = (1 << 53) - 1;
/// How many bytes of something binary are shown.
const SHOWN_BYTES: usize = 32;
/// How many rows go together, and how many bytes: what is first to come.
const BATCH_ROWS: usize = 200;
const BATCH_BYTES: usize = 256 * 1024;
/// How long a row waits for others.
const BATCH_WAIT: Duration = Duration::from_millis(100);
/// How many notices of a statement are told.
const MAX_NOTICES: usize = 200;

/// What the values of a column are.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ValueKind {
    /// A number that is too long, or has decimals to keep, comes as a text.
    Number,
    #[default]
    Text,
    Bool,
    /// A date, a time, or both, as the server writes it.
    Date,
    Json,
    Binary,
    /// It has no type.
    Null,
}

/// A column of a result.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Column {
    pub name: String,
    /// The type, as the engine calls it.
    #[serde(rename = "type")]
    pub type_name: String,
    pub kind: ValueKind,
}

impl Column {
    /// A column by its name, its type and what its values are.
    pub fn new(name: impl Into<String>, type_name: impl Into<String>, kind: ValueKind) -> Self {
        Self {
            name: name.into(),
            type_name: type_name.into(),
            kind,
        }
    }
}

/// A value. It goes as what it is in JSON, but for two that go as objects:
/// `{"text", "size"}` for a text that was cut, and `{"hex", "size"}` for something binary.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Cell {
    Null,
    Bool(bool),
    /// One that a page can hold with every digit.
    Int(i64),
    Float(f64),
    Text(String),
    /// The beginning of a text, and how many bytes all of it has.
    Cut { text: String, size: usize },
    /// The first bytes, and how many there are.
    Binary { hex: String, size: usize },
}

impl Cell {
    /// A whole number: as a text when a page would lose digits of it.
    pub fn int(value: i64) -> Self {
        if (-SAFE..=SAFE).contains(&value) {
            Self::Int(value)
        } else {
            Self::Text(value.to_string())
        }
    }

    /// A whole number with no sign.
    pub fn unsigned(value: u64) -> Self {
        i64::try_from(value).map_or_else(|_| Self::Text(value.to_string()), Self::int)
    }

    /// A number with a floating point; the ones JSON has no way to write go as texts.
    pub fn float(value: f64) -> Self {
        if value.is_finite() {
            Self::Float(value)
        } else {
            Self::Text(value.to_string())
        }
    }

    /// A number written by a server. One with decimals stays as it was written.
    pub fn number(text: &str) -> Self {
        match text.parse::<i64>() {
            // `007` and `+7` are not numbers but what somebody wrote
            Ok(value) if value.to_string() == text => Self::int(value),
            _ => Self::Text(text.to_string()),
        }
    }

    /// About how many bytes it takes.
    fn size(&self) -> usize {
        match self {
            Self::Null => 4,
            Self::Bool(_) | Self::Int(_) | Self::Float(_) => 8,
            Self::Text(text) => text.len() + 2,
            Self::Cut { text, .. } => text.len() + 24,
            Self::Binary { hex, .. } => hex.len() + 24,
        }
    }
}

/// How much of what comes is taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Limits {
    /// The most rows of each result.
    pub max_rows: usize,
    /// The most bytes of all the results of a run.
    pub max_bytes: usize,
    /// The most bytes of a cell.
    pub max_cell: usize,
    /// Whether something binary comes whole, and not only how it begins.
    pub whole_binary: bool,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_rows: 1000,
            max_bytes: 16 * 1024 * 1024,
            max_cell: 64 * 1024,
            whole_binary: false,
        }
    }
}

impl Limits {
    /// A text, cut when it is too long.
    pub fn text(&self, text: impl Into<String> + AsRef<str>) -> Cell {
        let size = text.as_ref().len();

        if size <= self.max_cell {
            return Cell::Text(text.into());
        }

        let whole = text.as_ref();
        let mut end = self.max_cell;

        while !whole.is_char_boundary(end) {
            end -= 1;
        }

        Cell::Cut {
            text: whole[..end].to_string(),
            size,
        }
    }

    /// The bytes of a text, or of something that is not one.
    pub fn text_bytes(&self, bytes: &[u8]) -> Cell {
        match std::str::from_utf8(bytes) {
            Ok(text) => self.text(text),
            Err(_) => self.binary(bytes),
        }
    }

    /// Something binary: how it begins, or all of it, and its size.
    pub fn binary(&self, bytes: &[u8]) -> Cell {
        let shown = if self.whole_binary {
            bytes.len()
        } else {
            bytes.len().min(SHOWN_BYTES)
        };

        Cell::Binary {
            hex: hex(&bytes[..shown]),
            size: bytes.len(),
        }
    }
}

/// Bytes, as two letters each.
pub(super) fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;

    bytes.iter().fold(String::new(), |mut out, byte| {
        let _ = write!(out, "{byte:02x}");

        out
    })
}

/// A day, from how many have gone since the first of 1970, as `2024-02-29`.
pub(super) fn day(since: i64) -> String {
    // the calendar begins in March, so that the day a leap year adds is the last of it
    let days = since + 719_468;
    let era = days.div_euclid(146_097);
    let day_of_era = days.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 3 } else { month - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);

    format!("{year:04}-{month:02}-{day:02}")
}

/// An hour of a day, from how many parts of it have gone, and how many digits of a second
/// a part has: `04:05:06.700`.
pub(super) fn hour(parts: u64, digits: u8) -> String {
    let scale = 10_u64.pow(u32::from(digits.min(9)));
    let seconds = parts / scale;
    let hour = format!(
        "{:02}:{:02}:{:02}",
        seconds / 3600,
        seconds / 60 % 60,
        seconds % 60
    );

    if digits == 0 {
        hour
    } else {
        format!("{hour}.{:0width$}", parts % scale, width = usize::from(digits))
    }
}

/// Why a result has less than what there was.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Truncated {
    /// There were more rows than asked for.
    Rows,
    /// All of it was too many bytes.
    Bytes,
}

/// What a run tells while it goes on. `statement` is its place in the script, and
/// `result` the one of the result in the statement: one may give several.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Event {
    /// A statement was sent.
    Started {
        statement: usize,
        text: String,
        line: u32,
        risk: Risk,
    },
    /// A result begins. It may come again for the same result, with more columns at the
    /// end (MongoDB): the rows told before have nothing in them.
    Columns {
        statement: usize,
        result: usize,
        columns: Vec<Column>,
    },
    Rows {
        statement: usize,
        result: usize,
        rows: Vec<Vec<Cell>>,
    },
    /// A result is over.
    ResultEnd {
        statement: usize,
        result: usize,
        rows: usize,
        #[serde(skip_serializing_if = "Option::is_none")]
        truncated: Option<Truncated>,
    },
    /// Something the server says besides.
    Notice { statement: usize, text: String },
    /// A statement is over, and how many rows it changed when the server says so.
    Done {
        statement: usize,
        #[serde(skip_serializing_if = "Option::is_none")]
        affected: Option<u64>,
        elapsed_ms: u64,
    },
    Failed {
        statement: usize,
        error: DbError,
        elapsed_ms: u64,
    },
}

/// Where the events of a run go. It is called from a thread of the runtime.
pub type Sink = Arc<dyn Fn(Event) + Send + Sync>;

/// Whether an engine goes on reading.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[must_use]
pub enum Flow {
    More,
    /// What comes is not taken: a read is to be stopped, a write read to its end.
    Enough,
}

struct Page {
    statement: usize,
    result: usize,
    /// Whether a result was begun and is not over.
    is_open: bool,
    rows: Vec<Vec<Cell>>,
    rows_size: usize,
    since: Instant,
    /// How many rows the result has, told or not.
    count: usize,
    truncated: Option<Truncated>,
    /// The bytes of all the results of the run.
    total: usize,
    notices: usize,
    affected: Option<u64>,
}

/// Where an engine leaves what a statement gives. It keeps the limits and joins the rows.
#[derive(Clone)]
pub struct Output {
    sink: Sink,
    pub limits: Limits,
    page: Arc<Mutex<Page>>,
}

impl Output {
    /// One that tells all to `sink`.
    pub fn new(sink: Sink, limits: Limits) -> Self {
        Self {
            sink,
            limits,
            page: Arc::new(Mutex::new(Page {
                statement: 0,
                result: 0,
                is_open: false,
                rows: Vec::new(),
                rows_size: 0,
                since: Instant::now(),
                count: 0,
                truncated: None,
                total: 0,
                notices: 0,
                affected: None,
            })),
        }
    }

    pub(super) fn tell(&self, event: Event) {
        (self.sink)(event);
    }

    /// Begins with a statement.
    pub(super) fn begin(&self, statement: usize) {
        let mut page = self.page.lock();

        page.statement = statement;
        page.result = 0;
        page.is_open = false;
        page.notices = 0;
        page.affected = None;
        page.rows.clear();
        page.rows_size = 0;
    }

    /// Begins a result; one that was open ends.
    pub fn columns(&self, columns: Vec<Column>) {
        self.end_result();

        let mut page = self.page.lock();

        page.is_open = true;
        page.count = 0;
        page.truncated = None;
        page.since = Instant::now();
        self.tell(Event::Columns {
            statement: page.statement,
            result: page.result,
            columns,
        });
    }

    /// Says again the columns of the result that is open, with some more at the end.
    pub fn more_columns(&self, columns: Vec<Column>) {
        let mut page = self.page.lock();

        self.flush(&mut page);
        self.tell(Event::Columns {
            statement: page.statement,
            result: page.result,
            columns,
        });
    }

    /// Whether more rows of the result are taken.
    pub fn has_room(&self) -> bool {
        self.page.lock().truncated.is_none()
    }

    /// Takes a row of the result that is open.
    pub fn row(&self, cells: Vec<Cell>) -> Flow {
        let mut page = self.page.lock();

        if page.truncated.is_some() {
            return Flow::Enough;
        }
        if page.count >= self.limits.max_rows {
            page.truncated = Some(Truncated::Rows);
            self.flush(&mut page);

            return Flow::Enough;
        }

        let size = cells.iter().map(Cell::size).sum::<usize>() + 2;

        if page.total + size > self.limits.max_bytes {
            page.truncated = Some(Truncated::Bytes);
            self.flush(&mut page);

            return Flow::Enough;
        }

        page.total += size;
        page.rows_size += size;
        page.count += 1;
        page.rows.push(cells);

        if page.rows.len() >= BATCH_ROWS
            || page.rows_size >= BATCH_BYTES
            || page.since.elapsed() >= BATCH_WAIT
        {
            self.flush(&mut page);
        }

        Flow::More
    }

    /// Says that a result was cut by who gave it.
    pub fn cut(&self, why: Truncated) {
        self.page.lock().truncated.get_or_insert(why);
    }

    fn flush(&self, page: &mut Page) {
        page.since = Instant::now();
        page.rows_size = 0;
        if !page.rows.is_empty() {
            self.tell(Event::Rows {
                statement: page.statement,
                result: page.result,
                rows: std::mem::take(&mut page.rows),
            });
        }
    }

    /// Ends the result that is open, when there is one.
    pub fn end_result(&self) {
        let mut page = self.page.lock();

        if !page.is_open {
            return;
        }
        self.flush(&mut page);
        self.tell(Event::ResultEnd {
            statement: page.statement,
            result: page.result,
            rows: page.count,
            truncated: page.truncated,
        });
        page.is_open = false;
        page.result += 1;
    }

    /// Something the server says besides the rows.
    pub fn notice(&self, text: impl Into<String>) {
        let mut page = self.page.lock();

        page.notices += 1;
        if page.notices <= MAX_NOTICES {
            self.tell(Event::Notice {
                statement: page.statement,
                text: text.into(),
            });
        }
    }

    /// How many rows were changed; one after another add up.
    pub fn affected(&self, count: u64) {
        let mut page = self.page.lock();

        page.affected = Some(page.affected.unwrap_or(0) + count);
    }

    pub(super) fn total_affected(&self) -> Option<u64> {
        self.page.lock().affected
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    #[test]
    fn a_day_is_told_by_its_number() {
        for (since, told) in [
            (0, "1970-01-01"),
            (-1, "1969-12-31"),
            (19_782, "2024-02-29"),
            (19_783, "2024-03-01"),
            (-719_162, "0001-01-01"),
            (-25_567, "1900-01-01"),
            (2_932_896, "9999-12-31"),
        ] {
            assert_eq!(day(since), told);
        }
        assert_eq!(hour(14_706_700, 3), "04:05:06.700");
        assert_eq!(hour(86_399, 0), "23:59:59");
    }

    /// An output that keeps what it is told.
    pub fn kept(limits: Limits) -> (Output, Arc<Mutex<Vec<Event>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let told = events.clone();
        let sink: Sink = Arc::new(move |event| told.lock().push(event));

        (Output::new(sink, limits), events)
    }

    /// The rows of all the results.
    pub fn rows_of(events: &[Event]) -> Vec<Vec<Cell>> {
        events
            .iter()
            .filter_map(|event| match event {
                Event::Rows { rows, .. } => Some(rows.clone()),
                _ => None,
            })
            .flatten()
            .collect()
    }

    #[test]
    fn no_digit_is_lost() {
        let json = |cell: Cell| serde_json::to_string(&cell).unwrap();

        assert_eq!(json(Cell::int(9_007_199_254_740_991)), "9007199254740991");
        assert_eq!(json(Cell::int(9_007_199_254_740_992)), r#""9007199254740992""#);
        assert_eq!(json(Cell::int(i64::MIN)), r#""-9223372036854775808""#);
        assert_eq!(json(Cell::unsigned(u64::MAX)), r#""18446744073709551615""#);
        assert_eq!(json(Cell::number("-42")), "-42");
        assert_eq!(json(Cell::number("0.10")), r#""0.10""#);
        assert_eq!(json(Cell::number("007")), r#""007""#);
        assert_eq!(
            json(Cell::number("123456789012345678901234567890.123")),
            r#""123456789012345678901234567890.123""#
        );
        assert_eq!(json(Cell::float(0.1)), "0.1");
        assert_eq!(json(Cell::float(f64::NAN)), r#""NaN""#);
        assert_eq!(json(Cell::float(f64::INFINITY)), r#""inf""#);
    }

    #[test]
    fn what_is_long_is_cut_and_what_is_binary_is_shown_short() {
        let limits = Limits {
            max_cell: 5,
            ..Limits::default()
        };
        let json = |cell: Cell| serde_json::to_string(&cell).unwrap();

        assert_eq!(json(limits.text("cinco")), r#""cinco""#);
        // a letter of two bytes is not broken
        assert_eq!(json(limits.text("abcdñz")), r#"{"text":"abcd","size":7}"#);
        assert_eq!(
            json(limits.text_bytes(&[0xff, 0, 1])),
            r#"{"hex":"ff0001","size":3}"#
        );
        assert_eq!(
            Limits::default().binary(&[7; 1000]),
            Cell::Binary {
                hex: "07".repeat(32),
                size: 1000
            }
        );
    }

    #[test]
    fn rows_go_in_pages_until_there_are_enough() {
        let (output, events) = kept(Limits {
            max_rows: 450,
            ..Limits::default()
        });

        output.begin(3);
        output.columns(vec![Column::new("n", "int", ValueKind::Number)]);
        for index in 0..450 {
            assert_eq!(output.row(vec![Cell::int(index)]), Flow::More);
        }
        assert!(output.has_room());
        assert_eq!(output.row(vec![Cell::int(450)]), Flow::Enough);
        assert_eq!(output.row(vec![Cell::int(451)]), Flow::Enough);
        output.end_result();
        output.end_result();

        let events = events.lock();

        assert_eq!(rows_of(&events).len(), 450);
        assert!(events.len() >= 5, "{}", events.len());
        assert_eq!(
            events.last(),
            Some(&Event::ResultEnd {
                statement: 3,
                result: 0,
                rows: 450,
                truncated: Some(Truncated::Rows)
            })
        );
    }

    #[test]
    fn a_result_that_ends_just_at_the_limit_is_whole() {
        let (output, events) = kept(Limits {
            max_rows: 2,
            ..Limits::default()
        });

        output.columns(Vec::new());
        assert_eq!(output.row(vec![Cell::Null]), Flow::More);
        assert_eq!(output.row(vec![Cell::Null]), Flow::More);
        output.end_result();
        assert!(matches!(
            events.lock().last(),
            Some(Event::ResultEnd {
                truncated: None,
                rows: 2,
                ..
            })
        ));
    }

    #[test]
    fn the_bytes_are_of_all_the_results_together() {
        let (output, events) = kept(Limits {
            max_bytes: 250,
            ..Limits::default()
        });
        let row = || vec![Cell::Text("x".repeat(96))];

        output.columns(Vec::new());
        assert_eq!(output.row(row()), Flow::More);
        output.columns(Vec::new());
        assert_eq!(output.row(row()), Flow::More);
        assert_eq!(output.row(row()), Flow::Enough);
        output.end_result();
        assert!(matches!(
            events.lock().last(),
            Some(Event::ResultEnd {
                result: 1,
                rows: 1,
                truncated: Some(Truncated::Bytes),
                ..
            })
        ));
    }

    #[test]
    fn an_event_is_read_by_a_page() {
        let json = |event: Event| serde_json::to_value(event).unwrap();

        assert_eq!(
            json(Event::Done {
                statement: 1,
                affected: Some(3),
                elapsed_ms: 12
            }),
            serde_json::json!({"type": "done", "statement": 1, "affected": 3, "elapsedMs": 12})
        );
        assert_eq!(
            json(Event::Columns {
                statement: 0,
                result: 0,
                columns: vec![Column::new("a", "int4", ValueKind::Number)]
            }),
            serde_json::json!({
                "type": "columns", "statement": 0, "result": 0,
                "columns": [{"name": "a", "type": "int4", "kind": "number"}]
            })
        );
    }
}
