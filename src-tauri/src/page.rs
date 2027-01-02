//! The HTML files a person opens, served to the frame they are shown in.
//!
//! A page is served as it is in its file, whole, with what is beside it (its styles, its
//! scripts, its pictures) under an address of its own. Its scripts run, and that is all
//! they can do: the page has an origin nobody shares, its policy lets it bring nothing from
//! another machine, no other file can be read by it, and the commands of the app are not
//! for it. What it may be given is what is inside the folder it is shown from, with
//! nothing private in the way.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use parking_lot::{Condvar, Mutex};
use serde::Serialize;
use tauri::State;

use crate::{files, git, panel, tools, AppState};

use crate::error::CommandResult;

/// The scheme pages are served under.
pub const SCHEME: &str = "vektora-page";

/// What goes at the start of every page: it tells the app where the page is.
const BRIDGE: &str = include_str!("page.bridge.js");
/// Where the bridge takes what the pages before it kept.
const STORE_MARK: &str = "__VEKTORA_STORE__";

/// The largest file that is served.
const FILE_BYTES: u64 = 128 * 1024 * 1024;
/// The most that is held of what pages keep.
const STORE_BYTES: usize = 256 * 1024;
/// How many files are read at once: a page may ask for as many as it likes.
const READS: usize = 8;

/// What runs at the start of every frame of a window, whatever is in it. No policy of a
/// page keeps it from talking to another machine this way, and a frame with no address of
/// its own (`srcdoc`) does not go through what serves the pages.
pub const FRAME_GUARD: &str = "if (window !== window.top) for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) { try { Object.defineProperty(window, name, { configurable: false, value: undefined, writable: false }); } catch { delete window[name]; } }";

/// A page that is on show.
#[derive(Default)]
struct Shown {
    /// The folder it is served from, with its links followed.
    root: PathBuf,
    /// The files that may bring things from other machines, each with the version it was
    /// allowed for: once it is another one, it may not.
    online: HashMap<PathBuf, String>,
    /// A text that is served in place of a file: what the person has not saved.
    draft: Option<(PathBuf, String)>,
    /// What its pages kept in the browser.
    store: BTreeMap<String, String>,
}

/// The pages on show, each under a key nobody else knows.
#[derive(Default)]
pub struct PageManager {
    shown: Mutex<HashMap<String, Shown>>,
    reads: Reads,
}

/// How many files are being read.
#[derive(Default)]
struct Reads {
    now: Mutex<usize>,
    freed: Condvar,
}

/// The place of who reads a file, free again once it is dropped.
struct Reading<'a>(&'a Reads);

impl Reads {
    /// Waits for its turn to read.
    fn turn(&self) -> Reading<'_> {
        let mut now = self.now.lock();

        while *now >= READS {
            self.freed.wait(&mut now);
        }
        *now += 1;

        Reading(self)
    }
}

impl Drop for Reading<'_> {
    fn drop(&mut self) {
        *self.0.now.lock() -= 1;
        self.0.freed.notify_one();
    }
}

/// A page, for who shows it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPage {
    pub key: String,
    /// The folder it is served from.
    pub root: String,
    /// What the frame loads.
    pub url: String,
    /// What the addresses of its folder start with.
    pub base: String,
    /// The policy its frame holds everything it loads to: what does not come with one as
    /// strict is not shown, a server on this machine among it.
    pub policy: String,
    /// The same, for when one of its pages may use the network.
    pub online_policy: String,
}

