//! Whole files, with a table of SQLite for real, cut in many places.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use async_trait::async_trait;
use parking_lot::Mutex;

use super::run::{Pages, PoolPages};
use super::*;
use crate::db::{
    Access, Connection, EngineKind, Event, NodeKind, Password, Pool, RunOptions, Sink, Times,
};

fn pool(file: &Path) -> Pool {
    let network = crate::db::tests::network();
    let file = file.to_string_lossy().into_owned();

    Pool::new(move |id| {
        Ok(Access {
            connection: Connection {
                id: id.into(),
                engine: EngineKind::Sqlite,
                file: file.clone(),
                read_only: true,
                ..Connection::default()
            },
            password: Password::new(""),
            network: network.clone(),
            times: Times::default(),
            jdbc: None,
        })
    })
}

struct Bench {
    dir: tempfile::TempDir,
}

impl Bench {
    /// A table of so many rows, with what is hard to write in it.
    fn new(rows: u32) -> Self {
        let dir = tempfile::TempDir::new().unwrap();
        let db = rusqlite::Connection::open(dir.path().join("a.db")).unwrap();

        db.execute_batch(&format!(
            "CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, amount NUMERIC, at DATETIME, \
             extra JSON, photo BLOB);
             CREATE TABLE two (a TEXT, b INTEGER, c TEXT, PRIMARY KEY (a, b)) WITHOUT ROWID;
             CREATE TABLE empty (id INTEGER PRIMARY KEY, name TEXT);
             CREATE TABLE holes (id TEXT PRIMARY KEY);
             INSERT INTO holes VALUES ('a'), (NULL), ('b');
             WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < {rows})
             INSERT INTO t SELECT i * 3, CASE i % 5 WHEN 0 THEN NULL WHEN 1 THEN '' \
               WHEN 2 THEN 'a \"b\", c' WHEN 3 THEN 'dos' || char(10) || 'líneas ñ' ELSE 'x' || i END, \
               i * 1.5, '2026-12-31T08:30:00', '{{\"n\": ' || i || '}}', zeroblob(40) FROM n;
             INSERT INTO two SELECT 'k' || (id % 7), id, 'v' FROM t;"
        ))
        .unwrap();

        Self { dir }
    }

    fn file(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    fn spec(&self, table: &str, keys: &[&str], file: &str) -> Spec {
        Spec {
            connection: "a".into(),
            database: None,
            source: Source::Table {
                path: vec![
                    Step::new(NodeKind::Database, "main"),
                    Step::new(NodeKind::Table, table),
                ],
                condition: String::new(),
            },
            strategy: Strategy::Key,
            keys: keys.iter().map(ToString::to_string).collect(),
            columns: Vec::new(),
            writing: Writing::default(),
            file: self.file(file).to_string_lossy().into_owned(),
            replaces: false,
            page_rows: 100,
            page_seconds: 30,
            retries: 0,
            rest_ms: 0,
            most_rows: 0,
            readers: 0,
            stretch: None,
            estimate: None,
        }
    }

    fn pages(&self) -> PoolPages {
        PoolPages::new(pool(&self.file("a.db")), "a", None, "export")
    }

    fn read(&self, name: &str) -> String {
        std::fs::read_to_string(self.file(name)).unwrap()
    }
}

/// The pages of another, some of them cut when half of their rows came.
struct Cut {
    pages: Arc<dyn Pages>,
    count: Arc<AtomicUsize>,
    /// Whether the page of a number is cut.
    is_cut: Arc<dyn Fn(usize) -> bool + Send + Sync>,
}

#[async_trait]
impl Pages for Cut {
    async fn page(&self, text: &str, options: RunOptions, sink: Sink) -> Result<(), DbError> {
        let count = self.count.fetch_add(1, Ordering::Relaxed);

        if !(self.is_cut)(count) {
            return self.pages.page(text, options, sink).await;
        }

        let _ = self
            .pages
            .page(
                text,
                options,
                Arc::new(move |event| {
                    sink(match event {
                        Event::Rows {
                            statement,
                            result,
                            mut rows,
                        } => {
                            rows.truncate(rows.len() / 2 + 1);
                            Event::Rows {
                                statement,
                                result,
                                rows,
                            }
                        }
                        event => event,
                    });
                }),
            )
            .await;

        Err(DbError::lost("the cable was pulled"))
    }

    fn stop(&self) {
        self.pages.stop();
    }

