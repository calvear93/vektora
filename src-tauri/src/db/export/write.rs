//! How rows are written, and up to where the file is good.

use std::collections::BTreeSet;
use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use base64::Engine;
use flate2::write::GzEncoder;
use flate2::Compression;

use super::{unfinished, Checkpoint, ColumnFormat, ColumnTo, FileFormat, Spec, Writing};
use crate::db::{Cell, Column, DbError, Trouble, ValueKind};

/// The code of a file that could not be written.
pub(super) const FILE: &str = "file";

fn failed(file: &Path, error: &std::io::Error) -> DbError {
    DbError::new(
        Trouble::Settings,
        format!("{} could not be written: {error}", file.display()),
    )
    .with_code(FILE)
}

/// The name a file has once it is over: with its number, when there are several.
pub(super) fn part_file(spec: &Spec, part: u32) -> PathBuf {
    let file = PathBuf::from(&spec.file);

    if spec.writing.part_rows == 0 {
        return file;
    }

    let name = file
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    // `sales.csv.gz` is of two endings
    let (stem, ending) = name.split_once('.').unwrap_or((&name, ""));
    let dot = if ending.is_empty() { "" } else { "." };

    file.with_file_name(format!("{stem}-{:04}{dot}{ending}", part + 1))
}

/// An object of JSON, made of the names that have points.
enum Shape {
    Leaf(usize),
    Object(Vec<(String, Shape)>),
}

fn shape(names: &[String]) -> Result<Shape, DbError> {
    let mut root = Vec::new();

    for (at, name) in names.iter().enumerate() {
        let mut inside = &mut root;
        let mut parts = name.split('.').peekable();

        while let Some(part) = parts.next() {
            let place = inside.iter().position(|(own, _): &(String, Shape)| own == part);
            let taken = || {
                DbError::settings(format!("two columns are called `{name}` in the file"))
            };

            if parts.peek().is_none() {
                if place.is_some() {
                    return Err(taken());
                }
                inside.push((part.to_string(), Shape::Leaf(at)));
                break;
            }

            let place = place.unwrap_or_else(|| {
                inside.push((part.to_string(), Shape::Object(Vec::new())));
                inside.len() - 1
            });

            inside = match &mut inside[place].1 {
                Shape::Object(fields) => fields,
                Shape::Leaf(_) => return Err(taken()),
            };
        }
    }

    Ok(Shape::Object(root))
}

/// Where the value of a column of the file comes from.
enum From {
    Cell(usize, ValueKind),
    Fixed(String),
}

/// The names of the columns as they come. Two of a query may be called the same: none is
/// lost for it.
fn names_of<'a>(come: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut used = BTreeSet::new();

    come.map(|own| {
        let mut name = own.to_string();
        let mut again = 2;

        while !used.insert(name.clone()) {
            name = format!("{own}_{again}");
            again += 1;
        }

        name
    })
    .collect()
}

/// How a column is called in the file.
fn name_of(column: &ColumnTo) -> String {
    if column.name.is_empty() {
        column.from.clone().unwrap_or_default()
    } else {
        column.name.clone()
    }
}

/// How each row is written, once the columns that come are known.
pub(super) struct Layout {
    names: Vec<String>,
    columns: Vec<(From, ColumnFormat)>,
    shape: Shape,
    skips_null: bool,
    /// Where the key is among what comes.
    pub keys: Vec<usize>,
}

