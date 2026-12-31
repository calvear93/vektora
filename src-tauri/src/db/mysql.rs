//! MySQL and MariaDB. Statements go as texts and values come as the server writes them.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use async_trait::async_trait;
use mysql_async::consts::{ColumnFlags, ColumnType};
use mysql_async::prelude::Queryable;
use mysql_async::{ClientIdentity, Conn, DriverError, Error, Opts, OptsBuilder, SslOpts, Value};
use tokio::sync::Mutex;

use super::error::{DbError, Position, Trouble};
use super::risk::Risk;
use super::script::Statement;
use super::session::{Opening, Session};
use super::settings::{EngineKind, TlsMode};
use super::tree::{self, named, quote_name, quote_text, Node, NodeKind, Row, Step, TableColumns};
use super::value::{Cell, Column, Flow, Limits, Output, ValueKind};
use super::wire;

/// The number of a character set that is not one.
const BINARY: u16 = 63;
/// A statement that cannot be prepared, but is a good one.
const NOT_PREPARED: u16 = 1295;
/// A statement that was stopped.
const STOPPED: u16 = 1317;

/// How many rows that are not shown are read before the server is told to stop.
const FEW: usize = 200;

/// The ways to read a text that would move where a quote ends from where `script` thinks,
/// and the ones that bring them.
const MODES: &[&str] = &[
    "NO_BACKSLASH_ESCAPES", "ANSI_QUOTES", "ANSI", "ORACLE", "MSSQL", "POSTGRESQL", "DB2",
    "MAXDB",
];

/// A session with MySQL.
pub(super) struct MySql {
    conn: Mutex<Conn>,
    /// The number of the session for the server, to stop what it does.
    id: u32,
    opts: Opts,
    is_read_only: bool,
    is_lost: AtomicBool,
}

impl MySql {
    /// Opens a session, that is ready to be asked.
    pub async fn open(opening: &Opening) -> Result<Self, DbError> {
        let connection = &opening.connection;
        let password = opening.password.reveal();
        let database = connection.database.trim();
        let identity = (!connection.client_cert.trim().is_empty()).then(|| {
            ClientIdentity::new(
                PathBuf::from(connection.client_cert.trim()).into(),
                PathBuf::from(connection.client_key.trim()).into(),
            )
        });
        let (host, port) = connection.way();
        let tls = match connection.tls {
            TlsMode::Off => None,
            TlsMode::Verify => Some(
                SslOpts::default()
                    .with_disable_built_in_roots(true)
                    .with_root_certs(vec![wire::trusted_pem(connection)?.into_bytes().into()])
                    .with_client_identity(identity)
                    // it may be reached by a tunnel, whose end has another name
                    .with_danger_tls_hostname_override(Some(connection.tls_name().to_string())),
            ),
            TlsMode::Insecure => Some(
                SslOpts::default()
                    .with_danger_accept_invalid_certs(true)
                    .with_danger_skip_domain_validation(true),
            ),
        };
        let opts: Opts = OptsBuilder::default()
            .ip_or_hostname(host)
            .tcp_port(port)
            .user(Some(&connection.user).filter(|user| !user.is_empty()))
            .pass(Some(password).filter(|password| !password.is_empty()))
            .db_name(Some(database).filter(|name| !name.is_empty()))
            .ssl_opts(tls)
            // it would leave TCP, and the host that was asked for, for a file
            .prefer_socket(false)
            .stmt_cache_size(0)
            .into();
        let mut conn = Conn::new(opts.clone()).await.map_err(|error| {
            let mut told = failed(&error);

            told.kind = Trouble::Connect;

            told
        })?;

        conn.query_drop(before(connection.read_only, None))
            .await
            .map_err(|error| failed(&error))?;

        Ok(Self {
            id: conn.id(),
            conn: Mutex::new(conn),
            opts,
            is_read_only: connection.read_only,
            is_lost: AtomicBool::new(false),
        })
    }

    /// An error, remembering whether the session is over with it.
    fn failed(&self, error: &Error) -> DbError {
        let error = failed(error);

        if error.is_fatal() {
            self.is_lost.store(true, Ordering::Relaxed);
        }

        error
    }

    /// Asks the catalog.
    async fn ask(&self, sql: &str) -> Result<Vec<Row>, DbError> {
        let mut conn = self.conn.lock().await;
        let mut result = conn
            .query_iter(sql)
            .await
            .map_err(|error| self.failed(&error))?;
        let mut room = tree::Room::default();
        let mut rows = Vec::new();

        while let Some(row) = result.next().await.map_err(|error| self.failed(&error))? {
            let row: Row = row
                .unwrap_raw()
                .into_iter()
                .map(|value| match value {
                    Some(Value::Bytes(bytes)) => Some(String::from_utf8_lossy(&bytes).into_owned()),
                    _ => None,
                })
                .collect();

            room.take_row(&row)?;
            rows.push(row);
        }

        Ok(rows)
    }