    fn another(&self, place: usize) -> Arc<dyn Pages> {
        Arc::new(Self {
            pages: self.pages.another(place),
            count: self.count.clone(),
            is_cut: self.is_cut.clone(),
        })
    }

    async fn close(&self) {
        self.pages.close().await;
    }
}

fn block<T>(work: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(work)
}

/// Runs it, and gives the last place it told and how it ended.
fn go(spec: &Spec, from: Checkpoint, pages: Arc<dyn Pages>) -> (Checkpoint, Result<End, DbError>) {
    go_in(EngineKind::Sqlite, spec, from, pages)
}

fn go_in(
    engine: EngineKind,
    spec: &Spec,
    from: Checkpoint,
    pages: Arc<dyn Pages>,
) -> (Checkpoint, Result<End, DbError>) {
    let last = Arc::new(Mutex::new(from.clone()));
    let told = last.clone();
    let ended = block(run(
        engine,
        spec,
        from,
        pages,
        &Control::default(),
        Arc::new(move |now| {
            if let Told::Page(at) = now {
                *told.lock() = at;
            }
        }),
    ));
    let last = last.lock().clone();

    (last, ended)
}

fn unpacked(file: &Path) -> String {
    use std::io::Read;

    let mut text = String::new();

    flate2::read::MultiGzDecoder::new(std::fs::File::open(file).unwrap())
        .read_to_string(&mut text)
        .unwrap();

    text
}

#[test]
fn a_file_that_is_cut_again_and_again_is_the_one_of_no_cut() {
    let bench = Bench::new(1050);

    for (table, keys) in [("t", &["id"][..]), ("two", &["a", "b"][..])] {
        for format in [
            FileFormat::Csv,
            FileFormat::Tsv,
            FileFormat::Json,
            FileFormat::JsonLines,
        ] {
            for is_packed in [false, true] {
                let writing = Writing {
                    format,
                    is_packed,
                    ..Writing::default()
                };
                let name = |what: &str| format!("{table}-{format:?}-{is_packed}-{what}.txt");
                let whole = Spec {
                    writing: writing.clone(),
                    ..bench.spec(table, keys, &name("whole"))
                };
                let cut = Spec {
                    file: bench.file(&name("cut")).to_string_lossy().into_owned(),
                    ..whole.clone()
                };
                let (at, ended) = go(&whole, Checkpoint::default(), Arc::new(bench.pages()));

                assert_eq!(ended.unwrap(), End::Done);
                assert_eq!(at.rows, 1050);

                // each time it goes on from what was noted down, as after it was closed
                let mut from = Checkpoint::default();
                let mut cuts = 0;

                loop {
                    let pages = Cut {
                        pages: Arc::new(bench.pages()),
                        count: Arc::default(),
                        is_cut: Arc::new(|count| count == 2),
                    };
                    let (at, ended) = go(&cut, from, Arc::new(pages));

                    from = serde_json::from_str(&serde_json::to_string(&at).unwrap()).unwrap();
                    match ended {
                        Ok(end) => {
                            assert_eq!(end, End::Done);
                            break;
                        }
                        Err(_) => cuts += 1,
                    }
                    // what the system had not left in the disk, or had: it is of no page
                    use std::io::Write;

                    std::fs::OpenOptions::new()
                        .append(true)
                        .open(unfinished(Path::new(&cut.file)))
                        .unwrap()
                        .write_all(b"half a row that")
                        .unwrap();
                }

                assert!(cuts >= 4, "{cuts}");
                if is_packed {
                    assert_eq!(
                        unpacked(Path::new(&cut.file)),
                        unpacked(Path::new(&whole.file))
                    );
                } else {
                    assert_eq!(bench.read(&name("cut")), bench.read(&name("whole")));
                }
                assert!(!unfinished(Path::new(&cut.file)).exists());
            }
        }
    }
}

