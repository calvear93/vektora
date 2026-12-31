//! InterSystems IRIS, by the API over HTTP its editors use (`/api/atelier`): it takes a
//! statement and answers its rows, with no driver to install.
//!
//! It has no session that only reads: what `risk` lets pass is all there is in the way of a
//! write, besides what the user may do. Nor does it say the types of the columns, how many
//! rows were changed, or let a statement be stopped: to stop is to stop waiting.

use std::fmt;
use std::pin::Pin;

use async_trait::async_trait;
use base64::Engine as _;
use hyper::body::Body;
use hyper::header::{AUTHORIZATION, CONTENT_TYPE, COOKIE, HOST, LOCATION, SET_COOKIE};
use hyper::{Request, StatusCode};
use hyper_util::rt::TokioIo;
use parking_lot::Mutex;
use serde::de::{Deserializer, MapAccess, Visitor};
use serde::Deserialize;
use serde_json::value::RawValue;
use tokio::sync::Notify;

use super::error::{DbError, Trouble};
use super::risk::Risk;
use super::script::{self, Piece, Statement};
use super::session::{forget, Opening, Session};
use super::settings::{Connection, EngineKind, TlsMode};
use super::tree::{self, named, quote_text, Node, NodeKind, Row, Step, TableColumns};
use super::value::{Cell, Column, Flow, Limits, Output, ValueKind};
use super::wire;

/// The most that is read of an answer.
const MAX_ANSWER: usize = 64 * 1024 * 1024;

/// The ports of the superserver: the one the drivers of IRIS speak to, which is not its web
/// server. They are the ones people know, and write here.
const SUPERSERVER: [u16; 3] = [1972, 51773, 56773];

/// Where IRIS is to be looked for when a port does not answer as its web server does.
fn web_port_hint(connection: &Connection) -> String {
    let port = connection.port();
    let which = "use the port of its Management Portal (52773, or 443 with encryption behind \
                 a web gateway)";

    if SUPERSERVER.contains(&port) {
        format!(
            "{port} is the port of the superserver, for the drivers of IRIS. Vektora talks to \
             IRIS through its web server: {which}."
        )
    } else {
        format!("Vektora talks to IRIS through its web server: {which}.")
    }
}

/// What a wire that broke at the first question of all means: the port is of something else
/// than the web server, or it wants the encryption the connection does not have.
fn unheard(connection: &Connection, error: &DbError) -> DbError {
    let hint = if connection.tls == TlsMode::Off && !SUPERSERVER.contains(&connection.port()) {
        format!(
            "{} If this is its web port, it may want encryption.",
            web_port_hint(connection)
        )
    } else {
        web_port_hint(connection)
    };

    DbError::connect(format!(
        "{}:{} does not answer as a web server ({})",
        connection.host(),
        connection.port(),
        error.message
    ))
    .with_hint(Some(hint))
}

/// An object as its fields come, one after the other: their order is the one of the
/// columns, and a number keeps every digit.
struct Fields(Vec<(String, Box<RawValue>)>);

impl<'de> Deserialize<'de> for Fields {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Read;

        impl<'de> Visitor<'de> for Read {
            type Value = Fields;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a row")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Fields, A::Error> {
                let mut fields = Vec::new();

                while let Some(field) = map.next_entry()? {
                    fields.push(field);
                }

                Ok(Fields(fields))
            }
        }

        deserializer.deserialize_map(Read)
    }
}