impl Layout {
    pub(super) fn new(spec: &Spec, come: &[Column]) -> Result<Self, DbError> {
        let find = |name: &str| {
            come.iter()
                .position(|column| column.name == name)
                .or_else(|| {
                    come.iter()
                        .position(|column| column.name.eq_ignore_ascii_case(name))
                })
                .ok_or_else(|| {
                    DbError::settings(format!("there is no column `{name}`")).with_code("changed")
                })
        };
        let mut names = Vec::new();
        let mut columns = Vec::new();

        if spec.columns.is_empty() {
            names = names_of(come.iter().map(|column| column.name.as_str()));
            for (at, column) in come.iter().enumerate() {
                columns.push((From::Cell(at, column.kind), ColumnFormat::Auto));
            }
        } else {
            for column in &spec.columns {
                let from = match &column.from {
                    Some(name) => {
                        let at = find(name)?;

                        From::Cell(at, come[at].kind)
                    }
                    None => From::Fixed(column.fixed.clone()),
                };

                names.push(name_of(column));
                columns.push((from, column.format));
            }
        }

        let is_json = matches!(
            spec.writing.format,
            FileFormat::Json | FileFormat::JsonLines
        );

        Ok(Self {
            // as they come, a point in a name is only a letter of it
            shape: if is_json && !spec.columns.is_empty() {
                shape(&names)?
            } else {
                Shape::Object(
                    names
                        .iter()
                        .enumerate()
                        .map(|(at, name)| (name.clone(), Shape::Leaf(at)))
                        .collect(),
                )
            },
            names,
            columns,
            skips_null: spec.writing.skips_null,
            keys: spec
                .keys
                .iter()
                .map(|key| find(key))
                .collect::<Result<_, _>>()?,
        })
    }
}

/// What a value is as a text; nothing for one that is not there.
fn text_of(cell: &Cell, format: ColumnFormat) -> Option<String> {
    let text = match cell {
        Cell::Null => return None,
        Cell::Bool(value) => value.to_string(),
        Cell::Int(value) => value.to_string(),
        Cell::Float(value) => value.to_string(),
        Cell::Text(text) | Cell::Cut { text, .. } => text.clone(),
        Cell::Binary { hex, .. } => {
            let bytes: Vec<_> = (0..hex.len() / 2)
                .filter_map(|at| u8::from_str_radix(&hex[at * 2..at * 2 + 2], 16).ok())
                .collect();

            base64::engine::general_purpose::STANDARD.encode(bytes)
        }
    };

    Some(match format {
        ColumnFormat::Auto | ColumnFormat::Text => text,
        ColumnFormat::Day => match date_of(&text) {
            Some(_) => text[..10].to_string(),
            None => text,
        },
        ColumnFormat::DayFirst => match date_of(&text) {
            Some((year, month, day)) => {
                let rest = &text[10..];
                let rest = rest.strip_prefix('T').map_or_else(|| rest.into(), |hour| format!(" {hour}"));

                format!("{day}-{month}-{year}{rest}")
            }
            None => text,
        },
    })
}

/// The year, the month and the day a text begins with.
fn date_of(text: &str) -> Option<(&str, &str, &str)> {
    let bytes = text.as_bytes();
    let is_date = bytes.len() >= 10
        && bytes[..10].iter().enumerate().all(|(at, byte)| match at {
            4 | 7 => *byte == b'-',
            _ => byte.is_ascii_digit(),
        });

    is_date.then(|| (&text[..4], &text[5..7], &text[8..10]))
}

/// Whether some digits are a number of JSON as they are: `007` is not.
fn is_json_number(text: &str) -> bool {
    text.starts_with(|first: char| first == '-' || first.is_ascii_digit())
        && serde_json::from_str::<&serde_json::value::RawValue>(text).is_ok()
}

fn json_text(text: &str, out: &mut Vec<u8>) {
    // a text always has a way to be written
    let _ = serde_json::to_writer(&mut *out, text);
}

fn json_cell(cell: &Cell, kind: ValueKind, format: ColumnFormat, out: &mut Vec<u8>) {
    let Some(text) = text_of(cell, format) else {
        out.extend_from_slice(b"null");

        return;
    };
    let is_plain = format == ColumnFormat::Auto
        && match cell {
            Cell::Bool(_) | Cell::Int(_) => true,
            Cell::Float(value) => value.is_finite(),
            Cell::Text(text) => match kind {
                ValueKind::Number => is_json_number(text),
                ValueKind::Json => {
                    serde_json::from_str::<&serde_json::value::RawValue>(text).is_ok()
                }
                _ => false,
            },
            _ => false,
        };

    if !is_plain {
        json_text(&text, out);
    } else if kind == ValueKind::Json && text.contains(['\n', '\r']) {
        // a row is a line: what it has inside is written with none
        match serde_json::from_str::<serde_json::Value>(&text) {
            Ok(value) => {
                let _ = serde_json::to_writer(&mut *out, &value);
            }
            Err(_) => json_text(&text, out),
        }
    } else {
        out.extend_from_slice(text.as_bytes());
    }
}

