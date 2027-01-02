//! The core of Vektora: terminals, settings and measures, behind the commands the
//! interface calls.

pub mod agent_session;
pub mod agents;
pub mod answer;
pub mod broker;
pub mod browser;
pub mod claude_config;
pub mod claude_options;
pub mod claude_plugin;
pub mod claude_theme;
pub mod cli;
pub mod commands;
pub mod complete;
pub mod commit;
pub mod config;
pub mod config_home;
pub mod cron;
pub mod cwd;
pub mod databases;
pub mod db;
pub mod error;
pub mod explorer;
pub mod exports;
pub mod files;
pub mod flow;
pub mod fonts;
pub mod git;
pub mod harness;
pub mod http_auth;
pub mod http_collection;
pub mod http_load;
pub mod http_commands;
pub mod http_cookies;
pub mod http_file;
pub mod http_net;
pub mod http_run;
pub mod http_script;
pub mod integration;
pub mod jdbc;
pub mod trouble;
pub mod jobs;
pub mod kernels;
pub mod drag_card;
pub mod drive;
pub mod history;
pub mod ide;
pub mod link;
pub mod live;
pub mod memory;
pub mod page;
pub mod panel;
pub mod paste;
pub mod ports;
pub mod program_icon;
pub mod prompts;
pub mod providers;
pub mod pty;
pub mod regex_icu;
pub mod requests;
pub mod runtime;
pub mod schedule;
pub mod search;
pub mod session;
pub mod shells;
pub mod script_engine;
pub mod spelling;
pub mod strategies;
pub mod themes;
pub mod tools;
pub mod tray;
pub mod usage;
pub mod vault;
pub mod vscode;
pub mod vscode_user;
pub mod watch;
pub mod whole;
pub mod windows;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicU64;
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use tauri::Manager;

/// Where the language of the interface is kept for the core, in the data folder.
pub const LANGUAGE_FILE: &str = "language";
/// How often the schedules of the tasks are looked at.
const LOOK_EVERY: Duration = Duration::from_secs(20);

/// What the commands share.
pub struct AppState {
    pub ptys: pty::PtyManager,
    /// The programs that run the cells of the notebooks.
    pub kernels: Arc<kernels::KernelManager>,
    /// The connections of the requests that stay open.
    pub live: Arc<live::LiveManager>,
    /// The repository each window shows, followed for its changes.
    pub watch: watch::FolderWatch,
    pub agents: agents::AgentManager,
    /// What the programs of the terminals say to the app.
    pub link: Arc<link::Link>,
    /// The app as the editor of the Claude of each terminal.
    pub ides: Arc<ide::Ides>,
    /// What the windows are doing for Claude.
    pub asked: commands::Asked,
    pub panels: panel::PanelManager,
    /// The HTML files on show.
    pub pages: Arc<page::PageManager>,
    /// What the app ships on this machine, under the file of the person.
    pub defaults: config::Config,
    /// Whether there was neither settings nor a session when the app started.
    pub is_new: bool,
    pub config: Mutex<config::Config>,
    /// Why the settings file could not be read, when it could not.
    pub config_error: Mutex<Option<String>>,
    /// Whether the person asked to quit from the tray: the app ends with its last window,
    /// once each one has asked what it has to and kept its session.
    pub quitting: std::sync::atomic::AtomicBool,
    /// Where the main window is, to open it there the next time.
    pub main_place: Mutex<Option<windows::Place>>,
    /// What each window had open, as it last said.
    pub sessions: Mutex<session::Sessions>,
    /// What waits for a window that is opening: the tab it was opened for, or the
    /// session it had in the last run. Taken once.
    pub handoffs: Mutex<std::collections::HashMap<String, serde_json::Value>>,
    /// The sessions with the databases of the person, once one is asked for.
    pub databases: std::sync::OnceLock<db::Pool>,
    /// The tables that are being taken to a file, made when they are first asked for.
    pub exports: std::sync::OnceLock<exports::Exports>,
    /// The secrets of the person. Their values stay in the store of the system.
    pub vault: Arc<vault::Vault>,
    /// What the requests of this run of the app left: tokens, values, answers.
    pub http: Arc<Mutex<http_run::Session>>,
    /// The tokens somebody is logging in for, by environment and name: a mark that asks to
    /// stop.
    pub oauth_logins: Mutex<HashMap<(String, String), Arc<std::sync::atomic::AtomicBool>>>,
    /// The requests under way, by the name the page gave each: a mark that asks to stop.
    pub http_runs: Mutex<HashMap<String, Arc<std::sync::atomic::AtomicBool>>>,
    /// The tasks under way and the record of the ones that ran.
    pub schedule: Arc<schedule::Scheduler>,
    /// The language of the interface, for what the core itself shows.
    pub language: Mutex<String>,
    /// What the app was asked from outside its windows, until one takes it.
    pub requests: Mutex<Vec<requests::Request>>,
    /// The harnesses agents were started from last, as the page tells them.
    pub recent_agents: Mutex<Vec<String>>,
    /// The icons of the programs asked for so far, by program: `None` for one with none.
    pub program_icons: Mutex<HashMap<PathBuf, Option<String>>>,
    /// The last search inside files: one that is not the last stops.
    pub searches: AtomicU64,
}

