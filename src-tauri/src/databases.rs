//! The connections to databases a person keeps, and what the page asks of them. What may be
//! known of a connection is in a file beside the settings; its password is in the store of
//! the system, tied to where it goes: a program that can write the file cannot have it sent
//! to another server. No password comes back to the page, and no agent is given any of this.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::sync::Notify;

use crate::db::{
    self, Access, Blueprint, Connection, DbError, Edit, EngineKind, Event, Node, Outcome, Password, Pool, Risk, RunOptions,
    Progress, ServerInfo, Stage, Statement, Step, TableColumns, Times, Trouble,
};
use crate::http_net::Network;
use crate::vault::Vault;
use crate::AppState;

/// The file of the connections, beside the settings.
const FILE: &str = "databases.json";

/// What the passwords are kept as, in the store of the system.
const KIND: &str = "database";

pub(crate) type DbResult<T> = Result<T, DbError>;

/// A connection, with what only the page makes use of.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Saved {
    #[serde(flatten)]
    pub connection: Connection,
    /// Whether others depend on what it holds: each thing that writes is asked about.
    pub production: bool,
    /// The colour of its mark, and the folder of the tree it is in; empty for none.
    pub color: String,
    pub folder: String,
}

/// A connection as the page sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedInfo {
    #[serde(flatten)]
    pub saved: Saved,
    pub has_password: bool,
}

/// What is kept of a password: it, and where it may be sent.
#[derive(Serialize, Deserialize)]
struct Kept {
    password: String,
    to: String,
}

/// Where a connection goes and how it is protected, as one text.
fn target(connection: &Connection) -> String {
    let mut parts = vec![
        serde_json::json!(connection.engine),
        connection.host().into(),
        connection.port().into(),
        connection.user.clone().into(),
        serde_json::json!(connection.options),
        serde_json::json!(connection.tls),
        connection.file.clone().into(),
        connection.odbc.clone().into(),
        connection.url_prefix.clone().into(),
    ];

    // only what is written: a password that was kept before there were any of these is
    // still good
    for (name, value) in [
        ("ca", &connection.ca_file),
        ("cert", &connection.client_cert),
        ("key", &connection.client_key),
        ("name", &connection.tls_name),
        ("ssh", &connection.ssh_host),
        ("jdbc", &connection.jdbc_driver),
        ("address", &connection.jdbc_url),
        ("properties", &connection.jdbc_properties),
    ] {
        if !value.trim().is_empty() {
            parts.push(serde_json::json!([name, value.trim()]));
        }
    }

    serde_json::Value::Array(parts).to_string()
}

/// The connections of a folder of settings.
pub struct Store<'a> {
    file: PathBuf,
    vault: &'a Vault,
}

impl<'a> Store<'a> {
    /// The ones of a folder, their passwords in the given vault.
    pub fn new(dir: &Path, vault: &'a Vault) -> Self {
        Self {
            file: dir.join(FILE),
            vault,
        }
    }

