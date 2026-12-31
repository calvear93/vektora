//! The pages of the web that are seen inside a window of the app. Each one is a web view of
//! the system of its own, put over the part of the window its pane has.
//!
//! What it shows is of anybody: it is given nothing of the app. It has no way to call it (it
//! is not a view of the framework that has them), no script of ours goes into it, and it
//! runs in another browser, with its own folder: neither the session of the app nor the one
//! of the browser of the person is in reach. It only goes to pages of the web; a camera, a
//! place or a file to keep is asked for; a page whose certificate is wrong is not shown; and
//! what is written in a form is not remembered.
//!
//! Only Windows has it, for now: elsewhere every link goes to the browser of the person.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Url, Window};

use crate::error::{AppError, CommandResult};

/// Told to the window that has the page.
#[cfg(windows)]
const STATE_EVENT: &str = "browser://state";
#[cfg(windows)]
const ASK_EVENT: &str = "browser://ask";
#[cfg(windows)]
const OPEN_EVENT: &str = "browser://open";
#[cfg(windows)]
const KEY_EVENT: &str = "browser://key";
#[cfg(windows)]
const FOCUS_EVENT: &str = "browser://focus";

/// Where a page is in its window, in the pixels of the screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct Place {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// What is told of a page.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageState {
    pub id: String,
    pub url: String,
    pub title: String,
    /// Its icon, as a `data:` address; empty without one.
    pub icon: String,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub is_loading: bool,
    pub zoom: f64,
    /// Why it is not there: `certificate`, `offline`, `not_found`, `refused`, `ended`, `other`.
    pub error: Option<String>,
}

/// What a page asks the person for: `camera`, `microphone`, `location`, `notifications`,
/// `clipboard` or `download`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageAsk {
    pub id: String,
    pub ask: u32,
    pub kind: &'static str,
    /// The site that asks.
    pub origin: String,
    /// The file, when it is one.
    pub file: String,
}

/// What is done with a page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Back,
    Forward,
    Reload,
    Stop,
    Find,
    Tools,
    Focus,
}

/// A key the app wants for itself while a page has the keyboard.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Key {
    /// The virtual key of the system.
    pub code: u32,
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
}

/// An address a page may be at: of the web, and nothing else.
pub fn web_url(url: &str) -> Option<Url> {
    let url = Url::parse(url.trim()).ok()?;

    (matches!(url.scheme(), "http" | "https") && url.has_host()).then_some(url)
}

/// Whether a page may go to an address by itself. What it writes in a frame, or in a tab it
/// opened, has no host.
#[cfg_attr(not(windows), allow(dead_code))]
fn may_go(url: &str) -> bool {
    url == "about:blank" || url.starts_with("blob:http") || web_url(url).is_some()
}

/// The site of an address, as the person is told of it.
#[cfg_attr(not(windows), allow(dead_code))]
fn site(url: &str) -> String {
    web_url(url)
        .map(|url| url.origin().ascii_serialization())
        .unwrap_or_default()
}

#[cfg_attr(not(windows), allow(dead_code))]
#[cfg(not(windows))]
fn none() -> AppError {
    AppError::new("browser.none", "there is no web view for it in this system")
}

#[cfg(windows)]
fn other(error: impl std::fmt::Display) -> AppError {
    AppError::new(crate::error::OTHER, error.to_string())
}

/// Whether pages can be seen inside the app.
#[tauri::command]
pub fn browser_available() -> bool {
    cfg!(windows)
}

/// Opens a page for a pane, or takes the one it has to this window; `url` is where it goes
/// when it is not there yet.
#[tauri::command(async)]
pub fn browser_open(app: AppHandle, window: Window, id: String, url: String) -> CommandResult<()> {
    let url = web_url(&url)
        .ok_or_else(|| AppError::new("links.kind", "only web addresses are opened"))?;

    #[cfg(windows)]
    return imp::on_main(&app, move |app| imp::open(app, &window, id, url.as_str()));
    #[cfg(not(windows))]
    {
        let _ = (app, window, id, url);
        Err(none())
    }
}

/// Goes to an address.
#[tauri::command(async)]
pub fn browser_go(app: AppHandle, id: String, url: String) -> CommandResult<()> {
    let url = web_url(&url)
        .ok_or_else(|| AppError::new("links.kind", "only web addresses are opened"))?;

    #[cfg(windows)]
    return imp::on_main(&app, move |_| imp::go(&id, url.as_str()));
    #[cfg(not(windows))]
    {
        let _ = (app, id, url);
        Err(none())
    }
}

/// Puts a page where its pane is; with no place, it is not seen.
#[tauri::command(async)]
pub fn browser_place(app: AppHandle, id: String, place: Option<Place>) -> CommandResult<()> {
    #[cfg(windows)]
    return imp::on_main(&app, move |_| imp::place(&id, place));
    #[cfg(not(windows))]
    {
        let _ = (app, id, place);
        Ok(())
    }
}