impl AppState {
    pub fn load() -> Self {
        let defaults = config::Config::defaults();
        let is_new = !config::config_dir().join(config::CONFIG_FILE).exists()
            && !config::data_dir().join(session::SESSION_FILE).exists();
        let (config, error) = match config::load(&config::config_dir(), &defaults) {
            Ok(config) => (config, None),
            // the app still opens, on the defaults, and says what is wrong with the file
            Err(error) => (defaults.clone(), Some(error.to_string())),
        };

        let http = http_run::Session::of_app(&config.http.cookies);

        Self {
            ptys: pty::PtyManager::default(),
            kernels: Arc::default(),
            live: Arc::default(),
            watch: watch::FolderWatch::default(),
            agents: agents::AgentManager::default(),
            link: Arc::default(),
            ides: Arc::default(),
            asked: commands::Asked::default(),
            panels: panel::PanelManager::default(),
            pages: Arc::default(),
            defaults,
            is_new,
            config: Mutex::new(config),
            config_error: Mutex::new(error),
            quitting: std::sync::atomic::AtomicBool::new(false),
            main_place: Mutex::new(None),
            sessions: Mutex::default(),
            handoffs: Mutex::default(),
            databases: std::sync::OnceLock::new(),
            exports: std::sync::OnceLock::new(),
            vault: Arc::new(vault::Vault::new(
                &config::config_dir(),
                Box::new(vault::KeyringStore),
            )),
            http: Arc::new(Mutex::new(http)),
            oauth_logins: Mutex::default(),
            http_runs: Mutex::default(),
            schedule: schedule::Scheduler::open(&config::data_dir().join("runs")),
            language: Mutex::new(
                std::fs::read_to_string(config::data_dir().join(LANGUAGE_FILE))
                    .map(|text| text.trim().to_string())
                    .unwrap_or_default(),
            ),
            requests: Mutex::default(),
            recent_agents: Mutex::default(),
            program_icons: Mutex::default(),
            searches: AtomicU64::default(),
        }
    }
}

/// Opens the windows of the last run: the main one, and the others where they were,
/// each with the tabs it had waiting for it.
pub(crate) fn open_windows(app: &tauri::AppHandle) -> tauri::Result<()> {
    let state = app.state::<AppState>();
    let (main, others) = session::Sessions::split(session::load(&config::data_dir()));
    let restores = state.config.lock().window.restore_tabs;

    state.sessions.lock().main = main;
    windows::open(app, windows::MAIN, None)?;

    for (saved, bounds) in others.into_iter().filter(|_| restores) {
        let label = windows::next_label();

        state.handoffs.lock().insert(
            label.clone(),
            serde_json::json!({ "kind": "session", "session": saved }),
        );
        state
            .sessions
            .lock()
            .others
            .insert(label.clone(), (saved, bounds));
        // a window that cannot be opened again is not worth stopping the app for
        if windows::open(app, &label, bounds).is_err() {
            state.handoffs.lock().remove(&label);
            state.sessions.lock().others.remove(&label);
        }
    }

    Ok(())
}

