//! Events a server sends over http, one after another, for as long as it wants.
//!
//! They are read from an answer of the broker: one asked for as `SSE`, or any other whose
//! type says that it is a stream of events.

use std::io::Read;
use std::sync::Arc;

use tokio::sync::mpsc;

use super::{By, Details, End, Given, Io, Way};
use crate::broker::{self, Answer, Closer, Prepared, Response};

/// The type an answer of events has.
pub const TYPE: &str = "text/event-stream";
/// How many pieces of an answer may wait to be read as events.
const PIECES: usize = 16;

/// An event of a server.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Event {
    /// Its kind; empty for the usual one.
    pub name: String,
    pub data: String,
    pub id: Option<String>,
    /// How long the server asks to wait before connecting again.
    pub retry: Option<u64>,
}

/// Reads events out of an answer that comes in pieces.
#[derive(Default)]
pub struct Parser {
    /// What came of a line that has not ended.
    line: Vec<u8>,
    event: Event,
    has_data: bool,
    /// Whether the last piece ended with a CR: an LF after it is of the same end of line.
    is_after_cr: bool,
    is_started: bool,
}

impl Parser {
    /// The events that end with a piece. An error when one is too large to be taken.
    pub fn push(&mut self, piece: &[u8]) -> Result<Vec<Event>, crate::error::AppError> {
        let mut events = Vec::new();

        for byte in piece {
            let is_after_cr = std::mem::replace(&mut self.is_after_cr, *byte == b'\r');

            match byte {
                b'\n' if is_after_cr => {}
                b'\n' | b'\r' => events.extend(self.end_line()),
                _ => self.line.push(*byte),
            }
            if self.line.len() + self.event.data.len() > super::MAX_TAKEN {
                return Err(crate::error::AppError::new(
                    "live.too_large",
                    "an event of the server is too large",
                ));
            }
        }

        Ok(events)
    }

    fn end_line(&mut self) -> Option<Event> {
        let line = std::mem::take(&mut self.line);
        let mut line = String::from_utf8_lossy(&line).into_owned();

        if !std::mem::replace(&mut self.is_started, true) {
            line = line.trim_start_matches('\u{feff}').to_string();
        }

        if line.is_empty() {
            let event = std::mem::take(&mut self.event);

            // one with nothing to say is not an event
            return std::mem::take(&mut self.has_data).then_some(event);
        }

        let (field, value) = line.split_once(':').unwrap_or((&line, ""));
        let value = value.strip_prefix(' ').unwrap_or(value);

        match field {
            "event" => self.event.name = value.into(),
            "data" => {
                if self.has_data {
                    self.event.data.push('\n');
                }
                self.event.data.push_str(value);
                self.has_data = true;
            }
            "id" if !value.contains('\0') => self.event.id = Some(value.into()),
            "retry" => self.event.retry = value.parse().ok(),
            _ => {}
        }

        None
    }
}

/// Whether an answer is a stream of events, by its headers.
pub fn is_stream(headers: &[(String, String)]) -> bool {
    headers.iter().any(|(name, value)| {
        name.eq_ignore_ascii_case("content-type")
            && value
                .split(';')
                .next()
                .is_some_and(|kind| kind.trim().eq_ignore_ascii_case(TYPE))
    })
}

/// Reads an answer to its end, or until nobody wants more of it.
fn pump(mut body: Box<dyn Read + Send>, pieces: &mpsc::Sender<Result<Vec<u8>, String>>) {
    let mut buffer = vec![0; 16 * 1024];

    loop {
        let piece = match body.read(&mut buffer) {
            Ok(0) => return,
            Ok(length) => Ok(buffer[..length].to_vec()),
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) => Err(error.to_string()),
        };
        let is_over = piece.is_err();

        if pieces.blocking_send(piece).is_err() || is_over {
            return;
        }
    }
}

/// Closes an answer that is being read when whoever wanted it goes.
struct Hold(Arc<Closer>);

impl Drop for Hold {
    fn drop(&mut self) {
        self.0.close();
    }
}

