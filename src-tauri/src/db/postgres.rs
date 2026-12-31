//! PostgreSQL. What is asked is sent as a text and comes as texts, so every type is shown
//! as the server writes it, with all its digits.

use std::future::Future;
use std::pin::{pin, Pin};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};

use async_trait::async_trait;
use futures_util::TryStreamExt;
use parking_lot::Mutex;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio_postgres::config::SslMode;
use tokio_postgres::error::ErrorPosition;
use tokio_postgres::tls::{ChannelBinding, NoTls, TlsConnect, TlsStream};
use tokio_postgres::types::{Kind, Type};
use tokio_postgres::{AsyncMessage, CancelToken, Client, Config, SimpleQueryMessage};
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::{client, TlsConnector};

use super::error::{DbError, Position, Trouble};
use super::risk::Risk;
use super::script::Statement;
use super::session::{Opening, Session};
use super::settings::EngineKind;
use super::tree::{self, named, quote_text, Node, NodeKind, Row, Step, TableColumns};
use super::value::{Cell, Column, Flow, Limits, Output, ValueKind};
use super::wire;

/// How many rows are asked for at once: a few at first, for the first ones to be seen
/// soon, and more each time, so that many rows are not many trips.
const PAGE: usize = 200;
const PAGE_GROWTH: usize = 5;
const PAGE_MOST: usize = 5000;

/// How many rows the next page asks for, after one of `page` and with `left` still to be
/// taken.
fn next_page(page: usize, left: usize) -> usize {
    page.saturating_mul(PAGE_GROWTH).min(PAGE_MOST).min(left).max(1)
}

/// TLS for the driver, with what this app trusts.
#[derive(Clone)]
struct Tls {
    connector: TlsConnector,
    name: ServerName<'static>,
}

/// What the driver speaks over once there is TLS.
struct Secure(client::TlsStream<TcpStream>);

impl TlsConnect<TcpStream> for Tls {
    type Stream = Secure;
    type Error = std::io::Error;
    type Future = Pin<Box<dyn Future<Output = std::io::Result<Secure>> + Send>>;

    fn connect(self, stream: TcpStream) -> Self::Future {
        Box::pin(async move { self.connector.connect(self.name, stream).await.map(Secure) })
    }
}

impl AsyncRead for Secure {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.0).poll_read(context, buffer)
    }
}

impl AsyncWrite for Secure {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.0).poll_write(context, bytes)
    }

    fn poll_flush(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.0).poll_flush(context)
    }

    fn poll_shutdown(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.0).poll_shutdown(context)
    }
}

impl TlsStream for Secure {
    /// Ties the password to this very connection: who is in the middle cannot use it.
    fn channel_binding(&self) -> ChannelBinding {
        self.0
            .get_ref()
            .1
            .peer_certificates()
            .and_then(|certs| certs.first())
            .and_then(|cert| end_point(cert))
            .map_or_else(ChannelBinding::none, ChannelBinding::tls_server_end_point)
    }
}

/// The mark of a certificate, with the hash it was signed with (RFC 5929). Nothing for one
/// whose hash is not said by its signature.
fn end_point(der: &[u8]) -> Option<Vec<u8>> {
    use sha2::{Digest, Sha256, Sha384, Sha512};
    use x509_cert::der::Decode;

    let cert = x509_cert::Certificate::from_der(der).ok()?;
    let algorithm = cert.signature_algorithm().oid.to_string();

    match algorithm.as_str() {
        // the ones of MD5 and SHA-1 take SHA-256 as well
        "1.2.840.113549.1.1.4" | "1.2.840.113549.1.1.5" | "1.2.840.10045.4.1"
        | "1.2.840.113549.1.1.11" | "1.2.840.10045.4.3.2" => Some(Sha256::digest(der).to_vec()),
        "1.2.840.113549.1.1.12" | "1.2.840.10045.4.3.3" => Some(Sha384::digest(der).to_vec()),
        "1.2.840.113549.1.1.13" | "1.2.840.10045.4.3.4" => Some(Sha512::digest(der).to_vec()),
        _ => None,
    }
}

/// What the server says while nobody asks: notices.
type Notices = Arc<Mutex<Vec<String>>>;

