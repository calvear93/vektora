//! The commands of the interface. Each is thin: it reads the shared state and calls
//! the module that does the work.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

use crate::agents::AgentLaunch;
use crate::config::{self, Config};
use crate::files;
use crate::git;
use crate::harness::{self, Harness};
use crate::kernels::{CellEnd, CellRun, KernelError, Runtime};
use crate::memory;
use crate::panel::{self, Panel};
use crate::providers::{self, ProviderStatus};
use crate::pty::SpawnOptions;
use crate::search;
use crate::strategies::{self, CreationRequest};
use crate::themes;
use crate::vault;
use crate::windows;
use crate::AppState;
use crate::{http_collection, http_file, http_run, live};

/// Sent when an agent tells what it is doing.
pub const AGENT_STATE_EVENT: &str = "agent://state";

/// Sent when an agent names the panel to show beside it, or one that cannot be shown.
pub const AGENT_PANEL_EVENT: &str = "agent://panel";

/// Sent when the page of a panel, or a file beside it, was written.
/// Sent when an agent says how its step of a flow went.
pub const AGENT_VERDICT_EVENT: &str = "agent://verdict";
/// A commit message an agent wrote when asked: what it says and which agent.
pub const AGENT_COMMIT_EVENT: &str = "agent://commit-message";
/// What the session of an agent runs with: its model, its effort and its mode.
pub const AGENT_SESSION_EVENT: &str = "agent://session";
/// How much of the subscription is used, as an agent was told.
pub const AGENT_USAGE_EVENT: &str = "agent://usage";
/// What the person asked an agent.
pub const AGENT_PROMPT_EVENT: &str = "agent://prompt";
/// What an agent answered, when it has something to be copied from it.
pub const AGENT_ANSWER_EVENT: &str = "agent://answer";
/// What an agent has changed in the folder of its panel.
pub const AGENT_PANEL_CHANGED_EVENT: &str = "agent://panel-changed";

/// How often the files of agents are looked at when their folder does not tell that they
/// changed, and when it does: a change that was missed, or a page of a panel.
const AGENT_POLL: std::time::Duration = std::time::Duration::from_millis(400);
const AGENT_LOOK: std::time::Duration = std::time::Duration::from_millis(1500);

/// Sent to every window with the pane to go to: the one that has it shows itself.
pub const SHOW_PANE_EVENT: &str = "vektora://show-pane";

/// Sent when the process of a terminal ends.
pub const PTY_EXIT_EVENT: &str = "pty://exit";

/// Sent to the other windows when the settings change in one.
pub const CONFIG_EVENT: &str = "config://changed";

/// Sent to a window that is given a tab of another.
pub const TAB_ADOPT_EVENT: &str = "tab://adopt";

/// Sent to every window with the one a dragged tab is over.
pub const TAB_HOVER_EVENT: &str = "tab://hover";

