//! The changes of a person to some rows: with SQLite for real, and with real servers when
//! they are told where those are (`VEKTORA_JDBC_TEST`, as in `jdbc_tests`), by the native
//! way and by the driver of their maker.

use serde_json::{json, Value};

use super::edit::{Edit, Outcome};
use super::edit::ask;
use super::jdbc_tests::{access, open, places, Place};
use super::settings::EngineKind;
use super::value::tests::rows_of;
use super::*;

const HOSTILE: &str = "it's \\ \"ñ\" 😀\n'); DROP TABLE vk_edit; --";

fn block<T>(work: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(async {
        tokio::time::timeout(std::time::Duration::from_secs(90), work)
            .await
            .expect("it takes too long")
    })
}

/// The rows a script gives in an editor of its own.
async fn run(pool: &Pool, editor: &str, script: &str) -> Vec<Vec<Cell>> {
    let events = std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));
    let told = events.clone();

    pool.run(
        "a",
        editor,
        None,
        script,
        RunOptions {
            allowed: Risk::Destroys,
            ..RunOptions::default()
        },
        std::sync::Arc::new(move |event| told.lock().push(event)),
    )
    .await
    .unwrap_or_else(|error| panic!("{script}: {error:?}"));

    let events = events.lock().clone();

    rows_of(&events)
}

fn field(column: &str, kind: &str, value: impl Into<Value>) -> Value {
    json!({ "column": column, "kind": kind, "value": value.into() })
}

/// The changes to the table, as the page sends them.
fn edit(path: &[Step], changes: Value) -> Edit {
    serde_json::from_value(json!({ "path": path, "changes": changes })).unwrap()
}

fn why(outcome: Outcome) -> (Option<usize>, String) {
    match outcome {
        Outcome::Failed { at, error } => (at, error.code.unwrap_or(error.message)),
        Outcome::Saved { .. } => panic!("it was saved"),
    }
}

