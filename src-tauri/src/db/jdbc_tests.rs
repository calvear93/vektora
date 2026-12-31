//! The JDBC drivers against real servers, beside the native engine of each: both have to
//! say the same. They only run when they are told where the servers are:
//!
//! `VEKTORA_JDBC_TEST` is a file with `[{ "engine", "host", "port", "webPort", "user",
//! "password", "database", "jar", "url" }]`, and the servers are ones to throw away.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Deserialize;

use super::jdbc::Launch;
use super::risk::Risk;
use super::script::{self, Statement};
use super::session::{self, Opening, Session};
use super::settings::{Connection, EngineKind, Password, TlsMode};
use super::tree::{Node, NodeKind, Step};
use super::value::tests::{kept, rows_of};
use super::value::{Cell, Event, Limits};
use super::{Access, Times, Trouble, Truncated};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::db) struct Place {
    pub engine: EngineKind,
    #[serde(default)]
    host: String,
    #[serde(default)]
    port: u16,
    /// Where the native engine goes, when it is to another port.
    #[serde(default)]
    web_port: u16,
    user: String,
    password: String,
    #[serde(default)]
    pub database: String,
    #[serde(default)]
    url: String,
    jar: PathBuf,
}

pub(in crate::db) fn places() -> Vec<Place> {
    let file = std::env::var("VEKTORA_JDBC_TEST").expect("say where the servers are");
    let only = std::env::var("VEKTORA_JDBC_ONLY").ok();

    serde_json::from_str::<Vec<Place>>(&std::fs::read_to_string(file).unwrap())
        .unwrap()
        .into_iter()
        .filter(|place| {
            only.as_ref()
                .is_none_or(|only| format!("{:?}", place.engine).to_lowercase() == *only)
        })
        .collect()
}

/// The bridge in a folder of its own: it leaves there who is trusted.
fn bridge() -> PathBuf {
    let folder = std::env::temp_dir().join("vektora-jdbc-test");
    let to = folder.join(format!("bridge-{}.jar", std::process::id()));

    std::fs::create_dir_all(&folder).unwrap();
    if !to.is_file() {
        std::fs::write(&to, include_bytes!("../../jdbc/bridge.jar")).unwrap();
    }

    to
}

pub(in crate::db) async fn open(place: &Place, is_by_jdbc: bool, is_read_only: bool) -> Box<dyn Session> {
    try_open(place, is_by_jdbc, is_read_only, |_| ()).await.unwrap()
}

async fn try_open(
    place: &Place,
    is_by_jdbc: bool,
    is_read_only: bool,
    change: impl FnOnce(&mut Connection),
) -> Result<Box<dyn Session>, super::DbError> {
    let mut access = access(place, is_by_jdbc, is_read_only);

    change(&mut access.connection);

    session::open(&Opening {
        connection: access.connection,
        password: access.password,
        network: access.network,
        jdbc: access.jdbc,
    })
    .await
}

/// How a place is reached, by one way or the other.
pub(in crate::db) fn access(place: &Place, is_by_jdbc: bool, is_read_only: bool) -> Access {
    let _ = tokio_rustls::rustls::crypto::aws_lc_rs::default_provider().install_default();

    Access {
        connection: Connection {
            engine: place.engine,
            host: place.host.clone(),
            port: if is_by_jdbc || place.web_port == 0 {
                place.port
            } else {
                place.web_port
            },
            user: place.user.clone(),
            database: place.database.clone(),
            jdbc_url: place.url.clone(),
            jdbc_driver: "one".into(),
            driver: if is_by_jdbc { "jdbc" } else { "native" }.into(),
            tls: TlsMode::Off,
            read_only: is_read_only,
            ..Connection::default()
        },
        password: Password::new(place.password.clone()),
        network: Arc::default(),
        times: Times::default(),
        jdbc: is_by_jdbc.then(|| Launch {
            java: crate::jdbc::find_java(&crate::config::JdbcConfig::default())
                .expect("a Java")
                .path,
            bridge: bridge(),
            jars: vec![place.jar.clone()],
            class: None,
            memory_megabytes: 128,
        }),
    }
}