/// Goes back, reloads, finds…
#[tauri::command(async)]
pub fn browser_do(app: AppHandle, id: String, action: Action) -> CommandResult<()> {
    #[cfg(windows)]
    return imp::on_main(&app, move |_| imp::act(&id, action));
    #[cfg(not(windows))]
    {
        let _ = (app, id, action);
        Err(none())
    }
}

/// How big a page is drawn: 1 is its size.
#[tauri::command(async)]
pub fn browser_zoom(app: AppHandle, id: String, zoom: f64) -> CommandResult<()> {
    let zoom = if zoom.is_finite() { zoom.clamp(0.25, 5.0) } else { 1.0 };

    #[cfg(windows)]
    return imp::on_main(&app, move |_| imp::zoom(&id, zoom));
    #[cfg(not(windows))]
    {
        let _ = (app, id, zoom);
        Err(none())
    }
}

/// A picture of a page as it is seen, as a `data:` address: it takes its place while a menu
/// of the app is over it.
#[tauri::command(async)]
pub fn browser_shot(app: AppHandle, id: String) -> CommandResult<String> {
    #[cfg(windows)]
    {
        let (tell, told) = std::sync::mpsc::channel();

        imp::on_main(&app, move |_| imp::shot(&id, tell))?;

        told.recv_timeout(std::time::Duration::from_secs(3))
            .ok()
            .flatten()
            .ok_or_else(|| other("the page could not be drawn"))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, id);
        Err(none())
    }
}

/// What the person says to what a page asked.
#[tauri::command(async)]
pub fn browser_answer(app: AppHandle, id: String, ask: u32, is_allowed: bool) -> CommandResult<()> {
    #[cfg(windows)]
    return imp::on_main(&app, move |_| imp::answer(&id, ask, is_allowed));
    #[cfg(not(windows))]
    {
        let _ = (app, id, ask, is_allowed);
        Err(none())
    }
}

/// The keys that are of the app, also while a page has the keyboard.
#[tauri::command(async)]
pub fn browser_keys(app: AppHandle, keys: Vec<Key>) -> CommandResult<()> {
    #[cfg(windows)]
    return imp::on_main(&app, move |_| imp::keep_keys(keys));
    #[cfg(not(windows))]
    {
        let _ = (app, keys);
        Ok(())
    }
}

/// Closes a page; not one that went to another window meanwhile.
#[tauri::command(async)]
pub fn browser_close(app: AppHandle, window: Window, id: String) -> CommandResult<()> {
    #[cfg(windows)]
    return imp::on_main(&app, move |_| imp::close(&id, window.label()));
    #[cfg(not(windows))]
    {
        let _ = (app, window, id);
        Ok(())
    }
}

/// Forgets everything the pages kept: sessions, cookies, history and copies.
#[tauri::command(async)]
pub fn browser_clear(app: AppHandle) -> CommandResult<()> {
    #[cfg(windows)]
    {
        let (tell, told) = std::sync::mpsc::channel();

        imp::on_main(&app, move |app| imp::clear(app, tell))?;

        match told.recv_timeout(std::time::Duration::from_secs(30)) {
            Ok(true) => Ok(()),
            _ => Err(AppError::new("browser.not_cleared", "the data could not be deleted")),
        }
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err(none())
    }
}

/// A window moved: what its pages open over them (a list, a tooltip) goes with it.
pub fn window_moved(label: &str) {
    #[cfg(windows)]
    imp::window_moved(label);
    #[cfg(not(windows))]
    let _ = label;
}

/// A window closed: its pages go with it.
pub fn window_closed(label: &str) {
    #[cfg(windows)]
    imp::window_closed(label);
    #[cfg(not(windows))]
    let _ = label;
}

#[cfg(windows)]
mod imp {
    use std::cell::RefCell;
    use std::collections::{HashMap, HashSet};
    use std::sync::mpsc::Sender;

    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use tauri::{AppHandle, Emitter, Window};
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::*;
    use windows::core::{Interface, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::System::Com::{IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};
    use windows::Win32::UI::Shell::SHCreateMemStream;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, GetParent, SetParent, SetWindowPos, ShowWindow, HWND_TOP,
        SWP_NOACTIVATE, SW_HIDE, SW_SHOWNA, WINDOW_EX_STYLE, WS_CHILD, WS_CLIPCHILDREN,
        WS_CLIPSIBLINGS,
    };

    use super::*;

    /// How many pages may be open: each one is a process or more.
    const MOST_PAGES: usize = 24;

    /// How many things a page may be waiting an answer for.
    const MOST_ASKS: usize = 4;

    type Done<T> = windows::core::Result<T>;

    enum Pending {
        Permission(ICoreWebView2PermissionRequestedEventArgs, ICoreWebView2Deferral),
        Download(ICoreWebView2DownloadStartingEventArgs, ICoreWebView2Deferral),
    }

    struct Page {
        /// The label of the window that has it.
        window: String,
        /// The part of the window it is in: ours, so that it goes from one to another.
        host: HWND,
        controller: Option<ICoreWebView2Controller>,
        /// Where it is to go once it is made.
        first: String,
        place: Option<super::Place>,
        state: PageState,
        asks: HashMap<u32, Pending>,
        next_ask: u32,
    }

