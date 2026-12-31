//! Events with a name, as Socket.IO sends them, over a WebSocket.
//!
//! It speaks the protocol of Socket.IO 3 and 4 (Engine.IO 4), and nothing older. The path
//! of the address is the namespace, as in its own clients; where the server listens for
//! it is `/socket.io/` unless `Socket-IO-Path` says another, and `Socket-IO-Auth` is what
//! the server is told to be let in.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::Value;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::{Error, Message as Frame};
use url::Url;

use super::net::{Net, Place};
use super::websocket::{connect, end_of};
use super::{Act, By, Details, End, Given, Io, Order, Way, MAX_TAKEN};
use crate::broker::Prepared;

const PATH_OPTION: &str = "socket-io-path";
const AUTH_OPTION: &str = "socket-io-auth";
/// How many pieces of bytes an event may bring.
const MAX_PIECES: usize = 64;

/// A packet of Socket.IO, inside one of Engine.IO.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Packet<'a> {
    kind: u8,
    pieces: usize,
    namespace: &'a str,
    id: Option<u64>,
    data: &'a str,
}

/// Reads `51-/admin,12["name",…]`: the kind, how many pieces of bytes follow, the
/// namespace, the number to confirm it by, and what it says.
fn read_packet(text: &str) -> Option<Packet<'_>> {
    let kind = text.bytes().next().filter(u8::is_ascii_digit)?;
    let mut rest = &text[1..];
    let mut pieces = 0;

    if matches!(kind, b'5' | b'6') {
        let (count, after) = rest.split_once('-')?;

        pieces = count.parse().ok().filter(|count| *count <= MAX_PIECES)?;
        rest = after;
    }

    let namespace = if rest.starts_with('/') {
        let (name, after) = rest.split_once(',').unwrap_or((rest, ""));

        rest = after;

        // what its clients call it by may bring parameters
        name.split('?').next().unwrap_or(name)
    } else {
        "/"
    };
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    let id = rest[..digits].parse().ok();

    Some(Packet {
        kind,
        pieces,
        namespace,
        id,
        data: &rest[digits..],
    })
}

/// How a packet of a namespace begins.
fn head(kind: char, namespace: &str) -> String {
    if namespace == "/" {
        format!("4{kind}")
    } else {
        format!("4{kind}{namespace},")
    }
}

/// The name of an event and its arguments, out of `["name", …]`, both as they came.
fn split_event(data: &str) -> Option<(String, String)> {
    let mut values = serde_json::Deserializer::from_str(data.trim().strip_prefix('[')?).into_iter::<Value>();
    let name = values.next()?.ok()?;
    let rest = data.trim().strip_prefix('[')?[values.byte_offset()..].trim_start();
    let rest = rest.strip_prefix(',').unwrap_or(rest).trim_start();
    // the whole of it is JSON: what is cut out of it is too
    serde_json::from_str::<Vec<Value>>(data).ok()?;

    Some((
        name.as_str().map_or_else(|| name.to_string(), String::from),
        format!("[{rest}"),
    ))
}

/// What is sent for a message: the kind of packet, the event it is told by, its data.
fn write_event(order: &Order) -> Result<(char, String, String), crate::error::AppError> {
    let message = &order.message;

    if matches!(message.act, Act::Subscribe | Act::Unsubscribe) {
        return Err(crate::error::AppError::new(
            "socketio.no_subscriptions",
            "Socket.IO has no subscriptions: send an event",
        ));
    }
    if message.is_binary {
        return Err(crate::error::AppError::new(
            "socketio.not_json",
            "Socket.IO sends events, with their arguments as JSON",
        ));
    }

    let text = order.text()?.trim();
    let parsed: Option<Value> = serde_json::from_str(text).ok();
    let list = match &parsed {
        _ if text.is_empty() => "[]".to_string(),
        Some(Value::Array(_)) => text.to_string(),
        Some(_) => format!("[{text}]"),
        None if message.event.is_empty() && message.reply_to.is_none() => {
            return Err("an event is written as [\"name\", argument, …]".into());
        }
        // words are one argument
        None => format!("[{}]", Value::from(text)),
    };

    if message.reply_to.is_some() {
        return Ok(('3', String::new(), list));
    }

    let data = if message.event.is_empty() {
        list
    } else {
        let name = Value::from(message.event.as_str());
        let rest = list.strip_prefix('[').unwrap_or_default().trim_start();

        if rest == "]" {
            format!("[{name}]")
        } else {
            format!("[{name},{rest}")
        }
    };
    let (name, _) = split_event(&data)
        .filter(|_| {
            serde_json::from_str::<Vec<Value>>(&data)
                .is_ok_and(|all| all.first().is_some_and(Value::is_string))
        })
        .ok_or("an event is written as [\"name\", argument, …]")?;

    Ok(('2', name, data))
}

