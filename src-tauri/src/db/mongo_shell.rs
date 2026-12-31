//! What a person writes for MongoDB, as a command for the server: a document of JSON, or
//! what the shell takes most (`db.a.find({...}).sort({...}).limit(5)`). It is only read:
//! nothing of it is run here, and what is not known is an error.

use mongodb::bson::oid::ObjectId;
use mongodb::bson::spec::BinarySubtype;
use mongodb::bson::{doc, Binary, Bson, DateTime, Decimal128, Document, Regex, Timestamp, Uuid};

use super::error::{DbError, Position};
use super::risk::{Risk, Verdict};

/// How deep a document may be: the server takes a hundred.
const MAX_DEPTH: usize = 100;

/// What is asked.
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Order {
    /// Goes on in another database.
    Use(String),
    Run {
        /// Another database than the one of the session.
        database: Option<String>,
        command: Document,
    },
}

/// The commands that only read. Any other is a write.
const READS: &[&str] = &[
    "aggregate", "buildInfo", "buildinfo", "collStats", "connectionStatus", "count", "currentOp",
    "dataSize", "dbHash", "dbStats", "dbstats", "distinct", "explain", "find", "getCmdLineOpts",
    "getParameter", "hello", "hostInfo", "isMaster", "ismaster", "listCollections",
    "listCommands", "listDatabases", "listIndexes", "listSearchIndexes", "ping",
    "replSetGetConfig", "replSetGetStatus", "rolesInfo", "serverStatus", "top", "usersInfo",
    "whatsmyuri",
];

/// The commands that are answered little by little.
const CURSORS: &[&str] = &["aggregate", "find", "listCollections", "listIndexes"];

/// Whether a command is answered with a cursor.
pub(super) fn has_cursor(command: &Document) -> bool {
    command
        .keys()
        .next()
        .is_some_and(|name| CURSORS.contains(&name.as_str()))
}

/// What a statement of MongoDB may do.
pub(super) fn judge(statement: &str) -> Verdict {
    match parse(statement) {
        Ok(Order::Use(_)) => Verdict::read(),
        Ok(Order::Run { command, .. }) => judge_command(&command),
        Err(error) => Verdict::write(format!("it could not be read: {error}")),
    }
}

/// Whether a pipeline writes somewhere, in any place of it.
fn writes_somewhere(value: &Bson) -> Option<&'static str> {
    match value {
        Bson::Document(document) => document.iter().find_map(|(name, value)| match name.as_str() {
            "$out" => Some("$out"),
            "$merge" => Some("$merge"),
            _ => writes_somewhere(value),
        }),
        Bson::Array(values) => values.iter().find_map(writes_somewhere),
        _ => None,
    }
}

fn judge_command(command: &Document) -> Verdict {
    let Some((name, value)) = command.iter().next() else {
        return Verdict::write("it has no command");
    };
    let has_no_filter = |list: &str, filter: &str| {
        command.get_array(list).is_ok_and(|items| {
            items.iter().filter_map(Bson::as_document).any(|item| {
                let is_all = item
                    .get_document(filter)
                    .map_or(true, |filter| filter.is_empty());
                // an update is for one unless it says many, and a delete is for all
                let is_one = if list == "updates" {
                    item.get("multi").and_then(Bson::as_bool) != Some(true)
                } else {
                    item.get("limit").and_then(number) == Some(1)
                };

                is_all && !is_one
            })
        })
    };

    match name.as_str() {
        "explain" => match value {
            // what is explained may be run to its end, but for its writes: they are not let
            // pass for it
            Bson::Document(inner) => judge_command(inner),
            _ => Verdict::write("what it explains is not known"),
        },
        name if READS.contains(&name) => {
            match command.iter().find_map(|(_, value)| writes_somewhere(value)) {
                Some("$out") => Verdict::new(
                    Risk::Destroys,
                    "$out takes the place of all that the collection has",
                ),
                Some(stage) => Verdict::write(format!("{stage} writes a collection")),
                None => Verdict::read(),
            }
        }
        name if name.starts_with("drop") || matches!(name, "shutdown" | "convertToCapped") => Verdict::new(Risk::Destroys, format!("{name} cannot be undone")),
        "renameCollection" if command.get("dropTarget").and_then(Bson::as_bool) == Some(true) => {
            Verdict::new(Risk::Destroys, "it takes the place of another collection")
        }
        "update" if has_no_filter("updates", "q") => Verdict::new(
            Risk::WriteWithoutCondition,
            "the update has no filter: it is for every document",
        ),
        "delete" if has_no_filter("deletes", "q") => Verdict::new(
            Risk::WriteWithoutCondition,
            "the delete has no filter: it is for every document",
        ),
        name => Verdict::write(format!("{name} is not known to only read")),
    }
}

/// A number as a whole one.
pub(super) fn number(value: &Bson) -> Option<i64> {
    match value {
        Bson::Int32(value) => Some(i64::from(*value)),
        Bson::Int64(value) => Some(*value),
        #[allow(clippy::cast_possible_truncation)]
        Bson::Double(value) if value.fract() == 0.0 && value.abs() < 9e15 => Some(*value as i64),
        _ => None,
    }
}

/// Reads a statement.
pub(super) fn parse(statement: &str) -> Result<Order, DbError> {
    let mut parser = Parser {
        text: statement,
        at: 0,
        depth: 0,
    };
    let order = parser.order()?;

    parser.space();
    parser.eat(';');
    parser.space();
    if parser.at < statement.len() {
        return Err(parser.error("this is not expected here"));
    }

    Ok(order)
}

struct Parser<'a> {
    text: &'a str,
    at: usize,
    depth: usize,
}

/// A method that was called, and what it was given.
struct Call {
    name: String,
    args: Vec<Bson>,
    at: usize,
}

