//! Changes to the rows of a table, as a person makes them in a grid. Who asks tells which
//! rows and which values, and never a statement. All of them go in one transaction of a
//! session of their own: a row has to be there, only once, and as the person saw it, or
//! none of the changes is kept.

use std::collections::HashSet;
use std::sync::Arc;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::error::{DbError, Position, Trouble};
use super::export::{literal, KeyValue};
use super::risk::Risk;
use super::script::Statement;
use super::session::Session;
use super::settings::{Connection, EngineKind};
use super::tree::{named, quote_name, quote_text, NodeKind, Step};
use super::value::{Cell, Event, Limits, Output, ValueKind};

/// How many rows are changed at once: more than this is not done by hand.
const MOST: usize = 1000;

/// Another session changed the row since it was read.
const CHANGED: &str = "rowChanged";
/// The row is not there any more, or its key is not the one of only one.
const NOT_ONE: &str = "rowNotOne";
/// The server cannot take back what was changed.
const NO_WAY_BACK: &str = "noRollback";
/// It was told to keep the changes, and it did not say that it did.
const UNKNOWN: &str = "saveUnknown";

/// A column with a value: what it has, or what it is to have.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    pub column: String,
    pub kind: ValueKind,
    /// As a cell goes to the page. What was cut or is binary is not one.
    pub value: Value,
}

/// What is done to a row.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum RowChange {
    Update {
        /// Its whole primary key, as it is now.
        key: Vec<Field>,
        /// What the person saw in what is changed.
        before: Vec<Field>,
        after: Vec<Field>,
    },
    Insert {
        /// What is not here gets what the table has for it.
        values: Vec<Field>,
    },
    Delete {
        key: Vec<Field>,
        /// What the person saw of the row.
        before: Vec<Field>,
    },
}

/// The changes to a table.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    pub path: Vec<Step>,
    pub changes: Vec<RowChange>,
}

/// How it ended.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Outcome {
    /// All of it was kept.
    Saved { rows: usize },
    /// None of it was, or it is not known when the error says so.
    Failed {
        /// The change that could not be made, when it was one.
        #[serde(skip_serializing_if = "Option::is_none")]
        at: Option<usize>,
        error: DbError,
    },
}

/// Whether the rows of a connection can be changed; why not, when they cannot.
pub(super) fn check(connection: &Connection) -> Result<(), DbError> {
    if connection.read_only {
        return Err(DbError::new(Trouble::Refused, "this connection only reads"));
    }

    match connection.engine {
        EngineKind::Postgres | EngineKind::MySql | EngineKind::SqlServer | EngineKind::Sqlite => {
            Ok(())
        }
        // by its web server each statement is on its own
        EngineKind::Iris if connection.driver == "jdbc" => Ok(()),
        EngineKind::Iris => Err(DbError::unsupported(
            "IRIS has no transactions by its web server: use its JDBC driver to change rows",
        )
        .with_code(NO_WAY_BACK)),
        _ => Err(DbError::unsupported("the rows of this engine are not changed here")),
    }
}

/// The digits of a number, and nothing that is not one: they go with no quotes.
fn is_number(text: &str) -> bool {
    let digits = text.strip_prefix('-').unwrap_or(text);
    let (whole, part) = digits.split_once('.').unwrap_or((digits, "0"));
    let is_all = |text: &str| !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit());

    is_all(whole) && is_all(part)
}

/// A value as a statement has it.
fn written(engine: EngineKind, field: &Field) -> Result<String, DbError> {
    let value = match &field.value {
        Value::Null => return Ok("NULL".into()),
        Value::Bool(value) => KeyValue::Bool(*value),
        Value::Number(number) => KeyValue::Number(number.to_string()),
        Value::String(text) if text.contains('\0') => {
            return Err(DbError::unsupported("it has a letter that cannot be sent"));
        }
        Value::String(text) if field.kind == ValueKind::Number && is_number(text) => {
            KeyValue::Number(text.clone())
        }
        Value::String(text) => KeyValue::Text(text.clone()),
        Value::Array(_) | Value::Object(_) => {
            return Err(DbError::unsupported(format!(
                "{} is not whole here, or is not a text",
                field.column
            )));
        }
    };

    Ok(literal(engine, &value))
}

fn table_of(engine: EngineKind, path: &[Step]) -> Result<String, DbError> {
    let table = named(path, NodeKind::Table)
        .ok_or_else(|| DbError::unsupported("it is not a table"))?;
    let database = named(path, NodeKind::Database)
        // a namespace is where the session is, and not a part of a name
        .filter(|name| engine != EngineKind::Iris && *name != "main");

    Ok([database, named(path, NodeKind::Schema), Some(table)]
        .into_iter()
        .flatten()
        .map(|name| quote_name(engine, name))
        .collect::<Vec<_>>()
        .join("."))
}

