//! Panels: the small interface an agent shows beside its terminal. A harness names
//! one in its `vektora.json`, or an agent names one as it runs by writing a descriptor to
//! the file `VEKTORA_PANEL_FILE` points at.
//!
//! A panel is a page of the harness itself or a server on this very machine, and
//! nothing else: a file outside the harness or an address elsewhere is refused. Pages
//! of a harness are served by the app under their own address, so what they link to
//! beside them (styles, scripts, data) loads as it would from a web server.

use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::SystemTime;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

/// The scheme pages of a harness are served under.
pub const SCHEME: &str = "vektora-panel";

/// What a page of a harness may do. It may use the network, as it always could, but it has
/// an origin of nobody (`sandbox`, with no `allow-same-origin`): the app takes what comes
/// from an address of its own schemes for its own interface, and would run its commands.
/// For the same reason the address of those commands is not among the ones it can ask.
pub const POLICY: &str = "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https:; \
connect-src 'self' data: blob: https: wss: http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*; \
frame-src 'self' data: blob: https: http://127.0.0.1:* http://localhost:*; \
object-src 'none'; base-uri 'self'; \
sandbox allow-downloads allow-forms allow-modals allow-popups allow-scripts";

/// What goes at the start of a page of a harness. One with an origin of nobody has nowhere
/// to keep things in the browser, and breaks when it tries: they are kept while it is shown.
const KEEPER: &str = "<script>for (const name of ['localStorage', 'sessionStorage']) { try { window[name]; } catch { const kept = new Map(); Object.defineProperty(window, name, { configurable: true, value: { clear: () => kept.clear(), getItem: (key) => kept.get(String(key)) ?? null, key: (at) => [...kept.keys()][at] ?? null, get length() { return kept.size; }, removeItem: (key) => void kept.delete(String(key)), setItem: (key, value) => void kept.set(String(key), String(value)) } }); } }</script>";

/// What a harness or an agent says of its panel.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PanelSpec {
    pub title: String,
    /// A page of the harness, from its root.
    pub file: String,
    /// A server on this machine (`http://127.0.0.1:8766`).
    pub url: String,
}

/// A panel the interface can show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Panel {
    pub title: String,
    /// What the interface loads.
    pub url: String,
    /// Whether it is a server, which a browser can open too; a page of the harness is
    /// only served to the app.
    pub external: bool,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum PanelError {
    #[error("a panel needs a file or a url")]
    Empty,
    #[error("the panel file must be inside the harness: {0}")]
    Outside(String),
    #[error("the panel file does not exist: {0}")]
    Missing(String),
    #[error("the panel url is not valid: {0}")]
    BadUrl(String),
    #[error("a panel url must be on this machine (127.0.0.1 or localhost): {0}")]
    NotLocal(String),
}

/// Whether an address is a web server on this very machine.
pub fn is_local(url: &str) -> Result<(), PanelError> {
    let parsed = tauri::Url::parse(url).map_err(|_| PanelError::BadUrl(url.to_string()))?;
    let host = parsed.host_str().unwrap_or_default();
    let is_web = matches!(parsed.scheme(), "http" | "https");

    if is_web && matches!(host, "127.0.0.1" | "localhost" | "[::1]") {
        Ok(())
    } else if is_web {
        Err(PanelError::NotLocal(url.to_string()))
    } else {
        Err(PanelError::BadUrl(url.to_string()))
    }
}

/// A path of a harness as the parts of an address, when it stays inside the harness.
fn inside(file: &str) -> Option<Vec<String>> {
    let path = Path::new(file);
    let mut parts = Vec::new();

    for component in path.components() {
        match component {
            Component::Normal(part) => parts.push(part.to_str()?.to_string()),
            Component::CurDir => {}
            // an absolute path, a drive or a way up leaves the harness
            _ => return None,
        }
    }

    (!parts.is_empty()).then_some(parts)
}

/// The address a page of a harness is served under: each system has its own form for
/// a scheme of the app.
fn page_url(key: &str, parts: &[String]) -> String {
    let path = parts.join("/");

    if cfg!(any(windows, target_os = "android")) {
        format!("http://{SCHEME}.localhost/{key}/{path}")
    } else {
        format!("{SCHEME}://localhost/{key}/{path}")
    }
}

/// The type of a file, by its extension: what a browser needs to take it for what
/// it is.
pub(crate) fn mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "csv" => "text/csv; charset=utf-8",
        "md" | "txt" | "log" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// The harness folders whose pages are being served, each under a key.