/// What the API answers.
#[derive(Deserialize)]
struct Answer<T> {
    #[serde(default)]
    status: Status,
    #[serde(default = "Option::default")]
    result: Option<T>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Status {
    errors: Vec<serde_json::Value>,
    summary: String,
}

#[derive(Deserialize)]
struct Rows {
    #[serde(default = "Vec::new")]
    content: Vec<Fields>,
}

#[derive(Deserialize)]
struct About {
    #[serde(default)]
    content: Server,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Server {
    version: String,
    namespaces: Vec<String>,
}

/// A session with IRIS: the one of the web, that is kept with its cookies so that each
/// question does not take a license of its own.
pub(super) struct Iris {
    opening: Opening,
    namespace: String,
    cookies: Mutex<Vec<(String, String)>>,
    /// The wire of the last question, for the next one: to open one for each takes longer
    /// than most of what is asked.
    wire: Mutex<Option<Kept>>,
    stop: Notify,
}

/// A wire that waits for a question, with the task that moves it.
struct Kept {
    sender: hyper::client::conn::http1::SendRequest<String>,
    _going: Going,
}

impl Iris {
    /// Opens a session, that is ready to be asked.
    pub async fn open(opening: &Opening) -> Result<Self, DbError> {
        let namespace = opening.connection.database.trim();
        let session = Self {
            opening: opening.clone(),
            namespace: if namespace.is_empty() {
                "USER".into()
            } else {
                namespace.to_uppercase()
            },
            cookies: Mutex::new(Vec::new()),
            wire: Mutex::new(None),
            stop: Notify::new(),
        };

        session.about().await.map_err(|error| {
            // a wire that breaks before any answer was never one of the web
            let mut error = if error.kind == Trouble::Lost {
                unheard(&opening.connection, &error)
            } else {
                error
            };

            error.kind = Trouble::Connect;

            error
        })?;

        Ok(session)
    }

    /// A wire to the web server of IRIS.
    async fn reach(&self) -> Result<Kept, DbError> {
        let connection = &self.opening.connection;
        let stream = wire::reach_http(connection, &self.opening.network)
            .await
            .map_err(|error| {
                // TLS that could not be begun: the port may be one that has none
                if error.hint.is_none() && error.message.starts_with("TLS could not be begun") {
                    error.with_hint(Some(format!(
                        "{} A port without encryption takes \"None\".",
                        web_port_hint(connection)
                    )))
                } else {
                    error
                }
            })?;
        let (sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(stream))
            .await
            .map_err(|error| DbError::lost(error.to_string()))?;

        Ok(Kept {
            sender,
            _going: Going(tokio::spawn(conn)),
        })
    }

    /// What is sent to ask the API for something.
    fn request(&self, path: &str, body: Option<String>) -> Result<Request<String>, DbError> {
        let connection = &self.opening.connection;
        let prefix = connection.url_prefix.trim().trim_matches('/');
        let prefix = if prefix.is_empty() {
            String::new()
        } else {
            format!("/{prefix}")
        };
        let mut request = Request::builder()
            .method(if body.is_some() { "POST" } else { "GET" })
            .uri(format!("{prefix}/api/atelier/{path}"))
            .header(
                HOST,
                if connection.host().contains(':') {
                    format!("[{}]:{}", connection.host(), connection.port())
                } else {
                    format!("{}:{}", connection.host(), connection.port())
                },
            )
            .header("accept", "application/json");

        if !connection.user.is_empty() {
            let who = base64::engine::general_purpose::STANDARD.encode(format!(
                "{}:{}",
                connection.user,
                self.opening.password.reveal()
            ));

            request = request.header(AUTHORIZATION, format!("Basic {who}"));
        }

        let cookies = self
            .cookies
            .lock()
            .iter()
            .map(|(name, value)| format!("{name}={value}"))
            .collect::<Vec<_>>()
            .join("; ");

        if !cookies.is_empty() {
            request = request.header(COOKIE, cookies);
        }
        if body.is_some() {
            request = request.header(CONTENT_TYPE, "application/json");
        }

        request
            .body(body.unwrap_or_default())
            .map_err(|_| DbError::settings("the prefix or the namespace cannot be used"))
    }

