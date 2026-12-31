//! The tables that are being taken to a file while the person does something else: which ones
//! go now and which wait, how far each one is, and what is needed to go on after it was cut
//! or the app was closed. Each has a file of its own beside the state of the app, with the
//! key of the last row that was written: it stays in this machine and goes away at the end.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::databases::{opened, sessions, DbResult};
use crate::db::export::{
    self, files, unfinished, Checkpoint, Control, End, Pages, PoolPages, Spec, Strategy, Told,
};
use crate::db::{ColumnInfo, DbError, EngineKind, NodeKind, Step, Trouble};
use crate::AppState;

const EVENT: &str = "export://changed";
const GONE_EVENT: &str = "export://gone";
/// How often the page is told how far one is.
const TELL: Duration = Duration::from_millis(200);
/// How many that are over are remembered.
const REMEMBERED: usize = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JobState {
    /// Others go before it.
    Waiting,
    Running,
    /// It goes on when somebody says so.
    Paused,
    Failed,
    Done,
}

/// Why it stopped.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Why {
    /// What went wrong, by its kind: the words of the page are chosen by it.
    kind: Trouble,
    message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    code: Option<String>,
}

impl From<&DbError> for Why {
    fn from(error: &DbError) -> Self {
        Self {
            kind: error.kind,
            message: error.message.clone(),
            code: error.code.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Job {
    id: String,
    spec: Spec,
    engine: EngineKind,
    /// Where its connection went when it began: the rows of another are not mixed with these.
    to: String,
    state: JobState,
    at: Checkpoint,
    /// When it was asked for, and how long it has been at it, in milliseconds.
    created: u64,
    elapsed: u64,
    #[serde(default)]
    error: Option<Why>,
    /// Which try it is waiting for; 0 when nothing went wrong.
    #[serde(skip)]
    attempt: u32,
    /// The rows a second, of late.
    #[serde(skip)]
    speed: f64,
    /// The rows of one that is read in one go, that is not at any point to go on from.
    #[serde(skip)]
    seen: u64,
    #[serde(skip)]
    is_removed: bool,
}

/// What the page knows of one.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobInfo {
    id: String,
    spec: Spec,
    state: JobState,
    rows: u64,
    bytes: u64,
    page_rows: u32,
    created: u64,
    elapsed: u64,
    speed: f64,
    attempt: u32,
    error: Option<Why>,
    /// Whether it goes on from where it is, or only from the beginning.
    can_resume: bool,
    files: Vec<PathBuf>,
}

impl Job {
    fn info(&self) -> JobInfo {
        JobInfo {
            id: self.id.clone(),
            spec: self.spec.clone(),
            state: self.state,
            rows: self.at.rows.max(self.seen),
            bytes: self.at.bytes(),
            page_rows: self.at.page_rows,
            created: self.created,
            elapsed: self.elapsed,
            speed: self.speed,
            attempt: self.attempt,
            error: self.error.clone(),
            can_resume: self.can_resume(),
            files: files(&self.spec, self.at.part + 1),
        }
    }

    fn can_resume(&self) -> bool {
        self.spec.strategy != Strategy::Stream
            && self
                .error
                .as_ref()
                .is_none_or(|why| !matches!(why.code.as_deref(), Some("changed" | "key")))
    }

    fn unfinished(&self) -> Vec<PathBuf> {
        files(&self.spec, self.at.part + 1)
            .iter()
            .map(|file| unfinished(file))
            .chain((0..self.at.lanes.len()).flat_map(|lane| {
                let file = export::lane_file(&self.spec, lane);

                [unfinished(&file), file]
            }))
            .collect()
    }
}

/// What was told by one that was cut when the app was closed.
fn left(mut job: Job) -> Job {
    if matches!(job.state, JobState::Running | JobState::Waiting) {
        job.state = JobState::Paused;
    }

    job
}

/// All of them.
pub struct Exports {
    dir: PathBuf,
    jobs: Mutex<Vec<Job>>,
    going: Mutex<HashMap<String, (Arc<Control>, Arc<PoolPages>)>>,
}

impl Exports {
    /// The ones a folder remembers.
    pub fn open(dir: &Path) -> Self {
        let mut jobs: Vec<_> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.extension().is_some_and(|ending| ending == "json"))
            .filter_map(|path| std::fs::read_to_string(path).ok())
            .filter_map(|text| serde_json::from_str::<Job>(&text).ok())
            .map(left)
            .collect();

        jobs.sort_by_key(|job| job.created);

        Self {
            dir: dir.to_path_buf(),
            jobs: Mutex::new(jobs),
            going: Mutex::default(),
        }
    }

    fn file(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}.json"))
    }