/// What is answered to a frame.
#[derive(Debug, PartialEq, Eq)]
pub struct Answer {
    pub status: u16,
    pub body: Vec<u8>,
    pub headers: Vec<(&'static str, String)>,
}

fn is_html(path: &Path) -> bool {
    path.extension().is_some_and(|extension| {
        extension.eq_ignore_ascii_case("html") || extension.eq_ignore_ascii_case("htm")
    })
}

/// Whether a part of a path is one that is not served. A page may be about credentials:
/// what tells a file with secrets by the start of its name does not hold for it.
fn is_refused(path: &Path) -> bool {
    let name = |part: Component<'_>| part.as_os_str().to_string_lossy().into_owned();
    let parts: Vec<String> = path.components().map(name).collect();
    let Some((file, folders)) = parts.split_last() else {
        return false;
    };

    folders.iter().any(|part| tools::is_private(part))
        || if is_html(path) {
            file.to_ascii_lowercase().starts_with(".env")
        } else {
            tools::is_private(file)
        }
}

/// Where a path of an address is, when it is inside of the folder once its links are
/// followed and nothing private is in the way.
fn inside(root: &Path, path: &str) -> Option<PathBuf> {
    let asked = Path::new(path);
    let is_plain = asked
        .components()
        .all(|part| matches!(part, Component::Normal(_) | Component::CurDir));

    // a name with : is another stream of the file, or another disk
    if !is_plain || path.contains(':') || path.contains('\\') || path.contains('\0') {
        return None;
    }

    let found = root.join(asked).canonicalize().ok()?;
    let rest = found.strip_prefix(root).ok()?;

    (!is_refused(asked) && !is_refused(rest)).then_some(found)
}

/// A path as the parts of an address.
fn encoded(path: &Path) -> String {
    use std::fmt::Write;

    let mut address = String::new();

    for part in path.components() {
        if !address.is_empty() {
            address.push('/');
        }
        for byte in part.as_os_str().to_string_lossy().bytes() {
            if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
                address.push(byte as char);
            } else {
                let _ = write!(address, "%{byte:02X}");
            }
        }
    }

    address
}

fn base_of(key: &str) -> String {
    if cfg!(any(windows, target_os = "android")) {
        format!("http://{SCHEME}.localhost/{key}/")
    } else {
        format!("{SCHEME}://localhost/{key}/")
    }
}

/// What a page may do. The policy goes with every answer, whatever the page says of
/// itself: its own can only take from it.
fn policy(is_online: bool) -> String {
    let web = if is_online { " https:" } else { "" };

    [
        "default-src 'none'".to_string(),
        format!("script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:{web}"),
        format!("style-src 'self' 'unsafe-inline' data: blob:{web}"),
        format!("img-src 'self' data: blob:{web}"),
        format!("font-src 'self' data: blob:{web}"),
        format!("media-src 'self' data: blob:{web}"),
        format!("connect-src data: blob:{web}"),
        "worker-src data: blob:".to_string(),
        format!("frame-src 'self' data: blob:{web}"),
        "object-src 'none'".to_string(),
        "base-uri 'self'".to_string(),
        "form-action 'none'".to_string(),
        "webrtc 'block'".to_string(),
        "sandbox allow-scripts allow-forms allow-downloads".to_string(),
    ]
    .join("; ")
}

/// Where the bridge goes: after what says how the page is to be read, so that it still is.
pub(crate) fn start_of(html: &[u8]) -> usize {
    let mut at = if html.starts_with(&[0xEF, 0xBB, 0xBF]) {
        3
    } else {
        0
    };

    loop {
        while html.get(at).is_some_and(u8::is_ascii_whitespace) {
            at += 1;
        }

        let rest = &html[at..];

        if rest.starts_with(b"<!--") {
            match rest.windows(3).position(|end| end == b"-->") {
                Some(end) => at += end + 3,
                None => return at,
            }
        } else if rest.len() > 9 && rest[..9].eq_ignore_ascii_case(b"<!doctype") {
            return rest
                .iter()
                .position(|byte| *byte == b'>')
                .map_or(at, |end| at + end + 1);
        } else {
            return at;
        }
    }
}

