//! SQLite, with a file or in memory.

use std::path::Path;
use std::sync::Arc;

use async_trait::async_trait;
use rusqlite::types::ValueRef;
use rusqlite::{ErrorCode, InterruptHandle, OpenFlags};

use super::error::{DbError, Position, Trouble};
use super::risk::Risk;
use super::script::Statement;
use super::session::{Opening, Session};
use super::settings::EngineKind;
use super::tree::{self, named, quote_name, quote_text, Node, NodeKind, Row, Step, TableColumns};
use super::value::{Cell, Column, Flow, Output, ValueKind};
use super::worker::Worker;

/// A session with a file of SQLite.
pub(super) struct Sqlite {
    worker: Worker<rusqlite::Connection>,
    interrupt: Arc<InterruptHandle>,
    is_read_only: bool,
}

impl Sqlite {
    /// Opens a session, that is ready to be asked.
    pub async fn open(opening: &Opening) -> Result<Self, DbError> {
        let file = opening.connection.file.trim().to_string();
        let is_read_only = opening.connection.read_only;
        let may_create = opening.connection.is_on("create");
        let (worker, interrupt) = Worker::start(move || {
            let conn = connect(&file, is_read_only, may_create)?;
            let interrupt = Arc::new(conn.get_interrupt_handle());

            Ok((conn, interrupt))
        })
        .await?;

        Ok(Self {
            worker,
            interrupt,
            is_read_only,
        })
    }

    async fn ask(&self, sql: String) -> Result<Vec<Row>, DbError> {
        self.worker.ask(move |conn| rows(conn, &sql)).await
    }
}

fn connect(
    file: &str,
    is_read_only: bool,
    may_create: bool,
) -> Result<rusqlite::Connection, DbError> {
    let is_memory = file == ":memory:";

    // a name such as `file:x?mode=rwc` would say again how it is opened: it is only a path
    if !is_memory && !may_create && !Path::new(file).is_file() {
        return Err(DbError::connect("the file does not exist"));
    }

    let mut flags = OpenFlags::SQLITE_OPEN_NO_MUTEX;

    flags |= if is_read_only && !is_memory {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    } else {
        OpenFlags::SQLITE_OPEN_READ_WRITE
    };
    if may_create && !is_read_only {
        flags |= OpenFlags::SQLITE_OPEN_CREATE;
    }

    let refused = |error: rusqlite::Error| {
        let mut told = failed(&error, "");

        told.kind = Trouble::Connect;

        told
    };
    let conn = rusqlite::Connection::open_with_flags(file, flags).map_err(refused)?;

    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(refused)?;
    lock_writes(&conn, is_read_only).map_err(refused)?;
    // it is only read when it is asked, and it may not be a database
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |_| Ok(()))
        .map_err(refused)?;

    Ok(conn)
}

fn lock_writes(conn: &rusqlite::Connection, is_read_only: bool) -> rusqlite::Result<()> {
    if is_read_only {
        conn.pragma_update(None, "query_only", true)?;
    }

    Ok(())
}

/// An error of the driver, as this program tells it.
fn failed(error: &rusqlite::Error, text: &str) -> DbError {
    match error {
        rusqlite::Error::SqlInputError {
            msg, offset, error, ..
        } => DbError::server(msg)
            .with_code(error.extended_code)
            .with_position(
                usize::try_from(*offset)
                    .ok()
                    .map(|at| Position::of_byte(text, at)),
            ),
        rusqlite::Error::SqliteFailure(error, message) => {
            let told = message.clone().unwrap_or_else(|| error.to_string());

            if error.code == ErrorCode::OperationInterrupted {
                DbError::new(Trouble::Cancelled, "it was stopped")
            } else {
                DbError::server(told).with_code(error.extended_code)
            }
        }
        rusqlite::Error::MultipleStatement => {
            DbError::unsupported("it is more than one statement")
        }
        _ => DbError::server(error.to_string()),
    }
}

