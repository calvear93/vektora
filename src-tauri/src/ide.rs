//! The app as the editor of Claude Code: Claude is told the file on show and what is
//! selected in it, and its edits are looked at, and put right, before they are written.
//!
//! Claude looks for an editor by the port its terminal names and a file in `ide/` of its
//! settings, with the word to get in. That channel is not documented for other programs:
//! what is not understood is answered as unknown, and without it all else works the same.
//! There is one listener for each terminal, on this machine only, for the ones opened
//! while the settings ask for it. The file names no folder, so that a Claude in another
//! terminal does not offer this one, and it goes with its terminal.

use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::net::{Ipv4Addr, TcpListener as StdListener};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::{HeaderValue, StatusCode};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message as Frame;

/// The name Claude shows, and what tells the files of the app among the others.
const NAME: &str = "Vektora";

/// Where Claude looks for the port of the editor of its terminal.
const PORT_ENV: &str = "CLAUDE_CODE_SSE_PORT";
const ON_ENV: &str = "ENABLE_IDE_INTEGRATION";

/// The header the word to get in comes in.
const WORD: &str = "x-claude-code-ide-authorization";

/// The longest message: a whole file comes in one.
const LONGEST: usize = 8 * 1024 * 1024;

/// The longest file whose edits are shown, and the longest text that is shared.
const FILE_MAX: usize = 2 * 1024 * 1024;
const SHARED_MAX: usize = 20_000;

/// How many Claudes a terminal may have connected.
const MOST: usize = 4;

/// How long someone is given to say who they are.
const PATIENCE: Duration = Duration::from_secs(5);

/// What Claude is told of what the person looks at.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Seen {
    /// The whole path of the file.
    pub path: String,
    /// What is selected; empty when nothing is.
    pub text: String,
    /// Where it starts and ends: line and column, from 0.
    pub start: (u32, u32),
    pub end: (u32, u32),
}

/// An edit Claude wants to make.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub path: String,
    pub before: String,
    pub after: String,
}

/// What the person says to an edit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// With the text to write, when they put it right.
    Accept(Option<String>),
    Reject,
    /// They answer in the terminal, where Claude asks too.
    Leave,
}

/// What the app does with what Claude says.
pub trait Host: Send + Sync {
    /// Shows an edit and waits for the person, or until it is gone.
    fn propose(&self, pane_id: &str, edit: Proposal, gone: &dyn Fn() -> bool) -> Verdict;
    /// A Claude came, or went.
    fn changed(&self);
}

struct Editor {
    port: u16,
    lock: PathBuf,
    connected: Arc<AtomicUsize>,
    seen: watch::Sender<Option<Seen>>,
    /// Closed with the editor: who listens stops.
    over: watch::Sender<bool>,
}

impl Drop for Editor {
    fn drop(&mut self) {
        // kept also when nobody listens yet: who comes to listen finds it
        self.over.send_replace(true);
        let _ = std::fs::remove_file(&self.lock);
    }
}

/// The editors of the terminals, by their pane.
#[derive(Default)]
pub struct Ides {
    panes: Mutex<HashMap<String, Editor>>,
}

/// An editor that was made: what its terminal is started with, and what closes it.
pub struct Opened {
    pub port: u16,
    pub env: Vec<(String, String)>,
}

/// The folder Claude looks for editors in.
fn folder(home: &Path) -> PathBuf {
    home.join("ide")
}