    /// Asks the API for something.
    async fn ask(&self, path: &str, body: Option<String>) -> Result<Vec<u8>, DbError> {
        let connection = &self.opening.connection;
        let lost = |error: hyper::Error| DbError::lost(error.to_string());
        let mut kept = self.wire.lock().take().filter(|kept| !kept.sender.is_closed());
        let (wire, answer) = loop {
            let is_kept = kept.is_some();
            let mut wire = match kept.take() {
                Some(wire) => wire,
                None => self.reach().await?,
            };

            match wire.sender.send_request(self.request(path, body.clone())?).await {
                Ok(answer) => break (wire, answer),
                // the server closed it while it waited, and the question never left
                Err(error) if is_kept && error.is_canceled() => {}
                Err(error) => return Err(lost(error)),
            }
        };
        let status = answer.status();
        let sent_to = answer
            .headers()
            .get(LOCATION)
            .and_then(|place| place.to_str().ok())
            .map(str::to_string);

        for cookie in answer.headers().get_all(SET_COOKIE) {
            let Some((name, value)) = cookie
                .to_str()
                .ok()
                .and_then(|cookie| cookie.split(';').next()?.split_once('='))
            else {
                continue;
            };
            let mut cookies = self.cookies.lock();

            cookies.retain(|(known, _)| known != name.trim());
            cookies.push((name.trim().to_string(), value.trim().to_string()));
        }

        let mut body = answer.into_body();
        let mut whole = Vec::new();

        while let Some(frame) =
            std::future::poll_fn(|context| Pin::new(&mut body).poll_frame(context)).await
        {
            if let Ok(data) = frame.map_err(lost)?.into_data() {
                if whole.len() + data.len() > MAX_ANSWER {
                    return Err(DbError::server(
                        "the answer is too large: ask for fewer rows, with TOP",
                    ));
                }
                whole.extend_from_slice(&data);
            }
        }

        // read to its end, it can take another question
        *self.wire.lock() = Some(wire);

        match status {
            StatusCode::UNAUTHORIZED => Err(DbError::connect(
                "the server does not take the user and the password",
            )
            .with_code(401)),
            StatusCode::FORBIDDEN => Err(DbError::connect(
                "the user may not use this API: it needs %Development, or the application \
                 /api/atelier is closed",
            )
            .with_code(403)),
            StatusCode::NOT_FOUND if errors_of(&whole).is_none() => Err(DbError::connect(
                "there is nothing at that address: look at the prefix and at the namespace",
            )
            .with_code(404)),
            // an error of a statement may come with any of the others
            _ if errors_of(&whole).is_some() || status.is_success() => Ok(whole),
            // sent elsewhere: a web server that only answers with encryption, most often
            _ if status.is_redirection() => Err(DbError::connect(format!(
                "the server sends to another address: {}",
                sent_to.as_deref().unwrap_or("it does not say which")
            ))
            .with_code(status.as_u16())
            .with_hint(Some(
                if sent_to.as_deref().is_some_and(|place| place.starts_with("https:"))
                    && connection.tls == TlsMode::Off
                {
                    "It wants encryption: choose one, with the port of HTTPS (443).".to_string()
                } else {
                    "Write its server, its port and the path of its web server as that address \
                     has them."
                        .to_string()
                },
            ))),
            // plain words to a port that wants encryption
            StatusCode::BAD_REQUEST if connection.tls == TlsMode::Off => {
                Err(DbError::connect(format!("the server answered {status}"))
                    .with_code(status.as_u16())
                    .with_hint(Some(
                        "This port may want encryption: choose one, or use the port without it."
                            .to_string(),
                    )))
            }
            _ => Err(DbError::server(format!("the server answered {status}"))
                .with_code(status.as_u16())),
        }
    }

    async fn about(&self) -> Result<Server, DbError> {
        let body = self.ask("", None).await?;

        read::<About>(&body)?
            .map(|about| about.content)
            .ok_or_else(|| DbError::connect("this is not the API of IRIS"))
    }

    async fn query(&self, namespace: &str, sql: &str) -> Result<Vec<Fields>, DbError> {
        // a namespace such as %SYS has a letter that means something in an address
        let namespace: String = namespace
            .bytes()
            .map(|byte| match byte {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => {
                    char::from(byte).to_string()
                }
                _ => format!("%{byte:02X}"),
            })
            .collect();
        let body = serde_json::json!({ "query": sql, "parameters": [] }).to_string();
        let answer = self
            .ask(&format!("v1/{namespace}/action/query"), Some(body))
            .await?;

        Ok(read::<Rows>(&answer)?.map_or_else(Vec::new, |rows| rows.content))
    }