    fn read(&self) -> DbResult<Vec<Saved>> {
        match std::fs::read_to_string(&self.file) {
            Ok(text) => serde_json::from_str(&text).map_err(|error| {
                DbError::settings(format!("{} is not valid: {error}", self.file.display()))
            }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(DbError::settings(format!(
                "could not read {}: {error}",
                self.file.display()
            ))),
        }
    }

    /// Writes the file whole, or leaves the one there was.
    fn write(&self, all: &[Saved]) -> DbResult<()> {
        let failed = |error: std::io::Error| {
            DbError::settings(format!("could not write {}: {error}", self.file.display()))
        };
        let text = serde_json::to_string_pretty(all)
            .map_err(|error| DbError::settings(error.to_string()))?;
        let beside = self.file.with_extension("json.new");

        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir).map_err(failed)?;
        }
        std::fs::write(&beside, text + "\n").map_err(failed)?;
        std::fs::rename(&beside, &self.file).map_err(failed)
    }

    fn kept(&self, id: &str) -> DbResult<Option<Kept>> {
        Ok(self
            .vault
            .read_long(KIND, id)
            .map_err(DbError::settings)?
            .and_then(|text| serde_json::from_str(&text).ok()))
    }

    /// The password of a connection, when it was given for where it goes now.
    fn password(&self, connection: &Connection) -> DbResult<Password> {
        match self.kept(&connection.id)? {
            None => Ok(Password::default()),
            Some(kept) if kept.to == target(connection) => Ok(Password::new(kept.password)),
            Some(_) => Err(DbError::settings(
                "the password was given for another server or user: write it again",
            )
            .with_code("passwordAgain")),
        }
    }

    /// The connections, in the order they are kept.
    pub fn list(&self) -> DbResult<Vec<SavedInfo>> {
        Ok(self
            .read()?
            .into_iter()
            .map(|saved| SavedInfo {
                has_password: matches!(self.kept(&saved.connection.id), Ok(Some(_))),
                saved,
            })
            .collect())
    }

    /// A connection and its password, to be opened.
    pub fn open(&self, id: &str) -> DbResult<(Connection, Password)> {
        let connection = self
            .read()?
            .into_iter()
            .map(|saved| saved.connection)
            .find(|connection| connection.id == id)
            .ok_or_else(|| DbError::settings("the connection is not kept any more"))?;
        let password = self.password(&connection)?;

        Ok((connection, password))
    }

    /// Keeps a connection, in its place when there was one. With no password given the one
    /// it has stays, as long as it goes to the same place; an empty one is taken away.
    pub fn save(&self, saved: Saved, password: Option<&str>) -> DbResult<()> {
        let connection = &saved.connection;

        connection.check()?;
        if connection.id.trim().is_empty() || connection.name.trim().is_empty() {
            return Err(DbError::settings("the connection needs a name"));
        }

        let mut all = self.read()?;

        match password {
            None => {
                self.password(connection)?;
            }
            Some("") => self
                .vault
                .forget_long(KIND, &connection.id)
                .map_err(DbError::settings)?,
            Some(password) => {
                let kept = serde_json::to_string(&Kept {
                    password: password.to_string(),
                    to: target(connection),
                })
                .map_err(|error| DbError::settings(error.to_string()))?;

                self.vault
                    .keep_long(KIND, &connection.id, &kept)
                    .map_err(DbError::settings)?;
            }
        }

        match all
            .iter_mut()
            .find(|other| other.connection.id == saved.connection.id)
        {
            Some(other) => *other = saved,
            None => all.push(saved),
        }

        self.write(&all)
    }

    /// Forgets a connection and its password. The database is left as it is.
    pub fn remove(&self, id: &str) -> DbResult<()> {
        let mut all = self.read()?;

        self.vault
            .forget_long(KIND, id)
            .map_err(DbError::settings)?;
        all.retain(|saved| saved.connection.id != id);

        self.write(&all)
    }
}

/// The connections of the person.
fn store(state: &AppState) -> Store<'_> {
    Store::new(&crate::config::config_dir(), &state.vault)
}

/// What a connection is opened with: its JDBC driver, when it goes by one. Which way it
/// goes is written in it, for its port to be the one of that way.
fn access(state: &AppState, mut connection: Connection, password: Password) -> DbResult<Access> {
    let config = state.config.lock().data.jdbc.clone();
    let jdbc = crate::jdbc::launch(&config, &connection)?;

    connection.driver = if jdbc.is_some() { "jdbc" } else { "native" }.into();

    Ok(Access {
        times: times(state, &connection),
        network: network(state),
        connection,
        password,
        jdbc,
    })
}

pub(crate) fn network(state: &AppState) -> Arc<Network> {
    let config = state.config.lock().http.network.clone();

    Arc::new(Network::new(&config, &state.vault))
}

/// How long things are waited for: what the connection says, or else the settings.
fn times(state: &AppState, connection: &Connection) -> Times {
    let config = state.config.lock().data.clone();
    let or = |own: u32, usual: u32| if own == 0 { usual } else { own };
    let connect = or(connection.connect_seconds, config.connect_seconds).clamp(1, 600);
    let idle = or(connection.idle_minutes, config.idle_minutes).clamp(1, 24 * 60);

    Times {
        connect: Duration::from_secs(connect.into()),
        idle: Some(Duration::from_secs(u64::from(idle) * 60)),
        reconnects: config.reconnect,
    }
}

/// The connections that are being tried, and how each one is told to stop.
fn tries() -> &'static Mutex<HashMap<String, Arc<Notify>>> {
    static TRIES: OnceLock<Mutex<HashMap<String, Arc<Notify>>>> = OnceLock::new();

    TRIES.get_or_init(Mutex::default)
}

