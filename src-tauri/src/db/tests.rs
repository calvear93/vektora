//! Whole runs, by the way the app goes: with SQLite for real, and with small servers of this
//! machine that speak as IRIS, Redis and PostgreSQL do.

use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};

use super::value::tests::rows_of;
use super::*;
use crate::config::NetworkConfig;
use crate::http_net::bench::{reply, secure_site, site, Asked, Pki};
use crate::http_net::Network;
use crate::vault::{MemoryStore, Vault};

const SECRET: &str = "s3cret;}+pa ss";

pub(super) fn network() -> Arc<Network> {
    let dir = tempfile::TempDir::new().unwrap();
    let vault = Arc::new(Vault::new(dir.path(), Box::<MemoryStore>::default()));
    let config = NetworkConfig {
        proxy: crate::config::ProxyConfig {
            mode: "none".into(),
            ..Default::default()
        },
        ..NetworkConfig::default()
    };

    Arc::new(Network::new(&config, &vault))
}

/// A pool where every id is the same connection.
fn pool(connection: Connection) -> Pool {
    let network = network();

    Pool::new(move |id| {
        Ok(Access {
            connection: Connection {
                id: id.to_string(),
                ..connection.clone()
            },
            password: Password::new(SECRET),
            network: network.clone(),
            times: Times::default(),
            jdbc: None,
        })
    })
}

fn block<T>(work: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(async {
        tokio::time::timeout(Duration::from_secs(60), work)
            .await
            .expect("it takes too long")
    })
}

/// What a run told, and how it ended.
async fn run_with(
    pool: &Pool,
    editor: &str,
    script: &str,
    options: RunOptions,
) -> (Vec<Event>, Result<(), DbError>) {
    run_in(pool, editor, None, script, options).await
}

/// The same, in a database that is not the one of the connection.
async fn run_in(
    pool: &Pool,
    editor: &str,
    database: Option<&str>,
    script: &str,
    options: RunOptions,
) -> (Vec<Event>, Result<(), DbError>) {
    let events = Arc::new(Mutex::new(Vec::new()));
    let told = events.clone();
    let result = pool
        .run(
            "a",
            editor,
            database,
            script,
            options,
            Arc::new(move |event| told.lock().push(event)),
        )
        .await;
    let events = events.lock().clone();

    (events, result)
}

async fn run(pool: &Pool, editor: &str, script: &str) -> (Vec<Event>, Result<(), DbError>) {
    run_with(pool, editor, script, RunOptions::default()).await
}

fn text(value: &str) -> Cell {
    Cell::Text(value.into())
}

/// A file with two tables, a view and some rows, and the pool that opens it.
fn sqlite(read_only: bool) -> (tempfile::TempDir, Pool) {
    let dir = tempfile::TempDir::new().unwrap();
    let file = dir.path().join("a b.db");
    let conn = rusqlite::Connection::open(&file).unwrap();

    conn.execute_batch(
        "CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT NOT NULL, born DATE DEFAULT 'x');
         CREATE TABLE pets (id INTEGER PRIMARY KEY, owner INTEGER REFERENCES people (id), ok BOOL);
         CREATE UNIQUE INDEX pets_owner ON pets (owner, id);
         CREATE VIEW names AS SELECT name FROM people;
         INSERT INTO people (name) VALUES ('Ana'), ('Ñu');
         INSERT INTO pets VALUES (1, 1, 1), (9007199254740993, 2, 0);",
    )
    .unwrap();

    let pool = pool(Connection {
        engine: EngineKind::Sqlite,
        file: file.display().to_string(),
        read_only,
        ..Connection::default()
    });

    (dir, pool)
}

#[test]
fn a_script_gives_its_results_in_order() {
    let (_dir, pool) = sqlite(true);

    block(async {
        let (events, result) = run(
            &pool,
            "e",
            "SELECT id, name FROM people ORDER BY id; -- two\nSELECT id, ok, x'00ff', 1.5, NULL FROM pets ORDER BY id;",
        )
        .await;

        result.unwrap();
        assert_eq!(
            rows_of(&events),
            [
                vec![Cell::Int(1), text("Ana")],
                vec![Cell::Int(2), text("Ñu")],
                vec![
                    Cell::Int(1),
                    Cell::Bool(true),
                    Cell::Binary {
                        hex: "00ff".into(),
                        size: 2
                    },
                    Cell::Float(1.5),
                    Cell::Null
                ],
                vec![
                    text("9007199254740993"),
                    Cell::Bool(false),
                    Cell::Binary {
                        hex: "00ff".into(),
                        size: 2
                    },
                    Cell::Float(1.5),
                    Cell::Null
                ],
            ]
        );

        let names: Vec<&str> = events
            .iter()
            .map(|event| match event {
                Event::Started { .. } => "started",
                Event::Columns { .. } => "columns",
                Event::Rows { .. } => "rows",
                Event::ResultEnd { .. } => "end",
                Event::Done { .. } => "done",
                Event::Notice { .. } => "notice",
                Event::Failed { .. } => "failed",
            })
            .collect();

        assert_eq!(
            names,
            ["started", "columns", "rows", "end", "done"].repeat(2)
        );
        assert!(matches!(
            &events[1],
            Event::Columns { columns, .. } if columns[0].kind == ValueKind::Number
                && columns[1].type_name == "text"
        ));
    });
}

#[test]
fn a_connection_that_only_reads_runs_nothing_of_a_script_that_writes() {
    let (_dir, pool) = sqlite(true);

    block(async {
        for script in [
            "SELECT 1;\nINSERT INTO people (name) VALUES ('x')",
            "DROP TABLE people",
            "WITH x AS (SELECT 1) DELETE FROM people",
            "PRAGMA query_only = off",
            "ATTACH 'other.db' AS other",
            "CREATE TEMP TABLE t (a)",
            "VACUUM INTO 'copy.db'",
        ] {
            let (events, result) = run_with(
                &pool,
                "e",
                script,
                RunOptions {
                    // it opens nothing here
                    allowed: Risk::Destroys,
                    ..RunOptions::default()
                },
            )
            .await;

            assert_eq!(result.unwrap_err().kind, Trouble::Refused, "{script}");
            assert!(
                matches!(events.as_slice(), [Event::Failed { .. }]),
                "{script}: {events:?}"
            );
        }

        let (events, _) = run(&pool, "e", "SELECT 1;\nDELETE FROM people").await;

        assert!(matches!(
            &events[0],
            Event::Failed { statement: 1, error, .. }
                if error.position == Some(Position { line: 2, column: 1 })
        ));
    });
}

