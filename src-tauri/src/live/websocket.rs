//! Messages both ways over a WebSocket: text, or bytes.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use futures_util::{Sink, SinkExt, Stream, StreamExt};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::{HeaderName, HeaderValue};
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, WebSocketConfig};
use tokio_tungstenite::tungstenite::{Error, Message as Frame};
use tokio_tungstenite::WebSocketStream;

use super::net::{as_shown, Net, Place, Wire};
use super::{
    Act, By, Details, End, Given, Io, Order, Orders, Outlet, Protocol, Way, MAX_TAKEN,
};
use crate::broker::Prepared;

/// The headers that make the connection: they are written here.
const OWN: [&str; 6] = [
    "connection",
    "host",
    "sec-websocket-extensions",
    "sec-websocket-key",
    "sec-websocket-version",
    "upgrade",
];
/// How long the other side has to hang up once it said goodbye.
const HANG_UP: Duration = Duration::from_secs(2);

/// Opens a WebSocket at an address over http. Gives what the server answered as well.
pub async fn connect(
    net: &Net,
    place: &Place,
    address: &str,
    headers: &[(String, String)],
) -> Result<(WebSocketStream<Wire>, Details), crate::error::AppError> {
    let address = address.replacen("http", "ws", 1);
    let failed = |error: &dyn std::fmt::Display| format!("the WebSocket was not opened: {error}");
    let mut request = address
        .as_str()
        .into_client_request()
        .map_err(|error| failed(&error))?;

    for (name, value) in headers {
        if OWN.contains(&name.to_ascii_lowercase().as_str()) {
            return Err(crate::error::AppError::new(
                "ws.header_owned",
                format!("the header {name} is written by the connection"),
            )
            .with("name", name.to_string()));
        }

        request.headers_mut().append(
            HeaderName::try_from(name.as_str()).map_err(|error| failed(&error))?,
            HeaderValue::try_from(value.as_str()).map_err(|error| failed(&error))?,
        );
    }
    request
        .headers_mut()
        .entry("user-agent")
        .or_insert(HeaderValue::from_static("vektora"));

    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_TAKEN))
        .max_frame_size(Some(MAX_TAKEN));
    let wire = net.connect(place, &[b"http/1.1"]).await?;
    let (socket, answer) =
        tokio_tungstenite::client_async_with_config(request, wire, Some(config))
            .await
            .map_err(|error| match error {
                Error::Http(answer) => {
                    let place = answer
                        .headers()
                        .get("location")
                        .and_then(|place| place.to_str().ok());

                    match place {
                        // what is secret would go along
                        Some(place) => format!(
                            "the server answered {}: it is at {place}, and is not followed there",
                            answer.status()
                        ),
                        None => format!("the server answered {}", answer.status()),
                    }
                }
                error => failed(&error),
            })?;
    let mut details: Details = vec![("status".into(), answer.status().as_u16().to_string())];

    details.extend(answer.headers().iter().map(|(name, value)| {
        (
            name.as_str().to_string(),
            String::from_utf8_lossy(value.as_bytes()).into_owned(),
        )
    }));

    Ok((socket, details))
}

/// How a connection ended, by what the other side said when it closed.
pub fn end_of(frame: Option<CloseFrame>, was_asked: bool) -> End {
    let by = if was_asked { By::You } else { By::Server };

    match frame {
        Some(frame) => End::new(by, u16::from(frame.code).to_string(), frame.reason.as_str()),
        None => End::new(by, "", ""),
    }
}

/// Reads what comes until the other side hangs up.
async fn listen(
    mut stream: impl Stream<Item = Result<Frame, Error>> + Unpin,
    outlet: &Outlet,
    is_leaving: &AtomicBool,
) -> Result<End, crate::error::AppError> {
    let mut goodbye = None;

    loop {
        let next = match &goodbye {
            Some(frame) => match tokio::time::timeout(HANG_UP, stream.next()).await {
                Ok(next) => next,
                Err(_) => return Ok(end_of(Option::clone(frame), is_leaving.load(Ordering::Relaxed))),
            },
            None => stream.next().await,
        };

        match next {
            Some(Ok(Frame::Text(text))) => {
                outlet.message(Given::new(Way::In, "", text.as_bytes(), false));
            }
            Some(Ok(Frame::Binary(data))) => {
                outlet.message(Given::new(Way::In, "", &data, true));
            }
            Some(Ok(Frame::Close(frame))) => goodbye = Some(frame),
            Some(Ok(_)) => {}
            None | Some(Err(Error::ConnectionClosed | Error::AlreadyClosed)) => {
                return Ok(end_of(goodbye.flatten(), is_leaving.load(Ordering::Relaxed)));
            }
            Some(Err(_)) if goodbye.is_some() || is_leaving.load(Ordering::Relaxed) => {
                return Ok(end_of(goodbye.flatten(), is_leaving.load(Ordering::Relaxed)));
            }
            Some(Err(error)) => return Err(crate::error::AppError::new(
                "live.lost",
                format!("the connection was lost: {error}"),
            )),
        }
    }
}