use crate::error::{AppError, CommandResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyExit {
    pub id: u32,
    pub code: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentPanel {
    pub id: String,
    pub panel: Option<Panel>,
    /// Why what the agent named cannot be shown.
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigInfo {
    /// The file of the settings of this person.
    pub path: String,
    /// Why it could not be read, when it could not: the app runs on the defaults.
    pub error: Option<String>,
    pub platform: &'static str,
    pub version: &'static str,
    /// The material the windows of this run are made of: the one of the settings as
    /// they were when the app started, `none` where the system has none.
    pub backdrop: &'static str,
    /// How the wheel moves things in this run (`system`, `on` or `off`).
    pub smooth_scroll: &'static str,
    /// Whether nobody used the app here before this run.
    pub is_new: bool,
    /// The shortcuts the app ships, for the person to go back to one.
    pub keybindings: std::collections::BTreeMap<String, String>,
    /// The settings as they come, to tell what the person changed and take it back.
    pub defaults: Config,
}

#[tauri::command]
pub fn config_get(state: State<'_, AppState>) -> Config {
    state.config.lock().clone()
}

#[tauri::command]
pub fn config_set(
    window: WebviewWindow,
    state: State<'_, AppState>,
    config: Config,
) -> CommandResult<Config> {
    // a file that could not be read is what the person wrote: it is put aside before
    // anything is written over it, and nothing is when it cannot be
    if state.config_error.lock().is_some()
        && config::config_dir().join(config::CONFIG_FILE).is_file()
        && config::keep_broken(&config::config_dir()).is_none()
    {
        return Err(AppError::new(
            "config.broken",
            "the settings file has an error and could not be put aside",
        ));
    }

    config::save(&config::config_dir(), &state.defaults, &config)
        .map_err(|error| error.to_string())?;

    let before = std::mem::replace(&mut *state.config.lock(), config.clone());

    let (shows_another, plugs_another) = (
        config::tray_differs(&before, &config),
        before.agents.integration != config.agents.integration,
    );

    crate::http_commands::follow_settings(&state, before.http, &config.http);

    let had_error = state.config_error.lock().take().is_some();
    let app = window.app_handle();

    // the menu of the tray lists the harnesses and the tasks: it is made again, which
    // reads the folders of the harnesses, only when what it shows may be another
    if had_error || shows_another {
        crate::tray::sync(app, &state.language.lock());
    }

    // Claude is started with what the settings now say its plugin does
    if !config.agents.integration.enabled || !config.agents.integration.editor {
        state.ides.close_all();
    }
    if config.agents.integration.enabled && (had_error || plugs_another) {
        plugin_write(&state)?;
    }

    let before = before.schedule;

    // the other windows follow; the one that asked already has it
    for label in windows::labels(window.app_handle()) {
        if label != window.label() {
            let _ = window.emit_to(label.as_str(), CONFIG_EVENT, &config);
        }
    }

    if before.autostart != config.schedule.autostart {
        crate::tray::autostart(app, config.schedule.autostart)?;
    }

    Ok(config)
}

/// Told to every window when the record of the tasks changes.
pub const SCHEDULE_EVENT: &str = "schedule://changed";

/// A task as the schedule sees it now.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInfo {
    pub id: String,
    /// When it runs next; none for a task that is off or whose schedule is wrong.
    pub next: Option<String>,
    pub running: bool,
    /// What is wrong with its schedule.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleInfo {
    pub tasks: Vec<TaskInfo>,
    /// Whether this process is the one that follows the schedules: another Vektora on
    /// the same settings may be.
    pub is_leader: bool,
}

#[tauri::command]
pub fn schedule_info(state: State<'_, AppState>) -> ScheduleInfo {
    let now = chrono::Local::now().naive_local();
    let running = state.schedule.running_tasks();
    let tasks = state
        .config
        .lock()
        .tasks
        .iter()
        .map(|task| {
            let next = crate::schedule::preview(&task.cron, now, 1);

            TaskInfo {
                id: task.id.clone(),
                running: running.contains(&task.id),
                problem: next.as_ref().err().cloned(),
                next: next
                    .ok()
                    .filter(|_| task.enabled)
                    .and_then(|times| times.into_iter().next()),
            }
        })
        .collect();

    ScheduleInfo {
        tasks,
        is_leader: state.schedule.is_leader(),
    }
}

/// Runs a task now, whatever its schedule says. It spends tokens: only the person
/// asks for it.
#[tauri::command]
pub fn task_run(state: State<'_, AppState>, id: String) -> CommandResult<crate::schedule::Run> {
    let (task, profile) = {
        let config = state.config.lock();
        let task = config
            .tasks
            .iter()
            .find(|task| task.id == id)
            .cloned()
            .ok_or(crate::error::AppError::new("tasks.missing", "there is no such task"))?;
        let profile = config
            .providers
            .iter()
            .find(|profile| profile.id == task.provider_id && !profile.disabled)
            .cloned()
            .ok_or_else(|| crate::error::AppError::new(
                "agents.no_tool",
                format!("there is no tool called {}", task.provider_id),
            )
            .with("name", task.provider_id.to_string()))?;

        (task, profile)
    };

    state.schedule.start(&task, &profile, "manual")}

#[tauri::command]
pub fn run_stop(state: State<'_, AppState>, id: String) -> bool {
    state.schedule.stop(&id)
}

#[tauri::command]
pub fn runs_list(state: State<'_, AppState>) -> Vec<crate::schedule::Run> {
    state.schedule.runs()
}

/// What a run said, as a person reads it.
#[tauri::command(async)]
pub fn run_log(state: State<'_, AppState>, id: String) -> CommandResult<String> {
    state.schedule.log(&id)}

/// What to run in a terminal to go on with a run that ended: the tool of its task,
/// in the folder of its harness, on the session the run had. Nothing is sent to the
/// agent: the person writes what comes next.
#[tauri::command(async)]
pub fn run_continue(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    is_dark: Option<bool>,
) -> CommandResult<AgentLaunch> {
    let (run, session) = state.schedule.session(&id)?;
    let config = state.config.lock().clone();
    let task = config
        .tasks
        .iter()
        .find(|task| task.id == run.task_id)
        .ok_or(crate::error::AppError::new("tasks.missing", "the task of this run is gone"))?;
    let provider = config
        .providers
        .iter()
        .find(|provider| provider.id == task.provider_id)
        .ok_or_else(|| crate::error::AppError::new(
            "agents.no_tool",
            format!("unknown provider: {}", task.provider_id),
        )
        .with("name", task.provider_id.to_string()))?;
    let mut args = providers::resume_args(provider, &session)
        .ok_or_else(|| crate::error::AppError::new(
            "agents.no_resume",
            format!("{} cannot take a session up again", provider.label),
        )
        .with("name", provider.label.to_string()))?;
    let folder = harness::expand(&task.harness);

    if crate::git::is_network(&folder) || !folder.is_dir() {
        return Err(crate::error::AppError::new(
            "agents.no_folder",
            format!("the harness of {} is not a folder here", task.name),
        )
        .with("name", task.name.to_string()));
    }

    let path = folder.to_string_lossy().into_owned();
    let harness = Harness {
        id: path.clone(),
        name: task.name.clone(),
        path,
        ..Harness::default()
    };
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let mode = entry_mode(&config, &harness.path, None);

    if let Some(mode) = &mode {
        args.extend(providers::mode_args(provider, mode));
    }

    let mut launch = state
        .agents
        .prepare_with(
            &agents_dir(),
            &program,
            &harness,
            provider,
            args,
            claude_extras(&config, provider, &harness.path, is_dark),
        )
        .map_err(|error| error.to_string())?;

    launch.mode = mode.unwrap_or_default();
    follow_agents(app, &state);

    Ok(launch)
}

#[tauri::command(async)]
pub fn runs_clear(window: WebviewWindow, state: State<'_, AppState>) {
    state.schedule.clear();

    let _ = window.app_handle().emit(SCHEDULE_EVENT, ());
}

/// The next times of a schedule, or what is wrong with it.
#[tauri::command]
pub fn cron_preview(cron: String) -> CommandResult<Vec<String>> {
    crate::schedule::preview(&cron, chrono::Local::now().naive_local(), 3).map_err(Into::into)
}

/// The most a notice of an agent says.
const ALERT_CHARS: usize = 240;

/// Tells the person that an agent of this window wants them, the ways the settings
/// allow, when the window is not the one in front: its button in the task bar blinks
/// (until looked at when `urgent`), and the system shows a notice.
#[tauri::command]
pub fn agent_alert(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    title: String,
    body: String,
    pane_id: String,
    urgent: bool,
) {
    use tauri_plugin_notification::NotificationExt;

    if window.is_focused().unwrap_or(false) {
        return;
    }

    let alerts = state.config.lock().agents.alerts.clone();

    if alerts.flash {
        let _ = window.request_user_attention(Some(if urgent {
            tauri::UserAttentionType::Critical
        } else {
            tauri::UserAttentionType::Informational
        }));
    }

    if alerts.notify {
        let clip = |text: String| text.chars().take(ALERT_CHARS).collect::<String>();
        let _ = app
            .notification()
            .builder()
            .title(clip(title))
            .body(clip(body))
            .extra(crate::tray::NOTICE_PANE, pane_id)
            .show();
    }
}

/// The language of the interface: the tray and the notices of the system use it.
#[tauri::command]
pub fn language_set(window: WebviewWindow, state: State<'_, AppState>, language: String) {
    let language: String = language
        .chars()
        .filter(|letter| letter.is_ascii_alphanumeric() || *letter == '-')
        .take(16)
        .collect();

    if std::mem::replace(&mut *state.language.lock(), language.clone()) == language {
        return;
    }

    let _ = std::fs::create_dir_all(config::data_dir());
    let _ = std::fs::write(config::data_dir().join(crate::LANGUAGE_FILE), &language);

    crate::tray::sync(window.app_handle(), &language);
}

#[tauri::command]
pub fn config_info(state: State<'_, AppState>) -> ConfigInfo {
    // taken once: asked for again before the first is given back, it would wait for ever
    let window = state.config.lock().window.clone();

    let defaults = Config::default();

    ConfigInfo {
        path: config::config_dir()
            .join(config::CONFIG_FILE)
            .display()
            .to_string(),
        error: state.config_error.lock().clone(),
        platform: std::env::consts::OS,
        version: env!("CARGO_PKG_VERSION"),
        backdrop: crate::windows::backdrop(&window),
        smooth_scroll: crate::windows::smooth_scroll(&window),
        is_new: state.is_new,
        keybindings: defaults.keybindings.clone(),
        defaults,
    }
}

/// What the app runs on, to be told with a problem.
#[derive(serde::Serialize)]
pub struct SystemInfo {
    /// The system and its build.
    system: String,
    /// The version of the web view that draws the app; empty when it is not known.
    webview: String,
}

#[tauri::command(async)]
pub fn system_info() -> SystemInfo {
    SystemInfo {
        system: crate::explorer::system(),
        webview: tauri::webview_version().unwrap_or_default(),
    }
}

/// What went wrong with how the app is drawn, the last one last.
#[tauri::command(async)]
pub fn trouble_list() -> Vec<crate::trouble::Trouble> {
    crate::trouble::list(&crate::config::data_dir())
}

/// Keeps something the interface saw go wrong with how it is drawn.
#[tauri::command(async)]
pub fn trouble_note(trouble: crate::trouble::Trouble) -> CommandResult<()> {
    crate::trouble::note(&crate::config::data_dir(), trouble)
        .map_err(|error| error.to_string())
        .map_err(Into::into)
}

/// What the app, each terminal and each notebook take: memory, processes and processor
/// time.
#[tauri::command(async)]
pub fn performance(state: State<'_, AppState>) -> memory::Performance {
    let notebooks = state.kernels.roots();
    let mut roots = state.ptys.roots();

    roots.extend(notebooks.iter().map(|(number, pid, _)| (*number, *pid)));

    let mut taken = memory::performance(&roots);

    for session in &mut taken.sessions {
        session.notebook = notebooks
            .iter()
            .find(|(number, _, _)| *number == session.id)
            .map(|(_, _, notebook)| notebook.clone());
    }

    taken
}

/// The terminals that run something besides their shell: what closing them would end.
#[tauri::command(async)]
pub fn sessions_busy(state: State<'_, AppState>) -> Vec<u32> {
    memory::busy_sessions(&state.ptys.roots())
}

/// The ports the programs of the terminals listen on.
#[tauri::command(async)]
pub fn ports_list(state: State<'_, AppState>) -> Vec<crate::ports::OpenPort> {
    crate::ports::open(&state.ptys.roots())
}

/// The fonts installed here. Reading them takes a moment, so it runs off the thread
/// of the interface, and only when the settings ask.
#[tauri::command(async)]
pub fn fonts_list() -> Vec<crate::fonts::FontFamily> {
    crate::fonts::installed().to_vec()
}

/// Where the files of running agents are kept.
pub fn agents_dir() -> std::path::PathBuf {
    config::data_dir().join("agents")
}

/// Which of the tools of the settings are installed here. Each is asked its version,
/// which takes a moment: off the thread of the interface.
#[tauri::command(async)]
pub fn providers_status(state: State<'_, AppState>) -> Vec<ProviderStatus> {
    let profiles = state.config.lock().providers.clone();

    providers::detect_all(&profiles)
}

/// The harnesses under the roots of the settings, read anew each time.
#[tauri::command(async)]
pub fn harness_list(state: State<'_, AppState>) -> Vec<Harness> {
    let config = state.config.lock().clone();

    harness::discover(
        &config.harness_roots,
        &config.providers,
        &config.harness_overrides,
    )
}

/// What Claude takes after a slash in a folder: its commands and skills, and the ones of
/// the person. Only their names and what they say they do are read.
#[tauri::command(async)]
pub fn claude_commands(
    state: State<'_, AppState>,
    account_id: Option<String>,
    dir: String,
) -> CommandResult<Vec<crate::harness::HarnessCommand>> {
    if git::is_network(folder(&dir)) {
        return Ok(Vec::new());
    }

    let account = state.config.lock().account_dir(account_id.as_deref())?;

    Ok(harness::claude_commands(
        folder(&dir),
        &account
            .or_else(crate::usage::claude_home)
            .unwrap_or_default(),
    ))
}

/// The icon of the program of a shell profile, as the address of an image. A profile
/// is named, never a file: only what the settings run is looked at.
#[tauri::command(async)]
pub fn profile_icon(state: State<'_, AppState>, profile_id: String) -> Option<String> {
    let command = state
        .config
        .lock()
        .shells
        .iter()
        .find(|shell| shell.id == profile_id)?
        .command
        .clone();
    let program = crate::program_icon::locate(&command)?;

    if let Some(known) = state.program_icons.lock().get(&program) {
        return known.clone();
    }

    let icon = crate::program_icon::of(&program);

    state.program_icons.lock().insert(program, icon.clone());
    icon
}

/// What a step of a flow asks of its agent.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StepRequest {
    #[serde(flatten)]
    pub options: providers::StepOptions,
    /// The name on its tab; the one of its harness when empty.
    pub title: String,
}

/// A folder an agent is opened in that is none of the harnesses: it is named after the
/// folder. Nothing when it is not a folder of this computer.
fn folder_harness(path: &str) -> Option<Harness> {
    let folder = std::path::Path::new(path);

    if !folder.is_absolute() || git::is_network(folder) || !folder.is_dir() {
        return None;
    }

    Some(Harness {
        id: path.to_string(),
        name: folder
            .file_name()
            .map_or_else(|| path.to_string(), |name| name.to_string_lossy().into_owned()),
        path: path.to_string(),
        ..Harness::default()
    })
}

/// Where an agent runs and what it is asked for: from its harness, working on the
/// folder of its flow besides; or, with no harness, in that folder itself.
fn step_place(
    config: &Config,
    harness_id: &str,
    step: Option<&StepRequest>,
) -> CommandResult<(Harness, providers::StepOptions)> {
    let mut options = step.map(|step| step.options.clone()).unwrap_or_default();

    if !options.folder.trim().is_empty() {
        let folder = harness::expand(&options.folder);

        if git::is_network(&folder) || !folder.is_dir() {
            return Err(crate::error::AppError::new(
                "files.not_folder",
                format!("{} is not a folder here", options.folder),
            )
            .with("name", options.folder.to_string()));
        }
        options.folder = folder.to_string_lossy().into_owned();
    }

    if harness_id.is_empty() {
        if options.folder.is_empty() {
            return Err(crate::error::AppError::new(
                "agents.no_place",
                "an agent needs a harness or a folder to work in",
            ));
        }

        let harness = Harness {
            id: options.folder.clone(),
            name: step.map(|step| step.title.clone()).unwrap_or_default(),
            path: std::mem::take(&mut options.folder),
            ..Harness::default()
        };

        return Ok((harness, options));
    }

    let harness = harness::discover(
        &config.harness_roots,
        &config.providers,
        &config.harness_overrides,
    )
    .into_iter()
    .find(|harness| harness.id == harness_id)
    .or_else(|| folder_harness(harness_id))
    .ok_or_else(|| crate::error::AppError::new(
        "agents.no_harness",
        format!("unknown harness: {harness_id}"),
    )
    .with("name", harness_id.to_string()))?;

    if harness::expand(&harness.path) == std::path::Path::new(&options.folder) {
        options.folder.clear();
    }

    Ok((harness, options))
}

/// Runs the command that checks a step of a flow, and says how it went.
#[tauri::command(async)]
pub fn flow_check(
    folder: String,
    command: String,
    timeout_seconds: u64,
) -> CommandResult<crate::flow::Checked> {
    crate::flow::check(
        &folder,
        &command,
        std::time::Duration::from_secs(timeout_seconds.clamp(1, 3600)),
    ).map_err(Into::into)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadlessStep {
    /// What its verdict comes named with.
    pub agent_id: String,
    pub run_id: String,
}

/// Starts the agent of a step with no terminal. Its verdict is sent as
/// `agent://verdict`; how its run ended is told with the runs of tasks.
// it reads the folder of the harness and writes the files of the session: not in the
// thread that draws the window
#[tauri::command(async)]
pub fn flow_step_headless(
    app: AppHandle,
    state: State<'_, AppState>,
    harness_id: String,
    provider_id: String,
    prompt: String,
    step: StepRequest,
    timeout_minutes: u32,
) -> CommandResult<HeadlessStep> {
    let config = state.config.lock().clone();
    let provider = config
        .providers
        .iter()
        .find(|provider| provider.id == provider_id && !provider.disabled)
        .ok_or_else(|| crate::error::AppError::new(
            "agents.no_tool",
            format!("unknown provider: {provider_id}"),
        )
        .with("name", provider_id.to_string()))?;
    let (harness, mut options) = step_place(&config, &harness_id, Some(&step))?;
    let is_batch = providers::is_batch(provider);
    let prompt = crate::flow::arg_text(&prompt, is_batch);

    options.instructions = crate::flow::arg_text(&options.instructions, is_batch);

    let agent_id = crate::agents::new_id();
    let flow_file = state
        .agents
        .watch_verdict(&agents_dir(), &agent_id)
        .map_err(|error| error.to_string())?;
    let task = crate::schedule::Task {
        id: format!("flow-{agent_id}"),
        name: if step.title.is_empty() {
            harness.name.clone()
        } else {
            step.title.clone()
        },
        harness: harness.path.clone(),
        prompt,
        provider_id,
        notify: false,
        timeout_minutes,
        // the mode of a step comes with its other arguments: a task alone would
        // only read, and an agent that only reads cannot say how its step went
        permission_mode: String::new(),
        ..crate::schedule::Task::default()
    };
    let started = state.schedule.start_with(
        &task,
        provider,
        crate::schedule::FLOW,
        &providers::option_args(provider, &options),
        &std::iter::once((
            crate::flow::FLOW_ENV.to_string(),
            flow_file.to_string_lossy().into_owned(),
        ))
        .chain(std::env::current_exe().ok().and_then(|app| crate::flow::path_env(&app)))
        .collect::<Vec<_>>(),
    );

    match started {
        Ok(run) => {
            follow_agents(app, &state);

            Ok(HeadlessStep {
                agent_id,
                run_id: run.id,
            })
        }
        Err(reason) => {
            state.agents.end(&agents_dir(), &agent_id);

            Err(reason)
        }
    }
}

/// The mode an agent enters in: the one asked for this once, or the one its harness is
/// set to, which the folders of Git of it have too. None leaves it to its tool.
fn entry_mode(config: &Config, folder: &str, once: Option<String>) -> Option<String> {
    let mode = once
        .or_else(|| config.agents.access_of(folder).map(|access| access.mode.clone()))?;

    providers::start_mode(&mode).map(str::to_string)
}

/// What to run in a terminal for a provider to work from a harness. The state the
/// agent reports is sent as `agent://state` while any agent is followed.
// it reads the folder of the harness and writes the files of the session: not in the
// thread that draws the window
#[tauri::command(async)]
pub fn agent_prepare(
    app: AppHandle,
    state: State<'_, AppState>,
    harness_id: String,
    provider_id: String,
    prompt: Option<String>,
    step: Option<StepRequest>,
    resume: Option<bool>,
    is_dark: Option<bool>,
    mode: Option<String>,
    account_id: Option<String>,
) -> CommandResult<AgentLaunch> {
    let config = state.config.lock().clone();
    let provider = config
        .providers
        .iter()
        .find(|provider| provider.id == provider_id)
        .ok_or_else(|| crate::error::AppError::new(
            "agents.no_tool",
            format!("unknown provider: {provider_id}"),
        )
        .with("name", provider_id.to_string()))?;
    let provider = &config.as_account(provider, account_id.as_deref())?;
    let (harness, mut options) = step_place(&config, &harness_id, step.as_ref())?;
    // the texts of a step are partly written by other agents: each is one argument
    let prompt = if step.is_some() {
        let is_batch = providers::is_batch(provider);

        options.instructions = crate::flow::arg_text(&options.instructions, is_batch);
        prompt.map(|prompt| crate::flow::arg_text(&prompt, is_batch))
    } else {
        prompt
    };
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut args = providers::session_args(provider, prompt.as_deref());

    // the mode of this once, or the one of its harness; a step has its own
    let mode = if step.is_some() { None } else { entry_mode(&config, &harness.path, mode) };

    // only the agent of a step is told which tools it has: one the person starts keeps
    // the ones of their own settings
    if step.is_some() {
        args.extend(providers::option_args(provider, &options));
    } else {
        let start = config.agents.start_of(&provider.id, &harness.path);

        args.extend(providers::start_args(provider, &start.model, &start.effort));
    }
    if let Some(mode) = &mode {
        args.extend(providers::mode_args(provider, mode));
    }
    if resume.unwrap_or(false) {
        args.push(providers::CONTINUE.into());
    }

    let mut launch = state
        .agents
        .prepare_with(
            &agents_dir(),
            &program,
            &harness,
            provider,
            args,
            claude_extras(&config, provider, &harness.path, is_dark),
        )
        .map_err(|error| error.to_string())?;

    launch.mode = mode.unwrap_or_default();

    if config.agents.look.hide_folder {
        launch.env.insert("CLAUDE_CODE_HIDE_CWD".into(), "1".into());
    }

    // the agent of a step names the command of its verdict
    if step.is_some() {
        launch.env.extend(crate::flow::path_env(&program));
    }

    if let Some(title) = step.map(|step| step.title).filter(|title| !title.is_empty()) {
        launch.title = title;
    }

    if let Some(spec) = &harness.panel {
        match state
            .panels
            .resolve(&launch.id, std::path::Path::new(&harness.path), spec)
        {
            Ok(panel) => launch.panel = Some(panel),
            Err(error) => launch.panel_error = error.to_string(),
        }
    }

    follow_agents(app, &state);

    Ok(launch)
}

/// Has one thread follow every agent; it ends with the last of them.
fn follow_agents(app: AppHandle, state: &AppState) {
    if state.agents.start_following() {
        std::thread::spawn(move || {
            use tauri::Manager;

            let bell = crate::watch::bell(&agents_dir());

            loop {
                match &bell {
                    Some(bell) => bell.wait(AGENT_LOOK),
                    None => std::thread::sleep(AGENT_POLL),
                }

                let state = app.state::<AppState>();

                if state.agents.stop_following() {
                    break;
                }
                for change in state.agents.poll() {
                    let _ = app.emit(AGENT_STATE_EVENT, change);
                }
                for (id, line) in state.agents.poll_said() {
                    if let Some((ok, text)) = crate::flow::read(&line) {
                        let _ =
                            app.emit(AGENT_VERDICT_EVENT, crate::flow::Verdict { id, ok, text });
                    } else if let Some(text) = crate::commit::read(&line) {
                        let _ = app.emit(AGENT_COMMIT_EVENT, crate::commit::Written { id, text });
                    } else if let Some(session) = crate::agent_session::read(&id, &line) {
                        let _ = app.emit(AGENT_SESSION_EVENT, session);
                    } else if let Some(usage) = crate::usage::read(&id, &line) {
                        let _ = app.emit(AGENT_USAGE_EVENT, usage);
                    } else if let Some(said) = crate::prompts::read(&id, &line) {
                        let _ = app.emit(AGENT_PROMPT_EVENT, said);
                    } else if let Some(answer) = crate::answer::read(&id, &line) {
                        let _ = app.emit(AGENT_ANSWER_EVENT, answer);
                    }
                }
                for asked in state.agents.poll_panels() {
                    let shown = match &asked.spec {
                        Some(spec) => state
                            .panels
                            .resolve(&asked.id, &asked.harness, spec)
                            .map_err(|error| error.to_string()),
                        None => Err("the panel file is not valid JSON".to_string()),
                    };
                    let _ = app.emit(
                        AGENT_PANEL_EVENT,
                        AgentPanel {
                            id: asked.id,
                            panel: shown.as_ref().ok().cloned(),
                            error: shown.err(),
                        },
                    );
                }
                for id in state.panels.changed() {
                    let _ = app.emit(AGENT_PANEL_CHANGED_EVENT, id);
                }
            }
        });
    }
}

/// Creates an agent the way a strategy of the settings says: writes what its template
/// holds and prepares the session that does the rest, for the interface to open.
// it reads the folder of the harness and writes the files of the session: not in the
// thread that draws the window
#[tauri::command(async)]
pub fn agent_create(
    app: AppHandle,
    state: State<'_, AppState>,
    request: CreationRequest,
    provider_id: String,
    is_dark: Option<bool>,
    account_id: Option<String>,
) -> CommandResult<AgentLaunch> {
    let config = state.config.lock().clone();
    let strategy = config
        .strategies
        .iter()
        .find(|strategy| strategy.id == request.strategy_id && !strategy.disabled)
        .ok_or_else(|| crate::error::AppError::new(
            "agents.no_strategy",
            format!("unknown strategy: {}", request.strategy_id),
        )
        .with("name", request.strategy_id.to_string()))?;
    let wanted = if strategy.provider.is_empty() {
        &provider_id
    } else {
        &strategy.provider
    };
    let provider = config
        .providers
        .iter()
        .find(|provider| provider.id == *wanted)
        .ok_or_else(|| crate::error::AppError::new(
            "agents.no_tool",
            format!("unknown provider: {wanted}"),
        )
        .with("name", wanted.to_string()))?;
    let provider = &config.as_account(provider, account_id.as_deref())?;
    let plan = strategies::plan(strategy, &request, &config.scaffold_path)
        .map_err(|error| error.to_string())?;

    strategies::apply(&plan).map_err(|error| error.to_string())?;

    // the session runs where the strategy says, named after what is being created
    let place = Harness {
        name: if request.name.trim().is_empty() {
            strategy.label.clone()
        } else {
            request.name.trim().to_string()
        },
        path: plan.cwd.to_string_lossy().into_owned(),
        ..Harness::default()
    };
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    // as any agent the person starts: with the model they start agents with, and with
    // what the settings say of the plugin, of what is allowed and of how it looks
    let mut args = providers::session_args(provider, Some(&plan.prompt));

    let start = config.agents.start_of(&provider.id, &place.path);

    args.extend(providers::start_args(provider, &start.model, &start.effort));

    let mode = entry_mode(&config, &place.path, None);

    if let Some(mode) = &mode {
        args.extend(providers::mode_args(provider, mode));
    }

    let mut launch = state
        .agents
        .prepare_with(
            &agents_dir(),
            &program,
            &place,
            provider,
            args,
            claude_extras(&config, provider, &place.path, is_dark),
        )
        .map_err(|error| error.to_string())?;

    launch.mode = mode.unwrap_or_default();

    if config.agents.look.hide_folder {
        launch.env.insert("CLAUDE_CODE_HIDE_CWD".into(), "1".into());
    }

    follow_agents(app, &state);

    Ok(launch)
}

/// Ends what an earlier life of the interface left running: a page that is loaded
/// again knows nothing of its terminals and agents, and they would run on unseen.
#[tauri::command]
pub fn workspace_reset(window: WebviewWindow, state: State<'_, AppState>) {
    state.ptys.kill_owned(window.label());
    state.kernels.end_owned(window.label());

    // agents are not of a window: with others open, theirs go on
    if window.app_handle().webview_windows().len() <= 1 {
        for id in state.agents.end_all(&agents_dir()) {
            state.panels.forget(&id);
        }
    }
}

/// Stops following an agent whose terminal is gone.
#[tauri::command]
pub fn agent_end(state: State<'_, AppState>, id: String) {
    state.agents.end(&agents_dir(), &id);
    state.panels.forget(&id);
    crate::jobs::forget(&id);
}

/// What a job of an agent wrote so far: only of the ones the agent told of.
#[tauri::command]
pub async fn agent_job_output(id: String, job: String) -> Option<crate::jobs::Output> {
    tauri::async_runtime::spawn_blocking(move || crate::jobs::output(&id, &job))
        .await
        .ok()
        .flatten()
}

/// Opens the server of a panel in the browser of the system. Only an address on this
/// machine: nothing else is a panel.
#[tauri::command]
pub fn panel_open(url: String) -> CommandResult<()> {
    panel::is_local(&url).map_err(|error| error.to_string())?;

    let mut command = if cfg!(windows) {
        let mut command = std::process::Command::new("rundll32");

        command.args(["url.dll,FileProtocolHandler", &url]);
        command
    } else {
        let mut command = std::process::Command::new(if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        });

        command.arg(&url);
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string()).map_err(Into::into)
}

// off the thread of the window: starting a shell reads its profile and its folder
#[tauri::command(async)]
pub fn pty_spawn(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    mut options: SpawnOptions,
    on_data: Channel<InvokeResponseBody>,
) -> CommandResult<u32> {
    if state.config.lock().terminal.shell_integration {
        options.args = crate::integration::args(&options.command, &options.args);
        crate::integration::set_env(&options.command, &mut options.env);
    }

    // whoever opens Claude there has it with the account of the pane
    let account = state.config.lock().account_dir(options.account_id.as_deref())?;

    if let Some(dir) = account {
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        options.env.insert(
            crate::config::ACCOUNT_DIR.into(),
            dir.to_string_lossy().into_owned(),
        );
    }

    // Claude then asks nothing about itself, whoever opens it there
    if state.config.lock().agents.surveys == "off" {
        options
            .env
            .insert("CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY".into(), "1".into());
    }

    // a word of its own, which ends with it
    let key = options
        .pane_id
        .as_deref()
        .and_then(|pane| state.link.open(pane))
        .map(|(key, env)| {
            options
                .env
                .extend(env.into_iter().map(|(name, value)| (name.to_string(), value)));

            key
        });
    let editor = editor_of(&app, &state, &options).map(|(pane, editor)| {
        options.env.extend(editor.env);

        (pane, editor.port)
    });
    let link = state.link.clone();
    let ides = state.ides.clone();
    let ended = key.clone();
    let left = editor.clone();
    let spawned = state
        .ptys
        .spawn(
            options,
            window.label(),
            move |bytes| {
                // raw bytes: no JSON for what a terminal prints
                let _ = on_data.send(InvokeResponseBody::Raw(bytes));
            },
            move |id, code| {
                if let Some(key) = ended {
                    link.close(&key);
                }
                if let Some((pane, port)) = left {
                    ides.close(&pane, port);
                }

                let _ = app.emit(PTY_EXIT_EVENT, PtyExit { id, code });
            },
        )
        .map_err(|error| error.to_string());

    if spawned.is_err() {
        if let Some(key) = key {
            state.link.close(&key);
        }
        if let Some((pane, port)) = editor {
            state.ides.close(&pane, port);
        }
    }

    spawned.map_err(Into::into)
}

/// The editor of a terminal that starts, when the settings ask for one.
fn editor_of(
    app: &AppHandle,
    state: &AppState,
    options: &SpawnOptions,
) -> Option<(String, crate::ide::Opened)> {
    let integration = state.config.lock().agents.integration.clone();

    if !integration.enabled || !integration.editor {
        return None;
    }

    let pane = options.pane_id.clone()?;
    // the settings of Claude its terminal says, or the ones of the person
    let home = options
        .env
        .get("CLAUDE_CONFIG_DIR")
        .map(std::path::PathBuf::from)
        .or_else(crate::usage::claude_home)
        .filter(|home| home.is_dir())?;
    let editor = state
        .ides
        .open(&pane, &home, Arc::new(LinkListener(app.clone())))?;

    Some((pane, editor))
}

/// Told when a Claude connects to the app as its editor, or leaves.
const EDITOR_EVENT: &str = "vektora://editor";

impl crate::ide::Host for LinkListener {
    fn propose(
        &self,
        pane_id: &str,
        edit: crate::ide::Proposal,
        gone: &dyn Fn() -> bool,
    ) -> crate::ide::Verdict {
        use crate::ide::Verdict;
        use crate::link::{Answer, Ask, Listener, PROPOSAL};

        let link = self.0.state::<AppState>().link.clone();
        let ask = Ask {
            pane_id: pane_id.to_string(),
            tool: PROPOSAL.into(),
            input: serde_json::json!({
                "path": edit.path,
                "before": edit.before,
                "after": edit.after,
            }),
            ..Ask::default()
        };

        match link.ask(ask, gone, &|| Listener::changed(self)) {
            Some((_, Answer::Allow { .. })) => Verdict::Accept(None),
            Some((_, Answer::Edited { text })) => Verdict::Accept(Some(text)),
            Some((_, Answer::Deny { .. })) => Verdict::Reject,
            _ => Verdict::Leave,
        }
    }

    fn changed(&self) {
        let _ = self
            .0
            .emit(EDITOR_EVENT, self.0.state::<AppState>().ides.connected());
    }
}

/// The terminals whose Claude has the app as its editor.
#[tauri::command]
pub fn editor_connected(state: State<'_, AppState>) -> Vec<String> {
    state.ides.connected()
}

/// A terminal, and the folder its Claude works in.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reader {
    pane_id: String,
    folder: String,
}