    /// Asks the catalog of the namespace of a path.
    async fn catalog(&self, path: &[Step], sql: &str) -> Result<Vec<Row>, DbError> {
        let namespace = named(path, NodeKind::Database).unwrap_or(&self.namespace);
        let limits = Limits::default();

        Ok(self
            .query(namespace, sql)
            .await?
            .into_iter()
            .map(|Fields(fields)| {
                fields
                    .iter()
                    .map(|(_, value)| match cell(value, &limits) {
                        Cell::Text(text) => Some(text).filter(|text| !text.is_empty()),
                        Cell::Int(value) => Some(value.to_string()),
                        Cell::Bool(value) => Some(value.to_string()),
                        _ => None,
                    })
                    .collect()
            })
            .collect())
    }
}

/// Ends a task when what waits for it is gone.
struct Going(tokio::task::JoinHandle<Result<(), hyper::Error>>);

impl Drop for Going {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// The errors an answer tells, when it has some.
fn errors_of(body: &[u8]) -> Option<DbError> {
    let answer: Answer<serde::de::IgnoredAny> = serde_json::from_slice(body).ok()?;
    let first = answer.status.errors.first();
    let text = match first {
        Some(serde_json::Value::String(text)) => text.clone(),
        Some(error) => error
            .get("error")
            .or_else(|| error.get("summary"))
            .and_then(serde_json::Value::as_str)
            .map_or_else(|| answer.status.summary.clone(), String::from),
        None if !answer.status.summary.is_empty() => answer.status.summary.clone(),
        None => return None,
    };

    Some(told(&text))
}

/// An error of SQL, with its number apart: `ERROR #5540: SQLCODE: -30 Message:  Table ...`.
fn told(text: &str) -> DbError {
    let Some((_, rest)) = text.split_once("SQLCODE:") else {
        return DbError::server(text);
    };
    let rest = rest.trim_start();
    let end = rest
        .find(|c: char| !(c == '-' || c.is_ascii_digit()))
        .unwrap_or(rest.len());
    let message = rest[end..]
        .split_once("Message:")
        .map_or(text, |(_, message)| message.trim());

    DbError::server(if message.is_empty() { text } else { message }).with_code(&rest[..end])
}

fn read<T: for<'a> Deserialize<'a>>(body: &[u8]) -> Result<Option<T>, DbError> {
    if let Some(error) = errors_of(body) {
        return Err(error);
    }

    serde_json::from_slice::<Answer<T>>(body)
        .map(|answer| answer.result)
        .map_err(|_| DbError::server("the server did not answer as the API of IRIS does"))
}

/// A value of a row.
fn cell(raw: &RawValue, limits: &Limits) -> Cell {
    let text = raw.get();

    match text.as_bytes().first() {
        Some(b'"') => serde_json::from_str::<String>(text)
            .map_or(Cell::Null, |text| limits.text(text)),
        Some(b't') => Cell::Bool(true),
        Some(b'f') => Cell::Bool(false),
        Some(b'n') | None => Cell::Null,
        Some(b'{' | b'[') => limits.text(text),
        Some(_) => Cell::number(text),
    }
}

fn kind_of(raw: &RawValue) -> ValueKind {
    match raw.get().as_bytes().first() {
        Some(b'"') => ValueKind::Text,
        Some(b't' | b'f') => ValueKind::Bool,
        Some(b'{' | b'[') => ValueKind::Json,
        Some(b'n') | None => ValueKind::Null,
        Some(_) => ValueKind::Number,
    }
}

/// A read that asks for no more rows than what is taken, when it says nothing of it: the
/// API has no limit, and sends them all in one answer.
fn limited(text: &str, rows: usize) -> String {
    let found = script::read(EngineKind::Iris, text);
    let mut depth = 0;
    let words: Vec<_> = found
        .tokens
        .iter()
        .filter(|token| !matches!(token.piece, Piece::Comment))
        .filter_map(|token| {
            match token.piece {
                Piece::Symbol('(') => depth += 1,
                Piece::Symbol(')') => depth -= 1,
                _ => {}
            }

            // only what is outside of any parenthesis
            (depth == 0 && matches!(token.piece, Piece::Word))
                .then(|| (text[token.start..token.end].to_ascii_uppercase(), token.end))
        })
        .collect();
    let is = |index: usize, word: &str| words.get(index).is_some_and(|(found, _)| found == word);
    let has = |word: &str| words.iter().any(|(found, _)| found == word);

    if !is(0, "SELECT")
        || ["TOP", "UNION", "EXCEPT", "INTERSECT", "LIMIT", "OFFSET", "FETCH"]
            .iter()
            .any(|word| has(word))
    {
        return text.to_string();
    }

    let mut last = 0;

    // `%NOLOCK` and the like go before the TOP, as DISTINCT does, or IRIS does not take it
    while let Some((word, end)) = words.get(last + 1) {
        let is_hint = ["NOLOCK", "NOFPLAN", "NORUNTIME", "PROFILE", "PROFILE_ALL"]
            .contains(&word.as_str())
            && text[..end - word.len()].ends_with('%');

        if !is_hint && word != "DISTINCT" && word != "ALL" {
            break;
        }
        last += 1;
    }
    // `DISTINCT BY (a)` has its own words before the TOP
    if is(last + 1, "BY") {
        return text.to_string();
    }

    let after = words[last].1;

    format!("{} TOP {rows}{}", &text[..after], &text[after..])
}

/// The columns of the tables: schema, table, name, type, null, key, what it refers to and
/// its default.
fn columns_sql(filter: &str) -> String {
    format!(
        "SELECT TOP {} c.TABLE_SCHEMA AS c1, c.TABLE_NAME AS c2, c.COLUMN_NAME AS c3, \
         c.DATA_TYPE AS c4, c.IS_NULLABLE AS c5, c.PRIMARY_KEY AS c6, \
         (SELECT TOP 1 k.REFERENCED_TABLE_SCHEMA || '.' || k.REFERENCED_TABLE_NAME || '.' || \
         k.REFERENCED_COLUMN_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k \
         WHERE k.TABLE_SCHEMA = c.TABLE_SCHEMA AND k.TABLE_NAME = c.TABLE_NAME \
         AND k.COLUMN_NAME = c.COLUMN_NAME AND k.REFERENCED_TABLE_NAME IS NOT NULL) AS c7, \
         c.COLUMN_DEFAULT AS c8 \
         FROM INFORMATION_SCHEMA.COLUMNS c WHERE {filter} \
         ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION",
        tree::MAX_COLUMNS
    )
}

/// The indexes of a table, from a row for each of their columns: name, column, and whether
/// it may be twice.
fn indexes(rows: &[Row]) -> Vec<Row> {
    let mut found: Vec<(String, Vec<String>, bool)> = Vec::new();

    for row in rows {
        let (name, column) = (tree::text(row, 0), tree::text(row, 1).to_string());

        match found.last_mut().filter(|(last, _, _)| last == name) {
            Some((_, columns, _)) => columns.push(column),
            None => found.push((
                name.to_string(),
                vec![column],
                matches!(tree::text(row, 2), "0" | "false" | "NO"),
            )),
        }
    }

    found
        .into_iter()
        .map(|(name, columns, is_unique)| {
            vec![
                Some(name),
                Some(columns.join(", ")),
                Some(is_unique.to_string()),
            ]
        })
        .collect()
}

#[async_trait]
impl Session for Iris {
    async fn server(&self) -> Result<String, DbError> {
        Ok(self.about().await?.version)
    }

    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError> {
        if named(path, NodeKind::Database).is_none() {
            let mut names = self.about().await?.namespaces;

            if !names.contains(&self.namespace) {
                names.push(self.namespace.clone());
            }
            names.sort_by_key(|name| (name.starts_with('%'), name.clone()));

            return Ok(names
                .into_iter()
                .map(|name| Node::new(NodeKind::Database, name))
                .collect());
        }

        let quote = |text: &str| quote_text(EngineKind::Iris, text);
        let Some(schema) = named(path, NodeKind::Schema) else {
            let mut rows = self
                .catalog(
                    path,
                    "SELECT 'schema' AS c1, SCHEMA_NAME AS c2 FROM INFORMATION_SCHEMA.SCHEMATA",
                )
                .await?;

            // the ones of the system go last
            rows.sort_by_key(|row| {
                let name = tree::text(row, 1).to_string();

                (
                    name.starts_with('%') || name == "INFORMATION_SCHEMA",
                    name.to_lowercase(),
                )
            });

            return Ok(tree::objects(&rows));
        };
        let schema = quote(schema);
        let table = named(path, NodeKind::Table).or_else(|| named(path, NodeKind::View));
        let Some(table) = table else {
            let mut rows = self
                .catalog(
                    path,
                    &format!(
                        "SELECT TABLE_TYPE AS c1, TABLE_NAME AS c2 FROM INFORMATION_SCHEMA.TABLES \
                         WHERE TABLE_SCHEMA = {schema} ORDER BY TABLE_NAME"
                    ),
                )
                .await?;

            rows.sort_by_key(|row| tree::text(row, 0).to_ascii_uppercase().contains("VIEW"));
            rows.extend(
                self.catalog(
                    path,
                    &format!(
                        "SELECT 'routine' AS c1, ROUTINE_NAME AS c2, ROUTINE_TYPE AS c3 \
                         FROM INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_SCHEMA = {schema} \
                         ORDER BY ROUTINE_NAME"
                    ),
                )
                .await?,
            );

            return Ok(tree::objects(&rows));
        };
        let table = quote(table);
        let columns: Vec<Row> = self
            .catalog(
                path,
                &columns_sql(&format!(
                    "c.TABLE_SCHEMA = {schema} AND c.TABLE_NAME = {table}"
                )),
            )
            .await?
            .into_iter()
            .map(|row| row.into_iter().skip(2).collect())
            .collect();
        let found = self
            .catalog(
                path,
                &format!(
                    "SELECT INDEX_NAME AS c1, COLUMN_NAME AS c2, NON_UNIQUE AS c3 \
                     FROM INFORMATION_SCHEMA.INDEXES WHERE TABLE_SCHEMA = {schema} \
                     AND TABLE_NAME = {table} ORDER BY INDEX_NAME, ORDINAL_POSITION"
                ),
            )
            .await?;

        Ok(tree::table(&columns, &indexes(&found)))
    }