    /// Stops what the session does, from another one.
    async fn stop(&self) -> Result<(), Error> {
        let mut other = Conn::new(self.opts.clone()).await?;

        other.query_drop(format!("KILL QUERY {}", self.id)).await?;

        other.disconnect().await
    }

    /// The columns of the tables: schema, table, name, type, null, key, what it refers to
    /// and its default.
    fn columns_sql(filter: &str) -> String {
        format!(
            "SELECT c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME, c.COLUMN_TYPE, c.IS_NULLABLE, \
             c.COLUMN_KEY, (SELECT CONCAT(k.REFERENCED_TABLE_SCHEMA, '.', \
             k.REFERENCED_TABLE_NAME, '.', k.REFERENCED_COLUMN_NAME) \
             FROM information_schema.KEY_COLUMN_USAGE k WHERE k.TABLE_SCHEMA = c.TABLE_SCHEMA \
             AND k.TABLE_NAME = c.TABLE_NAME AND k.COLUMN_NAME = c.COLUMN_NAME \
             AND k.REFERENCED_TABLE_NAME IS NOT NULL LIMIT 1), c.COLUMN_DEFAULT \
             FROM information_schema.COLUMNS c WHERE {filter} \
             ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION LIMIT {}",
            tree::MAX_COLUMNS
        )
    }

    async fn run_on(
        &self,
        conn: &mut Conn,
        statement: &Statement,
        risk: Risk,
        output: &Output,
    ) -> Result<(), Error> {
        let text = statement.text.as_str();
        let is_read = risk == Risk::Read;

        // said again each time: a statement before may have said something else
        conn.query_drop(before(
            self.is_read_only,
            is_read.then_some(output.limits.max_rows.saturating_add(1)),
        ))
        .await?;

        // the driver lets one text have several statements: the server is asked first
        // whether what was read as one is one
        if is_read {
            match conn.prep(text).await {
                Ok(prepared) => conn.close(prepared).await?,
                Err(Error::Server(error)) if error.code == NOT_PREPARED => {}
                Err(error) => return Err(error),
            }
        }

        let mut result = conn.query_iter(text).await?;
        let mut is_stopped = false;
        let mut left = 0;

        while let Some(columns) = result.columns() {
            if columns.is_empty() {
                output.affected(result.affected_rows());
            } else {
                output.columns(columns.iter().map(column).collect());
            }

            loop {
                let row = match result.next().await {
                    Ok(row) => row,
                    // it is what was asked for
                    Err(Error::Server(error)) if is_stopped && error.code == STOPPED => None,
                    Err(error) => return Err(error),
                };
                let Some(row) = row else {
                    break;
                };
                let cells = row
                    .unwrap_raw()
                    .into_iter()
                    .zip(columns.iter())
                    .map(|(value, column)| {
                        cell(value.unwrap_or(Value::NULL), column, &output.limits)
                    })
                    .collect();

                // a write goes to its end, with nobody looking at what it gives
                if output.row(cells) == Flow::Enough && is_read && !is_stopped {
                    left += 1;
                    // some more are sooner read than stopped, and the order to stop does not
                    // come when it is over
                    if left > FEW {
                        is_stopped = true;
                        self.stop().await?;
                    }
                }
            }
        }

        let warnings = result.warnings();

        drop(result);
        if warnings > 0 && !is_stopped {
            let rows: Vec<(String, u32, String)> = conn.query("SHOW WARNINGS").await?;

            for (level, code, message) in rows {
                output.notice(format!("{level} {code}: {message}"));
            }
        }

        Ok(())
    }
}

/// What a session is told before a statement: that a text is read as this program does,
/// how many rows are wanted, and that nothing is written.
fn before(is_read_only: bool, rows: Option<usize>) -> String {
    let mode = MODES.iter().fold("@@SESSION.sql_mode".to_string(), |mode, name| {
        format!("REPLACE({mode}, '{name}', '')")
    });
    let rows = rows.map_or("DEFAULT".to_string(), |rows| rows.to_string());
    let read_only = if is_read_only {
        "; SET SESSION TRANSACTION READ ONLY"
    } else {
        ""
    };

    format!("SET SESSION sql_mode = {mode}, SESSION sql_select_limit = {rows}{read_only}")
}