#[test]
fn many_at_once_make_the_same_file_cut_or_not() {
    let bench = Bench::new(3000);

    for format in [FileFormat::Csv, FileFormat::Json, FileFormat::JsonLines] {
        for is_packed in [false, true] {
            let writing = Writing {
                format,
                is_packed,
                ..Writing::default()
            };
            let name = |what: &str| format!("{format:?}-{is_packed}-{what}.txt");
            let by_key = Spec {
                writing,
                ..bench.spec("t", &["id"], &name("key"))
            };
            let many = Spec {
                strategy: Strategy::Range,
                readers: 4,
                file: bench.file(&name("many")).to_string_lossy().into_owned(),
                ..by_key.clone()
            };
            let read = |spec: &Spec| {
                if is_packed {
                    unpacked(Path::new(&spec.file))
                } else {
                    std::fs::read_to_string(&spec.file).unwrap()
                }
            };

            go(&by_key, Checkpoint::default(), Arc::new(bench.pages()))
                .1
                .unwrap();
            go(&many, Checkpoint::default(), Arc::new(bench.pages()))
                .1
                .unwrap();
            assert_eq!(read(&many), read(&by_key));
            std::fs::remove_file(&many.file).unwrap();

            let mut from = Checkpoint::default();
            let mut cuts = 0;

            loop {
                let (at, ended) = go(
                    &many,
                    from,
                    Arc::new(Cut {
                        pages: Arc::new(bench.pages()),
                        count: Arc::default(),
                        is_cut: Arc::new(|count| count == 9),
                    }),
                );

                from = serde_json::from_str(&serde_json::to_string(&at).unwrap()).unwrap();
                if ended.is_ok() {
                    assert_eq!(at.rows, 3000);
                    break;
                }
                cuts += 1;
            }
            assert!(cuts >= 2, "{cuts}");
            assert_eq!(read(&many), read(&by_key));
        }
    }

    // nothing is left beside them
    let left: Vec<_> = std::fs::read_dir(bench.dir.path())
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.contains(".part"))
        .collect();

    assert!(left.is_empty(), "{left:?}");

    let none = Spec {
        strategy: Strategy::Range,
        ..bench.spec("empty", &["id"], "none.json")
    };

    go(&none, Checkpoint::default(), Arc::new(bench.pages())).1.unwrap();
    assert_eq!(bench.read("none.json"), "id,name\r\n");
}

#[test]
fn a_key_that_repeats_is_told_and_leaves_no_row_out() {
    let bench = Bench::new(400);
    // the key of `two` is of both: only the first one repeats
    let (_, ended) = go(
        &bench.spec("two", &["a"], "twice.csv"),
        Checkpoint::default(),
        Arc::new(bench.pages()),
    );

    assert_eq!(ended.unwrap_err().code.as_deref(), Some("key"));

    // also when the ones that repeat are in two pages
    rusqlite::Connection::open(bench.file("a.db"))
        .unwrap()
        .execute_batch(
            "CREATE TABLE r (k INTEGER, v TEXT);
             WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150)
             INSERT INTO r SELECT CASE i WHEN 101 THEN 100 ELSE i END, 'v' FROM n;",
        )
        .unwrap();

    let (at, ended) = go(
        &bench.spec("r", &["k"], "edge.csv"),
        Checkpoint::default(),
        Arc::new(bench.pages()),
    );

    assert_eq!(ended.unwrap_err().code.as_deref(), Some("key"));
    assert_eq!(at.rows, 0);
}

#[test]
fn what_may_pass_is_tried_again_by_itself() {
    let bench = Bench::new(350);
    let spec = Spec {
        retries: 1,
        ..bench.spec("t", &["id"], "a.csv")
    };
    let pages = Cut {
        pages: Arc::new(bench.pages()),
        count: Arc::default(),
        is_cut: Arc::new(|count| count == 1),
    };
    let (at, ended) = go(&spec, Checkpoint::default(), Arc::new(pages));

    assert_eq!(ended.unwrap(), End::Done);
    assert_eq!(at.rows, 350);

}

#[test]
fn every_way_of_reading_gives_the_same_rows() {
    let bench = Bench::new(730);
    let key = bench.spec("t", &["id"], "key.csv");

    go(&key, Checkpoint::default(), Arc::new(bench.pages())).1.unwrap();
    for (strategy, name) in [(Strategy::Stream, "stream.csv"), (Strategy::Offset, "offset.csv")] {
        let spec = Spec {
            strategy,
            ..bench.spec("t", &["id"], name)
        };

        go(&spec, Checkpoint::default(), Arc::new(bench.pages())).1.unwrap();
        assert_eq!(bench.read(name), bench.read("key.csv"));
    }

    // a query, by a key of its own
    let spec = Spec {
        source: Source::Query {
            text: "SELECT * FROM t -- all of it".into(),
        },
        ..bench.spec("t", &["id"], "query.csv")
    };

    go(&spec, Checkpoint::default(), Arc::new(bench.pages())).1.unwrap();
    assert_eq!(bench.read("query.csv"), bench.read("key.csv"));
}