/// How a page is written, when it is not UTF-8: what it says at its start. The bridge
/// would push that out of where a browser looks for it, so it is told apart.
fn charset(html: &[u8]) -> String {
    if std::str::from_utf8(html).is_ok() {
        return "utf-8".into();
    }

    let start = String::from_utf8_lossy(&html[..html.len().min(2048)]).to_ascii_lowercase();
    let named: String = start
        .split_once("charset=")
        .map(|(_, after)| {
            after
                .trim_start_matches(['"', '\''])
                .chars()
                .take_while(|letter| letter.is_ascii_alphanumeric() || "-_".contains(*letter))
                .take(32)
                .collect()
        })
        .unwrap_or_default();

    if named.is_empty() {
        "windows-1252".into()
    } else {
        named
    }
}

/// A page with the bridge at its start.
fn bridged(html: &[u8], store: &BTreeMap<String, String>) -> Vec<u8> {
    let kept = serde_json::to_string(store)
        .unwrap_or_else(|_| "{}".into())
        // it goes inside of a script: nothing in it ends it
        .replace('<', "\\u003c")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    let script = format!("<script>{}</script>", BRIDGE.replacen(STORE_MARK, &kept, 1));
    let at = start_of(html);
    let mut page = Vec::with_capacity(html.len() + script.len());

    page.extend_from_slice(&html[..at]);
    page.extend_from_slice(script.as_bytes());
    page.extend_from_slice(&html[at..]);

    page
}

fn mime(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();

    match extension.as_str() {
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "mp3" => "audio/mpeg",
        "mp4" => "video/mp4",
        "ogg" => "audio/ogg",
        "otf" => "font/otf",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        "wav" => "audio/wav",
        "webm" => "video/webm",
        "xml" => "text/xml; charset=utf-8",
        _ => panel::mime(path),
    }
}

/// What a browser only takes from another origin when it is told that it may: scripts that
/// are modules, and fonts. To run one is not to read it.
fn is_lent(path: &Path, wanted: Option<&str>) -> bool {
    let is_kind = path.extension().is_some_and(|extension| {
        ["js", "mjs", "css", "woff", "woff2", "ttf", "otf"]
            .iter()
            .any(|known| extension.eq_ignore_ascii_case(known))
    });

    // not every web view says what for; its policy keeps a page from reading any of them
    is_kind && wanted.is_none_or(|wanted| matches!(wanted, "script" | "style" | "font"))
}

/// What tells a version of a file: when it was written, and its length.
fn stamp(path: &Path) -> Option<String> {
    let metadata = fs::metadata(path).ok()?;
    let written = metadata
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis();

    Some(format!("{written}-{}", metadata.len()))
}

impl PageManager {
    /// Starts serving a page: its folder, or the repository it is in when it is given.
    pub fn open(&self, file: &Path, repository: Option<&Path>) -> Result<OpenPage, crate::error::AppError> {
        let missing = |_| format!("{} is not there", file.display());
        let page = file.canonicalize().map_err(missing)?;
        let root = repository
            .and_then(|root| root.canonicalize().ok())
            .filter(|root| page.starts_with(root))
            .or_else(|| page.parent().map(Path::to_path_buf))
            .ok_or(crate::error::AppError::new("pages.no_folder", "a page is in a folder"))?;
        let rest = page
            .strip_prefix(&root)
            .map_err(|_| crate::error::AppError::new("pages.no_folder", "a page is in a folder"))?;

        if !page.is_file() || !is_html(&page) || is_refused(rest) {
            return Err(crate::error::AppError::new(
                "pages.not_page",
                format!("{} is not a page", file.display()),
            )
            .with("name", file.display().to_string()));
        }

        let key = crate::requests::word().ok_or_else(|| {
            crate::error::AppError::from("the system gave nothing to make a key with")
        })?;
        let base = base_of(&key);
        let url = format!("{base}{}", encoded(rest));
        let shown = root
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .replace('\\', "/");

        self.shown.lock().insert(
            key.clone(),
            Shown {
                root,
                ..Shown::default()
            },
        );

        Ok(OpenPage {
            key,
            root: shown,
            url,
            base,
            policy: policy(false),
            online_policy: policy(true),
        })
    }