#[derive(Default)]
pub struct PanelManager {
    roots: Mutex<HashMap<String, PathBuf>>,
    /// The folder of the page each key shows, and when something in it last changed.
    pages: Mutex<HashMap<String, (PathBuf, Option<SystemTime>)>>,
}

/// When a file right in a folder was last written: a page and the data beside it.
fn last_change(folder: &Path) -> Option<SystemTime> {
    fs::read_dir(folder)
        .ok()?
        .flatten()
        .filter_map(|entry| entry.metadata().ok())
        .filter(|metadata| metadata.is_file())
        .filter_map(|metadata| metadata.modified().ok())
        .max()
}

impl PanelManager {
    /// What the interface can show for what a harness or an agent says of its panel.
    /// `key` is what its pages are served under: the id of the agent.
    pub fn resolve(
        &self,
        key: &str,
        harness: &Path,
        spec: &PanelSpec,
    ) -> Result<Panel, PanelError> {
        let title = |fallback: &str| {
            if spec.title.trim().is_empty() {
                fallback.to_string()
            } else {
                spec.title.trim().to_string()
            }
        };

        if !spec.url.trim().is_empty() {
            let url = spec.url.trim();

            is_local(url)?;
            self.pages.lock().remove(key);

            return Ok(Panel {
                title: title(url),
                url: url.to_string(),
                external: true,
            });
        }

        let file = spec.file.trim();

        if file.is_empty() {
            return Err(PanelError::Empty);
        }

        let parts = inside(file).ok_or_else(|| PanelError::Outside(file.to_string()))?;
        let root = harness
            .canonicalize()
            .map_err(|_| PanelError::Missing(file.to_string()))?;
        let page = root
            .join(parts.iter().collect::<PathBuf>())
            .canonicalize()
            .map_err(|_| PanelError::Missing(file.to_string()))?;

        // a link in the harness may still lead out of it
        if !page.starts_with(&root) || !page.is_file() {
            return Err(PanelError::Outside(file.to_string()));
        }

        self.roots.lock().insert(key.to_string(), root);

        if let Some(folder) = page.parent() {
            self.pages
                .lock()
                .insert(key.to_string(), (folder.to_path_buf(), last_change(folder)));
        }

        Ok(Panel {
            title: title(parts.last().map_or(file, String::as_str)),
            url: page_url(key, &parts),
            external: false,
        })
    }

    /// Stops serving the pages of a harness under a key.
    pub fn forget(&self, key: &str) {
        self.roots.lock().remove(key);
        self.pages.lock().remove(key);
    }

    /// The keys whose page, or a file beside it, was written since the last time: the
    /// interface loads them again.
    pub fn changed(&self) -> Vec<String> {
        let mut changed = Vec::new();

        for (key, (folder, seen)) in self.pages.lock().iter_mut() {
            let now = last_change(folder);

            if now != *seen {
                *seen = now;
                changed.push(key.clone());
            }
        }

        changed
    }

    /// The file an address of the scheme asks for (`/<key>/<path>`), with its type.
    /// `None` for what is not served: an unknown key, a file that is not there or one
    /// outside its harness.
    pub fn read(&self, request_path: &str) -> Option<(Vec<u8>, &'static str)> {
        let decoded = percent_decode(request_path);
        let (key, file) = decoded.trim_start_matches('/').split_once('/')?;
        let root = self.roots.lock().get(key).cloned()?;
        let parts = inside(file)?;
        let mut path = root
            .join(parts.iter().collect::<PathBuf>())
            .canonicalize()
            .ok()?;

        if path.is_dir() {
            path = path.join("index.html");
        }
        if !path.starts_with(&root) {
            return None;
        }

        let body = fs::read(&path).ok()?;
        let kind = mime(&path);

        if !kind.starts_with("text/html") {
            return Some((body, kind));
        }

        let at = crate::page::start_of(&body);

        Some(([&body[..at], KEEPER.as_bytes(), &body[at..]].concat(), kind))
    }
}