#[test]
fn sqlite_refuses_to_write_even_when_nobody_looked() {
    let (_dir, pool) = sqlite(true);

    block(async {
        let access = pool.access("a").unwrap();
        let session = session::open(&session::Opening {
            connection: access.connection,
            password: access.password,
            network: access.network,
            jdbc: None,
        })
        .await
        .unwrap();
        let (output, _) = value::tests::kept(Limits::default());

        for text in [
            "INSERT INTO people (name) VALUES ('x')",
            "CREATE TABLE x (a)",
            "PRAGMA user_version = 5",
            "SELECT 1; DELETE FROM people",
        ] {
            let statement = Statement {
                text: text.into(),
                ..split(EngineKind::Sqlite, "SELECT 1").remove(0)
            };

            assert!(
                session.run(&statement, Risk::Read, &output).await.is_err(),
                "{text}"
            );
        }
    });
}

#[test]
fn what_an_editor_has_stays_with_it() {
    let (_dir, pool) = sqlite(false);

    block(async {
        run(&pool, "one", "CREATE TEMP TABLE t (a); INSERT INTO t VALUES (1), (2)")
            .await
            .1
            .unwrap();

        let (events, result) = run(&pool, "one", "SELECT count(*) FROM t").await;

        result.unwrap();
        assert_eq!(rows_of(&events), [[Cell::Int(2)]]);
        assert!(run(&pool, "two", "SELECT * FROM t").await.1.is_err());

        // a transaction as well
        run(&pool, "one", "BEGIN; UPDATE people SET name = 'z' WHERE id = 1")
            .await
            .1
            .unwrap();
        let (events, _) = run(&pool, "two", "SELECT name FROM people WHERE id = 1").await;

        assert_eq!(rows_of(&events), [[text("Ana")]]);
        run(&pool, "one", "COMMIT").await.1.unwrap();

        let (events, _) = run(&pool, "two", "SELECT name FROM people WHERE id = 1").await;

        assert_eq!(rows_of(&events), [[text("z")]]);

        // and it goes with its session
        pool.close_editor("a", "one").await;
        assert!(run(&pool, "one", "SELECT * FROM t").await.1.is_err());
    });
}

#[test]
fn what_nobody_uses_is_closed() {
    let (_dir, pool) = sqlite(false);
    let (none, long) = (Duration::ZERO, Duration::from_secs(3600));

    block(async {
        run(&pool, "e", "CREATE TEMP TABLE t (a)").await.1.unwrap();
        pool.close_idle(none, long).await;
        run(&pool, "e", "SELECT * FROM t").await.1.unwrap();
        pool.close_idle(none, none).await;
        assert!(run(&pool, "e", "SELECT * FROM t").await.1.is_err());
    });
}

#[test]
fn an_editor_is_told_its_session_was_closed_under_it() {
    let (_dir, pool) = sqlite(false);
    let none = Duration::ZERO;
    let is_told = |events: &[Event]| {
        events
            .iter()
            .any(|event| matches!(event, Event::Notice { text, .. } if text.contains("lost")))
    };

    block(async {
        // left alone for too long, with a transaction open: its COMMIT is of another one
        run(&pool, "e", "BEGIN").await.1.unwrap();
        pool.close_idle(none, none).await;

        let (events, _) = run(&pool, "e", "SELECT 1").await;

        assert!(is_told(&events), "{events:?}");
        // told once
        assert!(!is_told(&run(&pool, "e", "SELECT 1").await.0));

        // the connection is closed by the person, and the editor goes on
        pool.close("a").await;
        assert!(is_told(&run(&pool, "e", "SELECT 1").await.0));

        // an editor that was closed is no one to tell, and neither is a new one
        pool.close_editor("a", "e").await;
        assert!(!is_told(&run(&pool, "e", "SELECT 1").await.0));
        assert!(!is_told(&run(&pool, "other", "SELECT 1").await.0));
    });
}

#[test]
fn a_write_tells_how_many_and_the_worst_waits_for_a_yes() {
    let (_dir, pool) = sqlite(false);

    block(async {
        let (events, result) = run(&pool, "e", "INSERT INTO people (name) VALUES ('x'), ('y')").await;

        result.unwrap();
        assert!(matches!(
            events.last(),
            Some(Event::Done { affected: Some(2), .. })
        ));

        let (_, result) = run(&pool, "e", "SELECT 1; DELETE FROM people").await;
        let error = result.unwrap_err();

        assert_eq!(error.kind, Trouble::Refused);
        assert_eq!(error.code.as_deref(), Some("toConfirm"));

        let options = RunOptions {
            allowed: Risk::WriteWithoutCondition,
            ..RunOptions::default()
        };

        run_with(&pool, "e", "DELETE FROM pets; DELETE FROM people", options)
            .await
            .1
            .unwrap();

        let (events, _) = run(&pool, "e", "SELECT count(*) FROM people").await;

        assert_eq!(rows_of(&events), [[Cell::Int(0)]]);
    });
}

const MANY: &str = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n";

#[test]
fn a_result_is_cut_where_it_was_told() {
    let (_dir, pool) = sqlite(true);

    block(async {
        let (events, result) = run(&pool, "e", &format!("{MANY}) SELECT i FROM n")).await;

        result.unwrap();
        assert_eq!(rows_of(&events).len(), 1000);
        assert!(events.iter().any(|event| matches!(
            event,
            Event::ResultEnd { rows: 1000, truncated: Some(Truncated::Rows), .. }
        )));
        assert!(
            events
                .iter()
                .filter(|event| matches!(event, Event::Rows { .. }))
                .count()
                >= 5
        );

        let options = RunOptions {
            limits: Limits {
                max_rows: 100,
                max_bytes: 5000,
                max_cell: 1000,
                ..Limits::default()
            },
            ..RunOptions::default()
        };
        let (events, result) = run_with(
            &pool,
            "e",
            &format!("{MANY}) SELECT printf('%.*c', 2000, 'x') FROM n"),
            options,
        )
        .await;

        result.unwrap();

        let rows = rows_of(&events);

        assert_eq!(rows.len(), 4);
        assert!(matches!(&rows[0][0], Cell::Cut { text, size: 2000 } if text.len() == 1000));
        assert!(events.iter().any(|event| matches!(
            event,
            Event::ResultEnd { truncated: Some(Truncated::Bytes), .. }
        )));
    });
}

