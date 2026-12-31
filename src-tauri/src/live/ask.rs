//! What a live request of a `.http` file asks for, ready to be opened: where it goes, what
//! it says of itself and the messages written in it. The broker has looked at all of it:
//! no secret is here that may not go where the connection goes.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde::Deserialize;

use super::net::{as_http, place_of, Place};
use crate::broker::{self, Guard, Prepared, Request};
use crate::http_file::{self, FileRequest};
use crate::http_net::Way;
use crate::http_script::ScriptRequest;
use crate::vault::SecretSource;

/// The largest message that is sent.
const MAX_SENT: usize = 16 * 1024 * 1024;

/// What is spoken over a connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    Grpc,
    WebSocket,
    Sse,
    SocketIo,
    Mqtt,
}

impl Protocol {
    /// The one a request of a file names where the others have a method.
    pub fn of(method: &str) -> Option<Self> {
        match method {
            "GRPC" => Some(Self::Grpc),
            "WEBSOCKET" => Some(Self::WebSocket),
            "SSE" => Some(Self::Sse),
            "SOCKETIO" => Some(Self::SocketIo),
            "MQTT" => Some(Self::Mqtt),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Grpc => "gRPC",
            Self::WebSocket => "WebSocket",
            Self::Sse => "SSE",
            Self::SocketIo => "Socket.IO",
            Self::Mqtt => "MQTT",
        }
    }
}

/// What to do with a message.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Act {
    #[default]
    Send,
    /// Says that nothing more is sent: the answer of a gRPC stream comes after it. What
    /// has no such thing is closed.
    End,
    Subscribe,
    Unsubscribe,
}

/// A message to send, as it is written: with the names of variables and secrets in it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Outgoing {
    pub act: Act,
    pub text: String,
    /// Whether its text is base64, of bytes that are sent as they are.
    pub is_binary: bool,
    /// Socket.IO: the name of the event; its text is then the arguments. Without it the
    /// text has both: `["name", …]`.
    pub event: String,
    /// Socket.IO: whether the other side is asked to confirm it.
    pub wants_ack: bool,
    /// Socket.IO: the event this one confirms.
    pub reply_to: Option<u64>,
    /// MQTT: where it is published, or what is subscribed to.
    pub topic: String,
    pub qos: u8,
    pub retain: bool,
}

/// A message with its variables and secrets in.
#[derive(Debug, Clone, Default)]
pub struct Order {
    /// How it goes. Its text is in `data`.
    pub message: Outgoing,
    pub data: Vec<u8>,
}

impl Order {
    /// Its text, for what is only sent as such.
    pub fn text(&self) -> Result<&str, crate::error::AppError> {
        std::str::from_utf8(&self.data).map_err(|_| crate::error::AppError::new(
            "live.not_text",
            "the message is not text",
        ))
    }
}

/// A message of the file.
#[derive(Debug, Clone, Default)]
pub struct Saved {
    pub order: Order,
    /// Whether it waits for the other side to say something first.
    pub waits: bool,
}

/// Puts the variables and the secrets into the messages of a connection, by the rules of
/// where it goes.
pub struct Filler {
    guard: Guard,
    /// Where the lines `< file` of the messages of the file are read from.
    folder: Option<PathBuf>,
}

impl Filler {
    /// A message ready to go, and what has to be taken out of what comes because of it.
    fn fill(
        &self,
        message: Outgoing,
        is_of_file: bool,
    ) -> Result<(Order, Vec<(String, String)>), String> {
        let mut hidden = Vec::new();
        let mut fill = |text: &str, folder: Option<&std::path::Path>| {
            let (filled, more) = self.guard.fill(text, folder)?;

            hidden.extend(more);

            Ok::<_, String>(filled)
        };
        let mut plain =
            |text: &str| fill(text, None).map(|text| String::from_utf8_lossy(&text).into_owned());
        let topic = plain(&message.topic)?;
        let event = plain(&message.event)?;
        let data = if message.is_binary {
            use base64::Engine;

            // bytes name nothing: they are sent as they are
            base64::engine::general_purpose::STANDARD
                .decode(message.text.trim())
                .map_err(|_| crate::error::AppError::new(
                    "live.not_base64",
                    "the message is not base64",
                ))?
        } else {
            fill(
                &message.text,
                self.folder.as_deref().filter(|_| is_of_file),
            )?
        };

        if data.len() > MAX_SENT {
            return Err(format!(
                "the message is too large to be sent: {} MB at most",
                MAX_SENT / 1024 / 1024
            ));
        }

        Ok((
            Order {
                message: Outgoing {
                    topic,
                    event,
                    text: String::new(),
                    ..message
                },
                data,
            },
            hidden,
        ))
    }

