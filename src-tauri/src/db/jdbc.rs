//! A database by the JDBC driver of its maker, as another way than the one of this app, and
//! the only one for what it does not speak: Oracle, DB2, Snowflake.
//!
//! A driver is a program of Java: it runs in a process of its own for each session
//! (`jdbc/Bridge.java`), that is told what to do by its input and answers by its output. One
//! that hangs or breaks takes nothing with it, and one that does not stop is ended. The
//! password goes by that input, never in what the system shows of a process.

use std::io::{BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::Arc;

use async_trait::async_trait;
use parking_lot::Mutex;

use super::cause::{self, Cause, Stage};
use super::error::{DbError, Position, Trouble};
use super::risk::Risk;
use super::script::Statement;
use super::session::{Opening, Session};
use super::settings::{Connection, EngineKind, Password, TlsMode};
use super::tree::{self, named, ColumnInfo, Node, NodeKind, Row, Step, TableColumns};
use super::value::{hex, Cell, Column, Flow, Limits, Output, ValueKind};
use super::wire;
use super::worker::Worker;

/// The longest text that is read of a driver: more is not an answer of the bridge.
const MAX_TEXT: usize = 1 << 30;
/// How much is kept of what a driver prints, to tell why it ended.
const SAID: usize = 2000;

/// What a driver is run with, once it is known to be there and to be wanted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    pub java: PathBuf,
    pub bridge: PathBuf,
    pub jars: Vec<PathBuf>,
    /// The class of the driver; the one its jar says, for none.
    pub class: Option<String>,
    pub memory_megabytes: u32,
}

/// Where a driver goes, as it is told.
struct Address {
    url: String,
    properties: Vec<(String, String)>,
    /// What is run first, for the session to only read.
    first: Option<&'static str>,
}

/// A name in an address, with nothing in it that means something there.
fn escaped(name: &str) -> String {
    name.bytes().fold(String::new(), |mut out, byte| {
        if byte.is_ascii_alphanumeric() || b"-_.~".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push_str(&hex(&[byte]).to_uppercase());
        }

        out
    })
}

/// The lines of the properties a person wrote, `name=value` each.
fn written(text: &str) -> impl Iterator<Item = (String, String)> + '_ {
    text.lines().filter_map(|line| {
        let (name, value) = line.split_once('=')?;

        Some((name.trim().to_string(), value.trim().to_string()))
            .filter(|(name, _)| !name.is_empty())
    })
}

