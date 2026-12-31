//! What the app does beside its windows: its icon in the tray, the notices the
//! system shows for it, and starting with the system.
//!
//! The icon is there for as long as the app runs, with what is asked of it most: a
//! terminal, an agent, the tasks and which of them run now. Outliving its last
//! window and starting with the system are asked for in the settings, and off
//! until then: closing the last window ends the app, and its icon goes with it.

use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::requests::{self, Request};
use crate::schedule::{Run, FAILED, MISSED, OK, TIMEOUT};
use crate::{windows, AppState};

/// The name of the icon in the tray.
const TRAY: &str = "vektora";
/// The name of the entry that has the system start the app; the uninstaller
/// (`windows/hooks.nsh`) takes it away by this name.
pub const AUTOSTART_NAME: &str = "Vektora";
/// What the app is started with by the system: in the tray, with no window.
pub const HIDDEN_FLAG: &str = "--hidden";
/// How much of an answer a notice shows.
const NOTICE_CHARS: usize = 180;
/// How many agents the menu of the tray offers at its top: the pinned ones, then the
/// ones started last.
pub const RECENT_AGENTS: usize = 5;
/// How many harnesses and tasks the menu lists: it is a menu, not a window.
const LISTED: usize = 12;
/// What starts the id of the entry of a harness, and of a task.
const AGENT_ENTRY: &str = "agent:";
const TASK_ENTRY: &str = "task:";

/// The words the core itself shows: the tray and the notices have no page to take
/// them from.
struct Texts {
    open: &'static str,
    quit: &'static str,
    new_terminal: &'static str,
    new_window: &'static str,
    new_agent: &'static str,
    tasks: &'static str,
    runs: &'static str,
    none: &'static str,
    running: &'static str,
    finished: &'static str,
    failed: &'static str,
    too_long: &'static str,
    ended: &'static str,
    not_run: &'static str,
    missed_once: &'static str,
    missed_times: &'static str,
}

const ENGLISH: Texts = Texts {
    open: "Open Vektora",
    quit: "Quit",
    new_terminal: "New terminal",
    new_window: "New window",
    new_agent: "New agent",
    tasks: "Scheduled tasks",
    runs: "See the runs…",
    none: "None yet",
    running: "running",
    finished: "Finished",
    failed: "failed",
    too_long: "took too long",
    ended: "It was ended at its time limit.",
    not_run: "did not run",
    missed_once: "It was due once while Vektora was closed.",
    missed_times: "It was due {times} times while Vektora was closed.",
};

const SPANISH: Texts = Texts {
    open: "Abrir Vektora",
    quit: "Salir",
    new_terminal: "Nuevo terminal",
    new_window: "Nueva ventana",
    new_agent: "Nuevo agente",
    tasks: "Tareas programadas",
    runs: "Ver las ejecuciones…",
    none: "Aún no hay",
    running: "en curso",
    finished: "Terminó",
    failed: "falló",
    too_long: "tardó demasiado",
    ended: "Se terminó al llegar a su tope de tiempo.",
    not_run: "no corrió",
    missed_once: "Le tocaba una vez con Vektora cerrado.",
    missed_times: "Le tocaba {times} veces con Vektora cerrado.",
};

fn texts(language: &str) -> &'static Texts {
    if language.to_lowercase().starts_with("es") {
        &SPANISH
    } else {
        &ENGLISH
    }
}

fn clip(text: &str) -> String {
    let line = text.trim().lines().next().unwrap_or_default();

    if line.chars().count() <= NOTICE_CHARS {
        return line.to_string();
    }

    let mut cut: String = line.chars().take(NOTICE_CHARS).collect();

    cut.push('…');
    cut
}

/// What the system is told of a run: a title and a line. Nothing for a run that is
/// under way, that the person stopped, or that asked not to be told of.
pub fn notice(language: &str, run: &Run) -> Option<(String, String)> {
    let texts = texts(language);
    let name = &run.task_name;
    let said = clip(&run.summary);

    if !run.notify {
        return None;
    }

    match run.status.as_str() {
        OK => Some((
            name.clone(),
            if said.is_empty() {
                texts.finished.to_string()
            } else {
                said
            },
        )),
        FAILED => Some((format!("{name} {}", texts.failed), said)),
        TIMEOUT => Some((
            format!("{name} {}", texts.too_long),
            texts.ended.to_string(),
        )),
        MISSED => Some((
            format!("{name} {}", texts.not_run),
            if run.times == 1 {
                texts.missed_once.to_string()
            } else {
                texts
                    .missed_times
                    .replace("{times}", &run.times.to_string())
            },
        )),
        _ => None,
    }
}