/// Whether something of a shape is there in a row.
fn has_value(shape: &Shape, layout: &Layout, row: &[Cell]) -> bool {
    match shape {
        Shape::Leaf(at) => match &layout.columns[*at].0 {
            From::Cell(from, _) => !matches!(row.get(*from), None | Some(Cell::Null)),
            From::Fixed(_) => true,
        },
        Shape::Object(fields) => fields
            .iter()
            .any(|(_, inside)| has_value(inside, layout, row)),
    }
}

fn json_row(shape: &Shape, layout: &Layout, row: &[Cell], out: &mut Vec<u8>) {
    match shape {
        Shape::Leaf(at) => match &layout.columns[*at] {
            (From::Cell(from, kind), format) => {
                json_cell(row.get(*from).unwrap_or(&Cell::Null), *kind, *format, out);
            }
            (From::Fixed(text), _) => json_text(text, out),
        },
        Shape::Object(fields) => {
            let mut is_first = true;

            out.push(b'{');
            for (name, inside) in fields {
                if layout.skips_null && !has_value(inside, layout, row) {
                    continue;
                }
                if !is_first {
                    out.push(b',');
                }
                is_first = false;
                json_text(name, out);
                out.push(b':');
                json_row(inside, layout, row, out);
            }
            out.push(b'}');
        }
    }
}

fn csv_value(text: Option<&str>, writing: &Writing, separator: &str, out: &mut Vec<u8>) {
    let Some(text) = text else {
        out.extend_from_slice(writing.null_text.as_bytes());

        return;
    };

    // what is read as a value that is not there has to say that it is one
    if writing.quotes_all
        || text.is_empty()
        || text == writing.null_text
        || text.contains(separator)
        || text.contains(['"', '\n', '\r'])
        || text.starts_with(char::is_whitespace)
        || text.ends_with(char::is_whitespace)
    {
        out.push(b'"');
        out.extend_from_slice(text.replace('"', "\"\"").as_bytes());
        out.push(b'"');
    } else {
        out.extend_from_slice(text.as_bytes());
    }
}

/// What the bytes go through: compressed, each page is whole by itself, and one that is cut
/// takes nothing of the ones before.
enum Out {
    Plain(BufWriter<File>),
    Packed(Option<GzEncoder<BufWriter<File>>>),
}

impl Out {
    fn new(file: File, is_packed: bool) -> Self {
        let file = BufWriter::with_capacity(256 * 1024, file);

        if is_packed {
            Self::Packed(Some(GzEncoder::new(file, Compression::default())))
        } else {
            Self::Plain(file)
        }
    }

    fn write(&mut self, bytes: &[u8]) -> std::io::Result<()> {
        match self {
            Self::Plain(out) => out.write_all(bytes),
            Self::Packed(Some(out)) => out.write_all(bytes),
            Self::Packed(None) => Err(std::io::Error::other("it is closed")),
        }
    }

    /// Adds a whole file. What is compressed goes as it is: many together are one.
    fn add(&mut self, from: &mut File) -> std::io::Result<()> {
        match self {
            Self::Plain(out) => std::io::copy(from, out).map(|_| ()),
            Self::Packed(packed) => {
                let mut file = packed
                    .take()
                    .ok_or_else(|| std::io::Error::other("it is closed"))?
                    .finish()?;

                std::io::copy(from, &mut file)?;
                *packed = Some(GzEncoder::new(file, Compression::default()));

                Ok(())
            }
        }
    }

