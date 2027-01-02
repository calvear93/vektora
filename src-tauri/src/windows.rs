//! The windows of the app. There is always the main one; a tab dragged out of a
//! window gets one of its own (`vektora-N`), and goes back by being dragged in.

use std::sync::atomic::{AtomicU32, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::AppState;

pub const MAIN: &str = "main";

/// What the labels of the other windows start with; the capabilities name it too.
pub const PREFIX: &str = "vektora-";

/// Told to every window when one opens or closes.
pub const CHANGED_EVENT: &str = "windows://changed";

/// The browser features Vektora has no use for: each one is a process or a service the
/// web view would otherwise start.
#[cfg(windows)]
const WEBVIEW_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

static NEXT: AtomicU32 = AtomicU32::new(2);

/// The material of the windows of this run: decided once, by the first window.
static BACKDROP: std::sync::OnceLock<&'static str> = std::sync::OnceLock::new();

/// The material the settings ask for, where the system has it and the interface is
/// drawn with a GPU process of its own: a window that lets the desktop through is
/// drawn slower, which the saver is there to avoid.
fn wanted_backdrop(window: &crate::config::WindowConfig) -> &'static str {
    if !cfg!(windows) || window.shared_gpu_process || window.transparency == "reduced" {
        return "none";
    }

    match window.backdrop.as_str() {
        "mica" => "mica",
        "acrylic" => "acrylic",
        _ => "none",
    }
}

/// The material the windows of this run are made of. It is the one of the settings
/// as they were when the first window opened: a window is made of it for good.
pub fn backdrop(window: &crate::config::WindowConfig) -> &'static str {
    BACKDROP.get_or_init(|| wanted_backdrop(window))
}

/// How the wheel moves things in the windows of this run: the browser takes it as it
/// starts, and the settings may say another by now.
pub fn smooth_scroll(window: &crate::config::WindowConfig) -> &'static str {
    static SMOOTH: std::sync::OnceLock<&'static str> = std::sync::OnceLock::new();

    SMOOTH.get_or_init(|| match window.smooth_scroll.as_str() {
        "on" => "on",
        "off" => "off",
        _ => "system",
    })
}

/// What the browser under every window of this run is started with.
#[cfg(windows)]
fn browser_args(window: &crate::config::WindowConfig) -> &'static str {
    static ARGS: std::sync::OnceLock<String> = std::sync::OnceLock::new();

    ARGS.get_or_init(|| args_of(window.shared_gpu_process, smooth_scroll(window)))
}

/// One GPU process for all the windows, or none of its own, and how the wheel moves.
#[cfg(windows)]
fn args_of(shared_gpu: bool, smooth: &str) -> String {
    let gpu = if shared_gpu { " --in-process-gpu" } else { "" };
    let scroll = match smooth {
        "on" => " --enable-smooth-scrolling",
        "off" => " --disable-smooth-scrolling",
        _ => "",
    };

    format!("{WEBVIEW_ARGS}{gpu}{scroll}")
}

/// Makes a window of a material again, light or dark. The material of the system has
/// no theme of its own to give: the one of mica says which, and acrylic keeps the one
/// that was said last, so mica is put first for it too.
#[cfg(windows)]
pub fn dress(window: &WebviewWindow, material: &str, dark: bool) {
    use tauri::window::{Effect, EffectsBuilder};

    if material == "none" {
        return;
    }

    let mica = if dark { Effect::MicaDark } else { Effect::MicaLight };
    let _ = window.set_effects(EffectsBuilder::new().effect(mica).build());

    if material == "acrylic" {
        let _ = window.set_effects(EffectsBuilder::new().effect(Effect::Acrylic).build());
    }
}

/// Only Windows has the materials.
#[cfg(not(windows))]
pub fn dress(_window: &WebviewWindow, _material: &str, _dark: bool) {}

/// Where a window is and how big, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub width: f64,
    #[serde(default)]
    pub height: f64,
}

/// Where the main window was left, and whether it filled its screen.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub bounds: Bounds,
    #[serde(default)]
    pub maximized: bool,
}

/// The file the place of the main window is kept in.
const PLACE_FILE: &str = "window.json";

/// The place the main window was left at; nothing when it was never kept.
pub fn load_place(dir: &std::path::Path) -> Option<Place> {
    let text = std::fs::read_to_string(dir.join(PLACE_FILE)).ok()?;

    serde_json::from_str(&text).ok()
}