/// What a notice of the system carries of the pane it is about.
pub const NOTICE_PANE: &str = "pane";
/// What a notice of the system carries when it is about a run of a task.
const NOTICE_RUN: &str = "run";

/// Has a click on a notice of the system go to what it is about: the terminal of an
/// agent, or the runs of the tasks. Windows tells of it while the notice is on the
/// screen, not once it is in its list of notices.
pub fn follow_notices(app: &AppHandle) {
    use tauri::Emitter;
    use tauri_plugin_notification::NotificationExt;

    let handle = app.clone();
    let _ = app.notification().on_action(move |performed| {
        let carried = performed.notification().map(|notice| notice.extra().clone());
        let Some(carried) = carried.filter(|_| performed.action_id() == "tap") else {
            return;
        };

        if let Some(pane) = carried.get(NOTICE_PANE).and_then(|pane| pane.as_str()) {
            let _ = handle.emit(crate::commands::SHOW_PANE_EVENT, pane);
        } else if carried.contains_key(NOTICE_RUN) {
            requests::deliver(&handle, Request::Runs);
        }
    });
}

/// Has the system show a notice of a run, when there is something to tell.
pub fn notify(app: &AppHandle, language: &str, run: &Run) {
    use tauri_plugin_notification::NotificationExt;

    if let Some((title, body)) = notice(language, run) {
        // a notice the system would not show is not worth stopping anything for
        let _ = app
            .notification()
            .builder()
            .title(title)
            .body(body)
            .extra(NOTICE_RUN, &run.id)
            .show();
    }
}

/// Shows the windows of the app: the ones that are open, or the ones of its last
/// session when it has none.
pub fn show(app: &AppHandle) {
    let open = app.webview_windows();

    if open.is_empty() {
        let _ = crate::open_windows(app);

        return;
    }

    for window in open.values() {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// What the menu of the tray lists of a task: its name, marked while it runs.
pub fn task_entry(language: &str, name: &str, is_running: bool) -> String {
    if is_running {
        format!("● {name} — {}", texts(language).running)
    } else {
        name.to_string()
    }
}

/// The harnesses the person goes to: the pinned ones, in their order, then the ones
/// agents were started from last; each once.
pub fn preferred(pinned: &[String], last: &[String]) -> Vec<String> {
    let mut ids: Vec<String> = Vec::new();

    for id in pinned.iter().chain(last) {
        if !ids.contains(id) {
            ids.push(id.clone());
        }
    }

    ids
}

/// The harnesses the menu offers first: the preferred ones, in that order, as long as
/// they are still there.
pub fn recent<'a, T>(all: &'a [T], id_of: impl Fn(&T) -> &str, last: &[String]) -> Vec<&'a T> {
    last.iter()
        .filter_map(|id| all.iter().find(|one| id_of(one) == id))
        .take(RECENT_AGENTS)
        .collect()
}