/// Asks the catalog.
fn rows(conn: &rusqlite::Connection, sql: &str) -> Result<Vec<Row>, DbError> {
    let told = |error: rusqlite::Error| failed(&error, sql);
    let mut statement = conn.prepare(sql).map_err(told)?;
    let count = statement.column_count();
    let mut found = statement.raw_query();
    let mut rows = Vec::new();

    while let Some(row) = found.next().map_err(told)? {
        rows.push(
            (0..count)
                .map(|index| match row.get_ref(index) {
                    Ok(ValueRef::Text(text)) => Some(String::from_utf8_lossy(text).into_owned()),
                    Ok(ValueRef::Integer(value)) => Some(value.to_string()),
                    Ok(ValueRef::Real(value)) => Some(value.to_string()),
                    _ => None,
                })
                .collect(),
        );
    }

    Ok(rows)
}

/// What the values of a column are, by the type it was declared with: SQLite lets any
/// value be in any column.
fn kind_of(declared: &str) -> ValueKind {
    let declared = declared.to_ascii_uppercase();
    let has = |words: &[&str]| words.iter().any(|word| declared.contains(word));

    if has(&["BOOL"]) {
        ValueKind::Bool
    } else if has(&["INT", "REAL", "FLOA", "DOUB", "NUMERIC", "DECIMAL"]) {
        ValueKind::Number
    } else if has(&["DATE", "TIME"]) {
        ValueKind::Date
    } else if has(&["BLOB"]) {
        ValueKind::Binary
    } else if has(&["JSON"]) {
        ValueKind::Json
    } else {
        ValueKind::Text
    }
}

fn run(
    conn: &rusqlite::Connection,
    text: &str,
    is_read_only: bool,
    risk: Risk,
    output: &Output,
) -> Result<(), DbError> {
    let told = |error: rusqlite::Error| failed(&error, text);

    // `PRAGMA query_only = off` does not pass, and if it did it would not last
    lock_writes(conn, is_read_only).map_err(told)?;

    let mut statement = conn.prepare(text).map_err(told)?;

    if is_read_only && !statement.readonly() {
        return Err(DbError::new(
            Trouble::Refused,
            "SQLite says it writes, and this connection only reads",
        ));
    }
    if statement.parameter_count() > 0 {
        return Err(DbError::unsupported(
            "it has parameters: write their values in their place",
        ));
    }

    let columns: Vec<_> = statement
        .columns()
        .map(|column| {
            let declared = column.decl_type().unwrap_or_default();

            Column::new(column.name(), declared.to_lowercase(), kind_of(declared))
        })
        .collect();
    let count = columns.len();
    let kinds: Vec<_> = columns.iter().map(|column| column.kind).collect();
    let is_changing = !statement.readonly();
    let changed_before = conn.total_changes();

    if count > 0 {
        output.columns(columns);
    }

    let mut found = statement.raw_query();

    while let Some(row) = found.next().map_err(told)? {
        let cells = (0..count)
            .map(|index| match row.get_ref(index) {
                Ok(ValueRef::Integer(value)) => match (kinds[index], value) {
                    (ValueKind::Bool, 0) => Cell::Bool(false),
                    (ValueKind::Bool, 1) => Cell::Bool(true),
                    _ => Cell::int(value),
                },
                Ok(ValueRef::Real(value)) => Cell::float(value),
                Ok(ValueRef::Text(text)) => output.limits.text_bytes(text),
                Ok(ValueRef::Blob(bytes)) => output.limits.binary(bytes),
                _ => Cell::Null,
            })
            .collect();

        if output.row(cells) == Flow::Enough && risk == Risk::Read {
            break;
        }
    }

    drop(found);
    if is_changing && conn.total_changes() != changed_before {
        output.affected(conn.changes());
    }

    Ok(())
}