    /// Writes one down whole, or leaves what there was.
    fn keep(&self, job: &Job) -> DbResult<()> {
        let failed = |error: std::io::Error| {
            DbError::settings(format!("how far it is could not be kept: {error}"))
        };
        let file = self.file(&job.id);
        let beside = file.with_extension("json.new");
        let text = serde_json::to_string(job).map_err(|error| DbError::settings(error.to_string()))?;

        std::fs::create_dir_all(&self.dir).map_err(failed)?;
        std::fs::write(&beside, text).map_err(failed)?;
        std::fs::rename(&beside, &file).map_err(failed)
    }

    /// Changes one, and gives how it is then.
    fn change(&self, id: &str, change: impl FnOnce(&mut Job)) -> Option<Job> {
        let mut jobs = self.jobs.lock();
        let job = jobs.iter_mut().find(|job| job.id == id)?;

        change(job);

        Some(job.clone())
    }

    fn forget(&self, id: &str) {
        self.jobs.lock().retain(|job| job.id != id);
        let _ = std::fs::remove_file(self.file(id));
    }

    /// The next one that may begin: it is running from now on.
    fn next(&self, most: usize) -> Option<Job> {
        let mut jobs = self.jobs.lock();

        if jobs
            .iter()
            .filter(|job| job.state == JobState::Running)
            .count()
            >= most
        {
            return None;
        }

        let job = jobs.iter_mut().find(|job| job.state == JobState::Waiting)?;

        job.state = JobState::Running;
        job.error = None;
        job.attempt = 0;
        job.seen = 0;

        Some(job.clone())
    }

    /// Forgets the oldest of the ones that are over.
    fn tidy(&self) {
        let old: Vec<_> = {
            let jobs = self.jobs.lock();
            let done: Vec<_> = jobs
                .iter()
                .filter(|job| job.state == JobState::Done)
                .map(|job| job.id.clone())
                .collect();

            done.iter()
                .take(done.len().saturating_sub(REMEMBERED))
                .cloned()
                .collect()
        };

        for id in old {
            self.forget(&id);
        }
    }
}

fn exports(state: &AppState) -> &Exports {
    state
        .exports
        .get_or_init(|| Exports::open(&crate::config::data_dir().join("exports")))
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|time| u64::try_from(time.as_millis()).ok())
        .unwrap_or_default()
}

fn tell(app: &AppHandle, job: &Job) {
    let _ = if job.is_removed {
        app.emit(GONE_EVENT, &job.id)
    } else {
        app.emit(EVENT, job.info())
    };
}

/// Begins the ones that may, one after another.
fn go_on(app: &AppHandle) {
    let state = app.state::<AppState>();
    let most = state.config.lock().data.export.at_once.clamp(1, 8) as usize;

    while let Some(job) = exports(&state).next(most) {
        tell(app, &job);

        let app = app.clone();

        tauri::async_runtime::spawn(async move {
            work(&app, job).await;
            go_on(&app);
        });
    }
}

