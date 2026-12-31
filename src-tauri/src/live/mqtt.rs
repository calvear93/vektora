//! Topics that are published and subscribed to, over MQTT 3.1.1 or 5.
//!
//! What it says of itself is written as headers: `Version`, `Client-Id`, `Username`,
//! `Password`, `Keep-Alive`, `Clean`, `Will`, `Will-Message` and one `Subscribe` for each
//! filter. It does not connect again on its own: when it ends, it is said why.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use rumqttc::mqttbytes::{v4, Error as Error4, Protocol as Level, QoS as Qos4};
use rumqttc::v5::mqttbytes::{v5, valid_filter, valid_topic, Error as Error5, QoS as Qos5};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::time::{interval_at, timeout, Instant};

use super::ask::read_topic;
use super::net::{as_shown, Net, Place, Wire};
use super::{Act, By, Details, End, Given, Io, Order, Outgoing, Protocol, Way, MAX_TAKEN};
use crate::broker::Prepared;

/// How often it says that it is still there, when the request does not say.
const KEEP_ALIVE: u16 = 30;
/// How long a message may take to be taken by the wire.
const WRITING: Duration = Duration::from_secs(30);
/// How many messages may wait to be confirmed.
const MAX_WAITING: usize = 1000;

/// What the first thing a server says begins with.
const WELCOME: u8 = 0x20;

/// The options of the connection.
const OPTIONS: [&str; 9] = [
    "version",
    "client-id",
    "username",
    "password",
    "keep-alive",
    "clean",
    "will",
    "will-message",
    "subscribe",
];

/// What a connection says to be let in.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Options {
    is_v5: bool,
    client_id: String,
    username: Option<String>,
    password: Option<String>,
    keep_alive: u16,
    is_clean: bool,
    /// What the server publishes when this is lost, and where.
    will: Option<(Outgoing, String)>,
    /// What is subscribed to, with its quality of service.
    filters: Vec<(String, u8)>,
}

fn read_options(headers: &[(String, String)]) -> Result<Options, crate::error::AppError> {
    let mut options = Options {
        is_v5: false,
        client_id: format!(
            "vektora-{}",
            crate::http_run::dynamic("$guid")
                .unwrap_or_default()
                .split('-')
                .next()
                .unwrap_or_default()
        ),
        username: None,
        password: None,
        keep_alive: KEEP_ALIVE,
        is_clean: true,
        will: None,
        filters: Vec::new(),
    };
    let mut will_message = None;

    for (name, value) in headers {
        let name = name.to_ascii_lowercase();
        let bad = |what: &str| format!("{name}: `{value}` is not {what}");

        match name.as_str() {
            "version" => {
                options.is_v5 = match value.as_str() {
                    "5" | "5.0" => true,
                    "3" | "3.1.1" | "4" => false,
                    _ => return Err(bad("a version: 3.1.1 or 5").into()),
                }
            }
            "client-id" => options.client_id.clone_from(value),
            "username" => options.username = Some(value.clone()),
            "password" => options.password = Some(value.clone()),
            "keep-alive" => {
                options.keep_alive = value
                    .parse()
                    .ok()
                    .filter(|seconds| *seconds >= 5)
                    .ok_or_else(|| bad("a number of seconds, five at least"))?;
            }
            "clean" => {
                options.is_clean = value
                    .to_ascii_lowercase()
                    .parse()
                    .map_err(|_| bad("true or false"))?;
            }
            "will" => {
                let will = read_topic(value)?;

                if !valid_topic(&will.topic) {
                    return Err(bad("a topic to publish to").into());
                }
                options.will = Some((will, String::new()));
            }
            "will-message" => will_message = Some(value.clone()),
            "subscribe" => {
                let read = read_topic(value)?;

                if !valid_filter(&read.topic) || read.retain {
                    return Err(bad("a filter of topics").into());
                }
                options.filters.push((read.topic, read.qos));
            }
            _ => {
                return Err(format!(
                    "{name} is not an option of MQTT: it has {}",
                    OPTIONS.join(", ")
                ).into());
            }
        }
    }

    match (&mut options.will, will_message) {
        (Some((_, text)), Some(message)) => *text = message,
        (None, Some(_)) => return Err(crate::error::AppError::new(
            "mqtt.will_no_topic",
            "Will-Message needs a Will with its topic",
        )),
        _ => {}
    }
    if options.password.is_some() && options.username.is_none() {
        return Err(crate::error::AppError::new(
            "mqtt.password_no_user",
            "a Password needs a Username",
        ));
    }
    if options.client_id.is_empty() && !options.is_clean {
        return Err(crate::error::AppError::new(
            "mqtt.session_no_id",
            "a session that is kept (Clean: false) needs a Client-Id",
        ));
    }

    Ok(options)
}

/// What the server says, in either version.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Heard {
    Welcome {
        /// Why it was not let in.
        refused: Option<String>,
        /// How many messages may wait to be confirmed.
        at_once: Option<u16>,
        keep_alive: Option<u16>,
        details: Details,
    },
    Published {
        topic: String,
        qos: u8,
        retain: bool,
        is_again: bool,
        id: u16,
        data: Vec<u8>,
        details: Details,
    },
    /// It has a message of quality one, or refused one of any.
    Confirmed { id: u16, refused: Option<String> },
    /// It has a message of quality two: it is asked to let it go.
    Received(u16),
    Released(u16),
    Completed(u16),
    /// How each filter was taken: the quality given, or why not.
    Subscribed(u16, Vec<Result<u8, String>>),
    Unsubscribed(u16),
    Pong,
    Goodbye(String, String),
    /// Something a client is not told.
    Other,
}

/// One of the two versions: what is written and read in it.
struct Dialect {
    is_v5: bool,
}

fn qos4(qos: u8) -> Qos4 {
    match qos {
        0 => Qos4::AtMostOnce,
        1 => Qos4::AtLeastOnce,
        _ => Qos4::ExactlyOnce,
    }
}

fn qos5(qos: u8) -> Qos5 {
    match qos {
        0 => Qos5::AtMostOnce,
        1 => Qos5::AtLeastOnce,
        _ => Qos5::ExactlyOnce,
    }
}

impl Dialect {
    fn write(&self, four: v4::Packet, five: v5::Packet) -> Result<Vec<u8>, String> {
        let mut out = bytes::BytesMut::new();

        if self.is_v5 {
            five.write(&mut out, None).map_err(|error| error.to_string())?;
        } else {
            four.write(&mut out, usize::MAX)
                .map_err(|error| error.to_string())?;
        }

        Ok(out.to_vec())
    }