/// What a connection is for the driver of its engine. What a driver cannot protect as it is
/// asked to is refused: it does not go with less than what was said.
fn address(connection: &Connection, password: &Password) -> Result<Address, DbError> {
    let (host, port) = connection.way();
    let host = if host.contains(':') {
        format!("[{host}]")
    } else {
        host.to_string()
    };
    let database = connection.database.trim();
    let is_elsewhere = connection.by_port.is_some() || connection.tls_name() != connection.host();
    let mut properties: Vec<(String, String)> = Vec::new();
    let mut put = |name: &str, value: &str| properties.push((name.into(), value.into()));
    let mut first = None;
    let refused = |text: &str| {
        Err(DbError::settings(text)
            .with_code("jdbcTls")
            .with_cause(Some(Cause::Driver)))
    };

    if connection.tls == TlsMode::Verify && !connection.client_cert.trim().is_empty() {
        return refused(
            "the certificate of this side is only used by the native engine: with JDBC, say it \
             in the properties of the driver",
        );
    }
    if !matches!(connection.engine, EngineKind::Jdbc) {
        put("user", &connection.user);
        put("password", password.reveal());
    }

    let url = match connection.engine {
        EngineKind::Postgres => {
            put(
                "sslmode",
                match connection.tls {
                    TlsMode::Verify if is_elsewhere => {
                        return refused(
                            "the JDBC driver of PostgreSQL cannot check a certificate of another \
                             name, nor through a tunnel: use the native engine, or encrypt without \
                             checking",
                        )
                    }
                    TlsMode::Verify => "verify-full",
                    TlsMode::Insecure => "require",
                    TlsMode::Off => "disable",
                },
            );
            if connection.tls == TlsMode::Verify {
                // with who this machine trusts, and not a file of its own
                put("sslfactory", "org.postgresql.ssl.DefaultJavaSSLFactory");
            }
            put("ApplicationName", "Vektora");
            if let Some(schema) = connection.option("schema") {
                put("currentSchema", schema);
            }
            if connection.read_only {
                first = Some("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
            }

            let database = if database.is_empty() {
                &connection.user
            } else {
                database
            };

            format!("jdbc:postgresql://{host}:{port}/{}", escaped(database))
        }
        EngineKind::SqlServer => {
            put("databaseName", database);
            put("applicationName", "Vektora");
            put("encrypt", if connection.tls == TlsMode::Off { "false" } else { "true" });
            put(
                "trustServerCertificate",
                if connection.tls == TlsMode::Verify { "false" } else { "true" },
            );
            if connection.tls == TlsMode::Verify {
                put("hostNameInCertificate", connection.tls_name());
            }
            if connection.read_only {
                put("applicationIntent", "ReadOnly");
            }
            if connection.option("auth") == Some("token") {
                properties.retain(|(name, _)| name != "user" && name != "password");
                properties.push(("accessToken".into(), password.reveal().into()));
            }

            format!("jdbc:sqlserver://{host}:{port}")
        }
        EngineKind::MySql => {
            put(
                "sslMode",
                match connection.tls {
                    TlsMode::Verify if is_elsewhere => {
                        return refused(
                            "the JDBC driver of MySQL cannot check a certificate of another name, \
                             nor through a tunnel: use the native engine, or encrypt without \
                             checking",
                        )
                    }
                    TlsMode::Verify => "VERIFY_IDENTITY",
                    TlsMode::Insecure => "REQUIRED",
                    TlsMode::Off => "DISABLED",
                },
            );
            if connection.tls == TlsMode::Off {
                // the native one does the same: with no TLS there is nobody to ask it of
                put("allowPublicKeyRetrieval", "true");
            }
            // a value is what the server has, and not what Java would make of it
            put("tinyInt1isBit", "false");
            put("yearIsDateType", "false");
            put("preserveInstants", "false");
            if connection.read_only {
                first = Some("SET SESSION TRANSACTION READ ONLY");
            }

            format!("jdbc:mysql://{host}:{port}/{}", escaped(database))
        }
        EngineKind::Iris => {
            match connection.tls {
                TlsMode::Off => {}
                TlsMode::Verify => put("connection security level", "10"),
                TlsMode::Insecure => {
                    return refused(
                        "the JDBC driver of IRIS always checks the certificate: choose to check \
                         it, or not to encrypt",
                    )
                }
            }
            if database.contains(['/', ':', '?', '\\']) {
                return Err(DbError::settings("a namespace has only letters, numbers, - and _"));
            }

            format!("jdbc:IRIS://{host}:{port}/{database}")
        }
        EngineKind::Jdbc => {
            if !connection.user.is_empty() {
                put("user", &connection.user);
            }
            if !password.is_empty() {
                put("password", password.reveal());
            }

            connection.jdbc_url.trim().to_string()
        }
        _ => return Err(DbError::unsupported("this engine is not reached by JDBC")),
    };

    for (name, value) in written(&connection.jdbc_properties) {
        properties.retain(|(other, _)| *other != name);
        properties.push((name, value));
    }

    Ok(Address {
        url,
        properties,
        first,
    })
}

/// The process of a driver. It ends with the session.
struct Program(Mutex<Child>);

impl Drop for Program {
    fn drop(&mut self) {
        let child = self.0.get_mut();
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn command(launch: &Launch) -> Command {
    let mut command = Command::new(&launch.java);

    command.arg(format!("-Xmx{}m", launch.memory_megabytes.clamp(64, 16 * 1024)));
    command.args([
        // it is one of many small ones
        "-XX:+UseSerialGC",
        "-Djava.awt.headless=true",
        "-Dfile.encoding=UTF-8",
        // what goes wrong is told by words that are known
        "-Duser.language=en",
        "-Duser.country=US",
    ]);
    command.arg("-cp").arg(&launch.bridge).arg("Bridge");
    if let Some(folder) = launch.bridge.parent() {
        command.current_dir(folder);
    }
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        // with no window of its own
        command.creation_flags(0x0800_0000);
    }

    command
}

/// What may be known of a session from outside of the thread that uses it.
struct Shared {
    input: Mutex<ChildStdin>,
    /// What is being asked; 0 for nothing.
    asked: AtomicI32,
    is_stopped: AtomicBool,
    is_over: AtomicBool,
    said: Mutex<String>,
}

impl Shared {
    fn send(&self, id: i32, what: u8, texts: &[Option<&str>]) -> std::io::Result<()> {
        let size = |size: usize| {
            i32::try_from(size)
                .map(i32::to_be_bytes)
                .map_err(|_| std::io::Error::other("it is too long"))
        };
        let mut message = Vec::new();

        message.extend(id.to_be_bytes());
        message.push(what);
        message.extend(size(texts.len())?);
        for text in texts {
            match text {
                Some(text) => {
                    message.extend(size(text.len())?);
                    message.extend(text.as_bytes());
                }
                None => message.extend((-1_i32).to_be_bytes()),
            }
        }

        let mut input = self.input.lock();

        input.write_all(&message)?;
        input.flush()
    }

    /// Asks the driver to stop what it is doing, if it does something.
    fn stop(&self) {
        let id = self.asked.load(Ordering::Acquire);

        if id != 0 {
            let _ = self.send(id, b'X', &[]);
        }
    }
}

/// What the bridge says, a piece at a time.
struct Reader(BufReader<ChildStdout>);

impl Reader {
    fn byte(&mut self) -> std::io::Result<u8> {
        let mut byte = [0];

        self.0.read_exact(&mut byte)?;

        Ok(byte[0])
    }

    fn int(&mut self) -> std::io::Result<i32> {
        let mut bytes = [0; 4];

        self.0.read_exact(&mut bytes)?;

        Ok(i32::from_be_bytes(bytes))
    }

    fn long(&mut self) -> std::io::Result<i64> {
        let mut bytes = [0; 8];

        self.0.read_exact(&mut bytes)?;

        Ok(i64::from_be_bytes(bytes))
    }

    fn bytes(&mut self) -> std::io::Result<Option<Vec<u8>>> {
        let size = self.int()?;

        if size < 0 {
            return Ok(None);
        }

        let size = usize::try_from(size).unwrap_or_default();

        if size > MAX_TEXT {
            return Err(std::io::Error::other("it does not speak as the bridge"));
        }

        let mut bytes = vec![0; size];

        self.0.read_exact(&mut bytes)?;

        Ok(Some(bytes))
    }

    fn text(&mut self) -> std::io::Result<Option<String>> {
        Ok(self
            .bytes()?
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned()))
    }

    fn cell(&mut self, kind: ValueKind) -> std::io::Result<Cell> {
        let size = |size: i64| usize::try_from(size).unwrap_or_default();

        Ok(match self.byte()? {
            b'/' => Cell::Null,
            b'1' => Cell::Bool(true),
            b'0' => Cell::Bool(false),
            b'T' => {
                let text = self.text()?.unwrap_or_default();

                if kind == ValueKind::Number {
                    Cell::number(&text)
                } else {
                    Cell::Text(text)
                }
            }
            b'U' => Cell::Cut {
                size: size(self.long()?),
                text: self.text()?.unwrap_or_default(),
            },
            b'Y' => Cell::Binary {
                size: size(self.long()?),
                hex: hex(&self.bytes()?.unwrap_or_default()),
            },
            _ => return Err(std::io::Error::other("it does not speak as the bridge")),
        })
    }
}

/// Something the bridge tells while it does what it was asked.
enum Told {
    Row(Row),
    Columns(Vec<Column>),
    Cells(Vec<Cell>),
    End,
    Affected(i64),
    Notice(String),
}

/// The driver, for the thread that uses it.
struct Bridge {
    reader: Reader,
    shared: Arc<Shared>,
    engine: EngineKind,
    next: i32,
}

impl Bridge {
    /// Asks for something, and gives what is told to `on` until it is done. One that has
    /// enough has the rest stopped, and is told no more.
    fn ask(
        &mut self,
        what: u8,
        texts: &[Option<&str>],
        mut on: impl FnMut(Told) -> Flow,
    ) -> Result<(), DbError> {
        self.next += 1;

        let id = self.next;
        let shared = self.shared.clone();

        shared.asked.store(id, Ordering::Release);

        let told = shared
            .send(id, what, texts)
            .and_then(|()| self.listen(&mut on));

        shared.asked.store(0, Ordering::Release);

        match told {
            Ok(told) => told,
            Err(error) => {
                shared.is_over.store(true, Ordering::Release);
                // its last words may still be on their way
                std::thread::sleep(std::time::Duration::from_millis(50));

                Err(DbError::lost(format!("the driver ended: {error}"))
                    .with_hint(Some(shared.said.lock().trim().to_string())))
            }
        }
    }

    fn listen(
        &mut self,
        on: &mut impl FnMut(Told) -> Flow,
    ) -> std::io::Result<Result<(), DbError>> {
        let mut kinds = Vec::new();
        let mut is_enough = false;

        loop {
            let told = match self.reader.byte()? {
                b'.' => return Ok(Ok(())),
                // what had enough was stopped: that is how some drivers say so
                b'!' => {
                    return self.error().map(|error| {
                        if is_enough && !error.is_fatal() {
                            Ok(())
                        } else {
                            Err(error)
                        }
                    })
                }
                b'L' => {
                    let count = self.reader.int()?;

                    Told::Row(
                        (0..count)
                            .map(|_| self.reader.text())
                            .collect::<Result<_, _>>()?,
                    )
                }
                b'H' => {
                    let count = self.reader.int()?;
                    let columns: Vec<_> = (0..count)
                        .map(|_| {
                            let name = self.reader.text()?.unwrap_or_default();
                            let type_name = self.reader.text()?.unwrap_or_default();
                            let kind = match self.reader.byte()? {
                                b'n' => ValueKind::Number,
                                b'b' => ValueKind::Bool,
                                b'd' => ValueKind::Date,
                                b'j' => ValueKind::Json,
                                b'x' => ValueKind::Binary,
                                _ => ValueKind::Text,
                            };

                            Ok(Column::new(name, type_name.to_lowercase(), kind))
                        })
                        .collect::<std::io::Result<_>>()?;

                    kinds = columns.iter().map(|column: &Column| column.kind).collect();

                    Told::Columns(columns)
                }
                b'V' => Told::Cells(
                    kinds
                        .iter()
                        .map(|kind| self.reader.cell(*kind))
                        .collect::<Result<_, _>>()?,
                ),
                b'E' => Told::End,
                b'A' => Told::Affected(self.reader.long()?),
                b'W' => Told::Notice(self.reader.text()?.unwrap_or_default()),
                _ => return Err(std::io::Error::other("it does not speak as the bridge")),
            };

            if !is_enough && on(told) == Flow::Enough {
                is_enough = true;
                self.shared.stop();
            }
        }
    }

    fn error(&mut self) -> std::io::Result<DbError> {
        let state = self.reader.text()?.unwrap_or_default();
        let number = self.reader.int()?;
        let message = self.reader.text()?.unwrap_or_default();
        let why = self.reader.text()?;
        let is_over = self.reader.byte()? == 1;

        if is_over {
            self.shared.is_over.store(true, Ordering::Release);
        }

        Ok(failed(self.engine, &state, number, &message, why, is_over))
    }

    /// The rows of a catalog, as texts.
    fn rows(&mut self, what: u8, texts: &[Option<&str>]) -> Result<Vec<Row>, DbError> {
        let mut rows = Vec::new();
        let mut room = tree::Room::default();
        let mut full = None;

        self.ask(what, texts, |told| {
            if let Told::Row(row) = told {
                if let Err(error) = room.take_row(&row) {
                    full = Some(error);

                    return Flow::Enough;
                }
                rows.push(row);
            }

            Flow::More
        })?;

        full.map_or(Ok(rows), Err)
    }

    /// The same, of what not every driver knows: nothing, when it does not.
    fn maybe(&mut self, what: u8, texts: &[Option<&str>]) -> Result<Vec<Row>, DbError> {
        match self.rows(what, texts) {
            Err(error) if !error.is_fatal() => Ok(Vec::new()),
            told => told,
        }
    }
}

/// The code and the words of `[SQLCODE: <-29>:<Field not found>] ... [%msg: < Field 'X'>]`:
/// the same the native engine gives.
fn said_by_iris(message: &str) -> Option<(&str, &str)> {
    let (code, rest) = message.split_once("[SQLCODE: <")?.1.split_once(">:<")?;
    let usual = rest.split_once(">]").map_or(rest, |(text, _)| text);
    let own = rest
        .split_once("[%msg: <")
        .and_then(|(_, text)| text.rsplit_once(">]"))
        .map(|(text, _)| text.split('^').next().unwrap_or(text).trim());

    Some((code, own.filter(|text| !text.is_empty()).unwrap_or(usual)))
}

/// An error of a driver, as this program tells it.
fn failed(
    engine: EngineKind,
    state: &str,
    number: i32,
    message: &str,
    why: Option<String>,
    is_over: bool,
) -> DbError {
    // the code that is known of each engine
    let code = match engine {
        EngineKind::SqlServer | EngineKind::MySql | EngineKind::Iris if number != 0 => {
            number.to_string()
        }
        EngineKind::Jdbc if state.is_empty() && number != 0 => number.to_string(),
        _ => state.to_string(),
    };
    let kind = if state == "57014" {
        Trouble::Cancelled
    } else if is_over || state.starts_with("08") {
        Trouble::Lost
    } else {
        Trouble::Server
    };

    // IRIS says its own code, and what matters, inside of what it says
    if let Some((code, text)) = (engine == EngineKind::Iris)
        .then(|| said_by_iris(message))
        .flatten()
    {
        return DbError::new(kind, text).with_code(code);
    }

    DbError::new(kind, message)
        .with_code(code)
        .with_hint(why.filter(|why| !message.contains(why.as_str())))
}

/// Why a connection was not opened, by what every driver says alike.
fn cause_of(state: &str, error: &DbError) -> Option<Cause> {
    let text = format!(
        "{} {}",
        error.message,
        error.hint.as_deref().unwrap_or_default()
    )
    .to_lowercase();
    let says = |words: &[&str]| words.iter().any(|word| text.contains(word));

    match state {
        "IM002" | "IM003" => return Some(Cause::Driver),
        "28000" | "28P01" => return Some(Cause::Login),
        "3D000" => return Some(Cause::Database),
        _ => {}
    }

    if says(&["unknownhost", "unknown host"]) {
        Some(Cause::Host)
    } else if says(&["pkix", "sslhandshake", "certificate", "not support ssl"]) {
        Some(Cause::Certificate)
    } else if says(&["invalid username", "login denied", "access denied", "invalid password"]) {
        Some(Cause::Login)
    } else if says(&["connection refused", "refused the connection"]) {
        Some(Cause::Port)
    } else if says(&["timed out", "timeout"]) {
        Some(Cause::Timeout)
    } else {
        None
    }
}

/// A session with a JDBC driver.
pub(super) struct Jdbc {
    worker: Worker<Bridge>,
    shared: Arc<Shared>,
    engine: EngineKind,
    /// The namespace of IRIS, that is where the session is.
    database: String,
    _program: Program,
}

impl Jdbc {
    /// Opens a session, that is ready to be asked.
    pub async fn open(opening: &Opening, launch: &Launch) -> Result<Self, DbError> {
        let connection = &opening.connection;
        let engine = connection.engine;
        let to = address(connection, &opening.password)?;

        // the driver goes there by itself, and says little of the way
        if engine != EngineKind::Jdbc {
            drop(wire::reach(connection).await?);
        }

        let mut child = command(launch).spawn().map_err(|error| {
            DbError::connect(format!(
                "Java could not be started ({}): {error}",
                launch.java.display()
            ))
            .with_code("jdbcJava")
            .with_cause(Some(Cause::Driver))
        })?;
        let (input, output, words) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
        // from here on it ends with who waits for it
        let program = Program(Mutex::new(child));
        let (Some(input), Some(output)) = (input, output) else {
            return Err(DbError::connect("the driver cannot be spoken with"));
        };
        let shared = Arc::new(Shared {
            input: Mutex::new(input),
            asked: AtomicI32::new(0),
            is_stopped: AtomicBool::new(false),
            is_over: AtomicBool::new(false),
            said: Mutex::default(),
        });

        // it is read all along: a program whose words nobody takes stops
        if let Some(mut words) = words {
            let shared = shared.clone();

            std::thread::spawn(move || {
                let mut part = [0; 1024];

                while let Ok(size @ 1..) = words.read(&mut part) {
                    let mut said = shared.said.lock();

                    if said.len() < SAID {
                        said.push_str(&String::from_utf8_lossy(&part[..size]));
                    }
                }
            });
        }

        let bridge = Bridge {
            reader: Reader(BufReader::with_capacity(64 * 1024, output)),
            shared: shared.clone(),
            engine,
            next: 0,
        };
        let class = launch.class.clone();
        let jars: Vec<_> = launch
            .jars
            .iter()
            .map(|jar| jar.to_string_lossy().into_owned())
            .collect();
        // who signs, besides the ones this machine trusts
        let ca = (connection.tls == TlsMode::Verify || engine == EngineKind::Jdbc)
            .then(|| connection.ca_file.trim().to_string());
        let is_read_only = connection.read_only;
        let (worker, ()) = Worker::start(move || {
            let mut bridge = bridge;
            let count = jars.len().to_string();
            let mut texts = vec![
                class.as_deref(),
                Some(to.url.as_str()),
                ca.as_deref(),
                Some(if is_read_only { "1" } else { "0" }),
                to.first,
                Some(count.as_str()),
            ];

            texts.extend(jars.iter().map(|jar| Some(jar.as_str())));
            for (name, value) in &to.properties {
                texts.extend([Some(name.as_str()), Some(value.as_str())]);
            }

            bridge.ask(b'O', &texts, |_| Flow::More).map_err(|error| {
                let state = error.code.clone().unwrap_or_default();
                let mut error = error.explained(engine);

                if error.cause.is_none() {
                    let cause = cause_of(&state, &error);

                    error = error.with_cause(cause);
                }
                error.kind = Trouble::Connect;

                error
            })?;

            Ok((bridge, ()))
        })
        .await?;

        cause::passed(Stage::Credentials);

        Ok(Self {
            worker,
            shared,
            engine,
            database: connection.database.trim().to_string(),
            _program: program,
        })
    }
}

/// The catalog and the schema a path is in, as the drivers of an engine take them.
fn place(engine: EngineKind, path: &[Step]) -> (Option<String>, Option<String>) {
    let of = |kind| named(path, kind).map(String::from);
    let schema = of(NodeKind::Schema);

    match engine {
        // the database, or the namespace, is where the session is
        EngineKind::Postgres | EngineKind::Iris => (None, schema),
        EngineKind::MySql => (of(NodeKind::Database), None),
        _ => (of(NodeKind::Database), schema),
    }
}

/// Whether something of the list of tables is one a person reads.
fn is_table(kind: &str) -> bool {
    !["INDEX", "SEQUENCE", "TYPE", "TOAST"]
        .iter()
        .any(|other| kind.contains(other))
}

/// A type with its size, when it says something: `varchar(20)`, `numeric(12,2)`.
fn type_of(name: &str, size: &str, digits: &str, kind: i32) -> String {
    let name = name.to_lowercase();
    let size: i64 = size.parse().unwrap_or(0);

    if name.contains('(') || !(1..100_000).contains(&size) {
        return name;
    }

    match kind {
        // CHAR, VARCHAR, NCHAR, NVARCHAR, BINARY, VARBINARY
        1 | 12 | -15 | -9 | -2 | -3 => format!("{name}({size})"),
        // NUMERIC, DECIMAL
        2 | 3 => match digits.parse().unwrap_or(0) {
            0 => format!("{name}({size})"),
            digits => format!("{name}({size},{digits})"),
        },
        _ => name,
    }
}

/// A column, from what the drivers say of it after its schema and its table.
fn column(row: &[Option<String>]) -> ColumnInfo {
    let of = |index| tree::text(row, index);

    ColumnInfo {
        name: of(2).to_string(),
        type_name: type_of(of(3), of(4), of(5), of(6).parse().unwrap_or(0)),
        nullable: of(7) != "0",
        default: Some(of(8).to_string()).filter(|text| !text.is_empty()),
        ..ColumnInfo::default()
    }
}

/// Whether a schema is one a server has for itself: not to complete with.
fn is_of_the_system(schema: &str) -> bool {
    matches!(
        schema.to_ascii_lowercase().as_str(),
        "information_schema" | "pg_catalog" | "sys" | "performance_schema" | "mysql"
    ) || schema.starts_with('%')
}

fn table(bridge: &mut Bridge, path: &[Step], name: &str) -> Result<Vec<Node>, DbError> {
    let (catalog, schema) = place(bridge.engine, path);
    let of = [catalog.as_deref(), schema.as_deref(), Some(name)];
    let mut columns: Vec<_> = bridge
        .rows(b'D', &of)?
        .iter()
        .map(|row| column(row))
        .collect();
    let mut indexes: Vec<(String, Vec<String>, bool)> = Vec::new();

    if named(path, NodeKind::View).is_none() {
        for row in bridge.maybe(b'K', &of)? {
            for column in &mut columns {
                column.primary_key |= column.name == tree::text(&row, 0);
            }
        }
        for row in bridge.maybe(b'G', &of)? {
            // in MySQL a database is what others call a schema
            let to: Vec<_> = [if schema.is_none() { 1 } else { 2 }, 3, 4]
                .into_iter()
                .map(|index| tree::text(&row, index))
                .filter(|part| !part.is_empty())
                .collect();

            for column in &mut columns {
                if column.name == tree::text(&row, 0) {
                    column.foreign_key.get_or_insert_with(|| to.join("."));
                }
            }
        }
        for row in bridge.maybe(b'N', &of)? {
            let (name, column) = (tree::text(&row, 0), tree::text(&row, 1));

            // the statistics of the table come with its indexes
            if name.is_empty() || column.is_empty() {
                continue;
            }

            let is_unique = matches!(
                tree::text(&row, 2).to_ascii_lowercase().as_str(),
                "0" | "f" | "false"
            );

            match indexes.iter_mut().find(|(other, ..)| other == name) {
                Some((_, columns, _)) => columns.push(column.to_string()),
                None => indexes.push((name.to_string(), vec![column.to_string()], is_unique)),
            }
        }
    }

    Ok(columns
        .into_iter()
        .map(Node::of_column)
        .chain(indexes.into_iter().map(|(name, columns, is_unique)| {
            Node::new(NodeKind::Index, name).with_detail(format!(
                "{}({})",
                if is_unique { "unique " } else { "" },
                columns.join(", ")
            ))
        }))
        .collect())
}

fn objects(bridge: &mut Bridge, path: &[Step]) -> Result<Vec<Node>, DbError> {
    let (catalog, schema) = place(bridge.engine, path);
    let of = [catalog.as_deref(), schema.as_deref()];
    let mut nodes: Vec<_> = bridge
        .rows(b'T', &of)?
        .iter()
        .filter_map(|row| {
            let kind = tree::text(row, 0).to_ascii_uppercase();

            is_table(&kind).then(|| {
                Node::new(
                    if kind.contains("VIEW") {
                        NodeKind::View
                    } else {
                        NodeKind::Table
                    },
                    tree::text(row, 1),
                )
            })
        })
        .collect();
    let mut routines: Vec<String> = Vec::new();

    for what in [b'P', b'F'] {
        for row in bridge.maybe(what, &of)? {
            // SQL Server says which one of its group it is
            let name = tree::text(&row, 0);

            routines.push(name.split(';').next().unwrap_or(name).to_string());
        }
    }
    routines.sort();
    routines.dedup();
    nodes.extend(
        routines
            .into_iter()
            .map(|name| Node::new(NodeKind::Routine, name)),
    );

    Ok(nodes)
}

fn names(rows: &[Row], kind: NodeKind) -> Vec<Node> {
    let mut names: Vec<_> = rows
        .iter()
        .map(|row| tree::text(row, 0))
        .filter(|name| !name.is_empty())
        .collect();

    names.sort_unstable();
    names.dedup();

    names.into_iter().map(|name| Node::new(kind, name)).collect()
}

/// What is under a branch, with the same steps the native engine has.
fn children(bridge: &mut Bridge, database: &str, path: &[Step]) -> Result<Vec<Node>, DbError> {
    if let Some(name) = named(path, NodeKind::Table).or_else(|| named(path, NodeKind::View)) {
        return table(bridge, path, name);
    }

    let has_schema = named(path, NodeKind::Schema).is_some();
    let has_database = named(path, NodeKind::Database).is_some();

    match bridge.engine {
        EngineKind::Iris if !has_database => Ok(vec![Node::new(NodeKind::Database, database)]),
        EngineKind::MySql | EngineKind::SqlServer if !has_database => {
            Ok(names(&bridge.rows(b'C', &[])?, NodeKind::Database))
        }
        EngineKind::Postgres | EngineKind::SqlServer | EngineKind::Iris if !has_schema => {
            let (catalog, _) = place(bridge.engine, path);

            Ok(names(
                &bridge.rows(b'S', &[catalog.as_deref()])?,
                NodeKind::Schema,
            ))
        }
        EngineKind::Jdbc if !has_schema && !has_database => {
            // not every engine has them, and some only have the one that is above
            let schemas = names(&bridge.maybe(b'S', &[None])?, NodeKind::Schema);

            if !schemas.is_empty() {
                return Ok(schemas);
            }

            let catalogs = names(&bridge.maybe(b'C', &[])?, NodeKind::Database);

            if catalogs.is_empty() {
                objects(bridge, path)
            } else {
                Ok(catalogs)
            }
        }
        _ => objects(bridge, path),
    }
}

fn columns(bridge: &mut Bridge, path: &[Step]) -> Result<Vec<TableColumns>, DbError> {
    let (catalog, schema) = place(bridge.engine, path);
    let mut tables: Vec<TableColumns> = Vec::new();
    let mut count = 0;

    bridge.ask(
        b'D',
        &[catalog.as_deref(), schema.as_deref(), None],
        |told| {
            let Told::Row(row) = told else {
                return Flow::More;
            };
            let of = if bridge_has_schema(catalog.as_deref(), schema.as_deref()) {
                catalog.as_deref().unwrap_or_default()
            } else {
                tree::text(&row, 0)
            };

            if schema.is_none() && is_of_the_system(of) {
                return Flow::More;
            }
            count += 1;

            let table = tree::text(&row, 1);
            let is_same = tables
                .last()
                .is_some_and(|last| last.schema == of && last.table == table);

            if !is_same {
                tables.push(TableColumns {
                    schema: of.to_string(),
                    table: table.to_string(),
                    columns: Vec::new(),
                });
            }
            if let Some(last) = tables.last_mut() {
                last.columns.push(column(&row));
            }

            if count < tree::MAX_COLUMNS {
                Flow::More
            } else {
                Flow::Enough
            }
        },
    )?;

    Ok(tables)
}

/// Whether what is told of a table has the database in the place of its schema (MySQL).
fn bridge_has_schema(catalog: Option<&str>, schema: Option<&str>) -> bool {
    catalog.is_some() && schema.is_none()
}

/// Where PostgreSQL says an error is, which its driver leaves at the end of the message.
fn placed(mut error: DbError, text: &str) -> DbError {
    let Some((message, place)) = error.message.rsplit_once("Position: ") else {
        return error;
    };
    let Ok(place) = place.trim().parse::<usize>() else {
        return error;
    };

    error.message = message.trim().to_string();

    error.with_position(Some(Position::of_char(text, place.saturating_sub(1))))
}

fn run(
    bridge: &mut Bridge,
    text: &str,
    risk: Risk,
    output: &Output,
) -> Result<(), DbError> {
    let Limits {
        max_rows,
        max_cell,
        whole_binary,
        ..
    } = output.limits;
    let is_read = risk == Risk::Read;
    let yes = |is: bool| Some(if is { "1" } else { "0" });
    // one more, to know that there are more
    // and none told when it is all that there is: some have a top of their own
    let most = if max_rows < 1_000_000 {
        max_rows as i32 + 1
    } else {
        0
    };
    let cell = i32::try_from(max_cell).unwrap_or(i32::MAX);
    let mut affected: Option<u64> = None;

    bridge.ask(
        b'R',
        &[
            Some(text),
            yes(is_read),
            Some(&most.to_string()),
            Some(&cell.to_string()),
            yes(whole_binary),
        ],
        |told| {
            match told {
                Told::Columns(columns) => output.columns(columns),
                Told::Cells(cells) => {
                    if output.row(cells) == Flow::Enough && is_read {
                        return Flow::Enough;
                    }
                }
                Told::Affected(count) => {
                    if let Ok(count) = u64::try_from(count) {
                        affected = Some(affected.unwrap_or(0) + count);
                    }
                }
                Told::Notice(text) => output.notice(text),
                Told::End | Told::Row(_) => {}
            }

            Flow::More
        },
    )?;

    if let Some(count) = affected.filter(|_| !is_read) {
        output.affected(count);
    }

    Ok(())
}

#[async_trait]
impl Session for Jdbc {
    async fn server(&self) -> Result<String, DbError> {
        let rows = self.worker.ask(|bridge| bridge.rows(b'I', &[])).await?;
        let of = |index| {
            rows.first()
                .map(|row| tree::text(row, index).trim().to_string())
                .unwrap_or_default()
        };

        Ok(format!("{} {} (JDBC: {} {})", of(0), of(1), of(2), of(3)))
    }

    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError> {
        let path = path.to_vec();
        let database = self.database.clone();

        self.worker
            .ask(move |bridge| children(bridge, &database, &path))
            .await
    }

    async fn columns(&self, path: &[Step]) -> Result<Vec<TableColumns>, DbError> {
        let path = path.to_vec();

        self.worker.ask(move |bridge| columns(bridge, &path)).await
    }

    async fn ddl(&self, path: &[Step]) -> Result<String, DbError> {
        let table = named(path, NodeKind::Table)
            .ok_or_else(|| DbError::unsupported("by JDBC only a table is told"))?;
        let (catalog, schema) = place(self.engine, path);

        Ok(tree::create_table(
            self.engine,
            &[
                catalog.as_deref().unwrap_or_default(),
                schema.as_deref().unwrap_or_default(),
                table,
            ],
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
        let shared = self.shared.clone();

        shared.is_stopped.store(false, Ordering::Release);

        let ran = self
            .worker
            .ask(move |bridge| {
                run(bridge, &text, risk, &output).map_err(|error| placed(error, &text))
            })
            .await;

        // a driver may take being stopped for having ended
        if shared.is_stopped.load(Ordering::Acquire) {
            return Err(DbError::new(Trouble::Cancelled, "it was stopped"));
        }

        ran
    }

    async fn cancel(&self) {
        self.shared.is_stopped.store(true, Ordering::Release);

        // its input may be full: it is not waited for here
        let shared = self.shared.clone();

        let _ = tokio::task::spawn_blocking(move || shared.stop()).await;
    }

    fn is_alive(&self) -> bool {
        !self.shared.is_over.load(Ordering::Acquire)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn to(engine: EngineKind, change: impl FnOnce(&mut Connection)) -> Result<Address, DbError> {
        let mut connection = Connection {
            engine,
            host: "db.test".into(),
            user: "ana".into(),
            database: "my shop".into(),
            driver: "jdbc".into(),
            ..Connection::default()
        };

        change(&mut connection);

        address(&connection, &Password::new("w&rd;x=1"))
    }

    fn has(address: &Address, name: &str, value: &str) -> bool {
        address
            .properties
            .iter()
            .any(|(one, other)| one == name && other == value)
    }

    #[test]
    fn each_engine_is_told_where_to_go_and_the_password_is_not_in_its_address() {
        for (engine, url) in [
            (EngineKind::Postgres, "jdbc:postgresql://db.test:5432/my%20shop"),
            (EngineKind::SqlServer, "jdbc:sqlserver://db.test:1433"),
            (EngineKind::MySql, "jdbc:mysql://db.test:3306/my%20shop"),
            // its superserver, and not the port of its web
            (EngineKind::Iris, "jdbc:IRIS://db.test:1972/my shop"),
        ] {
            let told = to(engine, |_| ()).unwrap();

            assert_eq!(told.url, url);
            assert!(has(&told, "password", "w&rd;x=1"), "{engine:?}");
        }
    }

    #[test]
    fn iris_says_its_own_code_inside_of_its_words() {
        let told = |text| {
            let error = failed(EngineKind::Iris, "HY000", 29, text, None, false);

            (error.code.unwrap(), error.message)
        };

        assert_eq!(
            told("[SQLCODE: <-29>:<Field not found in the applicable tables>]\r\n[Location: <Prepare>]\r\n[%msg: < Field 'X' not found in the applicable tables^SELECT x FROM>]"),
            ("-29".into(), "Field 'X' not found in the applicable tables".into())
        );
        assert_eq!(
            told("[SQLCODE: <-99>:<Privilege violation>]"),
            ("-99".into(), "Privilege violation".into())
        );
        assert_eq!(told("other"), ("29".into(), "other".into()));
    }

    #[test]
    fn what_a_driver_cannot_check_is_refused_and_not_left_unchecked() {
        assert!(has(&to(EngineKind::Postgres, |_| ()).unwrap(), "sslmode", "verify-full"));
        assert!(has(
            &to(EngineKind::MySql, |_| ()).unwrap(),
            "sslMode",
            "VERIFY_IDENTITY"
        ));
        for engine in [EngineKind::Postgres, EngineKind::MySql] {
            assert!(to(engine, |one| one.by_port = Some(4000)).is_err());
            assert!(to(engine, |one| one.tls_name = "other".into()).is_err());
            assert!(to(engine, |one| {
                one.by_port = Some(4000);
                one.tls = TlsMode::Insecure;
            })
            .is_ok());
        }

        // this one is told the name
        let tunnel = to(EngineKind::SqlServer, |one| one.by_port = Some(4000)).unwrap();

        assert_eq!(tunnel.url, "jdbc:sqlserver://127.0.0.1:4000");
        assert!(has(&tunnel, "hostNameInCertificate", "db.test"));
        assert!(has(&tunnel, "trustServerCertificate", "false"));
        assert!(to(EngineKind::Iris, |one| one.tls = TlsMode::Insecure).is_err());
    }

    #[test]
    fn a_session_that_only_reads_is_asked_for_where_there_is_one() {
        for engine in [EngineKind::Postgres, EngineKind::MySql] {
            assert!(to(engine, |_| ()).unwrap().first.unwrap().contains("READ ONLY"));
            assert!(to(engine, |one| one.read_only = false).unwrap().first.is_none());
        }
    }

    #[test]
    fn what_a_person_wrote_is_over_what_is_usual() {
        let told = to(EngineKind::Postgres, |one| {
            one.jdbc_properties = "ApplicationName = Mine\n\nnothing\nloginTimeout=5".into();
        })
        .unwrap();

        assert!(has(&told, "ApplicationName", "Mine"));
        assert!(!has(&told, "ApplicationName", "Vektora"));
        assert!(has(&told, "loginTimeout", "5"));
    }

    #[test]
    fn an_error_says_what_kind_it_is_and_where() {
        let error = failed(
            EngineKind::Postgres,
            "42703",
            0,
            "ERROR: column \"x\" does not exist\n  Position: 8",
            None,
            false,
        );
        let error = placed(error, "SELECT x");

        assert_eq!(error.kind, Trouble::Server);
        assert_eq!(error.code.as_deref(), Some("42703"));
        assert_eq!(error.message, "ERROR: column \"x\" does not exist");
        assert_eq!(error.position, Some(Position { line: 1, column: 8 }));

        let lost = failed(EngineKind::Jdbc, "08006", 0, "gone", None, false);

        assert_eq!(lost.kind, Trouble::Lost);

        // the number is the code people know of these
        let login = failed(EngineKind::SqlServer, "S0001", 18456, "Login failed", None, true);

        assert_eq!(
            Cause::of(EngineKind::SqlServer, &login),
            Some(Cause::Login)
        );
    }

    #[test]
    fn why_it_was_not_opened_is_known_by_what_drivers_say() {
        for (state, text, cause) in [
            ("IM002", "there is no JDBC driver in the jar", Cause::Driver),
            ("28000", "no", Cause::Login),
            ("72000", "ORA-01017: invalid username/password; logon denied", Cause::Login),
            ("08001", "java.net.UnknownHostException: x", Cause::Host),
            ("08006", "PKIX path building failed", Cause::Certificate),
            ("08001", "Connection refused: connect", Cause::Port),
        ] {
            assert_eq!(cause_of(state, &DbError::connect(text)), Some(cause), "{text}");
        }
    }

    #[test]
    fn a_type_has_its_size_when_it_says_something() {
        assert_eq!(type_of("VARCHAR", "20", "", 12), "varchar(20)");
        assert_eq!(type_of("numeric", "12", "2", 2), "numeric(12,2)");
        assert_eq!(type_of("text", "2147483647", "", 12), "text");
        assert_eq!(type_of("int4", "10", "0", 4), "int4");
        assert_eq!(type_of("NUMBER(5)", "5", "0", 3), "number(5)");
    }

    #[test]
    fn the_bridge_is_the_one_of_its_source() {
        use sha2::{Digest, Sha256};

        let source = include_str!("../../jdbc/Bridge.java").replace("\r\n", "\n");

        assert_eq!(
            hex(&Sha256::digest(source.as_bytes())),
            include_str!("../../jdbc/bridge.source").trim(),
            "build it again: node scripts/build-jdbc-bridge.mjs"
        );
    }
}