    /// Leaves all of it in the disk, and gives how long the file is.
    fn settle(&mut self) -> std::io::Result<u64> {
        let file = match self {
            Self::Plain(out) => out,
            Self::Packed(packed) => {
                let mut file = packed
                    .take()
                    .ok_or_else(|| std::io::Error::other("it is closed"))?
                    .finish()?;

                file.flush()?;
                *packed = Some(GzEncoder::new(file, Compression::default()));

                packed
                    .as_mut()
                    .ok_or_else(|| std::io::Error::other("it is closed"))?
                    .get_mut()
            }
        };

        file.flush()?;
        file.get_ref().sync_data()?;
        file.get_mut().stream_position()
    }
}

/// The file rows are written in, one part after another.
pub(super) struct Writer {
    spec: Spec,
    out: Option<Out>,
    file: PathBuf,
    separator: String,
    /// Where it is. Only what `settle` gives is in the disk.
    pub at: Checkpoint,
    line: Vec<u8>,
}

impl Writer {
    /// Opens the file where it was left. What was written after that is of a page that did
    /// not end: it is taken out.
    pub(super) fn open(spec: &Spec, from: &Checkpoint) -> Result<Self, DbError> {
        let mut writer = Self {
            spec: spec.clone(),
            out: None,
            file: PathBuf::new(),
            separator: if spec.writing.format == FileFormat::Tsv {
                "\t".into()
            } else if spec.writing.separator.is_empty() {
                ",".into()
            } else {
                spec.writing.separator.clone()
            },
            at: from.clone(),
            line: Vec::new(),
        };

        writer.open_part()?;

        Ok(writer)
    }

    /// One that writes nothing, to leave in the place of another.
    pub(super) fn closed(spec: &Spec) -> Self {
        Self {
            spec: spec.clone(),
            out: None,
            file: PathBuf::new(),
            separator: String::new(),
            at: Checkpoint::default(),
            line: Vec::new(),
        }
    }

    fn open_part(&mut self) -> Result<(), DbError> {
        self.file = unfinished(&part_file(&self.spec, self.at.part));

        let told = |error: std::io::Error| failed(&self.file, &error);
        let good = self.at.part_bytes;

        if good == 0 {
            if let Some(dir) = self.file.parent().filter(|dir| !dir.as_os_str().is_empty()) {
                std::fs::create_dir_all(dir).map_err(told)?;
            }
        }

        let mut file = OpenOptions::new()
            .write(true)
            .create(good == 0)
            .truncate(false)
            .open(&self.file)
            .map_err(told)?;

        if file.metadata().map_err(told)?.len() < good {
            return Err(DbError::new(
                Trouble::Settings,
                format!(
                    "{} is shorter than it was: it has to begin again",
                    self.file.display()
                ),
            )
            .with_code("changed"));
        }

        file.set_len(good).map_err(told)?;
        file.seek(SeekFrom::Start(good)).map_err(told)?;
        self.out = Some(Out::new(file, self.spec.writing.is_packed));

        Ok(())
    }

    fn put(&mut self) -> Result<(), DbError> {
        let written = match &mut self.out {
            Some(out) => out.write(&self.line),
            None => Err(std::io::Error::other("it is closed")),
        };

        self.line.clear();

        written.map_err(|error| failed(&self.file, &error))
    }

    /// What a file has before its first row.
    fn begin(&mut self, names: &[String]) {
        // a part of a file has only its rows
        if self.spec.stretch.is_some() {
            return;
        }

        let writing = &self.spec.writing;

        if writing.has_mark {
            self.line.extend_from_slice("\u{feff}".as_bytes());
        }
        match writing.format {
            FileFormat::Csv | FileFormat::Tsv if writing.has_header && !names.is_empty() => {
                for (at, name) in names.iter().enumerate() {
                    if at > 0 {
                        self.line.extend_from_slice(self.separator.as_bytes());
                    }
                    csv_value(Some(name), writing, &self.separator, &mut self.line);
                }
                self.line.extend_from_slice(b"\r\n");
            }
            FileFormat::Json => self.line.extend_from_slice(b"[\n"),
            _ => {}
        }
    }

