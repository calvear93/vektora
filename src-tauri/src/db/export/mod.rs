//! Takes a table, or what a query gives, to a file: page by page, with nothing of it kept in
//! memory. After each page what was written is noted down, and one that was cut goes on from
//! there with no row twice and none left out.
//!
//! - `sql`: how a page is asked for, in the words of each engine.
//! - `write`: how rows are written, and where the file is good up to.
//! - `lanes`: a table read in many places at once.
//! - `run`: the pages one after another, what is tried again and what is noted down.

mod lanes;
mod run;
mod sql;
#[cfg(test)]
mod tests;
mod write;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

pub use lanes::{lane_file, Lane, Stretch};
pub use run::{run, Control, Pages, PoolPages};
pub(in crate::db) use sql::literal;
pub use sql::{has_stretches, usual};

use super::tree::Step;
use super::DbError;

/// What is taken.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Source {
    /// A table or a view, only with the rows that are so when there is a condition.
    Table {
        path: Vec<Step>,
        #[serde(default)]
        condition: String,
    },
    /// What a statement that reads gives.
    Query { text: String },
}

/// How it is read.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Strategy {
    /// The rows that come after the last one, by a key. The page ten thousand is as fast as
    /// the first.
    #[default]
    Key,
    /// The same, with many at once, each in a stretch of the key.
    Range,
    /// One statement, read to its end. It cannot go on from the middle.
    Stream,
    /// So many rows after so many others, in an order. Each page is slower.
    Offset,
}

/// A column of the file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct ColumnTo {
    /// The column it comes from; none for a value that is always the same.
    pub from: Option<String>,
    /// How it is called in the file. In JSON, a point in it makes an object.
    pub name: String,
    pub format: ColumnFormat,
    /// The value of one that comes from no column.
    pub fixed: String,
}

/// How the values of a column are written.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum ColumnFormat {
    /// As what it is.
    #[default]
    Auto,
    /// As a text, a number too.
    Text,
    /// Only the day of a date.
    Day,
    /// A date with its day first.
    DayFirst,
}

/// What kind of file it is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub enum FileFormat {
    #[default]
    Csv,
    Tsv,
    /// One array with all the rows.
    Json,
    /// An object in each line.
    JsonLines,
}

/// How the file is written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", default)]
pub struct Writing {
    pub format: FileFormat,
    /// What is between two values of a CSV.
    pub separator: String,
    /// Whether every value of a CSV has its quotes, and not only the ones that need them.
    pub quotes_all: bool,
    /// What a value that is not there is, in a CSV. An empty text has quotes: it is not one.
    pub null_text: String,
    /// Whether a value that is not there is left out of its object, in JSON.
    pub skips_null: bool,
    pub has_header: bool,
    /// Whether it says that it is UTF-8 with its first bytes, as Excel wants it.
    pub has_mark: bool,
    /// Compressed with gzip.
    pub is_packed: bool,
    /// How many rows each file has; one file with all of them for a zero.
    pub part_rows: u64,
}

impl Default for Writing {
    fn default() -> Self {
        Self {
            format: FileFormat::Csv,
            separator: ",".into(),
            quotes_all: false,
            null_text: String::new(),
            skips_null: false,
            has_header: true,
            has_mark: false,
            is_packed: false,
            part_rows: 0,
        }
    }
}

/// What the person asked for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spec {
    /// The connection.
    pub connection: String,
    #[serde(default)]
    pub database: Option<String>,
    pub source: Source,
    pub strategy: Strategy,
    /// The key, or the columns that give the order: no two rows may have the same.
    #[serde(default)]
    pub keys: Vec<String>,
    /// The columns of the file; all as they come, for none.
    #[serde(default)]
    pub columns: Vec<ColumnTo>,
    #[serde(default)]
    pub writing: Writing,
    pub file: String,
    /// Whether it may take the place of a file that is there.
    #[serde(default)]
    pub replaces: bool,
    /// How many rows a page has; what the server takes well, for a zero.
    #[serde(default)]
    pub page_rows: u32,
    /// How long a page may take, in seconds; nothing measures it for a zero.
    #[serde(default)]
    pub page_seconds: u32,
    /// How many read at once, when it is read in stretches.
    #[serde(default)]
    pub readers: u32,
    /// The stretch of the key this is, when it is only a part of a file.
    #[serde(skip)]
    pub stretch: Option<Stretch>,
    /// How many times something that may pass is tried again.
    #[serde(default)]
    pub retries: u32,
    /// How long the server is left to rest between two pages.
    #[serde(default)]
    pub rest_ms: u32,
    /// The most rows; all of them for a zero.
    #[serde(default)]
    pub most_rows: u64,
    /// About how many there are, when somebody knows.
    #[serde(default)]
    pub estimate: Option<u64>,
}

/// A value of a key, as it can be written again in a statement.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum KeyValue {
    /// Its own digits.
    Number(String),
    Text(String),
    Bool(bool),
}

/// How far it is, and from where it goes on.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Checkpoint {
    /// The key of the last row that was written.
    pub last: Vec<KeyValue>,
    pub rows: u64,
    /// The file that is being written, from 0, how many rows it has and up to which byte it
    /// is good.
    pub part: u32,
    pub part_rows: u64,
    pub part_bytes: u64,
    /// The bytes of the files before that one.
    pub bytes_before: u64,
    /// What the columns were when it began: others would be mixed with them.
    pub columns: Vec<(String, String)>,
    /// How many rows the page has now.
    pub page_rows: u32,
    /// How far each stretch is, when it is read in many places.
    pub lanes: Vec<Lane>,
}

impl Checkpoint {
    /// The bytes of all that was written.
    pub fn bytes(&self) -> u64 {
        self.bytes_before + self.part_bytes
    }
}

/// How it ended, when it did not go wrong.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum End {
    Done,
    /// Somebody stopped it: it can go on.
    Paused,
}

/// Something the way it goes tells.
#[derive(Debug, Clone, PartialEq)]
pub enum Told {
    /// A page was written: it goes on from here if it is cut.
    Page(Checkpoint),
    /// Some more rows of what cannot go on from the middle.
    Rows { rows: u64, bytes: u64 },
    /// It is tried again in a moment.
    Again { attempt: u32, wait_ms: u64, error: DbError },
}

/// The names of the files, once it is over.
pub fn files(spec: &Spec, parts: u32) -> Vec<std::path::PathBuf> {
    (0..parts).map(|part| write::part_file(spec, part)).collect()
}

/// The file something is written in until all of it is over.
pub fn unfinished(file: &std::path::Path) -> std::path::PathBuf {
    let mut name = file.as_os_str().to_owned();

    name.push(".part");

    name.into()
}