/// An error of the driver, as this program tells it.
fn failed(error: &Error) -> DbError {
    match error {
        Error::Server(told) => {
            // `... near 'x' at line 3`
            let line = told
                .message
                .rsplit_once(" at line ")
                .and_then(|(_, line)| line.trim().parse().ok());

            DbError::server(&told.message)
                .with_code(told.code)
                .with_position(line.map(|line| Position { line, column: 1 }))
        }
        Error::Io(_) | Error::Driver(DriverError::ConnectionClosed) => {
            DbError::lost(error.to_string())
        }
        // what one of these holds may be a row, or an address with its password
        Error::Driver(DriverError::FromRow { .. } | DriverError::FromValue { .. }) => {
            DbError::server("what the server sent is not what was expected")
        }
        Error::Url(_) => DbError::settings("the host or the user cannot be used"),
        _ => DbError::server(error.to_string()),
    }
}

/// A column, as the server tells it.
fn column(column: &mysql_async::Column) -> Column {
    let (name, kind) = kind_of(
        column.column_type(),
        column.flags(),
        column.character_set() == BINARY,
    );

    Column::new(column.name_str(), name, kind)
}

/// The name of a type and what its values are.
fn kind_of(kind: ColumnType, flags: ColumnFlags, is_binary: bool) -> (String, ValueKind) {
    use ValueKind::{Binary, Date, Json, Null, Number, Text};

    let sign = if flags.contains(ColumnFlags::UNSIGNED_FLAG) {
        " unsigned"
    } else {
        ""
    };
    let (name, kind) = match kind {
        ColumnType::MYSQL_TYPE_TINY => ("tinyint", Number),
        ColumnType::MYSQL_TYPE_SHORT => ("smallint", Number),
        ColumnType::MYSQL_TYPE_INT24 => ("mediumint", Number),
        ColumnType::MYSQL_TYPE_LONG => ("int", Number),
        ColumnType::MYSQL_TYPE_LONGLONG => ("bigint", Number),
        ColumnType::MYSQL_TYPE_DECIMAL | ColumnType::MYSQL_TYPE_NEWDECIMAL => ("decimal", Number),
        ColumnType::MYSQL_TYPE_FLOAT => ("float", Number),
        ColumnType::MYSQL_TYPE_DOUBLE => ("double", Number),
        // the server says this one has no sign
        ColumnType::MYSQL_TYPE_YEAR => return ("year".into(), Number),
        ColumnType::MYSQL_TYPE_BIT => return ("bit".into(), Number),
        ColumnType::MYSQL_TYPE_NULL => ("null", Null),
        ColumnType::MYSQL_TYPE_TIMESTAMP | ColumnType::MYSQL_TYPE_TIMESTAMP2 => {
            ("timestamp", Date)
        }
        ColumnType::MYSQL_TYPE_DATE | ColumnType::MYSQL_TYPE_NEWDATE => ("date", Date),
        ColumnType::MYSQL_TYPE_TIME | ColumnType::MYSQL_TYPE_TIME2 => ("time", Date),
        ColumnType::MYSQL_TYPE_DATETIME | ColumnType::MYSQL_TYPE_DATETIME2 => ("datetime", Date),
        ColumnType::MYSQL_TYPE_JSON => ("json", Json),
        ColumnType::MYSQL_TYPE_GEOMETRY => ("geometry", Binary),
        ColumnType::MYSQL_TYPE_VECTOR => ("vector", Binary),
        _ if flags.contains(ColumnFlags::ENUM_FLAG) => ("enum", Text),
        _ if flags.contains(ColumnFlags::SET_FLAG) => ("set", Text),
        ColumnType::MYSQL_TYPE_TINY_BLOB
        | ColumnType::MYSQL_TYPE_MEDIUM_BLOB
        | ColumnType::MYSQL_TYPE_LONG_BLOB
        | ColumnType::MYSQL_TYPE_BLOB => {
            if is_binary {
                ("blob", Binary)
            } else {
                ("text", Text)
            }
        }
        ColumnType::MYSQL_TYPE_STRING => {
            if is_binary {
                ("binary", Binary)
            } else {
                ("char", Text)
            }
        }
        _ => {
            if is_binary {
                ("varbinary", Binary)
            } else {
                ("varchar", Text)
            }
        }
    };

    if kind == Number {
        (format!("{name}{sign}"), kind)
    } else {
        (name.into(), kind)
    }
}

