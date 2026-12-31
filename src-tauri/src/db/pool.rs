//! The sessions that are open, by connection: one to look around, and one for each editor,
//! so that its transaction, its tables of a while and the database it uses stay with it.

use std::collections::HashMap;
use std::future::Future;
use std::pin::{pin, Pin};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tokio::sync::watch;

use super::blueprint::Blueprint;
use super::cause::{self, Cause, Progress, Stage};
use super::edit::{self, Edit, Outcome};
use super::error::{DbError, Trouble};
use super::risk::{self, Risk};
use super::script::{self, Statement};
use super::session::{self, Opening, Session};
use super::settings::{Connection, EngineKind, Hidden, Password};
use super::tree::{Node, Step, TableColumns};
use super::tunnel::{self, Tunnel};
use super::value::{Event, Limits, Output, Sink};
use super::wire;
use crate::http_net::Network;

/// How long a server is waited for, to be reached and to tell what it has.
const BROWSE: Duration = Duration::from_secs(60);
/// Where the browser of SQL Server tells the port of an instance.
const INSTANCES: u16 = 1434;
/// How long a session stays with nobody using it: the one to look around, and the one of
/// an editor, that may have something of its own.
const IDLE: Duration = Duration::from_secs(5 * 60);
const IDLE_EDITOR: Duration = Duration::from_secs(30 * 60);
/// How long the changes to some rows may take, with what others have of them, and how long
/// a server is waited for to say that it kept them.
const EDIT: Duration = Duration::from_secs(30);
/// How many times a server is asked to stop, a second apart, before it is left alone.
const STOPS: usize = 5;
/// The code of what waits for a person to say yes.
const TO_CONFIRM: &str = "toConfirm";

/// What a connection is opened with.
#[derive(Debug, Clone)]
pub struct Access {
    pub connection: Connection,
    pub password: Password,
    pub network: Arc<Network>,
    pub times: Times,
    /// The JDBC driver it goes by; nothing for the native way.
    pub jdbc: Option<super::jdbc::Launch>,
}

/// How long things are waited for, and what is done when a session is lost.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Times {
    pub connect: Duration,
    /// How long a session stays with nobody using it; nothing for the usual.
    pub idle: Option<Duration>,
    /// Whether an editor whose session was lost gets another by itself.
    pub reconnects: bool,
}

impl Default for Times {
    fn default() -> Self {
        Self {
            connect: Duration::from_secs(30),
            idle: None,
            reconnects: true,
        }
    }
}

/// How a script is run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RunOptions {
    pub limits: Limits,
    /// How long a statement may take, in milliseconds; nothing measures it for a zero.
    pub timeout_ms: u64,
    /// The worst the person said yes to. It opens nothing in a connection that only reads.
    pub allowed: Risk,
    /// Whether what comes after an error is run.
    pub continue_on_error: bool,
}

impl Default for RunOptions {
    fn default() -> Self {
        Self {
            limits: Limits::default(),
            timeout_ms: 60_000,
            allowed: Risk::Write,
            continue_on_error: false,
        }
    }
}

/// What a server says of itself, and how far it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub server: String,
    /// How long it took to be in, and to answer once in.
    pub connect_ms: u64,
    pub latency_ms: u64,
}

/// A session that is open, and what has to be known of its connection.
struct Live {
    session: Box<dyn Session>,
    connection: Connection,
    hidden: Hidden,
    /// The database it was opened in, when it is not the one of the connection.
    database: Option<String>,
    times: Times,
    /// The way it goes by, that closes after it.
    _tunnel: Option<Arc<Tunnel>>,
}

/// The place of a session: empty until it is needed.
struct Slot {
    /// Who holds it is who uses the session.
    live: tokio::sync::Mutex<Option<Live>>,
    /// Told to stop what goes on.
    stop: watch::Sender<bool>,
    /// Whether the last session went wrong, for who comes next to know.
    is_left: AtomicBool,
    used: Mutex<Instant>,
    /// How long it stays unused, when its connection says so.
    idle: Mutex<Option<Duration>>,
}

impl Slot {
    fn new() -> Self {
        Self {
            live: tokio::sync::Mutex::new(None),
            stop: watch::Sender::new(false),
            is_left: AtomicBool::new(false),
            used: Mutex::new(Instant::now()),
            idle: Mutex::default(),
        }
    }
}

