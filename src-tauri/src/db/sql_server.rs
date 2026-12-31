//! SQL Server. A batch is sent whole, as `sqlcmd` does with what is between two `GO`.
//!
//! It has no session that only reads: what `risk` lets pass is all there is in the way of a
//! write, besides what the login may do. A login that can only read is the safe way.

use async_trait::async_trait;
use futures_util::TryStreamExt;
use tiberius::error::Error;
use tiberius::{AuthMethod, Client, ColumnData, ColumnType, Config, EncryptionLevel, QueryItem};
use tokio::net::TcpStream;
use tokio::sync::{Mutex, Notify};
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

use super::error::{DbError, Position, Trouble};
use super::risk::Risk;
use super::script::Statement;
use super::session::{forget, Opening, Session};
use super::settings::{EngineKind, TlsMode};
use super::tree::{self, named, quote_name, quote_text, Node, NodeKind, Row, Step, TableColumns};
use super::value::{self, Cell, Column, Flow, Limits, Output, ValueKind};
use super::wire;

/// The days from the first of the year 1 and from the first of 1900 to the first of 1970.
const FROM_ONE: i64 = 719_162;
const FROM_1900: i64 = 25_567;

/// A session with SQL Server.
pub(super) struct SqlServer {
    client: Mutex<Client<Compat<TcpStream>>>,
    stop: Notify,
}

impl SqlServer {
    /// Opens a session, that is ready to be asked.
    pub async fn open(opening: &Opening) -> Result<Self, DbError> {
        let connection = &opening.connection;

        let mut config = Config::new();

        config.host(connection.host());
        config.port(connection.port());
        config.application_name("vektora");
        // the time of a statement is measured outside
        config.command_timeout(None);
        config.readonly(connection.read_only);
        if !connection.database.trim().is_empty() {
            config.database(connection.database.trim());
        }
        config.authentication(if connection.option("auth") == Some("token") {
            AuthMethod::aad_token(opening.password.reveal())
        } else {
            AuthMethod::sql_server(&connection.user, opening.password.reveal())
        });
        if !connection.tls_name.trim().is_empty() {
            config.hostname_in_certificate(connection.tls_name.trim());
        }
        if connection.tls == TlsMode::Verify && !connection.ca_file.trim().is_empty() {
            config.trust_cert_ca(connection.ca_file.trim());
        }
        match connection.tls {
            TlsMode::Off => config.encryption(EncryptionLevel::NotSupported),
            TlsMode::Verify => config.encryption(EncryptionLevel::Required),
            TlsMode::Insecure => {
                config.encryption(EncryptionLevel::Required);
                config.trust_cert();
            }
        }

        let stream = wire::reach(connection).await?;
        let client = Client::connect(config, stream.compat_write())
            .await
            .map_err(|error| {
                let mut told = failed(&error);

                told.kind = Trouble::Connect;
                told.position = None;
                if let Error::Routing { host, port } = &error {
                    told.message = format!("the server says to go to {host}:{port} instead");
                }

                told
            })?;

        Ok(Self {
            client: Mutex::new(client),
            stop: Notify::new(),
        })
    }

    /// Asks the catalog.
    async fn ask(&self, sql: &str) -> Result<Vec<Row>, DbError> {
        let limits = Limits::default();
        let mut client = self.client.lock().await;
        let mut stream = client
            .simple_query(sql)
            .await
            .map_err(|error| failed(&error))?
            .into_row_stream();
        let mut room = tree::Room::default();
        let mut rows = Vec::new();

        while let Some(row) = stream.try_next().await.map_err(|error| failed(&error))? {
            let row: Row = row.cells().map(|(_, data)| told(data, &limits)).collect();

            room.take_row(&row)?;
            rows.push(row);
        }

        Ok(rows)
    }

    /// The database a path is of, as what goes before a view of the catalog.
    fn before(path: &[Step]) -> String {
        named(path, NodeKind::Database)
            .map(|name| format!("{}.", quote_name(EngineKind::SqlServer, name)))
            .unwrap_or_default()
    }
}