fn cell(value: Value, column: &mysql_async::Column, limits: &Limits) -> Cell {
    let (_, kind) = kind_of(
        column.column_type(),
        column.flags(),
        column.character_set() == BINARY,
    );

    cell_of(
        value,
        kind,
        column.column_type() == ColumnType::MYSQL_TYPE_BIT,
        limits,
    )
}

/// A value, from how the server writes it.
fn cell_of(value: Value, kind: ValueKind, is_bits: bool, limits: &Limits) -> Cell {
    let Value::Bytes(bytes) = value else {
        // a text gives nothing else
        return match value {
            Value::NULL => Cell::Null,
            Value::Int(value) => Cell::int(value),
            Value::UInt(value) => Cell::unsigned(value),
            Value::Float(value) => Cell::float(value.into()),
            Value::Double(value) => Cell::float(value),
            other => Cell::Text(other.as_sql(true).trim_matches('\'').to_string()),
        };
    };

    if is_bits && bytes.len() <= 8 {
        return Cell::unsigned(
            bytes
                .iter()
                .fold(0, |bits, byte| (bits << 8) | u64::from(*byte)),
        );
    }

    match kind {
        ValueKind::Number => match std::str::from_utf8(&bytes) {
            Ok(text) => Cell::number(text),
            Err(_) => limits.binary(&bytes),
        },
        ValueKind::Binary => limits.binary(&bytes),
        _ => limits.text_bytes(&bytes),
    }
}

#[async_trait]
impl Session for MySql {
    async fn server(&self) -> Result<String, DbError> {
        let rows = self.ask("SELECT VERSION(), @@version_comment").await?;
        let row = rows.first().cloned().unwrap_or_default();
        let version = tree::text(&row, 0);
        let name = if version.to_ascii_lowercase().contains("mariadb") {
            "MariaDB"
        } else {
            "MySQL"
        };

        Ok(format!("{name} {version}"))
    }

    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError> {
        let quote = |text: &str| quote_text(EngineKind::MySql, text);
        let Some(database) = named(path, NodeKind::Database) else {
            let rows = self
                .ask(
                    "SELECT 'database', SCHEMA_NAME FROM information_schema.SCHEMATA ORDER BY \
                     SCHEMA_NAME IN ('information_schema', 'mysql', 'performance_schema', 'sys'), \
                     SCHEMA_NAME",
                )
                .await?;

            return Ok(tree::objects(&rows));
        };
        let database = quote(database);
        let table = named(path, NodeKind::Table).or_else(|| named(path, NodeKind::View));
        let Some(table) = table else {
            let rows = self
                .ask(&format!(
                    "SELECT IF(TABLE_TYPE LIKE '%VIEW%', 'view', 'table') AS kind, \
                     TABLE_NAME AS name, '' AS detail, IF(TABLE_TYPE LIKE '%VIEW%', 1, 0) AS place \
                     FROM information_schema.TABLES WHERE TABLE_SCHEMA = {database} \
                     UNION ALL SELECT 'routine', ROUTINE_NAME, LOWER(ROUTINE_TYPE), 2 \
                     FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = {database} \
                     ORDER BY place, name"
                ))
                .await?;

            return Ok(tree::objects(&rows));
        };
        let table = quote(table);
        let columns: Vec<Row> = self
            .ask(&Self::columns_sql(&format!(
                "c.TABLE_SCHEMA = {database} AND c.TABLE_NAME = {table}"
            )))
            .await?
            .into_iter()
            .map(|row| row.into_iter().skip(2).collect())
            .collect();
        let indexes = self
            .ask(&format!(
                "SELECT INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX \
                 SEPARATOR ', '), IF(MIN(NON_UNIQUE) = 0, 'yes', 'no') \
                 FROM information_schema.STATISTICS \
                 WHERE TABLE_SCHEMA = {database} AND TABLE_NAME = {table} \
                 GROUP BY INDEX_NAME ORDER BY INDEX_NAME"
            ))
            .await?;

        Ok(tree::table(&columns, &indexes))
    }

    async fn columns(&self, path: &[Step]) -> Result<Vec<TableColumns>, DbError> {
        let filter = match named(path, NodeKind::Database) {
            Some(name) => format!("c.TABLE_SCHEMA = {}", quote_text(EngineKind::MySql, name)),
            None => "c.TABLE_SCHEMA = DATABASE()".to_string(),
        };

        Ok(tree::grouped(&self.ask(&Self::columns_sql(&filter)).await?))
    }

    fn questions(&self, path: &[Step]) -> Vec<super::blueprint::Question> {
        super::blueprint::mysql(path)
    }

