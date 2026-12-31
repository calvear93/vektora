//! Redis, and what speaks as it does (Valkey, KeyDB). An answer comes whole: the limits cut
//! what is shown of it, not what the server sends. Nothing it does can be stopped from
//! outside: to stop is to leave the connection.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use async_trait::async_trait;
use redis::aio::MultiplexedConnection;
use redis::{AsyncConnectionConfig, Cmd, RedisConnectionInfo, RedisError, Value};
use tokio::sync::{Mutex, Notify};

use super::error::{DbError, Trouble};
use super::redis_line;
use super::risk::Risk;
use super::script::Statement;
use super::session::{forget, Opening, Session};
use super::tree::{named, Node, NodeKind, Step, TableColumns};
use super::value::{Cell, Column, Flow, Limits, Output, ValueKind};
use super::wire;

/// How many keys of a branch are looked at, and how many are shown.
const MAX_SCANNED: usize = 20_000;
const MAX_KEYS: usize = 500;

/// A session with Redis.
pub(super) struct Redis {
    conn: Mutex<MultiplexedConnection>,
    /// The number of the database that is used.
    database: Mutex<i64>,
    /// What parts the names of the keys.
    separator: String,
    stop: Notify,
    is_lost: AtomicBool,
}

impl Redis {
    /// Opens a session, that is ready to be asked.
    pub async fn open(opening: &Opening) -> Result<Self, DbError> {
        let connection = &opening.connection;
        let database = match connection.database.trim() {
            "" => 0,
            name => name
                .trim_start_matches("db")
                .parse::<i64>()
                .map_err(|_| DbError::settings("a database of Redis is a number"))?,
        };
        let mut info = RedisConnectionInfo::default().set_skip_set_lib_name();

        if !opening.password.is_empty() {
            info = info.set_password(opening.password.reveal());
            // a user without a password is not said: the server asks for both
            if !connection.user.is_empty() {
                info = info.set_username(&connection.user);
            }
        }

        let stream = wire::reach(connection).await?;
        let stream = wire::secure(Box::new(stream), connection, &opening.network).await?;
        let (conn, driver) = MultiplexedConnection::new_with_config(
            &info,
            stream,
            AsyncConnectionConfig::new()
                .set_response_timeout(None)
                .set_connection_timeout(Some(Duration::from_secs(15))),
        )
        .await
        .map_err(|error| {
            let mut told = failed(&error);

            told.kind = Trouble::Connect;

            told
        })?;

        tokio::spawn(driver);

        let session = Self {
            conn: Mutex::new(conn),
            database: Mutex::new(-1),
            separator: connection.option("separator").unwrap_or(":").to_string(),
            stop: Notify::new(),
            is_lost: AtomicBool::new(false),
        };

        session.choose(database).await?;

        Ok(session)
    }

    async fn ask(&self, words: &[&[u8]]) -> Result<Value, DbError> {
        let mut command = Cmd::new();

        for word in words {
            command.arg(*word);
        }

        let answer = self.conn.lock().await.send_packed_command(&command).await;

        match answer {
            Ok(Value::ServerError(error)) => Err(DbError::server(format!(
                "{} {}",
                error.code(),
                error.details().unwrap_or_default()
            ))
            .with_code(error.code())),
            Ok(value) => Ok(value),
            Err(error) => {
                let told = failed(&error);

                if told.is_fatal() {
                    self.is_lost.store(true, Ordering::Relaxed);
                }

                Err(told)
            }
        }
    }

    /// Goes to a database, when it is not in it.
    async fn choose(&self, database: i64) -> Result<(), DbError> {
        let mut now = self.database.lock().await;

        if *now != database {
            self.ask(&[b"SELECT", database.to_string().as_bytes()])
                .await?;
            *now = database;
        }

        Ok(())
    }

    /// The keys that begin with something, and whether there may be more.
    async fn scan(&self, prefix: &str) -> Result<(Vec<Vec<u8>>, bool), DbError> {
        let pattern = format!("{}*", escaped(prefix));
        let mut cursor = b"0".to_vec();
        let mut keys = Vec::new();

        // a great many keys may have none of these: it is not looked for ever
        for _ in 0..200 {
            let answer = self
                .ask(&[
                    b"SCAN",
                    &cursor,
                    b"MATCH",
                    pattern.as_bytes(),
                    b"COUNT",
                    b"1000",
                ])
                .await?;
            let Value::Array(parts) = answer else {
                return Err(DbError::server("SCAN was not answered as expected"));
            };
            let [next, Value::Array(found)] = parts.as_slice() else {
                return Err(DbError::server("SCAN was not answered as expected"));
            };

            cursor = bytes(next);
            keys.extend(found.iter().map(bytes));
            if cursor == b"0" {
                keys.sort();
                keys.dedup();

                return Ok((keys, false));
            }
            if keys.len() >= MAX_SCANNED {
                break;
            }
        }
        keys.sort();
        keys.dedup();

        Ok((keys, true))
    }
}