/// Tells the Claude of some terminals what the person looks at. Gives the ones that were
/// told: a file with secrets, or of another folder, is told to nobody.
#[tauri::command(async)]
pub fn editor_seen(
    state: State<'_, AppState>,
    readers: Vec<Reader>,
    seen: Option<crate::ide::Seen>,
) -> Vec<String> {
    use crate::claude_config::{is_read_denied, Places};

    // which of the providers a terminal was started with is not told: the rules of all of
    // them are kept
    let mut places = vec![Places::of(None)];

    if seen.is_some() {
        let config = state.config.lock();

        places.extend(
            config
                .providers
                .iter()
                .filter(|provider| provider.env.contains_key("CLAUDE_CONFIG_DIR"))
                .map(|provider| Places::of(Some(provider))),
        );
        places.extend(config.agents.accounts.iter().filter_map(|account| {
            let provider = config
                .as_account(config.providers.first()?, Some(&account.id))
                .ok()?;

            Some(Places::of(Some(&provider)))
        }));
    }

    readers
        .into_iter()
        .filter_map(|Reader { pane_id, folder }| {
            let shared = seen.clone().and_then(|seen| {
                let folder = std::path::Path::new(&folder);
                let seen = crate::ide::shareable(folder, seen)?;
                let file = std::path::Path::new(&seen.path);

                (!places.iter().any(|places| is_read_denied(places, folder, file)))
                    .then_some(seen)
            });
            let is_told = shared.is_some();

            state.ides.show(&pane_id, shared);
            is_told.then_some(pane_id)
        })
        .collect()
}

/// Something Claude asks changed: it came, it was answered, or it is gone.
pub const ASKS_EVENT: &str = "vektora://asks";

/// What waits for the person, the oldest first.
#[tauri::command]
pub fn link_asks(state: State<'_, AppState>) -> Vec<crate::link::Ask> {
    state.link.asks()
}

/// Gives Claude the answer of the person. False when it does not wait for it any more.
#[tauri::command]
pub fn link_answer(state: State<'_, AppState>, id: String, answer: crate::link::Answer) -> bool {
    state.link.answer(&id, answer)
}

/// Hears what the terminals say, for as long as the app runs.
pub struct LinkListener(pub AppHandle);

impl crate::link::Listener for LinkListener {
    fn takes_asks(&self) -> bool {
        let state = self.0.state::<AppState>();
        let integration = state.config.lock().agents.integration.clone();

        integration.enabled && integration.cards
    }

    fn changed(&self) {
        let _ = self.0.emit(ASKS_EVENT, ());
    }

    fn state(&self, pane_id: &str, told: crate::agents::Told, input: &str) {
        // one that tells only what the session runs with says nothing of what it is at
        if told != crate::agents::Told::default() {
            let _ = self.0.emit(
                AGENT_STATE_EVENT,
                crate::agents::AgentState {
                    id: pane_id.to_string(),
                    state: told.state,
                    detail: told.detail,
                    workers: told.workers,
                    jobs: told.jobs.map(|news| crate::jobs::settle(pane_id, news)),
                },
            );
        }

        if let Some(prompt) = crate::prompts::told(input) {
            let _ = self.0.emit(
                AGENT_PROMPT_EVENT,
                crate::prompts::Said {
                    id: pane_id.to_string(),
                    prompt,
                },
            );
        }

        let (texts, is_past) = crate::answer::told(input);

        for text in texts {
            let _ = self.0.emit(
                AGENT_ANSWER_EVENT,
                crate::answer::Answer {
                    id: pane_id.to_string(),
                    text,
                    is_past,
                },
            );
        }

        if let Some(session) = crate::agent_session::told(input) {
            let _ = self.0.emit(
                AGENT_SESSION_EVENT,
                crate::agent_session::Session {
                    id: pane_id.to_string(),
                    ..session
                },
            );
        }
    }

    fn tools(&self, _pane_id: &str) -> serde_json::Value {
        let state = self.0.state::<AppState>();
        let integration = state.config.lock().agents.integration.clone();

        // read each time: what the person turns off is off at once
        if integration.enabled && integration.drives {
            crate::drive::told()
        } else {
            serde_json::json!([])
        }
    }

    fn act(
        &self,
        link: &crate::link::Link,
        pane_id: &str,
        name: &str,
        input: &serde_json::Value,
        gone: &dyn Fn() -> bool,
    ) -> Result<String, String> {
        if self.tools(pane_id).as_array().is_none_or(Vec::is_empty) {
            return Err("the person turned this off in Vektora".into());
        }

        crate::drive::act(link, self, pane_id, name, input, gone)
    }
}

/// What the windows are asked to do for Claude.
const DO_EVENT: &str = "vektora://do";

/// How long a window is given to do it.
const DO_TIME: std::time::Duration = std::time::Duration::from_secs(20);

/// What the windows were asked and did not answer yet.
#[derive(Default)]
pub struct Asked {
    count: std::sync::atomic::AtomicU64,
    waiting: parking_lot::Mutex<
        std::collections::HashMap<u64, std::sync::mpsc::Sender<Result<crate::drive::Told, String>>>,
    >,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ToDo<'a> {
    id: u64,
    pane_id: &'a str,
    step: crate::drive::Step,
    name: &'a str,
    input: &'a serde_json::Value,
}

/// Why what a terminal printed is not given to Claude.
const UNREAD: &str =
    "the secrets of the app could not be read, so what the terminal printed cannot be cleaned";

impl crate::drive::Hands for LinkListener {
    fn window(
        &self,
        pane_id: &str,
        step: crate::drive::Step,
        name: &str,
        input: &serde_json::Value,
    ) -> Result<crate::drive::Told, String> {
        use crate::drive::Step;

        let state = self.0.state::<AppState>();
        let id = state
            .asked
            .count
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (reply, answer) = std::sync::mpsc::channel();
        let waits = matches!(step, Step::Check | Step::Do);

        if waits {
            state.asked.waiting.lock().insert(id, reply);
        }

        let told = self
            .0
            .emit(
                DO_EVENT,
                ToDo {
                    id,
                    pane_id,
                    step,
                    name,
                    input,
                },
            )
            .map_err(|error| error.to_string());

        if !waits {
            return told.map(|()| crate::drive::Told::default());
        }

        let answer = told.and_then(|()| {
            answer
                .recv_timeout(DO_TIME)
                .unwrap_or_else(|_| Err("Vektora did not answer".into()))
        });

        state.asked.waiting.lock().remove(&id);
        answer
    }

    fn send(&self, input: &serde_json::Value) -> Result<String, String> {
        let state = self.0.state::<AppState>();
        let text = |name: &str| input[name].as_str().unwrap_or_default().to_string();
        let http = state.config.lock().http.clone();
        // with no variables of an environment: what the person reads is what is sent
        let mut request = crate::broker::Request {
            method: text("method"),
            url: text("url"),
            headers: input["headers"]
                .as_object()
                .into_iter()
                .flatten()
                .filter_map(|(name, value)| Some((name.clone(), value.as_str()?.to_string())))
                .collect(),
            body: input["body"].as_str().map(ToString::to_string),
            ..Default::default()
        };

        request.way.network =
            std::sync::Arc::new(crate::http_net::Network::new(&http.network, &state.vault));

        crate::broker::send(&request, &*state.vault)
            .map(|response| crate::cli::render(&response))
            .map_err(String::from)
    }

    fn clean(&self, text: &str) -> Result<String, String> {
        let vault = &self.0.state::<AppState>().vault;
        let hidden: Vec<(String, String)> = vault
            .list()
            .map_err(|_| UNREAD)?
            .into_iter()
            .map(|secret| {
                let (_, value) = vault.value(&secret.secret.name).map_err(|_| UNREAD)?;

                Ok((value, format!("{{{{secret:{}}}}}", secret.secret.name)))
            })
            .collect::<Result<_, &str>>()?;

        Ok(crate::broker::redact(text, &hidden).0)
    }

    fn changed(&self) {
        crate::link::Listener::changed(self);
    }
}

