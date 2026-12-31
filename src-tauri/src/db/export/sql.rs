//! How a page is asked for, in the words of each engine.

use super::{Checkpoint, KeyValue, Source, Spec, Strategy};
use crate::db::script;
use crate::db::tree::{named, quote_name, quote_text, ColumnInfo, NodeKind};
use crate::db::{risk, DbError, EngineKind, Risk, Trouble};

/// The strategy a table is read with when nobody says another, and its key.
pub fn usual(engine: EngineKind, columns: &[ColumnInfo]) -> (Strategy, Vec<String>) {
    let keys: Vec<_> = columns.iter().filter(|column| column.primary_key).collect();
    // floating points do not say all their digits; bytes and lists are not in the order of
    // what is written of them
    let is_good = |column: &&ColumnInfo| {
        let kind = column.type_name.to_ascii_lowercase();

        ![
            "float", "real", "double", "blob", "binary", "bytea", "enum", "set(", "bit",
        ]
        .iter()
        .any(|word| kind.contains(word))
    };

    if has_pages(engine) && !keys.is_empty() && keys.iter().all(is_good) {
        (
            Strategy::Key,
            keys.into_iter().map(|column| column.name.clone()).collect(),
        )
    } else {
        (Strategy::Stream, Vec::new())
    }
}

/// Whether a key is only one whole number: it can be cut in stretches.
pub fn has_stretches(columns: &[ColumnInfo], keys: &[String]) -> bool {
    let [key] = keys else {
        return false;
    };

    columns.iter().any(|column| {
        let kind = column.type_name.to_ascii_lowercase();

        column.name == *key
            && (kind.contains("int") || kind.contains("serial"))
            && !kind.contains("interval")
            && !kind.contains("point")
    })
}

/// Whether an engine can be asked for some rows and not all: ODBC is a bridge to any.
fn has_pages(engine: EngineKind) -> bool {
    matches!(
        engine,
        EngineKind::Postgres
            | EngineKind::MySql
            | EngineKind::Sqlite
            | EngineKind::SqlServer
            | EngineKind::Iris
    )
}

/// A value as a statement of an engine has it.
pub(in crate::db) fn literal(engine: EngineKind, value: &KeyValue) -> String {
    match value {
        KeyValue::Number(digits) => digits.clone(),
        // with an `N` a column of plain letters could not use its index
        KeyValue::Text(text) if engine == EngineKind::SqlServer && text.is_ascii() => {
            format!("'{}'", text.replace('\'', "''"))
        }
        KeyValue::Text(text) => quote_text(engine, text),
        KeyValue::Bool(value) if engine == EngineKind::Postgres => value.to_string(),
        KeyValue::Bool(value) => u8::from(*value).to_string(),
    }
}

/// What is after a key: `a > 1 OR (a = 1 AND b > 2)`, that every engine takes.
fn after(engine: EngineKind, keys: &[String], last: &[KeyValue]) -> String {
    let name = |key: &String| quote_name(engine, key);
    let ways: Vec<_> = (0..keys.len())
        .map(|at| {
            let mut all: Vec<_> = keys[..at]
                .iter()
                .zip(last)
                .map(|(key, value)| format!("{} = {}", name(key), literal(engine, value)))
                .collect();

            all.push(format!(
                "{} > {}",
                name(&keys[at]),
                literal(engine, &last[at])
            ));

            format!("({})", all.join(" AND "))
        })
        .collect();

    ways.join(" OR ")
}

/// The only statement of a query, with no point at its end.
fn only(engine: EngineKind, text: &str) -> Result<String, DbError> {
    let mut statements = script::split(engine, text);

    match (statements.pop(), statements.is_empty()) {
        (Some(statement), true) if risk::classify(engine, &statement.text) == Risk::Read => {
            Ok(statement.text.trim().trim_end_matches(';').trim_end().to_string())
        }
        (Some(_), true) => Err(DbError::new(
            Trouble::Refused,
            "only what reads can be taken to a file",
        )),
        _ => Err(DbError::unsupported(
            "it has to be one statement, and only one, to be taken to a file",
        )),
    }
}

/// Where the rows come from, and what they have to be.
fn origin(engine: EngineKind, source: &Source) -> Result<(String, String), DbError> {
    match source {
        Source::Table { path, condition } => {
            let database = named(path, NodeKind::Database)
                // a namespace is where the session is, and not a part of a name
                .filter(|name| engine != EngineKind::Iris && *name != "main");
            let table = named(path, NodeKind::Table).or_else(|| named(path, NodeKind::View));
            let table = table.ok_or_else(|| DbError::unsupported("it is not a table"))?;
            let name = [database, named(path, NodeKind::Schema), Some(table)]
                .into_iter()
                .flatten()
                .map(|name| quote_name(engine, name))
                .collect::<Vec<_>>()
                .join(".");

            Ok((name, condition.trim().to_string()))
        }
        // with a line of its own: a note at its end takes nothing else with it
        Source::Query { text } => Ok((
            format!("({}\n) {}", only(engine, text)?, quote_name(engine, "q")),
            String::new(),
        )),
    }
}