/// A name with nothing in it that a pattern would take for its own.
fn escaped(text: &str) -> String {
    text.chars().fold(String::new(), |mut out, letter| {
        if matches!(letter, '*' | '?' | '[' | ']' | '\\' | '^') {
            out.push('\\');
        }
        out.push(letter);

        out
    })
}

fn bytes(value: &Value) -> Vec<u8> {
    match value {
        Value::BulkString(bytes) => bytes.clone(),
        Value::SimpleString(text) => text.clone().into_bytes(),
        Value::Int(value) => value.to_string().into_bytes(),
        Value::Okay => b"OK".to_vec(),
        _ => Vec::new(),
    }
}

/// An error of the driver, as this program tells it.
fn failed(error: &RedisError) -> DbError {
    if error.is_io_error() || error.is_connection_dropped() || error.is_unrecoverable_error() {
        return DbError::lost(error.to_string());
    }

    let detail = error.detail().unwrap_or_default();

    match error.code() {
        Some(code) => DbError::server(format!("{code} {detail}")).with_code(code),
        None => DbError::server(error.to_string()),
    }
}

/// What is under a prefix: the ones that go on, and then the keys that end there.
fn grouped(keys: &[Vec<u8>], prefix: &str, separator: &str, is_cut: bool) -> Vec<Node> {
    let mut prefixes: BTreeMap<String, usize> = BTreeMap::new();
    let mut ends = Vec::new();

    for key in keys {
        // one that is not a text cannot be shown, nor asked for by its name
        let Ok(key) = std::str::from_utf8(key) else {
            continue;
        };
        let Some(rest) = key.strip_prefix(prefix) else {
            continue;
        };

        match rest.find(separator).filter(|_| !separator.is_empty()) {
            Some(at) => {
                let name = &key[..prefix.len() + at + separator.len()];

                *prefixes.entry(name.to_string()).or_default() += 1;
            }
            None => ends.push(key.to_string()),
        }
    }

    let more = if is_cut { "+" } else { "" };

    prefixes
        .into_iter()
        .map(|(name, count)| {
            Node::new(NodeKind::Prefix, name).with_detail(format!("{count}{more}"))
        })
        .chain(
            ends.into_iter()
                .take(MAX_KEYS)
                .map(|name| Node::new(NodeKind::Key, name)),
        )
        .collect()
}

/// The numbers of the databases that have something, from what `INFO keyspace` says.
fn databases(info: &str) -> Vec<(i64, String)> {
    info.lines()
        .filter_map(|line| {
            let (name, rest) = line.trim().strip_prefix("db")?.split_once(':')?;
            let keys = rest
                .split(',')
                .find_map(|part| part.strip_prefix("keys="))
                .unwrap_or_default();

            Some((name.parse().ok()?, format!("{keys} keys")))
        })
        .collect()
}

/// A value alone, as a cell.
fn cell(value: &Value, limits: &Limits) -> Cell {
    match value {
        Value::Nil => Cell::Null,
        Value::Int(value) => Cell::int(*value),
        Value::BulkString(bytes) | Value::BigNumber(bytes) => limits.text_bytes(bytes),
        Value::SimpleString(text) | Value::VerbatimString { text, .. } => {
            limits.text(text.as_str())
        }
        Value::Okay => Cell::Text("OK".into()),
        Value::Double(value) => Cell::float(*value),
        Value::Boolean(value) => Cell::Bool(*value),
        other => limits.text(json(other).to_string()),
    }
}

/// A value with others inside, as JSON.
fn json(value: &Value) -> serde_json::Value {
    let all = |items: &[Value]| serde_json::Value::Array(items.iter().map(json).collect());

    match value {
        Value::Nil => serde_json::Value::Null,
        Value::Int(value) => (*value).into(),
        Value::Boolean(value) => (*value).into(),
        Value::Double(value) => (*value).into(),
        Value::Array(items) | Value::Set(items) | Value::Push { data: items, .. } => all(items),
        Value::Map(items) => serde_json::Value::Array(
            items
                .iter()
                .map(|(name, value)| serde_json::Value::Array(vec![json(name), json(value)]))
                .collect(),
        ),
        Value::Attribute { data, .. } => json(data),
        Value::ServerError(error) => {
            format!("{} {}", error.code(), error.details().unwrap_or_default()).into()
        }
        Value::BulkString(bytes) | Value::BigNumber(bytes) => {
            String::from_utf8_lossy(bytes).into_owned().into()
        }
        Value::SimpleString(text) | Value::VerbatimString { text, .. } => text.as_str().into(),
        Value::Okay => "OK".into(),
        _ => serde_json::Value::Null,
    }
}

