//! Anything with a driver of ODBC installed: Oracle, DB2, Snowflake, IRIS. Only on Windows,
//! whose driver manager comes with it; on the others the build would need one of its own.
//!
//! Three limits. No session of these only reads: what `risk` lets pass is all there is in
//! the way of a write, besides what the user may do. A driver waits where it is called, and
//! is only stopped between two rows: a statement that does not answer is left behind, with
//! its connection. And of what gives several results only the first is shown.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use async_trait::async_trait;
use odbc_api::handles::Record;
use odbc_api::{
    ColumnDescription, Connection as Conn, ConnectionOptions, Cursor, CursorRow, DataType, Error,
    ResultSetMetadata,
};
use serde::Serialize;

use super::error::{DbError, Trouble};
use super::risk::Risk;
use super::script::Statement;
use super::session::{Opening, Session};
use super::settings::EngineKind;
use super::tree::{self, named, ColumnInfo, Node, NodeKind, Step, TableColumns};
use super::value::{Cell, Column, Flow, Limits, Output, ValueKind};
use super::worker::Worker;

/// What there is in this machine to connect with.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sources {
    pub drivers: Vec<String>,
    pub data_sources: Vec<DataSource>,
}

/// A connection that was left written in this machine (a DSN).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataSource {
    pub name: String,
    pub driver: String,
}

/// The drivers and the data sources of this machine. It waits: not for the thread of the
/// window.
pub fn sources() -> Result<Sources, DbError> {
    let environment = odbc_api::environment().map_err(|error| failed(&error))?;
    let mut drivers: Vec<_> = environment
        .drivers()
        .map_err(|error| failed(&error))?
        .into_iter()
        .map(|driver| driver.description)
        .collect();
    let mut data_sources: Vec<_> = environment
        .data_sources()
        .map_err(|error| failed(&error))?
        .into_iter()
        .map(|source| DataSource {
            name: source.server_name,
            driver: source.driver,
        })
        .collect();

    drivers.sort();
    data_sources.sort_by(|a, b| a.name.cmp(&b.name));

    Ok(Sources {
        drivers,
        data_sources,
    })
}

/// A session with a driver.
pub(super) struct Odbc {
    worker: Worker<Conn<'static>>,
    is_stopped: Arc<AtomicBool>,
}

/// A value of a connection string: between braces, whatever it has.
fn braced(value: &str) -> String {
    format!("{{{}}}", value.replace('}', "}}"))
}

impl Odbc {
    /// Opens a session, that is ready to be asked.
    pub async fn open(opening: &Opening) -> Result<Self, DbError> {
        let source = opening.connection.odbc.trim().to_string();
        let user = opening.connection.user.clone();
        let password = opening.password.clone();
        let (worker, ()) = Worker::start(move || {
            let options = ConnectionOptions {
                login_timeout_sec: Some(20),
                ..ConnectionOptions::default()
            };
            let environment = odbc_api::environment().map_err(|error| failed(&error))?;
            let conn = if source.contains('=') {
                let mut text = source.trim_end_matches(';').to_string();

                if !user.is_empty() {
                    text = format!("{text};UID={}", braced(&user));
                }
                if !password.is_empty() {
                    text = format!("{text};PWD={}", braced(password.reveal()));
                }

                environment.connect_with_connection_string(&text, options)
            } else {
                environment.connect(&source, &user, password.reveal(), options)
            };

            conn.map(|conn| (conn, ())).map_err(|error| {
                let mut told = failed(&error);

                told.kind = Trouble::Connect;

                told
            })
        })
        .await?;

        Ok(Self {
            worker,
            is_stopped: Arc::default(),
        })
    }
}

/// An error of the driver, as this program tells it.
fn failed(error: &Error) -> DbError {
    match error {
        Error::Diagnostics { record, .. }
        | Error::UnsupportedOdbcApiVersion(record)
        | Error::UnableToRepresentNull(record)
        | Error::OracleOdbcDriverDoesNotSupport64Bit(record)
        | Error::InvalidRowArraySize { record, .. } => told(record),
        other => DbError::server(other.to_string()),
    }
}

fn told(record: &Record) -> DbError {
    let state = record.state.as_str();
    let message = String::from_utf16_lossy(&record.message);
    let message = message.trim_matches(['\0', ' ']);

    // 08: the connection is broken
    if state.starts_with("08") {
        DbError::lost(message).with_code(state)
    } else {
        DbError::server(message).with_code(state)
    }
}