/// Takes one to its end, or to where it stops.
async fn work(app: &AppHandle, job: Job) {
    let state = app.state::<AppState>();
    let all = exports(&state);
    let id = job.id.clone();
    let control = Arc::new(Control::default());
    let pages = Arc::new(PoolPages::new(
        sessions(app, &state).clone(),
        job.spec.connection.clone(),
        job.spec.database.clone(),
        format!("export:{id}"),
    ));

    all.going
        .lock()
        .insert(id.clone(), (control.clone(), pages.clone()));
    // it may have been told to stop before there was anything to be told
    if all.change(&id, |_| ()).is_none_or(|job| job.state != JobState::Running) {
        control.stop();
    }

    let begun = Instant::now();
    let before = job.elapsed;
    let heard = {
        let app = app.clone();
        let id = id.clone();
        let last = Mutex::new((Instant::now(), job.at.rows, None::<Instant>));

        Arc::new(move |told: Told| {
            let state = app.state::<AppState>();
            let all = exports(&state);
            let mut last = last.lock();
            let is_page = matches!(told, Told::Page(_));
            let is_again = matches!(told, Told::Again { .. });
            let job = all.change(&id, |job| {
                let elapsed = u64::try_from(begun.elapsed().as_millis()).unwrap_or_default();

                job.elapsed = before + elapsed;
                match told {
                    Told::Page(at) => {
                        job.at = at;
                        job.attempt = 0;
                        job.error = None;
                    }
                    Told::Rows { rows, .. } => job.seen = rows,
                    Told::Again { attempt, error, .. } => {
                        job.attempt = attempt;
                        job.error = Some(Why::from(&error));
                    }
                }

                let rows = job.at.rows.max(job.seen);
                let time = last.0.elapsed().as_secs_f64();

                if time >= 1.0 {
                    #[allow(clippy::cast_precision_loss)]
                    let speed = rows.saturating_sub(last.1) as f64 / time;

                    // a page that is slow does not say that all of it is
                    job.speed = if job.speed == 0.0 {
                        speed
                    } else {
                        job.speed * 0.7 + speed * 0.3
                    };
                    last.0 = Instant::now();
                    last.1 = rows;
                }
            });
            let Some(job) = job else {
                return;
            };

            // what is not noted down is only written again
            if is_page && job.spec.strategy != Strategy::Stream {
                let _ = all.keep(&job);
            }
            if is_again || last.2.is_none_or(|told| told.elapsed() >= TELL) {
                last.2 = Some(Instant::now());
                tell(&app, &job);
            }
        })
    };
    let ended = match opened(&state, &job.spec.connection) {
        Ok((_, to)) if to != job.to => Err(DbError::settings(
            "the connection goes to another place than when it began: it has to begin again",
        )
        .with_code("changed")),
        Ok(_) => {
            export::run(
                job.engine,
                &job.spec,
                job.at.clone(),
                pages.clone(),
                &control,
                heard,
            )
            .await
        }
        Err(error) => Err(error),
    };

    pages.close().await;
    all.going.lock().remove(&id);

    let job = all.change(&id, |job| {
        job.elapsed = before + u64::try_from(begun.elapsed().as_millis()).unwrap_or_default();
        job.attempt = 0;
        match &ended {
            Ok(End::Done) => {
                job.state = JobState::Done;
                job.error = None;
                // the values of the key were only to go on
                job.at.last.clear();
                job.at.lanes.clear();
            }
            Ok(End::Paused) => job.state = JobState::Paused,
            Err(error) => {
                job.state = JobState::Failed;
                job.error = Some(Why::from(error));
            }
        }
    });

    match job {
        Some(job) if job.is_removed => {
            throw_away(&job);
            all.forget(&id);
            tell(app, &job);
        }
        Some(job) => {
            let _ = all.keep(&job);
            tell(app, &job);
            all.tidy();
        }
        None => {}
    }
}

/// Takes out the files that were being written: only this program gave them that name.
fn throw_away(job: &Job) {
    for file in job.unfinished() {
        let _ = std::fs::remove_file(file);
    }
}

/// What a table can be read by.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    engine: EngineKind,
    columns: Vec<ColumnInfo>,
    strategy: Strategy,
    keys: Vec<String>,
    /// Whether its key can be cut in stretches, to read many at once.
    has_stretches: bool,
}