/// A value of the catalog as a text.
fn told(data: &ColumnData<'static>, limits: &Limits) -> Option<String> {
    match cell(data, limits) {
        Cell::Text(text) => Some(text),
        Cell::Int(value) => Some(value.to_string()),
        Cell::Bool(value) => Some(value.to_string()),
        _ => None,
    }
}

/// An error of the driver, as this program tells it.
fn failed(error: &Error) -> DbError {
    match error {
        Error::Server(token) => {
            // the line is one of a procedure when there is one
            let line = Some(token.line()).filter(|line| *line > 0 && token.procedure().is_empty());

            DbError::server(token.message())
                .with_code(token.code())
                .with_position(line.map(|line| Position { line, column: 1 }))
        }
        Error::Io { .. } | Error::Protocol(_) => DbError::lost(error.to_string()),
        Error::Tls(_) => DbError::connect(error.to_string()),
        _ => DbError::server(error.to_string()),
    }
}

/// The name of a type and what its values are.
fn kind_of(kind: ColumnType) -> (&'static str, ValueKind) {
    use ValueKind::{Binary, Bool, Date, Null, Number, Text};

    match kind {
        ColumnType::Null => ("null", Null),
        ColumnType::Bit | ColumnType::Bitn => ("bit", Bool),
        ColumnType::Int1 => ("tinyint", Number),
        ColumnType::Int2 => ("smallint", Number),
        ColumnType::Int4 | ColumnType::Intn => ("int", Number),
        ColumnType::Int8 => ("bigint", Number),
        ColumnType::Float4 => ("real", Number),
        ColumnType::Float8 | ColumnType::Floatn => ("float", Number),
        ColumnType::Money => ("money", Number),
        ColumnType::Money4 => ("smallmoney", Number),
        ColumnType::Decimaln => ("decimal", Number),
        ColumnType::Numericn => ("numeric", Number),
        ColumnType::Datetime4 => ("smalldatetime", Date),
        ColumnType::Datetime | ColumnType::Datetimen => ("datetime", Date),
        ColumnType::Daten => ("date", Date),
        ColumnType::Timen => ("time", Date),
        ColumnType::Datetime2 => ("datetime2", Date),
        ColumnType::DatetimeOffsetn => ("datetimeoffset", Date),
        ColumnType::Guid => ("uniqueidentifier", Text),
        ColumnType::BigVarBin => ("varbinary", Binary),
        ColumnType::BigBinary => ("binary", Binary),
        ColumnType::Image => ("image", Binary),
        ColumnType::Udt => ("udt", Binary),
        ColumnType::BigVarChar => ("varchar", Text),
        ColumnType::BigChar => ("char", Text),
        ColumnType::NVarchar => ("nvarchar", Text),
        ColumnType::NChar => ("nchar", Text),
        ColumnType::Xml => ("xml", Text),
        ColumnType::Text => ("text", Text),
        ColumnType::NText => ("ntext", Text),
        ColumnType::SSVariant => ("sql_variant", Text),
    }
}