/// What only the row with a key is.
fn only(engine: EngineKind, key: &[Field]) -> Result<String, DbError> {
    if key.is_empty() || key.iter().any(|field| field.value.is_null()) {
        return Err(DbError::unsupported("the row has no key to find it by"));
    }

    let parts: Result<Vec<_>, _> = key
        .iter()
        .map(|field| {
            Ok(format!(
                "{} = {}",
                quote_name(engine, &field.column),
                written(engine, field)?
            ))
        })
        .collect();

    Ok(parts?.join(" AND "))
}

/// Fields, once each one is there only once.
fn once(fields: &[Field]) -> Result<&[Field], DbError> {
    let mut names = HashSet::new();

    if fields.iter().all(|field| names.insert(&field.column)) {
        Ok(fields)
    } else {
        Err(DbError::unsupported("a column is said twice"))
    }
}

/// How much of a text is looked at in a condition of IRIS.
const LOOKED_AT: usize = 1000;

/// What the row has to have still, for IRIS: it takes `FOR UPDATE` and holds nothing, so
/// that somebody could write between the read and the change. What it cannot compare for
/// sure (decimals, that may be floats) was only looked at before.
fn still(engine: EngineKind, before: &[Field]) -> Result<String, DbError> {
    let mut all = String::new();

    if engine != EngineKind::Iris {
        return Ok(all);
    }
    for field in before {
        let name = quote_name(engine, &field.column);
        let is = match &field.value {
            Value::Null => format!("{name} IS NULL"),
            Value::String(text) if field.kind == ValueKind::Text && !text.is_empty() => {
                // it counts in units of UTF-16: a letter that takes two is not parted
                let mut units = 0;
                let start: String = text
                    .chars()
                    .take_while(|letter| {
                        units += letter.len_utf16();
                        units <= LOOKED_AT
                    })
                    .collect();
                let length = if start.len() == text.len() {
                    LOOKED_AT
                } else {
                    start.encode_utf16().count()
                };

                // a long text is a stream, that is only compared by its pieces
                format!(
                    "SUBSTRING({name}, 1, {length}) = {}",
                    quote_text(engine, &start)
                )
            }
            Value::String(_) if field.kind == ValueKind::Date => {
                format!("{name} = {}", written(engine, field)?)
            }
            Value::Number(number) if number.is_i64() => format!("{name} = {number}"),
            _ => continue,
        };

        all.push_str(" AND ");
        all.push_str(&is);
    }

    Ok(all)
}

/// The statement that makes a change.
pub(super) fn statement(engine: EngineKind, table: &str, change: &RowChange) -> Result<String, DbError> {
    match change {
        RowChange::Update { key, before, after } => {
            if after.is_empty() {
                return Err(DbError::unsupported("nothing of the row is changed"));
            }

            let set: Result<Vec<_>, DbError> = once(after)?
                .iter()
                .map(|field| {
                    Ok(format!(
                        "{} = {}",
                        quote_name(engine, &field.column),
                        written(engine, field)?
                    ))
                })
                .collect();

            Ok(format!(
                "UPDATE {table} SET {} WHERE {}{}",
                set?.join(", "),
                only(engine, key)?,
                still(engine, before)?
            ))
        }
        RowChange::Delete { key, before } => Ok(format!(
            "DELETE FROM {table} WHERE {}{}",
            only(engine, key)?,
            still(engine, before)?
        )),
        RowChange::Insert { values } if values.is_empty() => Ok(match engine {
            EngineKind::MySql => format!("INSERT INTO {table} () VALUES ()"),
            _ => format!("INSERT INTO {table} DEFAULT VALUES"),
        }),
        RowChange::Insert { values } => {
            let names: Vec<_> = once(values)?
                .iter()
                .map(|field| quote_name(engine, &field.column))
                .collect();
            let all: Result<Vec<_>, _> =
                values.iter().map(|field| written(engine, field)).collect();

            Ok(format!(
                "INSERT INTO {table} ({}) VALUES ({})",
                names.join(", "),
                all?.join(", ")
            ))
        }
    }
}