fn one(text: &str) -> Statement {
    script::split(EngineKind::Postgres, text).remove(0)
}

async fn run(
    session: &dyn Session,
    text: &str,
    risk: Risk,
    limits: Limits,
) -> Result<Vec<Event>, super::DbError> {
    let (output, events) = kept(limits);

    output.begin(0);

    let done = session.run(&one(text), risk, &output).await;

    output.end_result();
    done?;

    let events = events.lock().clone();

    Ok(events)
}

async fn read(session: &dyn Session, text: &str) -> Vec<Vec<Cell>> {
    rows_of(&run(session, text, Risk::Read, Limits::default()).await.unwrap())
}

async fn write(session: &dyn Session, text: &str) {
    run(session, text, Risk::Destroys, Limits::default())
        .await
        .unwrap_or_else(|error| panic!("{text}: {error:?}"));
}

/// The way to the table of the test, and what makes it.
fn made(place: &Place) -> (Vec<Step>, Vec<String>, String) {
    let schema = |name: &str| Step::new(NodeKind::Schema, name);
    let database = |name: &str| Step::new(NodeKind::Database, name);
    let (path, of, types) = match place.engine {
        EngineKind::Postgres => (
            vec![schema("public")],
            "public.",
            ("timestamp", "boolean", "bytea", "'\\x00ff'", "true", "text"),
        ),
        EngineKind::MySql => (
            vec![database(&place.database)],
            "",
            ("datetime", "tinyint(1)", "varbinary(10)", "x'00ff'", "1", "longtext"),
        ),
        EngineKind::SqlServer => (
            vec![database(&place.database), schema("dbo")],
            "dbo.",
            ("datetime2(0)", "bit", "varbinary(10)", "0x00ff", "1", "nvarchar(max)"),
        ),
        EngineKind::Iris => (
            vec![database(&place.database), schema("SQLUser")],
            "SQLUser.",
            ("timestamp", "bit", "varchar(10)", "'x'", "1", "varchar(30000)"),
        ),
        _ => (
            vec![schema("PUBLIC")],
            "PUBLIC.",
            ("timestamp", "boolean", "varbinary(10)", "x'00ff'", "true", "varchar(100000)"),
        ),
    };
    let (moment, truth, binary, bytes, yes, long) = types;
    let n = if place.engine == EngineKind::SqlServer { "N" } else { "" };

    (
        path,
        vec![
            format!("CREATE TABLE {of}vk_parent (id int NOT NULL PRIMARY KEY, name varchar(20))"),
            format!(
                "CREATE TABLE {of}vk_child (id int NOT NULL PRIMARY KEY, parent int, \
                 big bigint, price decimal(12,2), made_at {moment}, good {truth}, raw {binary}, \
                 note varchar(40), body {long}, \
                 CONSTRAINT vk_fk FOREIGN KEY (parent) REFERENCES {of}vk_parent (id))"
            ),
            format!("INSERT INTO {of}vk_parent (id, name) VALUES (1, 'one')"),
            format!(
                "INSERT INTO {of}vk_child (id, parent, big, price, made_at, good, raw, note, body) \
                 VALUES (1, 1, 9007199254740993, 10.50, '2024-02-29 13:05:09', {yes}, {bytes}, \
                 {n}'it''s', {n}'long')"
            ),
            format!("INSERT INTO {of}vk_child (id, parent) VALUES (2, 1)"),
        ],
        of.to_string(),
    )
}

fn columns(nodes: &[Node]) -> Vec<(String, bool, bool, Option<String>)> {
    nodes
        .iter()
        .filter_map(|node| node.column.as_ref())
        .map(|column| {
            (
                column.name.to_lowercase(),
                column.nullable,
                column.primary_key,
                column.foreign_key.clone().map(|key| key.to_lowercase()),
            )
        })
        .collect()
}