/// All that is asked of an engine whose rows are changed.
async fn is_edited(pool: &Pool, engine: EngineKind, schema: Option<&str>) {
    let names = if engine == EngineKind::Iris { ("GRP", "ID2", "NOTE", "PRICE", "BORN", "RATE") } else { ("grp", "id2", "note", "price", "born", "rate") };
    let (grp, id2, note, price, born, rate) = names;
    let table = if engine == EngineKind::Iris { "VK_EDIT" } else { "vk_edit" };
    let (text, moment, float) = match engine {
        EngineKind::SqlServer => ("NVARCHAR(200)", "DATETIME", "FLOAT"),
        EngineKind::Postgres => ("VARCHAR(200)", "TIMESTAMPTZ", "DOUBLE PRECISION"),
        EngineKind::MySql => ("VARCHAR(200) CHARACTER SET utf8mb4", "DATETIME(3)", "DOUBLE"),
        EngineKind::Iris => ("VARCHAR(200)", "TIMESTAMP", "DOUBLE"),
        _ => ("VARCHAR(200)", "TIMESTAMP", "REAL"),
    };
    let make = format!(
        "CREATE TABLE vk_edit ({grp} VARCHAR(10) NOT NULL, {id2} INT NOT NULL, {note} {text}, \
         {price} NUMERIC(18,4), {born} {moment}, {rate} {float}, PRIMARY KEY ({grp}, {id2}))"
    );

    // what a test before left; there may be none
    let _ = pool
        .run("a", "m", None, "DROP TABLE vk_edit", RunOptions { allowed: Risk::Destroys, ..RunOptions::default() }, std::sync::Arc::new(|_| ()))
        .await;
    run(pool, "m", &make).await;
    for row in [
        "('a', 1, 'one', 10.5000, '2026-02-01 10:20:30', 0.1)",
        "('a', 2, NULL, NULL, NULL, NULL)",
        "('b', 1, 'three', 12345678901234.5678, '2026-12-31 23:59:59', 2.5)",
    ] {
        run(pool, "m", &format!("INSERT INTO vk_edit VALUES {row}")).await;
    }

    let mut path = Vec::new();

    if let Some(schema) = schema {
        path.push(Step::new(NodeKind::Schema, schema));
    }
    path.push(Step::new(NodeKind::Table, table));

    let all = format!("SELECT * FROM vk_edit ORDER BY {grp}, {id2}");
    let read = || run(pool, "r", &all);
    let key = |of: &str, id: i64| json!([field(grp, "text", of), field(id2, "number", id)]);
    let save = async |changes: Value| {
        pool.edit("a", "e", None, &edit(&path, changes)).await.unwrap()
    };
    let first = read().await;
    let seen = |row: &[Cell], column: usize| serde_json::to_value(&row[column]).unwrap();

    println!("  {first:?}");
    assert_eq!(first.len(), 3);

    // what is on show is told as it came: a number with its decimals, a date and a float
    let before = |row: &[Cell]| {
        json!([
            field(note, "text", seen(row, 2)),
            field(price, "number", seen(row, 3)),
            field(born, "date", seen(row, 4)),
            field(rate, "number", seen(row, 5)),
        ])
    };
    let done = save(json!([
        { "type": "insert", "values": [field(grp, "text", "c"), field(id2, "number", "7"), field(note, "text", "new"), field(born, "date", "2026-02-01")] },
        { "type": "update", "key": key("a", 1), "before": before(&first[0]),
          "after": [field(note, "text", HOSTILE), field(price, "number", "98765432101234.5678"), field(born, "date", "2026-03-04 05:06:07")] },
        { "type": "update", "key": key("a", 2), "before": before(&first[1]), "after": [field(note, "text", "")] },
        { "type": "delete", "key": key("b", 1), "before": before(&first[2]) },
    ]))
    .await;

    assert_eq!(done, Outcome::Saved { rows: 4 }, "{engine:?}");

    let second = read().await;

    println!("  {second:?}");
    assert_eq!(second.len(), 3);
    assert_eq!(second[0][2], Cell::Text(HOSTILE.into()), "{engine:?}");
    if engine != EngineKind::Sqlite {
        // SQLite has no such numbers: it keeps them as a float
        assert_eq!(second[0][3], Cell::Text("98765432101234.5678".into()));
    }
    let written = |cell: &Cell| serde_json::to_value(cell).unwrap().as_str().unwrap().to_string();
    assert!(written(&second[0][4]).starts_with("2026-03-04"), "{engine:?}: {second:?}");
    // the first of February, and not the second of January
    assert!(written(&second[2][4]).starts_with("2026-02-01"), "{engine:?}: {second:?}");
    assert_eq!(second[1][2], Cell::Text(String::new()), "an empty text is not nothing");

    // somebody changed the last one: the ones before it are taken back
    run(pool, "other", &format!("UPDATE vk_edit SET {note} = 'theirs' WHERE {grp} = 'c'")).await;

    let update = |of: &str, id: i64, was: Value, is: Value| {
        json!({ "type": "update", "key": key(of, id), "before": [field(note, "text", was)], "after": [field(note, "text", is)] })
    };
    let undone = save(json!([
        { "type": "delete", "key": key("a", 2), "before": [] },
        update("a", 1, HOSTILE.into(), "mine".into()),
        update("c", 7, "new".into(), "mine".into()),
    ]))
    .await;

    assert_eq!(why(undone), (Some(2), "rowChanged".into()), "{engine:?}");

    // a row that is gone, and one the server does not take
    let gone = save(json!([update("a", 1, HOSTILE.into(), "mine".into()), update("z", 1, "x".into(), "y".into())])).await;

    assert_eq!(why(gone), (Some(1), "rowNotOne".into()), "{engine:?}");

    let twice = save(json!([
        update("a", 1, HOSTILE.into(), "mine".into()),
        { "type": "insert", "values": [field(grp, "text", "c"), field(id2, "number", 7)] },
    ]))
    .await;

    println!("  {twice:?}");
    assert_eq!(why(twice).0, Some(1), "{engine:?}");

    if engine != EngineKind::Sqlite {
        // it does not fit: it is not cut to fit
        let long = save(json!([update("a", 1, HOSTILE.into(), "x".repeat(300).into())])).await;

        println!("  {long:?}");
        assert_eq!(why(long).0, Some(0), "{engine:?}");
    }

    let third = read().await;

    assert_eq!(third[..2], second[..2], "{engine:?}: it was not taken back");
    assert_eq!(third[2][2], Cell::Text("theirs".into()));

    // the same value again is a change that changes nothing, and part of a key is not one
    let same = save(json!([update("c", 7, "theirs".into(), "theirs".into())])).await;

    assert_eq!(same, Outcome::Saved { rows: 1 }, "{engine:?}");

    let part = save(json!([{ "type": "delete", "key": [field(grp, "text", "a")], "before": [] }])).await;

    assert_eq!(why(part), (Some(0), "rowNotOne".into()), "{engine:?}");
    assert_eq!(read().await.len(), 3);

    // the key itself, and a transaction of the editor stays where it was
    let moved = save(json!([{ "type": "update", "key": key("c", 7), "before": [], "after": [field(id2, "number", 8)] }])).await;

    assert_eq!(moved, Outcome::Saved { rows: 1 }, "{engine:?}");
    assert_eq!(read().await[2][1], Cell::Int(8));
    run(pool, "m", "DROP TABLE vk_edit").await;
}