/// What makes each change, in the order they are made: what goes away leaves its place
/// before another takes it. Each one with its place among the changes.
fn plan(engine: EngineKind, edit: &Edit) -> Result<Vec<(usize, String)>, (usize, DbError)> {
    let table = table_of(engine, &edit.path).map_err(|error| (0, error))?;
    let turn = |change: &RowChange| match change {
        RowChange::Delete { .. } => 0,
        RowChange::Update { .. } => 1,
        RowChange::Insert { .. } => 2,
    };
    let mut order: Vec<usize> = (0..edit.changes.len()).collect();

    if order.len() > MOST {
        return Err((
            MOST,
            DbError::unsupported(format!("no more than {MOST} rows are changed at once")),
        ));
    }
    order.sort_by_key(|&at| turn(&edit.changes[at]));

    order
        .into_iter()
        .map(|at| {
            statement(engine, &table, &edit.changes[at])
                .map(|text| (at, text))
                .map_err(|error| (at, error))
        })
        .collect()
}

/// The statements some changes are made with, for a person to read.
pub fn statements(engine: EngineKind, edit: &Edit) -> Result<Vec<String>, DbError> {
    plan(engine, edit)
        .map(|all| all.into_iter().map(|(_, text)| text).collect())
        .map_err(|(_, error)| error)
}

/// What reads a row and keeps the others from changing it until the end.
pub(super) fn reading(
    engine: EngineKind,
    table: &str,
    key: &[Field],
    before: &[Field],
) -> Result<String, DbError> {
    let columns = if before.is_empty() { key } else { before }
        .iter()
        .map(|field| quote_name(engine, &field.column))
        .collect::<Vec<_>>()
        .join(", ");
    let (hint, end) = match engine {
        EngineKind::SqlServer => (" WITH (UPDLOCK, ROWLOCK)", ""),
        // all of the file is taken when it begins
        EngineKind::Sqlite | EngineKind::Iris => ("", ""),
        _ => ("", " FOR UPDATE"),
    };

    Ok(format!(
        "SELECT {columns} FROM {table}{hint} WHERE {}{end}",
        only(engine, key)?
    ))
}

/// Whether a value is the one the person saw. The page has no two kinds of numbers.
fn is_same(cell: &Cell, seen: &Value) -> bool {
    let now = serde_json::to_value(cell).unwrap_or_default();

    match (&now, seen) {
        (Value::Number(now), Value::Number(seen)) => now.as_f64() == seen.as_f64(),
        _ => now == *seen,
    }
}

/// What a statement gave: its rows, and how many it changed.
pub(super) async fn ask(session: &dyn Session, text: &str) -> Result<(Vec<Vec<Cell>>, Option<u64>), DbError> {
    let rows = Arc::new(Mutex::new(Vec::new()));
    let kept = rows.clone();
    let output = Output::new(
        Arc::new(move |event| {
            if let Event::Rows { rows, .. } = event {
                kept.lock().extend(rows);
            }
        }),
        // whole: what is cut could not be told from another that begins like it
        Limits {
            max_rows: 2,
            max_bytes: usize::MAX / 2,
            max_cell: usize::MAX / 2,
            whole_binary: true,
        },
    );
    let statement = Statement {
        text: text.to_string(),
        start: 0,
        end: 0,
        at: Position { line: 1, column: 1 },
        times: 1,
    };

    output.begin(0);
    session
        .run(&statement, Risk::Write, &output)
        .await
        // its place is of a statement nobody wrote
        .map_err(|error| error.with_position(None))?;
    output.end_result();

    let rows = std::mem::take(&mut *rows.lock());

    Ok((rows, output.total_affected()))
}

/// What a session is told before: that what is written is read as it is meant, and that a
/// value that does not fit is an error and not another value.
fn manners(engine: EngineKind) -> Option<&'static str> {
    match engine {
        EngineKind::MySql => Some(
            "SET SESSION sql_mode = CONCAT(REPLACE(REPLACE(@@SESSION.sql_mode, \
             'NO_BACKSLASH_ESCAPES', ''), 'ANSI_QUOTES', ''), ',STRICT_ALL_TABLES')",
        ),
        // `2026-02-01` is the second of January for some languages
        EngineKind::SqlServer => Some("SET DATEFORMAT ymd"),
        _ => None,
    }
}