#[test]
fn values_are_told_apart_in_each_format() {
    let bench = Bench::new(5);

    go(
        &bench.spec("t", &["id"], "a.csv"),
        Checkpoint::default(),
        Arc::new(bench.pages()),
    )
    .1
    .unwrap();

    let csv = bench.read("a.csv");
    let photo = format!("{}==", "A".repeat(54));

    assert!(csv.starts_with("id,name,amount,at,extra,photo\r\n3,\"\",1.5,2026-12-31T08:30:00,"), "{csv}");
    assert!(csv.contains("6,\"a \"\"b\"\", c\",3,"), "{csv}");
    assert!(csv.contains("\"dos\nlíneas ñ\""), "{csv}");
    // one that is not there has no quotes, and an empty one does; what is binary is whole
    assert!(csv.contains(&format!("15,,7.5,2026-12-31T08:30:00,\"{{\"\"n\"\": 5}}\",{photo}\r\n")), "{csv}");

    let column = |from: &str, name: &str, format| ColumnTo {
        from: Some(from.into()),
        name: name.into(),
        format,
        fixed: String::new(),
    };
    let spec = Spec {
        columns: vec![
            column("name", "client.name", ColumnFormat::Auto),
            column("amount", "amount", ColumnFormat::Auto),
            column("extra", "client.more", ColumnFormat::Auto),
            column("at", "day", ColumnFormat::DayFirst),
            column("id", "code", ColumnFormat::Text),
            ColumnTo {
                name: "from".into(),
                fixed: "SAP".into(),
                ..ColumnTo::default()
            },
        ],
        writing: Writing {
            format: FileFormat::JsonLines,
            ..Writing::default()
        },
        ..bench.spec("t", &["id"], "a.jsonl")
    };

    go(&spec, Checkpoint::default(), Arc::new(bench.pages())).1.unwrap();
    assert_eq!(
        bench.read("a.jsonl").lines().last().unwrap(),
        "{\"client\":{\"name\":null,\"more\":{\"n\": 5}},\"amount\":7.5,\
         \"day\":\"31-12-2026 08:30:00\",\"code\":\"15\",\"from\":\"SAP\"}"
    );

    let skips = Spec {
        writing: Writing {
            format: FileFormat::JsonLines,
            skips_null: true,
            ..Writing::default()
        },
        replaces: true,
        ..spec.clone()
    };

    go(&skips, Checkpoint::default(), Arc::new(bench.pages())).1.unwrap();
    assert!(bench
        .read("a.jsonl")
        .lines()
        .last()
        .unwrap()
        .starts_with("{\"client\":{\"more\":{\"n\": 5}},\"amount\""));

    let twice = Spec {
        columns: vec![
            column("name", "a", ColumnFormat::Auto),
            column("id", "a.b", ColumnFormat::Auto),
        ],
        file: bench.file("b.json").to_string_lossy().into_owned(),
        ..spec
    };

    assert!(go(&twice, Checkpoint::default(), Arc::new(bench.pages())).1.is_err());
}

#[test]
fn many_files_have_so_many_rows_each_and_a_limit_is_kept() {
    let bench = Bench::new(500);
    let spec = Spec {
        most_rows: 420,
        writing: Writing {
            format: FileFormat::Json,
            part_rows: 150,
            ..Writing::default()
        },
        ..bench.spec("t", &["id"], "all.json")
    };

    go(&spec, Checkpoint::default(), Arc::new(bench.pages())).1.unwrap();

    let counts: Vec<_> = ["all-0001.json", "all-0002.json", "all-0003.json"]
        .iter()
        .map(|name| {
            serde_json::from_str::<Vec<serde_json::Value>>(&bench.read(name))
                .unwrap()
                .len()
        })
        .collect();

    assert_eq!(counts, [150, 150, 120]);
    assert!(!bench.file("all-0004.json").exists());

    // a limit that ends with a page
    let stream = Spec {
        strategy: Strategy::Stream,
        file: bench.file("s.json").to_string_lossy().into_owned(),
        most_rows: 300,
        ..spec
    };

    go(&stream, Checkpoint::default(), Arc::new(bench.pages())).1.unwrap();
    assert!(bench.file("s-0002.json").exists() && !bench.file("s-0003.json").exists());
}