/// The menu of the tray, with what there is now: harnesses, tasks, and which run.
fn menu(app: &AppHandle, language: &str) -> tauri::Result<Menu<tauri::Wry>> {
    let texts = texts(language);
    let state = app.state::<AppState>();
    let config = state.config.lock().clone();
    let mut harnesses = crate::harness::discover(
        &config.harness_roots,
        &config.providers,
        &config.harness_overrides,
    );
    let last = preferred(&config.pinned_harnesses, &state.recent_agents.lock());

    // the list of all of them follows the same order, the others by name
    harnesses.sort_by_key(|harness| {
        last.iter()
            .position(|id| *id == harness.id)
            .unwrap_or(usize::MAX)
    });

    let running = state.schedule.running_tasks();
    let item = |id: &str, text: &str, enabled: bool| {
        MenuItem::with_id(app, id, text, enabled, None::<&str>)
    };
    let agent = |harness: &crate::harness::Harness| {
        item(&format!("{AGENT_ENTRY}{}", harness.id), &harness.name, true)
    };

    let recent_agents = recent(&harnesses, |harness| harness.id.as_str(), &last)
        .into_iter()
        .map(agent)
        .collect::<tauri::Result<Vec<_>>>()?;
    let all_agents = if harnesses.is_empty() {
        vec![item("none-agents", texts.none, false)?]
    } else {
        harnesses
            .iter()
            .take(LISTED)
            .map(agent)
            .collect::<tauri::Result<Vec<_>>>()?
    };
    let mut tasks = config
        .tasks
        .iter()
        .take(LISTED)
        .map(|task| {
            item(
                &format!("{TASK_ENTRY}{}", task.id),
                &task_entry(language, &task.name, running.contains(&task.id)),
                true,
            )
        })
        .collect::<tauri::Result<Vec<_>>>()?;

    if tasks.is_empty() {
        tasks.push(item("none-tasks", texts.none, false)?);
    }

    let runs = item("runs", texts.runs, true)?;
    let line = PredefinedMenuItem::separator(app)?;
    let mut task_items: Vec<&dyn IsMenuItem<tauri::Wry>> =
        tasks.iter().map(|task| task as &dyn IsMenuItem<_>).collect();

    task_items.push(&line);
    task_items.push(&runs);

    let agent_items: Vec<&dyn IsMenuItem<tauri::Wry>> = all_agents
        .iter()
        .map(|agent| agent as &dyn IsMenuItem<_>)
        .collect();
    // a task that runs is told on the menu itself, before it is opened
    let tasks_title = if running.is_empty() {
        texts.tasks.to_string()
    } else {
        format!("{} ({})", texts.tasks, running.len())
    };
    let tasks_menu = Submenu::with_items(app, tasks_title, true, &task_items)?;
    let agents_menu = Submenu::with_items(app, texts.new_agent, true, &agent_items)?;
    let open = item("open", texts.open, true)?;
    let terminal = item("terminal", texts.new_terminal, true)?;
    let window = item("window", texts.new_window, true)?;
    let quit = item("quit", texts.quit, true)?;
    let lines = [
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
    ];
    let mut items: Vec<&dyn IsMenuItem<tauri::Wry>> = vec![&open, &terminal, &window, &lines[0]];

    for agent in &recent_agents {
        items.push(agent);
    }

    items.extend_from_slice(&[&agents_menu, &lines[1], &tasks_menu, &lines[2], &quit]);

    Menu::with_items(app, &items)
}

/// What an entry of the menu does.
fn chosen(app: &AppHandle, id: &str) {
    let quitting = &app.state::<crate::AppState>().quitting;

    // anything else that is asked means the app goes on
    quitting.store(id == "quit", std::sync::atomic::Ordering::Relaxed);

    match id {
        "open" => show(app),
        "quit" => {
            let windows = app.webview_windows();

            if windows.is_empty() {
                return app.exit(0);
            }
            // each window is asked to close as its button would: it asks for what would
            // be cut short, keeps its session, and the last one ends the app
            for window in windows.values() {
                if window.close().is_err() {
                    return app.exit(0);
                }
            }
        }
        "terminal" => requests::deliver(app, Request::Terminal),
        "runs" => requests::deliver(app, Request::Runs),
        "window" => {
            // with nothing open, the windows of the last session are the new ones
            if app.webview_windows().is_empty() {
                show(app);
            } else {
                let _ = windows::open(app, &windows::next_label(), None);
            }
        }
        _ => {
            if let Some(harness_id) = id.strip_prefix(AGENT_ENTRY) {
                requests::deliver(
                    app,
                    Request::Agent {
                        harness_id: harness_id.to_string(),
                    },
                );
            } else if id.starts_with(TASK_ENTRY) {
                // a task is run from its window, where it asks first
                requests::deliver(app, Request::Runs);
            }
        }
    }
}