/// Some tables of MySQL are kept in a way that takes nothing back.
async fn check_way_back(
    session: &dyn Session,
    engine: EngineKind,
    path: &[Step],
) -> Result<(), DbError> {
    if engine != EngineKind::MySql {
        return Ok(());
    }

    let schema = named(path, NodeKind::Schema)
        .or_else(|| named(path, NodeKind::Database))
        .map_or("DATABASE()".into(), |name| quote_text(engine, name));
    let table = quote_text(engine, named(path, NodeKind::Table).unwrap_or_default());
    let (rows, _) = ask(
        session,
        &format!(
            "SELECT e.TRANSACTIONS FROM information_schema.TABLES t \
             JOIN information_schema.ENGINES e ON e.ENGINE = t.ENGINE \
             WHERE t.TABLE_SCHEMA = {schema} AND t.TABLE_NAME = {table}"
        ),
    )
    .await?;

    match rows.first().and_then(|row| row.first()) {
        Some(Cell::Text(has)) if has.eq_ignore_ascii_case("yes") => Ok(()),
        _ => Err(DbError::unsupported(
            "this table has no transactions: a change could not be taken back",
        )
        .with_code(NO_WAY_BACK)),
    }
}

/// Makes a change, once its row is seen to be the one the person saw.
async fn make(
    session: &dyn Session,
    engine: EngineKind,
    table: &str,
    change: &RowChange,
    text: &str,
) -> Result<(), DbError> {
    let not_one = |count: u64| {
        DbError::new(
            Trouble::Refused,
            format!("{count} rows have that key, and it has to be one"),
        )
        .with_code(NOT_ONE)
    };
    let is_update = matches!(change, RowChange::Update { .. });

    if let RowChange::Update { key, before, .. } | RowChange::Delete { key, before } = change {
        let (rows, _) = ask(session, &reading(engine, table, key, before)?).await?;
        let [row] = rows.as_slice() else {
            return Err(not_one(rows.len() as u64));
        };

        if let Some((_, field)) = row
            .iter()
            .zip(before)
            .find(|(cell, field)| !is_same(cell, &field.value))
        {
            return Err(DbError::new(
                Trouble::Refused,
                format!("{} has another value by now", field.column),
            )
            .with_code(CHANGED));
        }
    }

    match ask(session, text).await?.1 {
        Some(1) => Ok(()),
        // it counts the rows that are different after, and one may be told what it had
        None | Some(0) if engine == EngineKind::MySql && is_update => Ok(()),
        count => Err(not_one(count.unwrap_or(0))),
    }
}

/// Makes the changes in a transaction that is left open: who calls it ends it. The change
/// that could not be made is told, when it was one.
pub(super) async fn change(
    session: &dyn Session,
    engine: EngineKind,
    edit: &Edit,
) -> Result<(), (Option<usize>, DbError)> {
    let of_none = |error| (None, error);
    let all = plan(engine, edit).map_err(|(at, error)| (Some(at), error))?;
    let table = table_of(engine, &edit.path).map_err(of_none)?;

    if let Some(text) = manners(engine) {
        ask(session, text).await.map_err(of_none)?;
    }
    check_way_back(session, engine, &edit.path)
        .await
        .map_err(of_none)?;
    ask(
        session,
        match engine {
            EngineKind::SqlServer => "BEGIN TRANSACTION",
            EngineKind::Sqlite => "BEGIN IMMEDIATE",
            EngineKind::Postgres => "BEGIN",
            _ => "START TRANSACTION",
        },
    )
    .await
    .map_err(of_none)?;

    for (at, text) in all {
        make(session, engine, &table, &edit.changes[at], &text)
            .await
            .map_err(|error| (Some(at), error))?;
    }

    Ok(())
}

/// Takes back what was changed.
pub(super) async fn take_back(session: &dyn Session) -> Result<(), DbError> {
    ask(session, "ROLLBACK").await.map(|_| ())
}

/// Keeps what was changed. An error of the server is a no; anything else leaves it in
/// doubt, and it is said so.
pub(super) async fn keep(session: &dyn Session) -> Result<(), DbError> {
    match ask(session, "COMMIT").await {
        Ok(_) => Ok(()),
        Err(error) if error.kind == Trouble::Server => Err(error),
        Err(error) => Err(in_doubt(&error.message)),
    }
}