    pub fn close(&self, key: &str) {
        self.shown.lock().remove(key);
    }

    /// Lets a file bring things from other machines, as it is now, or not any more. Gives
    /// what tells the version it was allowed for.
    pub fn set_online(&self, key: &str, path: &str, is_online: bool) -> Option<String> {
        let root = self.shown.lock().get(key)?.root.clone();
        let file = inside(&root, path)?;
        let version = stamp(&file).filter(|_| is_online);
        let mut pages = self.shown.lock();
        let online = &mut pages.get_mut(key)?.online;

        match &version {
            Some(version) => online.insert(file, version.clone()),
            None => online.remove(&file),
        };

        version
    }

    /// Serves a text in place of a file; the file again, with none.
    pub fn set_draft(&self, key: &str, path: &str, text: Option<String>) {
        if let Some(shown) = self.shown.lock().get_mut(key) {
            shown.draft = text.and_then(|text| Some((inside(&shown.root, path)?, text)));
        }
    }

    /// Holds what the pages of a frame keep, for the next one of them.
    pub fn set_store(&self, key: &str, store: BTreeMap<String, String>) {
        let size: usize = store
            .iter()
            .map(|(name, value)| name.len() + value.len())
            .sum();

        if let Some(shown) = self.shown.lock().get_mut(key) {
            if size <= STORE_BYTES {
                shown.store = store;
            }
        }
    }

    /// What tells the version of a file of a page, for who loads it again when it changes.
    pub fn stamp(&self, key: &str, path: &str) -> Option<String> {
        let root = self.shown.lock().get(key)?.root.clone();

        stamp(&inside(&root, path)?)
    }

    /// What a frame gets for an address (`/<key>/<path>`). `wanted` is what the browser
    /// says it wants it for.
    pub fn answer(&self, address: &str, wanted: Option<&str>) -> Answer {
        let refused = Answer {
            status: 404,
            body: Vec::new(),
            headers: Vec::new(),
        };
        let decoded = panel::percent_decode(address);
        let Some((key, path)) = decoded.trim_start_matches('/').split_once('/') else {
            return refused;
        };
        let Some((root, online, draft, store)) = self.shown.lock().get(key).map(|shown| {
            (
                shown.root.clone(),
                shown.online.clone(),
                shown.draft.clone(),
                shown.store.clone(),
            )
        }) else {
            return refused;
        };
        let page = |status: u16, html: &[u8], is_online: bool| Answer {
            status,
            body: bridged(html, &store),
            headers: vec![
                (
                    "Content-Type",
                    format!("text/html; charset={}", charset(html)),
                ),
                ("Content-Security-Policy", policy(is_online)),
            ],
        };
        let missing = || page(404, b"<!doctype html><title></title><script>parent.postMessage({vektoraPage:1,type:'missing'},'*')</script>", false);
        let Some(found) = inside(&root, path) else {
            return missing();
        };

        if found.is_dir() {
            // what a folder shows is its index; from its own address, or its links would
            // be of the folder over it
            return if found.join("index.html").is_file() {
                page(200, b"<!doctype html><title></title><script>location.replace(location.pathname.replace(/\\/*$/,'/index.html')+location.hash)</script>", false)
            } else {
                missing()
            };
        }

        if fs::metadata(&found).map_or(true, |metadata| metadata.len() > FILE_BYTES) {
            return missing();
        }

        // looked at before it is read: what is written meanwhile is not what was allowed
        let is_online = online
            .get(&found)
            .is_some_and(|allowed| stamp(&found).as_ref() == Some(allowed));
        let _turn = self.reads.turn();
        let body = match draft {
            Some((of, text)) if of == found => text.into_bytes(),
            _ => match fs::read(&found) {
                Ok(body) => body,
                Err(_) => return missing(),
            },
        };

        if is_html(&found) {
            return page(200, &body, is_online);
        }

        let mut headers = vec![
            ("Content-Type", mime(&found).to_string()),
            ("Content-Security-Policy", policy(false)),
            ("X-Content-Type-Options", "nosniff".to_string()),
        ];

        if is_lent(&found, wanted) {
            headers.push(("Access-Control-Allow-Origin", "*".to_string()));
        }

        Answer {
            status: 200,
            body,
            headers,
        }
    }
}