/// Something that is being asked of a session.
type Doing<'a, T> = Pin<Box<dyn Future<Output = Result<T, DbError>> + Send + 'a>>;

/// A connection, and the editor that has a session of its own in it.
type Key = (String, Option<String>);

/// Tells how to open a connection by its id. It may wait (for a store of passwords).
type Source = Box<dyn Fn(&str) -> Result<Access, DbError> + Send + Sync>;

struct Inner {
    source: Source,
    slots: Mutex<HashMap<Key, Arc<Slot>>>,
    /// The editors whose session was closed under them, for not being used or because the
    /// connection was closed: the next thing they run is told it is in a new one.
    left: Mutex<std::collections::HashSet<Key>>,
    is_swept: Mutex<bool>,
}

/// The sessions of all the connections. Its calls are for the runtime of the app, and not
/// for the thread of the window.
#[derive(Clone)]
pub struct Pool(Arc<Inner>);

/// Opens a session, telling nothing hidden when it cannot.
async fn open(access: Access, database: Option<&str>) -> Result<Live, DbError> {
    let Access {
        mut connection,
        password,
        network,
        times,
        jdbc,
    } = access;
    let engine = connection.engine;

    // the one that was chosen in the tree: the same server, with the same user
    if let Some(database) = database {
        connection.database = database.to_string();
    }

    connection.check()?;
    // for the drivers that ask for the one of the process; another before is as good
    let _ = tokio_rustls::rustls::crypto::aws_lc_rs::default_provider().install_default();

    let hidden = Hidden::of(&connection, &password);
    let opened = async {
        if let Some(instance) = connection.option("instance").map(String::from) {
            if engine == EngineKind::SqlServer && connection.port == 0 {
                connection.port = instance_port(connection.host(), &instance).await?;
            }
        }

        let tunnel = if connection.has_tunnel() {
            Some(tunnel::open(&connection, times.connect).await?)
        } else {
            None
        };

        connection.by_port = tunnel.as_ref().map(|tunnel| tunnel.port);

        let opening = Opening {
            connection: connection.clone(),
            password,
            network,
            jdbc,
        };
        let session = session::open(&opening).await?;

        cause::passed(Stage::Database);
        begin(session.as_ref(), &opening.connection).await?;

        Ok((session, tunnel))
    };
    let (session, tunnel) = tokio::time::timeout(times.connect, opened)
        .await
        .unwrap_or_else(|_| {
            Err(DbError::connect(format!(
                "the server did not answer in {} seconds",
                times.connect.as_secs()
            ))
            .with_cause(Some(Cause::Timeout)))
        })
        .map_err(|error: DbError| error.explained(engine).cleaned(&hidden))?;

    Ok(Live {
        session,
        connection,
        hidden,
        database: database.map(String::from),
        times,
        _tunnel: tunnel,
    })
}

/// Asks the machine of SQL Server which port an instance listens on.
async fn instance_port(host: &str, instance: &str) -> Result<u16, DbError> {
    let failed = |why: &str| {
        DbError::connect(format!(
            "the port of the instance {instance} is not known: {why}. Write it, if you know it"
        ))
        .with_cause(Some(Cause::Port))
    };
    let asked = async {
        let socket = tokio::net::UdpSocket::bind(("0.0.0.0", 0)).await?;
        let mut question = vec![4];
        let mut answer = vec![0; 2048];

        question.extend_from_slice(instance.as_bytes());
        question.push(0);
        socket.connect((host, INSTANCES)).await?;
        socket.send(&question).await?;

        let size = socket.recv(&mut answer).await?;

        answer.truncate(size);
        std::io::Result::Ok(answer)
    };
    let answer = tokio::time::timeout(Duration::from_secs(4), asked)
        .await
        .map_err(|_| failed("SQL Server Browser does not answer"))?
        .map_err(|error| failed(&error.to_string()))?;

    port_in(&answer).ok_or_else(|| failed("it is not one of that machine, or it has no TCP"))
}