impl Parser<'_> {
    fn error(&self, message: impl Into<String>) -> DbError {
        self.error_at(self.at, message)
    }

    fn error_at(&self, at: usize, message: impl Into<String>) -> DbError {
        DbError::unsupported(message).with_position(Some(Position::of_byte(self.text, at)))
    }

    fn rest(&self) -> &str {
        &self.text[self.at..]
    }

    fn peek(&self) -> Option<char> {
        self.rest().chars().next()
    }

    fn bump(&mut self) -> Option<char> {
        let letter = self.peek()?;

        self.at += letter.len_utf8();

        Some(letter)
    }

    /// Goes over what is blank, and over the comments.
    fn space(&mut self) {
        loop {
            let rest = self.rest();
            let blank = rest.len() - rest.trim_start().len();

            self.at += blank;

            let rest = self.rest();

            if rest.starts_with("//") {
                self.at += rest.find('\n').unwrap_or(rest.len());
            } else if let Some(inner) = rest.strip_prefix("/*") {
                self.at += inner.find("*/").map_or(rest.len(), |end| end + 4);
            } else {
                return;
            }
        }
    }

    fn eat(&mut self, letter: char) -> bool {
        self.space();

        let is_there = self.peek() == Some(letter);

        if is_there {
            self.bump();
        }

        is_there
    }

    fn expect(&mut self, letter: char) -> Result<(), DbError> {
        if self.eat(letter) {
            Ok(())
        } else {
            Err(self.error(format!("a `{letter}` is expected here")))
        }
    }

    fn name(&mut self) -> Option<String> {
        self.space();

        let rest = self.rest();
        let end = rest
            .char_indices()
            .find(|(at, c)| {
                !(c.is_alphabetic() || *c == '_' || *c == '$' || (*at > 0 && c.is_numeric()))
            })
            .map_or(rest.len(), |(at, _)| at);

        if end == 0 {
            return None;
        }

        let name = rest[..end].to_string();

        self.at += end;

        Some(name)
    }

    fn order(&mut self) -> Result<Order, DbError> {
        self.space();

        let start = self.at;

        if self.peek() == Some('{') {
            let Bson::Document(command) = self.value()? else {
                return Err(self.error_at(start, "a command is a document"));
            };

            return Ok(Order::Run {
                database: None,
                command,
            });
        }

        match self.name().as_deref() {
            Some("use") => {
                self.space();

                let name = match self.peek() {
                    Some('"' | '\'') => self.string()?,
                    _ => {
                        let rest = self.rest();
                        let end = rest
                            .find(|c: char| c.is_whitespace() || c == ';')
                            .unwrap_or(rest.len());
                        let name = rest[..end].to_string();

                        self.at += end;

                        name
                    }
                };

                if name.is_empty() {
                    return Err(self.error("say which database"));
                }

                Ok(Order::Use(name))
            }
            Some("show") => match self.name().as_deref() {
                Some("dbs" | "databases") => Ok(Order::Run {
                    database: Some("admin".into()),
                    command: doc! { "listDatabases": 1 },
                }),
                Some("collections" | "tables") => Ok(Order::Run {
                    database: None,
                    command: doc! { "listCollections": 1 },
                }),
                Some("users") => Ok(Order::Run {
                    database: None,
                    command: doc! { "usersInfo": 1 },
                }),
                _ => Err(self.error("show what: `dbs`, `collections` or `users`?")),
            },
            Some("db") => self.database(),
            _ => Err(self.error_at(
                start,
                "write a command as `{ ping: 1 }`, or as `db.collection.find({})`",
            )),
        }
    }

    /// What comes after `db`.
    fn database(&mut self) -> Result<Order, DbError> {
        let mut database = None;
        let mut path: Vec<String> = Vec::new();
        let mut calls: Vec<Call> = Vec::new();

        loop {
            self.space();

            let at = self.at;

            if calls.is_empty() && self.eat('[') {
                self.space();
                path.push(self.string()?);
                self.expect(']')?;

                continue;
            }
            if !self.eat('.') {
                break;
            }

            let name = self
                .name()
                .ok_or_else(|| self.error("a name is expected here"))?;

            self.space();
            if self.peek() != Some('(') {
                if !calls.is_empty() {
                    return Err(self.error("a `(` is expected here"));
                }
                path.push(name);

                continue;
            }

            let args = self.arguments()?;
            let text = |parser: &Self| match args.as_slice() {
                [Bson::String(text)] => Ok(text.clone()),
                _ => Err(parser.error_at(at, format!("{name} takes a name"))),
            };

            if calls.is_empty() && path.is_empty() && name == "getSiblingDB" {
                database = Some(text(self)?);
            } else if calls.is_empty() && path.is_empty() && name == "getCollection" {
                path.push(text(self)?);
            } else {
                calls.push(Call { name, args, at });
            }
        }

        if calls.is_empty() {
            return Err(self.error("say what to do: `.find({})`"));
        }

        let is_admin = path.is_empty() && calls[0].name == "adminCommand";
        let command = if path.is_empty() {
            self.on_database(calls)?
        } else {
            self.on_collection(&path.join("."), calls)?
        };

        Ok(Order::Run {
            database: if is_admin { Some("admin".into()) } else { database },
            command,
        })
    }

    fn arguments(&mut self) -> Result<Vec<Bson>, DbError> {
        let mut args = Vec::new();

        self.expect('(')?;
        while !self.eat(')') {
            args.push(self.value()?);
            if !self.eat(',') {
                self.expect(')')?;

                break;
            }
        }

        Ok(args)
    }

    fn on_database(&self, calls: Vec<Call>) -> Result<Document, DbError> {
        let mut calls = calls.into_iter();
        let Some(first) = calls.next() else {
            return Err(self.error("say what to do"));
        };
        let at = first.at;
        let mut args = first.args.into_iter();
        let command = match (first.name.as_str(), args.next()) {
            ("runCommand" | "adminCommand", Some(Bson::Document(command))) => command,
            ("runCommand" | "adminCommand", Some(Bson::String(name))) => {
                let mut command = Document::new();

                command.insert(name, 1);

                command
            }
            ("getCollectionNames", None) => doc! { "listCollections": 1, "nameOnly": true },
            ("getCollectionInfos", None) => doc! { "listCollections": 1 },
            ("stats", None) => doc! { "dbStats": 1 },
            ("serverStatus", None) => doc! { "serverStatus": 1 },
            ("version" | "serverBuildInfo", None) => doc! { "buildInfo": 1 },
            ("hello" | "isMaster", None) => doc! { "hello": 1 },
            ("dropDatabase", None) => doc! { "dropDatabase": 1 },
            ("createCollection", Some(Bson::String(name))) => {
                let mut command = doc! { "create": name };

                if let Some(Bson::Document(options)) = args.next() {
                    command.extend(options);
                }

                command
            }
            ("aggregate", Some(Bson::Array(pipeline))) => {
                doc! { "aggregate": 1, "pipeline": pipeline, "cursor": {} }
            }
            (name, _) => {
                return Err(self.error_at(
                    at,
                    format!("db.{name} is not known: write the command, as `{{ {name}: 1 }}`"),
                ))
            }
        };

        for call in calls {
            if !matches!(call.name.as_str(), "toArray" | "pretty") {
                return Err(self.error_at(call.at, format!("{} is not known here", call.name)));
            }
        }

        Ok(command)
    }

    fn on_collection(&self, collection: &str, calls: Vec<Call>) -> Result<Document, DbError> {
        let mut calls = calls.into_iter();
        let Some(first) = calls.next() else {
            return Err(self.error("say what to do"));
        };
        let Call { name, args, at } = first;
        let count = args.len();
        let mut args = args.into_iter();
        let bad = |what: &str| self.error_at(at, format!("{name} takes {what}"));
        let document = |value: Option<Bson>| match value {
            None | Some(Bson::Null) => Ok(Document::new()),
            Some(Bson::Document(document)) => Ok(document),
            Some(_) => Err(bad("documents")),
        };
        let mut command = match name.as_str() {
            "find" | "findOne" => {
                let mut command = doc! { "find": collection, "filter": document(args.next())? };
                let projection = document(args.next())?;

                if !projection.is_empty() {
                    command.insert("projection", projection);
                }
                if name == "findOne" {
                    command.insert("limit", 1);
                }

                command
            }
            "aggregate" => {
                let pipeline = match args.next() {
                    None => Vec::new(),
                    Some(Bson::Array(stages)) => stages,
                    // the stages may come one by one
                    Some(stage @ Bson::Document(_)) => {
                        let mut stages = vec![stage];

                        stages.extend(args.by_ref());

                        stages
                    }
                    Some(_) => return Err(bad("a list of stages")),
                };
                let mut command =
                    doc! { "aggregate": collection, "pipeline": pipeline, "cursor": {} };

                command.extend(document(args.next())?);

                command
            }
            "countDocuments" | "count" => {
                doc! { "count": collection, "query": document(args.next())? }
            }
            "estimatedDocumentCount" => doc! { "count": collection },
            "distinct" => {
                let Some(Bson::String(key)) = args.next() else {
                    return Err(bad("the name of a field"));
                };

                doc! { "distinct": collection, "key": key, "query": document(args.next())? }
            }
            "getIndexes" => doc! { "listIndexes": collection },
            "stats" => doc! { "collStats": collection },
            "insertOne" | "insertMany" | "insert" => {
                let documents = match args.next() {
                    Some(Bson::Array(documents)) if name != "insertOne" => documents,
                    Some(one @ Bson::Document(_)) if name != "insertMany" => vec![one],
                    _ => return Err(bad("what to insert")),
                };

                doc! { "insert": collection, "documents": documents }
            }
            "updateOne" | "updateMany" | "replaceOne" => {
                if count < 2 {
                    return Err(bad("a filter and a change"));
                }

                let filter = document(args.next())?;
                let change = args.next().unwrap_or(Bson::Null);
                // with no operator the server takes it for a whole document, and what the
                // one there had is lost
                let is_replacing = match &change {
                    Bson::Document(change) => {
                        !change.keys().next().is_some_and(|key| key.starts_with('$'))
                    }
                    Bson::Array(_) => false,
                    _ => return Err(bad("a document as its change")),
                };

                if is_replacing != (name == "replaceOne") {
                    return Err(bad(if is_replacing {
                        "a change with operators, as `{ $set: { … } }`: `replaceOne` puts a whole document"
                    } else {
                        "a whole document: `updateOne` takes the operators"
                    }));
                }

                let mut update = doc! {
                    "q": filter,
                    "u": change,
                    "multi": name == "updateMany",
                };

                update.extend(document(args.next())?);

                doc! { "update": collection, "updates": [update] }
            }
            "deleteOne" | "deleteMany" => {
                if count == 0 {
                    return Err(bad("a filter: `{}` for all of them"));
                }

                doc! { "delete": collection, "deletes": [{
                    "q": document(args.next())?,
                    "limit": i32::from(name == "deleteOne"),
                }] }
            }
            "drop" => doc! { "drop": collection },
            "createIndex" => {
                let keys = document(args.next())?;
                let mut index = document(args.next())?;

                if !index.contains_key("name") {
                    let name = keys
                        .iter()
                        .map(|(key, value)| format!("{key}_{}", plain(value)))
                        .collect::<Vec<_>>()
                        .join("_");

                    index.insert("name", name);
                }
                index.insert("key", keys);

                doc! { "createIndexes": collection, "indexes": [index] }
            }
            "dropIndex" => {
                let Some(index) = args.next() else {
                    return Err(bad("the name of an index"));
                };

                doc! { "dropIndexes": collection, "index": index }
            }
            other => {
                return Err(self.error_at(
                    at,
                    format!(
                        "{other} is not known: write the command, as \
                         `{{ find: \"{collection}\" }}`"
                    ),
                ))
            }
        };

        if args.next().is_some() {
            return Err(bad("less than that"));
        }

        for call in calls {
            // it is the last thing that is said of a command
            if command.contains_key("explain") {
                return Err(self.error_at(call.at, format!("{} is not known here", call.name)));
            }
            command = self.chained(command, call)?;
        }

        Ok(command)
    }

    /// What a method after another changes of a command.
    fn chained(&self, mut command: Document, call: Call) -> Result<Document, DbError> {
        let Call { name, args, at } = call;
        let is_find = command.contains_key("find");
        let bad = |what: &str| self.error_at(at, format!("{name} takes {what}"));
        let first = args.into_iter().next();

        match (name.as_str(), first) {
            ("toArray" | "pretty", None) => {}
            ("sort" | "projection" | "project" | "min" | "max" | "collation", Some(value))
                if is_find || name == "collation" =>
            {
                if !matches!(value, Bson::Document(_)) {
                    return Err(bad("a document"));
                }

                let key = if name == "project" { "projection" } else { &name };

                command.insert(key, value);
            }
            ("limit" | "skip" | "maxTimeMS" | "batchSize", Some(value))
                if is_find || name == "maxTimeMS" =>
            {
                let value = number(&value)
                    .filter(|value| *value >= 0)
                    .ok_or_else(|| bad("a number that is not negative"))?;

                command.insert(name, value);
            }
            ("hint" | "comment", Some(value)) => {
                command.insert(name, value);
            }
            ("allowDiskUse", value) => {
                let is_on = !matches!(value, Some(Bson::Boolean(false)));

                command.insert("allowDiskUse", is_on);
            }
            ("count" | "size", None) if is_find => {
                let mut counted = doc! {
                    "count": command.get("find").cloned().unwrap_or(Bson::Null),
                    "query": command.get("filter").cloned().unwrap_or(Bson::Null),
                };

                for key in ["limit", "skip", "hint", "maxTimeMS", "collation"] {
                    if let Some(value) = command.get(key) {
                        counted.insert(key, value.clone());
                    }
                }

                return Ok(counted);
            }
            ("explain", verbosity) => {
                let verbosity = match verbosity {
                    None => "queryPlanner".to_string(),
                    Some(Bson::String(verbosity)) => verbosity,
                    Some(_) => return Err(bad("a text")),
                };

                return Ok(doc! { "explain": command, "verbosity": verbosity });
            }
            (other, _) => return Err(self.error_at(at, format!("{other} is not known here"))),
        }

        Ok(command)
    }

    /// Reads a value, as in a program.
    fn value(&mut self) -> Result<Bson, DbError> {
        self.space();
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err(self.error("it is too deep"));
        }

        let value = match self.peek() {
            Some('{') => self.document(),
            Some('[') => {
                let mut items = Vec::new();

                self.bump();
                while !self.eat(']') {
                    items.push(self.value()?);
                    if !self.eat(',') {
                        self.expect(']')?;

                        break;
                    }
                }

                Ok(Bson::Array(items))
            }
            Some('"' | '\'' | '`') => self.string().map(Bson::String),
            Some('/') => self.pattern(),
            Some(c) if c.is_ascii_digit() || matches!(c, '-' | '+' | '.') => self.number(),
            _ => self.named(),
        };

        self.depth -= 1;

        value
    }

    fn document(&mut self) -> Result<Bson, DbError> {
        let mut document = Document::new();

        self.expect('{')?;
        while !self.eat('}') {
            let key = match self.peek() {
                Some('"' | '\'') => self.string()?,
                Some(c) if c.is_ascii_digit() => {
                    let rest = self.rest();
                    let end = rest
                        .find(|c: char| !c.is_ascii_digit())
                        .unwrap_or(rest.len());
                    let key = rest[..end].to_string();

                    self.at += end;

                    key
                }
                _ => self
                    .name()
                    .ok_or_else(|| self.error("the name of a field is expected here"))?,
            };

            self.expect(':')?;

            let value = self.value()?;

            document.insert(key, value);
            if !self.eat(',') {
                self.expect('}')?;

                break;
            }
        }

        Ok(extended(document))
    }

    fn string(&mut self) -> Result<String, DbError> {
        let start = self.at;
        let quote = self
            .bump()
            .filter(|c| matches!(c, '"' | '\'' | '`'))
            .ok_or_else(|| self.error_at(start, "a text is expected here"))?;
        let mut out = String::new();

        loop {
            let at = self.at;
            let Some(letter) = self.bump() else {
                return Err(self.error_at(start, "this text is not closed"));
            };

            if letter == quote {
                return Ok(out);
            }
            if letter == '$' && quote == '`' && self.peek() == Some('{') {
                return Err(self.error_at(at, "nothing is run inside a text"));
            }
            if letter != '\\' {
                out.push(letter);

                continue;
            }

            match self.bump() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('r') => out.push('\r'),
                Some('b') => out.push('\u{8}'),
                Some('f') => out.push('\u{c}'),
                Some('v') => out.push('\u{b}'),
                Some('0') if !self.peek().is_some_and(|next| next.is_ascii_digit()) => {
                    out.push('\0');
                }
                Some('x') => {
                    let letter = self
                        .rest()
                        .get(..2)
                        .and_then(|digits| u8::from_str_radix(digits, 16).ok())
                        .ok_or_else(|| self.error_at(at, "this is not a letter"))?;

                    self.at += 2;
                    out.push(char::from(letter));
                }
                Some('0'..='9') => return Err(self.error_at(at, "this is not a letter")),
                Some('u') => {
                    let first = self.unit(at)?;
                    let units = if (0xd800..0xdc00).contains(&first)
                        && self.rest().starts_with("\\u")
                    {
                        self.at += 2;

                        vec![first, self.unit(at)?]
                    } else {
                        vec![first]
                    };

                    out.push_str(&String::from_utf16_lossy(&units));
                }
                Some('\n') => {}
                Some(letter) => out.push(letter),
                None => return Err(self.error_at(start, "this text is not closed")),
            }
        }
    }

    /// Four digits of a letter.
    fn unit(&mut self, at: usize) -> Result<u16, DbError> {
        let unit = self
            .rest()
            .get(..4)
            .and_then(|digits| u16::from_str_radix(digits, 16).ok())
            .ok_or_else(|| self.error_at(at, "this is not a letter"))?;

        self.at += 4;

        Ok(unit)
    }

    fn pattern(&mut self) -> Result<Bson, DbError> {
        let start = self.at;
        let mut pattern = String::new();
        let mut is_class = false;

        self.bump();
        loop {
            match self.bump() {
                None | Some('\n') => return Err(self.error_at(start, "this pattern is not closed")),
                Some('/') if !is_class => break,
                Some('\\') => {
                    let next = self.bump().unwrap_or('\\');

                    // a `/` needs nothing before it for the server
                    if next != '/' {
                        pattern.push('\\');
                    }
                    pattern.push(next);
                }
                Some(letter) => {
                    match letter {
                        '[' => is_class = true,
                        ']' => is_class = false,
                        _ => {}
                    }
                    pattern.push(letter);
                }
            }
        }

        let mut options: Vec<char> = Vec::new();

        while let Some(letter) = self.peek().filter(char::is_ascii_alphabetic) {
            options.push(letter);
            self.bump();
        }

        self.regex(start, pattern, options.into_iter().collect())
    }

    fn regex(&self, at: usize, pattern: String, options: String) -> Result<Bson, DbError> {
        let mut options: Vec<char> = options.chars().filter(|c| !matches!(c, 'g' | 'y')).collect();

        options.sort_unstable();

        let bad = |_| self.error_at(at, "this pattern cannot be sent");

        Ok(Bson::RegularExpression(Regex {
            pattern: pattern.try_into().map_err(bad)?,
            options: options
                .into_iter()
                .collect::<String>()
                .try_into()
                .map_err(bad)?,
        }))
    }

    fn number(&mut self) -> Result<Bson, DbError> {
        let start = self.at;
        let rest = self.rest();
        let signs = rest.len() - rest.trim_start_matches(['-', '+']).len();
        let mut end = signs;
        let mut before = ' ';

        for letter in rest[signs..].chars() {
            let is_part = letter.is_ascii_alphanumeric()
                || letter == '.'
                || (matches!(letter, '-' | '+') && matches!(before, 'e' | 'E'));

            if !is_part {
                break;
            }
            before = letter;
            end += letter.len_utf8();
        }

        let text = rest[..end].trim_start_matches('+').to_string();

        self.at += end;

        // `010` is eight for some and ten for others
        let digits = text.trim_start_matches('-').as_bytes();

        if digits.len() > 1 && digits[0] == b'0' && digits[1].is_ascii_digit() {
            return Err(self.error_at(start, "a number does not start with 0"));
        }

        if text == "-Infinity" {
            return Ok(Bson::Double(f64::NEG_INFINITY));
        }

        whole(&text)
            .or_else(|| {
                text.parse::<f64>()
                    .ok()
                    .filter(|value| value.is_finite())
                    .map(Bson::Double)
            })
            .ok_or_else(|| self.error_at(start, "this is not a number"))
    }

    /// A value with a name: `true`, `ObjectId("...")`.
    fn named(&mut self) -> Result<Bson, DbError> {
        let at = self.at;
        let mut name = self
            .name()
            .ok_or_else(|| self.error_at(at, "a value is expected here"))?;

        if name == "new" {
            name = self.name().unwrap_or_default();
        }

        match name.as_str() {
            "true" => return Ok(Bson::Boolean(true)),
            "false" => return Ok(Bson::Boolean(false)),
            "null" | "undefined" => return Ok(Bson::Null),
            "NaN" => return Ok(Bson::Double(f64::NAN)),
            "Infinity" => return Ok(Bson::Double(f64::INFINITY)),
            "MinKey" if self.peek() != Some('(') => return Ok(Bson::MinKey),
            "MaxKey" if self.peek() != Some('(') => return Ok(Bson::MaxKey),
            _ => {}
        }

        self.space();
        if self.peek() != Some('(') {
            let what = format!("`{name}` is not a value: a text goes in quotes");

            return Err(self.error_at(at, what));
        }

        let args = self.arguments()?;
        let bad = || self.error_at(at, format!("{name} does not take that"));
        let text = match args.first() {
            Some(Bson::String(text)) => Some(text.as_str()),
            _ => None,
        };

        match (name.as_str(), args.as_slice()) {
            ("ObjectId", []) => Ok(ObjectId::new().into()),
            ("ObjectId", [_]) => text
                .and_then(|text| ObjectId::parse_str(text).ok())
                .map(Bson::ObjectId)
                .ok_or_else(bad),
            ("ISODate" | "Date", []) => Ok(DateTime::now().into()),
            ("ISODate" | "Date", [value]) => match (text, number(value)) {
                (Some(text), _) => date(text).ok_or_else(bad),
                (None, Some(millis)) => Ok(DateTime::from_millis(millis).into()),
                _ => Err(bad()),
            },
            ("NumberLong" | "Long", [value]) => text
                .map_or_else(|| number(value), |text| text.parse().ok())
                .map(Bson::Int64)
                .ok_or_else(bad),
            ("NumberInt" | "Int32", [value]) => text
                .map_or_else(|| number(value), |text| text.parse().ok())
                .and_then(|value| i32::try_from(value).ok())
                .map(Bson::Int32)
                .ok_or_else(bad),
            ("Double", [value]) => match value {
                Bson::Double(_) => Ok(value.clone()),
                Bson::Int32(value) => Ok(Bson::Double(f64::from(*value))),
                _ => text
                    .and_then(|text| text.parse().ok())
                    .map(Bson::Double)
                    .ok_or_else(bad),
            },
            ("NumberDecimal" | "Decimal128", [value]) => text
                .map_or_else(|| plain(value), String::from)
                .parse::<Decimal128>()
                .map(Bson::Decimal128)
                .map_err(|_| bad()),
            ("UUID", [_]) => text
                .and_then(|text| Uuid::parse_str(text).ok())
                .map(Bson::from)
                .ok_or_else(bad),
            ("Timestamp", [time, increment]) => {
                let part = |value| number(value).and_then(|value| u32::try_from(value).ok());

                part(time)
                    .zip(part(increment))
                    .map(|(time, increment)| Bson::Timestamp(Timestamp { time, increment }))
                    .ok_or_else(bad)
            }
            ("BinData", [kind, Bson::String(data)]) => {
                use base64::Engine;

                let kind = number(kind).and_then(|kind| u8::try_from(kind).ok());

                kind.zip(base64::engine::general_purpose::STANDARD.decode(data).ok())
                    .map(|(kind, bytes)| {
                        Bson::Binary(Binary {
                            subtype: BinarySubtype::from(kind),
                            bytes,
                        })
                    })
                    .ok_or_else(bad)
            }
            ("RegExp", [Bson::String(pattern), options @ ..]) => {
                let options = match options {
                    [] => String::new(),
                    [Bson::String(options)] => options.clone(),
                    _ => return Err(bad()),
                };

                self.regex(at, pattern.clone(), options)
            }
            ("MinKey", []) => Ok(Bson::MinKey),
            ("MaxKey", []) => Ok(Bson::MaxKey),
            _ => Err(self.error_at(at, format!("{name} is not known: nothing is run here"))),
        }
    }
}