/// Follows the events of an answer the broker already got, until it ends.
pub async fn follow(
    answer: Response,
    body: Box<dyn Read + Send>,
    closer: Arc<Closer>,
    url: String,
    mut io: Io,
) -> Result<End, crate::error::AppError> {
    let hold = Hold(closer);
    let (sender, mut pieces) = mpsc::channel(PIECES);
    let mut parser = Parser::default();
    let mut details: Details = vec![("status".into(), answer.status.to_string())];

    std::thread::spawn(move || pump(body, &sender));
    details.extend(answer.headers);
    io.open(&url, details);

    loop {
        tokio::select! {
            piece = pieces.recv() => match piece {
                None => return Ok(End::new(By::Server, "", "")),
                Some(Err(error)) => return Err(crate::error::AppError::new(
                    "sse.no_read",
                    format!("the events could not be read: {error}"),
                )),
                Some(Ok(piece)) => {
                    for event in parser.push(&piece)? {
                        let mut details = Vec::new();

                        details.extend(event.id.map(|id| ("id".to_string(), id)));
                        details.extend(event.retry.map(|time| ("retry".to_string(), time.to_string())));
                        io.outlet.message(
                            Given::new(Way::In, &event.name, event.data.as_bytes(), false).with(details),
                        );
                    }
                }
            },
            sending = io.orders.next() => match sending {
                Some(sending) => sending.answer(Err(crate::error::AppError::new(
                    "sse.only_listens",
                    "SSE only listens",
                ))),
                None => {
                    drop(hold);

                    return Ok(End::by_you());
                }
            },
        }
    }
}