/// Where the files are left when the person chose no folder.
#[tauri::command(async)]
pub fn export_folder(state: State<'_, AppState>) -> String {
    let chosen = state.config.lock().data.export.folder.trim().to_string();

    if !chosen.is_empty() {
        return chosen;
    }

    dirs::download_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

/// Asks for a file to write, with the dialog of the system, that asks before it takes the
/// place of another.
#[tauri::command(async)]
pub fn export_pick(file: String) -> Option<String> {
    let file = PathBuf::from(file);
    let mut dialog = rfd::FileDialog::new();

    if let Some(name) = file.file_name() {
        dialog = dialog.set_file_name(name.to_string_lossy());
    }
    if let Some(dir) = file.parent().filter(|dir| dir.is_dir()) {
        dialog = dialog.set_directory(dir);
    }

    dialog
        .save_file()
        .map(|file| file.to_string_lossy().into_owned())
}

/// The columns of a table, and the way it is best read.
#[tauri::command]
pub async fn export_plan(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    path: Vec<Step>,
) -> DbResult<Plan> {
    let (connection, _) = opened(&state, &id)?;
    let columns: Vec<_> = sessions(&app, &state)
        .children(&id, &path)
        .await?
        .into_iter()
        .filter(|node| node.kind == NodeKind::Column)
        .filter_map(|node| node.column)
        .collect();
    let (strategy, keys) = export::usual(connection.engine, &columns);

    Ok(Plan {
        engine: connection.engine,
        has_stretches: export::has_stretches(&columns, &keys),
        columns,
        strategy,
        keys,
    })
}

/// How the first rows would be in the file.
#[tauri::command]
pub async fn export_preview(
    app: AppHandle,
    state: State<'_, AppState>,
    mut spec: Spec,
) -> DbResult<String> {
    let (connection, _) = opened(&state, &spec.connection)?;
    let dir = preview_dir(&crate::config::data_dir().join("exports"))
        .map_err(|error| DbError::settings(error.to_string()))?;
    let file = dir.path().join("preview");
    let pages = Arc::new(PoolPages::new(
        sessions(&app, &state).clone(),
        spec.connection.clone(),
        spec.database.clone(),
        "export-preview",
    ));

    spec.file = file.to_string_lossy().into_owned();
    spec.most_rows = 5;
    spec.page_seconds = 20;
    spec.retries = 0;
    spec.replaces = true;
    if spec.strategy == Strategy::Range {
        spec.strategy = Strategy::Key;
    }
    spec.writing.is_packed = false;
    spec.writing.has_mark = false;
    spec.writing.part_rows = 0;

    let ended = export::run(
        connection.engine,
        &spec,
        Checkpoint::default(),
        pages,
        &Control::default(),
        Arc::new(|_| ()),
    )
    .await;
    let text = std::fs::read_to_string(&file).unwrap_or_default();

    ended.map(|_| text)
}

/// Where the first rows are written to be looked at. They are data of the person: a folder
/// of the app and not the one all programs share, with a name nobody can guess, that goes
/// by itself also when it is cut in the middle.
fn preview_dir(exports: &Path) -> std::io::Result<tempfile::TempDir> {
    std::fs::create_dir_all(exports)?;

    let mut builder = tempfile::Builder::new();

    builder.prefix("preview-").rand_bytes(16);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        builder.permissions(std::fs::Permissions::from_mode(0o700));
    }

    builder.tempdir_in(exports)
}

fn uuid() -> String {
    use std::sync::atomic::{AtomicU32, Ordering};

    static COUNT: AtomicU32 = AtomicU32::new(0);

    format!("{:x}-{:x}", now(), COUNT.fetch_add(1, Ordering::Relaxed))
}