    async fn columns(&self, path: &[Step]) -> Result<Vec<TableColumns>, DbError> {
        let filter = match named(path, NodeKind::Schema) {
            Some(schema) => format!("c.TABLE_SCHEMA = {}", quote_text(EngineKind::Iris, schema)),
            None => {
                "NOT c.TABLE_SCHEMA %STARTSWITH '%' AND c.TABLE_SCHEMA <> 'INFORMATION_SCHEMA'"
                    .to_string()
            }
        };

        Ok(tree::grouped(
            &self.catalog(path, &columns_sql(&filter)).await?,
        ))
    }

    fn questions(&self, path: &[Step]) -> Vec<super::blueprint::Question> {
        super::blueprint::iris(path)
    }

    async fn catalog_rows(&self, path: &[Step], sql: String) -> Result<Vec<Row>, DbError> {
        self.catalog(path, &sql).await
    }

    async fn ddl(&self, path: &[Step]) -> Result<String, DbError> {
        let schema = named(path, NodeKind::Schema).unwrap_or("SQLUser");
        let table = named(path, NodeKind::Table)
            .ok_or_else(|| DbError::unsupported("only a table is told"))?;

        Ok(tree::create_table(
            EngineKind::Iris,
            &[schema, table],
            &self.children(path).await?,
        ))
    }