    fn connect(&self, options: &Options) -> Result<Vec<u8>, String> {
        let Options {
            client_id,
            username,
            password,
            keep_alive,
            is_clean,
            will,
            ..
        } = options;
        let password = password.clone().unwrap_or_default();

        self.write(
            v4::Packet::Connect(v4::Connect {
                protocol: Level::V4,
                keep_alive: *keep_alive,
                client_id: client_id.clone(),
                clean_session: *is_clean,
                last_will: will.as_ref().map(|(will, text)| {
                    v4::LastWill::new(&will.topic, text.clone(), qos4(will.qos), will.retain)
                }),
                login: username
                    .as_ref()
                    .map(|username| v4::Login::new(username, password.clone())),
            }),
            v5::Packet::Connect(
                v5::Connect {
                    keep_alive: *keep_alive,
                    client_id: client_id.clone(),
                    clean_start: *is_clean,
                    properties: None,
                },
                will.as_ref().map(|(will, text)| {
                    v5::LastWill::new(&will.topic, text.clone(), qos5(will.qos), will.retain, None)
                }),
                username
                    .as_ref()
                    .map(|username| v5::Login::new(username, password.clone())),
            ),
        )
    }

    fn publish(&self, id: u16, order: &Order) -> Result<Vec<u8>, String> {
        let Outgoing {
            topic, qos, retain, ..
        } = &order.message;
        let mut four = v4::Publish::new(topic, qos4(*qos), order.data.clone());
        let mut five = v5::Publish::new(topic, qos5(*qos), order.data.clone(), None);

        four.pkid = id;
        four.retain = *retain;
        five.pkid = id;
        five.retain = *retain;

        self.write(v4::Packet::Publish(four), v5::Packet::Publish(five))
    }

    fn subscribe(&self, id: u16, filters: &[(String, u8)]) -> Result<Vec<u8>, String> {
        let mut four = v4::Subscribe::new_many(
            filters
                .iter()
                .map(|(filter, qos)| v4::SubscribeFilter::new(filter.clone(), qos4(*qos))),
        );
        let mut five = v5::Subscribe::new_many(
            filters
                .iter()
                .map(|(filter, qos)| v5::Filter::new(filter.clone(), qos5(*qos))),
            None,
        );

        four.pkid = id;
        five.pkid = id;

        self.write(v4::Packet::Subscribe(four), v5::Packet::Subscribe(five))
    }

    fn unsubscribe(&self, id: u16, filter: &str) -> Result<Vec<u8>, String> {
        let mut four = v4::Unsubscribe::new(filter);
        let mut five = v5::Unsubscribe::new(filter, None);

        four.pkid = id;
        five.pkid = id;

        self.write(v4::Packet::Unsubscribe(four), v5::Packet::Unsubscribe(five))
    }

    /// One of the four short packets a message is confirmed with.
    fn acknowledge(&self, step: Step, id: u16) -> Result<Vec<u8>, String> {
        match step {
            Step::Ack => self.write(
                v4::Packet::PubAck(v4::PubAck::new(id)),
                v5::Packet::PubAck(v5::PubAck::new(id, None)),
            ),
            Step::Rec => self.write(
                v4::Packet::PubRec(v4::PubRec::new(id)),
                v5::Packet::PubRec(v5::PubRec::new(id, None)),
            ),
            Step::Rel => self.write(
                v4::Packet::PubRel(v4::PubRel::new(id)),
                v5::Packet::PubRel(v5::PubRel::new(id, None)),
            ),
            Step::Comp => self.write(
                v4::Packet::PubComp(v4::PubComp::new(id)),
                v5::Packet::PubComp(v5::PubComp::new(id, None)),
            ),
        }
    }

    fn ping(&self) -> Result<Vec<u8>, String> {
        self.write(v4::Packet::PingReq, v5::Packet::PingReq(v5::PingReq))
    }

    fn goodbye(&self) -> Result<Vec<u8>, String> {
        self.write(
            v4::Packet::Disconnect,
            v5::Packet::Disconnect(v5::Disconnect::new(
                v5::DisconnectReasonCode::NormalDisconnection,
            )),
        )
    }

    /// The next packet of what came; nothing when it has not all come.
    fn read(&self, came: &mut bytes::BytesMut) -> Result<Option<Heard>, String> {
        let bad = |error: &dyn std::fmt::Display| format!("the server does not speak MQTT: {error}");

        if self.is_v5 {
            let limit = u32::try_from(MAX_TAKEN).ok();

            match v5::Packet::read(came, limit) {
                Ok(packet) => Ok(Some(hear5(packet))),
                Err(Error5::InsufficientBytes(_)) => Ok(None),
                Err(error) => Err(bad(&error)),
            }
        } else {
            match v4::Packet::read(came, MAX_TAKEN) {
                Ok(packet) => Ok(Some(hear4(packet))),
                Err(Error4::InsufficientBytes(_)) => Ok(None),
                Err(error) => Err(bad(&error)),
            }
        }
    }
}

/// The steps a message is confirmed in.
#[derive(Debug, Clone, Copy)]
enum Step {
    Ack,
    Rec,
    Rel,
    Comp,
}

fn hear4(packet: v4::Packet) -> Heard {
    match packet {
        v4::Packet::ConnAck(answer) => Heard::Welcome {
            refused: (answer.code != v4::ConnectReturnCode::Success)
                .then(|| format!("{:?}", answer.code)),
            at_once: None,
            keep_alive: None,
            details: vec![(
                "session-present".into(),
                answer.session_present.to_string(),
            )],
        },
        v4::Packet::Publish(message) => Heard::Published {
            topic: message.topic,
            qos: message.qos as u8,
            retain: message.retain,
            is_again: message.dup,
            id: message.pkid,
            data: message.payload.to_vec(),
            details: Vec::new(),
        },
        v4::Packet::PubAck(answer) => Heard::Confirmed {
            id: answer.pkid,
            refused: None,
        },
        v4::Packet::PubRec(answer) => Heard::Received(answer.pkid),
        v4::Packet::PubRel(answer) => Heard::Released(answer.pkid),
        v4::Packet::PubComp(answer) => Heard::Completed(answer.pkid),
        v4::Packet::SubAck(answer) => Heard::Subscribed(
            answer.pkid,
            answer
                .return_codes
                .into_iter()
                .map(|code| match code {
                    v4::SubscribeReasonCode::Success(qos) => Ok(qos as u8),
                    v4::SubscribeReasonCode::Failure => Err("the server refused it".to_string()),
                })
                .collect(),
        ),
        v4::Packet::UnsubAck(answer) => Heard::Unsubscribed(answer.pkid),
        v4::Packet::PingResp => Heard::Pong,
        _ => Heard::Other,
    }
}