/// Puts one to be done. What would only fail at the end is told now.
#[tauri::command(async)]
pub fn export_start(app: AppHandle, state: State<'_, AppState>, spec: Spec) -> DbResult<JobInfo> {
    let (connection, to) = opened(&state, &spec.connection)?;
    let all = exports(&state);
    let file = Path::new(&spec.file);
    let there = |file: &Path| {
        DbError::new(
            Trouble::Settings,
            format!("{} is there already", file.display()),
        )
        .with_code("exists")
    };

    if !file.is_absolute() || file.file_name().is_none() {
        return Err(DbError::settings("it has to be the whole path of a file"));
    }

    let first = files(&spec, 1).remove(0);

    if first.is_dir() || (first.exists() && !spec.replaces) {
        return Err(there(&first));
    }
    if all.jobs.lock().iter().any(|job| {
        job.state != JobState::Done && files(&job.spec, 1)[0] == first
    }) || unfinished(&first).exists()
    {
        return Err(DbError::settings(format!(
            "{} is being written already",
            first.display()
        ))
        .with_code("taken"));
    }

    let job = Job {
        id: uuid(),
        engine: connection.engine,
        to,
        state: JobState::Waiting,
        at: Checkpoint::default(),
        created: now(),
        elapsed: 0,
        error: None,
        attempt: 0,
        speed: 0.0,
        seen: 0,
        is_removed: false,
        spec,
    };

    all.keep(&job)?;
    all.jobs.lock().push(job.clone());
    tell(&app, &job);
    go_on(&app);

    Ok(job.info())
}

/// All of them, the last one at the end.
#[tauri::command(async)]
pub fn export_list(state: State<'_, AppState>) -> Vec<JobInfo> {
    exports(&state).jobs.lock().iter().map(Job::info).collect()
}

/// Stops one where it is. It goes on when it is said, also after the app was closed.
#[tauri::command(async)]
pub fn export_pause(app: AppHandle, state: State<'_, AppState>, id: String) {
    let all = exports(&state);
    let job = all.change(&id, |job| {
        if job.state == JobState::Waiting {
            job.state = JobState::Paused;
        }
    });
    let going = all.going.lock().get(&id).cloned();

    if let Some((control, pages)) = going {
        control.stop();
        pages.stop();
    } else if let Some(job) = job {
        let _ = all.keep(&job);
        tell(&app, &job);
    }
}

/// Goes on with one from where it was left, or from the beginning.
#[tauri::command(async)]
pub fn export_resume(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    again: bool,
) -> DbResult<()> {
    let all = exports(&state);
    let to = {
        let connection = all
            .jobs
            .lock()
            .iter()
            .find(|job| job.id == id)
            .map(|job| job.spec.connection.clone());

        match connection {
            Some(connection) => opened(&state, &connection)?.1,
            None => return Ok(()),
        }
    };
    let mut old = None;
    let job = all.change(&id, |job| {
        if !matches!(job.state, JobState::Paused | JobState::Failed) {
            return;
        }
        if again || !job.can_resume() {
            old = Some(job.clone());
            job.at = Checkpoint::default();
            job.elapsed = 0;
            job.to = to;
        }
        job.state = JobState::Waiting;
        job.error = None;
        job.seen = 0;
    });

    if let Some(old) = old {
        throw_away(&old);
    }
    if let Some(job) = job {
        all.keep(&job)?;
        tell(&app, &job);
    }
    go_on(&app);

    Ok(())
}