/// Names as the server has them: some write them in capitals.
fn named_as(nodes: &[Node], name: &str) -> Option<String> {
    nodes
        .iter()
        .map(|node| node.name.clone())
        .find(|other| other.eq_ignore_ascii_case(name))
}

fn block(work: impl std::future::Future<Output = ()>) {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
        .block_on(work);
}

#[test]
#[ignore = "it needs servers"]
fn the_same_is_said_by_both_ways() {
    block(async {
        for place in places() {
            let (path, makes, of) = made(&place);
            let begun = Instant::now();
            let driver = open(&place, true, false).await;

            println!(
                "\n{:?}: {} in {:?}",
                place.engine,
                driver.server().await.unwrap(),
                begun.elapsed()
            );

            for table in ["vk_child", "vk_parent"] {
                let _ = run(
                    driver.as_ref(),
                    &format!("DROP TABLE {of}{table}"),
                    Risk::Destroys,
                    Limits::default(),
                )
                .await;
            }
            for text in &makes {
                write(driver.as_ref(), text).await;
            }

            // the tree
            let root = driver.children(&[]).await.unwrap();

            assert!(
                named_as(&root, &path[0].name).is_some(),
                "{:?}",
                root.iter().map(|node| &node.name).collect::<Vec<_>>()
            );
            for length in 1..path.len() {
                let nodes = driver.children(&path[..length]).await.unwrap();

                assert!(named_as(&nodes, &path[length].name).is_some(), "{nodes:?}");
            }

            let objects = driver.children(&path).await.unwrap();
            let child = named_as(&objects, "vk_child").expect("the table");
            let mut to_child = path.clone();

            to_child.push(Step::new(NodeKind::Table, child));

            let told = driver.children(&to_child).await.unwrap();

            println!(
                "{:?}",
                told.iter().map(|node| (&node.name, &node.detail)).collect::<Vec<_>>()
            );

            let completed = driver.columns(&path).await.unwrap();

            assert!(completed
                .iter()
                .any(|table| table.table.eq_ignore_ascii_case("vk_child")
                    && table.columns.len() == 9
                    && table.schema.eq_ignore_ascii_case(&path.last().unwrap().name)));
            println!("{}", driver.ddl(&to_child).await.unwrap());

            // the values
            let asked = format!("SELECT * FROM {of}vk_child ORDER BY id");
            let rows = read(driver.as_ref(), &asked).await;

            println!("{rows:?}");
            assert_eq!(rows.len(), 2);
            assert_eq!(rows[0][2], Cell::Text("9007199254740993".into()));
            assert_eq!(rows[0][3], Cell::Text("10.50".into()));
            assert_eq!(rows[0][4], Cell::Text("2024-02-29 13:05:09".into()));
            assert_eq!(rows[0][7], Cell::Text("it's".into()));
            assert!(rows[1][2..].iter().all(|cell| *cell == Cell::Null));

            if place.engine != EngineKind::Jdbc {
                let native = open(&place, false, false).await;
                let other = native.children(&to_child).await.unwrap();

                assert_eq!(columns(&told), columns(&other), "{:?}", place.engine);

                let others = read(native.as_ref(), &asked).await;

                if rows != others {
                    println!("NATIVE {others:?}");
                }

                let names = |nodes: &[Node]| {
                    let mut names: Vec<_> = nodes
                        .iter()
                        .map(|node| (format!("{:?}", node.kind), node.name.clone()))
                        .collect();

                    names.sort();
                    names
                };
                let (ours, theirs) = (names(&objects), names(&native.children(&path).await.unwrap()));

                if ours != theirs {
                    println!("OBJECTS {ours:?}\nNATIVE {theirs:?}");
                }
                native.close().await;
            }

            // what goes wrong
            let wrong = run(
                driver.as_ref(),
                &format!("SELECT nothing_like_it FROM {of}vk_child"),
                Risk::Read,
                Limits::default(),
            )
            .await
            .unwrap_err();

            println!("{wrong:?}");
            assert_eq!(wrong.kind, Trouble::Server);
            assert!(driver.is_alive());
            if place.engine == EngineKind::Postgres {
                assert_eq!(wrong.position.unwrap().column, 8);
            }

            // a change says how many, and a transaction of the person stays theirs
            let changed = run(
                driver.as_ref(),
                &format!("UPDATE {of}vk_child SET note = 'x'"),
                Risk::Write,
                Limits::default(),
            )
            .await;

            assert!(changed.is_ok());

            let begin = match place.engine {
                EngineKind::SqlServer => "BEGIN TRANSACTION",
                EngineKind::Iris => "START TRANSACTION",
                EngineKind::Jdbc => "SET AUTOCOMMIT FALSE",
                _ => "BEGIN",
            };

            write(driver.as_ref(), begin).await;
            write(driver.as_ref(), &format!("UPDATE {of}vk_child SET note = 'y'")).await;
            read(driver.as_ref(), &asked).await;
            write(driver.as_ref(), "ROLLBACK").await;

            let after = read(driver.as_ref(), &asked).await;

            assert_eq!(after[0][7], Cell::Text("x".into()), "{:?}", place.engine);
            driver.close().await;
        }
    });
}