/// Takes away the files of a Vektora that ended without doing it.
pub fn sweep(home: &Path, is_alive: impl Fn(u32) -> bool) {
    let Ok(files) = std::fs::read_dir(folder(home)) else {
        return;
    };

    for file in files.flatten() {
        let path = file.path();
        let is_ours = path.extension().is_some_and(|kind| kind == "lock")
            && file.metadata().is_ok_and(|about| about.len() < 10_000)
            && std::fs::read(&path)
                .ok()
                .and_then(|text| serde_json::from_slice::<Value>(&text).ok())
                .is_some_and(|told| {
                    told["ideName"] == NAME
                        && told["pid"]
                            .as_u64()
                            .and_then(|pid| u32::try_from(pid).ok())
                            .is_some_and(|pid| !is_alive(pid))
                });

        if is_ours {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Writes the file that tells Claude the word of a port. It never writes over another.
fn write_lock(home: &Path, port: u16, word: &str) -> std::io::Result<PathBuf> {
    let dir = folder(home);

    std::fs::create_dir_all(&dir)?;

    let path = dir.join(format!("{port}.lock"));
    let mut options = std::fs::OpenOptions::new();

    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&path)?.write_all(
        json!({
            "pid": std::process::id(),
            "workspaceFolders": [],
            "ideName": NAME,
            "transport": "ws",
            "runningInWindows": cfg!(windows),
            "authToken": word,
        })
        .to_string()
        .as_bytes(),
    )?;

    Ok(path)
}

impl Ides {
    /// Makes the editor of a terminal, and gives what its process is started with. One
    /// that cannot be made is not missed.
    pub fn open(
        &self,
        pane_id: &str,
        home: &Path,
        host: Arc<dyn Host>,
    ) -> Option<Opened> {
        let listener = StdListener::bind((Ipv4Addr::LOCALHOST, 0)).ok()?;
        let port = listener.local_addr().ok()?.port();
        let mut bytes = [0u8; 32];

        getrandom::fill(&mut bytes).ok()?;
        listener.set_nonblocking(true).ok()?;

        let word: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        let lock = write_lock(home, port, &word).ok()?;
        let (seen, _) = watch::channel(None);
        let (over, _) = watch::channel(false);
        let connected = Arc::new(AtomicUsize::new(0));
        let door = Door {
            pane_id: pane_id.to_string(),
            word,
            host,
            connected: connected.clone(),
            seen: seen.clone(),
            over: over.clone(),
        };

        tauri::async_runtime::spawn(serve(listener, Arc::new(door)));
        // the one it had goes, with its file
        self.panes.lock().insert(
            pane_id.to_string(),
            Editor {
                port,
                lock,
                connected,
                seen,
                over,
            },
        );

        Some(Opened {
            port,
            env: vec![
                (PORT_ENV.into(), port.to_string()),
                (ON_ENV.into(), "true".into()),
            ],
        })
    }

    /// The process of a terminal ended. The editor of another one that took its pane
    /// stays.
    pub fn close(&self, pane_id: &str, port: u16) {
        let mut panes = self.panes.lock();

        if panes.get(pane_id).is_some_and(|editor| editor.port == port) {
            panes.remove(pane_id);
        }
    }

    /// Whether a Claude of that terminal shows its edits here.
    pub fn is_connected(&self, pane_id: &str) -> bool {
        self.panes
            .lock()
            .get(pane_id)
            .is_some_and(|editor| editor.connected.load(Ordering::SeqCst) > 0)
    }

    /// The person turned it off, or the app ends.
    pub fn close_all(&self) {
        self.panes.lock().clear();
    }

    /// The terminals with a Claude that is connected.
    pub fn connected(&self) -> Vec<String> {
        self.panes
            .lock()
            .iter()
            .filter(|(_, editor)| editor.connected.load(Ordering::SeqCst) > 0)
            .map(|(pane, _)| pane.clone())
            .collect()
    }

    /// Tells the Claude of a terminal what the person looks at; with nothing, what it was
    /// told is taken back.
    pub fn show(&self, pane_id: &str, seen: Option<Seen>) {
        if let Some(editor) = self.panes.lock().get(pane_id) {
            editor.seen.send_if_modified(|before| {
                let is_new = *before != seen;

                if is_new {
                    *before = seen;
                }

                is_new
            });
        }
    }
}

/// What each connection needs to know of its terminal.
struct Door {
    pane_id: String,
    word: String,
    host: Arc<dyn Host>,
    connected: Arc<AtomicUsize>,
    seen: watch::Sender<Option<Seen>>,
    over: watch::Sender<bool>,
}

/// Whether two words are the same, in the same time whatever they share.
pub(crate) fn is_same(one: &[u8], other: &[u8]) -> bool {
    one.len() == other.len()
        && one
            .iter()
            .zip(other)
            .fold(0, |seen, (one, other)| seen | (one ^ other))
            == 0
}

/// Waits until the editor is closed, which it may be already.
async fn closed(over: &mut watch::Receiver<bool>) {
    let _ = over.wait_for(|is_over| *is_over).await;
}

async fn serve(listener: StdListener, door: Arc<Door>) {
    let Ok(listener) = tokio::net::TcpListener::from_std(listener) else {
        return;
    };
    let mut over = door.over.subscribe();

    loop {
        tokio::select! {
            () = closed(&mut over) => return,
            came = listener.accept() => {
                let Ok((stream, _)) = came else {
                    tokio::time::sleep(Duration::from_millis(200)).await;

                    continue;
                };

                tauri::async_runtime::spawn(attend(stream, door.clone()));
            }
        }
    }
}

/// Lets in who has the word. A page of a browser cannot send it, nor hide that it is one.
#[allow(clippy::result_large_err)]
fn admit(word: &str, request: &Request, mut response: Response) -> Result<Response, ErrorResponse> {
    let headers = request.headers();
    let has_word = headers
        .get(WORD)
        .is_some_and(|given| is_same(given.as_bytes(), word.as_bytes()));

    if !has_word || headers.contains_key("origin") {
        let mut refused = ErrorResponse::new(None);

        *refused.status_mut() = StatusCode::UNAUTHORIZED;

        return Err(refused);
    }
    if headers
        .get("sec-websocket-protocol")
        .and_then(|given| given.to_str().ok())
        .is_some_and(|given| given.split(',').any(|one| one.trim() == "mcp"))
    {
        response
            .headers_mut()
            .insert("sec-websocket-protocol", HeaderValue::from_static("mcp"));
    }

    Ok(response)
}

/// Counts a connection for as long as it lasts.
struct Guest(Arc<Door>);

impl Drop for Guest {
    fn drop(&mut self) {
        self.0.connected.fetch_sub(1, Ordering::SeqCst);
        self.0.host.changed();
    }
}

async fn attend(stream: tokio::net::TcpStream, door: Arc<Door>) {
    let config = WebSocketConfig::default()
        .max_message_size(Some(LONGEST))
        .max_frame_size(Some(LONGEST));
    let word = door.word.clone();
    let greeting = tokio_tungstenite::accept_hdr_async_with_config(
        stream,
        move |request: &Request, response| admit(&word, request, response),
        Some(config),
    );
    let Ok(Ok(socket)) = tokio::time::timeout(PATIENCE, greeting).await else {
        return;
    };

    if door.connected.fetch_add(1, Ordering::SeqCst) >= MOST {
        door.connected.fetch_sub(1, Ordering::SeqCst);

        return;
    }

    let guest = Guest(door.clone());

    door.host.changed();

    let (mut out, mut incoming) = socket.split();
    let (say, mut said) = mpsc::unbounded_channel::<Value>();
    let mut over = door.over.subscribe();
    let mut seen = door.seen.subscribe();
    let mut is_ready = false;
    let shown = Arc::new(Shown::default());

    loop {
        let message = tokio::select! {
            () = closed(&mut over) => break,
            Some(answer) = said.recv() => answer,
            changed = seen.changed(), if is_ready => {
                if changed.is_err() {
                    break;
                }

                selection(seen.borrow_and_update().as_ref())
            }
            came = incoming.next() => {
                let text = match came {
                    Some(Ok(Frame::Text(text))) => text,
                    Some(Ok(Frame::Close(_)) | Err(_)) | None => break,
                    // the ones that keep the line alive are answered by themselves
                    Some(Ok(_)) => continue,
                };
                let Ok(message) = serde_json::from_str::<Value>(&text) else {
                    continue;
                };

                // it listens from here on: before, what it is told is lost
                if message["method"] == "ide_connected" && !is_ready {
                    is_ready = true;
                    if seen.borrow().is_some() {
                        seen.mark_changed();
                    }
                }

                match answer(&message, &door, &shown, &say) {
                    Some(answer) => answer,
                    None => continue,
                }
            }
        };

        // one that reads nothing does not keep it open
        let is_sent = tokio::select! {
            () = closed(&mut over) => false,
            sent = out.send(Frame::text(message.to_string())) => sent.is_ok(),
        };

        if !is_sent {
            break;
        }
    }

    shown.is_over.store(true, Ordering::SeqCst);
    drop(guest);
}

/// The edits a connection has on show, by the name Claude gives to each.
#[derive(Default)]
struct Shown {
    names: Mutex<HashSet<String>>,
    is_over: AtomicBool,
}

/// What Claude is told of a selection. With no file, there is none.
fn selection(seen: Option<&Seen>) -> Value {
    let empty = Seen::default();
    let seen = seen.unwrap_or(&empty);
    let place = |(line, character): (u32, u32)| json!({ "line": line, "character": character });
    let url = if seen.path.is_empty() {
        String::new()
    } else {
        format!("file:///{}", seen.path.trim_start_matches('/'))
    };

    json!({
        "jsonrpc": "2.0",
        "method": "selection_changed",
        "params": {
            "text": seen.text,
            "filePath": if cfg!(windows) { seen.path.replace('/', "\\") } else { seen.path.clone() },
            "fileUrl": url,
            "selection": {
                "start": place(seen.start),
                "end": place(seen.end),
                "isEmpty": seen.text.is_empty(),
            },
        },
    })
}

fn tools() -> Value {
    let text = json!({ "type": "string" });

    json!([
        {
            "name": "openDiff",
            "description": "Shows an edit to the person, who accepts it, puts it right or rejects it",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "old_file_path": text,
                    "new_file_path": text,
                    "new_file_contents": text,
                    "tab_name": text,
                },
                "required": ["old_file_path", "new_file_path", "new_file_contents", "tab_name"],
            },
        },
        {
            "name": "close_tab",
            "description": "Takes away an edit that is on show",
            "inputSchema": {
                "type": "object",
                "properties": { "tab_name": text },
                "required": ["tab_name"],
            },
        },
        {
            "name": "closeAllDiffTabs",
            "description": "Takes away the edits that are on show",
            "inputSchema": { "type": "object", "properties": {} },
        },
    ])
}