/// Takes one out of the list. What it was writing goes with it; a file that is over stays.
#[tauri::command(async)]
pub fn export_remove(app: AppHandle, state: State<'_, AppState>, id: String) {
    let all = exports(&state);
    let job = all.change(&id, |job| job.is_removed = true);
    let going = all.going.lock().get(&id).cloned();

    match (going, job) {
        // it is taken out once it lets the file go
        (Some((control, pages)), _) => {
            control.stop();
            pages.stop();
        }
        (None, Some(job)) => {
            if job.state != JobState::Done {
                throw_away(&job);
            }
            all.forget(&id);
            tell(&app, &job);
        }
        (None, None) => {}
    }
    go_on(&app);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::export::{KeyValue, Source, Writing};

    fn job(id: &str, state: JobState, strategy: Strategy) -> Job {
        Job {
            id: id.into(),
            spec: Spec {
                connection: "a".into(),
                database: None,
                source: Source::Query {
                    text: "select 1".into(),
                },
                strategy,
                keys: Vec::new(),
                columns: Vec::new(),
                writing: Writing::default(),
                file: "C:/x/a.csv".into(),
                replaces: false,
                page_rows: 0,
                page_seconds: 0,
                retries: 0,
                rest_ms: 0,
                most_rows: 0,
                readers: 0,
                stretch: None,
                estimate: None,
            },
            engine: EngineKind::Postgres,
            to: String::new(),
            state,
            at: Checkpoint {
                rows: 7,
                last: vec![KeyValue::Number("7".into())],
                ..Checkpoint::default()
            },
            created: id.len() as u64,
            elapsed: 0,
            error: None,
            attempt: 0,
            speed: 0.0,
            seen: 0,
            is_removed: false,
        }
    }

    #[test]
    fn one_that_was_going_when_the_app_was_closed_waits_to_be_told() {
        let dir = tempfile::TempDir::new().unwrap();
        let all = Exports::open(dir.path());

        for one in [
            job("a", JobState::Running, Strategy::Key),
            job("bb", JobState::Waiting, Strategy::Stream),
            job("ccc", JobState::Done, Strategy::Key),
        ] {
            all.keep(&one).unwrap();
        }
        // one that cannot be read takes no other with it
        std::fs::write(dir.path().join("bad.json"), "{").unwrap();

        let again = Exports::open(dir.path());
        let jobs = again.jobs.lock();
        let told: Vec<_> = jobs
            .iter()
            .map(|job| (job.id.as_str(), job.state, job.info().can_resume, job.at.rows))
            .collect();

        assert_eq!(
            told,
            [
                ("a", JobState::Paused, true, 7),
                ("bb", JobState::Paused, false, 7),
                ("ccc", JobState::Done, true, 7),
            ]
        );
    }

    #[test]
    fn only_so_many_go_at_once_in_the_order_they_were_asked_for() {
        let dir = tempfile::TempDir::new().unwrap();
        let all = Exports::open(dir.path());

        for id in ["a", "bb", "ccc"] {
            all.jobs
                .lock()
                .push(job(id, JobState::Waiting, Strategy::Key));
        }

        assert_eq!(all.next(2).unwrap().id, "a");
        assert_eq!(all.next(2).unwrap().id, "bb");
        assert!(all.next(2).is_none());
        all.change("a", |job| job.state = JobState::Done);
        assert_eq!(all.next(2).unwrap().id, "ccc");
    }

    #[test]
    fn a_preview_is_in_the_folder_of_the_app_and_leaves_nothing() {
        let home = tempfile::tempdir().unwrap();
        let exports = home.path().join("exports");
        let one = preview_dir(&exports).unwrap();
        let other = preview_dir(&exports).unwrap();

        assert!(one.path().starts_with(&exports));
        assert_ne!(one.path(), other.path());
        std::fs::write(one.path().join("preview"), "id").unwrap();
        drop((one, other));
        assert_eq!(std::fs::read_dir(&exports).unwrap().count(), 0);
    }

    #[test]
    fn why_it_stopped_is_told_as_any_other_error() {
        let why = Why::from(&DbError::lost("gone"));
        let told = serde_json::to_value(&why).unwrap();

        assert_eq!(told, serde_json::json!({"kind": "lost", "message": "gone"}));
        assert_eq!(serde_json::from_value::<Why>(told).unwrap(), why);
    }

    #[test]
    fn the_page_is_not_told_the_values_of_the_key() {
        let told = serde_json::to_string(&job("a", JobState::Paused, Strategy::Key).info()).unwrap();

        assert!(!told.contains("last"), "{told}");
    }
}