/// Puts in the place each piece of bytes of an event has what it holds, as base64.
fn put_pieces(value: &mut Value, pieces: &[Vec<u8>]) {
    match value {
        Value::Object(fields) if fields.get("_placeholder") == Some(&Value::Bool(true)) => {
            let piece = fields
                .get("num")
                .and_then(Value::as_u64)
                .and_then(|at| pieces.get(usize::try_from(at).ok()?));

            if let Some(piece) = piece {
                *value = serde_json::json!({ "$binary": crate::files::base64(piece) });
            }
        }
        Value::Object(fields) => fields
            .values_mut()
            .for_each(|value| put_pieces(value, pieces)),
        Value::Array(values) => values
            .iter_mut()
            .for_each(|value| put_pieces(value, pieces)),
        _ => {}
    }
}

/// Where the server listens, the namespace, and the headers that go.
type Target = (String, String, Vec<(String, String)>);

fn target_of(prepared: &Prepared) -> Result<Target, crate::error::AppError> {
    let option = |name: &str| {
        prepared
            .headers
            .iter()
            .find(|(other, _)| other.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.clone())
    };
    let mut url = Url::parse(&prepared.url).map_err(|_| crate::error::AppError::new(
        "http.bad_address",
        "it is not an address",
    ))?;
    let namespace = match url.path().trim_end_matches('/') {
        "" => "/".to_string(),
        path if path.contains(',') => return Err(crate::error::AppError::new(
            "socketio.bad_namespace",
            "a namespace has no commas",
        )),
        path => path.to_string(),
    };
    let path = option(PATH_OPTION).unwrap_or_else(|| "/socket.io/".into());

    if path.contains(['?', '#']) {
        return Err(crate::error::AppError::new(
            "socketio.bad_path",
            "Socket-IO-Path is only a path",
        ));
    }

    let place = (url.host_str().map(String::from), url.port());

    url.set_path(&path);
    url.query_pairs_mut()
        .append_pair("EIO", "4")
        .append_pair("transport", "websocket");

    if place != (url.host_str().map(String::from), url.port()) {
        return Err(crate::error::AppError::new(
            "socketio.bad_path",
            "Socket-IO-Path is only a path",
        ));
    }

    let headers = prepared
        .headers
        .iter()
        .filter(|(name, _)| {
            ![PATH_OPTION, AUTH_OPTION].contains(&name.to_ascii_lowercase().as_str())
        })
        .cloned()
        .collect();

    Ok((url.into(), namespace, headers))
}