/// An address path with its `%XX` sequences turned back into the bytes they stand for.
pub(crate) fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut at = 0;

    while at < bytes.len() {
        let hex = (bytes[at] == b'%')
            .then(|| text.get(at + 1..at + 3))
            .flatten()
            .and_then(|pair| u8::from_str_radix(pair, 16).ok());

        match hex {
            Some(byte) => {
                decoded.push(byte);
                at += 3;
            }
            None => {
                decoded.push(bytes[at]);
                at += 1;
            }
        }
    }

    String::from_utf8_lossy(&decoded).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(file: &str, url: &str) -> PanelSpec {
        PanelSpec {
            title: String::new(),
            file: file.into(),
            url: url.into(),
        }
    }

    fn harness() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();

        fs::create_dir_all(dir.path().join("report/assets")).unwrap();
        fs::write(dir.path().join("report/index.html"), "<h1>Report</h1>").unwrap();
        fs::write(dir.path().join("report/assets/app one.css"), "body{}").unwrap();
        dir
    }

    #[test]
    fn a_server_on_this_machine_is_a_panel_and_any_other_is_not() {
        let manager = PanelManager::default();
        let dir = harness();
        let panel = manager
            .resolve("a1", dir.path(), &spec("", "http://127.0.0.1:8766/board"))
            .unwrap();

        assert_eq!(panel.url, "http://127.0.0.1:8766/board");
        assert!(panel.external);
        assert!(is_local("http://localhost:3000").is_ok());
        assert!(is_local("http://[::1]:3000").is_ok());

        for (url, refused) in [
            ("https://example.com", true),
            ("http://127.0.0.1.example.com", true),
            ("http://192.168.1.20:8000", true),
            ("file:///C:/Windows/win.ini", false),
            ("javascript:alert(1)", false),
            ("not a url", false),
        ] {
            let error = manager
                .resolve("a1", dir.path(), &spec("", url))
                .unwrap_err();

            assert_eq!(matches!(error, PanelError::NotLocal(_)), refused, "{url}");
        }
    }

    #[test]
    fn a_page_of_the_harness_is_served_with_what_is_beside_it() {
        let manager = PanelManager::default();
        let dir = harness();
        let panel = manager
            .resolve("a1", dir.path(), &spec("report/index.html", ""))
            .unwrap();

        assert!(
            panel.url.ends_with("/a1/report/index.html"),
            "{}",
            panel.url
        );
        assert_eq!(panel.title, "index.html");
        assert!(!panel.external);

        let (page, kind) = manager.read("/a1/report/index.html").unwrap();

        assert!(page.starts_with(b"<script>") && page.ends_with(b"</script><h1>Report</h1>"));
        assert_eq!(kind, "text/html; charset=utf-8");
        assert_eq!(
            manager.read("/a1/report/assets/app%20one.css").unwrap().1,
            "text/css; charset=utf-8"
        );
        // a folder gives its index
        assert!(manager.read("/a1/report/").is_some() || manager.read("/a1/report").is_some());
        assert!(manager.read("/a1/report/none.html").is_none());
        assert!(manager.read("/other/report/index.html").is_none());

        // writing the page, or data beside it, asks for it to be loaded again, once
        assert!(manager.changed().is_empty());
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(dir.path().join("report/data.json"), "{}").unwrap();
        assert_eq!(manager.changed(), ["a1"]);
        assert!(manager.changed().is_empty());

        manager.forget("a1");

        assert!(manager.read("/a1/report/index.html").is_none());
        assert!(manager.changed().is_empty());
    }

    #[test]
    fn nothing_outside_the_harness_is_a_panel_or_is_served() {
        let manager = PanelManager::default();
        let dir = harness();
        let secret = dir.path().parent().unwrap().join("vektora-outside.txt");

        fs::write(&secret, "secret").unwrap();
        manager
            .resolve("a1", dir.path(), &spec("report/index.html", ""))
            .unwrap();

        // a path of another system is a name like any other, and is not there
        let elsewhere = if cfg!(windows) {
            "C:\\Windows\\win.ini"
        } else {
            "/etc/passwd"
        };

        for file in [
            "../vektora-outside.txt",
            "/etc/passwd",
            elsewhere,
            "report/../../x",
        ] {
            assert!(
                matches!(
                    manager.resolve("a1", dir.path(), &spec(file, "")),
                    Err(PanelError::Outside(_))
                ),
                "{file}"
            );
        }

        assert!(manager.read("/a1/../vektora-outside.txt").is_none());
        assert!(manager.read("/a1/%2e%2e/vektora-outside.txt").is_none());
        assert_eq!(
            manager.resolve("a1", dir.path(), &spec("report/none.html", "")),
            Err(PanelError::Missing("report/none.html".into()))
        );
        assert_eq!(
            manager.resolve("a1", dir.path(), &spec("", "")),
            Err(PanelError::Empty)
        );

        let _ = fs::remove_file(secret);
    }

    #[test]
    fn a_title_is_kept_when_given() {
        let manager = PanelManager::default();
        let dir = harness();
        let named = PanelSpec {
            title: " Review board ".into(),
            ..spec("report/index.html", "")
        };

        assert_eq!(
            manager.resolve("a1", dir.path(), &named).unwrap().title,
            "Review board"
        );
    }
}