/// The port in what the browser of SQL Server answers: `...;tcp;1433;;`, after three bytes.
fn port_in(answer: &[u8]) -> Option<u16> {
    let text = String::from_utf8_lossy(answer.get(3..)?).to_lowercase();
    let mut words = text.split(';');

    words.find(|word| *word == "tcp")?;
    words.next()?.parse().ok()
}

/// Runs what a connection asks to be run as soon as it is open. One that only reads runs
/// nothing else than what reads.
async fn begin(session: &dyn Session, connection: &Connection) -> Result<(), DbError> {
    let output = Output::new(Arc::new(|_| ()), Limits::default());

    for statement in script::split(connection.engine, &connection.init_sql) {
        let verdict = risk::judge(connection.engine, &statement.text);

        if connection.read_only && verdict.risk != Risk::Read {
            return Err(DbError::new(
                Trouble::Refused,
                format!(
                    "this connection only reads, and what is run when it opens may write: {}",
                    verdict.reason
                ),
            ));
        }
        session
            .run(&statement, verdict.risk, &output)
            .await
            .map_err(|mut error| {
                error.message = format!("what is run when it opens failed: {}", error.message);
                error.position = None;

                error
            })?;
    }

    Ok(())
}

async fn about(live: &Live, connect: Duration) -> Result<ServerInfo, DbError> {
    let begun = Instant::now();
    let server = tokio::time::timeout(live.times.connect, live.session.server())
        .await
        .unwrap_or_else(|_| Err(DbError::connect("the server does not answer")))
        .map_err(|error| error.cleaned(&live.hidden))?;

    Ok(ServerInfo {
        server,
        connect_ms: millis(connect),
        latency_ms: millis(begun.elapsed()),
    })
}

fn millis(time: Duration) -> u64 {
    u64::try_from(time.as_millis()).unwrap_or(u64::MAX)
}

/// Tries a connection that may not be kept yet, with a session that is closed at once.
/// Each step is told as it is taken.
pub async fn test(access: Access, progress: Progress) -> Result<ServerInfo, DbError> {
    let begun = Instant::now();
    let connection = access.connection.clone();
    let live = cause::listening(progress, async {
        // the drivers of these connect by themselves, and say nothing of the way
        if matches!(connection.engine, EngineKind::MySql | EngineKind::MongoDb)
            // by JDBC it is reached before its driver is
            && access.jdbc.is_none()
            && !connection.has_tunnel()
            && !connection.is_on("srv")
            && !connection.host.contains(',')
        {
            connection.check()?;
            tokio::time::timeout(access.times.connect, wire::reach(&connection))
                .await
                .unwrap_or_else(|_| {
                    Err(DbError::connect("the server did not answer in time")
                        .with_cause(Some(Cause::Timeout)))
                })?;
        }

        open(access, None).await
    })
    .await?;
    let info = about(&live, begun.elapsed()).await;

    live.session.close().await;

    info
}

/// Waits for something of a session, and has the server stop it when it is told to or when
/// it takes too long. The second value is whether the session is still good.
async fn guarded<T>(
    session: &dyn Session,
    work: impl Future<Output = Result<T, DbError>>,
    stop: &mut watch::Receiver<bool>,
    time: Option<Duration>,
) -> (Result<T, DbError>, bool) {
    let mut work = pin!(work);
    let too_long = async {
        match time {
            Some(time) => tokio::time::sleep(time).await,
            None => std::future::pending().await,
        }
    };
    let why = tokio::select! {
        result = &mut work => return (result, session.is_alive()),
        _ = stop.wait_for(|stop| *stop) => DbError::new(Trouble::Cancelled, "it was stopped"),
        () = too_long => DbError::new(
            Trouble::TimedOut,
            format!(
                "it took more than {} seconds and was stopped",
                time.unwrap_or_default().as_secs_f32()
            ),
        ),
    };

    for _ in 0..STOPS {
        let asked = async {
            let _ = tokio::time::timeout(Duration::from_secs(5), session.cancel()).await;

            tokio::time::sleep(Duration::from_secs(1)).await;
        };

        tokio::select! {
            result = &mut work => {
                // it may have ended by itself while it was told
                return (result.map_err(|_| why), session.is_alive());
            }
            () = asked => {}
        }
    }

    (
        Err(why.with_hint(Some(
            "the server did not say it stopped: the session was left, and it may go on there"
                .into(),
        ))),
        false,
    )
}