fn hear5(packet: v5::Packet) -> Heard {
    match packet {
        v5::Packet::ConnAck(answer) => {
            let mut details: Details = vec![(
                "session-present".into(),
                answer.session_present.to_string(),
            )];
            let mut reason = None;
            let (mut at_once, mut keep_alive) = (None, None);

            if let Some(said) = answer.properties {
                at_once = said.receive_max;
                keep_alive = said.server_keep_alive;
                reason = said.reason_string;
                details.extend(
                    said.assigned_client_identifier
                        .map(|id| ("client-id".to_string(), id)),
                );
                details.extend(said.user_properties);
            }

            Heard::Welcome {
                refused: (answer.code != v5::ConnectReturnCode::Success).then(|| {
                    reason.map_or_else(
                        || format!("{:?}", answer.code),
                        |reason| format!("{:?}: {reason}", answer.code),
                    )
                }),
                at_once,
                keep_alive,
                details,
            }
        }
        v5::Packet::Publish(message) => {
            let mut details: Details = Vec::new();

            if let Some(said) = message.properties {
                details.extend(said.content_type.map(|kind| ("content-type".to_string(), kind)));
                details.extend(
                    said.response_topic
                        .map(|topic| ("response-topic".to_string(), topic)),
                );
                details.extend(said.correlation_data.map(|data| {
                    (
                        "correlation-data".to_string(),
                        String::from_utf8_lossy(&data).into_owned(),
                    )
                }));
                details.extend(said.user_properties);
            }

            Heard::Published {
                topic: String::from_utf8_lossy(&message.topic).into_owned(),
                qos: message.qos as u8,
                retain: message.retain,
                is_again: message.dup,
                id: message.pkid,
                data: message.payload.to_vec(),
                details,
            }
        }
        v5::Packet::PubAck(answer) => Heard::Confirmed {
            id: answer.pkid,
            refused: (!matches!(
                answer.reason,
                v5::PubAckReason::Success | v5::PubAckReason::NoMatchingSubscribers
            ))
            .then(|| format!("{:?}", answer.reason)),
        },
        v5::Packet::PubRec(answer)
            if matches!(
                answer.reason,
                v5::PubRecReason::Success | v5::PubRecReason::NoMatchingSubscribers
            ) =>
        {
            Heard::Received(answer.pkid)
        }
        // one that is refused goes no further
        v5::Packet::PubRec(answer) => Heard::Confirmed {
            id: answer.pkid,
            refused: Some(format!("{:?}", answer.reason)),
        },
        v5::Packet::PubRel(answer) => Heard::Released(answer.pkid),
        v5::Packet::PubComp(answer) => Heard::Completed(answer.pkid),
        v5::Packet::SubAck(answer) => Heard::Subscribed(
            answer.pkid,
            answer
                .return_codes
                .into_iter()
                .map(|code| match code {
                    v5::SubscribeReasonCode::Success(qos) => Ok(qos as u8),
                    code => Err(format!("{code:?}")),
                })
                .collect(),
        ),
        v5::Packet::UnsubAck(answer) => Heard::Unsubscribed(answer.pkid),
        v5::Packet::PingResp(_) => Heard::Pong,
        v5::Packet::Disconnect(said) => Heard::Goodbye(
            format!("{:?}", said.reason_code),
            said.properties
                .and_then(|said| said.reason_string)
                .unwrap_or_default(),
        ),
        _ => Heard::Other,
    }
}

/// What this side waits to be told of.
enum Waits {
    /// A message published to a topic.
    Message(String),
    Filters(Vec<(String, u8)>),
    Filter(String),
}

/// A connection, with what is under way over it.
struct Talk {
    wire: Wire,
    dialect: Dialect,
    came: bytes::BytesMut,
    waits: HashMap<u16, Waits>,
    /// The messages of quality two that came, and were not let go of yet.
    taken: HashSet<u16>,
    last_id: u16,
    at_once: usize,
    /// Whether it was let in.
    is_in: bool,
}

impl Talk {
    async fn write(&mut self, data: &[u8]) -> Result<(), crate::error::AppError> {
        let lost = |error: std::io::Error| crate::error::AppError::new(
            "live.lost",
            format!("the connection was lost: {error}"),
        );
        let write = async {
            self.wire.write_all(data).await.map_err(lost)?;
            self.wire.flush().await.map_err(lost)
        };

        timeout(WRITING, write)
            .await
            .unwrap_or_else(|_| Err(crate::error::AppError::new(
                "live.server_full_stop",
                "the server takes nothing more",
            )))
    }

    /// What the server says next. Nothing of it is lost when this is left halfway.
    async fn hear(&mut self) -> Result<Option<Heard>, crate::error::AppError> {
        loop {
            // what speaks something else would be waited for until it says enough
            if !self.is_in && self.came.first().is_some_and(|first| *first != WELCOME) {
                return Err(crate::error::AppError::new(
                    "mqtt.not_mqtt",
                    "the server does not speak MQTT",
                ));
            }
            if let Some(heard) = self.dialect.read(&mut self.came)? {
                return Ok(Some(heard));
            }

            let count = self
                .wire
                .read_buf(&mut self.came)
                .await
                .map_err(|error| crate::error::AppError::new(
                    "live.lost",
                    format!("the connection was lost: {error}"),
                ))?;

            if count == 0 {
                return Ok(None);
            }
        }
    }

    /// A number no message under way has.
    fn next_id(&mut self) -> Result<u16, crate::error::AppError> {
        if self.waits.len() >= self.at_once {
            return Err(crate::error::AppError::new(
                "mqtt.too_many_waiting",
                "too many messages wait to be confirmed",
            ));
        }

        loop {
            self.last_id = self.last_id.checked_add(1).unwrap_or(1);
            if !self.waits.contains_key(&self.last_id) {
                return Ok(self.last_id);
            }
        }
    }

    async fn subscribe(&mut self, filters: Vec<(String, u8)>) -> Result<(), crate::error::AppError> {
        let id = self.next_id()?;
        let packet = self.dialect.subscribe(id, &filters)?;

        self.waits.insert(id, Waits::Filters(filters));

        self.write(&packet).await
    }
}