    async fn run(
        &self,
        statement: &Statement,
        risk: Risk,
        output: &Output,
    ) -> Result<(), DbError> {
        let text = if risk == Risk::Read {
            limited(&statement.text, output.limits.max_rows.saturating_add(1))
        } else {
            statement.text.clone()
        };

        forget(&self.stop);

        let rows = tokio::select! {
            rows = self.query(&self.namespace, &text) => rows?,
            () = self.stop.notified() => {
                output.notice("the server was not told: IRIS may still be at it");

                return Err(DbError::new(Trouble::Cancelled, "it is not waited for any more"));
            }
        };
        let Some(Fields(first)) = rows.first() else {
            if risk == Risk::Read {
                output.notice("no rows, and IRIS does not say the columns when there are none");
            }

            return Ok(());
        };
        let columns = first
            .iter()
            .enumerate()
            .map(|(index, (name, _))| {
                // the first that has something says what it is
                let kind = rows
                    .iter()
                    .filter_map(|Fields(row)| row.get(index))
                    .map(|(_, value)| kind_of(value))
                    .find(|kind| *kind != ValueKind::Null)
                    .unwrap_or(ValueKind::Null);

                Column::new(name, "", kind)
            })
            .collect();

        output.columns(columns);
        for Fields(row) in &rows {
            let cells = row.iter().map(|(_, value)| cell(value, &output.limits));

            if output.row(cells.collect()) == Flow::Enough {
                break;
            }
        }

        Ok(())
    }