#[test]
fn a_table_with_no_rows_is_a_file_that_can_be_read() {
    let bench = Bench::new(1);

    for (format, text) in [
        (FileFormat::Csv, "id,name\r\n"),
        (FileFormat::Json, "[\n\n]\n"),
        (FileFormat::JsonLines, ""),
    ] {
        let name = format!("{format:?}");
        let spec = Spec {
            writing: Writing {
                format,
                ..Writing::default()
            },
            ..bench.spec("empty", &["id"], &name)
        };

        go(&spec, Checkpoint::default(), Arc::new(bench.pages())).1.unwrap();
        assert_eq!(bench.read(&name), text);
    }
}

#[test]
fn it_stops_and_never_leaves_rows_out_in_silence() {
    let bench = Bench::new(300);
    // a key with holes: SQLite lets it have them
    let (_, ended) = go(
        &bench.spec("holes", &["id"], "h.csv"),
        Checkpoint::default(),
        Arc::new(bench.pages()),
    );

    assert_eq!(ended.unwrap_err().code.as_deref(), Some("key"));

    // a file that is there is not replaced, and what was written waits beside it
    std::fs::write(bench.file("mine.csv"), "mine").unwrap();
    let (_, ended) = go(
        &bench.spec("t", &["id"], "mine.csv"),
        Checkpoint::default(),
        Arc::new(bench.pages()),
    );

    assert_eq!(ended.unwrap_err().code.as_deref(), Some("exists"));
    assert_eq!(bench.read("mine.csv"), "mine");

    // columns that changed since it was cut
    let spec = bench.spec("t", &["id"], "c.csv");
    let pages = Cut {
        pages: Arc::new(bench.pages()),
        count: Arc::default(),
        is_cut: Arc::new(|count| count == 1),
    };
    let (at, _) = go(&spec, Checkpoint::default(), Arc::new(pages));

    rusqlite::Connection::open(bench.file("a.db"))
        .unwrap()
        .execute_batch("ALTER TABLE t ADD COLUMN more TEXT")
        .unwrap();
    assert_eq!(at.rows, 100);

    let (_, ended) = go(&spec, at, Arc::new(bench.pages()));

    assert_eq!(ended.unwrap_err().code.as_deref(), Some("changed"));
}

#[test]
fn it_is_paused_in_the_middle_and_goes_on() {
    let bench = Bench::new(900);
    let spec = Spec {
        rest_ms: 5,
        ..bench.spec("t", &["id"], "p.csv")
    };
    let control = Arc::new(Control::default());
    let last = Arc::new(Mutex::new(Checkpoint::default()));
    let (told, stops) = (last.clone(), control.clone());
    let ended = block(run(
        EngineKind::Sqlite,
        &spec,
        Checkpoint::default(),
        Arc::new(bench.pages()),
        &control,
        Arc::new(move |now| {
            if let Told::Page(at) = now {
                if at.rows >= 300 {
                    stops.stop();
                }
                *told.lock() = at;
            }
        }),
    ));

    assert_eq!(ended.unwrap(), End::Paused);
    assert_eq!(last.lock().rows, 300);
    assert!(!bench.file("p.csv").exists());

    let from = last.lock().clone();
    let (at, ended) = go(&spec, from, Arc::new(bench.pages()));

    assert_eq!(ended.unwrap(), End::Done);
    assert_eq!(at.rows, 900);
    assert_eq!(bench.read("p.csv").matches("2026-12-31T").count(), 900);
}

/// The memory of this program, in megabytes.
fn memory() -> u64 {
    crate::memory::usage(&[]).app_bytes / 1024 / 1024
}