/// Whether a message may go, before it does.
fn check(order: &Order) -> Result<(), crate::error::AppError> {
    let Outgoing {
        act, topic, qos, ..
    } = &order.message;

    if *qos > 2 {
        return Err(crate::error::AppError::new(
            "mqtt.qos_range",
            "the quality of service is 0, 1 or 2",
        ));
    }
    if topic.len() > usize::from(u16::MAX) || topic.contains('\0') {
        return Err(crate::error::AppError::new(
            "mqtt.bad_topic",
            "the topic is not one it may be sent to",
        ));
    }

    match act {
        Act::End => Ok(()),
        Act::Send if topic.is_empty() || !valid_topic(topic) => Err(format!(
            "`{topic}` is not a topic to publish to: it has no + or #"
        ).into()),
        Act::Subscribe | Act::Unsubscribe if !valid_filter(topic) => {
            Err(crate::error::AppError::new(
                "mqtt.bad_filter",
                format!("`{topic}` is not a filter of topics"),
            )
            .with("name", topic.to_string()))
        }
        _ => Ok(()),
    }
}

/// How a message goes, for the eye.
fn how(qos: u8, retain: bool, id: u16) -> Details {
    let mut details: Details = vec![("qos".into(), qos.to_string())];

    if retain {
        details.push(("retain".into(), "true".into()));
    }
    if id > 0 {
        details.push(("id".into(), id.to_string()));
    }

    details
}

/// Connects to a server and speaks until one of the two leaves.
pub async fn talk(
    net: &Net,
    prepared: &Prepared,
    place: &Place,
    mut io: Io,
) -> Result<End, crate::error::AppError> {
    let options = read_options(&prepared.headers)?;

    if !matches!(url::Url::parse(&prepared.url), Ok(url) if matches!(url.path(), "" | "/") && url.query().is_none())
    {
        return Err(crate::error::AppError::new(
            "mqtt.bad_address",
            "an MQTT address has only a host and a port",
        ));
    }
    for order in io.orders.saved() {
        check(order)?;
    }

    let mut talk = Talk {
        wire: net.connect(place, &[b"mqtt"]).await?,
        dialect: Dialect {
            is_v5: options.is_v5,
        },
        came: bytes::BytesMut::new(),
        waits: HashMap::new(),
        taken: HashSet::new(),
        last_id: 0,
        at_once: MAX_WAITING,
        is_in: false,
    };
    let hello = talk.dialect.connect(&options)?;

    talk.write(&hello).await?;

    let mut keep_alive = options.keep_alive;

    match talk.hear().await? {
        Some(Heard::Welcome {
            refused: None,
            at_once,
            keep_alive: wanted,
            details,
        }) => {
            talk.at_once = at_once.map_or(MAX_WAITING, |count| {
                usize::from(count).clamp(1, MAX_WAITING)
            });
            talk.is_in = true;
            keep_alive = wanted.filter(|wanted| *wanted > 0).unwrap_or(keep_alive);
            io.open(&as_shown(Protocol::Mqtt, &prepared.url), details);
        }
        Some(Heard::Welcome {
            refused: Some(why), ..
        }) => return Err(crate::error::AppError::new(
            "live.refused",
            format!("the server did not let it in: {why}"),
        )),
        Some(_) => return Err(crate::error::AppError::new(
            "mqtt.not_mqtt",
            "the server does not speak MQTT",
        )),
        None => return Err(crate::error::AppError::new(
            "mqtt.closed_early",
            "the server closed the connection: it may want another version, a user or a client id",
        )),
    }

    if !options.filters.is_empty() {
        talk.subscribe(options.filters).await?;
    }

    let every = Duration::from_secs(u64::from(keep_alive));
    let mut beat = interval_at(Instant::now() + every, every);
    let mut is_asked = false;

    loop {
        tokio::select! {
            heard = talk.hear() => match heard? {
                Some(heard) => {
                    is_asked = is_asked && heard != Heard::Pong;
                    if let Some(end) = take(&mut talk, &io, heard).await? {
                        return Ok(end);
                    }
                }
                None => return Ok(End::new(By::Server, "", "the server closed the connection")),
            },
            sending = io.orders.next() => {
                let Some(sending) = sending.filter(|one| one.order.message.act != Act::End) else {
                    let goodbye = talk.dialect.goodbye()?;

                    // with it, the will is not published
                    let _ = talk.write(&goodbye).await;
                    let _ = talk.wire.shutdown().await;

                    return Ok(End::by_you());
                };
                let result = send(&mut talk, &io, &sending.order).await;

                match result {
                    Ok(sent) => sending.answer(sent),
                    Err(lost) => {
                        sending.answer(Err(lost.clone()));

                        return Err(lost);
                    }
                }
            }
            _ = beat.tick() => {
                if is_asked {
                    return Ok(End::new(By::Error, "", "the server went silent"));
                }

                let ping = talk.dialect.ping()?;

                is_asked = true;
                talk.write(&ping).await?;
            }
        }
    }
}

/// Sends a message, or changes what is subscribed to. An error outside is of the
/// connection; inside, only of the message.
async fn send(talk: &mut Talk, io: &Io, order: &Order) -> Result<Result<(), crate::error::AppError>, crate::error::AppError> {
    let message = &order.message;

    if let Err(error) = check(order) {
        return Ok(Err(error));
    }

    // what goes with no confirmation needs no number
    let id = if message.act == Act::Send && message.qos == 0 {
        0
    } else {
        match talk.next_id() {
            Ok(id) => id,
            Err(error) => return Ok(Err(error)),
        }
    };
    let (packet, waits) = match message.act {
        Act::Subscribe => {
            let filters = vec![(message.topic.clone(), message.qos)];

            (
                talk.dialect.subscribe(id, &filters),
                Waits::Filters(filters),
            )
        }
        Act::Unsubscribe => (
            talk.dialect.unsubscribe(id, &message.topic),
            Waits::Filter(message.topic.clone()),
        ),
        _ => (
            talk.dialect.publish(id, order),
            Waits::Message(message.topic.clone()),
        ),
    };
    let packet = match packet {
        Ok(packet) => packet,
        Err(error) => return Ok(Err(error.into())),
    };

    if id > 0 {
        talk.waits.insert(id, waits);
    }
    if message.act == Act::Send {
        io.outlet.message(
            Given::new(Way::Out, &message.topic, &order.data, message.is_binary)
                .with(how(message.qos, message.retain, id)),
        );
    }
    talk.write(&packet).await?;

    Ok(Ok(()))
}