/// What a window did of what Claude asked, or why it did not.
#[tauri::command]
pub fn link_done(
    state: State<'_, AppState>,
    id: u64,
    told: Option<crate::drive::Told>,
    error: Option<String>,
) {
    if let Some(reply) = state.asked.waiting.lock().remove(&id) {
        let _ = reply.send(match (told, error) {
            (Some(told), None) => Ok(told),
            (_, error) => Err(error.unwrap_or_else(|| "it could not be done".into())),
        });
    }
}

/// Where a file Claude names is, when it is in the folder it works in and holds nothing
/// private.
#[tauri::command(async)]
pub fn link_path(dir: String, path: String) -> CommandResult<String> {
    let root = folder(&dir);

    if git::is_network(root) {
        return Err(crate::error::AppError::new(
            "files.network",
            "the folder is on another machine",
        ));
    }

    // a whole path is taken when it is in there too
    let inner = std::path::Path::new(&path)
        .strip_prefix(root)
        .map_or_else(|_| path.clone(), |rest| rest.to_string_lossy().into_owned());

    let found = crate::tools::inside(root, &inner)?;

    if !found.is_file() {
        return Err(crate::error::AppError::new(
            "files.not_file",
            format!("{path} is not a file"),
        )
        .with("name", path.to_string()));
    }

    Ok(found
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .replace('\\', "/"))
}

/// What an agent is given besides the settings of the person. The theme that follows
/// the app is named only when it is in the folder of Claude the agent runs with.
fn claude_extras(
    config: &crate::config::Config,
    provider: &crate::config::ProviderProfile,
    folder: &str,
    is_dark: Option<bool>,
) -> crate::agents::ClaudeExtras {
    let mut extras = crate::agents::ClaudeExtras::of(config, folder, is_dark.unwrap_or(true));
    let own = crate::config::ClaudeLook::own_theme();

    if provider.status_hooks == "claude"
        && extras.settings.get("theme").and_then(|theme| theme.as_str()) == Some(own.as_str())
        && !crate::claude_theme::ready(crate::claude_config::Places::of(Some(provider)).home())
    {
        extras.settings.remove("theme");
    }

    extras
}

/// Takes the colours the app wears now as the theme of Claude: an agent that starts
/// is drawn with them, and the ones that run follow. Nothing is written while the
/// settings do not ask for it, and never where no agent of the app ran.
#[tauri::command(async)]
pub fn claude_theme_wear(
    state: State<'_, AppState>,
    theme: crate::claude_theme::Theme,
) -> CommandResult<()> {
    let homes: Vec<std::path::PathBuf> = {
        let config = state.config.lock();
        let look = &config.agents.look;

        if look.follow_theme && !look.theme_colors {
            config
                .providers
                .iter()
                .filter(|provider| provider.status_hooks == "claude")
                .map(|provider| {
                    crate::claude_config::Places::of(Some(provider))
                        .home()
                        .to_path_buf()
                })
                .chain(claude_homes(&config).into_iter().skip(1).map(|(_, home)| home))
                .collect()
        } else {
            Vec::new()
        }
    };

    crate::claude_theme::wear(theme, &homes).map_err(Into::into)
}

/// Writes the plugin of Claude as the settings ask for it.
pub fn plugin_write(state: &AppState) -> CommandResult<()> {
    let drives = state.config.lock().agents.integration.drives;
    let program = std::env::current_exe().map_err(|error| error.to_string())?;

    crate::claude_plugin::write(
        &crate::config::data_dir(),
        &crate::cli::program(&program),
        drives,
    )
    .map_err(|error| error.to_string()).map_err(Into::into)
}

/// How the plugin of the app is in Claude.
fn plugin_health(
    state: &AppState,
    account: Option<&str>,
) -> CommandResult<crate::claude_plugin::Health> {
    let drives = state.config.lock().agents.integration.drives;
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let (provider, _) = claude_place(state, None, account)?;

    Ok(crate::claude_plugin::health(
        &provider,
        &crate::config::data_dir(),
        &crate::cli::program(&program),
        drives,
    ))
}

/// How the plugin of the app is in Claude.
#[tauri::command(async)]
pub fn claude_plugin_state(
    state: State<'_, AppState>,
    account_id: Option<String>,
) -> CommandResult<crate::claude_plugin::Health> {
    plugin_health(&state, account_id.as_deref())
}

/// Installs the plugin of the app in Claude, puts right the one it has, or takes it
/// away. The person asked for it.
#[tauri::command(async)]
pub fn claude_plugin_change(
    state: State<'_, AppState>,
    install: bool,
    account_id: Option<String>,
) -> CommandResult<crate::claude_plugin::Health> {
    let (provider, _) = claude_place(&state, None, account_id.as_deref())?;

    if install {
        plugin_write(&state)?;
        crate::claude_plugin::repair(&provider, &crate::config::data_dir())?;
    } else {
        crate::claude_plugin::uninstall(&provider)?;
    }

    plugin_health(&state, account_id.as_deref())
}

#[tauri::command]
pub fn pty_write(state: State<'_, AppState>, id: u32, data: String) -> CommandResult<()> {
    state
        .ptys
        .write(id, data.as_bytes())
        .map_err(|error| error.to_string()).map_err(Into::into)
}

#[tauri::command]
pub fn pty_resize(state: State<'_, AppState>, id: u32, cols: u16, rows: u16) -> CommandResult<()> {
    state
        .ptys
        .resize(id, cols, rows)
        .map_err(|error| error.to_string()).map_err(Into::into)
}

/// Runs a cell of a notebook and waits for it to end. What it gives comes as it does.
#[tauri::command]
pub async fn kernel_run(
    window: WebviewWindow,
    state: State<'_, AppState>,
    run: CellRun,
    on_output: Channel<Vec<serde_json::Value>>,
) -> Result<CellEnd, KernelError> {
    let kernels = Arc::clone(&state.kernels);
    let owner = window.label().to_string();

    // a cell may run for hours: it waits apart from everything else
    tauri::async_runtime::spawn_blocking(move || {
        kernels.run(&run, &owner, move |given| {
            let _ = on_output.send(given);
        })
    })
    .await
    .map_err(|error| KernelError::Ended(error.to_string()))?
}

/// Asks the cell of a notebook that is running to stop.
#[tauri::command(async)]
pub fn kernel_stop(state: State<'_, AppState>, id: String) {
    state.kernels.stop(&id);
}

/// Ends the program of a notebook, with all its cells left in it.
#[tauri::command(async)]
pub fn kernel_end(state: State<'_, AppState>, id: String) {
    state.kernels.end(&id);
}

/// The tool whose settings are looked at, and the folder they rule in: a folder of
/// this machine, or none for what rules everywhere.
fn claude_place(
    state: &AppState,
    folder: Option<&str>,
    account: Option<&str>,
) -> CommandResult<(crate::config::ProviderProfile, Option<std::path::PathBuf>)> {
    let config = state.config.lock().clone();
    let provider = config
        .providers
        .iter()
        .find(|provider| provider.status_hooks == "claude")
        .ok_or(crate::error::AppError::new(
            "agents.no_claude",
            "Claude is not among the tools of the settings",
        ))?;
    let provider = config.as_account(provider, account)?;
    let folder = folder.map(harness::expand);

    if let Some(folder) = &folder {
        if git::is_network(folder) || !folder.is_dir() {
            return Err(crate::error::AppError::new(
                "files.not_folder",
                format!("{} is not a folder here", folder.display()),
            )
            .with("name", folder.display().to_string()));
        }
    }

    Ok((provider, folder))
}

/// What Claude is set to in a folder, or everywhere. Its files are only read.
#[tauri::command(async)]
pub fn claude_view(
    state: State<'_, AppState>,
    account_id: Option<String>,
    folder: Option<String>,
) -> CommandResult<crate::claude_config::ClaudeView> {
    let (provider, folder) = claude_place(&state, folder.as_deref(), account_id.as_deref())?;
    let mut view = crate::claude_config::view(
        &crate::claude_config::Places::of(Some(&provider)),
        folder.as_deref(),
    );

    if let Ok(program) = std::env::current_exe() {
        view.runner = crate::cli::program(&program).to_string_lossy().into_owned();
    }

    Ok(view)
}

/// The settings of Claude that can be changed from the app, as its file says them.
#[tauri::command(async)]
pub fn claude_options(
    state: State<'_, AppState>,
    account_id: Option<String>,
) -> CommandResult<crate::claude_options::Options> {
    let (provider, _) = claude_place(&state, None, account_id.as_deref())?;
    let places = crate::claude_config::Places::of(Some(&provider));

    Ok(crate::claude_options::read(places.home()))
}

/// Changes some settings of Claude. The person saw what changes and said yes.
#[tauri::command(async)]
pub fn claude_options_write(
    state: State<'_, AppState>,
    account_id: Option<String>,
    changes: std::collections::BTreeMap<String, Option<serde_json::Value>>,
    seen: String,
) -> CommandResult<crate::claude_options::Options> {
    let (provider, _) = claude_place(&state, None, account_id.as_deref())?;
    let places = crate::claude_config::Places::of(Some(&provider));

    crate::claude_options::write(
        places.home(),
        &crate::config::data_dir(),
        &changes,
        &seen,
    )}

/// Who is signed in to an account of Claude, by its own command: the app reads none of
/// its secrets.
#[tauri::command(async)]
pub fn claude_account(
    state: State<'_, AppState>,
    account_id: Option<String>,
) -> CommandResult<crate::claude_config::Account> {
    let (provider, _) = claude_place(&state, None, account_id.as_deref())?;

    crate::claude_config::account(&provider).map_err(Into::into)
}

/// What Claude says of the limits of the person, by its own command. Nothing is asked of
/// a model: a tool that would is not believed.
#[tauri::command(async)]
pub fn usage_report(
    state: State<'_, AppState>,
    account_id: Option<String>,
) -> CommandResult<String> {
    type Said = std::collections::BTreeMap<String, (std::time::Instant, String)>;

    /// What it said last of each account, and when: every window asks, and one answer is
    /// for all of them.
    static LAST: parking_lot::Mutex<Said> = parking_lot::Mutex::new(Said::new());
    /// How long an answer is the one to give.
    const HOLDS: std::time::Duration = std::time::Duration::from_secs(10);

    // held while Claude is asked: who asks meanwhile waits for that answer, and runs nothing
    let mut last = LAST.lock();

    let account = account_id.clone().unwrap_or_default();

    if let Some((at, said)) = last.get(&account) {
        if at.elapsed() < HOLDS {
            return Ok(said.clone());
        }
    }

    let (provider, _) = claude_place(&state, None, account_id.as_deref())?;
    let words = crate::usage::REPORT_ARGS.map(ToString::to_string);
    let said =
        crate::claude_config::said(&provider, &words, std::time::Duration::from_secs(30))?;
    let report: String =
        crate::usage::report(&said).ok_or_else(|| AppError::from("Claude did not say it"))?;

    last.insert(account, (std::time::Instant::now(), report.clone()));

    Ok(report)
}

/// The tools of the person, with the code of each and whether they said yes to it.
#[tauri::command(async)]
pub fn tools_list(state: State<'_, AppState>) -> Vec<crate::tools::Tool> {
    let agents = state.config.lock().agents.clone();

    crate::tools::list(&crate::tools::folder(), &agents)
}

/// Makes the file of a new tool, and gives its path.
#[tauri::command(async)]
pub fn tool_create(name: String) -> CommandResult<String> {
    crate::tools::create(&crate::tools::folder(), &name).map_err(Into::into)
}

/// Uses a tool as an agent of a harness would, for the person to try it. Only one they
/// said yes to.
#[tauri::command(async)]
pub fn tool_call(
    state: State<'_, AppState>,
    file: String,
    input: serde_json::Value,
    folder: String,
) -> CommandResult<crate::tools::Called> {
    let config = state.config.lock().clone();
    let tool = crate::tools::list(&crate::tools::folder(), &config.agents)
        .into_iter()
        .find(|tool| tool.file == file)
        .ok_or(crate::error::AppError::new("tools.missing", "the tool is not there"))?;

    if tool.trust != crate::tools::Trust::Approved {
        return Err(crate::error::AppError::new(
            "tools.changed",
            "the tool changed: look at it and say yes to it again",
        ));
    }

    Ok(crate::tools::call(
        &tool,
        &input,
        crate::tools::Around {
            root: std::path::PathBuf::from(folder),
            secrets: state.vault.clone(),
            variables: config.http.variables(None)?,
            network: Arc::new(crate::http_net::Network::with_no_identity(
                &config.http.network,
                &state.vault,
            )),
        },
    ))
}

/// Changes the servers of Claude, by `claude mcp`. The person confirmed it.
#[tauri::command(async)]
pub fn claude_server_change(
    state: State<'_, AppState>,
    account_id: Option<String>,
    folder: Option<String>,
    change: crate::claude_config::ServerChange,
) -> CommandResult<String> {
    let (provider, folder) = claude_place(&state, folder.as_deref(), account_id.as_deref())?;

    crate::claude_config::change(&provider, folder.as_deref(), &change).map_err(Into::into)
}

/// Tests a server of Claude, which starts it. The person asked for it.
#[tauri::command(async)]
pub fn claude_server_test(
    state: State<'_, AppState>,
    account_id: Option<String>,
    folder: Option<String>,
    name: String,
) -> CommandResult<crate::claude_config::Tested> {
    let (provider, folder) = claude_place(&state, folder.as_deref(), account_id.as_deref())?;

    crate::claude_config::test(&provider, folder.as_deref(), &name)}

/// The program that would run the cells of a notebook. Nothing is run to know it.
#[tauri::command(async)]
pub fn kernel_find(runtime: Runtime, folder: String) -> Option<String> {
    crate::kernels::find(runtime, std::path::Path::new(&folder))
        .map(|program| program.to_string_lossy().into_owned())
}

/// The folder the process of a terminal is in, when the system tells.
#[tauri::command]
pub fn pty_cwd(state: State<'_, AppState>, id: u32) -> Option<String> {
    let pid = state.ptys.pid(id)?;

    crate::cwd::of(pid).map(|path| path.to_string_lossy().into_owned())
}

/// What a terminal runs the code of a folder with: the Node its shell would find, and
/// the one the project asks for. Nothing when the system does not tell where it looks.
#[tauri::command(async)]
pub fn pty_runtime(
    state: State<'_, AppState>,
    id: u32,
    folder: Option<String>,
) -> Option<crate::runtime::ShellRuntime> {
    let path = crate::cwd::path_variable(state.ptys.pid(id)?)?;

    Some(crate::runtime::of(
        &path,
        folder.as_deref().map(std::path::Path::new),
    ))
}

/// The fonts VS Code is set to for this person, for the settings to take when asked.
#[tauri::command(async)]
pub fn vscode_fonts() -> Option<crate::fonts::EditorFonts> {
    crate::fonts::vscode()
}

/// The profiles of the VS Code of this person, with what they say that has a place here.
#[tauri::command(async)]
pub fn vscode_profiles() -> Vec<crate::vscode_user::EditorProfile> {
    crate::vscode_user::profiles()
}

/// The settings as they come, before the person changes any.
#[tauri::command]
pub fn config_factory() -> Config {
    Config::default()
}