/// Connects to a namespace and speaks until one of the two closes it.
pub async fn talk(
    net: &Net,
    prepared: &Prepared,
    place: &Place,
    mut io: Io,
) -> Result<End, crate::error::AppError> {
    let (address, namespace, headers) = target_of(prepared)?;
    let auth = prepared
        .headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(AUTH_OPTION))
        .map(|(_, value)| value.as_str())
        .unwrap_or_default();

    if !auth.is_empty() && !serde_json::from_str::<Value>(auth).is_ok_and(|auth| auth.is_object()) {
        return Err("Socket-IO-Auth is a JSON object: {\"token\": …}".into());
    }
    for order in io.orders.saved().filter(|order| order.message.act != Act::End) {
        write_event(order)?;
    }

    let (socket, answer) = connect(net, place, &address, &headers).await?;
    let (mut sink, mut stream) = socket.split();
    let lost = |error: Error| format!("the connection was lost: {error}");
    // the server says first how often it will ask whether this side is there
    let hello = loop {
        match stream.next().await {
            Some(Ok(Frame::Text(text))) => break text.as_str().to_string(),
            Some(Ok(Frame::Close(frame))) => {
                return Err(crate::error::AppError::new(
                    "live.server_closed",
                    format!("the server closed it: {}", end_of(frame, false).text),
                ));
            }
            Some(Ok(_)) => {}
            Some(Err(error)) => return Err(lost(error).into()),
            None => return Err(crate::error::AppError::new(
                "live.server_closed",
                "the server closed it",
            )),
        }
    };
    let hello: Value = hello
        .strip_prefix('0')
        .and_then(|hello| serde_json::from_str(hello).ok())
        .ok_or(crate::error::AppError::new(
            "socketio.not_socketio",
            "the server does not speak Socket.IO 3 or 4",
        ))?;
    let time = |name: &str, usual: u64| hello[name].as_u64().unwrap_or(usual).min(3_600_000);
    let silence = Duration::from_millis(time("pingInterval", 25_000) + time("pingTimeout", 20_000));

    sink.send(Frame::text(format!("{}{auth}", head('0', &namespace))))
        .await
        .map_err(lost)?;

    let outlet = io.outlet.clone();
    let is_leaving = AtomicBool::new(false);
    // the answers to its questions, which go between the events
    let (pong, mut pongs) = mpsc::channel::<()>(4);
    // the events that wait to be confirmed, by their numbers
    let waiting = parking_lot::Mutex::new(HashMap::<u64, String>::new());
    let (joined, is_joined) = tokio::sync::oneshot::channel::<()>();
    let orders = &mut io.orders;
    let opening = (&io.opening, &io.outlet);
    let heard = async {
        let mut joined = Some(joined);
        // an event whose pieces of bytes have not all come
        let mut partial: Option<(String, usize, Vec<Vec<u8>>)> = None;

        loop {
            let next = match tokio::time::timeout(silence, stream.next()).await {
                Ok(next) => next,
                Err(_) => {
                    return Ok(End::new(By::Error, "", "the server went silent"));
                }
            };
            let was_asked = is_leaving.load(Ordering::Relaxed);
            let whole = match next {
                Some(Ok(Frame::Text(text))) => {
                    let text = text.as_str();

                    match text.bytes().next() {
                        Some(b'2') => {
                            let _ = pong.try_send(());
                            continue;
                        }
                        Some(b'1') => return Ok(end_of(None, was_asked)),
                        Some(b'4') => (text[1..].to_string(), Vec::new()),
                        _ => continue,
                    }
                }
                Some(Ok(Frame::Binary(data))) => {
                    let Some((_, count, pieces)) = &mut partial else {
                        continue;
                    };

                    pieces.push(data.to_vec());
                    if pieces.iter().map(Vec::len).sum::<usize>() > MAX_TAKEN {
                        return Err(crate::error::AppError::new(
                            "live.too_large",
                            "an event of the server is too large",
                        ));
                    }
                    if pieces.len() < *count {
                        continue;
                    }

                    match partial.take() {
                        Some((text, _, pieces)) => (text, pieces),
                        None => continue,
                    }
                }
                Some(Ok(Frame::Close(frame))) => return Ok(end_of(frame, was_asked)),
                Some(Ok(_)) => continue,
                None | Some(Err(Error::ConnectionClosed | Error::AlreadyClosed)) => {
                    return Ok(end_of(None, was_asked));
                }
                Some(Err(_)) if was_asked => return Ok(end_of(None, true)),
                Some(Err(error)) => return Err(lost(error).into()),
            };
            let (text, pieces) = whole;
            let Some(packet) = read_packet(&text) else {
                continue;
            };

            if packet.namespace != namespace {
                continue;
            }
            if packet.pieces > pieces.len() {
                partial = Some((text.clone(), packet.pieces, Vec::new()));
                continue;
            }

            let mut data = packet.data.to_string();

            if !pieces.is_empty() {
                let pieces: Vec<Vec<u8>> = pieces
                    .iter()
                    .map(|piece| outlet.scrub("pieces", piece))
                    .collect();

                if let Ok(mut value) = serde_json::from_str(&data) {
                    put_pieces(&mut value, &pieces);
                    data = value.to_string();
                }
            }

            match packet.kind {
                b'0' => {
                    let mut details: Details = answer.clone();
                    let said: Option<Value> = serde_json::from_str(&data).ok();
                    let sid = said.and_then(|said| said["sid"].as_str().map(String::from));

                    details.push(("namespace".into(), namespace.clone()));
                    details.extend(sid.map(|sid| ("sid".to_string(), sid)));

                    if let Some(joined) = joined.take() {
                        opening.1.open(&prepared.url, details);
                        opening.0.tell(Ok(()));
                        let _ = joined.send(());
                    }
                }
                b'1' => return Ok(End::new(By::Server, "", "the server left the namespace")),
                b'4' => {
                    let said: Option<Value> = serde_json::from_str(&data).ok();
                    let why = said
                        .and_then(|said| said["message"].as_str().map(String::from))
                        .unwrap_or(data);

                    return Err(crate::error::AppError::new(
                        "live.refused",
                        format!("the server did not let it in: {why}"),
                    ));
                }
                b'2' | b'5' => {
                    let (name, args) =
                        split_event(&data).unwrap_or_else(|| (String::new(), data.clone()));
                    let details = packet.id.map(|id| ("ack".to_string(), id.to_string()));

                    outlet.message(
                        Given::new(Way::In, &name, args.as_bytes(), false)
                            .with(details.into_iter().collect()),
                    );
                }
                b'3' | b'6' => {
                    let id = packet.id.unwrap_or_default();
                    let name = waiting.lock().remove(&id).unwrap_or_default();

                    outlet.message(
                        Given::new(Way::In, &name, data.as_bytes(), false)
                            .with(vec![("confirms".into(), id.to_string())]),
                    );
                }
                _ => {}
            }
        }
    };
    let said = async {
        let mut number = 0;

        // it is not in the namespace until the server says so
        if is_joined.await.is_err() {
            return std::future::pending().await;
        }

        loop {
            let sending = tokio::select! {
                Some(()) = pongs.recv() => {
                    sink.send(Frame::text("3")).await.map_err(lost)?;
                    continue;
                }
                sending = orders.next() => sending,
            };
            let Some(sending) = sending.filter(|one| one.order.message.act != Act::End) else {
                break;
            };
            let (kind, name, data) = match write_event(&sending.order) {
                Ok(event) => event,
                Err(error) => {
                    sending.answer(Err(error));
                    continue;
                }
            };
            let message = &sending.order.message;
            let mut packet = head(kind, &namespace);
            let mut details: Details = Vec::new();

            if let Some(id) = message.reply_to {
                packet.push_str(&id.to_string());
                details.push(("confirms".into(), id.to_string()));
            } else if message.wants_ack {
                packet.push_str(&number.to_string());
                details.push(("ack".into(), number.to_string()));
                waiting.lock().insert(number, name.clone());
                number += 1;
            }
            packet.push_str(&data);

            let shown = split_event(&data)
                .filter(|_| kind == '2')
                .map_or(data, |(_, args)| args);

            outlet.message(Given::new(Way::Out, &name, shown.as_bytes(), false).with(details));

            if let Err(error) = sink.send(Frame::text(packet)).await {
                let why = lost(error);

                sending.answer(Err(why.clone().into()));

                return Err(why.into());
            }
            sending.answer(Ok(()));
        }

        is_leaving.store(true, Ordering::Relaxed);
        let _ = sink.send(Frame::text(head('1', &namespace))).await;
        let _ = sink.close().await;

        // the other side has the last word
        std::future::pending::<Result<End, crate::error::AppError>>().await
    };

    tokio::select! {
        biased;
        end = heard => end,
        end = said => end,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::live::Outgoing;

    #[test]
    fn a_packet_is_read_with_its_parts() {
        let read = |text| read_packet(text).unwrap();
        let plain = Packet {
            kind: b'2',
            pieces: 0,
            namespace: "/",
            id: None,
            data: r#"["a",1]"#,
        };

        assert_eq!(read(r#"2["a",1]"#), plain);
        assert_eq!(
            read(r#"2/admin,12["a",1]"#),
            Packet {
                namespace: "/admin",
                id: Some(12),
                ..plain.clone()
            }
        );
        assert_eq!(
            read(r#"52-/admin,["a",1]"#),
            Packet {
                kind: b'5',
                pieces: 2,
                namespace: "/admin",
                ..plain
            }
        );
        assert_eq!(read("0/admin").namespace, "/admin");
        for bad in ["", "x", "5", "5x-", "5999-[]", "é"] {
            assert_eq!(read_packet(bad), None, "{bad}");
        }
    }

    #[test]
    fn an_event_is_told_from_its_arguments_as_they_were_written() {
        let split = |text| split_event(text);

        assert_eq!(
            split(r#"["a \"b\"", {"z":1, "a":1.50}, 2]"#),
            Some(("a \"b\"".into(), r#"[{"z":1, "a":1.50}, 2]"#.into()))
        );
        assert_eq!(split(r#"["a"]"#), Some(("a".into(), "[]".into())));
        assert_eq!(split("[]"), None);
        assert_eq!(split("nothing"), None);
    }

    #[test]
    fn an_event_is_written_from_its_name_or_whole() {
        let write = |event: &str, text: &str| {
            write_event(&Order {
                message: Outgoing {
                    event: event.into(),
                    ..Outgoing::default()
                },
                data: text.as_bytes().to_vec(),
            })
            .map(|(_, _, data)| data)
        };

        for (event, text, expected) in [
            ("", r#"["a", 1]"#, r#"["a", 1]"#),
            ("a", "", r#"["a"]"#),
            ("a", "[]", r#"["a"]"#),
            ("a", "[1, 2]", r#"["a",1, 2]"#),
            ("a", "[[1], 2]", r#"["a",[1], 2]"#),
            ("a", r#"{"b":1}"#, r#"["a",{"b":1}]"#),
            ("a", "just words", r#"["a","just words"]"#),
        ] {
            assert_eq!(write(event, text).as_deref(), Ok(expected));
        }
        for bad in ["", "words", "[1]", "{}"] {
            assert!(write("", bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn bytes_are_put_where_they_belong() {
        let mut value = serde_json::json!(["a", { "b": { "_placeholder": true, "num": 1 } }]);

        put_pieces(&mut value, &[b"x".to_vec(), b"yz".to_vec()]);

        assert_eq!(value, serde_json::json!(["a", { "b": { "$binary": "eXo=" } }]));
    }
}

#[cfg(test)]
mod integration {
    use parking_lot::Mutex;
    use std::sync::Arc;
    use std::time::Duration;

    use futures_util::{SinkExt, StreamExt};
    use tokio::net::TcpStream;
    use tokio_tungstenite::accept_hdr_async;
    use tokio_tungstenite::tungstenite::handshake::server::{Request, Response};

    use super::super::bench::{assert_clean, block, details, serve, Bench, TOKEN};
    use super::super::{Act, By, LiveEvent, Outgoing, Way};
    use super::*;

    type Seen = Arc<Mutex<Vec<String>>>;

    /// A server of one room: it says its number, lets in who tells the token, says back
    /// what comes and confirms it. It is written from what the protocol says, by hand.
    async fn room() -> (u16, Seen) {
        let seen = Seen::default();
        let keep = seen.clone();
        let port = serve(move |stream| answer(stream, keep.clone())).await;

        (port, seen)
    }

    #[allow(clippy::result_large_err)]
    async fn answer(stream: TcpStream, seen: Seen) {
        let keep = seen.clone();
        let look = |request: &Request, response: Response| {
            keep.lock().push(request.uri().to_string());
            Ok(response)
        };
        let mut socket = accept_hdr_async(stream, look).await.unwrap();

        socket
            .send(Frame::text(
                r#"0{"sid":"e1","upgrades":[],"pingInterval":150,"pingTimeout":300,"maxPayload":1000}"#,
            ))
            .await
            .unwrap();

        loop {
            let frame = match tokio::time::timeout(Duration::from_millis(150), socket.next()).await {
                Ok(Some(Ok(frame))) => frame,
                Ok(_) => break,
                Err(_) => {
                    if socket.send(Frame::text("2")).await.is_err() {
                        break;
                    }
                    continue;
                }
            };
            let Frame::Text(text) = frame else { continue };
            let text = text.as_str();

            seen.lock().push(text.to_string());

            let says: Vec<Frame> = match text {
                "3" => continue,
                _ if text.starts_with("40/closed,") => {
                    vec![Frame::text(r#"44/closed,{"message":"not with that token"}"#)]
                }
                "40" => vec![Frame::text(r#"40{"sid":"s1"}"#)],
                _ if text.starts_with("40/admin,") => {
                    vec![Frame::text(r#"40/admin,{"sid":"s2"}"#)]
                }
                "41" | "41/admin," => break,
                _ if text.contains("\"bytes\"") => vec![
                    Frame::text(r#"452-["file",{"a":{"_placeholder":true,"num":1}},{"_placeholder":true,"num":0}]"#),
                    Frame::binary(vec![1]),
                    Frame::binary(vec![2, 2]),
                ],
                _ if text.contains("\"split\"") => {
                    let (first, second) = TOKEN.split_at(5);

                    vec![
                        Frame::text(format!(r#"42["part","{first}"]"#)),
                        Frame::text(format!(r#"42["part","{second}"]"#)),
                    ]
                }
                _ if text.contains("\"kick\"") => vec![Frame::text("41")],
                _ if text.contains("\"silence\"") => {
                    std::future::pending::<()>().await;
                    break;
                }
                _ => {
                    let rest = &text[2..];
                    let (namespace, rest) = match rest.split_once(',') {
                        Some((name, rest)) if name.starts_with('/') => (format!("{name},"), rest),
                        _ => (String::new(), rest),
                    };
                    let at = rest.find('[').unwrap_or_default();
                    let mut says = Vec::new();

                    if at > 0 && text.starts_with("42") {
                        says.push(Frame::text(format!("43{namespace}{}[\"ok\"]", &rest[..at])));
                    }
                    if text.starts_with("42") {
                        // it asks to be confirmed
                        says.push(Frame::text(format!("42{namespace}5{}", &rest[at..])));
                    }

                    says
                }
            };

            for frame in says {
                socket.send(frame).await.unwrap();
            }
        }
        seen.lock().push("gone".into());
    }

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
    fn events_go_and_come_and_are_confirmed() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = room().await;
            let told = bench
                .open(&format!(
                    "SOCKETIO http://127.0.0.1:{port}?a=1\n\nack [\"join\", {{\"room\": 1}}]"
                ))
                .await
                .unwrap();
            let came = told.came(2).await;
            let messages = told.messages();

            assert_eq!(came, ["[\"ok\"]", "[{\"room\": 1}]"]);
            assert_eq!(details(&told.events()[0])["sid"], "s1");
            assert_eq!((messages[0].way, messages[0].label.as_str()), (Way::Out, "join"));
            // the answer is told by what it confirms
            assert_eq!((messages[1].label.as_str(), messages[2].label.as_str()), ("join", "join"));

            let ask = details(&LiveEvent::Message(messages[2].clone()))["ack"].parse().unwrap();

            bench
                .send(Outgoing {
                    text: "[\"done\"]".into(),
                    reply_to: Some(ask),
                    ..Outgoing::default()
                })
                .await
                .unwrap();
            bench
                .send(Outgoing {
                    text: "plain words".into(),
                    event: "say".into(),
                    ..Outgoing::default()
                })
                .await
                .unwrap();
            until(&seen, "435[\"done\"]").await;
            until(&seen, "42[\"say\",\"plain words\"]").await;
            assert!(seen.lock()[0].starts_with("/socket.io/?a=1&EIO=4&transport=websocket"));
            assert!(bench.say("no name").await.is_err());
            assert!(bench
                .send(Outgoing { act: Act::Subscribe, topic: "a".into(), ..Outgoing::default() })
                .await
                .is_err());

            // it stays for longer than the server waits for one that is not there
            tokio::time::sleep(Duration::from_millis(700)).await;
            assert!(seen.lock().iter().filter(|one| *one == "3").count() >= 2);
            bench.close();
            assert_eq!(told.end().await.by, By::You);
            until(&seen, "41").await;
            until(&seen, "gone").await;
        });
    }

    #[test]
    fn a_namespace_and_what_it_asks_to_be_let_in() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = room().await;
            let told = bench
                .open(&format!(
                    "SOCKETIO ws://127.0.0.1:{port}/admin\nSocket-IO-Path: /other/\nSocket-IO-Auth: {{\"token\": \"{{{{secret:TOKEN}}}}\"}}\n\n[\"a\", \"{{{{secret:TOKEN}}}}\"]"
                ))
                .await
                .unwrap();

            assert_eq!(told.came(1).await, ["[\"[secret:TOKEN]\"]"]);
            assert_clean(&told);
            {
                let seen = seen.lock();

                assert!(seen[0].starts_with("/other/?EIO=4"));
                assert_eq!(seen[1], format!("40/admin,{{\"token\": \"{TOKEN}\"}}"));
                assert_eq!(seen[2], format!("42/admin,[\"a\", \"{TOKEN}\"]"));
            }
            bench.close();
            until(&seen, "41/admin,").await;

            let error = bench
                .open(&format!("SOCKETIO http://127.0.0.1:{port}/closed"))
                .await
                .err()
                .unwrap();

            assert!(error.contains("not with that token"), "{error}");
        });
    }

    #[test]
    fn secrets_cut_in_two_events_are_out_and_bytes_are_shown() {
        block(async {
            let bench = Bench::new();
            let (port, _) = room().await;
            let told = bench
                .open(&format!(
                    "SOCKETIO http://127.0.0.1:{port}\nX: {{{{secret:TOKEN}}}}\n\n[\"split\"]\n===\n[\"bytes\"]"
                ))
                .await
                .unwrap();
            let came = told.came(3).await;

            assert_eq!(came[2], r#"[{"a":{"$binary":"AgI="}},{"$binary":"AQ=="}]"#);
            assert!(came[..2].iter().all(|text| text.contains("[secret:TOKEN]")), "{came:?}");
            assert_clean(&told);
            assert!(bench
                .refused(&format!("SOCKETIO http://127.0.0.1:{port}\nSocket-IO-Auth: {{\"a\":\"{{{{secret:OTHER}}}}\"}}"))
                .contains("may not be sent"));
            assert!(bench.say("[\"a\", \"{{secret:OTHER}}\"]").await.is_err());
        });
    }

    #[test]
    fn it_ends_when_the_server_leaves_or_goes_silent() {
        block(async {
            let bench = Bench::new();
            let (port, _) = room().await;

            for (event, by, why) in [
                ("kick", By::Server, "left the namespace"),
                ("silence", By::Error, "went silent"),
            ] {
                let told = bench
                    .open(&format!("SOCKETIO http://127.0.0.1:{port}\n\n[\"{event}\"]"))
                    .await
                    .unwrap();
                let end = told.end().await;

                assert_eq!(end.by, by);
                assert!(end.text.contains(why), "{end:?}");
            }

            // one that takes the socket and never speaks
            let port = serve(|stream| async move {
                let mut socket = tokio_tungstenite::accept_async(stream).await.unwrap();

                while socket.next().await.is_some() {}
            })
            .await;
            let error = bench
                .open(&format!("# @timeout 200\nSOCKETIO http://127.0.0.1:{port}"))
                .await
                .err()
                .unwrap();

            assert!(error.contains("no answer"), "{error}");
        });
    }

    #[test]
    fn a_flood_of_events_is_told_in_parts() {
        block(async {
            let bench = Bench::new();
            let port = serve(|stream| async move {
                let mut socket = tokio_tungstenite::accept_async(stream).await.unwrap();

                socket.send(Frame::text(r#"0{"sid":"a"}"#)).await.unwrap();
                socket.next().await;
                socket.send(Frame::text(r#"40{"sid":"b"}"#)).await.unwrap();
                for number in 0..20_000 {
                    socket.feed(Frame::text(format!(r#"42["n",{number}]"#))).await.unwrap();
                }
                socket.send(Frame::text("41")).await.unwrap();
                while socket.next().await.is_some() {}
            })
            .await;
            let told = bench
                .open(&format!("SOCKETIO http://127.0.0.1:{port}"))
                .await
                .unwrap();

            told.end().await;

            let lost: usize = told
                .events()
                .iter()
                .map(|event| match event {
                    LiveEvent::Dropped { messages, .. } => *messages,
                    _ => 0,
                })
                .sum();

            assert!(lost > 0);
            assert_eq!(told.messages().len() + lost, 20_000);
        });
    }
}