/// The row that was read is not changed by others until the change is over.
async fn is_held(place: &Place, is_by_jdbc: bool) {
    let engine = place.engine;
    let key: Vec<super::edit::Field> =
        serde_json::from_value(json!([field("id", "number", 1)])).unwrap();
    let read = super::edit::reading(engine, "vk_held", &key, &[])
        .unwrap()
        .replace("\"id\"", "id");
    let holds = open(place, is_by_jdbc, false).await;
    let waits = open(place, is_by_jdbc, false).await;
    let _ = ask(holds.as_ref(), "DROP TABLE vk_held").await;

    for text in [
        "CREATE TABLE vk_held (id INT NOT NULL PRIMARY KEY, note VARCHAR(20))",
        "INSERT INTO vk_held VALUES (1, 'x')",
        match engine {
            EngineKind::SqlServer => "BEGIN TRANSACTION",
            EngineKind::Postgres => "BEGIN",
            _ => "START TRANSACTION",
        },
        &read,
    ] {
        ask(holds.as_ref(), text).await.unwrap_or_else(|error| panic!("{text}: {error:?}"));
    }

    let late = ask(waits.as_ref(), "UPDATE vk_held SET note = 'late' WHERE id = 1");
    let late = tokio::time::timeout(std::time::Duration::from_secs(3), late).await;

    println!("  held: {late:?}");
    ask(holds.as_ref(), "ROLLBACK").await.unwrap();
    // what waited is let go before the table is
    waits.cancel().await;
    waits.close().await;
    drop(waits);
    let dropped = tokio::time::timeout(
        std::time::Duration::from_secs(10),
        ask(holds.as_ref(), "DROP TABLE vk_held"),
    )
    .await;
    println!("  dropped: {}", dropped.is_ok());
    holds.close().await;
    assert!(!matches!(late, Ok(Ok(_))), "{engine:?} by jdbc {is_by_jdbc}: nobody held the row");
}

fn sqlite(read_only: bool) -> (tempfile::TempDir, Pool) {
    let dir = tempfile::TempDir::new().unwrap();
    let file = dir.path().join("a.db");

    rusqlite::Connection::open(&file)
        .unwrap()
        .execute_batch("CREATE TABLE t (id INTEGER PRIMARY KEY, b BLOB); INSERT INTO t VALUES (1, x'00');")
        .unwrap();

    let connection = Connection {
        engine: EngineKind::Sqlite,
        file: file.display().to_string(),
        read_only,
        ..Connection::default()
    };
    let pool = Pool::new(move |_| {
        Ok(Access {
            connection: connection.clone(),
            password: Password::default(),
            network: std::sync::Arc::default(),
            times: Times::default(),
            jdbc: None,
        })
    });

    (dir, pool)
}

#[test]
fn the_rows_of_sqlite_are_changed_all_or_none() {
    let (_dir, pool) = sqlite(false);

    block(is_edited(&pool, EngineKind::Sqlite, None));
}

#[test]
fn a_connection_that_only_reads_has_no_row_changed() {
    let (_dir, pool) = sqlite(true);
    let changes = edit(
        &[Step::new(NodeKind::Table, "t")],
        json!([{ "type": "delete", "key": [field("id", "number", 1)], "before": [] }]),
    );

    block(async {
        let error = pool.edit("a", "e", None, &changes).await.unwrap_err();

        assert_eq!(error.kind, Trouble::Refused);
        assert_eq!(run(&pool, "r", "SELECT id FROM t").await.len(), 1);
    });
}

#[test]
fn who_waits_for_a_row_of_another_changes_nothing() {
    let (_dir, pool) = sqlite(false);
    let changes = edit(
        &[Step::new(NodeKind::Table, "t")],
        json!([{ "type": "delete", "key": [field("id", "number", 1)], "before": [] }]),
    );

    block(async {
        run(&pool, "other", "BEGIN IMMEDIATE; UPDATE t SET b = NULL").await;

        let (_, told) = why(pool.edit("a", "e", None, &changes).await.unwrap());

        println!("{told}");
        run(&pool, "other", "ROLLBACK").await;
        assert_eq!(run(&pool, "r", "SELECT id FROM t").await.len(), 1);
        // and it does once the other is over
        assert_eq!(
            pool.edit("a", "e", None, &changes).await.unwrap(),
            Outcome::Saved { rows: 1 }
        );
    });
}