/// Keeps the place of the main window for the next run.
pub fn save_place(dir: &std::path::Path, place: &Place) {
    if let Ok(text) = serde_json::to_string(place) {
        let _ = std::fs::create_dir_all(dir);
        let _ = std::fs::write(dir.join(PLACE_FILE), text);
    }
}

/// Whether a window left there can be reached: it has a size, and the middle of its top
/// edge, where it is dragged from, is on one of the screens there are now.
pub fn fits(bounds: &Bounds, screens: &[Bounds]) -> bool {
    let (x, y) = (bounds.x + bounds.width / 2.0, bounds.y + 16.0);

    bounds.width >= 320.0 && bounds.height >= 240.0 && screens.iter().any(|screen| holds(screen, x, y))
}

/// The place of a window after it moved or changed its size. Minimized, it is where it
/// was; filling its screen, it keeps the size it goes back to.
pub fn place_after(before: Option<Place>, now: Option<Bounds>, is_minimized: bool, is_maximized: bool) -> Option<Place> {
    if is_minimized {
        return before;
    }
    if is_maximized {
        return before
            .map(|place| Place { maximized: true, ..place })
            .or(now.map(|bounds| Place { bounds, maximized: true }));
    }

    now.map(|bounds| Place { bounds, maximized: false }).or(before)
}

/// Takes note of where the main window is, for the next run.
pub fn note_place(window: &tauri::Window, held: &parking_lot::Mutex<Option<Place>>) {
    let now = match (window.outer_position(), window.outer_size()) {
        (Ok(position), Ok(size)) => Some(Bounds {
            x: f64::from(position.x),
            y: f64::from(position.y),
            width: f64::from(size.width),
            height: f64::from(size.height),
        }),
        _ => None,
    };
    let mut held = held.lock();

    *held = place_after(
        *held,
        now,
        window.is_minimized().unwrap_or(false),
        window.is_maximized().unwrap_or(false),
    );
}

/// Whether an address is a page of the app itself: its own scheme and host, or the
/// development server while the app is built for it.
// as `matches!` it would lose that the last but one hangs on how the app is built
#[allow(clippy::match_like_matches_macro)]
pub fn is_own_page(url: &tauri::Url) -> bool {
    match (url.scheme(), url.host_str()) {
        ("tauri", _) | ("about", _) => true,
        ("http" | "https", Some("tauri.localhost")) => true,
        ("http", Some("localhost")) => cfg!(debug_assertions),
        _ => false,
    }
}

/// A label no window has had in this run.
pub fn next_label() -> String {
    format!("{PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

/// Opens a window: centred, or where it is told. It stays hidden until the interface
/// has something to show in it.
pub fn open(app: &AppHandle, label: &str, bounds: Option<Bounds>) -> tauri::Result<WebviewWindow> {
    let builder = tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::default())
        .title("Vektora")
        .inner_size(1240.0, 780.0)
        .min_inner_size(640.0, 400.0)
        .center()
        // the window shows the app and nothing else: a link is opened by the browser
        // of the person, never followed here
        .on_navigation(is_own_page)
        .initialization_script_for_all_frames(crate::page::FRAME_GUARD)
        // a terminal pastes what the person asks it to: the web view is not to ask
        // them again each time
        .enable_clipboard_access()
        // the app draws its own title bar
        .decorations(false)
        .visible(false);
    #[cfg(windows)]
    let builder = {
        use tauri::window::{Effect, EffectsBuilder};

        let material = match backdrop(&app.state::<AppState>().config.lock().window) {
            "mica" => Some(Effect::Mica),
            "acrylic" => Some(Effect::Acrylic),
            _ => None,
        };

        match material {
            // behind the page there is nothing of the window's own: left to the
            // system, it would be filled with white, and the material never seen
            Some(effect) => builder
                .transparent(true)
                .background_color(tauri::window::Color(0, 0, 0, 0))
                .effects(EffectsBuilder::new().effect(effect).build()),
            None => builder,
        }
    };
    let builder = match crate::config::webview_dir() {
        Some(dir) => builder.data_directory(dir),
        None => builder,
    };

    #[cfg(windows)]
    let builder = {
        // the same for every window, since they share the browser underneath: one that
        // asks for others is not opened
        let state = app.state::<AppState>();
        let config = state.config.lock();

        builder.additional_browser_args(browser_args(&config.window))
    };

    let window = builder.build()?;

    crate::trouble::watch(&window);

    // the main window opens where it was left, when that is still on a screen
    if label == MAIN && bounds.is_none() {
        let screens: Vec<Bounds> = window
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|monitor| Bounds {
                x: f64::from(monitor.position().x),
                y: f64::from(monitor.position().y),
                width: f64::from(monitor.size().width),
                height: f64::from(monitor.size().height),
            })
            .collect();

        if let Some(place) = load_place(&crate::config::data_dir()).filter(|place| fits(&place.bounds, &screens)) {
            let _ = window.set_size(PhysicalSize::new(place.bounds.width, place.bounds.height));
            let _ = window.set_position(PhysicalPosition::new(place.bounds.x, place.bounds.y));
            if place.maximized {
                let _ = window.maximize();
            }
            *app.state::<AppState>().main_place.lock() = Some(place);
        }
    }

    if let Some(bounds) = bounds {
        if bounds.width >= 320.0 && bounds.height >= 240.0 {
            let _ = window.set_size(PhysicalSize::new(bounds.width, bounds.height));
        }
        let _ = window.set_position(PhysicalPosition::new(bounds.x, bounds.y));
    }

    Ok(window)
}