#[test]
fn what_takes_long_is_stopped() {
    let (_dir, pool) = sqlite(true);
    let endless = format!("{MANY}) SELECT count(*) FROM n");

    block(async {
        let begun = Instant::now();
        let options = RunOptions {
            timeout_ms: 300,
            ..RunOptions::default()
        };
        let (_, result) = run_with(&pool, "e", &endless, options).await;

        assert_eq!(result.unwrap_err().kind, Trouble::TimedOut);

        let other = pool.clone();
        let going = tokio::spawn(async move {
            run(&other, "e", &format!("{MANY}) SELECT count(*) FROM n; SELECT 1")).await
        });

        while !pool.cancel("a", Some("e")) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }

        let (events, result) = going.await.unwrap();

        assert_eq!(result.unwrap_err().kind, Trouble::Cancelled);
        assert!(!events
            .iter()
            .any(|event| matches!(event, Event::Started { statement: 1, .. })));
        assert!(begun.elapsed() < Duration::from_secs(20));

        // and the session is as good as before
        assert!(!pool.cancel("a", Some("e")));
        run(&pool, "e", "SELECT 1").await.1.unwrap();
    });
}

#[test]
fn an_editor_does_one_thing_at_a_time() {
    let (_dir, pool) = sqlite(true);

    block(async {
        let other = pool.clone();
        let going = tokio::spawn(async move {
            run(&other, "e", &format!("{MANY}) SELECT count(*) FROM n")).await
        });

        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(
            run(&pool, "e", "SELECT 1").await.1.unwrap_err().kind,
            Trouble::Busy
        );
        // the others go on
        run(&pool, "f", "SELECT 1").await.1.unwrap();
        pool.close_all().await;
        assert_eq!(
            going.await.unwrap().1.unwrap_err().kind,
            Trouble::Cancelled
        );
    });
}

#[test]
fn an_error_is_told_where_it_is_in_the_script() {
    let (_dir, pool) = sqlite(true);

    block(async {
        let script = "SELECT 1;\n\n  SELECT name,\n nope FROM people; SELECT 2";
        let (events, result) = run(&pool, "e", script).await;
        let error = result.unwrap_err();

        assert_eq!(error.position, Some(Position { line: 4, column: 2 }));
        assert!(error.message.contains("nope"));
        assert_eq!(rows_of(&events), [[Cell::Int(1)]]);

        let options = RunOptions {
            continue_on_error: true,
            ..RunOptions::default()
        };
        let (events, result) = run_with(&pool, "e", script, options).await;

        assert!(result.is_err());
        assert_eq!(rows_of(&events), [[Cell::Int(1)], [Cell::Int(2)]]);
    });
}

#[test]
fn a_file_is_a_tree() {
    let (_dir, pool) = sqlite(true);
    let step = Step::new;

    block(async {
        let info = pool.connect("a").await.unwrap();

        assert!(info.server.starts_with("SQLite 3"), "{info:?}");

        let root = pool.children("a", &[]).await.unwrap();

        assert_eq!(root[0].name, "main");

        let main = step(NodeKind::Database, "main");
        let tables = pool.children("a", std::slice::from_ref(&main)).await.unwrap();

        assert_eq!(
            tables
                .iter()
                .map(|node| (node.kind, node.name.as_str()))
                .collect::<Vec<_>>(),
            [
                (NodeKind::Table, "people"),
                (NodeKind::Table, "pets"),
                (NodeKind::View, "names")
            ]
        );

        let path = [main.clone(), step(NodeKind::Table, "pets")];
        let nodes = pool.children("a", &path).await.unwrap();
        let owner = nodes[1].column.as_ref().unwrap();

        assert_eq!(owner.name, "owner");
        assert_eq!(owner.type_name, "INTEGER");
        assert_eq!(owner.foreign_key.as_deref(), Some("people.id"));
        assert!(owner.nullable && !owner.primary_key);
        assert!(nodes[0].column.as_ref().unwrap().primary_key);
        assert_eq!(
            nodes
                .iter()
                .filter(|node| node.kind == NodeKind::Index)
                .map(|node| (node.name.as_str(), node.detail.as_str()))
                .collect::<Vec<_>>(),
            [("pets_owner", "unique (owner, id)")]
        );

        let ddl = pool.ddl("a", &path).await.unwrap();

        assert!(ddl.starts_with("CREATE TABLE pets"), "{ddl}");
        assert!(ddl.contains("CREATE UNIQUE INDEX pets_owner"), "{ddl}");

        let columns = pool.columns_for_completion("a", &[main]).await.unwrap();

        assert_eq!(
            columns
                .iter()
                .map(|table| (table.table.as_str(), table.columns.len()))
                .collect::<Vec<_>>(),
            [("names", 1), ("people", 3), ("pets", 3)]
        );
        assert_eq!(columns[1].columns[2].default.as_deref(), Some("'x'"));

        let drawn = pool
            .blueprint("a", &[step(NodeKind::Database, "main")])
            .await
            .unwrap();
        let index = drawn
            .indexes
            .iter()
            .find(|index| index.name == "pets_owner")
            .unwrap();

        assert!(index.is_unique && !index.is_primary);
        assert_eq!(
            index.columns.iter().map(|one| one.text.as_str()).collect::<Vec<_>>(),
            ["owner", "id"]
        );
        assert_eq!(drawn.keys.len(), 1);
        assert_eq!(
            (&*drawn.keys[0].table, &*drawn.keys[0].to_table),
            ("pets", "people")
        );
        assert_eq!(drawn.keys[0].columns, ["owner"]);
        assert_eq!(drawn.routines[0].kind, "view");
        assert_eq!(drawn.routines[0].name, "names");
        assert!(drawn.routines[0].body.as_deref().unwrap().starts_with("CREATE VIEW"));
        assert!(drawn.missing.is_empty(), "{:?}", drawn.missing);
    });
}

#[test]
fn a_file_that_is_not_there_is_not_made() {
    let dir = tempfile::TempDir::new().unwrap();
    let file = dir.path().join("no.db");
    let pool = pool(Connection {
        engine: EngineKind::Sqlite,
        file: file.display().to_string(),
        read_only: false,
        ..Connection::default()
    });

    block(async {
        assert_eq!(
            pool.connect("a").await.unwrap_err().kind,
            Trouble::Connect
        );
        assert!(!file.exists());
        std::fs::write(&file, "this is only a text, and long enough to be read as a page")
            .unwrap();
        assert!(pool.connect("a").await.is_err());
    });
}

#[test]
fn a_password_is_in_nothing_that_is_told() {
    let access = Access {
        connection: Connection {
            user: "me".into(),
            odbc: format!("Driver=x;PWD={SECRET}"),
            ..Connection::default()
        },
        password: Password::new(SECRET),
        network: network(),
        times: Times::default(),
        jdbc: None,
    };

    assert!(!format!("{access:?} {:?}", access.password).contains("s3cret"));
}

/// What a small server answers with, and the cookie of a session.
fn said(status: &str, body: &str) -> String {
    reply(status, &[("set-cookie", "CSPSESSIONID=abc; path=/")], body)
}