impl Pool {
    /// A pool that opens each connection, when it is first needed, with what `source` says
    /// of its id.
    pub fn new(
        source: impl Fn(&str) -> Result<Access, DbError> + Send + Sync + 'static,
    ) -> Self {
        Self(Arc::new(Inner {
            source: Box::new(source),
            slots: Mutex::default(),
            left: Mutex::default(),
            is_swept: Mutex::default(),
        }))
    }

    #[cfg(test)]
    pub(super) fn access(&self, id: &str) -> Result<Access, DbError> {
        (self.0.source)(id)
    }

    fn slot(&self, id: &str, editor: Option<&str>) -> Arc<Slot> {
        self.sweep();

        let key = (id.to_string(), editor.map(String::from));
        let was_left = self.0.left.lock().remove(&key);
        let slot = self
            .0
            .slots
            .lock()
            .entry(key)
            .or_insert_with(|| Arc::new(Slot::new()))
            .clone();

        if was_left {
            slot.is_left.store(true, Ordering::Relaxed);
        }

        *slot.used.lock() = Instant::now();

        slot
    }

    /// Begins to look, every minute, for the sessions nobody uses.
    fn sweep(&self) {
        let mut is_swept = self.0.is_swept.lock();

        if *is_swept {
            return;
        }
        *is_swept = true;

        let inner: Weak<Inner> = Arc::downgrade(&self.0);

        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(60)).await;

                let Some(inner) = inner.upgrade() else {
                    return;
                };