/// Keeps a connection going until it ends, and what is said on it.
fn drive<S, T>(mut connection: tokio_postgres::Connection<S, T>, notices: Notices)
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    T: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    tokio::spawn(async move {
        while let Some(Ok(message)) =
            std::future::poll_fn(|context| connection.poll_message(context)).await
        {
            if let AsyncMessage::Notice(notice) = message {
                let mut notices = notices.lock();

                if notices.len() < 200 {
                    notices.push(format!("{}: {}", notice.severity(), notice.message()));
                }
            }
        }
    });
}

/// A session with PostgreSQL.
pub(super) struct Postgres {
    client: Client,
    token: CancelToken,
    tls: Option<Tls>,
    opening: Opening,
    notices: Notices,
    /// Whether the person began a transaction. What this program begins is not told here.
    is_in_transaction: AtomicBool,
}

impl Postgres {
    /// Opens a session, that is ready to be asked.
    pub async fn open(opening: &Opening) -> Result<Self, DbError> {
        let connection = &opening.connection;
        let mut config = Config::new();

        config.user(if connection.user.is_empty() {
            "postgres"
        } else {
            &connection.user
        });
        config.application_name("vektora");
        if !connection.database.trim().is_empty() {
            config.dbname(connection.database.trim());
        }
        if !opening.password.is_empty() {
            config.password(opening.password.reveal());
        }

        let tls = match wire::tls_of(connection, &opening.network)? {
            Some(config) => Some(Tls {
                connector: TlsConnector::from(config),
                name: wire::server_name(connection.tls_name())?,
            }),
            None => None,
        };
        let stream = wire::reach(connection).await?;
        let notices = Notices::default();
        let refused = |error: tokio_postgres::Error| {
            let is_tls = std::error::Error::source(&error)
                .is_some_and(|source| source.to_string().contains("not support TLS"));
            let mut told = failed(&error);

            told.kind = Trouble::Connect;
            if is_tls {
                told.message =
                    "the server does not speak TLS: turn it off for this connection, if the way \
                     to it is safe"
                        .into();
            }

            told
        };
        let client = match tls.clone() {
            Some(tls) => {
                config.ssl_mode(SslMode::Require);

                let (client, connection) =
                    config.connect_raw(stream, tls).await.map_err(refused)?;

                drive(connection, notices.clone());

                client
            }
            None => {
                config.ssl_mode(SslMode::Disable);

                let (client, connection) =
                    config.connect_raw(stream, NoTls).await.map_err(refused)?;

                drive(connection, notices.clone());

                client
            }
        };
        let session = Self {
            token: client.cancel_token(),
            client,
            tls,
            opening: opening.clone(),
            notices,
            is_in_transaction: AtomicBool::new(false),
        };

        // where a quote ends is what `script` thinks
        session
            .client
            .batch_execute("SET standard_conforming_strings = on")
            .await
            .map_err(|error| failed(&error))?;
        session.lock_writes().await?;
        if let Some(schema) = connection.option("schema") {
            session
                .client
                .batch_execute(&format!(
                    "SET search_path TO {}",
                    tree::quote_name(EngineKind::Postgres, schema)
                ))
                .await
                .map_err(|error| failed(&error))?;
        }

        Ok(session)
    }

    /// Says again that nothing is written, for whatever was said since.
    async fn lock_writes(&self) -> Result<(), DbError> {
        if !self.opening.connection.read_only {
            return Ok(());
        }

        self.client
            .batch_execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
            .await
            .map_err(|error| failed(&error))
    }

    /// Asks the catalog.
    async fn ask(&self, sql: &str) -> Result<Vec<Row>, DbError> {
        let stream = self
            .client
            .simple_query_raw(sql)
            .await
            .map_err(|error| failed(&error))?;
        let mut stream = pin!(stream);
        let mut room = tree::Room::default();
        let mut rows = Vec::new();

        while let Some(message) = stream.try_next().await.map_err(|error| failed(&error))? {
            if let SimpleQueryMessage::Row(row) = message {
                let row: Row = (0..row.len())
                    .map(|index| row.get(index).map(String::from))
                    .collect();

                room.take_row(&row)?;
                rows.push(row);
            }
        }

        Ok(rows)
    }