    async fn cancel(&self) {
        self.stop.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_read_asks_for_what_is_taken() {
        for (text, sent) in [
            ("SELECT a FROM b", "SELECT TOP 5 a FROM b"),
            ("select distinct a from b", "select distinct TOP 5 a from b"),
            ("SELECT ALL a FROM b", "SELECT ALL TOP 5 a FROM b"),
            ("SELECT/* x */a FROM b", "SELECT TOP 5/* x */a FROM b"),
            (
                "SELECT a FROM (SELECT TOP 3 a FROM b)",
                "SELECT TOP 5 a FROM (SELECT TOP 3 a FROM b)",
            ),
            ("SELECT 'TOP' FROM b", "SELECT TOP 5 'TOP' FROM b"),
            ("SELECT %NOLOCK a FROM b", "SELECT %NOLOCK TOP 5 a FROM b"),
            (
                "select %nolock %PROFILE distinct a from b",
                "select %nolock %PROFILE distinct TOP 5 a from b",
            ),
            // a function of IRIS is something that is read, and no hint
            ("SELECT %EXACT(a) FROM b", "SELECT TOP 5 %EXACT(a) FROM b"),
        ] {
            assert_eq!(limited(text, 5), sent);
        }
        for same in [
            "SELECT TOP 3 a FROM b",
            "SELECT DISTINCT BY (a) a, c FROM b",
            "SELECT %NOLOCK DISTINCT BY (a) a, c FROM b",
            "SELECT a FROM b UNION SELECT a FROM c",
            "SELECT a FROM b LIMIT 3",
            "WITH x AS (SELECT 1) SELECT * FROM x",
            "CALL a.b()",
        ] {
            assert_eq!(limited(same, 5), same);
        }
    }

    #[test]
    fn an_error_has_its_number_apart() {
        let error = told("ERROR #5540: SQLCODE: -30 Message:  Table 'A.B' not found");

        assert_eq!(error.code.as_deref(), Some("-30"));
        assert_eq!(error.message, "Table 'A.B' not found");
        assert_eq!(told("ERROR #16004: x").message, "ERROR #16004: x");
        assert!(errors_of(br#"{"status":{"errors":[],"summary":""},"result":{}}"#).is_none());
        assert!(errors_of(b"<html>").is_none());
    }

    #[test]
    fn a_row_keeps_its_order_and_its_digits() {
        let body = br#"{"status":{"errors":[],"summary":""},"console":[],"result":{"content":[
            {"z":12345678901234567890.5,"a":9007199254740993,"m":"\u00f1","n":null,"o":""}]}}"#;
        let rows = read::<Rows>(body).unwrap().unwrap().content;
        let limits = Limits::default();

        assert_eq!(
            rows[0]
                .0
                .iter()
                .map(|(name, value)| (name.as_str(), cell(value, &limits)))
                .collect::<Vec<_>>(),
            [
                ("z", Cell::Text("12345678901234567890.5".into())),
                ("a", Cell::Text("9007199254740993".into())),
                ("m", Cell::Text("ñ".into())),
                ("n", Cell::Null),
                ("o", Cell::Text(String::new())),
            ]
        );
    }

    #[test]
    fn the_columns_of_an_index_are_joined() {
        use super::super::tree::tests::row;

        assert_eq!(
            indexes(&[
                row(&["a", "x", "1"]),
                row(&["b", "y", "0"]),
                row(&["b", "z", "0"])
            ]),
            [row(&["a", "x", "false"]), row(&["b", "y, z", "true"])]
        );
    }
}