/// The edit Claude wants to be seen, with the file as it is. What cannot be shown well
/// is not shown in part: Claude asks in its terminal then.
fn proposal(given: &Value) -> Result<Proposal, &'static str> {
    let text = |name: &str| given[name].as_str().unwrap_or_default();
    let path = text("old_file_path");
    let after = given["new_file_contents"]
        .as_str()
        .ok_or("there is no text to show")?;
    let file = Path::new(path);

    if !file.is_absolute() || crate::git::leads_to_network(file) {
        return Err("the file is not one of this computer");
    }
    if after.len() > FILE_MAX || after.contains('\0') {
        return Err("the file is too long to be shown");
    }

    let before = match std::fs::metadata(file) {
        Ok(about) if about.is_file() && about.len() <= FILE_MAX as u64 => std::fs::read(file)
            .ok()
            .and_then(|bytes| String::from_utf8(bytes).ok())
            .filter(|text| !text.contains('\0'))
            .ok_or("the file is not text")?,
        // a new one
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        _ => return Err("the file cannot be shown"),
    };
    // Claude gives its lines ended in one way: that is not a change it makes
    let before = if after.contains("\r\n") {
        before
    } else {
        before.replace("\r\n", "\n")
    };

    Ok(Proposal {
        path: path.replace('\\', "/"),
        before,
        after: after.to_string(),
    })
}