    async fn catalog_rows(&self, _: &[Step], sql: String) -> Result<Vec<Row>, DbError> {
        self.ask(&sql).await
    }

    async fn ddl(&self, path: &[Step]) -> Result<String, DbError> {
        let name = path
            .last()
            .filter(|step| matches!(step.kind, NodeKind::Table | NodeKind::View))
            .ok_or_else(|| DbError::unsupported("only a table or a view is told"))?;
        let database = named(path, NodeKind::Database)
            .map(|name| format!("{}.", quote_name(EngineKind::MySql, name)))
            .unwrap_or_default();
        // a view answers to this as well
        let rows = self
            .ask(&format!(
                "SHOW CREATE TABLE {database}{}",
                quote_name(EngineKind::MySql, &name.name)
            ))
            .await?;

        Ok(rows
            .first()
            .map_or(String::new(), |row| format!("{};", tree::text(row, 1))))
    }

    async fn run(
        &self,
        statement: &Statement,
        risk: Risk,
        output: &Output,
    ) -> Result<(), DbError> {
        let mut conn = self.conn.lock().await;

        self.run_on(&mut conn, statement, risk, output)
            .await
            .map_err(|error| self.failed(&error))
    }

    async fn cancel(&self) {
        let _ = self.stop().await;
    }

    fn is_alive(&self) -> bool {
        !self.is_lost.load(Ordering::Relaxed)
    }
}

#[cfg(test)]
mod tests {
    use mysql_async::ServerError;

    use super::*;

    #[test]
    fn a_value_is_what_the_server_writes() {
        let limits = Limits::default();
        let of = |bytes: &[u8], kind| cell_of(Value::Bytes(bytes.to_vec()), kind, false, &limits);

        assert_eq!(
            of(b"18446744073709551615", ValueKind::Number),
            Cell::Text("18446744073709551615".into())
        );
        assert_eq!(of(b"10.50", ValueKind::Number), Cell::Text("10.50".into()));
        assert_eq!(of(b"-3", ValueKind::Number), Cell::Int(-3));
        assert_eq!(of("ñ".as_bytes(), ValueKind::Text), Cell::Text("ñ".into()));
        assert_eq!(
            of(b"\0\x01", ValueKind::Binary),
            Cell::Binary {
                hex: "0001".into(),
                size: 2
            }
        );
        assert_eq!(
            of(b"0000-00-00", ValueKind::Date),
            Cell::Text("0000-00-00".into())
        );
        assert_eq!(
            cell_of(Value::Bytes(vec![1, 0]), ValueKind::Number, true, &limits),
            Cell::Int(256)
        );
        assert_eq!(cell_of(Value::NULL, ValueKind::Text, false, &limits), Cell::Null);
    }

    #[test]
    fn a_type_has_the_name_a_person_knows() {
        let none = ColumnFlags::empty();

        assert_eq!(
            kind_of(ColumnType::MYSQL_TYPE_LONG, ColumnFlags::UNSIGNED_FLAG, true),
            ("int unsigned".into(), ValueKind::Number)
        );
        assert_eq!(
            kind_of(ColumnType::MYSQL_TYPE_BLOB, none, true),
            ("blob".into(), ValueKind::Binary)
        );
        assert_eq!(
            kind_of(ColumnType::MYSQL_TYPE_BLOB, none, false),
            ("text".into(), ValueKind::Text)
        );
        assert_eq!(
            kind_of(ColumnType::MYSQL_TYPE_STRING, ColumnFlags::ENUM_FLAG, false),
            ("enum".into(), ValueKind::Text)
        );
    }

    #[test]
    fn an_error_says_its_line_and_never_a_row() {
        let error = failed(&Error::Server(ServerError {
            code: 1064,
            message: "You have an error near 'x at line 9' at line 3".into(),
            state: "42000".into(),
        }));

        assert_eq!(error.code.as_deref(), Some("1064"));
        assert_eq!(error.position, Some(Position { line: 3, column: 1 }));

        let error = failed(&Error::Driver(DriverError::FromValue {
            value: Value::Bytes(b"s3cret".to_vec()),
        }));

        assert!(!format!("{error:?}").contains("s3cret"));
    }

    #[test]
    fn a_session_is_told_how_to_read_before_each_statement() {
        let told = before(true, Some(1001));

        assert!(told.ends_with("sql_select_limit = 1001; SET SESSION TRANSACTION READ ONLY"));
        for mode in MODES {
            assert!(told.contains(&format!("'{mode}'")));
        }
        assert!(before(false, None).ends_with("sql_select_limit = DEFAULT"));
    }
}