/// The sessions that are open, made the first time they are asked for.
fn pool<'a>(app: &AppHandle, state: &'a AppState) -> &'a Pool {
    state.databases.get_or_init(|| {
        let app = app.clone();

        Pool::new(move |id| {
            let state = app.state::<AppState>();
            let (connection, password) = store(&state).open(id)?;

            access(&state, connection, password)
        })
    })
}

/// The sessions, for what goes on behind the page.
pub(crate) fn sessions<'a>(app: &AppHandle, state: &'a AppState) -> &'a Pool {
    pool(app, state)
}

/// A connection that is kept, and where it goes.
pub(crate) fn opened(state: &AppState, id: &str) -> DbResult<(Connection, String)> {
    let (connection, _) = store(state).open(id)?;
    let to = target(&connection);

    Ok((connection, to))
}

/// The connections there are.
#[tauri::command(async)]
pub fn db_list(state: State<'_, AppState>) -> DbResult<Vec<SavedInfo>> {
    store(&state).list()
}

/// Keeps a connection. What was open of it is closed: it may go somewhere else now.
#[tauri::command]
pub async fn db_save(
    app: AppHandle,
    state: State<'_, AppState>,
    connection: Saved,
    password: Option<String>,
) -> DbResult<Vec<SavedInfo>> {
    let id = connection.connection.id.clone();

    store(&state).save(connection, password.as_deref())?;
    pool(&app, &state).close(&id).await;

    store(&state).list()
}

/// Forgets a connection.
#[tauri::command]
pub async fn db_remove(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> DbResult<Vec<SavedInfo>> {
    store(&state).remove(&id)?;
    pool(&app, &state).close(&id).await;

    store(&state).list()
}

/// Tries a connection as it is written, before it is kept. With no password given, the one
/// it has is used. Each step is told as it is taken.
#[tauri::command]
pub async fn db_test(
    state: State<'_, AppState>,
    connection: Saved,
    password: Option<String>,
    on_step: Channel<Stage>,
) -> DbResult<ServerInfo> {
    let connection = connection.connection;
    let password = match password {
        Some(password) => Password::new(password),
        None => store(&state).password(&connection)?,
    };

    let id = connection.id.clone();
    let tried = db::test(
        access(&state, connection, password)?,
        told_by(on_step),
    );

    until_stopped(id, tried).await
}

/// Tells each step to the page; one that is gone is told nothing.
fn told_by(on_step: Channel<Stage>) -> Progress {
    Arc::new(move |stage| {
        let _ = on_step.send(stage);
    })
}

/// Waits for a connection to be opened, or for somebody to leave it.
async fn until_stopped<T>(
    id: String,
    opened: impl std::future::Future<Output = DbResult<T>>,
) -> DbResult<T> {
    let stop = Arc::new(Notify::new());

    tries().lock().insert(id.clone(), stop.clone());

    let told = tokio::select! {
        told = opened => told,
        () = stop.notified() => Err(DbError::new(Trouble::Cancelled, "it was stopped")),
    };
    let mut tries = tries().lock();

    // another try of the same one may have begun
    if tries.get(&id).is_some_and(|one| Arc::ptr_eq(one, &stop)) {
        tries.remove(&id);
    }

    told
}

/// The machines the person has in the settings of `ssh`, to go by one of them.
#[tauri::command(async)]
pub fn db_ssh_hosts() -> Vec<String> {
    crate::complete::machines()
        .into_iter()
        .map(|machine| machine.value)
        .collect()
}

/// Leaves a connection that is being opened, to try it or to use it.
#[tauri::command]
pub fn db_test_stop(id: String) {
    if let Some(stop) = tries().lock().remove(&id) {
        stop.notify_one();
    }
}

/// Opens a connection, or sees that it still is. Each step is told as it is taken.
#[tauri::command]
pub async fn db_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    on_step: Channel<Stage>,
) -> DbResult<ServerInfo> {
    let pool = pool(&app, &state);
    let opened = db::listening(told_by(on_step), pool.connect(&id));

    // apart from the form that may be trying the same one
    until_stopped(format!("open:{id}"), opened).await
}

/// What is under a branch of the tree of a connection.
#[tauri::command]
pub async fn db_children(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    path: Vec<Step>,
) -> DbResult<Vec<Node>> {
    pool(&app, &state).children(&id, &path).await
}