    /// Runs something, and leaves its rows. Gives how many rows it says it was for.
    async fn rows(
        &self,
        sql: &str,
        kinds: &[ValueKind],
        output: &Output,
    ) -> Result<(u64, Flow), tokio_postgres::Error> {
        let stream = self.client.simple_query_raw(sql).await?;
        let mut stream = pin!(stream);
        let mut count = 0;
        let mut flow = Flow::More;

        while let Some(message) = stream.try_next().await? {
            match message {
                SimpleQueryMessage::Row(row) => {
                    let cells = (0..row.len())
                        .map(|index| {
                            let kind = kinds.get(index).copied().unwrap_or_default();

                            row.get(index)
                                .map_or(Cell::Null, |text| cell(kind, text, &output.limits))
                        })
                        .collect();

                    flow = output.row(cells);
                }
                SimpleQueryMessage::CommandComplete(rows) => count = rows,
                _ => {}
            }
        }

        Ok((count, flow))
    }

    /// Reads with a cursor of the server: only what is shown is ever sent, and a
    /// transaction of the person is not broken to stop it.
    async fn read(
        &self,
        text: &str,
        kinds: &[ValueKind],
        output: &Output,
    ) -> Result<(), DbError> {
        let is_own = !self.is_in_transaction.load(Ordering::Relaxed);
        // with its transaction in the same trip: one that fails is ended below all the same
        let begin = match (is_own, self.opening.connection.read_only) {
            (false, _) => "",
            (true, true) => "BEGIN READ ONLY; ",
            (true, false) => "BEGIN; ",
        };
        let asked = self
            .client
            .batch_execute(&format!(
                "{begin}DECLARE vektora_page NO SCROLL CURSOR FOR {text}"
            ))
            .await;
        // one more than there is room for tells whether there were more
        let most = output.limits.max_rows.saturating_add(1);
        let mut left = most;
        let mut page = PAGE.min(most);
        let result = match asked {
            Ok(()) => loop {
                let fetched = self
                    .rows(&format!("FETCH {page} FROM vektora_page"), kinds, output)
                    .await;

                match fetched {
                    Ok((count, Flow::More)) if count >= page as u64 => {
                        left = left.saturating_sub(page).max(1);
                        page = next_page(page, left);
                    }
                    Ok(_) => break Ok(()),
                    Err(error) => break Err(failed(&error)),
                }
            },
            Err(error) => Err(failed(&error)),
        };

        // it ends in any case, and what went wrong first is what is told
        let end = match (is_own, result.is_ok()) {
            (true, true) => "COMMIT",
            (true, false) => "ROLLBACK",
            (false, true) => "CLOSE vektora_page",
            // the transaction of the person is broken, and they are who ends it
            (false, false) => return result,
        };
        let ended = self
            .client
            .batch_execute(end)
            .await
            .map_err(|error| failed(&error));

        result.and(ended)
    }

    /// Follows the transactions of the person by what they ask.
    fn follow(&self, text: &str) {
        let words: Vec<String> = text
            .split_whitespace()
            .take(4)
            .map(|word| word.trim_end_matches(';').to_ascii_uppercase())
            .collect();
        let word = |index: usize| words.get(index).map_or("", String::as_str);
        let is_in = match word(0) {
            "BEGIN" | "START" => true,
            // back to a point, or to another transaction, it is still in one
            "ROLLBACK" | "COMMIT" | "END" | "ABORT" => {
                words.iter().any(|word| word == "TO") || word(words.len() - 1) == "CHAIN"
                    && !words.iter().any(|word| word == "NO")
            }
            "PREPARE" if word(1) == "TRANSACTION" => false,
            _ => return,
        };

        self.is_in_transaction.store(is_in, Ordering::Relaxed);
    }
}