/// A whole number, as small as it fits.
fn whole(text: &str) -> Option<Bson> {
    let digits = text.strip_prefix('-').unwrap_or(text);
    let value = match digits.strip_prefix("0x").or_else(|| digits.strip_prefix("0X")) {
        Some(hex) if text.starts_with('-') => i64::from_str_radix(&format!("-{hex}"), 16).ok()?,
        Some(hex) => i64::from_str_radix(hex, 16).ok()?,
        None => text.parse::<i64>().ok()?,
    };

    Some(i32::try_from(value).map_or(Bson::Int64(value), Bson::Int32))
}

/// A date as it is written: with its time or without it.
fn date(text: &str) -> Option<Bson> {
    let text = text.trim();

    [
        text.to_string(),
        format!("{text}Z"),
        format!("{text}:00Z"),
        format!("{text}T00:00:00Z"),
    ]
    .iter()
    .find_map(|text| DateTime::parse_rfc3339_str(text).ok())
    .map(Bson::DateTime)
}

/// What a document of extended JSON stands for: `{"$oid": "..."}` is an id.
fn extended(document: Document) -> Bson {
    let value = match document.iter().next() {
        Some((name, value)) if document.len() == 1 && name.starts_with('$') => {
            let text = value.as_str();

            match name.as_str() {
                "$oid" => text
                    .and_then(|text| ObjectId::parse_str(text).ok())
                    .map(Bson::ObjectId),
                "$date" => text.and_then(date).or_else(|| {
                    number(value).map(|millis| DateTime::from_millis(millis).into())
                }),
                "$numberLong" => text.and_then(|text| text.parse().ok()).map(Bson::Int64),
                "$numberInt" => text.and_then(|text| text.parse().ok()).map(Bson::Int32),
                "$numberDouble" => text.and_then(|text| text.parse().ok()).map(Bson::Double),
                "$numberDecimal" => text
                    .and_then(|text| text.parse::<Decimal128>().ok())
                    .map(Bson::Decimal128),
                "$uuid" => text
                    .and_then(|text| Uuid::parse_str(text).ok())
                    .map(Bson::from),
                _ => None,
            }
        }
        _ => None,
    };

    value.unwrap_or(Bson::Document(document))
}