/// Where a window is now.
pub fn bounds_of(window: &WebviewWindow) -> Option<Bounds> {
    let position = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;

    Some(Bounds {
        x: f64::from(position.x),
        y: f64::from(position.y),
        width: f64::from(size.width),
        height: f64::from(size.height),
    })
}

fn holds(bounds: &Bounds, x: f64, y: f64) -> bool {
    x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height
}

/// The window among `windows` that a point falls on. The one asking is in front (the
/// pointer was pressed on it), so it wins where windows overlap.
pub fn pick(own: &str, windows: &[(String, Bounds)], x: f64, y: f64) -> Option<String> {
    let over = |label: &&(String, Bounds)| holds(&label.1, x, y);

    windows
        .iter()
        .filter(over)
        .find(|(label, _)| label == own)
        .or_else(|| windows.iter().find(over))
        .map(|(label, _)| label.clone())
}

/// The window of the system that is seen at a point of the screen, by its handle.
#[cfg(windows)]
fn front_at(x: f64, y: f64) -> Option<isize> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT};

    // SAFETY: both only read, and a handle that is gone gives none
    let front = unsafe {
        GetAncestor(
            WindowFromPoint(POINT { x: x as i32, y: y as i32 }),
            GA_ROOT,
        )
    };

    (!front.is_null()).then_some(front as isize)
}

/// Where the pointer is on a window, from the corner of what it shows.
pub fn cursor_in(app: &AppHandle, label: &str) -> Option<(f64, f64)> {
    let cursor = app.cursor_position().ok()?;
    let corner = app.get_webview_window(label)?.inner_position().ok()?;

    Some((cursor.x - f64::from(corner.x), cursor.y - f64::from(corner.y)))
}

/// The window of the app under the pointer, read here: the interface only knows the
/// pointer inside its own window, and in its own pixels.
pub fn at_cursor(app: &AppHandle, own: &str) -> Option<String> {
    let cursor = app.cursor_position().ok()?;

    // where windows overlap, the one that is seen there, of whatever program it is
    #[cfg(windows)]
    if let Some(front) = front_at(cursor.x, cursor.y) {
        return app
            .webview_windows()
            .into_iter()
            .find(|(_, window)| window.hwnd().is_ok_and(|hwnd| hwnd.0 as isize == front))
            .map(|(label, _)| label);
    }

    let windows: Vec<(String, Bounds)> = app
        .webview_windows()
        .into_iter()
        .filter(|(_, window)| {
            window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
        })
        .filter_map(|(label, window)| Some((label, bounds_of(&window)?)))
        .collect();

    pick(own, &windows, cursor.x, cursor.y)
}