#[async_trait]
impl Session for Sqlite {
    async fn server(&self) -> Result<String, DbError> {
        Ok(format!("SQLite {}", rusqlite::version()))
    }

    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError> {
        let Some(database) = named(path, NodeKind::Database) else {
            let rows = self
                .ask("SELECT 'database', name, '' FROM pragma_database_list ORDER BY seq".into())
                .await?;

            return Ok(tree::objects(&rows));
        };
        let table = named(path, NodeKind::Table).or_else(|| named(path, NodeKind::View));
        let Some(table) = table else {
            let rows = self
                .ask(format!(
                    "SELECT type, name FROM {}.sqlite_master WHERE type IN ('table', 'view') \
                     AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name",
                    quote_name(EngineKind::Sqlite, database)
                ))
                .await?;

            return Ok(tree::objects(&rows));
        };
        let database = quote_text(EngineKind::Sqlite, database);
        let table = quote_text(EngineKind::Sqlite, table);
        let columns = self
            .ask(columns_sql(&format!("SELECT {table} AS name"), &database))
            .await?
            .into_iter()
            .map(|row| row.into_iter().skip(2).collect())
            .collect::<Vec<Row>>();
        let indexes = self
            .ask(format!(
                "SELECT i.name, (SELECT group_concat(coalesce(c.name, '(expression)'), ', ') \
                 FROM pragma_index_info(i.name, {database}) c), i.\"unique\" \
                 FROM pragma_index_list({table}, {database}) i ORDER BY i.name"
            ))
            .await?;

        Ok(tree::table(&columns, &indexes))
    }

    async fn columns(&self, path: &[Step]) -> Result<Vec<TableColumns>, DbError> {
        let database = named(path, NodeKind::Database).unwrap_or("main");
        let rows = self
            .ask(columns_sql(
                &format!(
                    "SELECT name FROM {}.sqlite_master WHERE type IN ('table', 'view')",
                    quote_name(EngineKind::Sqlite, database)
                ),
                &quote_text(EngineKind::Sqlite, database),
            ))
            .await?;

        Ok(tree::grouped(&rows))
    }

    fn questions(&self, path: &[Step]) -> Vec<super::blueprint::Question> {
        super::blueprint::sqlite(path)
    }

    async fn catalog_rows(&self, _: &[Step], sql: String) -> Result<Vec<Row>, DbError> {
        self.ask(sql).await
    }

    async fn ddl(&self, path: &[Step]) -> Result<String, DbError> {
        let step = path
            .last()
            .ok_or_else(|| DbError::unsupported("only a table or a view is told"))?;
        let rows = self
            .ask(format!(
                "SELECT sql || ';' FROM {}.sqlite_master \
                 WHERE (name = {name} OR tbl_name = {name}) AND sql IS NOT NULL ORDER BY type IN ('table', 'view') DESC, name",
                quote_name(
                    EngineKind::Sqlite,
                    named(path, NodeKind::Database).unwrap_or("main")
                ),
                name = quote_text(EngineKind::Sqlite, &step.name),
            ))
            .await?;

        Ok(rows
            .iter()
            .map(|row| tree::text(row, 0))
            .collect::<Vec<_>>()
            .join("\n\n"))
    }

    async fn run(
        &self,
        statement: &Statement,
        risk: Risk,
        output: &Output,
    ) -> Result<(), DbError> {
        let text = statement.text.clone();
        let output = output.clone();
        let is_read_only = self.is_read_only;

        self.worker
            .ask(move |conn| run(conn, &text, is_read_only, risk, &output))
            .await
    }

    async fn cancel(&self) {
        self.interrupt.interrupt();
    }
}

/// The columns of some tables: schema, table, name, type, null, key, what it refers to and
/// its default.
fn columns_sql(tables: &str, database: &str) -> String {
    format!(
        "SELECT {database}, t.name, c.name, c.type, NOT c.\"notnull\" AND c.pk = 0, c.pk > 0, \
         (SELECT f.\"table\" || '.' || coalesce(f.\"to\", '') \
           FROM pragma_foreign_key_list(t.name, {database}) f WHERE f.\"from\" = c.name LIMIT 1), \
         c.dflt_value \
         FROM ({tables}) t JOIN pragma_table_xinfo(t.name, {database}) c \
         WHERE c.hidden <> 1 ORDER BY t.name, c.cid LIMIT {}",
        tree::MAX_COLUMNS
    )
}