/// The name of a type and what its values are.
fn kind_of(kind: DataType) -> (&'static str, ValueKind) {
    use ValueKind::{Binary, Bool, Date, Number, Text};

    match kind {
        DataType::Char { .. } | DataType::WChar { .. } => ("char", Text),
        DataType::Varchar { .. } | DataType::WVarchar { .. } => ("varchar", Text),
        DataType::LongVarchar { .. } | DataType::WLongVarchar { .. } => ("text", Text),
        DataType::Numeric { .. } => ("numeric", Number),
        DataType::Decimal { .. } => ("decimal", Number),
        DataType::Integer => ("integer", Number),
        DataType::SmallInt => ("smallint", Number),
        DataType::TinyInt => ("tinyint", Number),
        DataType::BigInt => ("bigint", Number),
        DataType::Float { .. } => ("float", Number),
        DataType::Real => ("real", Number),
        DataType::Double => ("double", Number),
        DataType::Date => ("date", Date),
        DataType::Time { .. } => ("time", Date),
        DataType::Timestamp { .. } => ("timestamp", Date),
        DataType::Bit => ("bit", Bool),
        DataType::Varbinary { .. } => ("varbinary", Binary),
        DataType::Binary { .. } => ("binary", Binary),
        DataType::LongVarbinary { .. } => ("blob", Binary),
        DataType::Unknown | DataType::Other { .. } => ("", Text),
    }
}

/// A value, from how the driver writes it as a text.
fn cell(kind: ValueKind, text: &str, limits: &Limits) -> Cell {
    match (kind, text) {
        (ValueKind::Bool, "1") => Cell::Bool(true),
        (ValueKind::Bool, "0") => Cell::Bool(false),
        (ValueKind::Number, _) => Cell::number(text),
        _ => limits.text(text),
    }
}

fn value(
    row: &mut CursorRow<'_>,
    index: u16,
    kind: ValueKind,
    limits: &Limits,
) -> Result<Cell, Error> {
    if kind == ValueKind::Binary {
        let mut bytes = Vec::new();

        return Ok(if row.get_binary(index, &mut bytes)? {
            limits.binary(&bytes)
        } else {
            Cell::Null
        });
    }

    let mut wide = Vec::new();

    Ok(if row.get_wide_text(index, &mut wide)? {
        cell(kind, &String::from_utf16_lossy(&wide), limits)
    } else {
        Cell::Null
    })
}

fn run(
    conn: &Conn<'static>,
    text: &str,
    risk: Risk,
    output: &Output,
    is_stopped: &AtomicBool,
) -> Result<(), DbError> {
    let told = |error: Error| failed(&error);
    let mut statement = conn.preallocate().map_err(told)?;
    let has_rows = match statement.execute(text, ()).map_err(told)? {
        Some(mut cursor) => {
            let count = u16::try_from(cursor.num_result_cols().map_err(told)?).unwrap_or(0);
            let mut columns = Vec::new();

            for index in 1..=count {
                let mut about = ColumnDescription::default();

                cursor.describe_col(index, &mut about).map_err(told)?;

                let (name, kind) = kind_of(about.data_type);

                columns.push(Column::new(
                    about.name_to_string().unwrap_or_default(),
                    name,
                    kind,
                ));
            }

            let kinds: Vec<_> = columns.iter().map(|column| column.kind).collect();

            output.columns(columns);
            while let Some(mut row) = cursor.next_row().map_err(told)? {
                if is_stopped.load(Ordering::Relaxed) {
                    return Err(DbError::new(Trouble::Cancelled, "it was stopped"));
                }

                let cells = (1..=count)
                    .zip(&kinds)
                    .map(|(index, kind)| value(&mut row, index, *kind, &output.limits))
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(told)?;

                if output.row(cells) == Flow::Enough && risk == Risk::Read {
                    break;
                }
            }

            true
        }
        None => false,
    };

    if !has_rows && risk != Risk::Read {
        if let Some(count) = statement.row_count().map_err(told)? {
            output.affected(count as u64);
        }
    }

    Ok(())
}