/// The tables of a branch with their columns, to complete with.
#[tauri::command]
pub async fn db_columns(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    path: Vec<Step>,
) -> DbResult<Vec<TableColumns>> {
    pool(&app, &state).columns_for_completion(&id, &path).await
}

/// What a branch is made of besides its columns: indexes, keys, views and routines.
#[tauri::command]
pub async fn db_blueprint(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    path: Vec<Step>,
) -> DbResult<Blueprint> {
    pool(&app, &state).blueprint(&id, &path).await
}

/// How a table or a view is made.
#[tauri::command]
pub async fn db_ddl(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    path: Vec<Step>,
) -> DbResult<String> {
    pool(&app, &state).ddl(&id, &path).await
}

/// What an editor asks to be run.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptRun {
    /// The connection, and the editor whose session it is.
    id: String,
    editor: String,
    /// Where the session is opened, when it is not where the connection begins.
    #[serde(default)]
    database: Option<String>,
    script: String,
    options: RunOptions,
}

/// Runs a script in the session of an editor, in the database it was opened for when there
/// is one. What happens is told as it does.
#[tauri::command]
pub async fn db_run(
    app: AppHandle,
    state: State<'_, AppState>,
    run: ScriptRun,
    on_event: Channel<Event>,
) -> DbResult<()> {
    let ScriptRun {
        id,
        editor,
        database,
        script,
        options,
    } = run;
    let sink = Arc::new(move |event| {
        // a page that is gone is told nothing
        let _ = on_event.send(event);
    });

    pool(&app, &state)
        .run(&id, &editor, database.as_deref(), &script, options, sink)
        .await
}

/// What a page asks to be changed in a table.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditAsk {
    id: String,
    /// The editor its rows are in.
    editor: String,
    #[serde(default)]
    database: Option<String>,
    #[serde(flatten)]
    edit: Edit,
}

/// Changes some rows of a table, all of them or none.
#[tauri::command]
pub async fn db_edit(
    app: AppHandle,
    state: State<'_, AppState>,
    ask: EditAsk,
) -> DbResult<Outcome> {
    pool(&app, &state)
        .edit(&ask.id, &ask.editor, ask.database.as_deref(), &ask.edit)
        .await
}

/// The statements some changes would be made with, for a person to read them before.
#[tauri::command]
pub fn db_edit_text(engine: EngineKind, edit: Edit) -> DbResult<Vec<String>> {
    db::edit::statements(engine, &edit)
}

/// Stops what an editor runs, or what the tree waits for.
#[tauri::command]
pub fn db_cancel(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    editor: Option<String>,
) -> bool {
    pool(&app, &state).cancel(&id, editor.as_deref())
}

/// Closes the session of an editor, or all of a connection. What was not committed is lost.
#[tauri::command]
pub async fn db_close(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    editor: Option<String>,
) -> DbResult<()> {
    let pool = pool(&app, &state);

    match editor {
        Some(editor) => pool.close_editor(&id, &editor).await,
        None => pool.close(&id).await,
    }

    Ok(())
}

/// A statement of a script, with what it may do.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Judged {
    #[serde(flatten)]
    statement: Statement,
    risk: Risk,
}

/// Where each statement of a script begins and ends, and what it may do: who asks before
/// they are run has all of them to show, and not only the first.
#[tauri::command]
pub fn db_split(engine: EngineKind, script: String) -> Vec<Judged> {
    db::split(engine, &script)
        .into_iter()
        .map(|statement| Judged {
            risk: db::classify(engine, &statement.text),
            statement,
        })
        .collect()
}