/// Starts serving an HTML file to a frame.
#[tauri::command(async)]
pub fn page_open(state: State<'_, AppState>, path: String) -> CommandResult<OpenPage> {
    let file = Path::new(&path);

    if git::is_network(file) {
        return Err(crate::error::AppError::new(
            "files.network",
            format!("{path} is on another machine"),
        )
        .with("name", path.to_string()));
    }

    let root = file.parent().and_then(git::root);

    state.pages.open(file, root.as_deref())}

#[tauri::command(async)]
pub fn page_close(state: State<'_, AppState>, key: String) {
    state.pages.close(&key);
}

#[tauri::command(async)]
pub fn page_online(
    state: State<'_, AppState>,
    key: String,
    path: String,
    is_online: bool,
) -> Option<String> {
    state.pages.set_online(&key, &path, is_online)
}

#[tauri::command(async)]
pub fn page_draft(state: State<'_, AppState>, key: String, path: String, text: Option<String>) {
    state.pages.set_draft(&key, &path, text);
}

#[tauri::command(async)]
pub fn page_store(state: State<'_, AppState>, key: String, store: BTreeMap<String, String>) {
    state.pages.set_store(&key, store);
}

#[tauri::command(async)]
pub fn page_stamp(state: State<'_, AppState>, key: String, path: String) -> Option<String> {
    state.pages.stamp(&key, &path)
}

/// Opens an HTML file in the browser of the person.
#[tauri::command(async)]
pub fn page_browse(path: String) -> CommandResult<()> {
    let file = Path::new(&path);

    if !is_html(file) {
        return Err(crate::error::AppError::new(
            "pages.not_page",
            format!("{path} is not a page"),
        )
        .with("name", path.to_string()));
    }

    files::launch(file)}

#[cfg(test)]
mod tests {
    use super::*;

    fn site() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let write = |path: &str, text: &str| {
            let path = dir.path().join(path);

            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        };

        write(
            "docs/index.html",
            "<!doctype html>\n<html lang=\"es\"><body>Hola</body></html>",
        );
        write("docs/a b/uno #1.html", "<p>uno</p>");
        write("docs/app.js", "export default 1;");
        write("docs/data.json", "{}");
        write(".git/config", "secret");
        write(".env", "TOKEN=1");
        write("keys/server.pem", "secret");
        write("credentials.html", "<p>how they work</p>");