                Self(inner).close_idle(IDLE, IDLE_EDITOR).await;
            }
        });
    }

    /// Closes what was not used for some time, and is not doing anything.
    pub(super) async fn close_idle(&self, browsing: Duration, editing: Duration) {
        let mut idle = Vec::new();

        let mut left = Vec::new();

        self.0.slots.lock().retain(|key, slot| {
            let own = *slot.idle.lock();
            // an editor may have something of its own open: it waits at least the usual
            let most = match (key.1.is_some(), own) {
                (true, own) => own.unwrap_or(editing).max(editing),
                (false, own) => own.unwrap_or(browsing),
            };
            let is_idle = slot.used.lock().elapsed() >= most;

            if !is_idle {
                return true;
            }

            // one that is held is being used; nobody else can take it while the list is
            match slot.live.try_lock() {
                Ok(mut live) => {
                    // an editor may have a transaction open in it: it is told, the next time
                    if live.is_some() && key.1.is_some() {
                        left.push(key.clone());
                    }
                    idle.extend(live.take());

                    false
                }
                Err(_) => true,
            }
        });
        self.0.left.lock().extend(left);

        for live in idle {
            live.session.close().await;
        }
    }

    /// Opens the session of a slot when it has none that is good, in a database when one is
    /// said. One that is in another is closed: what it had open is gone, and it is told.
    async fn ready<'a>(
        &self,
        id: &str,
        live: &'a mut Option<Live>,
        database: Option<&str>,
    ) -> Result<(&'a Live, bool), DbError> {
        let is_other = live
            .as_ref()
            .is_some_and(|live| live.session.is_alive() && live.database.as_deref() != database);
        let is_gone = live.as_ref().is_some_and(|live| !live.session.is_alive());
        let was_lost = is_other || is_gone;

        if is_gone && live.as_ref().is_some_and(|live| !live.times.reconnects) {
            // the next time it opens another: who asks for it knows by then
            *live = None;

            return Err(DbError::lost(
                "the session was lost, with its transaction: run it again to open another",
            ));
        }

        if is_other {
            if let Some(old) = live.take() {
                old.session.close().await;
            }
        }
        if was_lost {
            *live = None;
        }
        if live.is_none() {
            let pool = self.clone();
            let id = id.to_string();
            let access = tauri::async_runtime::spawn_blocking(move || (pool.0.source)(&id))
                .await
                .map_err(|_| DbError::settings("the connection could not be read"))??;

            *live = Some(open(access, database).await?);
        }

        live.as_ref()
            .map(|live| (live, was_lost))
            .ok_or_else(|| DbError::lost("the session is closed"))
    }

    /// Does something with the session to look around.
    async fn browse<T>(
        &self,
        id: &str,
        work: impl for<'a> FnOnce(&'a dyn Session) -> Doing<'a, T> + Send,
    ) -> Result<T, DbError> {
        let slot = self.slot(id, None);
        let mut live = slot.live.lock().await;

        slot.stop.send_replace(false);

        let mut stop = slot.stop.subscribe();
        let (now, _) = self.ready(id, &mut live, None).await?;

        *slot.idle.lock() = now.times.idle;

        let hidden = now.hidden.clone();
        let session = now.session.as_ref();
        let (result, is_good) = guarded(session, work(session), &mut stop, Some(BROWSE)).await;

        if !is_good {
            *live = None;
        }
        *slot.used.lock() = Instant::now();

        result.map_err(|error| error.cleaned(&hidden))
    }

    /// Opens a connection to look around, or sees that it is still open.
    pub async fn connect(&self, id: &str) -> Result<ServerInfo, DbError> {
        let slot = self.slot(id, None);
        let mut live = slot.live.lock().await;
        let begun = Instant::now();
        let (now, _) = self.ready(id, &mut live, None).await?;

        *slot.idle.lock() = now.times.idle;

        let info = about(now, begun.elapsed()).await;

        // the next call opens another
        if info.is_err() {
            *live = None;
        }

        info
    }

    /// What is under a branch of the tree; the root, for an empty path.
    pub async fn children(&self, id: &str, path: &[Step]) -> Result<Vec<Node>, DbError> {
        let path = path.to_vec();

        self.browse(id, |session| Box::pin(async move { session.children(&path).await }))
            .await
    }

    /// The tables of a schema or a database with their columns, to complete with.
    pub async fn columns_for_completion(
        &self,
        id: &str,
        path: &[Step],
    ) -> Result<Vec<TableColumns>, DbError> {
        let path = path.to_vec();

        self.browse(id, |session| Box::pin(async move { session.columns(&path).await }))
            .await
    }

    /// What a schema or a database is made of besides its columns, to draw it.
    pub async fn blueprint(&self, id: &str, path: &[Step]) -> Result<Blueprint, DbError> {
        let path = path.to_vec();

        self.browse(id, |session| Box::pin(async move { session.blueprint(&path).await }))
            .await
    }

    /// How a table or a view is made.
    pub async fn ddl(&self, id: &str, path: &[Step]) -> Result<String, DbError> {
        let path = path.to_vec();

        self.browse(id, |session| Box::pin(async move { session.ddl(&path).await }))
            .await
    }

    /// Runs a script in the session of an editor, telling all that happens to `sink`. All of
    /// it is looked at first: when something of it may not be run, nothing is. With a
    /// `database`, the session of the editor is opened in it and not in the one of the
    /// connection: the namespace of IRIS, the database of MongoDB.
    pub async fn run(
        &self,
        id: &str,
        editor: &str,
        database: Option<&str>,
        script: &str,
        options: RunOptions,
        sink: Sink,
    ) -> Result<(), DbError> {
        let database = database.map(str::trim).filter(|name| !name.is_empty());
        let slot = self.slot(id, Some(editor));
        let Ok(mut live) = slot.live.try_lock() else {
            return Err(DbError::new(
                Trouble::Busy,
                "this editor is already running something",
            ));
        };

        slot.stop.send_replace(false);

        let mut stop = slot.stop.subscribe();
        let opened = tokio::select! {
            opened = self.ready(id, &mut live, database) => opened,
            _ = stop.wait_for(|stop| *stop) => {
                Err(DbError::new(Trouble::Cancelled, "it was stopped"))
            }
        };
        let (now, was_lost) = opened?;

        *slot.idle.lock() = now.times.idle;

        let was_lost = slot.is_left.swap(false, Ordering::Relaxed) || was_lost;
        let (result, is_good) = run(now, script, options, sink, &mut stop, was_lost).await;

        if !is_good {
            *live = None;
            slot.is_left.store(true, Ordering::Relaxed);
        }
        *slot.used.lock() = Instant::now();

        result
    }

    /// Changes some rows of a table, all of them or none, in a session that is opened for it
    /// and closed after: the one of an editor may have a transaction of the person.
    pub async fn edit(
        &self,
        id: &str,
        editor: &str,
        database: Option<&str>,
        changes: &Edit,
    ) -> Result<Outcome, DbError> {
        let session = format!("edit:{editor}");
        // apart from the stack: the way through a driver is a deep one
        let result = Box::pin(self.edit_in(id, &session, database, changes)).await;

        // one that is busy is of the changes that are being made
        if !matches!(&result, Err(error) if error.kind == Trouble::Busy) {
            self.close_editor(id, &session).await;
        }

        result
    }

    async fn edit_in(
        &self,
        id: &str,
        session: &str,
        database: Option<&str>,
        changes: &Edit,
    ) -> Result<Outcome, DbError> {
        let database = database.map(str::trim).filter(|name| !name.is_empty());
        let slot = self.slot(id, Some(session));
        let Ok(mut live) = slot.live.try_lock() else {
            return Err(DbError::new(
                Trouble::Busy,
                "the changes before these are still being saved",
            ));
        };
        let (now, _) = self.ready(id, &mut live, database).await?;

        edit::check(&now.connection)?;

        let mut stop = slot.stop.subscribe();
        let session = now.session.as_ref();
        let mut place = None;
        let work = async {
            edit::change(session, now.connection.engine, changes)
                .await
                .map_err(|(at, error)| {
                    place = at;

                    error
                })
        };
        let (made, is_good) = guarded(session, work, &mut stop, Some(EDIT)).await;

        if let Err(error) = made {
            // a session that is let go takes its transaction with it
            if is_good {
                let _ = tokio::time::timeout(EDIT, edit::take_back(session)).await;
            }

            return Ok(Outcome::Failed {
                at: place,
                error: error.cleaned(&now.hidden),
            });
        }

        // from here on it is not stopped: nobody would know what became of it
        let kept = tokio::time::timeout(EDIT, edit::keep(session))
            .await
            .unwrap_or_else(|_| Err(edit::in_doubt("the server did not answer in time")));

        Ok(match kept {
            Ok(()) => Outcome::Saved {
                rows: changes.changes.len(),
            },
            Err(error) => Outcome::Failed {
                at: None,
                error: error.cleaned(&now.hidden),
            },
        })
    }

    /// Stops what an editor runs, or what is looked for when there is no editor. Gives
    /// whether there was something.
    pub fn cancel(&self, id: &str, editor: Option<&str>) -> bool {
        let slot = self
            .0
            .slots
            .lock()
            .get(&(id.to_string(), editor.map(String::from)))
            .cloned();

        slot.is_some_and(|slot| {
            let is_busy = slot.live.try_lock().is_err();

            if is_busy {
                slot.stop.send_replace(true);
            }

            is_busy
        })
    }

    /// Closes some sessions; what they do is stopped. With `tells`, the editors that had
    /// one are told the next time they run something: they may go on being used.
    async fn close_all_of(&self, is_one: impl Fn(&Key) -> bool, tells: bool) {
        let mut closed = Vec::new();

        self.0.slots.lock().retain(|key, slot| {
            let is_kept = !is_one(key);

            if !is_kept {
                closed.push((key.clone(), slot.clone()));
            }

            is_kept
        });
        for (key, slot) in closed {
            slot.stop.send_replace(true);

            // who holds it lets it go when it stops, and the last one closes it
            let held = slot.live.try_lock();
            let is_busy = held.is_err();
            let live = held.ok().and_then(|mut live| live.take());

            if tells && key.1.is_some() && (is_busy || live.is_some()) {
                self.0.left.lock().insert(key);
            }
            if let Some(live) = live {
                live.session.close().await;
            }
        }
    }

    /// Closes the session of an editor, which is gone. What it did not commit is lost.
    pub async fn close_editor(&self, id: &str, editor: &str) {
        let key = (id.to_string(), Some(editor.to_string()));

        self.0.left.lock().remove(&key);
        self.close_all_of(|one| *one == key, false).await;
    }

    /// Closes all the sessions of a connection. It is also what makes new settings count.
    pub async fn close(&self, id: &str) {
        self.close_all_of(|(of, _)| of == id, true).await;
    }

    /// Closes everything.
    pub async fn close_all(&self) {
        self.close_all_of(|_| true, false).await;
        self.0.left.lock().clear();
    }
}