/// An answer of the API of IRIS with some rows, or what they are for others.
fn content(rows: &str) -> String {
    said(
        "200 OK",
        &format!(
            r#"{{"status":{{"errors":[],"summary":""}},"console":[],"result":{{"content":{rows}}}}}"#
        ),
    )
}

fn iris(port: u16) -> Connection {
    Connection {
        engine: EngineKind::Iris,
        host: "127.0.0.1".into(),
        port,
        database: "%SYS".into(),
        user: "_SYSTEM".into(),
        tls: TlsMode::Off,
        url_prefix: "/one/".into(),
        ..Connection::default()
    }
}

#[test]
fn iris_is_asked_by_its_api() {
    block(async {
        let (port, seen) = site(|asked| {
            let body = asked.body.as_str();

            if asked.head.starts_with("GET") {
                content(r#"{"version":"IRIS 2025.1","namespaces":["USER","%SYS","APP"]}"#)
            } else if body.contains("SCHEMATA") {
                content(r#"[{"c1":"schema","c2":"%Library"},{"c1":"schema","c2":"Ward"}]"#)
            } else if body.contains("nope") {
                said(
                    "200 OK",
                    &format!(
                        r#"{{"status":{{"errors":[{{"code":5540,"error":"ERROR #5540: SQLCODE: -30 Message: Table 'nope' not found for _SYSTEM:{SECRET}"}}],"summary":"x"}},"console":[],"result":{{}}}}"#
                    ),
                )
            } else {
                content(r#"[{"Z":1,"A":"Ñu","M":1234567890123456789},{"Z":2,"A":null,"M":2}]"#)
            }
        });
        let pool = pool(iris(port));

        assert_eq!(pool.connect("a").await.unwrap().server, "IRIS 2025.1");

        let root = pool.children("a", &[]).await.unwrap();

        assert_eq!(
            root.iter().map(|node| node.name.as_str()).collect::<Vec<_>>(),
            ["APP", "USER", "%SYS"]
        );

        let schemas = pool
            .children("a", &[Step::new(NodeKind::Database, "APP")])
            .await
            .unwrap();

        assert_eq!(schemas[0].name, "Ward");
        assert_eq!(schemas[0].kind, NodeKind::Schema);

        let (events, result) = run(&pool, "e", "SELECT Z, A, M FROM Ward.Bed").await;

        result.unwrap();
        assert_eq!(
            rows_of(&events),
            [
                vec![Cell::Int(1), text("Ñu"), text("1234567890123456789")],
                vec![Cell::Int(2), Cell::Null, Cell::Int(2)]
            ]
        );
        assert!(matches!(
            &events[1],
            Event::Columns { columns, .. }
                if columns.iter().map(|column| column.name.as_str()).eq(["Z", "A", "M"])
        ));

        // a write is not sent
        let count = seen.lock().len();

        for script in ["UPDATE Ward.Bed SET A = 1 WHERE Z = 1", "CALL Ward.Go()"] {
            assert_eq!(
                run(&pool, "e", script).await.1.unwrap_err().kind,
                Trouble::Refused
            );
        }
        assert_eq!(seen.lock().len(), count);

        // what it says of the password is not told
        let error = run(&pool, "e", "SELECT * FROM nope").await.1.unwrap_err();

        assert_eq!(error.code.as_deref(), Some("-30"));
        assert!(error.message.contains("[password]"), "{error}");
        assert!(!format!("{error:?}").contains("s3cret"), "{error:?}");

        let seen = seen.lock();
        let Asked { head, body } = seen
            .iter()
            .find(|asked| asked.body.contains("Ward.Bed"))
            .unwrap();

        assert!(head.starts_with("POST /one/api/atelier/v1/%25SYS/action/query HTTP/1.1"));
        assert!(head.to_ascii_lowercase().contains("authorization: basic "));
        assert!(body.contains("SELECT TOP 1001 Z, A, M"), "{body}");
        // the first one of a session has none, and then it stays the same
        assert!(seen
            .iter()
            .any(|asked| asked.header("cookie") == Some("CSPSESSIONID=abc")));
    });
}

#[test]
fn an_editor_runs_in_the_database_it_was_opened_for() {
    block(async {
        let (port, seen) = site(|asked| {
            if asked.head.starts_with("GET") {
                content(r#"{"version":"IRIS 2025.1","namespaces":["USER","%SYS","APP"]}"#)
            } else {
                content(r#"[{"Z":1}]"#)
            }
        });
        let pool = pool(iris(port));
        let asked_of = |word: &str| {
            seen.lock()
                .iter()
                .find(|asked| asked.body.contains(word))
                .map(|asked| asked.head.lines().next().unwrap_or_default().to_string())
                .unwrap_or_default()
        };
        let options = RunOptions::default();

        // the one chosen in the tree, and not the one of the connection
        let (events, result) = run_in(&pool, "e", Some("APP"), "SELECT first", options).await;

        result.unwrap();
        assert!(asked_of("first").contains("/v1/APP/action/query"));
        assert!(!events.iter().any(|event| matches!(event, Event::Notice { .. })));

        // an editor with none stays in the one of the connection
        run(&pool, "other", "SELECT plain").await.1.unwrap();
        assert!(asked_of("plain").contains("/v1/%25SYS/action/query"));

        // nothing said is nothing chosen
        run_in(&pool, "blank", Some(" "), "SELECT blank", options).await.1.unwrap();
        assert!(asked_of("blank").contains("/v1/%25SYS/action/query"));

        // another one for the same editor is another session, and it is told
        let (events, result) = run_in(&pool, "e", Some("USER"), "SELECT second", options).await;

        result.unwrap();
        assert!(asked_of("second").contains("/v1/USER/action/query"));
        assert!(events.iter().any(|event| matches!(event, Event::Notice { .. })));
    });
}

#[test]
fn iris_says_who_may_not_come_in() {
    block(async {
        let (port, _) = site(|_| said("401 Unauthorized", ""));
        let error = pool(iris(port)).connect("a").await.unwrap_err();

        assert_eq!(error.kind, Trouble::Connect);
        assert_eq!(error.code.as_deref(), Some("401"));

        let (port, _) = site(|_| said("404 Not Found", "<html>"));

        assert_eq!(
            pool(iris(port)).connect("a").await.unwrap_err().kind,
            Trouble::Connect
        );
    });
}

#[test]
fn iris_says_which_port_it_is_reached_by() {
    block(async {
        // the superserver: it takes what it is sent, and hangs up
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();

        tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let mut heard = [0; 64];
                let _ = stream.read(&mut heard).await;
            }
        });

        let error = pool(iris(port)).connect("a").await.unwrap_err();

        assert_eq!(error.kind, Trouble::Connect);
        assert!(error.message.contains("does not answer as a web server"), "{error}");
        assert!(error.hint.as_deref().unwrap().contains("52773"), "{error:?}");

        // a web server that only answers with encryption
        let (port, _) = site(|_| {
            reply(
                "301 Moved Permanently",
                &[("location", "https://iris.example/api/atelier/")],
                "",
            )
        });
        let error = pool(iris(port)).connect("a").await.unwrap_err();

        assert_eq!(error.code.as_deref(), Some("301"));
        assert!(error.message.contains("https://iris.example/"), "{error}");
        assert!(error.hint.as_deref().unwrap().contains("443"), "{error:?}");

        // encryption asked of a port that has none
        let (port, _) = site(|_| said("200 OK", ""));
        let error = pool(Connection {
            tls: TlsMode::Insecure,
            ..iris(port)
        })
        .connect("a")
        .await
        .unwrap_err();

        assert!(error.message.contains("TLS"), "{error}");
        assert!(error.hint.as_deref().unwrap().contains("None"), "{error:?}");
    });
}

#[test]
fn a_certificate_nobody_knows_is_only_taken_when_it_is_said_so() {
    block(async {
        let (port, seen) = secure_site(Pki::new().server(&["127.0.0.1"], false), |_| {
            content(r#"{"version":"IRIS","namespaces":[]}"#)
        });
        let with = |tls| {
            pool(Connection {
                tls,
                ..iris(port)
            })
        };
        let error = with(TlsMode::Verify).connect("a").await.unwrap_err();

        assert_eq!(error.kind, Trouble::Connect);
        assert!(error.message.contains("TLS"), "{error}");
        assert!(seen.lock().is_empty());
        assert!(with(TlsMode::Insecure).connect("a").await.is_ok());
    });
}

/// A small Redis: it knows a few commands, and gives the ones it was asked.
async fn small_redis() -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let kept = seen.clone();

    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let kept = kept.clone();

            tokio::spawn(async move {
                let mut stream = BufReader::new(stream);

                loop {
                    let mut line = String::new();

                    if stream.read_line(&mut line).await.unwrap_or(0) == 0 {
                        return;
                    }

                    let count: usize = line.trim()[1..].parse().unwrap();
                    let mut words = Vec::new();

                    for _ in 0..count {
                        line.clear();
                        stream.read_line(&mut line).await.unwrap();

                        let mut word = vec![0; line.trim()[1..].parse::<usize>().unwrap() + 2];

                        stream.read_exact(&mut word).await.unwrap();
                        word.truncate(word.len() - 2);
                        words.push(String::from_utf8(word).unwrap());
                    }

                    let asked = words.join(" ");
                    let answer = match words[0].to_ascii_uppercase().as_str() {
                        "AUTH" | "SELECT" | "SET" => "+OK\r\n".to_string(),
                        "INFO" if words[1] == "server" => {
                            "$19\r\nredis_version:7.4.1\r\n".to_string()
                        }
                        "INFO" => "$19\r\ndb0:keys=3,expires\r\n".to_string(),
                        "SCAN" if words[1] == "0" => {
                            "*2\r\n$2\r\n17\r\n*2\r\n$3\r\na:1\r\n$3\r\na:2\r\n".to_string()
                        }
                        "SCAN" => "*2\r\n$1\r\n0\r\n*2\r\n$1\r\nb\r\n$3\r\na:1\r\n".to_string(),
                        "TYPE" => "+string\r\n".to_string(),
                        "GET" => "$5\r\nhello\r\n".to_string(),
                        "HGETALL" => "*2\r\n$1\r\nx\r\n:5\r\n".to_string(),
                        // it says nothing, as one that waits
                        "XREAD" => String::new(),
                        _ => format!("-ERR unknown command, password {SECRET}\r\n"),
                    };

                    kept.lock().push(asked);
                    stream.write_all(answer.as_bytes()).await.unwrap();
                }
            });
        }
    });

    (port, seen)
}