/// Asks for the events of an address and follows them.
pub async fn talk(prepared: Prepared, io: Io) -> Result<End, crate::error::AppError> {
    let closer = Arc::new(Closer::default());
    // when this is left before there is an answer, the request is broken
    let hold = Hold(closer.clone());
    let url = prepared.url.clone();
    let asked = closer.clone();
    let answer = tauri::async_runtime::spawn_blocking(move || {
        broker::exchange(&prepared, Some(&asked))
    })
    .await
    .map_err(|_| "the request could not be made".to_string())??;

    match answer {
        Answer::Stream(answer, body) => {
            let end = follow(answer, body, closer, url, io).await;

            drop(hold);

            end
        }
        Answer::Whole(answer) => Err(format!(
            "it answered {} with {}, not with events",
            answer.status,
            answer
                .headers
                .iter()
                .find(|(name, _)| name.eq_ignore_ascii_case("content-type"))
                .map_or("no type", |(_, kind)| kind.as_str())
        ).into()),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    use parking_lot::Mutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    use super::super::bench::{assert_clean, block, details, serve, whose, Bench, Told, TOKEN};
    use super::super::{Line, LiveManager};
    use super::*;
    use crate::config::HttpConfig;
    use crate::http_run::{run_streaming, Call, Step, Streams};

    const HEAD: &str =
        "HTTP/1.1 200 OK\r\nContent-Type: Text/Event-Stream; charset=utf-8\r\nConnection: close\r\n\r\n";

    #[test]
    fn events_are_read_however_they_are_cut() {
        let text = "\u{feff}: a comment\nevent: say\nid: 7\nretry: 1500\ndata: one\ndata:two\r\ndata\r\n\r\ndata: é\r\r\nevent: empty\n\nid: a\0b\ndata:  x\n\nwhatever: 1\ndata: not ended";
        let expected = [
            Event {
                name: "say".into(),
                data: "one\ntwo\n".into(),
                id: Some("7".into()),
                retry: Some(1500),
            },
            Event {
                data: "é".into(),
                ..Event::default()
            },
            Event {
                data: " x".into(),
                ..Event::default()
            },
        ];

        for size in 1..text.len() {
            let mut parser = Parser::default();
            let events: Vec<Event> = text
                .as_bytes()
                .chunks(size)
                .flat_map(|piece| parser.push(piece).unwrap())
                .collect();

            assert_eq!(events, expected, "in pieces of {size}");
        }
    }

    #[test]
    fn a_line_that_never_ends_is_not_kept_forever() {
        let mut parser = Parser::default();
        let piece = vec![b'a'; 1024 * 1024];

        assert!((0..20).any(|_| parser.push(&piece).is_err()));
    }

    /// A server that keeps what it was asked, says some pieces and waits until it is left.
    async fn events(head: String, pieces: Vec<String>) -> (u16, Arc<Mutex<Vec<String>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let keep = seen.clone();
        let port = serve(move |mut stream: TcpStream| {
            let (keep, head, pieces) = (keep.clone(), head.clone(), pieces.clone());

            async move {
                let mut asked = vec![0; 4096];
                let length = stream.read(&mut asked).await.unwrap_or_default();

                keep.lock()
                    .push(String::from_utf8_lossy(&asked[..length]).into_owned());
                if stream.write_all(head.as_bytes()).await.is_err() {
                    return;
                }
                for piece in pieces {
                    if stream.write_all(piece.as_bytes()).await.is_err() {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(15)).await;
                }

                // what is left of what it was asked, until nobody is there
                while stream.read(&mut asked).await.is_ok_and(|length| length > 0) {}
                keep.lock().push("left".into());
            }
        })
        .await;

        (port, seen)
    }

    async fn left(seen: &Mutex<Vec<String>>) {
        for _ in 0..1000 {
            if seen.lock().last().is_some_and(|one| one == "left") {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("the server was not left: {:?}", seen.lock());
    }

    #[test]
    fn events_come_until_it_is_closed_and_secrets_cut_in_two_do_not() {
        block(async {
            let bench = Bench::new();
            let (first, second) = TOKEN.split_at(6);
            let (port, seen) = events(
                HEAD.replace("\r\n\r\n", &format!("\r\nX-Echo: {TOKEN}\r\n\r\n")),
                vec![
                    format!("event: a\nid: 1\ndata: x {first}"),
                    format!("{second} y\n\n"),
                    format!("data: {first}\n\n"),
                    format!("data: {second}\n\nevent: b\ndata: end\n\n"),
                ],
            )
            .await;
            let told = bench
                .open(&format!(
                    "SSE http://127.0.0.1:{port}/e\nX-Key: {{{{secret:TOKEN}}}}"
                ))
                .await
                .unwrap();
            let came = told.came(4).await;
            let messages = told.messages();

            assert_eq!(came, ["x [secret:TOKEN] y", "[secret:TOKEN]", "[secret:TOKEN]", "end"]);
            assert_eq!((messages[0].label.as_str(), messages[3].label.as_str()), ("a", "b"));
            assert_eq!(details(&told.events()[0])["x-echo"], "[secret:TOKEN]");
            assert_clean(&told);
            assert!(seen.lock()[0].contains(TOKEN));
            assert!(seen.lock()[0]
                .to_ascii_lowercase()
                .contains("accept: text/event-stream"));
            assert!(bench.say("x").await.unwrap_err().contains("only listens"));

            bench.close();
            assert_eq!(told.end().await.by, By::You);
            left(&seen).await;
        });
    }

    #[test]
    fn what_is_not_a_stream_of_events_is_not_one() {
        block(async {
            let bench = Bench::new();
            let (port, _) = events(
                "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}".into(),
                Vec::new(),
            )
            .await;
            let error = bench
                .open(&format!("SSE http://127.0.0.1:{port}"))
                .await
                .err()
                .unwrap();

            assert!(error.contains("403") && error.contains("application/json"), "{error}");
        });
    }

    #[test]
    fn a_server_that_never_answers_is_given_up_on() {
        block(async {
            let bench = Arc::new(Bench::new());
            let (port, seen) = events(String::new(), Vec::new()).await;
            let error = bench
                .open(&format!("# @timeout 200\nSSE http://127.0.0.1:{port}"))
                .await
                .err()
                .unwrap();

            assert!(!error.is_empty());
            left(&seen).await;

            let opening = {
                let bench = bench.clone();

                tokio::spawn(async move {
                    bench.open(&format!("SSE http://127.0.0.1:{port}")).await.err()
                })
            };

            tokio::time::sleep(Duration::from_millis(200)).await;
            bench.close();
            assert_eq!(opening.await.unwrap().as_deref(), Some("it was cancelled"));
            left(&seen).await;
            assert_eq!(bench.manager.count(), 0);
        });
    }

    #[test]
    fn a_flood_of_events_is_told_in_parts() {
        block(async {
            let bench = Bench::new();
            let many: String = (0..20_000).map(|number| format!("data: {number}\n\n")).collect();
            let (port, _) = events(HEAD.into(), vec![many, "data: last\n\n".into()]).await;
            let told = bench
                .open(&format!("SSE http://127.0.0.1:{port}"))
                .await
                .unwrap();

            told.until(|events| {
                events.iter().find(|event| {
                    matches!(event, super::super::LiveEvent::Message(one) if one.text == "last" && one.number == 20_001)
                })
                .map(|_| ())
            })
            .await;
            bench.close();
            told.end().await;

            let lost: usize = told
                .events()
                .iter()
                .map(|event| match event {
                    super::super::LiveEvent::Dropped { messages, .. } => *messages,
                    _ => 0,
                })
                .sum();

            assert!(lost > 0);
            assert_eq!(told.messages().len() + lost, 20_001);
        });
    }

    #[test]
    fn a_secret_does_not_follow_the_server_elsewhere() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = events(HEAD.into(), vec!["data: hi\n\n".into()]).await;
            let (moved, _) = events(
                format!("HTTP/1.1 307 Moved\r\nLocation: http://localhost:{port}/\r\nContent-Length: 0\r\n\r\n"),
                Vec::new(),
            )
            .await;
            let result = bench
                .open(&format!(
                    "# @follow\nSSE http://127.0.0.1:{moved}\nX-Key: {{{{secret:TOKEN}}}}"
                ))
                .await;

            // whether it goes there or not, the secret does not
            assert!(seen.lock().iter().all(|asked| !asked.contains(TOKEN)));
            if let Ok(told) = result {
                assert_clean(&told);
            }
            assert!(bench
                .refused(&format!("SSE http://127.0.0.1:{port}/?k={{{{secret:OTHER}}}}"))
                .contains("may not be sent"));
        });
    }

    /// Runs an ordinary request, following it when it turns out to be a stream.
    async fn run(bench: &Arc<Bench>, text: String, is_cancelled: Arc<AtomicBool>) -> (Vec<Step>, Told) {
        let told = Told::default();
        let (inner, tell) = (bench.clone(), told.tell());
        let steps = tokio::task::spawn_blocking(move || {
            let file = crate::http_file::parse(&text);
            let closer = Arc::new(Closer::default());
            let open = |answer: Response, body: Box<dyn Read + Send>, prepared: &Prepared| {
                if is_cancelled.load(Ordering::Relaxed) {
                    return Err("it was cancelled".to_string());
                }

                let line = Line {
                    hidden: prepared.hidden.clone(),
                    saved: Vec::new(),
                    filler: None,
                    timeout: None,
                };
                let (url, closer) = (prepared.url.clone(), closer.clone());

                tauri::async_runtime::block_on(inner.manager.run(
                    whose("a"),
                    line,
                    tell.clone(),
                    move |io| follow(answer, body, closer, url, io),
                ))
                .map_err(String::from)
            };
            let streams = Streams {
                closer: closer.clone(),
                open: &open,
            };

            run_streaming(
                &file,
                &Call::default(),
                &HttpConfig::default(),
                &inner.vault,
                &inner.session,
                &AtomicBool::new(false),
                Some(&streams),
            )
            .unwrap()
        })
        .await
        .unwrap();

        (steps, told)
    }

    #[test]
    fn an_ordinary_request_whose_answer_is_a_stream_is_followed() {
        block(async {
            let bench = Arc::new(Bench::with(LiveManager::default()));
            let (port, seen) = events(
                HEAD.into(),
                vec![format!("data: {TOKEN}\n\n"), "data: two\n\n".into()],
            )
            .await;
            let text = format!(
                "POST http://127.0.0.1:{port}/chat\nX-Key: {{{{secret:TOKEN}}}}\n\n{{\"stream\": true}}\n\n> {{% client.log(1) %}}"
            );
            let (steps, told) = run(&bench, text, Arc::default()).await;
            let answer = steps[0].response.as_ref().unwrap();

            assert!(steps[0].error.is_none() && answer.is_stream && answer.status == 200);
            assert!(steps[0].logs.iter().any(|line| line.contains("not run")));
            assert_eq!(told.came(2).await, ["[secret:TOKEN]", "two"]);
            assert_eq!(bench.manager.count(), 1);

            bench.close();
            assert_eq!(told.end().await.by, By::You);
            left(&seen).await;

            // any other answer is as it was
            let (port, _) = events(
                "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi".into(),
                Vec::new(),
            )
            .await;
            let (steps, told) =
                run(&bench, format!("GET http://127.0.0.1:{port}"), Arc::default()).await;

            assert!(!steps[0].response.as_ref().unwrap().is_stream);
            assert!(told.events().is_empty());
        });
    }
}