/// An error of the driver, as this program tells it.
fn failed(error: &tokio_postgres::Error) -> DbError {
    if let Some(told) = error.as_db_error() {
        let hint = [told.detail(), told.hint()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join("\n");

        return DbError::server(told.message())
            .with_code(told.code().code())
            .with_hint(Some(hint));
    }

    let source = std::error::Error::source(error)
        .map(|source| format!(": {source}"))
        .unwrap_or_default();
    let message = format!("{error}{source}");

    if error.is_closed() || message.contains("communicating with the server") {
        DbError::lost(message)
    } else {
        DbError::server(message)
    }
}

/// The same, of a text that was sent as it is: with its place in it.
fn failed_in(error: &tokio_postgres::Error, text: &str) -> DbError {
    failed(error).with_position(place(error.as_db_error().and_then(|told| told.position()), text))
}

/// A place as a line and a column.
fn place(position: Option<&ErrorPosition>, text: &str) -> Option<Position> {
    match position? {
        // letters, from 1
        ErrorPosition::Original(at) => {
            Some(Position::of_char(text, (*at as usize).saturating_sub(1)))
        }
        ErrorPosition::Internal { .. } => None,
    }
}

/// What the values of a type are.
fn kind_of(kind: &Type) -> ValueKind {
    match kind.kind() {
        Kind::Simple => {}
        Kind::Domain(of) => return kind_of(of),
        _ => return ValueKind::Text,
    }

    match *kind {
        Type::INT2
        | Type::INT4
        | Type::INT8
        | Type::OID
        | Type::FLOAT4
        | Type::FLOAT8
        | Type::NUMERIC => ValueKind::Number,
        Type::BOOL => ValueKind::Bool,
        Type::DATE
        | Type::TIME
        | Type::TIMETZ
        | Type::TIMESTAMP
        | Type::TIMESTAMPTZ => ValueKind::Date,
        Type::JSON | Type::JSONB => ValueKind::Json,
        Type::BYTEA => ValueKind::Binary,
        _ => ValueKind::Text,
    }
}

/// A value, from how the server writes it.
fn cell(kind: ValueKind, text: &str, limits: &Limits) -> Cell {
    match kind {
        ValueKind::Bool => match text {
            "t" => Cell::Bool(true),
            "f" => Cell::Bool(false),
            _ => limits.text(text),
        },
        ValueKind::Number => Cell::number(text),
        ValueKind::Binary => match text.strip_prefix("\\x") {
            Some(hex) => {
                let shown = if limits.whole_binary {
                    hex
                } else {
                    hex.get(..64).unwrap_or(hex)
                };

                Cell::Binary {
                    hex: shown.to_string(),
                    size: hex.len() / 2,
                }
            }
            None => limits.text(text),
        },
        _ => limits.text(text),
    }
}

/// The columns of the tables of a schema: schema, table, name, type, null, key, what it
/// refers to and its default.
fn columns_sql(filter: &str) -> String {
    format!(
        "SELECT n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod), \
         NOT a.attnotnull, \
         EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid \
           AND k.contype = 'p' AND a.attnum = ANY (k.conkey)), \
         (SELECT rn.nspname || '.' || rc.relname || '.' || ra.attname \
           FROM pg_catalog.pg_constraint f \
           JOIN pg_catalog.pg_class rc ON rc.oid = f.confrelid \
           JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace \
           JOIN pg_catalog.pg_attribute ra ON ra.attrelid = f.confrelid \
             AND ra.attnum = f.confkey[array_position(f.conkey, a.attnum)] \
           WHERE f.conrelid = c.oid AND f.contype = 'f' AND a.attnum = ANY (f.conkey) \
           ORDER BY f.conname LIMIT 1), \
         pg_get_expr(d.adbin, d.adrelid) \
         FROM pg_catalog.pg_attribute a \
         JOIN pg_catalog.pg_class c ON c.oid = a.attrelid \
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace \
         LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum \
         WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r', 'v', 'm', 'f', 'p') \
         AND {filter} ORDER BY n.nspname, c.relname, a.attnum LIMIT {}",
        tree::MAX_COLUMNS
    )
}

#[async_trait]
impl Session for Postgres {
    async fn server(&self) -> Result<String, DbError> {
        let rows = self.ask("SHOW server_version").await?;
        let version = rows.first().map_or("", |row| tree::text(row, 0)).to_string();

        Ok(format!("PostgreSQL {version}"))
    }

    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError> {
        let quote = |text: &str| quote_text(EngineKind::Postgres, text);
        let Some(schema) = named(path, NodeKind::Schema) else {
            let rows = self
                .ask(
                    "SELECT 'schema', nspname FROM pg_catalog.pg_namespace \
                     WHERE nspname !~ '^pg_(toast|temp)' ORDER BY \
                     nspname IN ('pg_catalog', 'information_schema'), nspname",
                )
                .await?;

            return Ok(tree::objects(&rows));
        };
        let schema = quote(schema);
        let table = named(path, NodeKind::Table).or_else(|| named(path, NodeKind::View));
        let Some(table) = table else {
            let rows = self
                .ask(&format!(
                    "SELECT CASE WHEN c.relkind IN ('v', 'm') THEN 'view' ELSE 'table' END, \
                     c.relname, CASE c.relkind WHEN 'm' THEN 'materialized' WHEN 'f' THEN \
                     'foreign' WHEN 'p' THEN 'partitioned' ELSE '' END, 1 \
                     FROM pg_catalog.pg_class c \
                     JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace \
                     WHERE n.nspname = {schema} AND c.relkind IN ('r', 'v', 'm', 'f', 'p') \
                     AND NOT c.relispartition \
                     UNION ALL SELECT 'routine', p.proname, \
                     pg_get_function_identity_arguments(p.oid), 2 \
                     FROM pg_catalog.pg_proc p \
                     JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace \
                     WHERE n.nspname = {schema} ORDER BY 4, 1, 2"
                ))
                .await?;

            return Ok(tree::objects(&rows));
        };
        let columns = self
            .ask(&columns_sql(&format!(
                "n.nspname = {schema} AND c.relname = {}",
                quote(table)
            )))
            .await?;
        let columns: Vec<Row> = columns
            .into_iter()
            .map(|row| row.into_iter().skip(2).collect())
            .collect();
        let indexes = self
            .ask(&format!(
                "SELECT i.relname, (SELECT string_agg(pg_get_indexdef(x.indexrelid, g, true), \
                 ', ' ORDER BY g) FROM generate_series(1, x.indnkeyatts) g), x.indisunique \
                 FROM pg_catalog.pg_index x \
                 JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid \
                 JOIN pg_catalog.pg_class c ON c.oid = x.indrelid \
                 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace \
                 WHERE n.nspname = {schema} AND c.relname = {} ORDER BY 1",
                quote(table)
            ))
            .await?;

        Ok(tree::table(&columns, &indexes))
    }

    async fn columns(&self, path: &[Step]) -> Result<Vec<TableColumns>, DbError> {
        let filter = match named(path, NodeKind::Schema) {
            Some(schema) => format!("n.nspname = {}", quote_text(EngineKind::Postgres, schema)),
            None => "n.nspname = ANY (current_schemas(false))".to_string(),
        };

        Ok(tree::grouped(&self.ask(&columns_sql(&filter)).await?))
    }

    fn questions(&self, path: &[Step]) -> Vec<super::blueprint::Question> {
        super::blueprint::postgres(path)
    }

    async fn catalog_rows(&self, _: &[Step], sql: String) -> Result<Vec<Row>, DbError> {
        self.ask(&sql).await
    }

    async fn ddl(&self, path: &[Step]) -> Result<String, DbError> {
        let schema = named(path, NodeKind::Schema).unwrap_or("public");

        if let Some(view) = named(path, NodeKind::View) {
            let name = format!(
                "{}.{}",
                tree::quote_name(EngineKind::Postgres, schema),
                tree::quote_name(EngineKind::Postgres, view)
            );
            let rows = self
                .ask(&format!(
                    "SELECT pg_get_viewdef({}::regclass, true)",
                    quote_text(EngineKind::Postgres, &name)
                ))
                .await?;

            return Ok(format!(
                "CREATE VIEW {name} AS\n{}",
                rows.first().map_or("", |row| tree::text(row, 0))
            ));
        }

        let table = named(path, NodeKind::Table)
            .ok_or_else(|| DbError::unsupported("only a table or a view is told"))?;

        Ok(tree::create_table(
            EngineKind::Postgres,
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
        let text = statement.text.as_str();
        let first = text
            .trim_start_matches(|c: char| c == '(' || c.is_whitespace())
            .split(|c: char| !c.is_ascii_alphabetic())
            .next()
            .unwrap_or_default()
            .to_ascii_uppercase();

        if first == "COPY" {
            let upper = text.to_ascii_uppercase();

            if upper.contains("STDIN") || upper.contains("STDOUT") {
                return Err(DbError::unsupported(
                    "COPY from or to this program is not done here: use psql in a terminal",
                ));
            }
        }

        self.notices.lock().clear();
        // the end of a transaction that broke is all a server takes in it
        if !matches!(first.as_str(), "ROLLBACK" | "ABORT" | "COMMIT" | "END") {
            self.lock_writes().await?;
        }

        // the server says which columns it gives, and that it is only one statement: what is
        // sent as a text could have more than what was looked at
        let prepared = self
            .client
            .prepare(text)
            .await
            .map_err(|error| failed_in(&error, text))?;

        if !prepared.params().is_empty() {
            return Err(DbError::unsupported(
                "it has parameters ($1): write their values in their place",
            ));
        }

        let kinds: Vec<_> = prepared
            .columns()
            .iter()
            .map(|column| kind_of(column.type_()))
            .collect();
        let columns: Vec<_> = prepared
            .columns()
            .iter()
            .zip(&kinds)
            .map(|(column, kind)| Column::new(column.name(), column.type_().name(), *kind))
            .collect();
        let has_rows = !columns.is_empty();

        drop(prepared);
        if has_rows {
            output.columns(columns);
        }

        let is_query = matches!(first.as_str(), "SELECT" | "WITH" | "VALUES" | "TABLE");
        let result = if has_rows && risk == Risk::Read && is_query {
            self.read(text, &kinds, output).await
        } else {
            let done = self.rows(text, &kinds, output).await;

            done.map(|(count, _)| {
                let is_counted = matches!(
                    first.as_str(),
                    "INSERT" | "UPDATE" | "DELETE" | "MERGE" | "COPY" | "WITH" | "CREATE"
                );

                if risk != Risk::Read && is_counted && !(first == "CREATE" && count == 0) {
                    output.affected(count);
                }
            })
            .map_err(|error| failed_in(&error, text))
        };

        if result.is_ok() {
            self.follow(text);
        }
        for notice in std::mem::take(&mut *self.notices.lock()) {
            output.notice(notice);
        }

        result
    }

    async fn cancel(&self) {
        // it goes on a connection of its own, and there is nobody to tell if it does not
        let Ok(stream) = wire::reach(&self.opening.connection).await else {
            return;
        };
        let _ = match self.tls.clone() {
            Some(tls) => self.token.cancel_query_raw(stream, tls).await,
            None => self.token.cancel_query_raw(stream, NoTls).await,
        };
    }

    fn is_alive(&self) -> bool {
        !self.client.is_closed()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_grows_up_to_what_is_left() {
        assert_eq!(next_page(200, 100_000), 1000);
        assert_eq!(next_page(1000, 100_000), 5000);
        assert_eq!(next_page(5000, 100_000), 5000);
        assert_eq!(next_page(200, 801), 801);
        assert_eq!(next_page(5000, 0), 1);
    }

    #[test]
    fn a_value_is_what_the_server_writes() {
        let limits = Limits::default();
        let of = |kind: Type, text: &str| cell(kind_of(&kind), text, &limits);

        assert_eq!(of(Type::INT8, "9007199254740993"), Cell::Text("9007199254740993".into()));
        assert_eq!(of(Type::INT4, "-5"), Cell::Int(-5));
        assert_eq!(of(Type::NUMERIC, "1.500"), Cell::Text("1.500".into()));
        assert_eq!(of(Type::FLOAT8, "NaN"), Cell::Text("NaN".into()));
        assert_eq!(of(Type::BOOL, "t"), Cell::Bool(true));
        assert_eq!(
            of(Type::TIMESTAMPTZ, "infinity"),
            Cell::Text("infinity".into())
        );
        assert_eq!(
            of(Type::BYTEA, "\\xdeadbeef"),
            Cell::Binary {
                hex: "deadbeef".into(),
                size: 4
            }
        );
        assert_eq!(kind_of(&Type::JSONB), ValueKind::Json);
        assert_eq!(kind_of(&Type::INT4_ARRAY), ValueKind::Text);
        assert_eq!(kind_of(&Type::UUID), ValueKind::Text);
    }

    #[test]
    fn an_error_says_its_line() {
        assert_eq!(
            place(Some(&ErrorPosition::Original(12)), "SELECT 1,\n  nope"),
            Some(Position { line: 2, column: 2 })
        );
        assert_eq!(place(None, "x"), None);
    }

    #[test]
    fn a_certificate_has_the_mark_of_its_hash() {
        use sha2::{Digest, Sha256, Sha384};

        let made = |algorithm| {
            let key = rcgen::KeyPair::generate_for(algorithm).unwrap();

            rcgen::CertificateParams::new(vec!["localhost".to_string()])
                .unwrap()
                .self_signed(&key)
                .unwrap()
                .der()
                .to_vec()
        };
        let der = made(&rcgen::PKCS_ECDSA_P256_SHA256);

        assert_eq!(end_point(&der), Some(Sha256::digest(&der).to_vec()));

        let der = made(&rcgen::PKCS_ECDSA_P384_SHA384);

        assert_eq!(end_point(&der), Some(Sha384::digest(&der).to_vec()));
        // one that does not say its hash
        assert_eq!(end_point(&made(&rcgen::PKCS_ED25519)), None);
        assert_eq!(end_point(b"nothing"), None);
    }
}