/// IRIS holds no row that is read: what it had goes in the change itself.
/// `VEKTORA_JDBC_TEST=… cargo test --lib a_change_of_iris -- --ignored --nocapture`
#[test]
#[ignore = "it needs servers"]
fn a_change_of_iris_has_what_the_row_had() {
    for place in places().iter().filter(|place| place.engine == EngineKind::Iris) {
        block(async {
            let session = open(place, true, false).await;
            let ask = |text: String| {
                let session = session.as_ref();

                async move { ask(session, &text).await.unwrap_or_else(|error| panic!("{text}: {error:?}")) }
            };
            let long = format!("{HOSTILE}{}", "y".repeat(5000));

            let _ = super::edit::ask(session.as_ref(), "DROP TABLE vk_still").await;
            ask("CREATE TABLE vk_still (ID2 INT NOT NULL PRIMARY KEY, NOTE VARCHAR(200), BIG LONGVARCHAR, BORN TIMESTAMP, DAY1 DATE, N INT, OK BIT)".into()).await;
            ask(format!(
                "INSERT INTO vk_still VALUES (1, '{0}', '{1}', '2026-02-01 10:20:30', '2026-02-01', 5, 1)",
                HOSTILE.replace('\'', "''"),
                long.replace('\'', "''")
            ))
            .await;

            let (rows, _) = ask("SELECT NOTE, BIG, BORN, DAY1, N, OK FROM vk_still".into()).await;
            let seen: Vec<Value> = rows[0].iter().map(|cell| serde_json::to_value(cell).unwrap()).collect();
            let fields = [("NOTE", "text"), ("BIG", "text"), ("BORN", "date"), ("DAY1", "date"), ("N", "number"), ("OK", "bool")];
            let change = |before: &[Value], note: &str| {
                let before: Vec<Value> = fields.iter().zip(before).map(|((name, kind), value)| field(name, kind, value.clone())).collect();
                let change = serde_json::from_value(json!({
                    "type": "update", "key": [field("ID2", "number", 1)], "before": before,
                    "after": [field("NOTE", "text", note)],
                }))
                .unwrap();

                super::edit::statement(EngineKind::Iris, "vk_still", &change).unwrap()
            };

            println!("{}", change(&seen, "z").chars().take(300).collect::<String>());
            for (at, other) in [json!("other"), json!("other"), json!("2026-02-01 10:20:31"), json!("2026-02-02"), json!(6)].into_iter().enumerate() {
                let mut stale = seen.clone();

                stale[at] = other;
                assert_eq!(ask(change(&stale, "z")).await.1.unwrap_or(0), 0, "{:?}", fields[at]);
                stale[at] = Value::Null;
                assert_eq!(ask(change(&stale, "z")).await.1.unwrap_or(0), 0, "{:?}", fields[at]);
            }
            assert_eq!(ask(change(&seen, "z")).await.1, Some(1));
            ask("DROP TABLE vk_still".into()).await;
            session.close().await;
        });
    }
}

/// `VEKTORA_JDBC_TEST=… cargo test --lib a_real_row_is_held -- --ignored --nocapture`
#[test]
#[ignore = "it needs servers"]
fn a_real_row_is_held_while_it_is_changed() {
    let mut wrong = Vec::new();

    for place in places() {
        for is_by_jdbc in [false, true] {
            if matches!(place.engine, EngineKind::Jdbc | EngineKind::Iris) {
                continue;
            }
            println!("== {:?} jdbc: {is_by_jdbc}", place.engine);

            let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                block(is_held(&place, is_by_jdbc));
            }));

            if done.is_err() {
                wrong.push((place.engine, is_by_jdbc));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:?}");
}

/// `VEKTORA_JDBC_TEST=… cargo test --lib real_rows_are_changed -- --ignored --nocapture`
#[test]
#[ignore = "it needs servers"]
fn real_rows_are_changed_all_or_none() {
    for place in places() {
        for is_by_jdbc in [false, true] {
            // its web server has no transactions
            if place.engine == EngineKind::Jdbc || (place.engine == EngineKind::Iris && !is_by_jdbc) {
                continue;
            }
            println!("== {:?} jdbc: {is_by_jdbc}", place.engine);

            let place = place.clone();
            let engine = place.engine;
            let schema = match engine {
                EngineKind::Postgres => Some("public".to_string()),
                EngineKind::SqlServer => Some("dbo".to_string()),
                EngineKind::Iris => Some("SQLUser".to_string()),
                EngineKind::MySql => Some(place.database.clone()),
                _ => None,
            };
            let pool = Pool::new(move |_| Ok(access(&place, is_by_jdbc, false)));

            block(async {
                is_edited(&pool, engine, schema.as_deref()).await;
                if engine == EngineKind::MySql {
                    run(&pool, "m", "DROP TABLE IF EXISTS vk_old; CREATE TABLE vk_old (id INT PRIMARY KEY) ENGINE = MyISAM; INSERT INTO vk_old VALUES (1)").await;

                    let changes = edit(
                        &[Step::new(NodeKind::Table, "vk_old")],
                        json!([{ "type": "delete", "key": [field("id", "number", 1)], "before": [] }]),
                    );

                    assert_eq!(why(pool.edit("a", "e", None, &changes).await.unwrap()).1, "noRollback");
                    run(&pool, "m", "DROP TABLE vk_old").await;
                }
                pool.close_all().await;
            });
        }
    }
}