#[test]
fn redis_is_asked_by_lines() {
    block(async {
        let (port, seen) = small_redis().await;
        let pool = pool(Connection {
            engine: EngineKind::Redis,
            host: "127.0.0.1".into(),
            port,
            database: "3".into(),
            tls: TlsMode::Off,
            ..Connection::default()
        });

        assert_eq!(pool.connect("a").await.unwrap().server, "Redis 7.4.1");
        assert!(seen.lock().contains(&"SELECT 3".to_string()));

        let path = [Step::new(NodeKind::Database, "0")];
        let nodes = pool.children("a", &path).await.unwrap();

        assert_eq!(
            nodes
                .iter()
                .map(|node| (node.kind, node.name.as_str(), node.detail.as_str()))
                .collect::<Vec<_>>(),
            [
                (NodeKind::Prefix, "a:", "2"),
                (NodeKind::Key, "b", "string")
            ]
        );

        let (events, result) = run(&pool, "e", "GET a\n# a note\nHGETALL h\n").await;

        result.unwrap();
        assert_eq!(
            rows_of(&events),
            [vec![text("hello")], vec![text("x"), Cell::Int(5)]]
        );

        let error = run(&pool, "e", "GET a\nSET a 1").await.1.unwrap_err();

        assert_eq!(error.kind, Trouble::Refused);
        assert!(!seen.lock().iter().any(|line| line.starts_with("SET")));

        let error = run(&pool, "e", "LRANGE a 0 1").await.1.unwrap_err();

        assert_eq!(error.code.as_deref(), Some("ERR"));
        assert!(!format!("{error:?}").contains("s3cret"), "{error:?}");

        // one that waits is left, and the next has a new connection
        let options = RunOptions {
            timeout_ms: 200,
            ..RunOptions::default()
        };
        let (_, result) = run_with(&pool, "e", "XREAD BLOCK 0 STREAMS s $", options).await;

        assert_eq!(result.unwrap_err().kind, Trouble::TimedOut);

        let (events, result) = run(&pool, "e", "GET a").await;

        result.unwrap();
        assert!(events
            .iter()
            .any(|event| matches!(event, Event::Notice { text, .. } if text.contains("lost"))));
    });
}

/// A small PostgreSQL: it knows the words of the protocol, and answers `SELECT` with a
/// number and a text, as many rows as it is asked.
struct SmallPostgres {
    port: u16,
    seen: Arc<Mutex<Vec<String>>>,
}

fn message(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut out = vec![kind];

    out.extend((body.len() as u32 + 4).to_be_bytes());
    out.extend(body);

    out
}

fn ready() -> Vec<u8> {
    message(b'Z', b"I")
}

fn description() -> Vec<u8> {
    let mut body = 2_u16.to_be_bytes().to_vec();

    for (name, kind) in [("id", 20_u32), ("name", 25)] {
        body.extend(name.as_bytes());
        body.push(0);
        body.extend([0; 6]);
        body.extend(kind.to_be_bytes());
        body.extend([0; 8]);
    }

    message(b'T', &body)
}