    /// A message of the person ready to go. It reads no file.
    pub fn ready(&self, message: Outgoing) -> Result<(Order, Vec<(String, String)>), String> {
        self.fill(message, false)
    }
}

/// A live request ready to be opened.
pub struct Ask {
    pub protocol: Protocol,
    /// Its address over http, its headers, and what is taken out of all that comes.
    pub prepared: Prepared,
    pub place: Place,
    /// How long it may take, when it says so.
    pub timeout: Option<Duration>,
    pub filler: Filler,
    pub saved: Vec<Saved>,
    pub protos: Vec<String>,
    pub proto_paths: Vec<String>,
    /// The folder of the file: what it names is read from there.
    pub folder: Option<PathBuf>,
}

/// The topic of a message, with how it goes: `sensors/kitchen qos=1 retain`.
pub fn read_topic(line: &str) -> Result<Outgoing, crate::error::AppError> {
    let mut read = Outgoing::default();
    let mut topic = line.trim();

    // from the end: a topic may have blanks in it
    while let Some((rest, word)) = topic.rsplit_once(char::is_whitespace) {
        if word.eq_ignore_ascii_case("retain") {
            read.retain = true;
        } else if let Some(qos) = word.to_ascii_lowercase().strip_prefix("qos=") {
            read.qos = qos
                .parse()
                .ok()
                .filter(|qos| *qos <= 2)
                .ok_or_else(|| crate::error::AppError::new(
                    "mqtt.bad_qos",
                    format!("`{word}` is not a quality of service: 0, 1 or 2"),
                )
                .with("name", word.to_string()))?;
        } else {
            break;
        }
        topic = rest.trim_end();
    }

    if topic.is_empty() {
        return Err(crate::error::AppError::new(
            "mqtt.no_topic",
            "a message needs a topic on its first line",
        ));
    }
    read.topic = topic.into();

    Ok(read)
}

/// A message of a file as the protocol writes it.
fn read_message(protocol: Protocol, text: &str) -> Result<Outgoing, String> {
    match protocol {
        Protocol::Mqtt => {
            let (line, text) = text.split_once('\n').unwrap_or((text, ""));

            Ok(Outgoing {
                text: text.into(),
                ..read_topic(line)?
            })
        }
        Protocol::SocketIo => {
            // `ack ["name", …]` asks for it to be confirmed
            let asked = text
                .strip_prefix("ack")
                .filter(|rest| rest.starts_with(|c: char| c.is_whitespace() || c == '['));

            Ok(Outgoing {
                wants_ack: asked.is_some(),
                text: asked.unwrap_or(text).trim().into(),
                ..Outgoing::default()
            })
        }
        _ => Ok(Outgoing {
            text: text.into(),
            ..Outgoing::default()
        }),
    }
}

impl Ask {
    /// Reads a request into one that may be opened: variables and secrets put in, after
    /// checking that every secret may go where it goes.
    pub fn new(
        protocol: Protocol,
        request: &FileRequest,
        asked: ScriptRequest,
        variables: HashMap<String, String>,
        secrets: Arc<dyn SecretSource + Send + Sync>,
        folder: Option<PathBuf>,
        way: Way,
    ) -> Result<Self, crate::error::AppError> {
        if protocol == Protocol::Mqtt
            && request
                .auth
                .as_ref()
                .is_some_and(|auth| *auth != http_file::Auth::None)
        {
            return Err(
                "MQTT says who it is with its options Username and Password, not with `# @auth`"
                    .into(),
            );
        }

        // a variable may have the scheme in it
        let url = as_http(
            protocol,
            &broker::fill_variables(&asked.url, &variables)?,
        )?;
        // the usual one is of each protocol, and one of http that is written is lost as such
        let port = place_of(protocol, &url).ok().map(|place| place.port);
        let mut headers = asked.headers;

        if protocol == Protocol::Sse
            && !headers
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case("accept"))
        {
            headers.push(("Accept".into(), "text/event-stream".into()));
        }

        let prepared = broker::prepare(
            &Request {
                method: "GET".into(),
                url,
                headers,
                body: None,
                variables: variables.clone(),
                timeout_ms: request.timeout_ms,
                follow: request.follow,
                files_from: None,
                auth: request.auth.clone(),
                is_auth_common: request.is_auth_common,
                port,
                way,
            },
            &*secrets,
        )?;
        let place = Place {
            network: prepared.way.network.clone(),
            ..place_of(protocol, &prepared.url)?
        };