/// A message as it goes: bytes only when they are no text, or when it is asked.
fn frame_of(order: &Order) -> Result<Frame, crate::error::AppError> {
    match (order.message.act, order.message.is_binary) {
        (Act::Subscribe | Act::Unsubscribe, _) => {
            Err(crate::error::AppError::new(
                "ws.no_subscriptions",
                "a WebSocket has no subscriptions: send a message",
            ))
        }
        (_, false) => match order.text() {
            Ok(text) => Ok(Frame::text(text)),
            Err(_) => Ok(Frame::binary(order.data.clone())),
        },
        (_, true) => Ok(Frame::binary(order.data.clone())),
    }
}

/// Sends what there is to send until there is no more, and says goodbye.
async fn say(
    mut sink: impl Sink<Frame, Error = Error> + Unpin,
    orders: &mut Orders,
    outlet: &Outlet,
    is_leaving: &AtomicBool,
) -> Result<(), crate::error::AppError> {
    while let Some(sending) = orders.next().await {
        if sending.order.message.act == Act::End {
            sending.answer(Ok(()));
            break;
        }

        let frame = match frame_of(&sending.order) {
            Ok(frame) => frame,
            Err(error) => {
                sending.answer(Err(error));
                continue;
            }
        };

        // told before it goes: what answers it comes after
        outlet.message(Given::new(
            Way::Out,
            "",
            &sending.order.data,
            sending.order.message.is_binary,
        ));

        if let Err(error) = sink.send(frame).await {
            let why = format!("the message could not be sent: {error}");

            sending.answer(Err(why.clone().into()));

            return Err(why.into());
        }
        sending.answer(Ok(()));
    }

    is_leaving.store(true, Ordering::Relaxed);

    let _ = sink.close().await;

    Ok(())
}

/// Opens a WebSocket and speaks over it until one of the two closes it.
pub async fn talk(
    net: &Net,
    prepared: &Prepared,
    place: &Place,
    mut io: Io,
) -> Result<End, crate::error::AppError> {
    for order in io.orders.saved() {
        frame_of(order)?;
    }

    let (socket, details) = connect(net, place, &prepared.url, &prepared.headers).await?;

    io.open(&as_shown(Protocol::WebSocket, &prepared.url), details);

    let (sink, stream) = socket.split();
    let is_leaving = AtomicBool::new(false);
    let outlet = io.outlet.clone();
    let heard = listen(stream, &outlet, &is_leaving);
    let said = async {
        match say(sink, &mut io.orders, &outlet, &is_leaving).await {
            // the other side has the last word
            Ok(()) => std::future::pending().await,
            // why it was lost is better known by who reads
            Err(error) => {
                tokio::time::sleep(HANG_UP).await;

                Err(error)
            }
        }
    };

    tokio::select! {
        biased;
        end = heard => end,
        end = said => end,
    }
}

#[cfg(test)]
mod tests {
    use super::super::bench::{assert_clean, block, serve, tls, whose, Bench, Told, TOKEN};
    use super::super::{Kind, LiveEvent, LiveManager, Outgoing};
    use super::*;
    use parking_lot::Mutex;
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio_tungstenite::accept_async;

    type Seen = Arc<Mutex<Vec<String>>>;

    /// A server that says back what it is told, and keeps it. `split …` comes back in two
    /// messages, cut in the middle of it; `bye` closes.
    async fn echo() -> (u16, Seen) {
        let seen = Seen::default();
        let keep = seen.clone();
        let port = serve(move |stream| {
            let keep = keep.clone();

            async move { answer(stream, &keep).await }
        })
        .await;

        (port, seen)
    }

    async fn answer(stream: impl AsyncRead + AsyncWrite + Unpin, seen: &Seen) {
        let mut socket = accept_async(stream).await.unwrap();

        while let Some(Ok(frame)) = socket.next().await {
            match &frame {
                Frame::Text(text) => {
                    seen.lock().push(text.as_str().into());

                    if text.as_str() == "bye" {
                        let frame = CloseFrame {
                            code: 4001.into(),
                            reason: "enough".into(),
                        };

                        let _ = socket.close(Some(frame)).await;
                    } else if let Some(text) = text.as_str().strip_prefix("split ") {
                        let (first, second) = text.split_at(text.len() / 2);

                        socket.send(Frame::text(first)).await.unwrap();
                        socket.send(Frame::text(second)).await.unwrap();
                    } else {
                        let _ = socket.send(frame).await;
                    }
                }
                Frame::Binary(_) => {
                    let _ = socket.send(frame).await;
                }
                Frame::Close(_) => seen.lock().push("closed".into()),
                _ => {}
            }
        }
        seen.lock().push("gone".into());
    }