fn result(id: &Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn failure(id: &Value, code: i32, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn told(id: &Value, texts: &[&str]) -> Value {
    let content: Vec<_> = texts
        .iter()
        .map(|text| json!({ "type": "text", "text": text }))
        .collect();

    result(id, json!({ "content": content }))
}

/// Answers a message of Claude; an edit is answered later, through `say`.
fn answer(
    message: &Value,
    door: &Arc<Door>,
    shown: &Arc<Shown>,
    say: &mpsc::UnboundedSender<Value>,
) -> Option<Value> {
    let id = message.get("id")?.clone();
    let given = &message["params"];

    // what is answered to it has an id too
    let method = message["method"].as_str()?;

    Some(match method {
        "initialize" => result(
            &id,
            json!({
                "protocolVersion": given["protocolVersion"],
                "capabilities": { "tools": {} },
                "serverInfo": { "name": NAME, "version": env!("CARGO_PKG_VERSION") },
            }),
        ),
        "ping" => result(&id, json!({})),
        "tools/list" => result(&id, json!({ "tools": tools() })),
        "tools/call" => {
            let input = &given["arguments"];
            let tab = input["tab_name"].as_str().unwrap_or_default().to_string();

            match given["name"].as_str().unwrap_or_default() {
                "close_tab" => {
                    shown.names.lock().remove(&tab);
                    told(&id, &["TAB_CLOSED"])
                }
                "closeAllDiffTabs" => {
                    shown.names.lock().clear();
                    told(&id, &["CLOSED_ALL"])
                }
                "openDiff" => match proposal(input) {
                    Err(why) => failure(&id, -32000, why),
                    Ok(edit) => {
                        let (door, shown, say) = (door.clone(), shown.clone(), say.clone());

                        shown.names.lock().insert(tab.clone());
                        // it waits for the person for as long as it takes
                        std::thread::spawn(move || {
                            let gone = || {
                                shown.is_over.load(Ordering::SeqCst)
                                    || !shown.names.lock().contains(&tab)
                            };
                            let after = edit.after.clone();
                            let verdict = door.host.propose(&door.pane_id, edit, &gone);

                            // one that Claude took away is answered already
                            if gone() {
                                return;
                            }

                            let _ = match verdict {
                                Verdict::Accept(text) => say.send(told(
                                    &id,
                                    &["FILE_SAVED", text.as_deref().unwrap_or(&after)],
                                )),
                                Verdict::Reject => say.send(told(&id, &["DIFF_REJECTED", &tab])),
                                Verdict::Leave => Ok(()),
                            };
                        });

                        return None;
                    }
                },
                _ => failure(&id, -32601, "there is no such tool"),
            }
        }
        _ => failure(&id, -32601, "that is not known here"),
    })
}

/// What may be told of a file to the Claude of a folder: one in there with nothing
/// private in its path, and a text that is not too long.
pub fn shareable(folder: &Path, seen: Seen) -> Option<Seen> {
    if crate::git::is_network(folder) {
        return None;
    }

    let inner = Path::new(&seen.path)
        .strip_prefix(folder)
        .ok()?
        .to_string_lossy()
        .into_owned();

    crate::tools::inside(folder, &inner).ok()?;

    Some(if seen.text.len() > SHARED_MAX {
        // the lines are told: Claude reads the file when it needs the text
        Seen {
            text: seen
                .text
                .chars()
                .take(SHARED_MAX / 4)
                .chain("\n[…]".chars())
                .collect(),
            ..seen
        }
    } else {
        seen
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;

    struct Person {
        says: Verdict,
        saw: Mutex<Vec<Proposal>>,
        takes: Duration,
    }

    impl Person {
        fn new(says: Verdict) -> Arc<Self> {
            Arc::new(Self {
                says,
                saw: Mutex::default(),
                takes: Duration::ZERO,
            })
        }
    }

    impl Host for Person {
        fn propose(&self, _: &str, edit: Proposal, gone: &dyn Fn() -> bool) -> Verdict {
            self.saw.lock().push(edit);

            let from = std::time::Instant::now();

            while from.elapsed() < self.takes && !gone() {
                std::thread::sleep(Duration::from_millis(5));
            }

            self.says.clone()
        }
        fn changed(&self) {}
    }

    type Socket = tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>;

    /// Connects as Claude does: with the port of its terminal, and the word in the file.
    async fn connect(
        env: &[(String, String)],
        home: &Path,
        change: impl FnOnce(&mut Request),
    ) -> Result<Socket, String> {
        let port = &env[0].1;
        let lock = std::fs::read(folder(home).join(format!("{port}.lock"))).unwrap();
        let lock: Value = serde_json::from_slice(&lock).unwrap();
        let mut request = format!("ws://127.0.0.1:{port}")
            .into_client_request()
            .unwrap();

        request.headers_mut().insert(
            WORD,
            lock["authToken"].as_str().unwrap().parse().unwrap(),
        );
        request
            .headers_mut()
            .insert("sec-websocket-protocol", HeaderValue::from_static("mcp"));
        change(&mut request);

        let stream = tokio::net::TcpStream::connect(format!("127.0.0.1:{port}"))
            .await
            .unwrap();

        tokio_tungstenite::client_async(request, stream)
            .await
            .map(|(socket, _)| socket)
            .map_err(|error| error.to_string())
    }

    async fn say(socket: &mut Socket, message: Value) {
        socket.send(Frame::text(message.to_string())).await.unwrap();
    }

    async fn hear(socket: &mut Socket) -> Value {
        let frame = tokio::time::timeout(Duration::from_secs(5), socket.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();

        serde_json::from_str(frame.to_text().unwrap()).unwrap()
    }

    fn open_diff(path: &Path, text: &str) -> Value {
        json!({
            "id": 3, "method": "tools/call",
            "params": { "name": "openDiff", "arguments": {
                "old_file_path": path, "new_file_path": path,
                "new_file_contents": text, "tab_name": "tab",
            } },
        })
    }

    #[test]
    fn only_who_has_the_word_gets_in_and_its_file_goes_with_it() {
        let home = tempfile::tempdir().unwrap();
        let ides = Ides::default();
        let env = ides
            .open("p1", home.path(), Person::new(Verdict::Reject))
            .unwrap()
            .env;
        let files = || std::fs::read_dir(folder(home.path())).unwrap().count();

        assert_eq!(files(), 1);
        tauri::async_runtime::block_on(async {
            assert!(connect(&env, home.path(), |request| {
                request.headers_mut().remove(WORD);
            })
            .await
            .is_err());
            assert!(connect(&env, home.path(), |request| {
                request
                    .headers_mut()
                    .insert(WORD, HeaderValue::from_static("another"));
            })
            .await
            .is_err());
            // a page of a browser, even one that knew the word
            assert!(connect(&env, home.path(), |request| {
                request
                    .headers_mut()
                    .insert("origin", HeaderValue::from_static("https://evil.test"));
            })
            .await
            .is_err());
            assert!(ides.connected().is_empty());

            let mut socket = connect(&env, home.path(), |_| {}).await.unwrap();

            say(&mut socket, json!({ "id": 1, "method": "tools/list" })).await;
            assert_eq!(
                hear(&mut socket).await["result"]["tools"]
                    .as_array()
                    .unwrap()
                    .len(),
                3
            );
            assert_eq!(ides.connected(), ["p1"]);
            say(
                &mut socket,
                json!({ "id": 2, "method": "tools/call", "params": { "name": "executeCode" } }),
            )
            .await;
            assert_eq!(hear(&mut socket).await["error"]["code"], -32601);

            ides.close("p1", 1);
            assert_eq!(files(), 1);
            ides.close("p1", env[0].1.parse().unwrap());
            assert_eq!(files(), 0);
            // the line is cut too
            assert!(!matches!(
                tokio::time::timeout(Duration::from_secs(5), socket.next()).await,
                Ok(Some(Ok(Frame::Text(_)))) | Err(_)
            ));
        });
    }

    #[test]
    fn an_edit_is_written_as_the_person_leaves_it() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join("a.txt");

        std::fs::write(&file, "one\r\ntwo\r\n").unwrap();

        for (says, wanted) in [
            (Verdict::Accept(None), ["FILE_SAVED", "one\nTWO\n"]),
            (
                Verdict::Accept(Some("one\n2\n".into())),
                ["FILE_SAVED", "one\n2\n"],
            ),
            (Verdict::Reject, ["DIFF_REJECTED", "tab"]),
        ] {
            let person = Person::new(says);
            let ides = Ides::default();
            let env = ides.open("p1", home.path(), person.clone()).unwrap().env;

            tauri::async_runtime::block_on(async {
                let mut socket = connect(&env, home.path(), |_| {}).await.unwrap();

                say(&mut socket, open_diff(&file, "one\nTWO\n")).await;

                let answer = hear(&mut socket).await;

                assert_eq!(answer["id"], 3);
                for (at, text) in wanted.iter().enumerate() {
                    assert_eq!(answer["result"]["content"][at]["text"], *text);
                }
            });
            // how its lines end is not a change
            assert_eq!(person.saw.lock()[0].before, "one\ntwo\n");
        }
        // nothing was written here: Claude does it
        assert_eq!(std::fs::read(&file).unwrap(), b"one\r\ntwo\r\n");
    }

    #[test]
    fn an_edit_that_claude_takes_away_is_not_answered() {
        let home = tempfile::tempdir().unwrap();
        let person = Arc::new(Person {
            says: Verdict::Accept(None),
            saw: Mutex::default(),
            takes: Duration::from_secs(4),
        });
        let ides = Ides::default();
        let env = ides.open("p1", home.path(), person.clone()).unwrap().env;

        tauri::async_runtime::block_on(async {
            let mut socket = connect(&env, home.path(), |_| {}).await.unwrap();

            say(&mut socket, open_diff(&home.path().join("new.txt"), "x")).await;
            tokio::time::sleep(Duration::from_millis(60)).await;
            say(
                &mut socket,
                json!({ "id": 4, "method": "tools/call",
                    "params": { "name": "close_tab", "arguments": { "tab_name": "tab" } } }),
            )
            .await;
            assert_eq!(hear(&mut socket).await["id"], 4);
            tokio::time::sleep(Duration::from_millis(60)).await;
            say(&mut socket, json!({ "id": 5, "method": "ping" })).await;
            assert_eq!(hear(&mut socket).await["id"], 5);
        });
        assert_eq!(person.saw.lock()[0].before, "");
    }

    #[test]
    fn what_cannot_be_shown_whole_is_left_to_the_terminal() {
        let home = tempfile::tempdir().unwrap();
        let binary = home.path().join("a.bin");

        std::fs::write(&binary, [0u8, 1, 255]).unwrap();

        let given = |path: &str, text: &str| json!({ "old_file_path": path, "new_file_contents": text });

        assert!(proposal(&given(binary.to_str().unwrap(), "x")).is_err());
        assert!(proposal(&given(home.path().to_str().unwrap(), "x")).is_err());
        assert!(proposal(&given("a.txt", "x")).is_err());
        #[cfg(windows)]
        assert!(proposal(&given(r"\\server\share\a.txt", "x")).is_err());
        let long = "x".repeat(FILE_MAX + 1);

        assert!(proposal(&given(home.path().join("n").to_str().unwrap(), &long)).is_err());
    }

    #[test]
    fn claude_is_told_what_is_seen_once_it_listens_and_when_it_is_not_any_more() {
        let home = tempfile::tempdir().unwrap();
        let ides = Ides::default();
        let env = ides
            .open("p1", home.path(), Person::new(Verdict::Reject))
            .unwrap()
            .env;
        let seen = Seen {
            path: "/a/b.ts".into(),
            text: "let".into(),
            start: (2, 0),
            end: (2, 3),
        };

        ides.show("p1", Some(seen));
        tauri::async_runtime::block_on(async {
            let mut socket = connect(&env, home.path(), |_| {}).await.unwrap();

            say(&mut socket, json!({ "method": "ide_connected", "params": { "pid": 1 } })).await;

            let told = hear(&mut socket).await;

            assert_eq!(told["method"], "selection_changed");
            assert_eq!(told["params"]["text"], "let");
            assert_eq!(told["params"]["selection"]["start"]["line"], 2);
            ides.show("p1", None);
            assert_eq!(hear(&mut socket).await["params"]["filePath"], "");
        });
    }

    #[test]
    fn a_file_with_secrets_or_of_elsewhere_is_not_told() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("work");

        std::fs::create_dir_all(&root).unwrap();
        for name in ["work/a.ts", "work/.env", "work/id_rsa", "other.ts"] {
            std::fs::write(dir.path().join(name), "x").unwrap();
        }

        let share = |name: &str, text: &str| {
            shareable(
                &root,
                Seen {
                    path: dir.path().join(name).to_string_lossy().into_owned(),
                    text: text.into(),
                    ..Seen::default()
                },
            )
        };

        assert!(share("work/a.ts", "x").is_some());
        assert!(share("work/.env", "x").is_none());
        assert!(share("work/id_rsa", "x").is_none());
        assert!(share("other.ts", "x").is_none());
        assert!(share("work/a.ts", &"é".repeat(SHARED_MAX)).unwrap().text.len() < SHARED_MAX);
    }

    #[test]
    fn only_the_files_of_an_app_that_ended_are_swept() {
        let home = tempfile::tempdir().unwrap();
        let dir = folder(home.path());

        std::fs::create_dir_all(&dir).unwrap();
        for (name, told) in [
            ("1.lock", json!({ "ideName": NAME, "pid": 11 })),
            ("2.lock", json!({ "ideName": NAME, "pid": 22 })),
            ("3.lock", json!({ "ideName": "Visual Studio Code", "pid": 11 })),
        ] {
            std::fs::write(dir.join(name), told.to_string()).unwrap();
        }
        std::fs::write(dir.join("4.lock"), "not ours").unwrap();
        sweep(home.path(), |pid| pid == 22);

        let mut left: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|file| file.file_name().to_string_lossy().into_owned())
            .collect();

        left.sort();
        assert_eq!(left, ["2.lock", "3.lock", "4.lock"]);
    }
}