        // what was looked at is where it goes
        if prepared.is_insecure
            != (place.is_tls && place.network.is_insecure(&place.host, place.port))
        {
            return Err(crate::error::AppError::new(
                "live.bad_address",
                "the address of the request is not clear",
            ));
        }

        // a password is one however it is written
        let own = match protocol {
            Protocol::Mqtt => "password",
            Protocol::SocketIo => "socket-io-auth",
            _ => "",
        };

        if prepared.is_insecure
            && prepared
                .headers
                .iter()
                .any(|(name, _)| !own.is_empty() && name.eq_ignore_ascii_case(own))
        {
            return Err(broker::unchecked(&place.host).into());
        }

        // its answer is to what is asked over http, once: only what goes by the broker
        if protocol != Protocol::Sse && prepared.signer.is_some() {
            return Err(format!(
                "Digest and the signature of AWS are not for {}: only for http and SSE",
                protocol.name()
            ).into());
        }

        let filler = Filler {
            guard: Guard::new(&prepared, variables, secrets)?,
            folder: folder.clone(),
        };
        let written = http_file::messages(asked.body.as_deref().unwrap_or_default());

        if protocol == Protocol::Sse && !written.is_empty() {
            return Err(crate::error::AppError::new(
                "sse.only_listens_body",
                "SSE only listens: to send a body, write it as a POST",
            ));
        }

        let mut ask = Self {
            protocol,
            place,
            timeout: request.timeout_ms.map(|_| prepared.timeout),
            prepared,
            filler,
            saved: Vec::new(),
            protos: request.protos.clone(),
            proto_paths: request.proto_paths.clone(),
            folder,
        };

        for one in written {
            let message = if one.ends {
                Outgoing {
                    act: Act::End,
                    ..Outgoing::default()
                }
            } else {
                read_message(protocol, &one.text)?
            };
            let (order, hidden) = ask.filler.fill(message, true)?;

            ask.prepared.hidden.extend(hidden);
            ask.saved.push(Saved {
                order,
                waits: one.waits,
            });
        }
        broker::longest_first(&mut ask.prepared.hidden);