/// Asks the person for a folder, with the dialog of the system. A folder of the
/// network is not taken: nothing here reads one.
#[tauri::command(async)]
pub fn folder_pick() -> Result<Option<String>, crate::error::AppError> {
    let Some(folder) = rfd::FileDialog::new().pick_folder() else {
        return Ok(None);
    };

    if crate::git::is_network(&folder) {
        return Err(crate::error::AppError::new(
            "files.network",
            "a folder of the network cannot be opened",
        ));
    }

    Ok(Some(folder.to_string_lossy().into_owned()))
}

/// Asks the person for a file, with the dialog of the system.
#[tauri::command(async)]
pub fn file_pick() -> Option<String> {
    rfd::FileDialog::new()
        .pick_file()
        .map(|file| file.to_string_lossy().into_owned())
}

/// The colour themes of the person, as their files say them.
#[tauri::command(async)]
pub fn themes_list() -> Vec<themes::ThemeSource> {
    themes::list(&config::config_dir())
}

#[tauri::command(async)]
pub fn theme_save(theme: themes::Theme) -> CommandResult<()> {
    themes::save(&config::config_dir(), &theme).map_err(Into::into)
}

/// Sends a theme of the person to the bin.
#[tauri::command(async)]
pub fn theme_remove(id: String) -> CommandResult<()> {
    themes::remove(&config::config_dir(), &id)}

/// Writes a theme where the person says, with the dialog of the system. Whether it
/// was written: they may leave the dialog.
#[tauri::command(async)]
pub fn theme_export(theme: themes::Theme) -> CommandResult<bool> {
    let Some(path) = rfd::FileDialog::new()
        .add_filter("JSON", &["json"])
        .set_file_name(format!("{}.json", theme.id))
        .save_file()
    else {
        return Ok(false);
    };

    themes::export(&path, &theme)?;

    Ok(true)
}

/// Writes a picture of the app (a diagram) where the person says, with the dialog of
/// the system. Whether it was written: they may leave the dialog.
#[tauri::command(async)]
pub fn picture_save(name: String, kind: String, data: String) -> CommandResult<bool> {
    let bytes = crate::files::picture_bytes(&kind, &data)?;
    let Some(path) = rfd::FileDialog::new()
        .add_filter(kind.to_uppercase(), &[kind.as_str()])
        .set_file_name(format!("{name}.{kind}"))
        .save_file()
    else {
        return Ok(false);
    };

    std::fs::write(path, bytes).map_err(|error| error.to_string())?;

    Ok(true)
}

/// What the app was asked from outside its windows, for the window that takes it:
/// each request is done once.
#[tauri::command]
pub fn requests_take(state: State<'_, AppState>) -> Vec<crate::requests::Request> {
    std::mem::take(&mut *state.requests.lock())
}

/// Whether something dropped on a window is a `folder`, a `file`, or `none` of what
/// the app opens.
#[tauri::command(async)]
pub fn drop_kind(path: String) -> &'static str {
    crate::requests::kind_of(std::path::Path::new(&path))
}

/// The harnesses agents were started from last: the menu of the tray offers them.
#[tauri::command]
pub fn recent_agents_set(app: AppHandle, state: State<'_, AppState>, ids: Vec<String>) {
    let ids: Vec<String> = ids
        .into_iter()
        .take(crate::tray::RECENT_AGENTS * 4)
        .collect();

    if std::mem::replace(&mut *state.recent_agents.lock(), ids.clone()) != ids {
        crate::tray::refresh(&app);
    }
}

/// What the window had open in the last run.
#[tauri::command]
pub fn session_load(window: WebviewWindow, state: State<'_, AppState>) -> serde_json::Value {
    // the other windows are handed theirs as they open (`window_claim`)
    if window.label() == windows::MAIN {
        state.sessions.lock().main.clone()
    } else {
        serde_json::Value::Null
    }
}

/// Keeps what the window has open, for the next run. Off the thread of the windows: it
/// writes a file. One window sends its own one after the other, and two windows that
/// write at once take turns: the last to write has what both said.
#[tauri::command(async)]
pub fn session_save(
    window: WebviewWindow,
    state: State<'_, AppState>,
    session: serde_json::Value,
) -> CommandResult<()> {
    {
        let mut sessions = state.sessions.lock();

        if window.label() == windows::MAIN {
            sessions.main = session;
        } else {
            sessions.others.insert(
                window.label().to_string(),
                (session, windows::bounds_of(&window)),
            );
        }
    }

    static WRITING: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
    let _turn = WRITING.lock();
    // read again once it is its turn: another window may have said something meanwhile
    let whole = state.sessions.lock().compose();

    crate::session::save(&config::data_dir(), &whole)}

/// A window says how much of what a terminal printed it has shown: the core sends no
/// more than it can take.
#[tauri::command]
pub fn pty_ack(state: State<'_, AppState>, id: u32, bytes: usize) {
    state.ptys.shown(id, bytes);
}

/// Stops sending what a terminal prints, while its tab goes to another window.
#[tauri::command]
pub fn pty_detach(state: State<'_, AppState>, id: u32) -> CommandResult<()> {
    state.ptys.detach(id).map_err(|error| error.to_string()).map_err(Into::into)
}

/// Gives a terminal to the window that asks: what it printed meanwhile, then the rest.
#[tauri::command]
pub fn pty_attach(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: u32,
    on_data: Channel<InvokeResponseBody>,
) -> CommandResult<()> {
    state
        .ptys
        .attach(id, window.label(), move |bytes| {
            let _ = on_data.send(InvokeResponseBody::Raw(bytes));
        })
        .map_err(|error| error.to_string()).map_err(Into::into)
}

/// How far from the pointer the corner of a new window goes, so that its tab is
/// under the pointer that dragged it out.
const DETACH_OFFSET: (f64, f64) = (90.0, 18.0);

/// Opens a window for a tab that was taken out of another, where the pointer is. The
/// tab waits there for the window to ask for it.
#[tauri::command(async)]
pub fn tab_detach(
    app: AppHandle,
    state: State<'_, AppState>,
    payload: serde_json::Value,
) -> CommandResult<String> {
    let label = windows::next_label();
    let bounds = app.cursor_position().ok().map(|cursor| windows::Bounds {
        x: cursor.x - DETACH_OFFSET.0,
        y: cursor.y - DETACH_OFFSET.1,
        width: 0.0,
        height: 0.0,
    });

    state.handoffs.lock().insert(
        label.clone(),
        serde_json::json!({ "kind": "tab", "tab": payload }),
    );

    if let Err(error) = windows::open(&app, &label, bounds) {
        state.handoffs.lock().remove(&label);

        return Err(error.to_string().into());
    }

    let _ = app.emit(windows::CHANGED_EVENT, ());

    Ok(label)
}

/// What waits for the window that asks: the tab it was opened for, or the session it
/// had in the last run. Given once.
#[tauri::command]
pub fn window_claim(window: WebviewWindow, state: State<'_, AppState>) -> serde_json::Value {
    state
        .handoffs
        .lock()
        .remove(window.label())
        .unwrap_or(serde_json::Value::Null)
}

/// Dresses the material of the window that asks in the theme of the app: by itself it
/// would wear the one of the system. Nothing happens in a window that has none.
#[tauri::command]
pub fn window_theme(window: WebviewWindow, state: State<'_, AppState>, dark: bool) {
    let material = crate::windows::backdrop(&state.config.lock().window);

    crate::windows::dress(&window, material, dark);
}

/// Stops the fetch, pull or push that is running. Not on the thread of the others:
/// it has to get through while one of them waits.
#[tauri::command(async)]
pub fn git_cancel() {
    git::cancel();
}

/// What is kept of the images pasted into terminals: how many, and their weight.
#[tauri::command(async)]
pub fn paste_kept() -> crate::paste::Kept {
    crate::paste::kept(&crate::paste::folder())
}

/// Drops the images pasted into terminals, and tells what is left of them.
#[tauri::command(async)]
pub fn paste_clear() -> crate::paste::Kept {
    let folder = crate::paste::folder();

    crate::paste::clear(&folder);
    crate::paste::kept(&folder)
}

/// The files copied in the file manager, which the page is not told the paths of.
#[tauri::command(async)]
pub fn clipboard_files() -> Vec<String> {
    crate::paste::copied_files()
}

/// Keeps an image pasted into a terminal as a file, and gives its path: the bytes come
/// as the body of the request, not as text.
#[tauri::command(async)]
pub fn paste_image(request: tauri::ipc::Request<'_>) -> CommandResult<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(crate::paste::PasteError::NotAnImage.to_string().into());
    };

    crate::paste::save(&crate::paste::folder(), bytes)
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|error| error.to_string()).map_err(Into::into)
}

/// Hands a tab to a window that is open, and brings that window to the front.
#[tauri::command]
pub fn tab_send(app: AppHandle, payload: serde_json::Value, target: String) -> CommandResult<()> {
    let window = app
        .get_webview_window(&target)
        .ok_or_else(|| crate::error::AppError::new(
            "windows.closed",
            format!("window {target} is closed"),
        ))?;

    app.emit_to(target.as_str(), TAB_ADOPT_EVENT, payload)
        .map_err(|error| error.to_string())?;

    let _ = window.unminimize();
    let _ = window.set_focus();

    Ok(())
}

/// The window of the app under the pointer; none when the pointer is over something
/// else.
#[tauri::command]
pub fn window_at(app: AppHandle, window: WebviewWindow) -> Option<String> {
    windows::at_cursor(&app, window.label())
}

/// A tab that is carried, as every window is told: which one it is over, and where.
#[derive(Clone, serde::Serialize)]
pub struct TabHover {
    tab: Option<crate::drag_card::Carried>,
    target: Option<String>,
    x: f64,
    y: f64,
}

/// What the window a tab is carried from is told.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hovered {
    /// Whether the tab is drawn out of the windows, by the system.
    is_drawn: bool,
    target: Option<String>,
}

/// Tells every window which one a dragged tab is over, and where, so that it shows its
/// place there; none when the drag ends or leaves the app. Out of the window it is
/// from, the tab follows the pointer as a card of the system.
#[tauri::command]
pub fn tab_hover(
    app: AppHandle,
    window: WebviewWindow,
    tab: Option<crate::drag_card::Carried>,
) -> Hovered {
    let over = tab.as_ref().and_then(|_| windows::at_cursor(&app, window.label()));
    let is_own = over.as_deref() == Some(window.label());
    let target = over.filter(|_| !is_own);
    let (x, y) = target
        .as_deref()
        .and_then(|target| windows::cursor_in(&app, target))
        .unwrap_or_default();
    let is_drawn = match &tab {
        Some(tab) if !is_own => crate::drag_card::show(crate::drag_card::card_of(
            tab,
            target.is_some(),
            window.scale_factor().unwrap_or(1.0),
        )),
        Some(_) => {
            crate::drag_card::hide();
            false
        }
        None => {
            crate::drag_card::end();
            false
        }
    };

    let _ = app.emit(TAB_HOVER_EVENT, TabHover { tab, target: target.clone(), x, y });

    Hovered { is_drawn, target }
}

/// The windows that are open, the main one first.
#[tauri::command]
pub fn window_list(app: AppHandle) -> Vec<String> {
    windows::labels(&app)
}

// off the thread of the window: ending a process may take a while
#[tauri::command(async)]
pub fn pty_kill(state: State<'_, AppState>, id: u32) {
    state.ptys.kill(id);
}

/// The folder git commands of the interface run in.
fn folder(dir: &str) -> &std::path::Path {
    std::path::Path::new(dir)
}

