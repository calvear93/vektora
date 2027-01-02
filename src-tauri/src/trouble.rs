//! What went wrong with how the app is drawn, kept to be told later: a process of the web
//! view that ended, a screen the GPU gave up, an interface that stood still. The screen
//! goes black for a moment and comes back, and without this nothing says why.
//!
//! Only what happened and how much was open: never a name, a folder or a text.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// The file they are kept in, one for each line.
const FILE: &str = "trouble.jsonl";
/// How many are kept.
const KEPT: usize = 100;

/// Something that went wrong.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Trouble {
    /// When, in milliseconds since 1970.
    pub at: i64,
    /// `process`, `context`, `stall` or `panic`.
    pub kind: String,
    /// Which process and why, by the names of the system.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub detail: String,
    /// How long it stood still, in milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tabs: Option<u32>,
    /// The terminals that were on show.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shown: Option<u32>,
}

/// The ones that were kept, the last one last. A line that cannot be read is left out.
pub fn list(dir: &Path) -> Vec<Trouble> {
    std::fs::read_to_string(dir.join(FILE))
        .unwrap_or_default()
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect()
}

/// Keeps where the program itself failed, which ends it at once with every terminal in it:
/// the next run tells that it happened. Never what it said: that may have a name or a text.
pub fn keep_panics(dir: PathBuf) {
    let usual = std::panic::take_hook();

    std::panic::set_hook(Box::new(move |info| {
        let _ = note(
            &dir,
            Trouble {
                at: chrono::Utc::now().timestamp_millis(),
                kind: "panic".into(),
                detail: info
                    .location()
                    .map(|at| place_of(at.file(), at.line()))
                    .unwrap_or_default(),
                ..Trouble::default()
            },
        );

        usual(info);
    }));
}

/// A line of the code by the name of its file: the folder is of who built it.
fn place_of(file: &str, line: u32) -> String {
    let name = file.rsplit(['/', '\\']).next().unwrap_or_default();

    format!("{name}:{line}")
}

/// Keeps one more, and forgets the oldest.
pub fn note(dir: &Path, trouble: Trouble) -> std::io::Result<()> {
    static WRITING: parking_lot::Mutex<()> = parking_lot::Mutex::new(());

    // a failure while this is held asks for it again: that one is not waited for ever
    let Some(_one) = WRITING.try_lock_for(std::time::Duration::from_secs(1)) else {
        return Err(std::io::ErrorKind::WouldBlock.into());
    };
    let mut all = list(dir);

    all.push(Trouble {
        // what the interface says is not taken as it comes
        kind: trouble.kind.chars().take(20).collect(),
        detail: trouble.detail.chars().take(120).collect(),
        ..trouble
    });

    let text: String = all
        .iter()
        .skip(all.len().saturating_sub(KEPT))
        .filter_map(|one| serde_json::to_string(one).ok())
        .map(|line| line + "\n")
        .collect();

    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(FILE), text)
}

/// Listens for the processes of the web view that end. The system starts the one that
/// draws again by itself; the one that runs the interface is not: the window would stay
/// empty, so it is loaded again.
#[cfg(windows)]
pub fn watch(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2ProcessFailedEventArgs2, COREWEBVIEW2_PROCESS_FAILED_KIND,
            COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
            COREWEBVIEW2_PROCESS_FAILED_REASON,
        };
        use webview2_com::ProcessFailedEventHandler;
        use windows_core::Interface;

        let reloaded = std::sync::Mutex::new(None::<std::time::Instant>);
        let handler = ProcessFailedEventHandler::create(Box::new(move |view, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            let mut reason = COREWEBVIEW2_PROCESS_FAILED_REASON::default();
            let mut code = 0;

            // SAFETY: each writes to a value of ours that outlives the call
            unsafe {
                args.ProcessFailedKind(&raw mut kind)?;
                if let Ok(more) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
                    let _ = more.Reason(&raw mut reason);
                    let _ = more.ExitCode(&raw mut code);
                }
            }

            let detail = format!("{} {} {code:#x}", process(kind.0), why(reason.0));

            // off the thread of the window: it is drawing itself again
            std::thread::spawn(move || {
                let _ = note(
                    &crate::config::data_dir(),
                    Trouble {
                        at: chrono::Utc::now().timestamp_millis(),
                        kind: "process".into(),
                        detail,
                        ..Trouble::default()
                    },
                );
            });

            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                let mut last = reloaded.lock().unwrap_or_else(|held| held.into_inner());

                // one that ends as soon as it starts is not started for ever
                if last.is_none_or(|at| at.elapsed().as_secs() > 30) {
                    *last = Some(std::time::Instant::now());
                    if let Some(view) = view {
                        // SAFETY: the view is the one that is telling this
                        unsafe { view.Reload()? };
                    }
                }
            }

            Ok(())
        }));
        let mut token = 0;

        // SAFETY: the view lives as long as its window, and the handler with it
        unsafe {
            if let Ok(view) = webview.controller().CoreWebView2() {
                let _ = view.add_ProcessFailed(&handler, &raw mut token);
            }
        }
    });
}

#[cfg(not(windows))]
pub fn watch(_window: &tauri::WebviewWindow) {}

/// The name of a kind of process, as the web view numbers them.
#[cfg_attr(not(windows), allow(dead_code))]
fn process(kind: i32) -> &'static str {
    match kind {
        0 => "browser",
        1 => "render",
        2 => "render-unresponsive",
        3 => "frame",
        4 => "utility",
        5 => "sandbox",
        6 => "gpu",
        _ => "other",
    }
}

/// Why it ended, as the web view numbers it.
#[cfg_attr(not(windows), allow(dead_code))]
fn why(reason: i32) -> &'static str {
    match reason {
        1 => "unresponsive",
        2 => "terminated",
        3 => "crashed",
        4 => "launch-failed",
        5 => "out-of-memory",
        _ => "unexpected",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stall(at: i64) -> Trouble {
        Trouble {
            at,
            kind: "stall".into(),
            ms: Some(2000),
            tabs: Some(15),
            ..Trouble::default()
        }
    }

    #[test]
    fn a_failure_is_told_by_its_line_and_not_by_its_folder() {
        assert_eq!(place_of("src/db/pool.rs", 12), "pool.rs:12");
        assert_eq!(place_of(r"C:\Users\ana\src\git.rs", 7), "git.rs:7");
    }

    #[test]
    fn the_last_ones_are_kept_and_what_cannot_be_read_is_left_out() {
        let dir = tempfile::tempdir().unwrap();

        assert!(list(dir.path()).is_empty());
        std::fs::write(dir.path().join(FILE), "broken\n").unwrap();

        for at in 0..KEPT as i64 + 5 {
            note(dir.path(), stall(at)).unwrap();
        }

        let kept = list(dir.path());

        assert_eq!(kept.len(), KEPT);
        assert_eq!(kept[0].at, 5);
        assert_eq!(kept.last(), Some(&stall(KEPT as i64 + 4)));
    }

    #[test]
    fn a_long_detail_is_cut() {
        let dir = tempfile::tempdir().unwrap();

        note(dir.path(), Trouble { detail: "x".repeat(5000), ..stall(1) }).unwrap();

        assert_eq!(list(dir.path())[0].detail.len(), 120);
    }

    #[test]
    fn a_process_is_named() {
        assert_eq!((process(6), why(3)), ("gpu", "crashed"));
        assert_eq!((process(99), why(99)), ("other", "unexpected"));
    }
}