/// A name with nothing in it that a pattern would take for its own.
fn escaped(name: &str) -> String {
    name.chars().fold(String::new(), |mut out, letter| {
        if matches!(letter, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(letter);

        out
    })
}

/// The columns of the tables that are like this.
fn columns_of(
    conn: &Conn<'static>,
    schema: &str,
    table: &str,
) -> Result<Vec<TableColumns>, DbError> {
    let told = |error: Error| failed(&error);
    let catalog = conn.current_catalog().unwrap_or_default();
    let mut tables: Vec<TableColumns> = Vec::new();

    for row in conn
        .columns(&catalog, schema, table, "")
        .map_err(told)?
        .take(tree::MAX_COLUMNS)
    {
        let row = row.map_err(told)?;
        let of = |text: Result<Option<&str>, std::str::Utf8Error>| {
            text.ok().flatten().unwrap_or_default().to_string()
        };
        let (schema, table) = (of(row.schema.as_str()), of(row.table.as_str()));
        let is_same = tables
            .last()
            .is_some_and(|last| last.schema == schema && last.table == table);

        if !is_same {
            tables.push(TableColumns {
                schema,
                table,
                columns: Vec::new(),
            });
        }
        if let Some(last) = tables.last_mut() {
            last.columns.push(ColumnInfo {
                name: of(row.column_name.as_str()),
                type_name: of(row.type_name.as_str()),
                nullable: row.nullable != 0,
                default: Some(of(row.column_default.as_str())).filter(|text| !text.is_empty()),
                ..ColumnInfo::default()
            });
        }
    }

    Ok(tables)
}

/// The schemas, or the tables where there are none.
fn children(conn: &Conn<'static>, path: &[Step]) -> Result<Vec<Node>, DbError> {
    let told = |error: Error| failed(&error);
    let schema = named(path, NodeKind::Schema);
    let table = named(path, NodeKind::Table).or_else(|| named(path, NodeKind::View));

    if let Some(table) = table {
        let mut found = columns_of(
            conn,
            &schema.map(escaped).unwrap_or_default(),
            &escaped(table),
        )?;
        let mut columns = found.pop().map(|table| table.columns).unwrap_or_default();

        // not every driver knows it
        if let Ok(keys) = conn.primary_keys(None, schema, table) {
            for key in keys.flatten() {
                let name = key.column.as_str().ok().flatten().unwrap_or_default();

                for column in columns.iter_mut().filter(|column| column.name == name) {
                    column.primary_key = true;
                }
            }
        }

        return Ok(columns.into_iter().map(Node::of_column).collect());
    }

    if schema.is_none() {
        let mut names: Vec<String> = Vec::new();

        // with only this, it is the list of the schemas that is asked for
        if let Ok(rows) = conn.tables("", "%", "", "") {
            names = rows
                .flatten()
                .filter_map(|row| Some(row.schema.as_str().ok()??.to_string()))
                .filter(|name| !name.is_empty())
                .collect();
        }
        names.sort();
        names.dedup();
        if !names.is_empty() {
            return Ok(names
                .into_iter()
                .map(|name| Node::new(NodeKind::Schema, name))
                .collect());
        }
    }

    let catalog = conn.current_catalog().unwrap_or_default();
    let mut nodes = Vec::new();

    for row in conn
        .tables(&catalog, &schema.map(escaped).unwrap_or_default(), "%", "")
        .map_err(told)?
    {
        let row = row.map_err(told)?;
        let kind = row.table_type.as_str().ok().flatten().unwrap_or_default();
        let name = row.table.as_str().ok().flatten().unwrap_or_default();

        nodes.push(Node::new(
            if kind.to_ascii_uppercase().contains("VIEW") {
                NodeKind::View
            } else {
                NodeKind::Table
            },
            name,
        ));
    }

    Ok(nodes)
}

#[async_trait]
impl Session for Odbc {
    async fn server(&self) -> Result<String, DbError> {
        self.worker
            .ask(|conn| {
                conn.database_management_system_name()
                    .map_err(|error| failed(&error))
            })
            .await
    }

    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError> {
        let path = path.to_vec();

        self.worker.ask(move |conn| children(conn, &path)).await
    }

    async fn columns(&self, path: &[Step]) -> Result<Vec<TableColumns>, DbError> {
        let schema = named(path, NodeKind::Schema)
            .map(escaped)
            .unwrap_or_default();

        self.worker
            .ask(move |conn| columns_of(conn, &schema, "%"))
            .await
    }

    async fn ddl(&self, path: &[Step]) -> Result<String, DbError> {
        let schema = named(path, NodeKind::Schema).unwrap_or_default();
        let table = named(path, NodeKind::Table)
            .ok_or_else(|| DbError::unsupported("only a table is told"))?;

        Ok(tree::create_table(
            EngineKind::Odbc,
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
        let text = statement.text.clone();
        let output = output.clone();
        let is_stopped = self.is_stopped.clone();

        is_stopped.store(false, Ordering::Relaxed);
        self.worker
            .ask(move |conn| run(conn, &text, risk, &output, &is_stopped))
            .await
    }

    async fn cancel(&self) {
        self.is_stopped.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use std::num::NonZeroUsize;

    use super::*;

    #[test]
    fn this_machine_tells_what_it_has() {
        // the driver manager is part of Windows, even with no driver
        let found = sources().unwrap();

        assert!(found.drivers.iter().all(|name| !name.is_empty()));
    }

    #[test]
    fn a_password_does_not_leave_its_place() {
        assert_eq!(braced("a;UID=x"), "{a;UID=x}");
        assert_eq!(braced("a};UID=x"), "{a}};UID=x}");
        assert_eq!(escaped("a_b%\\"), "a\\_b\\%\\\\");
    }

    #[test]
    fn a_value_is_what_the_driver_writes() {
        let limits = Limits::default();

        assert_eq!(cell(ValueKind::Bool, "1", &limits), Cell::Bool(true));
        assert_eq!(cell(ValueKind::Number, "12", &limits), Cell::Int(12));
        assert_eq!(
            cell(ValueKind::Number, "12345678901234567890.50", &limits),
            Cell::Text("12345678901234567890.50".into())
        );
        assert_eq!(
            kind_of(DataType::Binary {
                length: NonZeroUsize::new(4)
            }),
            ("binary", ValueKind::Binary)
        );
    }
}