/// Whether a command is answered with names and values one after the other.
fn has_pairs(words: &[Vec<u8>]) -> bool {
    let word = |index: usize| {
        words
            .get(index)
            .map(|word| String::from_utf8_lossy(word).to_ascii_uppercase())
            .unwrap_or_default()
    };

    match word(0).as_str() {
        "HGETALL" => true,
        "CONFIG" => word(1) == "GET",
        "HSCAN" | "ZSCAN" => true,
        name if name.starts_with('Z') || name == "HRANDFIELD" => {
            (0..words.len()).any(|index| matches!(word(index).as_str(), "WITHSCORES" | "WITHVALUES"))
        }
        _ => false,
    }
}

/// Leaves an answer as a table.
fn show(words: &[Vec<u8>], answer: &Value, output: &Output) {
    let limits = &output.limits;
    let column = |name: &str| Column::new(name, "", ValueKind::Text);
    let is_scan = words
        .first()
        .is_some_and(|word| word.to_ascii_uppercase().ends_with(b"SCAN"));

    let items = match answer {
        // where to go on from, and then what was found
        Value::Array(parts) if is_scan => match parts.as_slice() {
            [cursor, Value::Array(items)] => {
                output.notice(format!(
                    "cursor {}",
                    String::from_utf8_lossy(&bytes(cursor))
                ));

                items
            }
            _ => parts,
        },
        Value::Array(items) | Value::Set(items) => items,
        Value::Map(items) => {
            output.columns(vec![column("name"), column("value")]);
            for (name, value) in items {
                if output.row(vec![cell(name, limits), cell(value, limits)]) == Flow::Enough {
                    break;
                }
            }

            return;
        }
        alone => {
            let kind = match alone {
                Value::Int(_) | Value::Double(_) => ValueKind::Number,
                Value::Nil => ValueKind::Null,
                Value::Boolean(_) => ValueKind::Bool,
                _ => ValueKind::Text,
            };

            output.columns(vec![Column::new("value", "", kind)]);
            let _ = output.row(vec![cell(alone, limits)]);

            return;
        }
    };

    if items.len() % 2 == 0 && has_pairs(words) {
        output.columns(vec![column("name"), column("value")]);
        for pair in items.chunks(2) {
            if output.row(pair.iter().map(|value| cell(value, limits)).collect()) == Flow::Enough {
                break;
            }
        }
    } else {
        output.columns(vec![column("value")]);
        for item in items {
            if output.row(vec![cell(item, limits)]) == Flow::Enough {
                break;
            }
        }
    }
}

#[async_trait]
impl Session for Redis {
    async fn server(&self) -> Result<String, DbError> {
        let info = bytes(&self.ask(&[b"INFO", b"server"]).await?);
        let info = String::from_utf8_lossy(&info).into_owned();
        let of = |name: &str| {
            info.lines()
                .find_map(|line| line.trim().strip_prefix(name)?.strip_prefix(':'))
                .map(String::from)
        };

        Ok(match (of("valkey_version"), of("redis_version")) {
            (Some(version), _) => format!("Valkey {version}"),
            (None, version) => format!("Redis {}", version.unwrap_or_default()),
        })
    }

    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError> {
        let Some(database) = named(path, NodeKind::Database) else {
            let info = self.ask(&[b"INFO", b"keyspace"]).await?;
            let mut found = databases(&String::from_utf8_lossy(&bytes(&info)));
            let now = *self.database.lock().await;

            if !found.iter().any(|(number, _)| *number == now) {
                found.push((now, "0 keys".into()));
            }
            found.sort();

            return Ok(found
                .into_iter()
                .map(|(number, detail)| {
                    Node::new(NodeKind::Database, number.to_string()).with_detail(detail)
                })
                .collect());
        };
        let database = database
            .parse()
            .map_err(|_| DbError::settings("a database of Redis is a number"))?;

        self.choose(database).await?;

        let prefix = named(path, NodeKind::Prefix).unwrap_or_default();
        let (keys, is_cut) = self.scan(prefix).await?;
        let mut nodes = grouped(&keys, prefix, &self.separator, is_cut);
        let mut asked = redis::pipe();
        let ends: Vec<_> = nodes
            .iter_mut()
            .filter(|node| node.kind == NodeKind::Key)
            .collect();

        for node in &ends {
            asked.cmd("TYPE").arg(&node.name);
        }
        if !ends.is_empty() {
            let kinds = self
                .conn
                .lock()
                .await
                .send_packed_commands(&asked, 0, ends.len())
                .await
                .map_err(|error| failed(&error))?;

            for (node, kind) in ends.into_iter().zip(kinds) {
                node.detail = String::from_utf8_lossy(&bytes(&kind)).into_owned();
            }
        }

        Ok(nodes)
    }