    /// What is done once there is a browser, or none.
    type OnReady = Box<dyn FnOnce(&AppHandle, Option<&ICoreWebView2Environment>)>;

    #[derive(Default)]
    struct Browser {
        environment: Option<ICoreWebView2Environment>,
        /// What waits for it to be started.
        waiting: Vec<OnReady>,
        is_starting: bool,
        pages: HashMap<String, Page>,
        keys: HashSet<Key>,
    }

    thread_local! {
        /// All of it is of the thread of the windows, where the web views live. It is never
        /// held while one of them is told something: what it does then comes back here.
        static BROWSER: RefCell<Browser> = RefCell::default();
    }

    fn with<T>(run: impl FnOnce(&mut Browser) -> T) -> T {
        BROWSER.with(|browser| run(&mut browser.borrow_mut()))
    }

    fn failed(error: windows::core::Error) -> AppError {
        other(format!("the page: {error}"))
    }

    /// Runs something where the web views live, and waits for it.
    pub fn on_main(
        app: &AppHandle,
        run: impl FnOnce(&AppHandle) -> CommandResult<()> + Send + 'static,
    ) -> CommandResult<()> {
        let (tell, told) = std::sync::mpsc::channel();
        let own = app.clone();

        app.run_on_main_thread(move || {
            let _ = tell.send(run(&own));
        })
        .map_err(other)?;

        told.recv().map_err(other)?
    }

    fn view_of(id: &str) -> Option<(ICoreWebView2Controller, ICoreWebView2)> {
        let controller = with(|browser| browser.pages.get(id)?.controller.clone())?;
        // SAFETY: it is asked on the thread it lives in
        let view = unsafe { controller.CoreWebView2() }.ok()?;

        Some((controller, view))
    }

    /// Reads a text a web view gives.
    fn text(read: impl FnOnce(*mut PWSTR) -> Done<()>) -> String {
        let mut text = PWSTR::null();

        read(&raw mut text).map(|()| take_pwstr(text)).unwrap_or_default()
    }

    /// Changes what is known of a page, and tells its window.
    fn tell(app: &AppHandle, id: &str, change: impl FnOnce(&mut PageState)) {
        let told = with(|browser| {
            let page = browser.pages.get_mut(id)?;
            let before = page.state.clone();

            change(&mut page.state);

            (page.state != before).then(|| (page.window.clone(), page.state.clone()))
        });

        if let Some((window, state)) = told {
            let _ = app.emit_to(window.as_str(), STATE_EVENT, state);
        }
    }

    fn emit(app: &AppHandle, id: &str, event: &str, more: serde_json::Value) {
        let window = with(|browser| browser.pages.get(id).map(|page| page.window.clone()));

        if let Some(window) = window {
            let _ = app.emit_to(
                window.as_str(),
                event,
                serde_json::json!({ "id": id, "more": more }),
            );
        }
    }

    /// Runs something with the browser of the pages, which is started the first time.
    fn with_environment(
        app: &AppHandle,
        run: impl FnOnce(&AppHandle, Option<&ICoreWebView2Environment>) + 'static,
    ) {
        if let Some(environment) = with(|browser| browser.environment.clone()) {
            return run(app, Some(&environment));
        }

        let is_starting = with(|browser| {
            browser.waiting.push(Box::new(run));
            std::mem::replace(&mut browser.is_starting, true)
        });

        if is_starting {
            return;
        }

        let own = app.clone();
        let ready = move |environment: Option<ICoreWebView2Environment>| {
            let waiting = with(|browser| {
                browser.is_starting = false;
                browser.environment = environment.clone();
                std::mem::take(&mut browser.waiting)
            });

            for run in waiting {
                run(&own, environment.as_ref());
            }
        };
        let after = ready.clone();
        let handler = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(
            move |result, environment| {
                ready(environment.filter(|_| result.is_ok()));
                Ok(())
            },
        ));
        let folder = crate::config::data_dir().join("browser");
        let folder = CoTaskMemPWSTR::from(folder.to_string_lossy().as_ref());
        let options: ICoreWebView2EnvironmentOptions =
            CoreWebView2EnvironmentOptions::default().into();

        // SAFETY: the texts live until the call returns, and it keeps the handler
        let started = unsafe {
            CreateCoreWebView2EnvironmentWithOptions(
                PCWSTR::null(),
                *folder.as_ref().as_pcwstr(),
                &options,
                &handler,
            )
        };