/// Many rows, for the engines that make them.
fn many(engine: EngineKind) -> &'static str {
    match engine {
        EngineKind::Postgres => "SELECT i, repeat('x', 100) FROM generate_series(1, 3000000) i",
        EngineKind::MySql => {
            "SELECT a.help_keyword_id, repeat('x', 100) FROM mysql.help_keyword a, \
             mysql.help_keyword b, mysql.help_keyword c"
        }
        EngineKind::SqlServer => {
            "SELECT a.object_id, replicate('x', 100) FROM sys.all_objects a, sys.all_objects b"
        }
        EngineKind::Iris => {
            "SELECT a.ID, repeat('x', 100) FROM %Dictionary.CompiledMethod a, \
             %Dictionary.CompiledMethod b"
        }
        _ => "SELECT x, repeat('x', 100) FROM system_range(1, 3000000)",
    }
}

#[test]
#[ignore = "it needs servers"]
fn a_read_brings_what_was_asked_and_can_be_stopped() {
    block(async {
        for place in places() {
            let driver = open(&place, true, true).await;
            let begun = Instant::now();
            let events = run(driver.as_ref(), many(place.engine), Risk::Read, Limits::default())
                .await
                .unwrap();

            println!("{:?}: {:?}", place.engine, begun.elapsed());
            assert_eq!(rows_of(&events).len(), 1000);
            assert!(events.iter().any(|event| matches!(
                event,
                Event::ResultEnd {
                    truncated: Some(Truncated::Rows),
                    ..
                }
            )));

            // with no limit, and little memory: what comes is not kept
            let endless = Limits {
                max_rows: usize::MAX,
                max_bytes: usize::MAX,
                ..Limits::default()
            };
            let (output, events) = kept(endless);
            let statement = one(many(place.engine));

            output.begin(0);

            let work = driver.run(&statement, Risk::Read, &output);
            let begun = Instant::now();
            let (ended, ()) = tokio::join!(
                tokio::time::timeout(Duration::from_secs(40), work),
                async {
                    // some think for long before the first
                    while begun.elapsed() < Duration::from_secs(20)
                        && rows_of(&events.lock()).len() < 5000
                    {
                        tokio::time::sleep(Duration::from_millis(500)).await;
                    }
                    driver.cancel().await;
                }
            );
            let count = rows_of(&events.lock()).len();

            println!("stopped after {count} rows, {:?}: {ended:?}", begun.elapsed());
            assert_eq!(ended.unwrap().unwrap_err().kind, Trouble::Cancelled);
            assert!(count > 1000);

            // and it goes on being of use
            assert!(driver.is_alive(), "{:?}", place.engine);
            driver.children(&[]).await.unwrap();

            if place.engine.has_read_only_session() {
                let refused = run(
                    driver.as_ref(),
                    "CREATE TABLE vk_no (id int)",
                    Risk::Write,
                    Limits::default(),
                )
                .await
                .unwrap_err();

                println!("{refused:?}");
            }
        }
    });
}