/// Nobody said whether the changes were kept.
pub(super) fn in_doubt(why: &str) -> DbError {
    DbError::lost(why).with_code(UNKNOWN)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn field(column: &str, kind: ValueKind, value: Value) -> Field {
        Field {
            column: column.into(),
            kind,
            value,
        }
    }

    fn edit(changes: Vec<RowChange>) -> Edit {
        Edit {
            path: vec![
                Step::new(NodeKind::Schema, "a\"b"),
                Step::new(NodeKind::Table, "t`]"),
            ],
            changes,
        }
    }

    fn id(value: i64) -> Vec<Field> {
        vec![field("id", ValueKind::Number, json!(value))]
    }

    #[test]
    fn what_a_person_writes_is_only_a_value() {
        let hostile = r"x\'; DROP TABLE t; -- ñ";
        let update = edit(vec![RowChange::Update {
            key: id(1),
            before: vec![],
            after: vec![field("no\"te", ValueKind::Text, json!(hostile))],
        }]);

        for (engine, text) in [
            (
                EngineKind::Postgres,
                r#"UPDATE "a""b"."t`]" SET "no""te" = E'x\\''; DROP TABLE t; -- ñ' WHERE "id" = 1"#,
            ),
            (
                EngineKind::MySql,
                r#"UPDATE `a"b`.`t``]` SET `no"te` = 'x\\''; DROP TABLE t; -- ñ' WHERE `id` = 1"#,
            ),
            (
                EngineKind::SqlServer,
                r#"UPDATE [a"b].[t`]]] SET [no"te] = N'x\''; DROP TABLE t; -- ñ' WHERE [id] = 1"#,
            ),
            (
                EngineKind::Sqlite,
                r#"UPDATE "a""b"."t`]" SET "no""te" = 'x\''; DROP TABLE t; -- ñ' WHERE "id" = 1"#,
            ),
        ] {
            assert_eq!(statements(engine, &update).unwrap(), [text]);
            assert_eq!(super::super::script::split(engine, text).len(), 1, "{engine:?}");
        }
    }

    #[test]
    fn a_number_goes_with_no_quotes_only_when_it_is_one() {
        let of = |value: Value| {
            written(EngineKind::Postgres, &field("a", ValueKind::Number, value)).unwrap()
        };

        assert_eq!(of(json!("12345678901234567890.10")), "12345678901234567890.10");
        assert_eq!(of(json!("-5")), "-5");
        assert_eq!(of(json!(1.5)), "1.5");
        for text in ["1 OR 1=1", "1.", ".5", "--1", "", "NaN", "1e5", "٣"] {
            assert_eq!(of(json!(text)), format!("'{text}'"));
        }
        assert_eq!(of(json!(null)), "NULL");
        assert_eq!(of(json!(true)), "true");
    }

    #[test]
    fn what_goes_away_goes_first_and_a_row_may_be_empty() {
        let all = edit(vec![
            RowChange::Insert { values: vec![] },
            RowChange::Insert {
                values: vec![field("id", ValueKind::Number, json!(2))],
            },
            RowChange::Delete {
                key: id(2),
                before: vec![],
            },
        ]);

        assert_eq!(
            statements(EngineKind::MySql, &all).unwrap(),
            [
                r#"DELETE FROM `a"b`.`t``]` WHERE `id` = 2"#,
                r#"INSERT INTO `a"b`.`t``]` () VALUES ()"#,
                r#"INSERT INTO `a"b`.`t``]` (`id`) VALUES (2)"#,
            ]
        );
        assert!(statements(EngineKind::Sqlite, &all).unwrap()[1].ends_with("DEFAULT VALUES"));
    }

    #[test]
    fn a_row_with_no_key_or_a_value_that_is_not_whole_is_not_written() {
        for change in [
            RowChange::Delete {
                key: vec![],
                before: vec![],
            },
            RowChange::Delete {
                key: vec![field("id", ValueKind::Number, json!(null))],
                before: vec![],
            },
            RowChange::Update {
                key: id(1),
                before: vec![],
                after: vec![],
            },
            RowChange::Update {
                key: id(1),
                before: vec![],
                after: vec![field("a", ValueKind::Text, json!({"text": "x", "size": 9}))],
            },
            RowChange::Insert {
                values: vec![field("a", ValueKind::Text, json!("x\0y"))],
            },
            RowChange::Insert {
                values: [id(1), id(2)].concat(),
            },
        ] {
            assert!(
                statements(EngineKind::Postgres, &edit(vec![change.clone()])).is_err(),
                "{change:?}"
            );
        }
    }

    #[test]
    fn only_what_can_be_taken_back_is_changed() {
        let of = |engine, driver: &str, read_only| {
            check(&Connection {
                engine,
                driver: driver.into(),
                read_only,
                ..Connection::default()
            })
            .is_ok()
        };

        assert!(of(EngineKind::Postgres, "native", false));
        assert!(!of(EngineKind::Postgres, "native", true));
        assert!(of(EngineKind::Iris, "jdbc", false));
        assert!(!of(EngineKind::Iris, "native", false));
        for engine in [
            EngineKind::Jdbc,
            EngineKind::Odbc,
            EngineKind::MongoDb,
            EngineKind::Redis,
        ] {
            assert!(!of(engine, "jdbc", false), "{engine:?}");
        }
    }
}