/// The labels of the windows that are open, the main one first.
pub fn labels(app: &AppHandle) -> Vec<String> {
    let mut labels: Vec<String> = app.webview_windows().into_keys().collect();

    labels.sort_by_key(|label| {
        (
            label != MAIN,
            label.trim_start_matches(PREFIX).parse::<u32>().unwrap_or(0),
        )
    });

    labels
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(x: f64, y: f64) -> Bounds {
        Bounds {
            x,
            y,
            width: 100.0,
            height: 100.0,
        }
    }

    #[cfg(windows)]
    #[test]
    fn the_browser_is_told_how_the_wheel_moves_only_when_it_is_asked() {
        assert_eq!(args_of(false, "system"), WEBVIEW_ARGS);
        assert!(args_of(false, "off").ends_with(" --disable-smooth-scrolling"));
        assert!(args_of(true, "on").ends_with(" --in-process-gpu --enable-smooth-scrolling"));
    }

    #[test]
    fn the_main_window_opens_where_it_was_left_while_that_is_on_a_screen() {
        let screen = Bounds { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };
        let left = Bounds { x: 200.0, y: 100.0, width: 1240.0, height: 780.0 };

        assert!(fits(&left, &[screen]));
        // on a screen that is not there any more, or too small to be a window
        assert!(!fits(&Bounds { x: 2500.0, ..left }, &[screen]));
        assert!(!fits(&Bounds { y: -400.0, ..left }, &[screen]));
        assert!(!fits(&Bounds { width: 10.0, ..left }, &[screen]));
        assert!(!fits(&left, &[]));
        // on a second screen, at the left of the first
        assert!(fits(
            &Bounds { x: -1700.0, ..left },
            &[screen, Bounds { x: -1920.0, ..screen }]
        ));
    }

    #[test]
    fn a_window_that_fills_its_screen_keeps_the_size_it_goes_back_to() {
        let small = Bounds { x: 10.0, y: 10.0, width: 800.0, height: 600.0 };
        let whole = Bounds { x: -8.0, y: -8.0, width: 1936.0, height: 1096.0 };
        let moved = place_after(None, Some(small), false, false);

        assert_eq!(moved, Some(Place { bounds: small, maximized: false }));

        let filled = place_after(moved, Some(whole), false, true);

        assert_eq!(filled, Some(Place { bounds: small, maximized: true }));
        // minimized, it is where it was
        assert_eq!(place_after(filled, Some(at(-32000.0, -32000.0)), true, false), filled);
        // put back, it is not filling its screen any more
        assert_eq!(
            place_after(filled, Some(small), false, false),
            Some(Place { bounds: small, maximized: false })
        );
    }

    #[test]
    fn the_place_of_the_main_window_is_kept_in_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let place = Place { bounds: at(5.0, 6.0), maximized: true };

        assert_eq!(load_place(dir.path()), None);
        save_place(dir.path(), &place);
        assert_eq!(load_place(dir.path()), Some(place));
        std::fs::write(dir.path().join(PLACE_FILE), "{").unwrap();
        assert_eq!(load_place(dir.path()), None);
    }

    #[test]
    fn the_window_is_opaque_unless_a_material_is_asked_for_and_can_be_drawn() {
        let with = |backdrop: &str, saver: bool, transparency: &str| {
            wanted_backdrop(&crate::config::WindowConfig {
                backdrop: backdrop.into(),
                shared_gpu_process: saver,
                transparency: transparency.into(),
                ..Default::default()
            })
        };

        assert_eq!(wanted_backdrop(&crate::config::WindowConfig::default()), "none");
        assert_eq!(with("glass", false, "full"), "none");
        assert_eq!(with("mica", true, "full"), "none");
        assert_eq!(with("acrylic", false, "reduced"), "none");
        assert_eq!(with("mica", false, "full"), if cfg!(windows) { "mica" } else { "none" });
    }

    #[test]
    fn only_the_pages_of_the_app_are_shown() {
        let page = |url: &str| is_own_page(&url.parse().expect("a url"));

        assert!(page("http://tauri.localhost/index.html"));
        assert!(page("tauri://localhost/"));
        assert!(!page("https://example.com/"));
        assert!(!page("http://tauri.localhost.example.com/"));
        assert!(!page("file:///C:/Windows/win.ini"));
        assert_eq!(page("http://localhost:1420/"), cfg!(debug_assertions));
    }

    #[test]
    fn labels_are_never_reused() {
        let first = next_label();
        let second = next_label();

        assert!(first.starts_with(PREFIX));
        assert_ne!(first, second);
    }

    #[test]
    fn the_window_under_a_point_is_found() {
        let windows = vec![
            ("main".to_string(), at(0.0, 0.0)),
            ("vektora-2".to_string(), at(50.0, 0.0)),
        ];

        assert_eq!(
            pick("main", &windows, 120.0, 10.0).as_deref(),
            Some("vektora-2")
        );
        assert_eq!(pick("main", &windows, 500.0, 10.0), None);
        // where they overlap, the one the pointer was pressed on is in front
        assert_eq!(pick("main", &windows, 70.0, 10.0).as_deref(), Some("main"));
        assert_eq!(
            pick("vektora-2", &windows, 70.0, 10.0).as_deref(),
            Some("vektora-2")
        );
        // the far edge is outside
        assert_eq!(pick("main", &windows, 150.0, 100.0), None);
    }
}