/// What a window leaves behind when it closes: its terminals end with it, and it is
/// forgotten for the next run unless it was the last one open.
fn close_window(window: &tauri::Window) {
    use tauri::Emitter;

    let app = window.app_handle();
    let state = app.state::<AppState>();
    let label = window.label();
    let has_others = app.webview_windows().keys().any(|other| other != label);

    state.ptys.kill_owned(label);
    state.kernels.end_owned(label);
    state.live.close_window(label);
    state.watch.leave(label);
    state.watch.leave_files(label);
    state.handoffs.lock().remove(label);

    if has_others {
        let whole = {
            let mut sessions = state.sessions.lock();

            if label == windows::MAIN {
                sessions.main = serde_json::Value::Null;
            } else {
                sessions.others.remove(label);
            }

            sessions.compose()
        };

        let _ = session::save(&config::data_dir(), &whole);
        let _ = app.emit(windows::CHANGED_EVENT, ());
    }
}

/// Follows the schedules of the tasks for as long as the app runs: tells the windows
/// and the system how each run went, and looks at what is due every so often.
fn follow_schedules(app: &tauri::AppHandle) {
    use tauri::Emitter;

    let state = app.state::<AppState>();
    let given = app.clone();

    state.schedule.give(move |folder| {
        let config = given.state::<AppState>().config.lock().clone();

        agents::ClaudeExtras::of(&config, folder, true)
    });

    let told = app.clone();

    state.schedule.listen(move |run| {
        let language = told.state::<AppState>().language.lock().clone();

        let _ = told.emit(commands::SCHEDULE_EVENT, ());
        tray::notify(&told, &language, run);
        // the menu of the tray marks the tasks that run
        tray::refresh(&told);
    });

    let app = app.clone();

    std::thread::spawn(move || loop {
        let state = app.state::<AppState>();

        // another Vektora on the same settings may be the one that follows them: this
        // one takes over when that one is gone
        if state.schedule.lead() {
            let (tasks, providers) = {
                let config = state.config.lock();

                (config.tasks.clone(), config.providers.clone())
            };

            state
                .schedule
                .look(&tasks, &providers, chrono::Local::now().naive_local());
        }

        std::thread::sleep(LOOK_EVERY);
    });
}

/// Lets `Ctrl+C` reach the terminals. Windows hands down whether it is ignored: started by
/// a program that ignores it, as a script in the background, no command could be stopped.
#[cfg(windows)]
fn let_interrupts_through() {
    // SAFETY: with no handler it only sets how this process takes `Ctrl+C`
    unsafe {
        windows_sys::Win32::System::Console::SetConsoleCtrlHandler(None, 0);
    }
}