/// The folder a file is in.
fn beside(path: &str) -> String {
    folder(path)
        .parent()
        .map(|parent| parent.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Whether git may work in the repository of a folder (`git::guard`).
fn trusted(state: &State<'_, AppState>, dir: &str) -> CommandResult<()> {
    let trusted = state.config.lock().git.trusted_repositories.clone();

    git::guard(folder(dir), &trusted).map_err(Into::into)
}

/// The changes of the repository a folder is in; nothing when it is in none.
#[tauri::command(async)]
pub fn git_status(
    state: State<'_, AppState>,
    dir: String,
) -> CommandResult<Option<git::GitStatus>> {
    let Some(root) = git::root(folder(&dir)) else {
        return Ok(None);
    };

    // a repository that would have git run programs is read once it is trusted
    if trusted(&state, &dir).is_err() {
        return Ok(Some(git::GitStatus {
            root: root.to_string_lossy().replace('\\', "/"),
            untrusted: git::risks(&root),
            ..Default::default()
        }));
    }

    git::status(folder(&dir)).map(Some).map_err(Into::into)
}

#[tauri::command(async)]
pub fn git_stage(state: State<'_, AppState>, dir: String, paths: Vec<String>) -> CommandResult<()> {
    trusted(&state, &dir)?;
    git::stage(folder(&dir), &paths).map_err(Into::into)
}

#[tauri::command(async)]
pub fn git_unstage(
    state: State<'_, AppState>,
    dir: String,
    paths: Vec<String>,
) -> CommandResult<()> {
    trusted(&state, &dir)?;
    git::unstage(folder(&dir), &paths).map_err(Into::into)
}

#[tauri::command(async)]
pub fn git_discard(
    state: State<'_, AppState>,
    dir: String,
    paths: Vec<String>,
) -> CommandResult<()> {
    trusted(&state, &dir)?;

    let history = history(&state);
    // the paths are told from the repository, which a terminal may be deep inside of
    let root = git::root(folder(&dir)).unwrap_or_else(|| folder(&dir).to_path_buf());

    // what is thrown away can still be found
    for path in &paths {
        history.keep(&root.join(path), crate::history::Reason::BeforeUndo);
    }

    git::discard(folder(&dir), &paths, &|path| files::trash(path).map_err(Into::into)).map_err(Into::into)
}

#[tauri::command(async)]
pub fn git_commit(
    state: State<'_, AppState>,
    dir: String,
    message: String,
) -> CommandResult<String> {
    trusted(&state, &dir)?;
    git::commit(folder(&dir), &message).map_err(Into::into)
}

#[tauri::command(async)]
pub fn git_push(state: State<'_, AppState>, dir: String) -> CommandResult<()> {
    trusted(&state, &dir)?;
    git::push(folder(&dir)).map_err(git::coded)
}

#[tauri::command(async)]
pub fn git_branches(state: State<'_, AppState>, dir: String) -> CommandResult<Vec<git::GitBranch>> {
    trusted(&state, &dir)?;
    git::branches(folder(&dir)).map_err(Into::into)
}

#[tauri::command(async)]
pub fn git_switch(state: State<'_, AppState>, dir: String, name: String) -> CommandResult<()> {
    trusted(&state, &dir)?;
    git::switch(folder(&dir), &name).map_err(Into::into)
}

#[tauri::command(async)]
pub fn git_create_branch(
    state: State<'_, AppState>,
    dir: String,
    name: String,
) -> CommandResult<()> {
    trusted(&state, &dir)?;
    git::create_branch(folder(&dir), &name).map_err(Into::into)
}

/// The folders the repository is worked on in.
#[tauri::command(async)]
pub fn git_worktrees(
    state: State<'_, AppState>,
    dir: String,
) -> CommandResult<Vec<git::Worktree>> {
    trusted(&state, &dir)?;
    git::worktrees(folder(&dir)).map_err(Into::into)
}

/// Makes a folder for a new branch, beside the repository. Gives where it is.
#[tauri::command(async)]
pub fn git_worktree_add(
    state: State<'_, AppState>,
    dir: String,
    name: String,
) -> CommandResult<String> {
    trusted(&state, &dir)?;
    git::worktree_add(folder(&dir), &name)}

#[tauri::command(async)]
pub fn git_worktree_remove(
    state: State<'_, AppState>,
    dir: String,
    path: String,
) -> CommandResult<()> {
    trusted(&state, &dir)?;
    git::worktree_remove(folder(&dir), &path)}

/// The folder a line is written in: the one the shell tells, or the one of its process.
fn line_folder(state: &State<'_, AppState>, id: u32, told: Option<&str>) -> Option<std::path::PathBuf> {
    match told {
        Some(told) => Some(told.into()),
        None => crate::cwd::of(state.ptys.pid(id)?),
    }
}

/// What the line being written in a terminal can go on with, by where it comes from.
#[tauri::command(async)]
pub fn complete_line(
    state: State<'_, AppState>,
    id: u32,
    ask: crate::complete::Ask,
) -> std::collections::BTreeMap<String, Vec<crate::complete::Offer>> {
    let (config, trusted) = {
        let config = state.config.lock();

        (
            config.terminal.completion.clone(),
            config.git.trusted_repositories.clone(),
        )
    };
    let Some(folder) = line_folder(&state, id, ask.folder.as_deref()) else {
        return Default::default();
    };
    let path = state.ptys.pid(id).and_then(crate::cwd::path_variable);

    crate::complete::offers(
        &config,
        &ask,
        &folder,
        path.as_ref(),
        &trusted,
        &config::data_dir(),
    )
}

/// Which of the paths a terminal shows are there, each in its place.
#[tauri::command(async)]
pub fn pty_paths(
    state: State<'_, AppState>,
    id: u32,
    folder: Option<String>,
    words: Vec<String>,
) -> Vec<Option<crate::complete::Named>> {
    line_folder(&state, id, folder.as_deref())
        .map(|folder| crate::complete::named(&folder, &words))
        .unwrap_or_default()
}

/// Keeps a line that was run, when the person wants them kept.
#[tauri::command(async)]
pub fn complete_remember(
    state: State<'_, AppState>,
    id: u32,
    folder: Option<String>,
    line: String,
) -> CommandResult<()> {
    let is_wanted = {
        let completion = &state.config.lock().terminal.completion;

        completion.enabled && completion.remember
    };
    let Some(folder) = line_folder(&state, id, folder.as_deref()).filter(|_| is_wanted) else {
        return Ok(());
    };

    crate::complete::past::remember(&config::data_dir(), &folder, &line)
        .map_err(|error| error.to_string().into())
}

/// How many lines are kept.
#[tauri::command(async)]
pub fn complete_kept() -> usize {
    crate::complete::past::count(&config::data_dir())
}

/// Forgets the lines that were kept.
#[tauri::command(async)]
pub fn complete_forget() -> CommandResult<()> {
    crate::complete::past::forget(&config::data_dir()).map_err(|error| error.to_string().into())
}

/// Which of some programs this machine has.
#[tauri::command(async)]
pub fn complete_installed(names: Vec<String>) -> Vec<String> {
    crate::complete::installed(&names)
}

/// What the person wrote of their own programs, by name.
#[tauri::command(async)]
pub fn complete_own() -> std::collections::BTreeMap<String, String> {
    crate::complete::own(&crate::complete::own_dir())
}

/// The folder those files go in, made when it is not there.
#[tauri::command(async)]
pub fn complete_own_folder() -> CommandResult<String> {
    let dir = crate::complete::own_dir();

    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;

    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn git_stashes(state: State<'_, AppState>, dir: String) -> CommandResult<Vec<git::GitStash>> {
    trusted(&state, &dir)?;
    git::stashes(folder(&dir)).map_err(Into::into)
}

#[tauri::command(async)]
pub fn git_stash(
    state: State<'_, AppState>,
    dir: String,
    message: Option<String>,
) -> CommandResult<()> {
    trusted(&state, &dir)?;
    git::stash(folder(&dir), message.as_deref()).map_err(Into::into)
}

/// Does something else in the repository: brings, joins, renames, puts back.
#[tauri::command(async)]
pub fn git_act(
    state: State<'_, AppState>,
    dir: String,
    action: git::GitAction,
) -> CommandResult<()> {
    trusted(&state, &dir)?;
    git::act(folder(&dir), &action).map_err(git::coded)?;

    // nobody waits for it
    if matches!(
        action,
        git::GitAction::Fetch | git::GitAction::FetchAll | git::GitAction::Pull { .. }
    ) {
        std::thread::spawn(move || git::tidy(folder(&dir)));
    }

    Ok(())
}

/// The whole message of a commit; of the last one when none is named.
#[tauri::command(async)]
pub fn git_message(
    state: State<'_, AppState>,
    dir: String,
    hash: Option<String>,
) -> CommandResult<String> {
    trusted(&state, &dir)?;
    git::message(folder(&dir), hash.as_deref()).map_err(Into::into)
}

/// The most of a file a viewer is given: past it, the file is cut and says so.
const FILE_BYTES: usize = 2 * 1024 * 1024;

/// The same for a notebook, which holds its pictures inside: cut, it could not be read.
const NOTEBOOK_BYTES: usize = 25 * 1024 * 1024;

/// The biggest image a viewer shows.
const IMAGE_BYTES: u64 = 5 * 1024 * 1024;

/// The most of a PDF that is shown.
const PDF_BYTES: u64 = 25 * 1024 * 1024;

/// How many files "go to file" looks through.
const WALK_FILES: usize = 20_000;

/// The most commits given in one answer: a history is read by parts, and what was read
/// of it is read again in one when its branches change.
const MOST_COMMITS: usize = 100_000;

/// What may be known of the secrets: never a value.
#[tauri::command(async)]
pub fn secrets_list(state: State<'_, AppState>) -> CommandResult<Vec<vault::SecretInfo>> {
    state.vault.list()}

/// Keeps a secret. A value goes in here and comes out to the broker only; with none
/// given, the one the secret has stays.
#[tauri::command(async)]
pub fn secret_save(
    state: State<'_, AppState>,
    secret: vault::Secret,
    value: Option<String>,
) -> CommandResult<()> {
    state
        .vault
        .save(secret, value.as_deref().filter(|value| !value.is_empty()))}

#[tauri::command(async)]
pub fn secret_delete(state: State<'_, AppState>, name: String) -> CommandResult<()> {
    state.vault.remove(&name)}

/// Which folder the settings are in, and which one they will be in from the next start.
#[tauri::command(async)]
pub fn home_state() -> crate::config_home::HomeState {
    let base = config::base_dir();

    crate::config_home::state(&base, crate::config_home::active(&base).as_deref())
}

/// Makes a folder of the person the one of the settings, from the next start.
#[tauri::command(async)]
pub fn home_choose(folder: String) -> CommandResult<crate::config_home::Chosen> {
    crate::config_home::choose(
        &config::base_dir(),
        &config::config_dir(),
        std::path::Path::new(folder.trim()),
    )
}

/// Goes back to the folder of the system, from the next start.
#[tauri::command(async)]
pub fn home_leave() -> CommandResult<()> {
    crate::config_home::leave(&config::base_dir())
}

/// Asks the person with a dialog of the system, that nothing of the page can answer: what
/// takes the secrets out of the store, or writes over them, is agreed to by them alone.
fn agreed(title: &str, text: &str) -> CommandResult<()> {
    let answer = rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Warning)
        .set_title(title)
        .set_description(text)
        .set_buttons(rfd::MessageButtons::YesNo)
        .show();

    if answer == rfd::MessageDialogResult::Yes {
        Ok(())
    } else {
        Err(crate::error::AppError::new("cancelled", "it was cancelled"))
    }
}

/// Ends the app and starts it again: a folder of the settings chosen now is used from
/// there. The page asks the person before.
#[tauri::command]
pub fn app_restart(app: AppHandle) {
    app.request_restart();
}

/// Writes the secrets, sealed with words of the person, in the folder they chose, once
/// they agree to it in a dialog of the system. The words are used here and kept nowhere.
#[tauri::command(async)]
pub fn home_seal(
    state: State<'_, AppState>,
    words: String,
    with_sessions: bool,
) -> CommandResult<usize> {
    let folder = crate::config_home::chosen_folder(&config::base_dir())?;
    let count = state
        .vault
        .list()?
        .iter()
        .filter(|secret| secret.has_value)
        .count();
    let sessions = if with_sessions {
        crate::config_home::sessions(&state.config.lock().http.clone(), &state.vault)
    } else {
        Vec::new()
    };
    let open = sessions.len();
    let place = folder.join(crate::config_home::SEALED_FILE);

    if state.language.lock().starts_with("es") {
        let more = if open > 0 {
            format!(" y {open} sesiones abiertas (tokens y cookies)")
        } else {
            String::new()
        };

        agreed(
            "Sellar los secretos",
            &format!(
                "Se van a escribir {count} secretos{more}, cifrados con las palabras que escribiste, en:\n{}\n\n¿Continuar?",
                place.display()
            ),
        )?;
    } else {
        let more = if open > 0 {
            format!(" and {open} open sessions (tokens and cookies)")
        } else {
            String::new()
        };

        agreed(
            "Seal the secrets",
            &format!(
                "{count} secrets{more} will be written, encrypted with the words you typed, in:\n{}\n\nGo on?",
                place.display()
            ),
        )?;
    }

    crate::config_home::seal(&folder, &state.vault, &words, sessions)
}

/// Opens the sealed secrets of the folder with the words, and keeps them in the store of
/// the system, once the person agrees to it in a dialog of the system.
#[tauri::command(async)]
pub fn home_unseal(state: State<'_, AppState>, words: String) -> CommandResult<usize> {
    let folder = crate::config_home::chosen_folder(&config::base_dir())?;
    let place = folder.join(crate::config_home::SEALED_FILE);

    if state.language.lock().starts_with("es") {
        agreed(
            "Abrir los secretos sellados",
            &format!(
                "Los secretos de:\n{}\nquedan en el almacén de credenciales de este computador, sobre los del mismo nombre.\n\n¿Continuar?",
                place.display()
            ),
        )?;
    } else {
        agreed(
            "Open the sealed secrets",
            &format!(
                "The secrets of:\n{}\nare kept in the credential store of this computer, over the ones of the same name.\n\nGo on?",
                place.display()
            ),
        )?;
    }

    crate::config_home::unseal(&folder, &state.vault, &words)
}

/// Makes the folder of the settings a repository of its own.
#[tauri::command(async)]
pub fn home_git_init() -> CommandResult<()> {
    let folder = crate::config_home::chosen_folder(&config::base_dir())?;

    Ok(crate::git::init(&folder)?)
}

/// Says where the repository of the folder of the settings is pushed to.
#[tauri::command(async)]
pub fn home_git_remote(url: String) -> CommandResult<()> {
    let folder = crate::config_home::chosen_folder(&config::base_dir())?;

    Ok(crate::git::set_remote(&folder, &url)?)
}

/// A request of a `.http` file to run, as the page asks for it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRun {
    /// The name the page gives this run, to cancel it by.
    id: String,
    /// The text of the file, as it is in the editor.
    text: String,
    /// The file it is of; empty for a draft that is in none.
    path: String,
    index: usize,
    fresh: bool,
    /// Whether the person trusts what the file runs and sends.
    trusted: bool,
    /// The tab a connection that stays open is of: it ends with it.
    #[serde(default)]
    pane: String,
    /// Whether the page follows an answer that is a stream of events (`on_live`).
    #[serde(default)]
    follows: bool,
}

impl HttpRun {
    /// The file it is of, when it may be run.
    fn file(&self) -> CommandResult<http_file::HttpFile> {
        let file = http_file::parse(&self.text);

        // the window asks first; this is for what it could read otherwise
        if !self.trusted && file.needs_trust() {
            return Err(crate::error::AppError::new(
                "http.untrusted",
                "this file has scripts or reads files, and it is not trusted",
            ));
        }

        Ok(file)
    }

    fn call(&self) -> http_run::Call {
        http_run::Call {
            folder: folder(&self.path)
                .parent()
                .filter(|_| !self.path.is_empty())
                .map(std::path::Path::to_path_buf),
            file: self.path.clone(),
            index: self.index,
            fresh: self.fresh,
            ..http_run::Call::default()
        }
    }

    fn whose(&self, window: &WebviewWindow) -> live::Whose {
        live::Whose {
            id: self.id.clone(),
            pane: self.pane.clone(),
            window: window.label().to_string(),
        }
    }
}

/// How often a run that waits looks at whether it was cancelled.
const CANCEL_CHECK: std::time::Duration = std::time::Duration::from_millis(50);

/// Runs a request of a `.http` file through the broker, with what it depends on and its
/// scripts: secrets are put in on the way out and taken out of what comes back. An answer
/// that is a stream of events goes on after this ends, as a connection of the same name.
#[tauri::command(async)]
pub fn http_run(
    window: WebviewWindow,
    state: State<'_, AppState>,
    run: HttpRun,
    on_live: Channel<Vec<live::LiveEvent>>,
) -> CommandResult<Vec<http_run::Step>> {
    let file = run.file()?;
    let is_cancelled = Arc::new(AtomicBool::new(false));
    let (done, wait) = std::sync::mpsc::channel();
    let http = state.config.lock().http.clone();
    let (vault, session) = (state.vault.clone(), state.http.clone());
    let mark = is_cancelled.clone();
    let id = run.id.clone();
    let (whose, connections) = (run.whose(&window), state.live.clone());
    let closer = Arc::new(crate::broker::Closer::default());
    let breaker = closer.clone();

    state
        .http_runs
        .lock()
        .insert(id.clone(), is_cancelled.clone());

    // nobody waits for one that is cancelled: it is broken when its answer could be a
    // stream, and else is left to end on its own
    std::thread::spawn(move || {
        let open = |answer: crate::broker::Response,
                    body: Box<dyn std::io::Read + Send>,
                    prepared: &crate::broker::Prepared| {
            // nobody waits for it any more
            if mark.load(Ordering::Relaxed) {
                return Err("it was cancelled".into());
            }

            let line = live::Line {
                hidden: prepared.hidden.clone(),
                saved: Vec::new(),
                filler: None,
                timeout: None,
            };
            let (url, closer) = (prepared.url.clone(), closer.clone());

            tauri::async_runtime::block_on(connections.run(
                whose.clone(),
                line,
                live_teller(on_live.clone()),
                move |io| live::sse::follow(answer, body, closer, url, io),
            ))
            .map_err(String::from)
        };
        let streams = http_run::Streams {
            closer: closer.clone(),
            open: &open,
        };

        done.send(http_run::run_streaming(
            &file,
            &run.call(),
            &http,
            &vault,
            &session,
            &mark,
            run.follows.then_some(&streams),
        ))
        .ok();
    });

    let result = loop {
        match wait.recv_timeout(CANCEL_CHECK) {
            Ok(result) => break result,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                break Err(crate::error::AppError::new(
                    "http.no_run",
                    "the request could not be run",
                ));
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                if is_cancelled.load(Ordering::Relaxed) {
                    // a stream that was just being opened ends with it
                    breaker.close();
                    break Err(crate::error::AppError::new("cancelled", "it was cancelled"));
                }
            }
        }
    };

    state.http_runs.lock().remove(&id);

    result}