/// A value, with every digit the driver gives of it. `money` comes from the driver as a
/// floating point: the last digit of an amount of more than some hundreds of thousands of
/// millions may not be its own.
fn cell(data: &ColumnData<'static>, limits: &Limits) -> Cell {
    let cell = match data {
        ColumnData::U8(value) => value.map(|value| Cell::Int(value.into())),
        ColumnData::I16(value) => value.map(|value| Cell::Int(value.into())),
        ColumnData::I32(value) => value.map(|value| Cell::Int(value.into())),
        ColumnData::I64(value) => value.map(Cell::int),
        // by its own digits: 0.1 is not 0.10000000149
        ColumnData::F32(value) => value.map(|value| {
            Cell::float(value.to_string().parse().unwrap_or_else(|_| value.into()))
        }),
        ColumnData::F64(value) => value.map(Cell::float),
        ColumnData::Bit(value) => value.map(Cell::Bool),
        ColumnData::String(value) => value.as_ref().map(|value| limits.text(value.as_ref())),
        ColumnData::Guid(value) => value.map(|value| Cell::Text(value.to_string().to_uppercase())),
        ColumnData::Binary(value) => value.as_ref().map(|value| limits.binary(value)),
        ColumnData::Numeric(value) => value.map(|value| {
            let text = value.to_string();

            // the driver writes a point where there are no decimals
            Cell::number(if value.scale() == 0 {
                text.split('.').next().unwrap_or_default()
            } else {
                &text
            })
        }),
        ColumnData::Xml(value) => value.as_ref().map(|value| limits.text(value.to_string())),
        ColumnData::DateTime(value) => value.map(|value| {
            let thousandths = (u64::from(value.seconds_fragments()) * 10 + 1) / 3;

            Cell::Text(format!(
                "{} {}",
                value::day(i64::from(value.days()) - FROM_1900),
                value::hour(thousandths, 3)
            ))
        }),
        ColumnData::SmallDateTime(value) => value.map(|value| {
            Cell::Text(format!(
                "{} {}",
                value::day(i64::from(value.days()) - FROM_1900),
                value::hour(u64::from(value.seconds_fragments()) * 60, 0)
            ))
        }),
        ColumnData::Time(value) => {
            value.map(|value| Cell::Text(value::hour(value.increments(), value.scale())))
        }
        ColumnData::Date(value) => {
            value.map(|value| Cell::Text(value::day(i64::from(value.days()) - FROM_ONE)))
        }
        ColumnData::DateTime2(value) => value.map(|value| Cell::Text(moment(value, 0))),
        ColumnData::DateTimeOffset(value) => value.map(|value| {
            let offset = value.offset();

            Cell::Text(format!(
                "{} {}{:02}:{:02}",
                moment(value.datetime2(), offset),
                if offset < 0 { '-' } else { '+' },
                offset.abs() / 60,
                offset.abs() % 60
            ))
        }),
    };

    cell.unwrap_or(Cell::Null)
}

/// A day and its hour, some minutes away from what is said.
fn moment(value: tiberius::time::DateTime2, minutes: i16) -> String {
    let time = value.time();
    let scale = 10_i64.pow(u32::from(time.scale().min(9)));
    let parts = i64::try_from(time.increments()).unwrap_or(0) + i64::from(minutes) * 60 * scale;
    let of_day = 86_400 * scale;
    let days = i64::from(value.date().days()) - FROM_ONE + parts.div_euclid(of_day);

    format!(
        "{} {}",
        value::day(days),
        value::hour(parts.rem_euclid(of_day).unsigned_abs(), time.scale())
    )
}

/// The columns of the tables: schema, table, name, type, null, key, what it refers to and
/// its default.
fn columns_sql(before: &str, filter: &str) -> String {
    format!(
        "SELECT TOP {} s.name, o.name, c.name, \
         t.name + CASE \
           WHEN t.name IN ('nvarchar', 'nchar') THEN '(' + CASE c.max_length WHEN -1 THEN 'max' \
             ELSE CONVERT(varchar, c.max_length / 2) END + ')' \
           WHEN t.name IN ('varchar', 'char', 'varbinary', 'binary') THEN '(' + \
             CASE c.max_length WHEN -1 THEN 'max' ELSE CONVERT(varchar, c.max_length) END + ')' \
           WHEN t.name IN ('decimal', 'numeric') THEN '(' + CONVERT(varchar, c.precision) + ',' \
             + CONVERT(varchar, c.scale) + ')' ELSE '' END, \
         c.is_nullable, \
         CASE WHEN EXISTS (SELECT 1 FROM {before}sys.indexes i JOIN {before}sys.index_columns k \
           ON k.object_id = i.object_id AND k.index_id = i.index_id WHERE i.is_primary_key = 1 \
           AND i.object_id = o.object_id AND k.column_id = c.column_id) THEN 1 ELSE 0 END, \
         (SELECT TOP 1 rs.name + '.' + ro.name + '.' + rc.name \
           FROM {before}sys.foreign_key_columns f \
           JOIN {before}sys.objects ro ON ro.object_id = f.referenced_object_id \
           JOIN {before}sys.schemas rs ON rs.schema_id = ro.schema_id \
           JOIN {before}sys.columns rc ON rc.object_id = f.referenced_object_id \
             AND rc.column_id = f.referenced_column_id \
           WHERE f.parent_object_id = o.object_id AND f.parent_column_id = c.column_id), \
         d.definition \
         FROM {before}sys.columns c \
         JOIN {before}sys.objects o ON o.object_id = c.object_id \
         JOIN {before}sys.schemas s ON s.schema_id = o.schema_id \
         JOIN {before}sys.types t ON t.user_type_id = c.user_type_id \
         LEFT JOIN {before}sys.default_constraints d ON d.object_id = c.default_object_id \
         WHERE o.type IN ('U', 'V') AND {filter} ORDER BY s.name, o.name, c.column_id",
        tree::MAX_COLUMNS
    )
}