fn complaint(text: &str, position: usize) -> Vec<u8> {
    let mut body = Vec::new();

    for field in ["SERROR", "VERROR", "C42P01", &format!("M{text}"), &format!("P{position}")] {
        body.extend(field.as_bytes());
        body.push(0);
    }
    body.push(0);

    message(b'E', &body)
}

impl SmallPostgres {
    async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let kept = seen.clone();
        let stop = Arc::new(tokio::sync::Notify::new());

        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                tokio::spawn(Self::serve(stream, kept.clone(), stop.clone()));
            }
        });

        Self { port, seen }
    }

    async fn serve(
        mut stream: TcpStream,
        seen: Arc<Mutex<Vec<String>>>,
        stop: Arc<tokio::sync::Notify>,
    ) {
        let size = stream.read_u32().await.unwrap() as usize;
        let mut body = vec![0; size - 4];

        stream.read_exact(&mut body).await.unwrap();
        // not one that begins, but one that asks to stop another
        if body[..4] == 80_877_102_u32.to_be_bytes() {
            seen.lock().push("(cancel)".into());
            stop.notify_one();

            return;
        }

        let mut hello = message(b'R', &0_u32.to_be_bytes());

        hello.extend(message(b'K', &[0, 0, 0, 1, 0, 0, 0, 2]));
        hello.extend(ready());
        stream.write_all(&hello).await.unwrap();

        loop {
            let Ok(kind) = stream.read_u8().await else {
                return;
            };
            let size = stream.read_u32().await.unwrap() as usize;
            let mut body = vec![0; size - 4];

            stream.read_exact(&mut body).await.unwrap();

            let answer = match kind {
                // what it is of is asked with it, and answered with it
                b'P' => {
                    let sql = body.split(|byte| *byte == 0).nth(1).unwrap();
                    let sql = String::from_utf8(sql.to_vec()).unwrap();

                    seen.lock().push(format!("prepare {sql}"));

                    if sql.contains("nope") {
                        let at = sql.find("nope").unwrap() + 1;

                        complaint(&format!("no nope for {SECRET}"), at)
                    } else {
                        let mut out = message(b'1', b"");

                        out.extend(message(b't', &0_u16.to_be_bytes()));
                        if sql.starts_with("SELECT") {
                            out.extend(description());
                        } else {
                            out.extend(message(b'n', b""));
                        }

                        out
                    }
                }
                b'D' => Vec::new(),
                b'C' => message(b'3', b""),
                b'S' => ready(),
                b'Q' => {
                    let sql = String::from_utf8(body[..body.len() - 1].to_vec()).unwrap();

                    seen.lock().push(sql.clone());

                    let mut out = Vec::new();
                    let mut tag = sql.split(' ').next().unwrap().to_string();

                    if let Some(rest) = sql.strip_prefix("FETCH ") {
                        let count: usize = rest.split(' ').next().unwrap().parse().unwrap();

                        if seen.lock().iter().any(|sql| sql.contains("pg_sleep")) {
                            stop.notified().await;
                            out.extend(complaint("canceling statement", 1));
                            out.extend(ready());
                            stream.write_all(&out).await.unwrap();

                            continue;
                        }
                        out.extend(description());
                        for _ in 0..count {
                            let mut row = 2_u16.to_be_bytes().to_vec();

                            row.extend(16_u32.to_be_bytes());
                            row.extend(b"9007199254740993");
                            row.extend((-1_i32).to_be_bytes());
                            out.extend(message(b'D', &row));
                        }
                        tag = format!("FETCH {count}");
                    } else if sql.starts_with("UPDATE") {
                        out.extend(message(
                            b'N',
                            b"SNOTICE\0VNOTICE\0C00000\0Mlook at this\0\0",
                        ));
                        tag = "UPDATE 7".into();
                    } else if sql.starts_with("SHOW") {
                        let mut row = 1_u16.to_be_bytes().to_vec();
                        let mut about = 1_u16.to_be_bytes().to_vec();

                        about.extend(b"v\0\0\0\0\0\0\0\0\0\0\x19\0\0\0\0\0\0\0\0");
                        row.extend(4_u32.to_be_bytes());
                        row.extend(b"17.2");
                        out.extend(message(b'T', &about));
                        out.extend(message(b'D', &row));
                    }
                    out.extend(message(b'C', format!("{tag}\0").as_bytes()));
                    out.extend(ready());

                    out
                }
                _ => return,
            };

            stream.write_all(&answer).await.unwrap();
        }
    }

    fn pool(&self, read_only: bool) -> Pool {
        pool(Connection {
            engine: EngineKind::Postgres,
            host: "127.0.0.1".into(),
            port: self.port,
            user: "me".into(),
            tls: TlsMode::Off,
            read_only,
            ..Connection::default()
        })
    }
}

#[test]
fn postgres_reads_by_pages_in_a_transaction_that_only_reads() {
    block(async {
        let server = SmallPostgres::start().await;
        let pool = server.pool(true);

        assert_eq!(pool.connect("a").await.unwrap().server, "PostgreSQL 17.2");

        let (events, result) = run(&pool, "e", "SELECT id, name FROM a").await;

        result.unwrap();

        let rows = rows_of(&events);

        assert_eq!(rows.len(), 1000);
        assert_eq!(rows[0], [text("9007199254740993"), Cell::Null]);
        assert!(events.iter().any(|event| matches!(
            event,
            Event::ResultEnd { truncated: Some(Truncated::Rows), .. }
        )));

        let lock = "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY".to_string();
        let mut seen = server.seen.lock().clone();
        let at = seen
            .iter()
            .position(|sql| sql == "prepare SELECT id, name FROM a")
            .unwrap();

        assert_eq!(seen[at - 1], lock);
        seen.drain(..at);
        seen.dedup();
        assert_eq!(
            seen[1..],
            [
                // the transaction and its cursor in one trip, and pages that grow
                "BEGIN READ ONLY; DECLARE vektora_page NO SCROLL CURSOR FOR SELECT id, name FROM a",
                "FETCH 200 FROM vektora_page",
                "FETCH 801 FROM vektora_page",
                "COMMIT"
            ]
        );

        let error = run(&pool, "e", "SELECT 1;\nSELECT\n nope").await.1.unwrap_err();

        assert_eq!(error.code.as_deref(), Some("42P01"));
        assert_eq!(error.position, Some(Position { line: 3, column: 2 }));
        assert!(!format!("{error:?}").contains("s3cret"), "{error:?}");
    });
}