/// Takes what the server said, and answers it when it has to be. Gives how the connection
/// ended when that is what it said.
async fn take(talk: &mut Talk, io: &Io, heard: Heard) -> Result<Option<End>, String> {
    let outlet = &io.outlet;

    match heard {
        Heard::Published {
            topic,
            qos,
            retain,
            is_again,
            id,
            data,
            details,
        } => {
            // one of quality two is taken once, however many times it comes
            if qos < 2 || talk.taken.insert(id) {
                let mut all = how(qos, retain, id);

                if is_again {
                    all.push(("again".into(), "true".into()));
                }
                all.extend(details);
                outlet.message(Given::new(Way::In, &topic, &data, false).with(all));
            }

            let step = match qos {
                0 => return Ok(None),
                1 => Step::Ack,
                _ => Step::Rec,
            };
            let answer = talk.dialect.acknowledge(step, id)?;

            talk.write(&answer).await?;
        }
        Heard::Received(id) => {
            let answer = talk.dialect.acknowledge(Step::Rel, id)?;

            talk.write(&answer).await?;
        }
        Heard::Released(id) => {
            let answer = talk.dialect.acknowledge(Step::Comp, id)?;

            talk.taken.remove(&id);
            talk.write(&answer).await?;
        }
        Heard::Confirmed { id, refused } => {
            if let Some(Waits::Message(topic)) = talk.waits.remove(&id) {
                let label = if refused.is_some() { "refused" } else { "delivered" };

                outlet.message(
                    Given::control(label, &refused.unwrap_or_default())
                        .with(vec![("topic".into(), topic), ("id".into(), id.to_string())]),
                );
            }
        }
        Heard::Completed(id) => {
            if let Some(Waits::Message(topic)) = talk.waits.remove(&id) {
                outlet.message(
                    Given::control("delivered", "")
                        .with(vec![("topic".into(), topic), ("id".into(), id.to_string())]),
                );
            }
        }
        Heard::Subscribed(id, results) => {
            if let Some(Waits::Filters(filters)) = talk.waits.remove(&id) {
                for ((filter, _), result) in filters.into_iter().zip(results) {
                    let given = match &result {
                        Ok(qos) => Given::control("subscribed", "")
                            .with(vec![("topic".into(), filter), ("qos".into(), qos.to_string())]),
                        Err(why) => {
                            Given::control("refused", why).with(vec![("topic".into(), filter)])
                        }
                    };

                    outlet.message(given);
                }
            }
        }
        Heard::Unsubscribed(id) => {
            if let Some(Waits::Filter(filter)) = talk.waits.remove(&id) {
                outlet.message(
                    Given::control("unsubscribed", "").with(vec![("topic".into(), filter)]),
                );
            }
        }
        Heard::Goodbye(code, text) => return Ok(Some(End::new(By::Server, code, text))),
        Heard::Welcome { .. } | Heard::Pong | Heard::Other => {}
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(lines: &[(&str, &str)]) -> Vec<(String, String)> {
        lines
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect()
    }

    #[test]
    fn the_options_are_read_from_the_headers() {
        let options = read_options(&headers(&[
            ("Version", "5"),
            ("Client-Id", "me"),
            ("Username", "ana"),
            ("Password", "word"),
            ("Keep-Alive", "10"),
            ("Clean", "False"),
            ("Will", "status/me qos=1 retain"),
            ("Will-Message", "gone"),
            ("Subscribe", "a/+/b qos=2"),
            ("Subscribe", "c/#"),
        ]))
        .unwrap();
        let (will, text) = options.will.unwrap();

        assert!(options.is_v5 && !options.is_clean);
        assert_eq!((will.topic.as_str(), will.qos, will.retain), ("status/me", 1, true));
        assert_eq!(text, "gone");
        assert_eq!(options.filters, [("a/+/b".to_string(), 2), ("c/#".to_string(), 0)]);

        let usual = read_options(&[]).unwrap();

        assert!(usual.client_id.starts_with("vektora-") && usual.client_id.len() == 16);
        for bad in [
            ("Version", "4.2"),
            ("Keep-Alive", "0"),
            ("Will", "a/#"),
            ("Will-Message", "x"),
            ("Password", "x"),
            ("Subscribe", "a#"),
            ("Clean", "yes"),
            ("Accept", "x"),
        ] {
            assert!(read_options(&headers(&[bad])).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn what_is_written_is_what_the_protocol_says() {
        let options = Options {
            client_id: "a".into(),
            keep_alive: 10,
            ..read_options(&[]).unwrap()
        };
        let four = Dialect { is_v5: false };
        let five = Dialect { is_v5: true };

        assert_eq!(
            four.connect(&options).unwrap(),
            [0x10, 13, 0, 4, b'M', b'Q', b'T', b'T', 4, 2, 0, 10, 0, 1, b'a']
        );
        assert_eq!(
            five.connect(&options).unwrap(),
            [0x10, 14, 0, 4, b'M', b'Q', b'T', b'T', 5, 2, 0, 10, 0, 0, 1, b'a']
        );
        assert_eq!(
            four.subscribe(1, &[("a".into(), 1)]).unwrap(),
            [0x82, 6, 0, 1, 0, 1, b'a', 1]
        );
        assert_eq!(four.acknowledge(Step::Rel, 2).unwrap(), [0x62, 2, 0, 2]);
        assert_eq!(five.acknowledge(Step::Rel, 2).unwrap()[0], 0x62);
        assert_eq!(four.goodbye().unwrap(), [0xe0, 0]);
        assert_eq!(four.ping().unwrap(), [0xc0, 0]);
    }

    /// The app ends with a panic: nothing a server says may cause one.
    #[test]
    fn nonsense_is_an_error_and_nothing_worse() {
        let mut roll = crate::live::bench::dice();

        for is_v5 in [false, true] {
            let dialect = Dialect { is_v5 };
            let order = Order {
                message: Outgoing {
                    topic: "a/b".into(),
                    qos: 1,
                    ..Outgoing::default()
                },
                data: b"hello".to_vec(),
            };
            let mut seeds = vec![
                dialect.publish(7, &order).unwrap(),
                dialect.acknowledge(Step::Rec, 7).unwrap(),
                vec![0x20, 3, 0, 0, 0],
                vec![0x90, 4, 0, 1, 0, 1],
                vec![0xb0, 4, 0, 1, 0, 0],
                vec![0xe0, 6, 0x8b, 4, 0x1f, 0, 1, b'a'],
                vec![0x20, 14, 0, 0, 11, 0x21, 0, 2, 0x12, 0, 5, b'n', b'a', b'm', b'e', b'd'],
                vec![0x30, 13, 0, 1, b'a', 9, 0x26, 0, 1, b'k', 0, 1, b'v', 1, 1],
            ];

            seeds.extend((0..16).map(|kind| vec![kind << 4, 0]));

            for turn in 0..60_000 {
                let mut data = seeds[turn % seeds.len()].clone();

                for _ in 0..=roll(3) {
                    let at = roll(data.len());

                    match roll(4) {
                        0 => data[at] = u8::try_from(roll(256)).unwrap(),
                        1 => data[at] = data[at].wrapping_add(1),
                        2 => data.insert(at, u8::try_from(roll(256)).unwrap()),
                        _ if data.len() > 2 => {
                            data.remove(at);
                        }
                        _ => {}
                    }
                }
                // so that some of them are whole
                if roll(2) == 0 {
                    data[1] = u8::try_from(data.len() - 2).unwrap();
                }

                let read = std::panic::catch_unwind(|| {
                    let mut came = bytes::BytesMut::from(&data[..]);

                    while let Ok(Some(_)) = dialect.read(&mut came) {}
                });

                assert!(read.is_ok(), "{is_v5}: {data:?}");
            }
        }
    }

    #[test]
    fn a_packet_that_has_not_all_come_waits() {
        let four = Dialect { is_v5: false };
        let mut came = bytes::BytesMut::new();

        for byte in [0x30, 5, 0, 1, b'a', b'h'] {
            assert_eq!(four.read(&mut came), Ok(None));
            came.extend_from_slice(&[byte]);
        }
        assert_eq!(four.read(&mut came), Ok(None));
        came.extend_from_slice(b"i");
        assert!(matches!(
            four.read(&mut came),
            Ok(Some(Heard::Published { data, qos: 0, .. })) if data == b"hi"
        ));
        came.extend_from_slice(&[0x30, 0xff, 0xff, 0xff, 0x7f]);
        assert!(four.read(&mut came).is_err());
    }
}

#[cfg(test)]
mod integration {
    use std::sync::Arc;
    use std::time::Duration;

    use parking_lot::Mutex;
    use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

    use super::super::bench::{assert_clean, block, details, serve, tls, Bench, Told, TOKEN};
    use super::super::net::Net as TestNet;
    use super::super::{Act, By, LiveEvent, LiveManager, Outgoing, Way};

    type Seen = Arc<Mutex<Vec<String>>>;

    /// What a string takes in a packet.
    fn text(value: &[u8]) -> Vec<u8> {
        let length = u16::try_from(value.len()).unwrap();

        [&length.to_be_bytes(), value].concat()
    }

    /// A packet: its first byte, how long it is, and what it holds.
    fn packet(first: u8, body: &[u8]) -> Vec<u8> {
        let mut out = vec![first];
        let mut length = body.len();

        loop {
            let byte = u8::try_from(length % 128).unwrap();

            length /= 128;
            out.push(if length > 0 { byte | 128 } else { byte });
            if length == 0 {
                break;
            }
        }
        out.extend_from_slice(body);

        out
    }

    async fn take<S: AsyncRead + Unpin>(stream: &mut S) -> Option<(u8, Vec<u8>)> {
        let first = stream.read_u8().await.ok()?;
        let (mut length, mut shift) = (0_usize, 0);

        loop {
            let byte = stream.read_u8().await.ok()?;

            length |= usize::from(byte & 127) << shift;
            shift += 7;
            if byte & 128 == 0 {
                break;
            }
        }

        let mut body = vec![0; length];

        stream.read_exact(&mut body).await.ok()?;

        Some((first, body))
    }

    /// A string, and what is after it.
    fn cut(data: &[u8]) -> (Vec<u8>, &[u8]) {
        let length = usize::from(u16::from_be_bytes([data[0], data[1]]));

        (data[2..2 + length].to_vec(), &data[2 + length..])
    }

    /// A broker of one, written by hand from what the two versions say, so that what the
    /// app writes is not read by the same code. It publishes back what it is told.
    async fn broker<S: AsyncRead + AsyncWrite + Unpin>(mut stream: S, seen: Seen) {
        let Some((first, body)) = take(&mut stream).await else {
            return;
        };
        let is_v5 = body[6] == 5;
        let none: &[u8] = if is_v5 { &[0] } else { &[] };
        let mut rest = &body[10 + none.len()..];
        let mut said = Vec::new();

        assert_eq!((first, &body[..6]), (0x10, &b"\0\x04MQTT"[..]));
        // the will of version 5 has its own properties
        let has_will = body[7] & 4 != 0;

        for index in 0.. {
            if rest.is_empty() {
                break;
            }
            if has_will && is_v5 && index == 1 {
                rest = &rest[1..];
            }

            let (value, after) = cut(rest);

            said.push(String::from_utf8(value).unwrap());
            rest = after;
        }
        seen.lock().push(format!("connect {} {}", body[7], said.join(",")));

        if said[0] == "nobody" {
            let refused = if is_v5 {
                vec![0, 0x87, 0]
            } else {
                vec![0, 5]
            };

            let _ = stream.write_all(&packet(0x20, &refused)).await;
            return;
        }

        let welcome = if is_v5 {
            // it lets two messages wait, and calls it by a name
            let mut properties = vec![0x21, 0, 2, 0x12];

            properties.extend(text(b"named"));

            let mut body = vec![0, 0, u8::try_from(properties.len()).unwrap()];

            body.extend(properties);
            body
        } else {
            vec![1, 0]
        };

        stream.write_all(&packet(0x20, &welcome)).await.unwrap();

        while let Some((first, body)) = take(&mut stream).await {
            let mut says: Vec<Vec<u8>> = Vec::new();

            match first >> 4 {
                3 => {
                    let qos = (first >> 1) & 3;
                    let (topic, mut rest) = cut(&body);
                    let topic = String::from_utf8(topic).unwrap();
                    let mut id = [0, 0];

                    if qos > 0 {
                        id = [rest[0], rest[1]];
                        rest = &rest[2..];
                    }
                    rest = &rest[none.len()..];

                    let data = String::from_utf8(rest.to_vec()).unwrap();

                    seen.lock()
                        .push(format!("publish {topic} {qos} {} {data}", first & 1));
                    if topic == "unconfirmed" {
                        continue;
                    }
                    match qos {
                        1 if topic == "forbidden" && is_v5 => {
                            says.push(packet(0x40, &[id[0], id[1], 0x87, 0]));
                        }
                        1 => says.push(packet(0x40, &id)),
                        2 => says.push(packet(0x50, &id)),
                        _ => {}
                    }

                    match topic.as_str() {
                        "leave" if is_v5 => {
                            let mut properties = vec![0x1f];

                            properties.extend(text(b"for the night"));

                            let mut body =
                                vec![0x8b, u8::try_from(properties.len()).unwrap()];

                            body.extend(properties);
                            says.push(packet(0xe0, &body));
                        }
                        "leave" => return,
                        "split" => {
                            let (first, second) = TOKEN.split_at(5);

                            for half in [first, second] {
                                let body = [&text(b"half"), none, half.as_bytes()].concat();

                                says.push(packet(0x30, &body));
                            }
                        }
                        "flood" => {
                            for number in 0..20_000 {
                                let body =
                                    [&text(b"n"), none, number.to_string().as_bytes()].concat();

                                says.push(packet(0x30, &body));
                            }
                        }
                        // twice, as when the first was not confirmed in time
                        "twice" => {
                            let body = [&text(b"twice")[..], &[0, 9], none, b"once"].concat();

                            says.push(packet(0x34, &body));
                            says.push(packet(0x3c, &body));
                        }
                        "props" if is_v5 => {
                            let mut properties = vec![0x03];

                            properties.extend(text(b"text/plain"));
                            properties.push(0x26);
                            properties.extend(text(b"who"));
                            properties.extend(text(b"ana"));

                            let mut body = text(b"props");

                            body.push(u8::try_from(properties.len()).unwrap());
                            body.extend(properties);
                            body.extend(b"hi");
                            says.push(packet(0x30, &body));
                        }
                        "nonsense" => says.push(vec![0x30, 0xff, 0xff, 0xff, 0xff, 0xff]),
                        _ => {
                            let id: &[u8] = if qos > 0 { &[0, 7] } else { &[] };
                            let body =
                                [&text(topic.as_bytes())[..], id, none, data.as_bytes()].concat();

                            says.push(packet(0x30 | (qos << 1), &body));
                        }
                    }
                }
                4 => seen.lock().push("ack".into()),
                5 => {
                    seen.lock().push("rec".into());
                    says.push(packet(0x62, &body[..2]));
                }
                6 => {
                    assert_eq!(first, 0x62);
                    seen.lock().push("rel".into());
                    says.push(packet(0x70, &body[..2]));
                }
                7 => seen.lock().push("comp".into()),
                8 => {
                    let (filter, after) = cut(&body[2 + none.len()..]);
                    let filter = String::from_utf8(filter).unwrap();
                    let answer = if filter == "private/#" { 0x80 } else { after[0] & 3 };

                    assert_eq!(first, 0x82);
                    seen.lock().push(format!("subscribe {filter} {}", after[0] & 3));
                    says.push(packet(0x90, &[&body[..2], none, &[answer]].concat()));
                }
                10 => {
                    let answer: &[u8] = if is_v5 { &[0, 0] } else { &[] };

                    seen.lock().push("unsubscribe".into());
                    says.push(packet(0xb0, &[&body[..2], answer].concat()));
                }
                12 => {
                    seen.lock().push("ping".into());
                    // one that is told not to answers no more
                    if !said[0].starts_with("mute") {
                        says.push(packet(0xd0, &[]));
                    }
                }
                14 => {
                    seen.lock().push("goodbye".into());
                    break;
                }
                other => panic!("an unknown packet: {other}"),
            }

            if stream.write_all(&says.concat()).await.is_err() {
                break;
            }
        }
        seen.lock().push("gone".into());
    }

    async fn start() -> (u16, Seen) {
        let seen = Seen::default();
        let keep = seen.clone();
        let port = serve(move |stream| broker(stream, keep.clone())).await;

        (port, seen)
    }

    async fn until(seen: &Seen, what: &str) {
        for _ in 0..1600 {
            if seen.lock().iter().any(|one| one == what) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("{what} never came: {:?}", seen.lock());
    }

    /// Waits for what the connection says of itself, with the topic it is about.
    async fn control(told: &Told, label: &str, topic: &str) -> String {
        told.until(|events| {
            events.iter().find_map(|event| match event {
                LiveEvent::Message(one)
                    if one.label == label
                        && details(event).get("topic").is_some_and(|other| other == topic) =>
                {
                    Some(one.text.clone())
                }
                _ => None,
            })
        })
        .await
    }

    fn publish(topic: &str, qos: u8, text: &str) -> Outgoing {
        Outgoing {
            topic: topic.into(),
            qos,
            text: text.into(),
            ..Outgoing::default()
        }
    }

    #[test]
    fn messages_go_and_come_with_every_quality_in_both_versions() {
        block(async {
            for version in ["3.1.1", "5"] {
                let bench = Bench::new();
                let (port, seen) = start().await;
                let told = bench
                    .open(&format!(
                        "MQTT mqtt://127.0.0.1:{port}\nVersion: {version}\nClient-Id: me\nUsername: ana\nPassword: {{{{secret:TOKEN}}}}\nWill: status qos=1 retain\nWill-Message: lost\nSubscribe: a/# qos=1\nSubscribe: private/#\n\na/one retain\nfirst\nline\n===\na/two qos=1\n{{{{secret:TOKEN}}}}"
                    ))
                    .await
                    .unwrap();

                // both filters go in one packet, that this broker reads the first of
                control(&told, "subscribed", "a/#").await;
                control(&told, "delivered", "a/two").await;
                bench.send(publish("a/three", 2, "third")).await.unwrap();
                control(&told, "delivered", "a/three").await;

                let came = told.came(3).await;

                assert_eq!(came, ["first\nline", "[secret:TOKEN]", "third"], "{version}");
                until(&seen, "comp").await;
                {
                    let seen = seen.lock();

                    // user, password, will retained of quality one, clean
                    assert_eq!(seen[0], format!("connect 238 me,status,lost,ana,{TOKEN}"));
                    for one in [
                        "subscribe a/# 1",
                        "publish a/one 0 1 first\nline",
                        "publish a/three 2 0 third",
                        "ack",
                        "rec",
                        "rel",
                    ] {
                        assert!(seen.iter().any(|other| other == one), "{one}: {seen:?}");
                    }
                }

                let opened = details(&told.events()[0]);

                if version == "5" {
                    assert_eq!(opened["client-id"], "named");
                } else {
                    assert_eq!(opened["session-present"], "true");
                }

                for (act, topic, label) in [
                    (Act::Subscribe, "private/#", "refused"),
                    (Act::Subscribe, "b/+", "subscribed"),
                    (Act::Unsubscribe, "b/+", "unsubscribed"),
                ] {
                    bench
                        .send(Outgoing {
                            act,
                            topic: topic.into(),
                            ..Outgoing::default()
                        })
                        .await
                        .unwrap();
                    control(&told, label, topic).await;
                }
                for bad in [publish("a/#", 0, ""), publish("", 0, ""), publish("a", 3, "")] {
                    assert!(bench.send(bad).await.is_err());
                }
                assert_clean(&told);
                bench.close();
                assert_eq!(told.end().await.by, By::You);
                until(&seen, "goodbye").await;
                until(&seen, "gone").await;
            }
        });
    }

    #[test]
    fn one_of_quality_two_is_taken_once_and_a_secret_cut_in_two_is_out() {
        block(async {
            let bench = Bench::new();
            let (port, _) = start().await;
            let told = bench
                .open(&format!(
                    "MQTT 127.0.0.1:{port}\nUsername: {{{{secret:TOKEN}}}}\n\ntwice\n===\nsplit\n===\nend"
                ))
                .await
                .unwrap();

            // the last is empty, and is told all the same
            assert_eq!(
                told.came(4).await,
                ["once", "[secret:TOKEN]", "[secret:TOKEN]", ""]
            );
            assert_clean(&told);
        });
    }

    #[test]
    fn what_only_version_5_says_is_told() {
        block(async {
            let bench = Bench::new();
            let (port, _) = start().await;
            let told = bench
                .open(&format!("MQTT 127.0.0.1:{port}\nVersion: 5\n\nprops"))
                .await
                .unwrap();

            told.came(1).await;

            let came = told
                .messages()
                .into_iter()
                .find(|message| message.way == Way::In)
                .unwrap();
            let more = details(&LiveEvent::Message(came));

            assert_eq!((more["content-type"].as_str(), more["who"].as_str()), ("text/plain", "ana"));

            bench.send(publish("forbidden", 1, "x")).await.unwrap();
            assert!(control(&told, "refused", "forbidden").await.contains("NotAuthorized"));

            // it said that only two may wait
            for _ in 0..2 {
                bench.send(publish("unconfirmed", 1, "x")).await.unwrap();
            }
            assert!(bench
                .send(publish("unconfirmed", 1, "x"))
                .await
                .unwrap_err()
                .contains("wait to be confirmed"));

            bench.send(publish("leave", 0, "")).await.unwrap();

            let end = told.end().await;

            assert_eq!((end.by, end.text.as_str()), (By::Server, "for the night"));
            assert!(end.code.contains("ServerShuttingDown"), "{end:?}");
        });
    }

    #[test]
    fn who_is_not_let_in_is_told_why() {
        block(async {
            let bench = Bench::new();
            let (port, _) = start().await;

            for version in ["3.1.1", "5"] {
                let error = bench
                    .open(&format!(
                        "MQTT 127.0.0.1:{port}\nVersion: {version}\nClient-Id: nobody"
                    ))
                    .await
                    .err()
                    .unwrap();

                assert!(error.contains("NotAuthorized"), "{error}");
            }
            for (text, why) in [
                ("\nVersion: 9", "version"),
                ("\nAuthorization: x", "not an option"),
                ("/path", "only a host and a port"),
                ("\n\na/#\nx", "no + or #"),
                ("\n\na qos=7\nx", "qos"),
            ] {
                let error = bench
                    .open(&format!("MQTT mqtt://127.0.0.1:{port}{text}"))
                    .await
                    .err()
                    .unwrap();

                assert!(error.contains(why), "{why}: {error}");
            }
            assert!(bench
                .refused(&format!("MQTT mqtt://127.0.0.1:{port}\nPassword: {{{{secret:OTHER}}}}"))
                .contains("may not be sent"));
            assert!(bench
                .refused("MQTT mqtt://api.example.com\nUsername: a\nPassword: {{secret:OTHER}}")
                .contains("without TLS"));
        });
    }

    #[test]
    fn it_says_that_it_is_there_and_notices_who_is_not() {
        block(async {
            let bench = Bench::new();
            let (port, seen) = start().await;
            let (first, second) = (
                format!("MQTT 127.0.0.1:{port}\nKeep-Alive: 5"),
                format!("MQTT 127.0.0.1:{port}\nKeep-Alive: 5\nClient-Id: mute"),
            );
            let (told, mute) = tokio::join!(
                bench.open_as(
                    super::super::bench::whose("b"),
                    &first,
                ),
                bench.open(&second),
            );
            let (told, mute) = (told.unwrap(), mute.unwrap());

            assert!(mute.end().await.text.contains("went silent"));
            // the other asks again at that same moment: which of them is first is not known
            for _ in 0..1000 {
                if seen.lock().iter().filter(|one| *one == "ping").count() >= 3 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            assert!(seen.lock().iter().filter(|one| *one == "ping").count() >= 3);
            assert!(told.messages().is_empty() && told.events().len() == 1);
            assert_eq!(bench.manager.count(), 1);
        });
    }

    #[test]
    fn a_server_that_leaves_never_speaks_or_speaks_something_else() {
        block(async {
            let bench = Bench::new();
            let (port, _) = start().await;

            for (topic, by) in [("leave", By::Server), ("nonsense", By::Error)] {
                let told = bench
                    .open(&format!("MQTT 127.0.0.1:{port}\n\n{topic}"))
                    .await
                    .unwrap();

                assert_eq!(told.end().await.by, by, "{topic}");
            }

            let silent = serve(|mut stream| async move {
                let mut all = Vec::new();
                let _ = stream.read_to_end(&mut all).await;
            })
            .await;
            let error = bench
                .open(&format!("# @timeout 200\nMQTT 127.0.0.1:{silent}"))
                .await
                .err()
                .unwrap();

            assert!(error.contains("no answer in 0.2 s"), "{error}");

            let http = serve(|mut stream| async move {
                let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n").await;
                let mut all = Vec::new();
                let _ = stream.read_to_end(&mut all).await;
            })
            .await;
            let error = bench.open(&format!("MQTT 127.0.0.1:{http}")).await.err().unwrap();

            assert!(error.contains("does not speak MQTT"), "{error}");
        });
    }

    #[test]
    fn a_flood_is_told_in_parts() {
        block(async {
            let bench = Bench::new();
            let (port, _) = start().await;
            let told = bench
                .open(&format!("MQTT 127.0.0.1:{port}\n\nflood\n===\nend"))
                .await
                .unwrap();

            told.until(|events| {
                events
                    .iter()
                    .any(|event| matches!(event, LiveEvent::Message(one) if one.way == Way::In && one.label == "end"))
                    .then_some(())
            })
            .await;

            let lost: usize = told
                .events()
                .iter()
                .map(|event| match event {
                    LiveEvent::Dropped { messages, .. } => *messages,
                    _ => 0,
                })
                .sum();

            assert!(lost > 0);
            assert_eq!(told.messages().len() + lost, 20_003);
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
                        broker(stream, keep).await;
                    }
                }
            })
            .await;
            let text = format!(
                "MQTT mqtts://127.0.0.1:{port}\nUsername: a\nPassword: {{{{secret:TOKEN}}}}\n\nhi"
            );
            let error = Bench::new().open(&text).await.err().unwrap();

            assert!(error.contains("could not connect"), "{error}");
            assert!(seen.lock().is_empty());

            let bench = Bench::with(LiveManager::with_net(TestNet::trusting(config)));
            let told = bench.open(&text).await.unwrap();

            told.came(1).await;
            assert!(seen.lock()[0].ends_with(TOKEN));
        });
    }
}