pub fn run() {
    #[cfg(windows)]
    let_interrupts_through();

    // started with a folder ("Open with Vektora"), it opens in the Vektora that already
    // runs on these settings, and this one ends
    let given = requests::place_given(std::env::args());

    if let Some(path) = given.as_ref().and_then(requests::Request::path) {
        if requests::hand_over(&config::data_dir(), path) {
            return;
        }
    }

    trouble::keep_panics(config::data_dir());

    tauri::Builder::default()
        .manage(AppState::load())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            // named, so that the uninstaller knows which entry of the system is its own
            tauri_plugin_autostart::Builder::new()
                .app_name(tray::AUTOSTART_NAME)
                .arg(tray::HIDDEN_FLAG)
                .build(),
        )
        // the pages of harnesses, served to the panels of their agents
        .register_uri_scheme_protocol(panel::SCHEME, |context, request| {
            let state = context.app_handle().state::<AppState>();
            let response = tauri::http::Response::builder().header("Cache-Control", "no-store");

            match state.panels.read(request.uri().path()) {
                Some((body, kind)) => response
                    .header("Content-Type", kind)
                    .header("Content-Security-Policy", panel::POLICY)
                    // for the page itself, whose origin is of nobody; not for any other
                    .header("Access-Control-Allow-Origin", "null")
                    .body(body),
                None => response.status(404).body(Vec::new()),
            }
            .expect("a response")
        })
        // the HTML files a person opens; read apart from the thread that draws the window
        .register_asynchronous_uri_scheme_protocol(page::SCHEME, |context, request, responder| {
            let pages = context.app_handle().state::<AppState>().pages.clone();

            std::thread::spawn(move || {
                let wanted = request
                    .headers()
                    .get("Sec-Fetch-Dest")
                    .and_then(|value| value.to_str().ok());
                let answer = pages.answer(request.uri().path(), wanted);
                let response = answer.headers.into_iter().fold(
                    tauri::http::Response::builder()
                        .status(answer.status)
                        .header("Cache-Control", "no-store")
                        .header("Referrer-Policy", "no-referrer")
                        .header("X-DNS-Prefetch-Control", "off"),
                    |response, (name, value)| response.header(name, value),
                );

                responder.respond(response.body(answer.body).expect("a response"));
            });
        })
        .setup(move |app| {
            // the files of agents of an earlier run are of no use to this one
            agents::AgentManager::clean(&commands::agents_dir());
            // nor the images pasted long ago
            paste::clean(&paste::folder());

            let state = app.state::<AppState>();
            let keeps = state.config.lock().schedule.keep_in_tray;
            let language = state.language.lock().clone();

            tray::sync(app.handle(), &language);
            tray::follow_notices(app.handle());
            requests::listen(app.handle(), &config::data_dir());
            state
                .link
                .listen(Arc::new(commands::LinkListener(app.handle().clone())));

            // what is too old to be kept goes, once the window is on show
            let history = history::History::new(
                &config::data_dir(),
                state.config.lock().history.clone(),
            );

            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(20));
                history.sweep();
                prompts::sweep(&config::data_dir());
            });

            // the files of one that was ended from outside: it did not take them away
            let homes = commands::claude_homes(&state.config.lock());

            std::thread::spawn(move || {
                for (_, home) in homes {
                    ide::sweep(&home, memory::is_running);
                }
            });

            // an update may have changed the plugin, or where the program of it is
            if state.config.lock().agents.integration.enabled {
                let _ = commands::plugin_write(&state);
            }

            if let Some(request) = given.clone() {
                state.requests.lock().push(request);
            }

            // an update takes the entry of the system away: it is put back when the
            // settings ask for it. It is never taken away here: another Vektora, with
            // other settings, may be the one that asked
            if state.config.lock().schedule.autostart {
                let _ = tray::autostart(app.handle(), true);
            }

            // started by the system, it waits in the tray; with no tray it would be
            // an app nobody can see, so it opens
            if !(keeps && std::env::args().any(|arg| arg == tray::HIDDEN_FLAG)) {
                open_windows(app.handle())?;
            }

            follow_schedules(app.handle());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            regex_icu::regex_icu_run,
            regex_icu::regex_icu_version,
            spelling::spelling_check,
            browser::browser_answer,
            browser::browser_available,
            browser::browser_clear,
            browser::browser_close,
            browser::browser_do,
            browser::browser_go,
            browser::browser_keys,
            browser::browser_open,
            browser::browser_place,
            browser::browser_shot,
            browser::browser_zoom,
            spelling::spelling_keep,
            spelling::spelling_suggest,
            spelling::spelling_words,
            databases::db_list,
            databases::db_save,
            databases::db_remove,
            databases::db_ssh_hosts,
            databases::db_test,
            databases::db_test_stop,
            databases::db_connect,
            databases::db_children,
            databases::db_columns,
            databases::db_blueprint,
            databases::db_ddl,
            databases::db_run,
            databases::db_cancel,
            databases::db_close,
            databases::db_edit,
            databases::db_edit_text,
            databases::db_split,
            databases::db_odbc_sources,
            jdbc::jdbc_state,
            jdbc::jdbc_versions,
            jdbc::jdbc_download,
            jdbc::jdbc_trust,
            jdbc::jdbc_java,
            jdbc::jdbc_source_password,
            exports::export_plan,
            exports::export_folder,
            exports::export_pick,
            exports::export_preview,
            exports::export_start,
            exports::export_list,
            exports::export_pause,
            exports::export_resume,
            exports::export_remove,
            commands::config_get,
            commands::config_set,
            commands::config_info,
            commands::system_info,
            commands::sessions_busy,
            commands::kernel_run,
            commands::kernel_stop,
            commands::kernel_end,
            commands::kernel_find,
            commands::claude_account,
            commands::claude_view,
            commands::claude_options,
            commands::claude_options_write,
            commands::usage_report,
            commands::claude_plugin_state,
            commands::claude_plugin_change,
            commands::claude_theme_wear,
            commands::link_asks,
            commands::link_answer,
            commands::editor_connected,
            commands::editor_seen,
            commands::link_done,
            commands::link_path,
            commands::tool_call,
            commands::tool_create,
            commands::tools_list,
            commands::claude_server_change,
            commands::claude_server_test,
            commands::performance,
            commands::trouble_list,
            commands::trouble_note,
            commands::ports_list,
            commands::fonts_list,
            commands::themes_list,
            commands::theme_save,
            commands::theme_remove,
            commands::theme_export,
            commands::picture_save,
            commands::providers_status,
            commands::harness_list,
            commands::claude_commands,
            commands::profile_icon,
            commands::agent_prepare,
            commands::flow_check,
            commands::flow_step_headless,
            commands::agent_end,
            commands::agent_job_output,
            commands::workspace_reset,
            commands::agent_create,
            commands::panel_open,
            commands::pty_spawn,
            commands::pty_write,
            commands::pty_resize,
            commands::pty_kill,
            commands::pty_ack,
            commands::pty_detach,
            commands::pty_attach,
            commands::tab_detach,
            commands::tab_send,
            commands::tab_hover,
            commands::window_claim,
            commands::window_theme,
            commands::clipboard_files,
            commands::paste_image,
            commands::paste_kept,
            commands::paste_clear,
            commands::window_at,
            commands::window_list,
            commands::pty_cwd,
            commands::pty_runtime,
            commands::file_pick,
            commands::folder_pick,
            commands::vscode_fonts,
            commands::vscode_profiles,
            commands::config_factory,
            commands::requests_take,
            commands::drop_kind,
            commands::recent_agents_set,
            commands::session_load,
            commands::session_save,
            commands::git_status,
            commands::git_stage,
            commands::git_unstage,
            commands::git_discard,
            commands::git_commit,
            commands::git_push,
            commands::git_branches,
            commands::git_switch,
            commands::git_create_branch,
            commands::git_stashes,
            commands::complete_line,
            commands::pty_paths,
            commands::complete_remember,
            commands::complete_kept,
            commands::complete_forget,
            commands::complete_installed,
            commands::complete_own,
            commands::complete_own_folder,
            commands::git_stash,
            commands::git_act,
            commands::git_message,
            commands::git_log,
            commands::git_graph,
            commands::git_commit_files,
            commands::git_commit_summary,
            commands::git_base,
            commands::git_base_stage,
            commands::git_cancel,
            commands::git_versions,
            commands::git_watch,
            commands::git_write_part,
            commands::git_counts,
            commands::git_conflict,
            commands::git_resolve,
            commands::git_blame,
            commands::git_text_at,
            commands::git_file_log,
            commands::git_stash_files,
            commands::git_worktrees,
            commands::git_worktree_add,
            commands::git_worktree_remove,
            commands::secrets_list,
            commands::secret_save,
            commands::secret_delete,
            commands::home_state,
            commands::home_choose,
            commands::home_leave,
            commands::home_seal,
            commands::app_restart,
            commands::home_unseal,
            commands::home_git_init,
            commands::home_git_remote,
            commands::http_run,
            commands::http_cancel,
            commands::live_open,
            commands::live_send,
            commands::live_close,
            commands::live_services,
            commands::http_collection_run,
            commands::http_load_run,
            commands::http_collection_write,
            commands::http_session,
            commands::http_session_forget,
            http_commands::cookies_list,
            http_commands::cookie_save,
            http_commands::cookie_remove,
            http_commands::cookies_clear,
            http_commands::oauth_list,
            http_commands::oauth_login,
            http_commands::oauth_cancel,
            http_commands::oauth_forget,
            http_commands::network_authorities,
            http_commands::network_accept,
            http_commands::network_certificate,
            http_commands::network_passphrase,
            http_commands::network_proxy_password,
            http_commands::network_has_proxy_password,
            commands::fs_list,
            commands::fs_read,
            commands::fs_stamp,
            commands::fs_read_image,
            commands::fs_write,
            commands::history_versions,
            commands::history_files,
            commands::history_text,
            commands::history_restore,
            commands::history_clear,
            commands::prompts_list,
            commands::prompts_replies,
            commands::prompts_forget,
            commands::fs_create,
            commands::fs_put,
            commands::fs_rename,
            commands::fs_trash,
            commands::fs_ignored,
            commands::fs_vscode,
            commands::fs_vscode_tasks,
            commands::explorer_entries,
            commands::explorer_set,
            commands::fs_places,
            commands::fs_reveal,
            page::page_open,
            page::page_close,
            page::page_online,
            page::page_draft,
            page::page_store,
            page::page_stamp,
            page::page_browse,
            commands::fs_walk,
            commands::fs_search,
            commands::fs_root,
            commands::fs_watch,
            commands::open_external,
            commands::git_commit_message,
            commands::git_merge_proposal,
            commands::schedule_info,
            commands::task_run,
            commands::run_stop,
            commands::runs_list,
            commands::run_log,
            commands::runs_clear,
            commands::run_continue,
            commands::cron_preview,
            commands::language_set,
            commands::agent_alert,
        ])
        .on_window_event(|window, event| {
            // the main window is opened again where it was left
            if window.label() == windows::MAIN {
                let state = window.app_handle().state::<AppState>();

                match event {
                    tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                        windows::note_place(window, &state.main_place);
                    }
                    tauri::WindowEvent::Destroyed => {
                        if let Some(place) = *state.main_place.lock() {
                            windows::save_place(&config::data_dir(), &place);
                        }
                    }
                    _ => {}
                }
            }
            if let tauri::WindowEvent::Moved(_) = event {
                browser::window_moved(window.label());
            }
            // nothing started in a window outlives it
            if let tauri::WindowEvent::Destroyed = event {
                close_window(window);
                browser::window_closed(window.label());

                // asked to quit from the tray: the last window takes the app with it
                let app = window.app_handle();
                let is_last = app
                    .webview_windows()
                    .keys()
                    .all(|label| label == window.label());
                let quits = app
                    .state::<AppState>()
                    .quitting
                    .load(std::sync::atomic::Ordering::Relaxed);

                // no editor is left to use a session: a transaction that stayed open would
                // hold its locks for as long as the app is in the tray
                if is_last {
                    if let Some(pool) = app.state::<AppState>().databases.get().cloned() {
                        tauri::async_runtime::spawn(async move { pool.close_all().await });
                    }
                }
                if is_last && quits {
                    app.exit(0);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("the app starts")
        .run(|app, event| {
            // with its icon in the tray, the app outlives its last window: its tasks
            // keep running. Asked to quit (a code is given), it ends
            if let tauri::RunEvent::ExitRequested { api, code, .. } = &event {
                let keeps = app.state::<AppState>().config.lock().schedule.keep_in_tray;

                if code.is_none() && keeps {
                    api.prevent_exit();
                }
            }
            // the files that tell Claude of the app go with it
            if let tauri::RunEvent::Exit = &event {
                // an agent with no terminal is not left spending with nobody to see it
                app.state::<AppState>()
                    .schedule
                    .stop_all(std::time::Duration::from_secs(3));
                app.state::<AppState>().ides.close_all();
                // the servers are told goodbye: what was not committed is given back now,
                // and not when they notice nobody is there
                if let Some(pool) = app.state::<AppState>().databases.get().cloned() {
                    tauri::async_runtime::block_on(async {
                        let _ = tokio::time::timeout(
                            std::time::Duration::from_secs(3),
                            pool.close_all(),
                        )
                        .await;
                    });
                }
            }
        });
}