/// Why a statement may not be run; nothing when it may.
fn refusal(live: &Live, statement: &Statement, options: &RunOptions) -> Option<DbError> {
    let verdict = risk::judge(live.connection.engine, &statement.text);

    if statement.text.contains('\0') {
        return Some(DbError::unsupported("it has a letter that cannot be sent"));
    }
    if live.connection.read_only && verdict.risk != Risk::Read {
        return Some(
            DbError::new(
                Trouble::Refused,
                format!(
                    "this connection only reads, and this may write: {}",
                    verdict.reason
                ),
            )
            .with_position(Some(statement.at)),
        );
    }
    if verdict.risk > options.allowed {
        return Some(
            DbError::new(Trouble::Refused, verdict.reason)
                .with_code(TO_CONFIRM)
                .with_position(Some(statement.at)),
        );
    }

    None
}

async fn run(
    live: &Live,
    text: &str,
    options: RunOptions,
    sink: Sink,
    stop: &mut watch::Receiver<bool>,
    was_lost: bool,
) -> (Result<(), DbError>, bool) {
    let engine = live.connection.engine;
    let hidden = live.hidden.clone();
    let sink: Sink = Arc::new(move |event| {
        sink(match event {
            // a server may repeat what it was told
            Event::Notice { statement, text } => Event::Notice {
                statement,
                text: hidden.clean(&text),
            },
            event => event,
        });
    });
    let output = Output::new(sink, options.limits);
    let statements = script::split(engine, text);
    let time = (options.timeout_ms > 0).then(|| Duration::from_millis(options.timeout_ms));
    let mut first_error = None;

    for (index, statement) in statements.iter().enumerate() {
        if let Some(error) = refusal(live, statement, &options) {
            let error = error.cleaned(&live.hidden);

            output.tell(Event::Failed {
                statement: index,
                error: error.clone(),
                elapsed_ms: 0,
            });

            return (Err(error), true);
        }
    }

    for (index, statement) in statements.iter().enumerate() {
        let risk = risk::classify(engine, &statement.text);
        let begun = Instant::now();

        output.begin(index);
        output.tell(Event::Started {
            statement: index,
            text: statement.text.clone(),
            line: statement.at.line,
            risk,
        });
        if was_lost && index == 0 {
            output.notice(
                "the session was lost and this is a new one: its transaction and its tables of \
                 a while are gone",
            );
        }

        let session = live.session.as_ref();
        let work = async {
            for _ in 0..statement.times {
                session.run(statement, risk, &output).await?;
            }

            Ok(())
        };
        let (result, is_good) = guarded(session, work, stop, time).await;

        output.end_result();

        let elapsed_ms = millis(begun.elapsed());

        match result {
            Ok(()) => output.tell(Event::Done {
                statement: index,
                affected: output.total_affected(),
                elapsed_ms,
            }),
            Err(error) => {
                let mut error = error.cleaned(&live.hidden);

                // of the statement, and now of the script
                error.position = error.position.map(|place| place.from(statement.at));
                output.tell(Event::Failed {
                    statement: index,
                    error: error.clone(),
                    elapsed_ms,
                });

                let is_over = !is_good
                    || !options.continue_on_error
                    || error.kind == Trouble::Cancelled
                    || error.is_fatal();

                first_error.get_or_insert(error);
                if is_over {
                    return (first_error.map_or(Ok(()), Err), is_good);
                }
            }
        }
        if *stop.borrow() {
            return (
                Err(DbError::new(Trouble::Cancelled, "it was stopped")),
                is_good,
            );
        }
    }

    (first_error.map_or(Ok(()), Err), true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_port_of_an_instance_is_read() {
        let answer = b"\x05\x40\x00ServerName;DB;InstanceName;SALES;IsClustered;No;Version;16.0.1;tcp;50123;;";

        assert_eq!(port_in(answer), Some(50123));
        assert_eq!(port_in(b"\x05\x00\x00ServerName;DB;np;x;;"), None);
        assert_eq!(port_in(b""), None);
    }
}