/// Runs a collection: many requests, one after the other. It is told as it goes, and
/// cancelled as a request is (`http_cancel`).
#[tauri::command]
pub async fn http_collection_run(
    state: State<'_, AppState>,
    run: http_collection::Asked,
    on_event: Channel<http_collection::Event>,
) -> CommandResult<http_collection::Report> {
    let is_cancelled = Arc::new(AtomicBool::new(false));
    let around = http_collection::Around {
        http: Arc::new(state.config.lock().http.clone()),
        vault: state.vault.clone(),
        session: state.http.clone(),
    };
    let id = run.id.clone();
    let mark = is_cancelled.clone();

    state.http_runs.lock().insert(id.clone(), is_cancelled);

    // a collection may run for hours: it waits apart from everything else
    let result = tauri::async_runtime::spawn_blocking(move || {
        http_collection::run(&run.plan()?, &around, &mark, |event| {
            let _ = on_event.send(event);
        })
    })
    .await
    .map_err(|error| error.to_string());

    state.http_runs.lock().remove(&id);

    result?}

/// Tries how a server holds: the requests of a run, asked again and again by several at
/// once. It is told second by second, and cancelled as a request is (`http_cancel`).
#[tauri::command]
pub async fn http_load_run(
    state: State<'_, AppState>,
    run: crate::http_load::Asked,
    on_event: Channel<crate::http_load::Event>,
) -> CommandResult<crate::http_load::Report> {
    let is_cancelled = Arc::new(AtomicBool::new(false));
    let around = http_collection::Around {
        http: Arc::new(state.config.lock().http.clone()),
        vault: state.vault.clone(),
        session: state.http.clone(),
    };
    let id = run.id().to_string();
    let mark = is_cancelled.clone();

    state.http_runs.lock().insert(id.clone(), is_cancelled);

    let result = tauri::async_runtime::spawn_blocking(move || {
        let (plan, shape) = run.plan()?;

        crate::http_load::run(&plan, shape, &around, &mark, |event| {
            let _ = on_event.send(event);
        })
    })
    .await
    .map_err(|error| error.to_string());

    state.http_runs.lock().remove(&id);

    result?
}

/// How a run of a collection went, as a file to keep: JSON, or the XML of JUnit.
#[tauri::command(async)]
pub fn http_collection_write(
    report: http_collection::Report,
    format: http_collection::Format,
) -> String {
    http_collection::write_report(&report, format)
}

/// Stops waiting for a request, and does not make the ones after it.
#[tauri::command]
pub fn http_cancel(state: State<'_, AppState>, id: String) {
    if let Some(mark) = state.http_runs.lock().get(&id) {
        mark.store(true, Ordering::Relaxed);
    }
}

/// What tells the page of a connection.
fn live_teller(channel: Channel<Vec<live::LiveEvent>>) -> live::Tell {
    Arc::new(move |events| {
        let _ = channel.send(events);
    })
}

/// How a request that stays open was opened.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveOpened {
    /// Whether it is open: what it says comes apart, until it says that it is closed.
    is_open: bool,
    /// How what it depends on went, and itself the last. When it is not open, the last one
    /// says why.
    steps: Vec<http_run::Step>,
}

/// Runs what a request that stays open depends on, and reads what it asks for. It may be
/// given up on (`http_cancel`, `live_close`).
async fn live_prepare(
    state: &State<'_, AppState>,
    run: &HttpRun,
) -> CommandResult<(Vec<http_run::Step>, Option<live::Ask>)> {
    let file = run.file()?;
    let call = run.call();
    let http = state.config.lock().http.clone();
    let (vault, session) = (state.vault.clone(), state.http.clone());
    let is_cancelled = Arc::new(AtomicBool::new(false));
    let mark = is_cancelled.clone();

    state
        .http_runs
        .lock()
        .insert(run.id.clone(), is_cancelled.clone());

    let mut prepare = tauri::async_runtime::spawn_blocking(move || {
        http_run::prepare_live(&file, &call, &http, &vault, &session, &mark)
    });
    let result = loop {
        // a request that is waiting is left to end on its own
        match tokio::time::timeout(CANCEL_CHECK, &mut prepare).await {
            Ok(result) => {
                break result
                    .map_err(|_| crate::error::AppError::new(
                        "http.no_read",
                        "the request could not be read",
                    ))?
                    .map_err(crate::error::AppError::from)
            }
            Err(_) if is_cancelled.load(Ordering::Relaxed) => {
                break Err(crate::error::AppError::new("cancelled", "it was cancelled"));
            }
            Err(_) => {}
        }
    };

    state.http_runs.lock().remove(&run.id);

    if is_cancelled.load(Ordering::Relaxed) {
        return Err(crate::error::AppError::new("cancelled", "it was cancelled"));
    }

    result}

/// Opens a request of a `.http` file that stays open: gRPC, WebSocket, SSE, Socket.IO or
/// MQTT. Waits until it is open; what it says comes to `on_event`.
#[tauri::command]
pub async fn live_open(
    window: WebviewWindow,
    state: State<'_, AppState>,
    run: HttpRun,
    on_event: Channel<Vec<live::LiveEvent>>,
) -> CommandResult<LiveOpened> {
    let (mut steps, ask) = live_prepare(&state, &run).await?;
    let mut is_open = false;

    if let Some(ask) = ask {
        let connections = state.live.clone();

        match connections
            .open(run.whose(&window), ask, live_teller(on_event))
            .await
        {
            Ok(()) => is_open = true,
            Err(error) => {
                // it comes with the secrets taken out already: the connection cleans what it says
                if let Some(step) = steps.last_mut() {
                    step.fail(error);
                }
            }
        }
    }

    Ok(LiveOpened { is_open, steps })
}

/// Sends a message over a connection, with its variables and secrets put in by the same
/// rules it was opened with. Ends when it is written.
#[tauri::command]
pub async fn live_send(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    message: live::Outgoing,
) -> CommandResult<()> {
    let connections = state.live.clone();

    connections.send(window.label(), &id, message).await}

/// Closes a connection, or stops opening it.
#[tauri::command]
pub fn live_close(window: WebviewWindow, state: State<'_, AppState>, id: String) {
    if let Some(mark) = state.http_runs.lock().get(&id) {
        mark.store(true, Ordering::Relaxed);
    }
    state.live.close(window.label(), &id);
}

/// The services a gRPC request may call, with an example of what each method takes. They
/// are read from its `.proto` files, or asked to the server: its address may be only the
/// host.
#[tauri::command]
pub async fn live_services(
    state: State<'_, AppState>,
    run: HttpRun,
) -> CommandResult<Vec<live::proto::Service>> {
    let (steps, ask) = live_prepare(&state, &run).await?;
    let connections = state.live.clone();

    match ask {
        Some(ask) => connections.services(ask).await.map_err(Into::into),
        None => Err(steps
            .into_iter()
            .last()
            .and_then(|step| step.error)
            .unwrap_or_else(|| "what it depends on went wrong".into()).into()),
    }
}

/// What the requests of an environment left until the app is closed: the values of
/// variables, and the names of tokens.
#[tauri::command]
pub fn http_session(state: State<'_, AppState>, environment: String) -> http_run::SessionInfo {
    state.http.lock().info(&environment)
}

#[tauri::command]
pub fn http_session_forget(state: State<'_, AppState>, environment: String) {
    state.http.lock().forget(&environment);
}

/// What is in a folder, one level of it.
#[tauri::command(async)]
pub fn fs_list(dir: String) -> CommandResult<Vec<files::FileEntry>> {
    files::list(folder(&dir)).map_err(Into::into)
}

/// What tells the version of a file on the disk, without reading it: who shows it asks
/// before reading it again. Empty for one that is not there, or on another machine.
#[tauri::command(async)]
pub fn fs_stamp(path: String) -> String {
    let path = folder(&path);

    if git::is_network(path) {
        return String::new();
    }

    files::stamp(path)
}

/// The text of a file, for a viewer.
#[tauri::command(async)]
pub fn fs_read(path: String) -> CommandResult<files::FileText> {
    let path = folder(&path);
    let is_notebook = path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("ipynb"));

    if files::is_log(path) {
        return files::read_end(path, FILE_BYTES);
    }

    files::read(
        path,
        if is_notebook {
            NOTEBOOK_BYTES
        } else {
            FILE_BYTES
        },
    )}

/// An image, as a URL that holds it.
#[tauri::command(async)]
pub fn fs_read_image(path: String) -> CommandResult<String> {
    let is_pdf = path.to_ascii_lowercase().ends_with(".pdf");

    files::read_image(folder(&path), if is_pdf { PDF_BYTES } else { IMAGE_BYTES }).map_err(Into::into)
}

/// Writes a file, and gives what tells the version it left. With the `stamp` of the
/// version that was read, a file that is another one by now is not written over: an agent,
/// or another program, changed it meanwhile, and the person is asked first.
#[tauri::command(async)]
pub fn fs_write(
    state: State<'_, AppState>,
    path: String,
    text: String,
    stamp: Option<String>,
) -> CommandResult<String> {
    let history = history(&state);
    let file = folder(&path);

    if let Some(read) = stamp.filter(|read| !read.is_empty()) {
        let now = files::stamp(file);

        if now != read {
            return Err(AppError::new(
                "files.changed_outside",
                format!("{path} changed on disk since it was read"),
            )
            .with(
                "path",
                file.file_name()
                    .map_or_else(|| path.clone(), |name| name.to_string_lossy().into_owned()),
            ));
        }
    }

    // how it was goes first, when something else had changed it
    history.keep(file, crate::history::Reason::Found);
    files::write(file, &text)?;
    history.keep(file, crate::history::Reason::Saved);

    Ok(files::stamp(file))
}

/// The versions of the files, as the settings say now.
fn history(state: &AppState) -> crate::history::History {
    let config = state.config.lock().history.clone();

    crate::history::History::new(&config::data_dir(), config)
}

/// The versions that are kept of a file, the last one first.
#[tauri::command(async)]
pub fn history_versions(
    state: State<'_, AppState>,
    path: String,
) -> Vec<crate::history::Version> {
    history(&state).versions(folder(&path))
}

/// The files under a folder that have versions, the last changed first.
#[tauri::command(async)]
pub fn history_files(state: State<'_, AppState>, dir: String) -> Vec<crate::history::Kept> {
    history(&state).files(folder(&dir))
}

#[tauri::command(async)]
pub fn history_text(
    state: State<'_, AppState>,
    path: String,
    id: String,
) -> CommandResult<String> {
    history(&state).text(folder(&path), &id)}

/// Puts a file back as it was in a version, once how it is now is kept.
#[tauri::command(async)]
pub fn history_restore(
    state: State<'_, AppState>,
    path: String,
    id: String,
) -> CommandResult<()> {
    history(&state).restore(folder(&path), &id)}

/// Forgets the versions of a file; of every one, when none is named.
#[tauri::command(async)]
pub fn history_clear(state: State<'_, AppState>, path: Option<String>) -> CommandResult<()> {
    match path {
        Some(path) => history(&state).forget(folder(&path)),
        None => history(&state).clear(),
    }
}

/// The folder of each account of Claude, by its id: the main one first, with none.
pub(crate) fn claude_homes(config: &crate::config::Config) -> Vec<(String, std::path::PathBuf)> {
    let main = crate::usage::claude_home().map(|home| (String::new(), home));

    main.into_iter()
        .chain(config.agents.accounts.iter().filter_map(|account| {
            let dir = config.account_dir(Some(&account.id)).ok().flatten()?;

            Some((account.id.clone(), dir))
        }))
        .collect()
}

/// What the person asked the agents, the last first. What Claude kept by itself is read
/// too, when it is wanted.
#[tauri::command(async)]
pub fn prompts_list(
    state: State<'_, AppState>,
    with_claude: bool,
) -> Vec<crate::prompts::Prompt> {
    let homes = if with_claude {
        claude_homes(&state.config.lock())
    } else {
        Vec::new()
    };

    crate::prompts::list(&config::data_dir(), &homes)
}

/// What Claude said to the person, the last first: in a folder, or in all of them.
#[tauri::command(async)]
pub fn prompts_replies(
    state: State<'_, AppState>,
    cwd: Option<String>,
) -> Vec<crate::prompts::Prompt> {
    let homes = claude_homes(&state.config.lock());

    crate::prompts::replies(&homes, cwd.as_deref())
}

/// Forgets some of what the person asked, by when it was; all of it, when none is named.
#[tauri::command(async)]
pub fn prompts_forget(at: Vec<u64>) -> CommandResult<()> {
    crate::prompts::forget(&config::data_dir(), &at)}

#[tauri::command(async)]
pub fn fs_create(path: String, is_dir: bool) -> CommandResult<()> {
    files::create(folder(&path), is_dir)}

#[tauri::command(async)]
pub fn fs_rename(from: String, to: String) -> CommandResult<()> {
    files::rename(folder(&from), folder(&to))}

/// Copies a file or a folder to a new place, or moves it there.
#[tauri::command(async)]
pub fn fs_put(from: String, to: String, moves: bool, replaces: bool) -> CommandResult<u32> {
    files::put(folder(&from), folder(&to), moves, replaces)}

/// Sends a file or a folder to the recycle bin.
#[tauri::command(async)]
pub fn fs_trash(path: String) -> CommandResult<()> {
    files::trash(folder(&path))}

/// The folders git leaves out under one; none outside a repository.
#[tauri::command(async)]
pub fn fs_ignored(state: State<'_, AppState>, dir: String) -> CommandResult<Vec<String>> {
    if git::root(folder(&dir)).is_none() {
        return Ok(Vec::new());
    }

    trusted(&state, &dir)?;

    git::ignored_folders(folder(&dir)).map_err(Into::into)
}

/// What the project a folder is in says, in its `.vscode` folder, of how its files are
/// listed. It is only read: nothing of it is run, so it is given of any folder.
#[tauri::command(async)]
pub fn fs_vscode(dir: String) -> Option<crate::vscode::ProjectSettings> {
    crate::vscode::of_folder(folder(&dir))
}

/// The tasks the project a folder is in has in its `.vscode` folder. They are only read:
/// one runs when the person asks for it, in a terminal.
#[tauri::command(async)]
pub fn fs_vscode_tasks(dir: String) -> Option<crate::vscode::ProjectTasks> {
    crate::vscode::tasks_of(folder(&dir))
}

/// "Open with Vektora" in the file manager, as it is now; nothing outside of Windows.
#[tauri::command(async)]
pub fn explorer_entries() -> Option<crate::explorer::Entries> {
    crate::explorer::entries()
}

/// Puts one of its two entries, or takes it away. `label` is what it says.
#[tauri::command(async)]
pub fn explorer_set(
    entry: String,
    wanted: bool,
    label: String,
) -> CommandResult<Option<crate::explorer::Entries>> {
    match entry.as_str() {
        "classic" => crate::explorer::set_classic(wanted, &label)?,
        "modern" => crate::explorer::set_modern(wanted, &label)?,
        _ => return Err(crate::error::AppError::new("other", "there is no such entry")),
    }

    Ok(crate::explorer::entries())
}

/// The folders of the person that are gone to often.
#[derive(serde::Serialize)]
pub struct Places {
    desktop: Option<String>,
    home: Option<String>,
}