#[test]
#[ignore = "it needs servers"]
fn why_it_was_not_opened_is_told() {
    use super::Cause;

    block(async {
        for place in places() {
            let told = |given: Result<Box<dyn Session>, super::DbError>| {
                let error = given.err().expect("it was opened").explained(place.engine);

                println!("{:?}: {:?} {error:?}", place.engine, error.cause);

                error.cause
            };
            let mut other = place.clone();

            if place.engine == EngineKind::Jdbc {
                assert_eq!(
                    told(try_open(&place, true, true, |one| one.jdbc_url = "jdbc:x:y".into()).await),
                    Some(Cause::Driver)
                );
                continue;
            }
            other.password = "wrong-word".into();
            assert_eq!(
                told(try_open(&other, true, true, |_| ()).await),
                Some(Cause::Login)
            );
            assert_eq!(
                told(try_open(&place, true, true, |one| one.port = 9).await),
                Some(Cause::Port)
            );
            // the certificates of these were made by themselves
            if place.engine != EngineKind::Iris {
                let cause =
                    told(try_open(&place, true, true, |one| one.tls = TlsMode::Verify).await);

                assert_eq!(cause, Some(Cause::Certificate));
                if place.engine != EngineKind::Postgres {
                    try_open(&place, true, true, |one| one.tls = TlsMode::Insecure)
                        .await
                        .unwrap();
                }
                other = place.clone();
                other.database = "vk_nothing".into();
                assert_eq!(
                    told(try_open(&other, true, true, |_| ()).await),
                    Some(Cause::Database)
                );
            }
        }
    });
}

/// What a schema with a bit of everything is made with, in each engine.
fn a_bit_of_everything(engine: EngineKind) -> Vec<&'static str> {
    let tables = [
        "CREATE TABLE vkb_order (id int NOT NULL, yr int NOT NULL, folio varchar(20), \
         PRIMARY KEY (yr, id))",
        "CREATE TABLE vkb_line (id int NOT NULL PRIMARY KEY, order_id int, order_yr int, qty int, \
         CONSTRAINT vkb_fk FOREIGN KEY (order_yr, order_id) REFERENCES vkb_order (yr, id) \
         ON DELETE CASCADE)",
        "CREATE UNIQUE INDEX vkb_folio ON vkb_order (folio, id)",
        "CREATE VIEW vkb_view AS SELECT id, folio FROM vkb_order",
    ];
    let rest: &[&str] = match engine {
        EngineKind::Postgres => &[
            "CREATE TYPE vkb_state AS ENUM ('open', 'closed')",
            "CREATE INDEX vkb_lower ON vkb_order (lower(folio))",
            "CREATE FUNCTION vkb_sum(a int, OUT b numeric) AS $$ SELECT 1.0 $$ LANGUAGE sql",
            "CREATE PROCEDURE vkb_close(in month date) AS $$ SELECT 1; $$ LANGUAGE sql",
            "CREATE FUNCTION vkb_told() RETURNS trigger AS $$ BEGIN RETURN NEW; END $$ LANGUAGE plpgsql",
            "CREATE TRIGGER vkb_trigger AFTER INSERT OR UPDATE ON vkb_line \
             FOR EACH ROW EXECUTE FUNCTION vkb_told()",
        ],
        EngineKind::MySql => &[
            "CREATE FUNCTION vkb_sum(a int) RETURNS decimal(12,2) DETERMINISTIC RETURN a + 1",
            "CREATE PROCEDURE vkb_close(IN month date, OUT total int) SELECT 1 INTO total",
            "CREATE TRIGGER vkb_trigger AFTER INSERT ON vkb_line FOR EACH ROW SET @a = 1",
        ],
        EngineKind::SqlServer => &[
            "CREATE FUNCTION vkb_sum(@a int) RETURNS decimal(12,2) AS BEGIN RETURN @a + 1 END",
            "CREATE PROCEDURE vkb_close @month date, @total int OUTPUT AS SELECT @total = 1",
            "CREATE TRIGGER vkb_trigger ON vkb_line AFTER INSERT, UPDATE AS SELECT 1",
        ],
        _ => &[
            "CREATE FUNCTION vkb_sum(a int) RETURNS int PROCEDURE LANGUAGE OBJECTSCRIPT { quit a + 1 }",
            "CREATE PROCEDURE vkb_close(IN mon date, OUT total int) LANGUAGE OBJECTSCRIPT { set total = 1 }",
            "CREATE TRIGGER vkb_trigger AFTER INSERT ON vkb_line LANGUAGE OBJECTSCRIPT { set a = 1 }",
        ],
    };

    tables.into_iter().chain(rest.iter().copied()).collect()
}