        dir
    }

    fn path_of<'a>(page: &'a OpenPage, url: &'a str) -> String {
        url.replacen(&page.base, &format!("/{}/", page.key), 1)
    }

    fn header<'a>(answer: &'a Answer, name: &str) -> Option<&'a str> {
        answer
            .headers
            .iter()
            .find(|(known, _)| *known == name)
            .map(|(_, value)| value.as_str())
    }

    #[test]
    fn a_page_is_served_whole_with_the_bridge_at_its_start() {
        let pages = PageManager::default();
        let dir = site();
        let page = pages
            .open(&dir.path().join("docs/index.html"), Some(dir.path()))
            .unwrap();
        let answer = pages.answer(&path_of(&page, &page.url), None);
        let text = String::from_utf8(answer.body.clone()).unwrap();

        assert_eq!(answer.status, 200);
        // how it is read does not change: what says it goes on being first
        assert!(text.starts_with("<!doctype html><script>"), "{text:.60}");
        assert!(text.ends_with("<html lang=\"es\"><body>Hola</body></html>"));
        assert!(!text.contains(STORE_MARK));
        assert_eq!(
            header(&answer, "Content-Type"),
            Some("text/html; charset=utf-8")
        );

        let policy = header(&answer, "Content-Security-Policy").unwrap();

        assert!(policy.contains("connect-src data: blob:;"), "{policy}");
        assert!(policy.contains("sandbox allow-scripts"));
        assert!(!policy.contains("allow-same-origin"));
        assert!(!policy.contains("https:"));

        assert_eq!(page.policy, policy);

        pages.close(&page.key);

        assert_eq!(pages.answer(&path_of(&page, &page.url), None).status, 404);
    }

    #[test]
    fn the_network_is_for_the_file_it_was_allowed_for_and_as_it_was() {
        let pages = PageManager::default();
        let dir = site();
        let file = dir.path().join("docs/index.html");
        let page = pages.open(&file, Some(dir.path())).unwrap();
        let is_online = |path: &str| {
            let answer = pages.answer(&format!("/{}/{path}", page.key), None);
            let policy = header(&answer, "Content-Security-Policy").unwrap();

            assert!(policy == page.policy || policy == page.online_policy);
            policy.contains("connect-src data: blob: https:")
        };

        let version = pages.set_online(&page.key, "docs/index.html", true);

        assert_eq!(version, pages.stamp(&page.key, "docs/index.html"));
        assert!(is_online("docs/index.html"));
        // no other one of its folder gets it with it
        assert!(!is_online("credentials.html"));
        assert!(!is_online("docs/app.js"));

        // nor what is written later in the same file
        fs::write(&file, "<p>another text, of who knows whom</p>").unwrap();
        assert!(!is_online("docs/index.html"));

        assert!(pages.set_online(&page.key, "docs/index.html", true).is_some());
        assert!(is_online("docs/index.html"));
        assert_eq!(pages.set_online(&page.key, "docs/index.html", false), None);
        assert!(!is_online("docs/index.html"));
        assert_eq!(pages.set_online(&page.key, "../out.html", true), None);
    }

    #[test]
    fn a_name_with_signs_has_its_address() {
        let pages = PageManager::default();
        let dir = site();
        let page = pages
            .open(&dir.path().join("docs/a b/uno #1.html"), Some(dir.path()))
            .unwrap();

        assert!(
            page.url.ends_with("/docs/a%20b/uno%20%231.html"),
            "{}",
            page.url
        );
        assert_eq!(pages.answer(&path_of(&page, &page.url), None).status, 200);
        // and the folder of a page is served when it is in no repository
        let alone = pages
            .open(&dir.path().join("docs/index.html"), None)
            .unwrap();

        assert!(alone.root.ends_with("/docs"), "{}", alone.root);
    }

    #[test]
    fn nothing_private_nor_outside_is_served() {
        let pages = PageManager::default();
        let dir = site();
        let page = pages
            .open(&dir.path().join("docs/index.html"), Some(dir.path()))
            .unwrap();
        let status = |path: &str| pages.answer(&format!("/{}/{path}", page.key), None).status;

        fs::write(
            dir.path().parent().unwrap().join("vektora-page-out.html"),
            "x",
        )
        .unwrap();

        for path in [
            ".git/config",
            ".env",
            "%2eenv",
            "keys/server.pem",
            "../vektora-page-out.html",
            "docs/../../vektora-page-out.html",
            "%2e%2e/vektora-page-out.html",
            "..%5cvektora-page-out.html",
            "docs/index.html::$DATA",
            "C:/Windows/win.ini",
            "/etc/passwd",
            "docs/none.html",
        ] {
            assert_eq!(status(path), 404, "{path}");
        }

        assert_eq!(status("credentials.html"), 200);
        assert_eq!(status("docs/app.js"), 200);
        assert_eq!(
            pages.answer("/otherkey/docs/index.html", None).status,
            404
        );
        assert!(pages.open(&dir.path().join("docs/app.js"), None).is_err());
        assert!(pages.open(&dir.path().join("docs/no.html"), None).is_err());
        let _ = fs::remove_file(dir.path().parent().unwrap().join("vektora-page-out.html"));
    }

    #[test]
    fn a_script_is_lent_to_be_run_and_nothing_to_be_read() {
        let pages = PageManager::default();
        let dir = site();
        let page = pages
            .open(&dir.path().join("docs/index.html"), Some(dir.path()))
            .unwrap();
        let lent = |path: &str, wanted: Option<&str>| {
            header(
                &pages.answer(&format!("/{}/{path}", page.key), wanted),
                "Access-Control-Allow-Origin",
            )
            .is_some()
        };

        assert!(lent("docs/app.js", Some("script")));
        assert!(!lent("docs/app.js", Some("empty")));
        // one that does not say what for gets no more than a script to run
        assert!(lent("docs/app.js", None));
        assert!(!lent("docs/data.json", None));
        assert!(!lent("docs/index.html", None));
        assert!(!lent("docs/data.json", Some("script")));
        assert!(!lent("docs/index.html", Some("iframe")));
    }

    #[test]
    fn a_draft_is_served_in_place_of_its_file_and_what_pages_keep_is_given_back() {
        let pages = PageManager::default();
        let dir = site();
        let page = pages
            .open(&dir.path().join("docs/index.html"), Some(dir.path()))
            .unwrap();
        let text = || {
            String::from_utf8(pages.answer(&path_of(&page, &page.url), None).body).unwrap()
        };

        pages.set_draft(&page.key, "docs/index.html", Some("<p>nuevo</p>".into()));
        assert!(text().ends_with("<p>nuevo</p>"));
        pages.set_draft(&page.key, "docs/index.html", None);
        assert!(text().contains("Hola"));

        pages.set_store(
            &page.key,
            BTreeMap::from([("tema".into(), "</script><b>".into())]),
        );
        assert!(text().contains(r#"{"tema":"\u003c/script>\u003cb>"}"#));
        assert_eq!(text().matches("</script>").count(), 1);
        // too much of it is not held
        pages.set_store(
            &page.key,
            BTreeMap::from([("a".into(), "x".repeat(STORE_BYTES))]),
        );
        assert!(text().contains("tema"));

        let before = pages.stamp(&page.key, "docs/index.html").unwrap();

        fs::write(dir.path().join("docs/index.html"), "otro largo").unwrap();
        assert_ne!(
            pages.stamp(&page.key, "docs/index.html").unwrap(),
            before
        );
        assert_eq!(pages.stamp(&page.key, ".env"), None);
    }

    #[test]
    fn a_page_that_is_not_utf8_says_how_it_is_written() {
        assert_eq!(charset("<p>año</p>".as_bytes()), "utf-8");
        assert_eq!(
            charset(b"<meta charset=\"ISO-8859-1\"><p>a\xF1o</p>"),
            "iso-8859-1"
        );
        assert_eq!(charset(b"<p>a\xF1o</p>"), "windows-1252");
        assert_eq!(start_of(b"\xEF\xBB\xBF <!-- x -->\n<!DOCTYPE html><p>"), 30);
        assert_eq!(start_of(b"<p>"), 0);
    }

    #[test]
    fn a_folder_goes_to_its_index() {
        let pages = PageManager::default();
        let dir = site();
        let page = pages
            .open(&dir.path().join("docs/index.html"), Some(dir.path()))
            .unwrap();
        let text = |path: &str| {
            String::from_utf8(pages.answer(&format!("/{}/{path}", page.key), None).body).unwrap()
        };

        assert!(text("docs").contains("/index.html"));
        assert!(text("keys").contains("missing"));
    }
}