/// The columns that are asked for: the ones of the file, and the key.
fn asked(engine: EngineKind, spec: &Spec) -> String {
    if spec.columns.is_empty() {
        return "*".into();
    }

    let mut names: Vec<&String> = Vec::new();

    for name in spec
        .columns
        .iter()
        .filter_map(|column| column.from.as_ref())
        .chain(&spec.keys)
    {
        if !names.contains(&name) {
            names.push(name);
        }
    }

    if names.is_empty() {
        return "*".into();
    }

    names
        .into_iter()
        .map(|name| quote_name(engine, name))
        .collect::<Vec<_>>()
        .join(", ")
}

/// The statement that tells the first and the last value of a key.
pub(super) fn ends(engine: EngineKind, spec: &Spec) -> Result<String, DbError> {
    let (origin, condition) = origin(engine, &spec.source)?;
    let key = spec
        .keys
        .first()
        .map(|key| quote_name(engine, key))
        .ok_or_else(|| DbError::settings("there are no stretches without a key"))?;
    let filter = if condition.is_empty() {
        String::new()
    } else {
        format!(" WHERE ({condition}\n)")
    };

    Ok(format!("SELECT MIN({key}), MAX({key}) FROM {origin}{filter}"))
}

/// The statement of the next page.
pub(super) fn page(
    engine: EngineKind,
    spec: &Spec,
    from: &Checkpoint,
    rows: u64,
) -> Result<String, DbError> {
    if spec.strategy == Strategy::Stream {
        if let Source::Query { text } = &spec.source {
            return only(engine, text);
        }
    } else if !has_pages(engine) {
        return Err(DbError::unsupported(
            "this engine gives no pages: it is read in one go",
        ));
    } else if spec.keys.is_empty() {
        return Err(DbError::settings(
            "there are no pages without the columns that give the order",
        ));
    }

    let (origin, condition) = origin(engine, &spec.source)?;
    let columns = asked(engine, spec);
    let mut wheres = Vec::new();

    if !condition.is_empty() {
        wheres.push(format!("({condition}\n)"));
    }
    if spec.strategy == Strategy::Key && !from.last.is_empty() {
        wheres.push(format!("({})", after(engine, &spec.keys, &from.last)));
    }

    if let (Some(stretch), Some(key)) = (spec.stretch, spec.keys.first()) {
        let key = quote_name(engine, key);

        // where it goes on from is after where it begins
        if let Some(from) = stretch.from.filter(|_| from.last.is_empty()) {
            wheres.push(format!("{key} >= {from}"));
        }
        if let Some(below) = stretch.below {
            wheres.push(format!("{key} < {below}"));
        }
    }

    let filter = if wheres.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", wheres.join(" AND "))
    };

    if spec.strategy == Strategy::Stream {
        return Ok(format!("SELECT {columns} FROM {origin}{filter}"));
    }

    let order = spec
        .keys
        .iter()
        .map(|key| quote_name(engine, key))
        .collect::<Vec<_>>()
        .join(", ");
    let skipped = if spec.strategy == Strategy::Offset {
        from.rows
    } else {
        0
    };

    Ok(match (engine, skipped) {
        (EngineKind::SqlServer | EngineKind::Iris, 0) => {
            format!("SELECT TOP {rows} {columns} FROM {origin}{filter} ORDER BY {order}")
        }
        (EngineKind::SqlServer, _) => format!(
            "SELECT {columns} FROM {origin}{filter} ORDER BY {order} \
             OFFSET {skipped} ROWS FETCH NEXT {rows} ROWS ONLY"
        ),
        (EngineKind::Iris, _) => format!(
            "SELECT {columns} FROM (SELECT TOP ALL * FROM {origin}{filter} ORDER BY {order}) \
             WHERE %VID BETWEEN {} AND {}",
            skipped + 1,
            skipped + rows
        ),
        (_, 0) => {
            format!("SELECT {columns} FROM {origin}{filter} ORDER BY {order} LIMIT {rows}")
        }
        _ => format!(
            "SELECT {columns} FROM {origin}{filter} ORDER BY {order} LIMIT {rows} OFFSET {skipped}"
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::super::{Stretch, Writing};
    use super::*;
    use crate::db::Step;

    #[test]
    fn a_stretch_is_asked_for_and_goes_on_from_inside() {
        let spec = Spec {
            keys: vec!["a".into()],
            stretch: Some(Stretch {
                from: Some(-5),
                below: Some(9),
            }),
            ..spec(Strategy::Key)
        };
        let from = Checkpoint {
            last: vec![KeyValue::Number("3".into())],
            ..Checkpoint::default()
        };

        assert_eq!(
            page(EngineKind::Postgres, &spec, &Checkpoint::default(), 5).unwrap(),
            "SELECT * FROM \"s\".\"t\"\"x\" WHERE (z = 1 -- mine\n) AND \"a\" >= -5 AND \"a\" < 9 \
             ORDER BY \"a\" LIMIT 5"
        );
        assert_eq!(
            page(EngineKind::Postgres, &spec, &from, 5).unwrap(),
            "SELECT * FROM \"s\".\"t\"\"x\" WHERE (z = 1 -- mine\n) AND ((\"a\" > 3)) AND \"a\" < 9 \
             ORDER BY \"a\" LIMIT 5"
        );
        assert_eq!(
            ends(EngineKind::SqlServer, &spec).unwrap(),
            "SELECT MIN([a]), MAX([a]) FROM [s].[t\"x] WHERE (z = 1 -- mine\n)"
        );
    }

    fn spec(strategy: Strategy) -> Spec {
        Spec {
            connection: "a".into(),
            database: None,
            source: Source::Table {
                path: vec![
                    Step::new(NodeKind::Schema, "s"),
                    Step::new(NodeKind::Table, "t\"x"),
                ],
                condition: "z = 1 -- mine".into(),
            },
            strategy,
            keys: vec!["a".into(), "b".into()],
            columns: Vec::new(),
            writing: Writing::default(),
            file: String::new(),
            replaces: false,
            page_rows: 0,
            page_seconds: 0,
            retries: 0,
            rest_ms: 0,
            most_rows: 0,
            readers: 0,
            stretch: None,
            estimate: None,
        }
    }

    #[test]
    fn what_is_after_a_key_is_asked_with_the_words_of_each_engine() {
        let from = Checkpoint {
            last: vec![KeyValue::Number("7".into()), KeyValue::Text("O'x".into())],
            rows: 40,
            ..Checkpoint::default()
        };

        assert_eq!(
            page(EngineKind::Postgres, &spec(Strategy::Key), &from, 10).unwrap(),
            "SELECT * FROM \"s\".\"t\"\"x\" WHERE (z = 1 -- mine\n) AND \
             ((\"a\" > 7) OR (\"a\" = 7 AND \"b\" > 'O''x')) ORDER BY \"a\", \"b\" LIMIT 10"
        );
        assert!(
            page(EngineKind::SqlServer, &spec(Strategy::Key), &from, 10)
                .unwrap()
                .starts_with("SELECT TOP 10 * FROM [s].[t\"x]")
        );
        assert!(
            page(EngineKind::SqlServer, &spec(Strategy::Offset), &from, 10)
                .unwrap()
                .ends_with("ORDER BY [a], [b] OFFSET 40 ROWS FETCH NEXT 10 ROWS ONLY")
        );
        assert!(
            page(EngineKind::Iris, &spec(Strategy::Offset), &from, 10)
                .unwrap()
                .ends_with("WHERE %VID BETWEEN 41 AND 50")
        );
        assert!(page(EngineKind::Odbc, &spec(Strategy::Key), &from, 10).is_err());
    }

    #[test]
    fn a_query_is_one_statement_that_reads() {
        let of = |text: &str, strategy| {
            page(
                EngineKind::Postgres,
                &Spec {
                    source: Source::Query { text: text.into() },
                    columns: vec![super::super::ColumnTo {
                        from: Some("c".into()),
                        ..Default::default()
                    }],
                    ..spec(strategy)
                },
                &Checkpoint::default(),
                5,
            )
        };

        assert_eq!(of("select 1 as c;", Strategy::Stream).unwrap(), "select 1 as c");
        assert_eq!(
            of("select 1 as c;", Strategy::Key).unwrap(),
            "SELECT \"c\", \"a\", \"b\" FROM (select 1 as c\n) \"q\" ORDER BY \"a\", \"b\" LIMIT 5"
        );
        assert!(of("delete from t", Strategy::Stream).is_err());
        assert!(of("select 1; select 2", Strategy::Stream).is_err());
    }

    #[test]
    fn a_table_goes_by_its_key_when_it_has_a_good_one() {
        let column = |name: &str, kind: &str, primary_key| ColumnInfo {
            name: name.into(),
            type_name: kind.into(),
            primary_key,
            ..ColumnInfo::default()
        };
        let of = |engine, kind| usual(engine, &[column("id", kind, true), column("b", "text", false)]);

        assert_eq!(
            of(EngineKind::MySql, "bigint"),
            (Strategy::Key, vec!["id".into()])
        );
        for (engine, kind) in [
            (EngineKind::Odbc, "int"),
            (EngineKind::Postgres, "double precision"),
            (EngineKind::MySql, "enum('a','b')"),
        ] {
            assert_eq!(of(engine, kind).0, Strategy::Stream);
        }
        assert_eq!(
            usual(EngineKind::Postgres, &[column("b", "int", false)]).0,
            Strategy::Stream
        );
    }
}