#[async_trait]
impl Session for SqlServer {
    async fn server(&self) -> Result<String, DbError> {
        let rows = self
            .ask(
                "SELECT CONVERT(nvarchar(200), SERVERPROPERTY('ProductVersion')), \
                 CONVERT(nvarchar(200), SERVERPROPERTY('Edition'))",
            )
            .await?;
        let row = rows.first().cloned().unwrap_or_default();

        Ok(format!(
            "SQL Server {} ({})",
            tree::text(&row, 0),
            tree::text(&row, 1)
        ))
    }

    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError> {
        if path.is_empty() {
            let rows = self
                .ask(
                    "SELECT 'database', name FROM sys.databases WHERE HAS_DBACCESS(name) = 1 \
                     ORDER BY CASE WHEN database_id <= 4 THEN 1 ELSE 0 END, name",
                )
                .await?;

            return Ok(tree::objects(&rows));
        }

        let before = Self::before(path);
        let quote = |text: &str| quote_text(EngineKind::SqlServer, text);
        let Some(schema) = named(path, NodeKind::Schema) else {
            let rows = self
                .ask(&format!(
                    "SELECT 'schema', s.name FROM {before}sys.schemas s WHERE s.name = 'dbo' OR \
                     EXISTS (SELECT 1 FROM {before}sys.objects o WHERE o.schema_id = s.schema_id \
                     AND o.is_ms_shipped = 0) ORDER BY CASE s.name WHEN 'dbo' THEN 0 ELSE 1 END, \
                     s.name"
                ))
                .await?;

            return Ok(tree::objects(&rows));
        };
        let schema = quote(schema);
        let table = named(path, NodeKind::Table).or_else(|| named(path, NodeKind::View));
        let Some(table) = table else {
            let rows = self
                .ask(&format!(
                    "SELECT CASE o.type WHEN 'U' THEN 'table' WHEN 'V' THEN 'view' ELSE 'routine' \
                     END, o.name, CASE WHEN o.type IN ('U', 'V') THEN '' WHEN o.type = 'P' THEN \
                     'procedure' ELSE 'function' END \
                     FROM {before}sys.objects o \
                     JOIN {before}sys.schemas s ON s.schema_id = o.schema_id \
                     WHERE s.name = {schema} AND o.type IN ('U', 'V', 'P', 'FN', 'IF', 'TF') \
                     ORDER BY CASE o.type WHEN 'U' THEN 0 WHEN 'V' THEN 1 ELSE 2 END, o.name"
                ))
                .await?;

            return Ok(tree::objects(&rows));
        };
        let is_it = format!("s.name = {schema} AND o.name = {}", quote(table));
        let columns: Vec<Row> = self
            .ask(&columns_sql(&before, &is_it))
            .await?
            .into_iter()
            .map(|row| row.into_iter().skip(2).collect())
            .collect();
        let indexes = self
            .ask(&format!(
                "SELECT i.name, STUFF((SELECT ', ' + c.name FROM {before}sys.index_columns k \
                 JOIN {before}sys.columns c ON c.object_id = k.object_id \
                 AND c.column_id = k.column_id WHERE k.object_id = i.object_id \
                 AND k.index_id = i.index_id AND k.is_included_column = 0 \
                 ORDER BY k.key_ordinal FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), \
                 1, 2, ''), i.is_unique \
                 FROM {before}sys.indexes i \
                 JOIN {before}sys.objects o ON o.object_id = i.object_id \
                 JOIN {before}sys.schemas s ON s.schema_id = o.schema_id \
                 WHERE {is_it} AND i.name IS NOT NULL ORDER BY i.name"
            ))
            .await?;

        Ok(tree::table(&columns, &indexes))
    }