        if started.is_err() {
            after(None);
        }
    }

    pub fn open(app: &AppHandle, window: &Window, id: String, url: &str) -> CommandResult<()> {
        let parent = HWND(window.hwnd().map_err(other)?.0.cast());
        let label = window.label().to_string();
        let known = with(|browser| {
            let page = browser.pages.get_mut(&id)?;
            let is_moved = page.window != label;

            page.window.clone_from(&label);

            Some((page.host, is_moved, page.state.clone()))
        });

        if let Some((host, is_moved, state)) = known {
            if is_moved {
                // SAFETY: both are windows of this thread
                unsafe { SetParent(host, Some(parent)) }.map_err(failed)?;
            }
            // a pane that comes back knows nothing of what its page did
            let _ = app.emit_to(label.as_str(), STATE_EVENT, state);

            return Ok(());
        }
        if with(|browser| browser.pages.len()) >= MOST_PAGES {
            return Err(AppError::new("browser.many", "there are too many pages open"));
        }

        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        // SAFETY: the parent is a window of this thread, and the class one of the system
        let host = unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                PCWSTR(class.as_ptr()),
                PCWSTR::null(),
                WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
                0,
                0,
                1,
                1,
                Some(parent),
                None,
                None,
                None,
            )
        }
        .map_err(failed)?;
        let page = Page {
            window: label,
            host,
            controller: None,
            first: url.to_string(),
            place: None,
            state: PageState {
                id: id.clone(),
                url: url.to_string(),
                is_loading: true,
                zoom: 1.0,
                ..PageState::default()
            },
            asks: HashMap::new(),
            next_ask: 0,
        };

        with(|browser| browser.pages.insert(id.clone(), page));
        with_environment(app, move |app, environment| {
            let own = (app.clone(), id.clone());
            let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(
                move |result, controller| {
                    let (app, id) = own;

                    match controller.filter(|_| result.is_ok()) {
                        Some(controller) => {
                            if start(&app, &id, &controller).is_err() {
                                end(&app, &id);
                            }
                        }
                        None => end(&app, &id),
                    }

                    Ok(())
                },
            ));
            // it may have been closed meanwhile
            let host = with(|browser| browser.pages.get(&id).map(|page| page.host));
            let Some(host) = host else { return };
            // SAFETY: the host is a window of this thread
            let asked = environment
                .map(|environment| unsafe { environment.CreateCoreWebView2Controller(host, &handler) });

            if !matches!(asked, Some(Ok(()))) {
                end(app, &id);
            }
        });

        Ok(())
    }

    /// A page that cannot be: its pane says so.
    fn end(app: &AppHandle, id: &str) {
        tell(app, id, |state| {
            state.is_loading = false;
            state.error = Some("ended".into());
        });
    }

    fn start(app: &AppHandle, id: &str, controller: &ICoreWebView2Controller) -> Done<()> {
        // SAFETY: all of it is asked on the thread the view lives in, and each value it
        // writes to outlives the call
        unsafe {
            let view = controller.CoreWebView2()?;
            let settings = view.Settings()?;

            // it has nothing to say to us, nor us to it
            settings.SetAreHostObjectsAllowed(false)?;
            settings.SetIsWebMessageEnabled(false)?;
            settings.SetAreDevToolsEnabled(true)?;
            if let Ok(more) = settings.cast::<ICoreWebView2Settings4>() {
                more.SetIsPasswordAutosaveEnabled(false)?;
                more.SetIsGeneralAutofillEnabled(false)?;
            }

            listen(app, id, controller, &view)?;

            let next = with(|browser| {
                let page = browser.pages.get_mut(id)?;

                page.controller = Some(controller.clone());

                Some((page.first.clone(), page.place))
            });
            // closed while it was being made
            let Some((first, place)) = next else {
                return controller.Close();
            };

            let _ = super::imp::place(id, place);
            let first = CoTaskMemPWSTR::from(first.as_str());

            view.Navigate(*first.as_ref().as_pcwstr())
        }
    }

    /// The names of what a page may ask for; nothing for what it is not given.
    fn kind_of(kind: COREWEBVIEW2_PERMISSION_KIND) -> Option<&'static str> {
        match kind {
            COREWEBVIEW2_PERMISSION_KIND_MICROPHONE => Some("microphone"),
            COREWEBVIEW2_PERMISSION_KIND_CAMERA => Some("camera"),
            COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION => Some("location"),
            COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS => Some("notifications"),
            COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ => Some("clipboard"),
            _ => None,
        }
    }

    fn why(status: COREWEBVIEW2_WEB_ERROR_STATUS) -> Option<&'static str> {
        match status {
            COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED
            | COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED => None,
            COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT
            | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED
            | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED
            | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID => Some("certificate"),
            COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED => Some("offline"),
            COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED => Some("not_found"),
            COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT
            | COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET
            | COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE
            // what it says of a site that refuses: no other word is left for it
            | COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN
            | COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT => Some("refused"),
            _ => Some("other"),
        }
    }

    /// Keeps something a page asks for until the person answers it.
    fn ask(app: &AppHandle, id: &str, pending: Pending, kind: &'static str, origin: String, file: String) -> bool {
        let told = with(|browser| {
            let page = browser.pages.get_mut(id)?;

            // a page that asks and asks is not listened to
            if page.asks.len() >= MOST_ASKS {
                return None;
            }

            page.next_ask += 1;
            page.asks.insert(page.next_ask, pending);

            Some((page.window.clone(), page.next_ask))
        });
        let Some((window, number)) = told else { return false };

        app.emit_to(
            window.as_str(),
            ASK_EVENT,
            PageAsk { id: id.to_string(), ask: number, kind, origin, file },
        )
        .is_ok()
    }

    /// Listens to what a page does.
    unsafe fn listen(
        app: &AppHandle,
        id: &str,
        controller: &ICoreWebView2Controller,
        view: &ICoreWebView2,
    ) -> Done<()> {
        let mut token = 0;
        let own = || (app.clone(), id.to_string());

        let (app_, id_) = own();
        view.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let url = text(|to| args.Uri(to));

                if !may_go(&url) {
                    return args.SetCancel(true);
                }

                tell(&app_, &id_, |state| {
                    state.is_loading = true;
                    state.error = None;
                });

                Ok(())
            })),
            &raw mut token,
        )?;

        let (app_, id_) = own();
        view.add_SourceChanged(
            &SourceChangedEventHandler::create(Box::new(move |view, _| {
                let Some(view) = view else { return Ok(()) };
                let url = text(|to| view.Source(to));

                tell(&app_, &id_, |state| state.url = url);

                Ok(())
            })),
            &raw mut token,
        )?;

        let (app_, id_) = own();
        view.add_HistoryChanged(
            &HistoryChangedEventHandler::create(Box::new(move |view, _| {
                let Some(view) = view else { return Ok(()) };
                let (mut back, mut forward) = Default::default();

                view.CanGoBack(&raw mut back)?;
                view.CanGoForward(&raw mut forward)?;
                tell(&app_, &id_, |state| {
                    state.can_go_back = back.as_bool();
                    state.can_go_forward = forward.as_bool();
                });

                Ok(())
            })),
            &raw mut token,
        )?;

        let (app_, id_) = own();
        view.add_DocumentTitleChanged(
            &DocumentTitleChangedEventHandler::create(Box::new(move |view, _| {
                let Some(view) = view else { return Ok(()) };
                let title: String = text(|to| view.DocumentTitle(to)).chars().take(200).collect();

                tell(&app_, &id_, |state| state.title = title);

                Ok(())
            })),
            &raw mut token,
        )?;

        let (app_, id_) = own();
        view.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut is_there = Default::default();
                let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();

                args.IsSuccess(&raw mut is_there)?;
                args.WebErrorStatus(&raw mut status)?;
                let mut answer = 0;

                if let Ok(args) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
                    args.HttpStatusCode(&raw mut answer)?;
                }

                tell(&app_, &id_, |state| {
                    state.is_loading = false;
                    // an answer of the server that says no is a page as any other
                    if is_there.as_bool() || answer > 0 {
                        state.error = None;
                    } else if state.error.is_none() {
                        state.error = why(status).map(String::from);
                    }
                });

                Ok(())
            })),
            &raw mut token,
        )?;

        let (app_, id_) = own();
        view.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut is_asked = Default::default();
                let url = text(|to| args.Uri(to));

                args.IsUserInitiated(&raw mut is_asked)?;
                // never a window of the browser; a tab, when the person pressed something
                args.SetHandled(true)?;
                if is_asked.as_bool() && web_url(&url).is_some() {
                    emit(&app_, &id_, OPEN_EVENT, url.into());
                }

                Ok(())
            })),
            &raw mut token,
        )?;

        let (app_, id_) = own();
        view.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();

                args.PermissionKind(&raw mut kind)?;
                // what sounds by itself is as in any browser
                if kind == COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY {
                    return Ok(());
                }
                // it is asked for each time: there is nowhere to take back what was said
                if let Ok(more) = args.cast::<ICoreWebView2PermissionRequestedEventArgs3>() {
                    let _ = more.SetSavesInProfile(false);
                }

                let Some(name) = kind_of(kind) else {
                    return args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY);
                };
                let origin = site(&text(|to| args.Uri(to)));
                let deferral = args.GetDeferral()?;
                let pending = Pending::Permission(args.clone(), deferral.clone());

                if !ask(&app_, &id_, pending, name, origin, String::new()) {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                    deferral.Complete()?;
                }

                Ok(())
            })),
            &raw mut token,
        )?;

        let (app_, id_) = own();
        view.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();

                args.ProcessFailedKind(&raw mut kind)?;
                if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                    // all of them went with it: the next one starts another
                    with(|browser| browser.environment = None);
                }
                if matches!(
                    kind,
                    COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED
                        | COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
                ) {
                    end(&app_, &id_);
                }

                Ok(())
            })),
            &raw mut token,
        )?;

        if let Ok(view) = view.cast::<ICoreWebView2_4>() {
            let (app_, id_) = own();

            view.add_DownloadStarting(
                &DownloadStartingEventHandler::create(Box::new(move |view, args| {
                    let Some(args) = args else { return Ok(()) };
                    let path = text(|to| args.ResultFilePath(to));
                    let file = std::path::Path::new(&path)
                        .file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    let origin = view
                        .map(|view| site(&text(|to| view.Source(to))))
                        .unwrap_or_default();
                    let deferral = args.GetDeferral()?;
                    let pending = Pending::Download(args.clone(), deferral.clone());

                    if !ask(&app_, &id_, pending, "download", origin, file) {
                        args.SetCancel(true)?;
                        deferral.Complete()?;
                    }

                    Ok(())
                })),
                &raw mut token,
            )?;
        }

        if let Ok(view) = view.cast::<ICoreWebView2_14>() {
            let (app_, id_) = own();

            view.add_ServerCertificateErrorDetected(
                &ServerCertificateErrorDetectedEventHandler::create(Box::new(move |_, args| {
                    // it is not shown, and there is no way to go on: the pane says why.
                    // What the page is told next is that it was cancelled, and by nobody
                    tell(&app_, &id_, |state| state.error = Some("certificate".into()));
                    args.map_or(Ok(()), |args| {
                        args.SetAction(COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL)
                    })
                })),
                &raw mut token,
            )?;
        }

        if let Ok(view) = view.cast::<ICoreWebView2_18>() {
            view.add_LaunchingExternalUriScheme(
                &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut is_asked = Default::default();
                    let url = text(|to| args.Uri(to));

                    args.IsUserInitiated(&raw mut is_asked)?;
                    // a page starts no program of this computer: only a mail, if asked to
                    args.SetCancel(true)?;
                    if is_asked.as_bool() && url.to_ascii_lowercase().starts_with("mailto:") {
                        let _ = crate::commands::open_external(url);
                    }

                    Ok(())
                })),
                &raw mut token,
            )?;
        }

        if let Ok(view) = view.cast::<ICoreWebView2_15>() {
            let (app_, id_) = own();

            view.add_FaviconChanged(
                &FaviconChangedEventHandler::create(Box::new(move |view, _| {
                    let Some(view) = view.and_then(|view| view.cast::<ICoreWebView2_15>().ok()) else {
                        return Ok(());
                    };

                    if text(|to| view.FaviconUri(to)).is_empty() {
                        tell(&app_, &id_, |state| state.icon = String::new());

                        return Ok(());
                    }

                    let (app, id) = (app_.clone(), id_.clone());

                    view.GetFavicon(
                        COREWEBVIEW2_FAVICON_IMAGE_FORMAT_PNG,
                        &GetFaviconCompletedHandler::create(Box::new(move |result, stream| {
                            let icon = stream
                                .filter(|_| result.is_ok())
                                .and_then(|stream| picture(&stream, 64 * 1024))
                                .unwrap_or_default();

                            tell(&app, &id, |state| state.icon = icon);

                            Ok(())
                        })),
                    )
                })),
                &raw mut token,
            )?;
        }

        let (app_, id_) = own();
        controller.add_ZoomFactorChanged(
            &ZoomFactorChangedEventHandler::create(Box::new(move |controller, _| {
                let Some(controller) = controller else { return Ok(()) };
                let mut zoom = 1.0;

                controller.ZoomFactor(&raw mut zoom)?;
                tell(&app_, &id_, |state| state.zoom = zoom);

                Ok(())
            })),
            &raw mut token,
        )?;

        let (app_, id_) = own();
        controller.add_GotFocus(
            &FocusChangedEventHandler::create(Box::new(move |_, _| {
                emit(&app_, &id_, FOCUS_EVENT, serde_json::Value::Null);

                Ok(())
            })),
            &raw mut token,
        )?;

        let (app_, id_) = own();
        controller.add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                let mut code = 0;

                args.KeyEventKind(&raw mut kind)?;
                args.VirtualKey(&raw mut code)?;
                if !matches!(
                    kind,
                    COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN | COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN
                ) {
                    return Ok(());
                }

                let key = Key { code, ctrl: is_down(0x11), shift: is_down(0x10), alt: is_down(0x12) };

                if with(|browser| browser.keys.contains(&key)) {
                    args.SetHandled(true)?;
                    // what it does is drawn by the app: the keyboard goes with it
                    if let Some(host) = with(|browser| browser.pages.get(&id_).map(|page| page.host)) {
                        windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus(
                            GetParent(host).unwrap_or_default().0,
                        );
                    }
                    emit(
                        &app_,
                        &id_,
                        KEY_EVENT,
                        serde_json::to_value(key).unwrap_or_default(),
                    );
                }

                Ok(())
            })),
            &raw mut token,
        )
    }

    fn is_down(key: i32) -> bool {
        // SAFETY: it only reads the state of a key
        unsafe { windows_sys::Win32::UI::Input::KeyboardAndMouse::GetKeyState(key) < 0 }
    }

    /// What a stream holds, as the address of a picture.
    fn picture(stream: &IStream, most: usize) -> Option<String> {
        // SAFETY: the buffer is as long as it is said to be
        unsafe {
            let mut about = STATSTG::default();

            stream.Stat(&raw mut about, STATFLAG_NONAME).ok()?;
            stream.Seek(0, STREAM_SEEK_SET, None).ok()?;

            let length = usize::try_from(about.cbSize).ok()?;

            if length == 0 || length > most {
                return None;
            }

            let mut bytes = vec![0u8; length];
            let mut read = 0;

            stream
                .Read(bytes.as_mut_ptr().cast(), u32::try_from(length).ok()?, Some(&raw mut read))
                .ok()
                .ok()?;
            bytes.truncate(read as usize);

            Some(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
        }
    }

    pub fn go(id: &str, url: &str) -> CommandResult<()> {
        let Some((_, view)) = view_of(id) else {
            // still being made: it starts there
            with(|browser| {
                if let Some(page) = browser.pages.get_mut(id) {
                    page.first = url.to_string();
                }
            });

            return Ok(());
        };
        let url = CoTaskMemPWSTR::from(url);

        // SAFETY: the text lives until the call returns
        unsafe { view.Navigate(*url.as_ref().as_pcwstr()) }.map_err(failed)
    }

    pub fn place(id: &str, place: Option<super::Place>) -> CommandResult<()> {
        let known = with(|browser| {
            let page = browser.pages.get_mut(id)?;

            page.place = place;

            Some((page.host, page.controller.clone()))
        });
        let Some((host, controller)) = known else { return Ok(()) };
        let place = place.filter(|place| place.width > 0 && place.height > 0);

        // SAFETY: the host and the view are of this thread
        unsafe {
            let Some(place) = place else {
                let _ = ShowWindow(host, SW_HIDE);

                // what is not seen draws nothing, and its timers slow down
                return controller
                    .map_or(Ok(()), |controller| controller.SetIsVisible(false))
                    .map_err(failed);
            };

            SetWindowPos(
                host,
                Some(HWND_TOP),
                place.x,
                place.y,
                place.width,
                place.height,
                SWP_NOACTIVATE,
            )
            .map_err(failed)?;

            if let Some(controller) = controller {
                controller
                    .SetBounds(RECT { left: 0, top: 0, right: place.width, bottom: place.height })
                    .and_then(|()| controller.SetIsVisible(true))
                    .map_err(failed)?;
            }

            let _ = ShowWindow(host, SW_SHOWNA);
        }

        Ok(())
    }

    pub fn act(id: &str, action: Action) -> CommandResult<()> {
        let Some((controller, view)) = view_of(id) else { return Ok(()) };

        // SAFETY: the view is of this thread
        unsafe {
            match action {
                Action::Back => view.GoBack(),
                Action::Forward => view.GoForward(),
                Action::Reload => view.Reload(),
                Action::Stop => view.Stop(),
                Action::Tools => view.OpenDevToolsWindow(),
                Action::Focus => controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC),
                Action::Find => {
                    let _ = controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);

                    find(&view)
                }
            }
        }
        .map_err(failed)
    }

    /// Opens the box of the browser that finds a text in a page.
    unsafe fn find(view: &ICoreWebView2) -> Done<()> {
        let environment = with(|browser| browser.environment.clone());
        let (Some(environment), Ok(view)) = (
            environment.and_then(|one| one.cast::<ICoreWebView2Environment15>().ok()),
            view.cast::<ICoreWebView2_28>(),
        ) else {
            return Ok(());
        };
        let options = environment.CreateFindOptions()?;

        view.Find()?.Start(&options, &FindStartCompletedHandler::create(Box::new(|_| Ok(()))))
    }

    pub fn zoom(id: &str, zoom: f64) -> CommandResult<()> {
        let Some((controller, _)) = view_of(id) else { return Ok(()) };

        // SAFETY: the view is of this thread
        unsafe { controller.SetZoomFactor(zoom) }.map_err(failed)
    }

    pub fn shot(id: &str, tell: Sender<Option<String>>) -> CommandResult<()> {
        let Some((_, view)) = view_of(id) else {
            let _ = tell.send(None);

            return Ok(());
        };

        // SAFETY: the stream is held by the handler until it is written
        unsafe {
            let stream = SHCreateMemStream(None)
                .ok_or_else(|| other("there is no memory for the picture"))?;
            let held = stream.clone();

            view.CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &CapturePreviewCompletedHandler::create(Box::new(move |result| {
                    let _ = tell.send(result.ok().and_then(|()| picture(&held, 48 * 1024 * 1024)));

                    Ok(())
                })),
            )
        }
        .map_err(failed)
    }

    pub fn answer(id: &str, ask: u32, is_allowed: bool) -> CommandResult<()> {
        let pending = with(|browser| browser.pages.get_mut(id)?.asks.remove(&ask));

        // SAFETY: what was kept is of this thread, and is answered once
        unsafe {
            match pending {
                Some(Pending::Permission(args, deferral)) => args
                    .SetState(if is_allowed {
                        COREWEBVIEW2_PERMISSION_STATE_ALLOW
                    } else {
                        COREWEBVIEW2_PERMISSION_STATE_DENY
                    })
                    .and_then(|()| deferral.Complete()),
                Some(Pending::Download(args, deferral)) => args
                    .SetCancel(!is_allowed)
                    .and_then(|()| deferral.Complete()),
                None => Ok(()),
            }
        }
        .map_err(failed)
    }

    pub fn keep_keys(keys: Vec<Key>) -> CommandResult<()> {
        with(|browser| browser.keys = keys.into_iter().take(500).collect());

        Ok(())
    }

    fn let_go(page: Page) {
        // SAFETY: both are of this thread, and nobody else has them
        unsafe {
            for (_, pending) in page.asks {
                let _ = match pending {
                    Pending::Permission(args, deferral) => args
                        .SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)
                        .and_then(|()| deferral.Complete()),
                    Pending::Download(args, deferral) => {
                        args.SetCancel(true).and_then(|()| deferral.Complete())
                    }
                };
            }
            if let Some(controller) = page.controller {
                let _ = controller.Close();
            }

            let _ = DestroyWindow(page.host);
        }
    }

    pub fn close(id: &str, window: &str) -> CommandResult<()> {
        let page = with(|browser| {
            let is_here = browser.pages.get(id).is_some_and(|page| page.window == window);

            is_here.then(|| browser.pages.remove(id)).flatten()
        });

        if let Some(page) = page {
            let_go(page);
        }

        Ok(())
    }

    pub fn clear(app: &AppHandle, tell: Sender<bool>) -> CommandResult<()> {
        // the data is reached through a page: one is made, that is never seen, if there is none
        if let Some(view) = with(|browser| {
            browser.pages.values().find_map(|page| page.controller.clone())
        }) {
            // SAFETY: the view is of this thread
            unsafe { clear_with(&view, tell, false) };

            return Ok(());
        }

        with_environment(app, move |_, environment| {
            let Some(environment) = environment else {
                let _ = tell.send(false);

                return;
            };
            let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(
                move |_, controller| {
                    match controller {
                        // SAFETY: as above
                        Some(controller) => unsafe { clear_with(&controller, tell, true) },
                        None => drop(tell.send(false)),
                    }

                    Ok(())
                },
            ));

            // SAFETY: a parent that takes no part in the screen (`HWND_MESSAGE`)
            let _ = unsafe { environment.CreateCoreWebView2Controller(HWND(-3isize as *mut _), &handler) };
        });

        Ok(())
    }

    unsafe fn clear_with(controller: &ICoreWebView2Controller, tell: Sender<bool>, is_own: bool) {
        let own = controller.clone();
        let failed = tell.clone();
        let run = || -> Done<()> {
            let profile = controller
                .CoreWebView2()?
                .cast::<ICoreWebView2_13>()?
                .Profile()?
                .cast::<ICoreWebView2Profile2>()?;

            profile.ClearBrowsingDataAll(&ClearBrowsingDataCompletedHandler::create(Box::new(
                move |result| {
                    let _ = tell.send(result.is_ok());

                    if is_own {
                        let _ = own.Close();
                    }

                    Ok(())
                },
            )))
        };

        if run().is_err() {
            let _ = failed.send(false);
        }
    }

    fn controllers_in(label: &str) -> Vec<ICoreWebView2Controller> {
        with(|browser| {
            browser
                .pages
                .values()
                .filter(|page| page.window == label)
                .filter_map(|page| page.controller.clone())
                .collect()
        })
    }

    pub fn window_moved(label: &str) {
        for controller in controllers_in(label) {
            // SAFETY: the view is of this thread
            let _ = unsafe { controller.NotifyParentWindowPositionChanged() };
        }
    }

    pub fn window_closed(label: &str) {
        let gone: Vec<Page> = with(|browser| {
            let ids: Vec<String> = browser
                .pages
                .iter()
                .filter(|(_, page)| page.window == label)
                .map(|(id, _)| id.clone())
                .collect();

            ids.iter().filter_map(|id| browser.pages.remove(id)).collect()
        });

        for page in gone {
            let_go(page);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_addresses_of_the_web_are_gone_to() {
        for url in ["http://localhost:3000/a", "https://example.com", " https://example.com/a?b#c "] {
            assert!(web_url(url).is_some(), "{url}");
        }
        for url in [
            "", "example.com", "file:///C:/Windows/win.ini", "javascript:alert(1)", "data:text/html,a",
            "mailto:a@b.cl", "edge://settings", "tauri://localhost", "ipc://localhost", "http://",
            "view-source:https://a.cl", "ms-settings:",
        ] {
            assert!(web_url(url).is_none(), "{url}");
            assert!(!may_go(url), "{url}");
        }

        assert!(may_go("about:blank") && may_go("blob:https://a.cl/1"));
        assert!(!may_go("about:flags") && !may_go("blob:null/1"));
    }

    #[test]
    fn the_person_is_told_the_site_and_not_the_whole_address() {
        assert_eq!(site("https://a.cl:8443/b?token=1"), "https://a.cl:8443");
        assert_eq!(site("https://name:pass@a.cl/b"), "https://a.cl");
        assert_eq!(site("about:blank"), "");
    }
}