/// A value with nothing around it, for the name of an index or a number of a text.
fn plain(value: &Bson) -> String {
    match value {
        Bson::String(text) => text.clone(),
        Bson::Int32(value) => value.to_string(),
        Bson::Int64(value) => value.to_string(),
        Bson::Double(value) => value.to_string(),
        _ => String::new(),
    }
}

/// A value as JSON, in the order it has, and with what JSON has no way to say as MongoDB
/// writes it (`{"$oid": "..."}`): it can be copied back into a command.
pub(super) fn json(value: &Bson) -> String {
    let mut out = String::new();

    write_json(value, &mut out);

    out
}

fn write_text(text: &str, out: &mut String) {
    out.push_str(&serde_json::Value::from(text).to_string());
}

fn write_json(value: &Bson, out: &mut String) {
    use std::fmt::Write;

    let mut tagged = |name: &str, text: &str| {
        let _ = write!(out, "{{\"{name}\":{}}}", serde_json::Value::from(text));
    };

    match value {
        Bson::Double(value) if value.is_finite() => {
            let _ = write!(out, "{}", serde_json::Value::from(*value));
        }
        Bson::Double(value) => tagged("$numberDouble", &value.to_string()),
        Bson::String(text) | Bson::Symbol(text) => write_text(text, out),
        Bson::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_json(item, out);
            }
            out.push(']');
        }
        Bson::Document(document) => {
            out.push('{');
            for (index, (name, value)) in document.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_text(name, out);
                out.push(':');
                write_json(value, out);
            }
            out.push('}');
        }
        Bson::Boolean(value) => {
            let _ = write!(out, "{value}");
        }
        Bson::Null | Bson::Undefined => out.push_str("null"),
        Bson::Int32(value) => {
            let _ = write!(out, "{value}");
        }
        Bson::Int64(value) => {
            let _ = write!(out, "{value}");
        }
        Bson::ObjectId(id) => tagged("$oid", &id.to_hex()),
        Bson::DateTime(date) => match date.try_to_rfc3339_string() {
            Ok(text) => tagged("$date", &text),
            Err(_) => {
                let _ = write!(out, "{{\"$date\":{}}}", date.timestamp_millis());
            }
        },
        Bson::Decimal128(value) => tagged("$numberDecimal", &value.to_string()),
        Bson::Binary(binary) => match binary.to_uuid() {
            Ok(uuid) => tagged("$uuid", &uuid.to_string()),
            Err(_) => {
                use base64::Engine;

                let _ = write!(
                    out,
                    "{{\"$binary\":{{\"base64\":\"{}\",\"subType\":\"{:02x}\"}}}}",
                    base64::engine::general_purpose::STANDARD.encode(&binary.bytes),
                    u8::from(binary.subtype)
                );
            }
        },
        other => write_text(&other.to_string(), out),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn command(text: &str) -> Document {
        match parse(text).unwrap_or_else(|error| panic!("{text}: {error}")) {
            Order::Run { command, .. } => command,
            Order::Use(name) => panic!("use {name}"),
        }
    }

    #[test]
    fn a_find_is_a_command() {
        assert_eq!(
            command(
                "db.my.people.find({ age: { $gt: 5 }, 'a.b': \"x\\u00f1\", }, {_id: 0}) // all\n\
                 .sort({ name: -1 }).skip(2)\n.limit(10).toArray();"
            ),
            doc! {
                "find": "my.people",
                "filter": { "age": { "$gt": 5 }, "a.b": "xñ" },
                "projection": { "_id": 0 },
                "sort": { "name": -1 },
                "skip": 2_i64,
                "limit": 10_i64,
            }
        );
        assert_eq!(command("db['a b'].find()"), doc! { "find": "a b", "filter": {} });
        assert_eq!(
            command("db.getCollection(\"a\").findOne()"),
            doc! { "find": "a", "filter": {}, "limit": 1 }
        );
        assert_eq!(
            command("db.a.find({b: 1}).count()"),
            doc! { "count": "a", "query": { "b": 1 } }
        );
        assert_eq!(
            command("db.a.aggregate([{ $match: {} }], { allowDiskUse: true })"),
            doc! { "aggregate": "a", "pipeline": [{ "$match": {} }], "cursor": {}, "allowDiskUse": true }
        );
        assert_eq!(command("{ ping: 1 }"), doc! { "ping": 1 });
    }

    #[test]
    fn a_database_may_be_another() {
        assert_eq!(parse("use shop;"), Ok(Order::Use("shop".into())));
        assert_eq!(
            parse("show dbs"),
            Ok(Order::Run {
                database: Some("admin".into()),
                command: doc! { "listDatabases": 1 }
            })
        );
        assert_eq!(
            parse("db.getSiblingDB('b').c.find()"),
            Ok(Order::Run {
                database: Some("b".into()),
                command: doc! { "find": "c", "filter": {} }
            })
        );
        assert_eq!(
            parse("db.adminCommand('ping')"),
            Ok(Order::Run {
                database: Some("admin".into()),
                command: doc! { "ping": 1 }
            })
        );
    }

    #[test]
    fn the_values_of_a_shell_are_known() {
        let read = command(
            r#"{ find: "a", filter: {
                id: ObjectId("507f1f77bcf86cd799439011"), other: {"$oid": "507f1f77bcf86cd799439011"},
                day: ISODate("2024-02-03"), when: new Date("2024-02-03T04:05:06Z"),
                long: NumberLong("9007199254740993"), big: 9007199254740993, small: -7, half: .5,
                exp: 1e3, hex: 0xff, dec: NumberDecimal("0.10"), re: /a\/b[/]/i,
                uuid: UUID("00112233-4455-6677-8899-aabbccddeeff"), none: null, not: undefined,
                list: [1, 'dos', true,], } }"#,
        );
        let filter = read.get_document("filter").unwrap();

        assert_eq!(filter.get("id"), filter.get("other"));
        assert_eq!(filter.get("long"), filter.get("big"));
        assert_eq!(filter.get("big"), Some(&Bson::Int64(9_007_199_254_740_993)));
        assert_eq!(filter.get("small"), Some(&Bson::Int32(-7)));
        assert_eq!(filter.get("exp"), Some(&Bson::Double(1000.0)));
        assert_eq!(filter.get("hex"), Some(&Bson::Int32(255)));
        assert_eq!(filter.get("not"), Some(&Bson::Null));
        assert_eq!(
            json(filter.get("day").unwrap()),
            r#"{"$date":"2024-02-03T00:00:00Z"}"#
        );
        assert_eq!(json(filter.get("dec").unwrap()), r#"{"$numberDecimal":"0.10"}"#);
        assert_eq!(
            json(filter.get("uuid").unwrap()),
            r#"{"$uuid":"00112233-4455-6677-8899-aabbccddeeff"}"#
        );
        assert_eq!(json(filter.get("list").unwrap()), r#"[1,"dos",true]"#);

        let Some(Bson::RegularExpression(regex)) = filter.get("re") else {
            panic!("{filter}");
        };

        assert_eq!(regex.pattern.to_string(), "a/b[/]");
    }

    #[test]
    fn what_is_told_can_be_asked_again() {
        let text = r#"{"b":{"$oid":"507f1f77bcf86cd799439011"},"a":[{"$date":"2024-02-03T04:05:06Z"},9007199254740993,"\"x\n"]}"#;

        assert_eq!(json(&Bson::Document(command(text))), text);
    }

    #[test]
    fn nothing_is_run_and_what_is_not_known_is_told_with_its_place() {
        for (bad, line, column) in [
            ("db.a.find({ $where: function() { return 1 } })", 1, 21),
            ("db.a.find(x)", 1, 11),
            ("db.a.find(`${x}`)", 1, 12),
            ("db.a.find({\n  b: process.exit() })", 2, 6),
            ("db.a.find({}).forEach(1)", 1, 14),
            ("db.a.find({}) + 1", 1, 15),
            ("db.a.find({ b: 'x )", 1, 16),
            ("db.a.find({}, {}, 1)", 1, 5),
            ("db.a", 1, 5),
            ("var x = 1", 1, 1),
            ("db.a.find({b: 1.2.3})", 1, 15),
            ("db.a.deleteMany()", 1, 5),
            ("", 1, 1),
        ] {
            let error = parse(bad).unwrap_err();

            assert_eq!(error.position, Some(Position { line, column }), "{bad}: {error}");
        }

        let deep = format!("{{ a: {}{} }}", "[".repeat(5000), "]".repeat(5000));

        assert!(parse(&deep).is_err());
    }

    #[test]
    fn a_command_is_a_write_unless_it_is_known_to_read() {
        let is = |risk: Risk, texts: &[&str]| {
            for text in texts {
                assert_eq!(judge(text).risk, risk, "{text}");
            }
        };

        is(
            Risk::Read,
            &[
                "db.a.find({ $out: 'only a name' })".replace("$out", "out").as_str(),
                "db.a.aggregate([{ $group: { _id: '$x' } }])",
                "db.a.countDocuments()",
                "db.a.distinct('x')",
                "db.a.getIndexes()",
                "db.a.find().explain('executionStats')",
                "{ listCollections: 1 }",
                "use b",
                "show collections",
                "db.version()",
            ],
        );
        is(
            Risk::Write,
            &[
                "db.a.aggregate([{ $merge: { into: 'b' } }])",
                "{ explain: { aggregate: 'a', pipeline: [{ $merge: 'b' }], cursor: {} } }",
                "{ explain: { delete: 'a', deletes: [{ q: { b: 1 }, limit: 0 }] } }",
                "db.a.insertOne({})",
                "db.a.updateMany({ b: 1 }, { $set: { c: 1 } })",
                "db.a.updateOne({}, { $set: { c: 1 } })",
                "db.a.deleteOne({})",
                "db.a.deleteMany({ b: 1 })",
                "db.a.createIndex({ b: 1 })",
                "{ findAndModify: 'a', remove: true }",
                "{ mapReduce: 'a', out: 'b' }",
                "{ Find: 'a' }",
                "{ eval: 'x' }",
                "{ createUser: 'x' }",
                "{}",
                "not a command",
            ],
        );
        is(
            Risk::WriteWithoutCondition,
            &[
                "db.a.updateMany({}, { $set: { c: 1 } })",
                "db.a.deleteMany({})",
                "{ delete: 'a', deletes: [{ q: { b: 1 }, limit: 0 }, { q: {}, limit: 0 }] }",
            ],
        );
        is(
            Risk::Destroys,
            &[
                "db.a.drop()",
                "db.dropDatabase()",
                "db.a.dropIndex('x')",
                "{ drop: 'a' }",
                "{ dropUser: 'x' }",
                "db.a.aggregate([{ $match: {} }, { $out: 'b' }])",
                "db.a.aggregate([{ $facet: { x: [{ $out: 'b' }] } }])",
                "db.a.aggregate([{ $out: 'b' }]).explain()",
            ],
        );
    }

    #[test]
    fn a_change_with_no_operator_does_not_take_the_place_of_a_document() {
        for text in [
            "db.a.updateOne({ _id: 1 }, { name: 'x' })",
            "db.a.updateMany({ _id: 1 }, {})",
            "db.a.updateOne({ _id: 1 }, 3)",
            "db.a.replaceOne({ _id: 1 }, { $set: { name: 'x' } })",
        ] {
            assert!(parse(text).is_err(), "{text}");
        }
        for text in [
            "db.a.updateOne({ _id: 1 }, { $set: { name: 'x' } })",
            "db.a.updateOne({ _id: 1 }, [{ $set: { name: 'x' } }])",
            "db.a.replaceOne({ _id: 1 }, { name: 'x' })",
        ] {
            assert!(parse(text).is_ok(), "{text}");
        }
    }

    #[test]
    fn a_literal_is_what_it_is_in_the_shell_or_an_error() {
        assert_eq!(
            command(r"db.a.find({ n: -0x10, t: '\x41\v' }) /*/ a comment */"),
            command(r"db.a.find({ n: -16, t: '\u0041\u000b' })")
        );
        for text in ["db.a.find({ n: 010 })", r"db.a.find({ t: '\101' })", r"db.a.find({ t: '\x4' })"] {
            assert!(parse(text).is_err(), "{text}");
        }

        let long = format!("db.a.find(){}", ".explain()".repeat(100_000));

        assert!(parse(&long).is_err());
    }

    #[test]
    fn an_index_has_a_name() {
        assert_eq!(
            command("db.a.createIndex({ b: 1, c: -1 }, { unique: true })"),
            doc! { "createIndexes": "a", "indexes": [
                { "unique": true, "name": "b_1_c_-1", "key": { "b": 1, "c": -1 } }
            ] }
        );
    }
}