    async fn columns(&self, path: &[Step]) -> Result<Vec<TableColumns>, DbError> {
        let filter = match named(path, NodeKind::Schema) {
            Some(schema) => format!("s.name = {}", quote_text(EngineKind::SqlServer, schema)),
            None => "o.is_ms_shipped = 0".to_string(),
        };

        Ok(tree::grouped(
            &self.ask(&columns_sql(&Self::before(path), &filter)).await?,
        ))
    }

    fn questions(&self, path: &[Step]) -> Vec<super::blueprint::Question> {
        super::blueprint::sql_server(path)
    }

    async fn catalog_rows(&self, _: &[Step], sql: String) -> Result<Vec<Row>, DbError> {
        self.ask(&sql).await
    }

    async fn ddl(&self, path: &[Step]) -> Result<String, DbError> {
        let schema = named(path, NodeKind::Schema).unwrap_or("dbo");

        if let Some(name) = named(path, NodeKind::View).or_else(|| named(path, NodeKind::Routine)) {
            let before = Self::before(path);
            let rows = self
                .ask(&format!(
                    "SELECT m.definition FROM {before}sys.sql_modules m \
                     JOIN {before}sys.objects o ON o.object_id = m.object_id \
                     JOIN {before}sys.schemas s ON s.schema_id = o.schema_id \
                     WHERE s.name = {} AND o.name = {}",
                    quote_text(EngineKind::SqlServer, schema),
                    quote_text(EngineKind::SqlServer, name)
                ))
                .await?;

            return rows
                .first()
                .map(|row| tree::text(row, 0).to_string())
                .filter(|text| !text.is_empty())
                .ok_or_else(|| DbError::server("the server does not show how it is made"));
        }

        let table = named(path, NodeKind::Table)
            .ok_or_else(|| DbError::unsupported("only a table, a view or a routine is told"))?;

        Ok(tree::create_table(
            EngineKind::SqlServer,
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
        let mut client = self.client.lock().await;

        forget(&self.stop);

        let work = async {
            let mut stream = client.simple_query(statement.text.as_str()).await?;

            while let Some(item) = stream.try_next().await? {
                match item {
                    QueryItem::Metadata(columns) => output.columns(
                        columns
                            .columns()
                            .iter()
                            .map(|column| {
                                let (name, kind) = kind_of(column.column_type());

                                Column::new(column.name(), name, kind)
                            })
                            .collect(),
                    ),
                    QueryItem::Row(row) => {
                        let cells = row.cells().map(|(_, data)| cell(data, &output.limits));

                        // what may write goes to its end, and so does the rest of a batch
                        if output.row(cells.collect()) == Flow::Enough && risk == Risk::Read {
                            return Ok(true);
                        }
                    }
                }
            }

            Ok(false)
        };
        let result = tokio::select! {
            result = work => result,
            () = self.stop.notified() => {
                let told = client.cancel_query().await;

                return Err(match told {
                    Ok(()) => DbError::new(Trouble::Cancelled, "it was stopped"),
                    Err(error) => DbError::lost(error.to_string()),
                });
            }
        };

        match result {
            Ok(true) => client
                .cancel_query()
                .await
                .map_err(|error| DbError::lost(error.to_string())),
            Ok(false) => {
                let first = statement
                    .text
                    .split_whitespace()
                    .next()
                    .unwrap_or_default()
                    .to_ascii_uppercase();

                // the driver does not tell the count: the server keeps the one of the last
                if matches!(first.as_str(), "INSERT" | "UPDATE" | "DELETE" | "MERGE") {
                    let count = client
                        .simple_query("SELECT ROWCOUNT_BIG()")
                        .await
                        .map_err(|error| failed(&error))?
                        .into_row()
                        .await
                        .map_err(|error| failed(&error))?
                        .and_then(|row| row.get::<i64, _>(0));

                    if let Some(count) = count.and_then(|count| u64::try_from(count).ok()) {
                        output.affected(count);
                    }
                }

                Ok(())
            }
            Err(error) => Err(failed(&error)),
        }
    }

    async fn cancel(&self) {
        self.stop.notify_one();
    }
}

#[cfg(test)]
mod tests {
    use std::borrow::Cow;

    use tiberius::numeric::Numeric;
    use tiberius::time::{Date, DateTime, DateTime2, DateTimeOffset, SmallDateTime, Time};

    use super::*;

    #[test]
    fn a_value_keeps_its_digits() {
        let limits = Limits::default();
        let is = |data: ColumnData<'static>, text: &str| {
            assert_eq!(cell(&data, &limits), Cell::Text(text.into()));
        };
        let numeric = |value, scale| ColumnData::Numeric(Some(Numeric::new_with_scale(value, scale)));

        is(ColumnData::I64(Some(i64::MAX)), "9223372036854775807");
        is(numeric(-1, 2), "-0.01");
        is(numeric(12_345_678_901_234_567_890_123, 3), "12345678901234567890.123");
        is(numeric(12_345_678_901_234_567_890, 0), "12345678901234567890");
        assert_eq!(cell(&numeric(7, 0), &limits), Cell::Int(7));
        assert_eq!(cell(&ColumnData::F32(Some(0.1)), &limits), Cell::Float(0.1));
        assert_eq!(cell(&ColumnData::I32(None), &limits), Cell::Null);
        assert_eq!(
            cell(&ColumnData::Binary(Some(Cow::Owned(vec![1, 255]))), &limits),
            Cell::Binary {
                hex: "01ff".into(),
                size: 2
            }
        );
    }

    #[test]
    fn a_date_is_told_as_it_is() {
        let limits = Limits::default();
        let is = |data: ColumnData<'static>, text: &str| {
            assert_eq!(cell(&data, &limits), Cell::Text(text.into()));
        };
        let days = 738_944; // 2024-02-29
        let late = DateTime2::new(Date::new(days), Time::new(863_999_999_999, 7));

        is(ColumnData::Date(Some(Date::new(0))), "0001-01-01");
        is(ColumnData::Date(Some(Date::new(days))), "2024-02-29");
        is(ColumnData::DateTime2(Some(late)), "2024-02-29 23:59:59.9999999");
        // it comes as the hour of Greenwich
        is(
            ColumnData::DateTimeOffset(Some(DateTimeOffset::new(late, 90))),
            "2024-03-01 01:29:59.9999999 +01:30",
        );
        is(
            ColumnData::DateTimeOffset(Some(DateTimeOffset::new(
                DateTime2::new(Date::new(days), Time::new(0, 0)),
                -180,
            ))),
            "2024-02-28 21:00:00 -03:00",
        );
        is(ColumnData::DateTime(Some(DateTime::new(0, 1))), "1900-01-01 00:00:00.003");
        is(ColumnData::DateTime(Some(DateTime::new(-1, 2))), "1899-12-31 00:00:00.007");
        is(ColumnData::DateTime(Some(DateTime::new(0, 300))), "1900-01-01 00:00:01.000");
        is(
            ColumnData::SmallDateTime(Some(SmallDateTime::new(1, 61))),
            "1900-01-02 01:01:00",
        );
    }
}