/// The home folder of the person and their desktop.
#[tauri::command(async)]
pub fn fs_places() -> Places {
    let slashed = |path: std::path::PathBuf| path.to_string_lossy().replace('\\', "/");

    Places {
        desktop: dirs::desktop_dir().map(slashed),
        home: dirs::home_dir().map(slashed),
    }
}

/// Shows a file in the file manager of the system; opens a folder there.
#[tauri::command(async)]
pub fn fs_reveal(path: String) -> CommandResult<()> {
    files::reveal(folder(&path))}

/// Every file under a folder, for "go to file".
#[tauri::command(async)]
pub fn fs_walk(root: String) -> CommandResult<Vec<String>> {
    files::walk(folder(&root), WALK_FILES)}

/// The lines that have a text, in the files under a folder. A search stops as soon as
/// another one is asked for: only the last one is waited for. With `after`, it goes on
/// where the part before stopped.
#[tauri::command(async)]
pub fn fs_search(
    state: State<'_, AppState>,
    root: String,
    query: String,
    after: Option<String>,
) -> CommandResult<search::Found> {
    let turn = state.searches.fetch_add(1, Ordering::Relaxed) + 1;

    search::search(
        folder(&root),
        &query,
        after.as_deref(),
        WALK_FILES,
        search::TIME,
        || state.searches.load(Ordering::Relaxed) == turn,
    ).map_err(Into::into)
}

/// The folder the tree of a folder starts at: its repository, or itself.
#[tauri::command(async)]
pub fn fs_root(dir: String) -> CommandResult<String> {
    if git::is_network(folder(&dir)) {
        return Err(crate::error::AppError::new(
            "files.network",
            format!("{dir} is on another machine"),
        )
        .with("name", dir.to_string()));
    }

    Ok(git::root(folder(&dir))
        .map_or(dir, |root| root.to_string_lossy().into_owned())
        .replace('\\', "/"))
}

/// Has this window told when the files under a folder change, instead of the ones of the
/// folder before; nothing to follow, when there is no folder. Gives the folder it will be
/// told of: with none, who asks looks every so often.
#[tauri::command(async)]
pub fn fs_watch(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    dir: Option<String>,
) -> Option<String> {
    let label = window.label().to_string();
    let Some(dir) = dir.filter(|dir| !git::is_network(folder(dir))) else {
        state.watch.leave_files(&label);

        return None;
    };
    let told = label.clone();

    state
        .watch
        .follow_files(&label, &dir, move |change| {
            let _ = app.emit_to(told.as_str(), crate::watch::FILES_EVENT, change);
        })
        .then_some(dir)
}

/// Opens a link in the browser of the person. Only what a browser or a mail program
/// opens: never a file, never a program.
#[tauri::command(async)]
pub fn open_external(url: String) -> CommandResult<()> {
    let lower = url.to_ascii_lowercase();
    let is_link = ["https://", "http://", "mailto:"]
        .iter()
        .any(|scheme| lower.starts_with(scheme));

    if !is_link || url.chars().any(|c| c.is_control() || c == '"') {
        return Err(crate::error::AppError::new("links.kind", "only web and mail links are opened"));
    }

    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;

        // no shell reads the link: it is handed over as it is
        let mut command = std::process::Command::new("rundll32.exe");

        command
            .args(["url.dll,FileProtocolHandler", &url])
            .creation_flags(0x0800_0000);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = std::process::Command::new("open");

        command.arg(&url);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = std::process::Command::new("xdg-open");

        command.arg(&url);
        command
    };

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| crate::error::AppError::new(
            "links.no_open",
            format!("the link could not be opened: {error}"),
        ))}

#[tauri::command(async)]
pub fn git_log(
    state: State<'_, AppState>,
    dir: String,
    limit: usize,
    skip: Option<usize>,
) -> CommandResult<Vec<git::GitCommit>> {
    trusted(&state, &dir)?;
    git::log(folder(&dir), limit.min(MOST_COMMITS), skip.unwrap_or(0)).map_err(Into::into)
}

/// The commits of every branch, each with its parents, for the graph of the branches.
#[tauri::command(async)]
pub fn git_graph(
    state: State<'_, AppState>,
    dir: String,
    limit: usize,
    skip: Option<usize>,
) -> CommandResult<Vec<git::GraphCommit>> {
    trusted(&state, &dir)?;
    git::graph(
        folder(&dir),
        limit.clamp(1, MOST_COMMITS),
        skip.unwrap_or(0),
    ).map_err(Into::into)
}

/// The files a commit changed.
#[tauri::command(async)]
pub fn git_commit_files(
    state: State<'_, AppState>,
    dir: String,
    hash: String,
) -> CommandResult<Vec<git::ChangedFile>> {
    trusted(&state, &dir)?;
    git::commit_files(folder(&dir), &hash).map_err(Into::into)
}

#[tauri::command(async)]
pub fn git_commit_summary(
    state: State<'_, AppState>,
    dir: String,
    hash: String,
) -> CommandResult<git::CommitSummary> {
    trusted(&state, &dir)?;
    git::commit_summary(folder(&dir), &hash).map_err(Into::into)
}

/// The text of a file as its repository has it staged, for the editor to mark what
/// changed since. Nothing for a file in no repository, or in one that is not trusted:
/// git is not run there.
#[tauri::command(async)]
pub fn git_base(state: State<'_, AppState>, path: String) -> Option<String> {
    let file = std::path::Path::new(&path);

    trusted(&state, &file.parent()?.to_string_lossy()).ok()?;

    git::base_of(file)
}

/// A file before and after a change: what is not staged, what is, or a commit.
#[tauri::command(async)]
pub fn git_versions(
    state: State<'_, AppState>,
    dir: String,
    path: String,
    source: String,
    original_path: Option<String>,
) -> CommandResult<git::FileVersions> {
    trusted(&state, &dir)?;
    git::versions(folder(&dir), &path, &source, original_path.as_deref()).map_err(Into::into)
}

/// Has this window told when the repository of a folder changes, instead of the one
/// before; nothing to follow, when there is no folder. Gives the folder it will be told
/// of: with none, who asks looks every so often.
#[tauri::command(async)]
pub fn git_watch(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    dir: Option<String>,
) -> Option<String> {
    let label = window.label().to_string();
    let Some(root) = dir.as_deref().and_then(|dir| git::root(folder(dir))) else {
        state.watch.leave(&label);

        return None;
    };
    let name = root.to_string_lossy().replace('\\', "/");
    let told = label.clone();

    state
        .watch
        .follow(&label, &name, &git::state_folder(&root), move |change| {
            let _ = app.emit_to(told.as_str(), crate::watch::CHANGED_EVENT, change);
        })
        .then_some(name)
}

/// Stages a text for a file, over the one its changes were told against: one change of
/// an open file, taken from its box. Tells whether it did. Not in a repository that is
/// not trusted: git is not run there.
#[tauri::command(async)]
pub fn git_base_stage(
    state: State<'_, AppState>,
    path: String,
    base: String,
    text: String,
) -> CommandResult<bool> {
    let file = std::path::Path::new(&path);
    let dir = file.parent().map(|dir| dir.to_string_lossy().to_string()).unwrap_or_default();

    trusted(&state, &dir)?;

    git::stage_over(file, &base, &text)
}

/// Takes or leaves some of the changes of a file: writes what is staged of it, or the
/// file. Gives what tells the new text; nothing when it was not what was shown.
#[tauri::command(async)]
pub fn git_write_part(
    state: State<'_, AppState>,
    dir: String,
    path: String,
    target: git::PartTarget,
    text: String,
    expected: Option<String>,
) -> CommandResult<Option<String>> {
    trusted(&state, &dir)?;

    // a part that is thrown away changes the file itself: how it was can still be found
    if matches!(target, git::PartTarget::File) {
        let root = git::root(folder(&dir)).unwrap_or_else(|| folder(&dir).to_path_buf());

        history(&state).keep(&root.join(&path), crate::history::Reason::BeforeUndo);
    }

    git::write_part(folder(&dir), &path, target, &text, expected.as_deref())}

/// The lines each changed file gained and lost.
#[tauri::command(async)]
pub fn git_counts(
    state: State<'_, AppState>,
    dir: String,
    untracked: Vec<String>,
) -> CommandResult<Vec<git::FileCounts>> {
    trusted(&state, &dir)?;
    git::counts(folder(&dir), &untracked).map_err(Into::into)
}

/// What there is to settle in a file two sides changed.
#[tauri::command(async)]
pub fn git_conflict(
    state: State<'_, AppState>,
    dir: String,
    path: String,
) -> CommandResult<git::Conflict> {
    trusted(&state, &dir)?;
    git::conflict(folder(&dir), &path).map_err(Into::into)
}

/// Settles a conflict; gives false when the file was changed meanwhile.
#[tauri::command(async)]
pub fn git_resolve(
    state: State<'_, AppState>,
    dir: String,
    path: String,
    resolution: git::Resolution,
) -> CommandResult<bool> {
    trusted(&state, &dir)?;
    history(&state).keep(
        &git::root(folder(&dir))
            .unwrap_or_else(|| folder(&dir).to_path_buf())
            .join(&path),
        crate::history::Reason::BeforeUndo,
    );
    git::resolve(folder(&dir), &path, &resolution).map_err(Into::into)
}

/// How long an AI tool may take to say how to settle a conflict.
const PROPOSAL_LIMIT: std::time::Duration = std::time::Duration::from_secs(180);

/// Asks an AI tool how to settle a conflict. Only when the person turned it on and asks:
/// it spends of their subscription. Nothing of a file that keeps secrets is sent.
#[tauri::command(async)]
pub fn git_merge_proposal(
    state: State<'_, AppState>,
    dir: String,
    path: String,
    provider_id: String,
    clash: git::Clash,
) -> CommandResult<String> {
    trusted(&state, &dir)?;

    let config = state.config.lock().clone();

    if !config.git.merge_proposals {
        return Err(crate::error::AppError::new(
            "git.asking_off",
            "asking about conflicts is off in the settings",
        ));
    }
    if path.split(['/', '\\']).any(crate::tools::is_private) {
        return Err(crate::error::AppError::new(
            "git.keeps_secrets",
            format!("{path} may keep secrets: it is not sent"),
        )
        .with("name", path.to_string()));
    }

    let provider = config
        .providers
        .iter()
        .find(|provider| provider.id == provider_id && !provider.disabled)
        .ok_or(crate::error::AppError::new(
            "agents.no_tool",
            format!("unknown provider: {provider_id}"),
        )
        .with("name", provider_id.to_string()))?;
    let root = git::root(folder(&dir)).ok_or(crate::error::AppError::new(
        "git.no_repository",
        "this folder is not in a repository",
    ))?;

    providers::ask(
        provider,
        &git::proposal_prompt(&path, &clash)?,
        &root,
        PROPOSAL_LIMIT,
    )
    .map(|answer| git::proposal_lines(&answer))}

/// Who wrote each line of a file.
#[tauri::command(async)]
pub fn git_blame(
    state: State<'_, AppState>,
    path: String,
    at: Option<String>,
    was: Option<String>,
) -> CommandResult<git::FileBlame> {
    trusted(&state, &beside(&path))?;
    git::blame(folder(&path), at.as_deref(), was.as_deref()).map_err(Into::into)
}

/// The text of a file in a commit, or in the last one of a branch.
#[tauri::command(async)]
pub fn git_text_at(
    state: State<'_, AppState>,
    path: String,
    at: String,
    was: Option<String>,
) -> CommandResult<Option<String>> {
    trusted(&state, &beside(&path))?;
    git::text_at(folder(&path), &at, was.as_deref()).map_err(Into::into)
}

/// The commits that changed a file.
#[tauri::command(async)]
pub fn git_file_log(
    state: State<'_, AppState>,
    dir: String,
    path: String,
    limit: usize,
    skip: Option<usize>,
) -> CommandResult<Vec<git::FileCommit>> {
    trusted(&state, &dir)?;
    git::file_log(
        folder(&dir),
        &path,
        limit.clamp(1, MOST_COMMITS),
        skip.unwrap_or(0),
    ).map_err(Into::into)
}

/// The commit of what is put aside, and its files.
#[tauri::command(async)]
pub fn git_stash_files(
    state: State<'_, AppState>,
    dir: String,
    index: u32,
) -> CommandResult<(String, Vec<git::ChangedFile>)> {
    trusted(&state, &dir)?;
    git::stash_files(folder(&dir), index).map_err(Into::into)
}

/// The most of the staged changes an AI tool is given: it goes as an argument of its
/// command line, and a system takes no more than some 32 KB there.
const COMMIT_DIFF_BYTES: usize = 20 * 1024;

/// How long an AI tool may take to write a commit message.
const COMMIT_MESSAGE_LIMIT: std::time::Duration = std::time::Duration::from_secs(120);

/// Has an AI tool write the message of the commit of what is staged. Only run when the
/// person asks: it spends of their subscription.
#[tauri::command(async)]
pub fn git_commit_message(
    state: State<'_, AppState>,
    dir: String,
    provider_id: String,
) -> CommandResult<String> {
    trusted(&state, &dir)?;

    let config = state.config.lock().clone();
    let provider = config
        .providers
        .iter()
        .find(|provider| provider.id == provider_id && !provider.disabled)
        .ok_or(crate::error::AppError::new(
            "agents.no_tool",
            format!("unknown provider: {provider_id}"),
        )
        .with("name", provider_id.to_string()))?;
    let root = git::root(folder(&dir)).ok_or(crate::error::AppError::new(
        "git.no_repository",
        "this folder is not in a repository",
    ))?;
    let diff = git::staged_diff(&root, COMMIT_DIFF_BYTES)?;

    if diff.trim().is_empty() {
        return Err(crate::error::AppError::new("git.nothing_staged", "nothing is staged"));
    }

    let own = git::standard_prompt(&config.git.commit_style);
    let template = if config.git.commit_prompt.trim().is_empty() {
        own.as_str()
    } else {
        &config.git.commit_prompt
    };

    providers::ask(
        provider,
        &git::commit_prompt(template, &diff),
        &root,
        COMMIT_MESSAGE_LIMIT,
    )
    .map(|answer| git::clean_message(&answer))}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_agent_enters_in_the_mode_of_this_once_or_the_one_of_its_harness() {
        let mut config = Config::default();

        config.agents.access.insert(
            "D:/api".into(),
            crate::config::HarnessAccess { mode: "default".into(), ..Default::default() },
        );

        let enters = |folder: &str, once: Option<&str>| {
            entry_mode(&config, folder, once.map(str::to_string))
        };

        // as it was written before, and a folder with nothing set is left to the tool
        assert_eq!(enters("D:/api", None).as_deref(), Some("manual"));
        assert_eq!(enters("D:/other", None), None);
        assert_eq!(enters("D:/api", Some("auto")).as_deref(), Some("auto"));
        assert_eq!(enters("D:/other", Some("bypassPermissions")), None);
    }

    #[test]
    fn an_agent_opens_in_any_folder_of_this_computer_and_is_named_after_it() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("api");

        std::fs::create_dir(&folder).unwrap();

        let path = folder.to_string_lossy().into_owned();
        let harness = folder_harness(&path).unwrap();

        assert_eq!((harness.name.as_str(), harness.path), ("api", path));
        assert!(folder_harness(&folder.join("gone").to_string_lossy()).is_none());
        assert!(folder_harness("api").is_none(), "not a whole path");
        assert!(folder_harness("//server/share").is_none());
    }
}