#[test]
fn postgres_writes_and_is_stopped() {
    block(async {
        let server = SmallPostgres::start().await;
        let pool = server.pool(false);
        let (events, result) = run(&pool, "e", "UPDATE a SET b = 1 WHERE c = 2").await;

        result.unwrap();
        assert!(matches!(
            events.last(),
            Some(Event::Done { affected: Some(7), .. })
        ));
        assert!(events.iter().any(
            |event| matches!(event, Event::Notice { text, .. } if text.contains("look at this"))
        ));

        // in a transaction of the person, no other is begun
        run(&pool, "e", "BEGIN; SELECT id FROM a").await.1.unwrap();
        assert!(server
            .seen
            .lock()
            .iter()
            .any(|sql| sql == "CLOSE vektora_page"));

        let options = RunOptions {
            timeout_ms: 200,
            ..RunOptions::default()
        };
        let (_, result) = run_with(&pool, "f", "SELECT pg_sleep(100)", options).await;

        assert_eq!(result.unwrap_err().kind, Trouble::TimedOut);
        assert!(server.seen.lock().iter().any(|sql| sql == "(cancel)"));
        assert_eq!(server.seen.lock().last().unwrap(), "ROLLBACK");
    });
}

/// A real IRIS, when one is said: `VEKTORA_IRIS_HOST`, `_PORT`, `_NAMESPACE`, `_USER` and
/// `_PASSWORD_FILE` (the file that holds the password, which is never printed).
/// `cargo test --lib a_real_iris -- --ignored --nocapture`
#[test]
#[ignore = "needs a real IRIS, said by VEKTORA_IRIS_*"]
fn a_real_iris_is_read() {
    let said = |name: &str| std::env::var(format!("VEKTORA_IRIS_{name}")).unwrap_or_default();
    let password = std::fs::read_to_string(said("PASSWORD_FILE")).expect("the password file");
    let password = Password::new(password.trim_end_matches(['\r', '\n']));
    let namespace = said("NAMESPACE");
    let connection = Connection {
        engine: EngineKind::Iris,
        host: said("HOST"),
        port: said("PORT").parse().unwrap_or(443),
        database: namespace.clone(),
        user: said("USER"),
        tls: TlsMode::Verify,
        ..Connection::default()
    };
    let network = network();
    let pool = Pool::new(move |id| {
        Ok(Access {
            connection: Connection {
                id: id.to_string(),
                ..connection.clone()
            },
            password: password.clone(),
            network: network.clone(),
            times: Times::default(),
            jdbc: None,
        })
    });

    block(async {
        let started = Instant::now();
        let server = pool.connect("a").await.unwrap().server;

        println!("server: {server} ({:?})", started.elapsed());

        let started = Instant::now();
        let root = pool.children("a", &[]).await.unwrap();

        println!("namespaces: {} ({:?})", root.len(), started.elapsed());
        assert!(root.iter().any(|node| node.name == namespace));

        let started = Instant::now();
        let schemas = pool
            .children("a", &[Step::new(NodeKind::Database, &namespace)])
            .await;

        println!(
            "schemas of {namespace}: {:?} ({:?})",
            schemas.map(|found| found.len()),
            started.elapsed()
        );

        for script in [
            "SELECT 1 AS one",
            "SELECT $NAMESPACE AS namespace",
            "SELECT TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES",
            "SELECT %NOLOCK TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES",
            "SELECT %NOLOCK DISTINCT TABLE_SCHEMA FROM INFORMATION_SCHEMA.TABLES",
        ] {
            let started = Instant::now();
            let (events, result) = run(&pool, "e", script).await;

            println!(
                "{script}\n  -> {:?}, {} rows ({:?})",
                result.map_err(|error| error.to_string()),
                rows_of(&events).len(),
                started.elapsed()
            );
        }
    });
}