    /// Writes a row, in the next file when this one has all it may.
    pub(super) fn row(&mut self, layout: &Layout, row: &[Cell]) -> Result<(), DbError> {
        let most = self.spec.writing.part_rows;

        if most > 0 && self.at.part_rows >= most {
            self.end_part()?;
            self.at.part += 1;
            self.at.part_rows = 0;
            self.at.bytes_before += self.at.part_bytes;
            self.at.part_bytes = 0;
            self.open_part()?;
        }
        if self.at.part_rows == 0 {
            self.begin(&layout.names);
        }

        let writing = &self.spec.writing;

        match writing.format {
            FileFormat::Csv | FileFormat::Tsv => {
                for (at, (from, format)) in layout.columns.iter().enumerate() {
                    if at > 0 {
                        self.line.extend_from_slice(self.separator.as_bytes());
                    }

                    let text = match from {
                        From::Cell(at, _) => row.get(*at).and_then(|cell| text_of(cell, *format)),
                        From::Fixed(text) => Some(text.clone()),
                    };

                    csv_value(text.as_deref(), writing, &self.separator, &mut self.line);
                }
                self.line.extend_from_slice(b"\r\n");
            }
            FileFormat::Json | FileFormat::JsonLines => {
                if writing.format == FileFormat::Json && self.at.part_rows > 0 {
                    self.line.extend_from_slice(b",\n");
                }
                json_row(&layout.shape, layout, row, &mut self.line);
                if writing.format == FileFormat::JsonLines {
                    self.line.push(b'\n');
                }
            }
        }

        self.at.part_rows += 1;
        self.at.rows += 1;
        self.put()
    }

    /// Writes what a file has before its rows, by the columns that came.
    pub(super) fn head(&mut self, come: &[(String, String)]) -> Result<(), DbError> {
        let names = if self.spec.columns.is_empty() {
            names_of(come.iter().map(|(name, _)| name.as_str()))
        } else {
            self.spec.columns.iter().map(name_of).collect()
        };

        self.begin(&names);
        self.put()
    }

    /// Adds the rows another file has, as they are.
    pub(super) fn append(&mut self, file: &Path, rows: u64) -> Result<(), DbError> {
        if self.spec.writing.format == FileFormat::Json && self.at.part_rows > 0 {
            self.line.extend_from_slice(b",\n");
            self.put()?;
        }

        let mut from = File::open(file).map_err(|error| failed(file, &error))?;

        if let Some(out) = &mut self.out {
            out.add(&mut from)
                .map_err(|error| failed(&self.file, &error))?;
        }
        self.at.part_rows += rows;
        self.at.rows += rows;

        Ok(())
    }

    /// Leaves in the disk all that was written: it goes on from here.
    pub(super) fn settle(&mut self) -> Result<(), DbError> {
        if let Some(out) = &mut self.out {
            self.at.part_bytes = out.settle().map_err(|error| failed(&self.file, &error))?;
        }

        Ok(())
    }

    fn end_part(&mut self) -> Result<(), DbError> {
        if self.spec.writing.format == FileFormat::Json && self.spec.stretch.is_none() {
            self.line.extend_from_slice(b"\n]\n");
            self.put()?;
        }
        self.settle()?;
        self.out = None;

        Ok(())
    }

    /// Ends the last file, and gives all of them their names.
    pub(super) fn finish(mut self, layout: Option<&Layout>) -> Result<Checkpoint, DbError> {
        if self.at.part_rows == 0 {
            self.begin(layout.map_or(&[], |layout| layout.names.as_slice()));
            self.put()?;
        }
        self.end_part()?;

        for part in 0..=self.at.part {
            let file = part_file(&self.spec, part);

            if file.exists() && !self.spec.replaces {
                return Err(DbError::new(
                    Trouble::Settings,
                    format!("{} is there already", file.display()),
                )
                .with_code("exists"));
            }
        }
        for part in 0..=self.at.part {
            let file = part_file(&self.spec, part);
            let beside = unfinished(&file);

            // one that has its name already was cut while they were given
            if beside.exists() {
                std::fs::rename(&beside, &file).map_err(|error| failed(&file, &error))?;
            }
        }

        Ok(self.at)
    }
}