    async fn columns(&self, _: &[Step]) -> Result<Vec<TableColumns>, DbError> {
        Ok(Vec::new())
    }

    async fn ddl(&self, _: &[Step]) -> Result<String, DbError> {
        Err(DbError::unsupported("Redis has no tables"))
    }

    async fn run(
        &self,
        statement: &Statement,
        _: Risk,
        output: &Output,
    ) -> Result<(), DbError> {
        let words = redis_line::words(&statement.text)?;

        if let Some(why) = redis_line::is_not_here(&words) {
            return Err(DbError::unsupported(why));
        }

        forget(&self.stop);

        let sent: Vec<&[u8]> = words.iter().map(Vec::as_slice).collect();
        let answer = tokio::select! {
            answer = self.ask(&sent) => answer?,
            () = self.stop.notified() => {
                self.is_lost.store(true, Ordering::Relaxed);

                return Err(DbError::new(Trouble::Cancelled, "it was stopped"));
            }
        };

        // the tree goes back to where it was only if this is known
        if words
            .first()
            .is_some_and(|word| word.eq_ignore_ascii_case(b"SELECT"))
        {
            *self.database.lock().await = words
                .get(1)
                .and_then(|word| std::str::from_utf8(word).ok()?.parse().ok())
                .unwrap_or(-1);
        }
        show(&words, &answer, output);

        Ok(())
    }

    async fn cancel(&self) {
        self.stop.notify_one();
    }

    fn is_alive(&self) -> bool {
        !self.is_lost.load(Ordering::Relaxed)
    }
}

#[cfg(test)]
mod tests {
    use super::super::value::tests::{kept, rows_of};
    use super::*;

    fn shown(line: &str, answer: &Value) -> Vec<Vec<Cell>> {
        let (output, events) = kept(Limits::default());

        output.begin(0);
        show(&redis_line::words(line).unwrap(), answer, &output);
        output.end_result();

        let events = events.lock();

        rows_of(&events)
    }

    fn text(value: &str) -> Value {
        Value::BulkString(value.into())
    }

    #[test]
    fn an_answer_is_a_table() {
        let of = |value: &str| Cell::Text(value.into());

        assert_eq!(shown("GET a", &Value::Nil), [vec![Cell::Null]]);
        assert_eq!(shown("SET a 1", &Value::Okay), [vec![of("OK")]]);
        assert_eq!(
            shown("HGETALL a", &Value::Array(vec![text("x"), text("1"), text("y"), text("2")])),
            [vec![of("x"), of("1")], vec![of("y"), of("2")]]
        );
        assert_eq!(
            shown("LRANGE a 0 -1", &Value::Array(vec![text("x"), text("y")])),
            [vec![of("x")], vec![of("y")]]
        );
        assert_eq!(
            shown("SCAN 0", &Value::Array(vec![text("17"), Value::Array(vec![text("k")])])),
            [vec![of("k")]]
        );
        assert_eq!(
            shown(
                "XRANGE a - +",
                &Value::Array(vec![Value::Array(vec![
                    text("1-0"),
                    Value::Array(vec![text("f"), Value::Int(1)])
                ])])
            ),
            [vec![of(r#"["1-0",["f",1]]"#)]]
        );
        assert_eq!(
            shown("GET a", &Value::BulkString(vec![0xff, 0])),
            [vec![Cell::Binary {
                hex: "ff00".into(),
                size: 2
            }]]
        );
    }

    #[test]
    fn keys_are_joined_by_how_they_begin() {
        let keys: Vec<Vec<u8>> = ["user:1", "user:1:name", "user:2:name", "user:2:age", "x"]
            .iter()
            .map(|key| key.as_bytes().to_vec())
            .collect();
        let names = |nodes: Vec<Node>| -> Vec<(NodeKind, String, String)> {
            nodes
                .into_iter()
                .map(|node| (node.kind, node.name, node.detail))
                .collect()
        };

        assert_eq!(
            names(grouped(&keys, "", ":", false)),
            [
                (NodeKind::Prefix, "user:".into(), "4".into()),
                (NodeKind::Key, "x".into(), String::new())
            ]
        );
        assert_eq!(
            names(grouped(&keys, "user:", ":", true)),
            [
                (NodeKind::Prefix, "user:1:".into(), "1+".into()),
                (NodeKind::Prefix, "user:2:".into(), "2+".into()),
                (NodeKind::Key, "user:1".into(), String::new())
            ]
        );
        assert_eq!(escaped("a*[b"), "a\\*\\[b");
        assert_eq!(
            databases("# Keyspace\r\ndb0:keys=5,expires=0\r\ndb3:keys=1,expires=0\r\n"),
            [(0, "5 keys".into()), (3, "1 keys".into())]
        );
    }
}