        Ok(ask)
    }

    /// Puts the cookies of the jar in what the connection is opened with, for the protocols
    /// that begin as a page would. The ones that come by the broker have theirs already.
    pub fn put_cookies(&mut self) {
        let is_of_web = matches!(self.protocol, Protocol::WebSocket | Protocol::SocketIo);
        let Some(jar) = self.prepared.way.cookies.clone() else {
            return;
        };

        if !is_of_web || self.prepared.is_insecure {
            return;
        }

        let Ok(url) = url::Url::parse(&self.prepared.url) else {
            return;
        };
        let own = self.option("cookie").map(String::from);

        if let Some((header, _)) = jar.header(&url, own.as_deref()) {
            let headers = &mut self.prepared.headers;

            headers.retain(|(name, _)| !name.eq_ignore_ascii_case("cookie"));
            headers.push(("Cookie".into(), header));
        }
    }

    /// What an option of the protocol says: they are written as headers.
    pub fn option(&self, name: &str) -> Option<&str> {
        self.prepared
            .headers
            .iter()
            .find(|(other, _)| other.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_topic_is_read_with_how_it_goes() {
        for (line, topic, qos, retain) in [
            ("a/b", "a/b", 0, false),
            ("a/b qos=2 retain", "a/b", 2, true),
            ("a b/c  RETAIN  QoS=1", "a b/c", 1, true),
            ("retain/x", "retain/x", 0, false),
        ] {
            let read = read_topic(line).unwrap();

            assert_eq!((read.topic.as_str(), read.qos, read.retain), (topic, qos, retain));
        }

        assert!(read_topic("a qos=3").is_err());
        assert!(read_topic("  ").is_err());
    }

    #[test]
    fn a_socket_io_message_says_whether_it_is_to_be_confirmed() {
        let read = |text| read_message(Protocol::SocketIo, text).unwrap();

        assert!(read("ack [\"a\"]").wants_ack && read("ack[\"a\"]").text == "[\"a\"]");
        assert!(!read("[\"ack\"]").wants_ack);
    }

    /// A bench with a site whose certificate is not looked at, on the port of MQTT.
    fn unchecked(sites: &[&str]) -> super::super::bench::Bench {
        let mut bench = super::super::bench::Bench::new();

        bench.http.network.proxy.mode = "none".into();
        bench.http.network.insecure_sites = sites.iter().map(ToString::to_string).collect();

        bench
    }

    #[test]
    fn nothing_secret_opens_a_connection_to_who_is_not_checked() {
        // the port nobody writes is the one of the protocol, not that of http
        let bench = unchecked(&["127.0.0.1:8883"]);
        let error = bench.refused("MQTT mqtts://127.0.0.1\nPassword: {{secret:TOKEN}}\n");

        assert!(error.contains("certificate is not checked"), "{error}");
        assert!(bench
            .refused("MQTT mqtts://127.0.0.1\n\na/b\n{{secret:TOKEN}}\n")
            .contains("certificate is not checked"));

        assert!(bench
            .refused("MQTT mqtts://127.0.0.1\nUsername: a\nPassword: written\n")
            .contains("certificate is not checked"));

        let of_web = unchecked(&["127.0.0.1"]);

        assert!(of_web
            .refused("SOCKETIO wss://127.0.0.1\nSocket-IO-Auth: {\"token\": \"written\"}\n")
            .contains("certificate is not checked"));
        assert!(of_web
            .refused("WEBSOCKET wss://ana:written@127.0.0.1\n")
            .contains("certificate is not checked"));

        // with nothing secret it may, and it is said
        let (steps, ask) = bench.read("MQTT mqtts://127.0.0.1\n");

        assert!(ask.unwrap().prepared.is_insecure);
        assert!(steps[0].logs[0].contains("not checked"), "{steps:?}");

        // on another port it is looked at
        let (steps, ask) =
            bench.read("MQTT mqtts://127.0.0.1:443\nPassword: {{secret:TOKEN}}\n");

        assert!(!ask.unwrap().prepared.is_insecure && steps[0].logs.is_empty());

        // that of http, when it is written, is the one it goes to
        let error = unchecked(&["127.0.0.1:443"])
            .refused("MQTT mqtts://127.0.0.1:443\nPassword: {{secret:TOKEN}}\n");

        assert!(error.contains("certificate is not checked"), "{error}");
    }

    #[test]
    fn a_connection_says_who_it_is_as_a_request_does() {
        let bench = unchecked(&[]);
        let sent = |text: &str| {
            let (steps, ask) = bench.read(text);

            assert!(ask.is_some(), "{steps:?}");
            steps[0].sent.clone().unwrap().headers
        };

        assert_eq!(
            sent("# @common-auth bearer {{secret:TOKEN}}\nWEBSOCKET ws://127.0.0.1:1\n"),
            [("Authorization".into(), "Bearer [secret:TOKEN]".into())]
        );
        assert!(bench
            .refused("# @auth digest a b\nWEBSOCKET ws://127.0.0.1:1\n")
            .contains("not for WebSocket"));
        sent("# @auth digest a b\nSSE http://127.0.0.1:1\n");

        // what is of http is not of MQTT
        assert!(bench
            .refused("# @auth bearer a\nMQTT mqtt://127.0.0.1:1\n")
            .contains("Username"));
        assert_eq!(
            sent("# @common-header Accept: a/b\n# @common-auth bearer x\nMQTT mqtt://127.0.0.1:1\n"),
            []
        );
    }

    #[test]
    fn a_web_socket_is_opened_with_the_cookies_of_its_site() {
        let bench = unchecked(&["127.0.0.1:2"]);
        let site = url::Url::parse("https://127.0.0.1/").unwrap();

        bench
            .session
            .lock()
            .jar(&bench.vault, "")
            .take(&site, "id=1; Path=/");

        let read = |text: &str| {
            let (steps, ask) = bench.read(text);

            // it is not among what is told
            assert!(!format!("{steps:?}").contains("Cookie"));
            ask.unwrap().option("cookie").map(String::from)
        };

        assert_eq!(read("WEBSOCKET ws://127.0.0.1:1/x\n").as_deref(), Some("id=1"));
        assert_eq!(read("WEBSOCKET wss://127.0.0.1:2/x\n"), None);
        assert_eq!(read("# @no-cookie-jar\nWEBSOCKET ws://127.0.0.1:1/x\n"), None);
        assert_eq!(read("WEBSOCKET ws://localhost:1/x\n"), None);
        assert_eq!(read("GRPC 127.0.0.1:1/a.B/C\n"), None);
    }
}