/// `VEKTORA_JDBC_TEST=… cargo test --lib a_blueprint_is_read -- --ignored --nocapture`:
/// the servers are ones to throw away, and nothing of what is made in them is taken back.
#[test]
#[ignore = "it needs servers"]
fn a_blueprint_is_read_of_each_engine() {
    block(async {
        for place in places() {
            let engine = place.engine;
            let (path, ..) = made(&place);
            let session = open(&place, false, false).await;

            for text in a_bit_of_everything(engine) {
                let statement = Statement {
                    text: text.to_string(),
                    ..one("SELECT 1")
                };
                let (output, _events) = kept(Limits::default());

                output.begin(0);
                if let Err(error) = session.run(&statement, Risk::Destroys, &output).await {
                    // a second run finds them there
                    println!("{engine:?}: {text}: {error}");
                }
            }

            let begun = Instant::now();
            let found = session.blueprint(&path).await.unwrap();

            println!("\n{engine:?} in {:?}: {found:#?}", begun.elapsed());
            assert!(found.missing.is_empty(), "{engine:?}: {:?}", found.missing);

            let is = |name: &str, other: &str| name.eq_ignore_ascii_case(other);
            let key = found.keys.iter().find(|key| is(&key.table, "vkb_line")).unwrap();
            let index = found.indexes.iter().find(|one| is(&one.name, "vkb_folio")).unwrap();
            let main = found
                .indexes
                .iter()
                .find(|one| one.is_primary && is(&one.table, "vkb_order"))
                .unwrap();
            let texts = |index: &super::blueprint::IndexInfo| {
                index
                    .columns
                    .iter()
                    .map(|one| one.text.to_lowercase())
                    .collect::<Vec<_>>()
            };

            assert_eq!(key.columns.len(), 2, "{engine:?}");
            assert_eq!(key.to_columns.len(), 2, "{engine:?}");
            assert_eq!(key.on_delete.as_deref(), Some("cascade"));
            assert!(index.is_unique && !index.is_primary);
            assert_eq!(texts(index), ["folio", "id"]);
            assert_eq!(texts(main), ["yr", "id"]);

            let routine = |name: &str| found.routines.iter().find(|one| is(&one.name, name));

            assert_eq!(routine("vkb_view").unwrap().kind, "view");
            assert!(routine("vkb_view").unwrap().body.is_some());
            assert_eq!(routine("vkb_sum").unwrap().kind, "function");
            assert_eq!(routine("vkb_sum").unwrap().parameters[0].name, "a");
            assert_eq!(routine("vkb_close").unwrap().kind, "procedure");
            assert_eq!(routine("vkb_trigger").unwrap().on.as_deref(), Some("vkb_line"));
        }
    });
}