/// Puts the icon of the app in the tray, with its menu as things are now. Called
/// again whenever what the menu lists changes: the language, the harnesses, the
/// tasks, and which of them run.
pub fn sync(app: &AppHandle, language: &str) {
    let built = (|| -> tauri::Result<()> {
        let menu = menu(app, language)?;

        // the icon stays: only its menu is made again
        if let Some(tray) = app.tray_by_id(TRAY) {
            return tray.set_menu(Some(menu));
        }

        let mut tray = TrayIconBuilder::with_id(TRAY)
            .tooltip("Vektora")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| chosen(app, event.id().as_ref()))
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show(tray.app_handle());
                }
            });

        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }

        tray.build(app).map(|_| ())
    })();

    if let Err(error) = built {
        eprintln!("vektora: the tray icon could not be shown: {error}");
    }
}

/// Makes the menu of the tray again from wherever something changed.
pub fn refresh(app: &AppHandle) {
    let handle = app.clone();

    let _ = app.run_on_main_thread(move || {
        let language = handle.state::<AppState>().language.lock().clone();

        sync(&handle, &language);
    });
}

/// Has the system start the app with it, or stops that, as the settings say.
pub fn autostart(app: &AppHandle, wanted: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;

    let launcher = app.autolaunch();
    let failed = |error: tauri_plugin_autostart::Error| {
        format!("the system would not change how Vektora starts: {error}")
    };

    // asked only for a change: nothing is written when it is already so
    if launcher.is_enabled().unwrap_or(!wanted) == wanted {
        return Ok(());
    }

    if wanted {
        launcher.enable().map_err(failed)
    } else {
        launcher.disable().map_err(failed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(status: &str, summary: &str) -> Run {
        Run {
            task_name: "Daily".into(),
            status: status.into(),
            summary: summary.into(),
            notify: true,
            ..Run::default()
        }
    }

    #[test]
    fn a_run_that_ended_is_told_in_the_language_of_the_person() {
        assert_eq!(
            notice("en", &run(OK, "3 open incidents\nand more")),
            Some(("Daily".into(), "3 open incidents".into()))
        );
        assert_eq!(
            notice("es", &run(OK, "")),
            Some(("Daily".into(), "Terminó".into()))
        );
        assert_eq!(
            notice("es-CL", &run(FAILED, "claude is not installed")),
            Some(("Daily falló".into(), "claude is not installed".into()))
        );
        assert_eq!(
            notice("en", &run(TIMEOUT, "")).unwrap().0,
            "Daily took too long"
        );

        let missed = Run {
            times: 3,
            ..run(MISSED, "")
        };
        assert_eq!(
            notice("es", &missed).unwrap().1,
            "Le tocaba 3 veces con Vektora cerrado."
        );
        assert_eq!(
            notice("en", &Run { times: 1, ..missed }).unwrap().1,
            "It was due once while Vektora was closed."
        );
    }

    #[test]
    fn nothing_is_told_of_a_run_under_way_stopped_or_that_asked_for_silence() {
        for quiet in ["running", "stopped", "skipped"] {
            assert_eq!(notice("en", &run(quiet, "x")), None, "{quiet}");
        }

        let silent = Run {
            notify: false,
            ..run(OK, "done")
        };
        assert_eq!(notice("en", &silent), None);
    }

    #[test]
    fn a_task_that_runs_is_marked_on_the_menu() {
        assert_eq!(task_entry("en", "Daily", false), "Daily");
        assert_eq!(task_entry("en", "Daily", true), "● Daily — running");
        assert_eq!(task_entry("es", "Diaria", true), "● Diaria — en curso");
    }

    #[test]
    fn the_agents_started_last_come_first_while_their_harness_is_there() {
        let all = ["api", "web", "ops", "docs", "data"].map(String::from);
        let last = ["docs", "gone", "api", "web", "ops"].map(String::from);

        assert_eq!(
            recent(&all, |id| id.as_str(), &last),
            vec!["docs", "api", "web", "ops"]
        );

        let pinned = ["data", "api"].map(String::from);

        assert_eq!(
            preferred(&pinned, &last),
            ["data", "api", "docs", "gone", "web", "ops"]
        );
        assert!(recent(&all, |id| id.as_str(), &[]).is_empty());
    }

    #[test]
    fn a_long_answer_is_cut_for_a_notice() {
        let (_, body) = notice("en", &run(OK, &"x".repeat(500))).unwrap();

        assert_eq!(body.chars().count(), NOTICE_CHARS + 1);
        assert!(body.ends_with('…'));
    }
}