/// Ten million rows, by hand: `cargo test --release ten_million -- --ignored --nocapture`.
/// The servers are the ones of `jdbc_tests`: a table is made in each, and taken away.
#[test]
#[ignore = "it needs servers"]
fn a_real_server_gives_the_same_file_every_way() {
    use crate::db::jdbc_tests::{access, places};

    let bench = Bench::new(1);
    let count = 1_234;
    let expected: String = std::iter::once("id,name\n".to_string())
        .chain((1..=count).map(|id| format!("{},\"n {id}, ñ\"\n", id * 3)))
        .collect();

    for place in places() {
        let engine = place.engine;
        let step = |kind, name: &str| Step::new(kind, name);
        let (path, name) = match engine {
            EngineKind::Postgres => (vec![step(NodeKind::Schema, "public")], "public.vk_many"),
            EngineKind::MySql => (
                vec![step(NodeKind::Database, &place.database)],
                "vk_many",
            ),
            EngineKind::SqlServer => (
                vec![
                    step(NodeKind::Database, &place.database),
                    step(NodeKind::Schema, "dbo"),
                ],
                "dbo.vk_many",
            ),
            EngineKind::Iris => (
                vec![
                    step(NodeKind::Database, &place.database),
                    step(NodeKind::Schema, "SQLUser"),
                ],
                "SQLUser.vk_many",
            ),
            // each session of the one of the tests is a database of its own
            _ => continue,
        };
        let n = if engine == EngineKind::SqlServer { "N" } else { "" };
        let ask = |script: &str| {
            let place = place.clone();
            let pool = Pool::new(move |_| Ok(access(&place, true, false)));
            let ended = block(pool.run(
                "a",
                "make",
                None,
                script,
                RunOptions {
                    allowed: crate::db::Risk::Destroys,
                    ..RunOptions::default()
                },
                Arc::new(|_| ()),
            ));

            block(pool.close_all());

            ended
        };
        let rows: String = (1..=count)
            .map(|id| {
                format!("INSERT INTO {name} (id, name) VALUES ({}, {n}'n {id}, ñ');\n", id * 3)
            })
            .collect();
        let text = if engine == EngineKind::SqlServer { "nvarchar(40)" } else { "varchar(40)" };

        let _ = ask(&format!("DROP TABLE {name}"));
        ask(&format!(
            "CREATE TABLE {name} (id int NOT NULL PRIMARY KEY, name {text});\n{rows}"
        ))
        .unwrap();

        for is_by_jdbc in [false, true] {
            for strategy in [
                Strategy::Key,
                Strategy::Range,
                Strategy::Offset,
                Strategy::Stream,
            ] {
                let file = format!("{engine:?}-{is_by_jdbc}-{strategy:?}.csv");
                let mut path = path.clone();

                path.push(step(NodeKind::Table, "vk_many"));

                let spec = Spec {
                    source: Source::Table {
                        path,
                        condition: String::new(),
                    },
                    strategy,
                    readers: 3,
                    ..bench.spec("t", &["id"], &file)
                };
                let place = place.clone();
                let pool = Pool::new(move |_| Ok(access(&place, is_by_jdbc, true)));
                let begun = std::time::Instant::now();
                let (at, ended) = go_in(
                    engine,
                    &spec,
                    Checkpoint::default(),
                    Arc::new(PoolPages::new(
                        pool,
                        "a",
                        // where the session is, for the ones whose tables are in a database
                        (engine == EngineKind::Iris).then(|| "USER".into()),
                        "export",
                    )),
                );

                println!("{file}: {} rows, {:?}, {ended:?}", at.rows, begun.elapsed());
                ended.unwrap();
                // the server gives no order when it is not asked for one
                let mut told: Vec<_> = bench.read(&file).lines().map(String::from).collect();
                let mut all: Vec<_> = expected.lines().map(String::from).collect();

                if strategy == Strategy::Stream {
                    told.sort();
                    all.sort();
                }
                assert!(told == all, "{file}: {:?}", &told[..told.len().min(3)]);
            }
        }
        ask(&format!("DROP TABLE {name}")).unwrap();
    }
}

#[test]
#[ignore = "it writes some gigabytes and takes minutes"]
fn ten_million_rows_take_no_memory() {
    let count = std::env::var("ROWS").map_or(10_000_000, |rows| rows.parse().unwrap());
    let bench = Bench::new(count);
    let before = memory();
    let spec = Spec {
        page_rows: 0,
        ..bench.spec("t", &["id"], "big.csv")
    };
    let begun = std::time::Instant::now();
    let told = Arc::new(Mutex::new((0_u64, 0_u32)));
    let last = told.clone();
    let most = Arc::new(Mutex::new(0));
    let seen = most.clone();
    let ended = block(run(
        EngineKind::Sqlite,
        &spec,
        Checkpoint::default(),
        Arc::new(bench.pages()),
        &Control::default(),
        Arc::new(move |now| {
            if let Told::Page(at) = now {
                let mut seen = seen.lock();

                *seen = memory().max(*seen);
                *last.lock() = (at.rows, at.page_rows);
            }
        }),
    ));

    let most = *most.lock();

    println!(
        "{:?}: {:?} in {:.1} s, {before} MB before and {} at most, {} MB written",
        ended,
        *told.lock(),
        begun.elapsed().as_secs_f32(),
        most,
        std::fs::metadata(bench.file("big.csv")).unwrap().len() / 1024 / 1024
    );
    assert_eq!(told.lock().0, u64::from(count));
    assert!(most < before + 200);
}