/// The data sources and the drivers of ODBC of this machine.
#[tauri::command(async)]
pub fn db_odbc_sources() -> DbResult<serde_json::Value> {
    #[cfg(windows)]
    return serde_json::to_value(db::odbc::sources()?)
        .map_err(|error| DbError::settings(error.to_string()));
    #[cfg(not(windows))]
    Err(DbError::unsupported("ODBC is only on Windows"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::MemoryStore;

    fn saved(host: &str) -> Saved {
        Saved {
            connection: Connection {
                id: "one".into(),
                name: "Shop".into(),
                host: host.into(),
                user: "ana".into(),
                ..Connection::default()
            },
            production: true,
            ..Saved::default()
        }
    }

    fn with_store(run: impl FnOnce(&Store<'_>, &Path)) {
        let dir = tempfile::TempDir::new().unwrap();
        let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());

        run(&Store::new(dir.path(), &vault), dir.path());
    }

    #[test]
    fn the_way_is_a_part_of_where_a_password_may_go() {
        let plain = saved("db.test").connection;
        let before = target(&plain);

        // as it was written before any of these was there
        assert_eq!(
            before,
            r#"["postgres","db.test",5432,"ana",{},"verify","","",""]"#
        );
        for change in [
            (|one: &mut Connection| one.ssh_host = "bastion".into()) as fn(&mut Connection),
            |one| one.ca_file = "a.pem".into(),
            |one| one.tls_name = "other".into(),
            |one| one.client_cert = "a.pem".into(),
            // it may say to go by another machine
            |one| one.jdbc_properties = "proxyHost=x".into(),
        ] {
            let mut other = plain.clone();

            change(&mut other);
            assert_ne!(target(&other), before);
        }

        // the page has the same
        let by_jdbc = Connection {
            engine: EngineKind::Jdbc,
            jdbc_driver: "oracle".into(),
            jdbc_properties: "a=b".into(),
            jdbc_url: "jdbc:oracle:x".into(),
            ..Connection::default()
        };

        assert_eq!(
            target(&by_jdbc),
            r#"["jdbc","localhost",0,"",{},"verify","","","",["jdbc","oracle"],["address","jdbc:oracle:x"],["properties","a=b"]]"#
        );

        // and what only says how long to wait is not
        let mut slow = plain.clone();

        slow.connect_seconds = 90;
        slow.init_sql = "SELECT 1".into();
        assert_eq!(target(&slow), before);
    }

    #[test]
    fn a_connection_is_kept_with_its_password_apart() {
        with_store(|store, dir| {
            store.save(saved("db.test"), Some("s3cret-word")).unwrap();

            let text = std::fs::read_to_string(dir.join(FILE)).unwrap();

            assert!(!text.contains("s3cret-word"));
            assert!(text.contains("\"readOnly\": true"));

            let listed = store.list().unwrap();

            assert!(listed[0].has_password);
            assert_eq!(listed[0].saved, saved("db.test"));
            assert!(store.open("one").unwrap().1 == Password::new("s3cret-word"));
        });
    }

    #[test]
    fn a_password_only_goes_where_it_was_given_for() {
        with_store(|store, dir| {
            store.save(saved("db.test"), Some("s3cret-word")).unwrap();

            // by the page, with no password written again
            let refused = store.save(saved("other.test"), None).unwrap_err();

            assert_eq!(refused.code.as_deref(), Some("passwordAgain"));
            assert_eq!(store.list().unwrap()[0].saved.connection.host, "db.test");

            // and by a program that writes the file
            let file = dir.join(FILE);
            let text = std::fs::read_to_string(&file).unwrap();

            for (from, to) in [("db.test", "other.test"), ("\"verify\"", "\"off\"")] {
                assert!(text.contains(from));
                std::fs::write(&file, text.replace(from, to)).unwrap();
                assert!(store.open("one").is_err(), "{to}");
            }
        });
    }

    #[test]
    fn a_new_name_keeps_the_password_and_an_empty_one_takes_it_away() {
        with_store(|store, _| {
            store.save(saved("db.test"), Some("s3cret-word")).unwrap();

            let mut renamed = saved("db.test");

            renamed.connection.name = "Store".into();
            renamed.connection.read_only = false;
            store.save(renamed, None).unwrap();
            assert_eq!(store.list().unwrap().len(), 1);
            assert!(store.list().unwrap()[0].has_password);

            store.save(saved("db.test"), Some("")).unwrap();
            assert!(!store.list().unwrap()[0].has_password);

            store.save(saved("db.test"), Some("other-word")).unwrap();
            store.remove("one").unwrap();
            assert!(store.list().unwrap().is_empty());
            assert!(store.open("one").is_err());
        });
    }

    #[test]
    fn one_that_says_too_little_or_has_a_password_in_it_is_not_kept() {
        with_store(|store, _| {
            let mut nameless = saved("db.test");

            nameless.connection.name = " ".into();
            assert!(store.save(nameless, None).is_err());
            assert!(store.save(saved("ana:word@db.test"), None).is_err());
            assert!(store.list().unwrap().is_empty());
        });
    }
}