/// What is written, read and taken away in a real database, and what is a mistake in it.
fn script_of(engine: EngineKind) -> ([&'static str; 4], &'static str) {
    match engine {
        EngineKind::MongoDb => (
            [
                "db.vektora_check.insertMany([{ _id: 1, name: 'Ángela' }, { _id: 2, name: 'Bruno' }])",
                "db.vektora_check.updateOne({ _id: 2 }, { $set: { name: 'Benito' } })",
                "db.vektora_check.find({}).sort({ _id: 1 })",
                "db.vektora_check.drop()",
            ],
            "db.vektora_check.updateOne({ _id: 2 }, { name: 'x' })",
        ),
        EngineKind::Redis => (
            [
                "SET vektora:check:1 'Ángela'",
                "SET vektora:check:1 'Benito'",
                "GET vektora:check:1",
                "DEL vektora:check:1",
            ],
            "HGET vektora:check:1",
        ),
        // it takes a row at a time
        EngineKind::Iris => (
            [
                "CREATE TABLE vektora_check (id INT PRIMARY KEY, name VARCHAR(40));\nINSERT INTO vektora_check (id, name) VALUES (1, 'Ana');\nINSERT INTO vektora_check (id, name) VALUES (2, 'Bruno')",
                "UPDATE vektora_check SET name = 'Benito' WHERE id = 2",
                "SELECT id, name FROM vektora_check ORDER BY id",
                "DROP TABLE vektora_check",
            ],
            "SELECT nothing_like_it FROM vektora_check",
        ),
        _ => (
            [
                "CREATE TABLE vektora_check (id INT PRIMARY KEY, name VARCHAR(40));\nINSERT INTO vektora_check (id, name) VALUES (1, 'Ana'), (2, 'Bruno')",
                "UPDATE vektora_check SET name = 'Benito' WHERE id = 2",
                "SELECT id, name FROM vektora_check ORDER BY id",
                "DROP TABLE vektora_check",
            ],
            "SELECT nothing_like_it FROM vektora_check",
        ),
    }
}

/// Real databases, when a file says which: `VEKTORA_DATABASES`, a JSON with a list of
/// connections as the settings keep them, and `VEKTORA_DATABASES_PASSWORD_FILE`, with the
/// password of all of them. A table is made in each and taken away: they are to be ones
/// that hold nothing.
/// `cargo test --lib real_databases -- --ignored --nocapture`
#[test]
#[ignore = "needs real databases, said by VEKTORA_DATABASES"]
fn real_databases_are_read_and_written() {
    let said = |name: &str| std::env::var(name).unwrap_or_default();
    let held = std::fs::read_to_string(said("VEKTORA_DATABASES")).expect("the connections");
    let password = std::fs::read_to_string(said("VEKTORA_DATABASES_PASSWORD_FILE"))
        .expect("the password file");
    let connections: Vec<Connection> = serde_json::from_str(&held).expect("a list of them");
    let mut wrong = Vec::new();

    for connection in connections {
        let name = connection.name.clone();
        let engine = connection.engine;
        let pool_of = |read_only: bool| {
            let connection = connection.clone();
            let password = Password::new(password.trim());
            let network = network();

            Pool::new(move |id| {
                Ok(Access {
                    connection: Connection {
                        id: id.to_string(),
                        read_only,
                        ..connection.clone()
                    },
                    password: password.clone(),
                    network: network.clone(),
                    times: Times::default(),
                    jdbc: None,
                })
            })
        };
        let ([make, change, read, drop], mistake) = script_of(engine);
        let all = RunOptions {
            allowed: Risk::Destroys,
            ..RunOptions::default()
        };

        println!("== {name}");
        block(async {
            let pool = pool_of(false);

            match pool.connect("a").await {
                Ok(info) => println!("server: {}", info.server),
                Err(error) => return wrong.push(format!("{name}: {error}")),
            }

            for script in [make, change, read] {
                let (events, result) = run_with(&pool, "e", script, all.clone()).await;

                println!("{script}\n  -> {result:?} {:?}", rows_of(&events));
                if let Err(error) = result {
                    wrong.push(format!("{name}: {script}: {error}"));
                }
            }

            // the tree, down to what was made
            let mut path = Vec::new();

            for _ in 0..5 {
                match pool.children("a", &path).await {
                    Ok(nodes) => {
                        println!(
                            "{path:?}: {:?}",
                            nodes.iter().map(|node| &node.name).take(12).collect::<Vec<_>>()
                        );
                        let next = nodes
                            .iter()
                            .find(|node| node.name.starts_with("vektora"))
                            .or_else(|| {
                                nodes.iter().find(|node| {
                                    [&*connection.database, "public", "dbo", "SQLUser"]
                                        .contains(&&*node.name)
                                })
                            });

                        match next {
                            Some(node) => path.push(Step::new(node.kind, &node.name)),
                            None => break,
                        }
                    }
                    Err(error) => {
                        wrong.push(format!("{name}: {path:?}: {error}"));
                        break;
                    }
                }
            }
            if !path.iter().any(|step| step.name.starts_with("vektora")) {
                wrong.push(format!("{name}: what was made is not in the tree"));
            }

            let (_, result) = run_with(&pool, "e", mistake, all.clone()).await;

            println!("a mistake -> {result:?}");
            if result.is_ok() {
                wrong.push(format!("{name}: a mistake is no error"));
            }

            let reader = pool_of(true);
            let (_, result) = run_with(&reader, "r", change, all.clone()).await;

            println!("only reading -> {result:?}");
            if result.is_ok() {
                wrong.push(format!("{name}: it writes where it only reads"));
            }

            let (_, result) = run_with(&pool, "e", drop, all.clone()).await;

            if let Err(error) = result {
                wrong.push(format!("{name}: {drop}: {error}"));
            }
            reader.close_all().await;
            pool.close_all().await;
        });
    }

    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// Tries a connection, and gives what it says and the steps that were told.
async fn tried(
    connection: Connection,
    wait: Duration,
) -> (Result<super::ServerInfo, DbError>, Vec<Stage>) {
    let steps = Arc::new(parking_lot::Mutex::new(Vec::new()));
    let heard = steps.clone();
    let told = super::test(
        Access {
            jdbc: None,
            connection,
            password: Password::new(SECRET),
            network: network(),
            times: Times {
                connect: wait,
                ..Times::default()
            },
        },
        Arc::new(move |stage| heard.lock().push(stage)),
    )
    .await;
    let steps = steps.lock().clone();

    (told, steps)
}

#[test]
fn a_try_says_why_it_did_not_work_and_how_far_it_went() {
    block(async {
        let wait = Duration::from_secs(20);
        // nobody listens there: the port was free a moment ago
        let free = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = free.local_addr().unwrap().port();

        drop(free);
        for engine in [
            EngineKind::Postgres,
            EngineKind::SqlServer,
            EngineKind::MySql,
            EngineKind::MongoDb,
            EngineKind::Redis,
        ] {
            let (told, steps) = tried(
                Connection {
                    engine,
                    host: "127.0.0.1".into(),
                    port,
                    ..Connection::default()
                },
                wait,
            )
            .await;
            let error = told.unwrap_err();

            assert_eq!(error.cause, Some(Cause::Port), "{engine:?} {error:?}");
            assert_eq!(error.stage, Some(Stage::Server), "{engine:?}");
            assert!(steps.is_empty(), "{engine:?}");
        }

        // one that takes who comes, and says nothing
        let mute = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = mute.local_addr().unwrap().port();
        let (told, steps) = tried(
            Connection {
                host: "127.0.0.1".into(),
                port,
                tls: TlsMode::Off,
                ..Connection::default()
            },
            Duration::from_millis(600),
        )
        .await;

        assert_eq!(told.unwrap_err().cause, Some(Cause::Timeout));
        assert_eq!(steps, [Stage::Server]);
    });
}

#[test]
fn iris_says_when_the_password_is_not_the_one() {
    block(async {
        let (port, _seen) = site(|_| said("401 Unauthorized", ""));
        let (told, steps) = tried(iris(port), Duration::from_secs(20)).await;

        assert_eq!(told.unwrap_err().cause, Some(Cause::Login));
        assert_eq!(steps, [Stage::Server]);
    });
}

#[test]
fn what_is_run_when_it_opens_is_run_and_only_reads_when_it_has_to() {
    let dir = tempfile::TempDir::new().unwrap();
    let file = dir.path().join("a.db");

    std::fs::write(&file, "").unwrap();

    let with = |init_sql: &str, read_only: bool| Connection {
        engine: EngineKind::Sqlite,
        file: file.display().to_string(),
        init_sql: init_sql.into(),
        read_only,
        ..Connection::default()
    };

    block(async {
        let wait = Duration::from_secs(20);
        let write = "CREATE TABLE a (b); INSERT INTO a VALUES (1)";
        let refused = tried(with(write, true), wait).await.0.unwrap_err();

        assert_eq!(refused.kind, Trouble::Refused);
        assert!(tried(with(write, false), wait).await.0.is_ok());
        // it was made: a second time it cannot be, and it is said where that comes from
        let again = tried(with(write, false), wait).await.0.unwrap_err();

        assert!(again.message.contains("when it opens failed"), "{again}");
        assert!(tried(with("SELECT * FROM a", true), wait).await.0.is_ok());
    });
}

#[test]
fn a_tunnel_that_cannot_be_opened_is_told_as_one() {
    block(async {
        let (told, _) = tried(
            Connection {
                host: "db".into(),
                ssh_host: "no-such-machine.invalid".into(),
                ..Connection::default()
            },
            Duration::from_secs(15),
        )
        .await;

        assert_eq!(told.unwrap_err().cause, Some(Cause::Tunnel));
    });
}