    use tokio::io::{AsyncRead, AsyncWrite};

    async fn until(seen: &Seen, what: &str) {
        for _ in 0..1000 {
            if seen.lock().iter().any(|one| one == what) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("{what} never came: {:?}", seen.lock());
    }

    #[test]
    fn text_and_bytes_go_and_come_until_it_is_closed() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = echo().await;

            std::fs::write(bench.dir.path().join("frame.bin"), [0xff, 0, 1]).unwrap();

            let told = bench
                .open(&format!(
                    "@who = Ana\nWEBSOCKET ws://127.0.0.1:{port}/a\n\nhi {{{{who}}}}\n===\n< frame.bin"
                ))
                .await
                .unwrap();

            bench.say("{{who}} again").await.unwrap();
            bench
                .send(Outgoing {
                    text: "aGk=".into(),
                    is_binary: true,
                    ..Outgoing::default()
                })
                .await
                .unwrap();
            assert_eq!(told.came(4).await, ["hi Ana", "/wAB", "Ana again", "aGk="]);

            let messages = told.messages();

            assert!(matches!(&told.events()[0], LiveEvent::Open { url, .. } if url.starts_with("ws://127")));
            assert_eq!(messages[0].way, Way::Out);
            assert_eq!(messages.iter().filter(|one| one.kind == Kind::Binary).count(), 4);

            bench.close();

            assert_eq!(told.end().await.by, By::You);
            until(&seen, "closed").await;
            until(&seen, "gone").await;
            assert_eq!(bench.manager.count(), 0);
            assert!(bench.say("late").await.unwrap_err().contains("closed"));
        });
    }

    #[test]
    fn what_the_server_says_when_it_closes_is_told() {
        block(async {
            let bench = Bench::new();
            let (port, _) = echo().await;
            let told = bench
                .open(&format!("WEBSOCKET ws://127.0.0.1:{port}\n\nbye"))
                .await
                .unwrap();
            let end = told.end().await;

            assert_eq!((end.by, end.code.as_str(), end.text.as_str()), (By::Server, "4001", "enough"));
        });
    }

    #[test]
    fn a_secret_goes_and_is_taken_out_of_what_comes_also_when_it_comes_in_two() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = echo().await;
            let told = bench
                .open(&format!(
                    "WEBSOCKET ws://127.0.0.1:{port}/?k={{{{secret:TOKEN}}}}\nX-Key: {{{{secret:TOKEN}}}}\n\nsplit {{{{secret:TOKEN}}}}"
                ))
                .await
                .unwrap();

            assert_eq!(told.came(2).await, ["[secret:TOKEN]", "[secret:TOKEN]"]);
            // one that the request did not name, from now on
            bench.say(r#"{"a":"{{secret:TOKEN}}"}"#).await.unwrap();
            assert_eq!(told.came(3).await[2], r#"{"a":"[secret:TOKEN]"}"#);
            assert_eq!(seen.lock()[0], format!("split {TOKEN}"));
            assert_clean(&told);
        });
    }

    #[test]
    fn a_secret_does_not_go_where_it_may_not() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = echo().await;
            let here = format!("WEBSOCKET ws://127.0.0.1:{port}");

            for text in [
                format!("{here}\nX: {{{{secret:OTHER}}}}"),
                format!("{here}?a={{{{secret:OTHER}}}}"),
                format!("{here}\n\n{{{{secret:OTHER}}}}"),
                format!("@a = {{{{secret:OTHER}}}}\n{here}\n\n{{{{a}}}}"),
            ] {
                assert!(bench.refused(&text).contains("may not be sent to 127.0.0.1"));
            }
            assert!(bench
                .refused("WEBSOCKET ws://api.example.com\n\n{{secret:OTHER}}")
                .contains("without TLS"));
            assert!(bench
                .refused("WEBSOCKET wss://{{secret:OTHER}}.example.com")
                .contains("part of the host"));

            let told = bench.open(&here).await.unwrap();
            let error = bench.say("{{secret:OTHER}}").await.unwrap_err();

            assert!(error.contains("may not be sent"), "{error}");
            bench.say("after").await.unwrap();
            assert_eq!(told.came(1).await, ["after"]);
            assert_eq!(*seen.lock(), ["after"]);
        });
    }

    #[test]
    fn what_is_asked_before_is_run_and_its_token_goes() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = echo().await;
            let login = serve(|mut stream: TcpStream| async move {
                let mut asked = [0; 2048];
                let _ = stream.read(&mut asked).await;
                let body = r#"{"token":"fresh-0123456789"}"#;

                let _ = stream
                    .write_all(
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        )
                        .as_bytes(),
                    )
                    .await;
            })
            .await;
            let told = bench
                .open(&format!(
                    "### login\n# @name login\n# @save FRESH = $.token secret 127.0.0.1\nGET http://127.0.0.1:{login}/\n\n### socket\n# @depends login\nWEBSOCKET 127.0.0.1:{port}\n\nI am {{{{secret:FRESH}}}}"
                ))
                .await
                .unwrap();

            assert_eq!(told.came(1).await, ["I am [secret:FRESH]"]);
            assert_eq!(*seen.lock(), ["I am fresh-0123456789"]);

            let error = bench.refused(&format!(
                "# @name a\nWEBSOCKET 127.0.0.1:{port}\n\n###\n# @depends a\nWEBSOCKET 127.0.0.1:{port}"
            ));

            assert!(error.contains("stays open"), "{error}");
        });
    }

    #[test]
    fn a_message_may_wait_for_the_server_to_speak() {
        block(async {
            let bench = Bench::new();
            let port = serve(|stream| async move {
                let mut socket = accept_async(stream).await.unwrap();
                let first = socket.next().await.unwrap().unwrap();

                // nothing else comes until this is said
                let early = tokio::time::timeout(Duration::from_millis(150), socket.next()).await;

                assert!(early.is_ok_and(|one| one.unwrap().unwrap().to_text().unwrap() == "person"));
                socket.send(first).await.unwrap();
                while let Some(Ok(frame)) = socket.next().await {
                    if frame.is_text() {
                        socket.send(frame).await.unwrap();
                    }
                }
            })
            .await;
            let told = bench
                .open(&format!(
                    "WEBSOCKET ws://127.0.0.1:{port}\n\none\n=== wait-for-server\ntwo\n=== wait-for-server\nthree\n=== end"
                ))
                .await
                .unwrap();

            // what a person sends does not wait behind the ones of the file
            bench.say("person").await.unwrap();

            assert_eq!(told.came(3).await, ["one", "two", "three"]);
            assert_eq!(told.end().await.by, By::You);
        });
    }

    #[test]
    fn a_flood_is_told_in_parts_and_what_is_lost_is_said() {
        const COUNT: usize = 20_000;

        block(async {
            let bench = Bench::new();
            let port = serve(|stream| async move {
                let mut socket = accept_async(stream).await.unwrap();

                for number in 0..COUNT {
                    socket.feed(Frame::text(format!("{number}"))).await.unwrap();
                }
                let _ = socket.close(None).await;
                while socket.next().await.is_some() {}
            })
            .await;
            let told = bench
                .open(&format!("WEBSOCKET ws://127.0.0.1:{port}"))
                .await
                .unwrap();

            assert_eq!(told.end().await.by, By::Server);

            let came = told.messages();
            let lost: usize = told
                .events()
                .iter()
                .map(|event| match event {
                    LiveEvent::Dropped { messages, .. } => *messages,
                    _ => 0,
                })
                .sum();

            assert!(lost > 0);
            assert_eq!(came.len() + lost, COUNT);
            assert_eq!(came.last().unwrap().text, (COUNT - 1).to_string());
            assert_eq!(came.last().unwrap().number, COUNT as u64);
        });
    }

    #[test]
    fn a_server_that_never_answers_is_given_up_on() {
        block(async {
            let bench = Arc::new(Bench::new());
            let gone = Arc::new(Mutex::new(0));
            let count = gone.clone();
            let port = serve(move |mut stream| {
                let count = count.clone();

                async move {
                    let mut asked = [0; 1024];

                    while stream.read(&mut asked).await.is_ok_and(|size| size > 0) {}
                    *count.lock() += 1;
                }
            })
            .await;
            let started = std::time::Instant::now();
            let error = bench
                .open(&format!("# @timeout 200\nWEBSOCKET ws://127.0.0.1:{port}"))
                .await
                .err()
                .unwrap();

            assert!(error.contains("no answer in 0.2 s"), "{error}");

            // and with no limit so short, it is closed while it opens
            let opening = {
                let bench = bench.clone();

                tokio::spawn(async move {
                    bench
                        .open(&format!("WEBSOCKET ws://127.0.0.1:{port}"))
                        .await
                        .err()
                })
            };

            tokio::time::sleep(Duration::from_millis(200)).await;
            bench.close();
            assert_eq!(opening.await.unwrap().as_deref(), Some("it was cancelled"));
            assert!(started.elapsed() < Duration::from_secs(5));
            assert_eq!(bench.manager.count(), 0);

            tokio::time::sleep(Duration::from_millis(100)).await;
            assert_eq!(*gone.lock(), 2);
        });
    }

    #[test]
    fn it_ends_with_its_tab_and_its_window_and_only_with_them() {
        block(async {
            let bench = Bench::new();
            let (port, _) = echo().await;
            let text = format!("WEBSOCKET ws://127.0.0.1:{port}");
            let of = |id: &str, pane: &str, window: &str| super::super::Whose {
                id: id.into(),
                pane: pane.into(),
                window: window.into(),
            };
            let mut all: Vec<Told> = Vec::new();

            for (id, pane, window) in [("a", "1", "main"), ("b", "2", "main"), ("c", "1", "w2")] {
                all.push(bench.open_as(of(id, pane, window), &text).await.unwrap());
            }

            // another window neither speaks for it nor closes it
            assert!(bench.manager.send("w2", "a", Outgoing::default()).await.is_err());
            bench.manager.close("w2", "a");
            bench.manager.close_pane("main", "1");
            all[0].end().await;
            assert_eq!(bench.manager.count(), 2);

            bench.manager.close_window("main");
            all[1].end().await;
            assert_eq!(bench.manager.count(), 1);

            // one that takes its name takes its place
            let again = bench.open_as(of("c", "1", "w2"), &text).await.unwrap();

            all[2].end().await;
            assert_eq!(bench.manager.count(), 1);
            bench.manager.close_window("w2");
            again.end().await;
        });
    }

    #[test]
    fn it_is_not_followed_elsewhere() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = echo().await;
            let moved = serve(move |mut stream| async move {
                let mut asked = [0; 2048];
                let _ = stream.read(&mut asked).await;
                let answer = format!(
                    "HTTP/1.1 302 Found\r\nLocation: ws://localhost:{port}/?k={TOKEN}\r\nContent-Length: 0\r\n\r\n"
                );
                let _ = stream.write_all(answer.as_bytes()).await;
                let _ = stream.read(&mut asked).await;
            })
            .await;
            let error = bench
                .open(&format!(
                    "# @follow\nWEBSOCKET ws://127.0.0.1:{moved}\nX: {{{{secret:TOKEN}}}}"
                ))
                .await
                .err()
                .unwrap();

            assert!(error.contains("not followed there") && error.contains("[secret:TOKEN]"));
            assert!(!error.contains(TOKEN), "{error}");
            assert!(seen.lock().is_empty());
        });
    }

    #[test]
    fn over_tls_only_with_a_certificate_that_is_trusted() {
        block(async {
            let (acceptor, config) = tls(&[]);
            let seen = Seen::default();
            let keep = seen.clone();
            let port = serve(move |stream| {
                let (acceptor, keep) = (acceptor.clone(), keep.clone());

                async move {
                    if let Ok(stream) = acceptor.accept(stream).await {
                        answer(stream, &keep).await;
                    }
                }
            })
            .await;
            let text = format!("WEBSOCKET wss://127.0.0.1:{port}\n\nhi {{{{secret:TOKEN}}}}");
            let error = Bench::new().open(&text).await.err().unwrap();

            assert!(error.contains("could not connect"), "{error}");
            assert!(seen.lock().is_empty());

            let bench = Bench::with(LiveManager::with_net(super::super::net::Net::trusting(
                config,
            )));
            let told = bench.open(&text).await.unwrap();

            assert_eq!(told.came(1).await, ["hi [secret:TOKEN]"]);
        });
    }

    #[test]
    fn a_message_is_not_the_one_of_another_protocol() {
        block(async {
            let bench = Bench::new();
            let (port, _) = echo().await;
            let error = bench
                .open(&format!("WEBSOCKET ws://127.0.0.1:{port}\nUpgrade: x"))
                .await
                .err()
                .unwrap();

            assert!(error.contains("written by the connection"));

            let told = bench
                .open_as(whose("a"), &format!("WEBSOCKET ws://127.0.0.1:{port}"))
                .await
                .unwrap();
            let asked = bench
                .send(Outgoing {
                    act: Act::Subscribe,
                    topic: "a".into(),
                    ..Outgoing::default()
                })
                .await;

            assert!(asked.is_err());
            assert_eq!(told.messages().len(), 0);
        });
    }
}
