//! What a connection tells the page: what came and what went, a few things at a time.
//!
//! What waits to be told has a limit. A service that says more than what can be shown
//! loses the oldest of it, and how much was lost is said.

use std::collections::VecDeque;
use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use tokio::sync::{watch, Notify};

use super::redact::Redactor;

/// How often what waits is told: one message at a time would bury the page.
const TOLD_EVERY: Duration = Duration::from_millis(50);
/// How many messages may wait to be told.
const MAX_WAITING: usize = 250;
/// How many bytes of messages may wait to be told.
const MAX_BYTES: usize = 2 * 1024 * 1024;
/// How much of a message is given.
const MAX_SHOWN: usize = 1024 * 1024;

/// Names and what they are, in the order they came: headers, trailers, properties.
pub type Details = Vec<(String, String)>;

/// Which way a message went.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Way {
    In,
    Out,
}

/// What a message is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Text,
    /// Its text is base64.
    Binary,
    /// Something the protocol says of itself: a subscription taken, a delivery confirmed.
    Control,
}

/// A message of a connection, with the secrets taken out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    /// Its place among all the ones of the connection, from one: also of the ones lost.
    pub number: u64,
    /// When it came or went, in milliseconds since 1970.
    pub at: i64,
    pub way: Way,
    pub kind: Kind,
    /// What it goes by: a topic, the name of an event. Empty for none.
    pub label: String,
    pub text: String,
    /// How many bytes it had.
    pub size: usize,
    /// Whether it was longer than what is given of it.
    pub is_cut: bool,
    /// How many times a secret was taken out of it.
    pub redacted: usize,
    pub details: Details,
}

/// Who ended a connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum By {
    /// The person, or the tab or the window it was of.
    You,
    Server,
    /// It took longer than it was given.
    Timeout,
    /// Something broke.
    Error,
}

/// How a connection ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct End {
    pub by: By,
    /// What the protocol calls it: `OK`, `NOT_FOUND`, `1000`. Empty when it says none.
    pub code: String,
    pub text: String,
    pub details: Details,
}

impl End {
    pub fn new(by: By, code: impl Into<String>, text: impl Into<String>) -> Self {
        Self {
            by,
            code: code.into(),
            text: text.into(),
            details: Vec::new(),
        }
    }

    pub fn by_you() -> Self {
        Self::new(By::You, "", "")
    }
}

/// Something of a connection the page is told.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LiveEvent {
    Open { url: String, details: Details },
    Message(Message),
    /// The page could not be told of these: they came too fast.
    Dropped { messages: usize, bytes: usize },
    Closed(End),
}

/// What tells the page, several things at once.
pub type Tell = Arc<dyn Fn(Vec<LiveEvent>) + Send + Sync>;

/// A message as a protocol gives it, with nothing taken out yet.
pub struct Given<'a> {
    pub way: Way,
    pub kind: Kind,
    pub label: &'a str,
    pub data: &'a [u8],
    pub details: Details,
}

impl<'a> Given<'a> {
    /// A message that came, or one that went: text, unless it cannot be read as such.
    pub fn new(way: Way, label: &'a str, data: &'a [u8], is_binary: bool) -> Self {
        Self {
            way,
            kind: if is_binary || std::str::from_utf8(data).is_err() {
                Kind::Binary
            } else {
                Kind::Text
            },
            label,
            data,
            details: Vec::new(),
        }
    }

    /// Something the protocol says of itself.
    pub fn control(label: &'a str, text: &'a str) -> Self {
        Self {
            way: Way::In,
            kind: Kind::Control,
            label,
            data: text.as_bytes(),
            details: Vec::new(),
        }
    }

    pub fn with(mut self, details: Details) -> Self {
        self.details = details;

        self
    }
}

#[derive(Default)]
struct Waiting {
    events: VecDeque<LiveEvent>,
    bytes: usize,
    dropped: usize,
    dropped_bytes: usize,
    number: u64,
    redactor: Redactor,
}

fn weight(event: &LiveEvent) -> usize {
    match event {
        LiveEvent::Message(message) => {
            message.text.len()
                + message.label.len()
                + message
                    .details
                    .iter()
                    .map(|(name, value)| name.len() + value.len())
                    .sum::<usize>()
        }
        _ => 0,
    }
}

impl Waiting {
    fn keep(&mut self, event: LiveEvent) {
        self.bytes += weight(&event);
        self.events.push_back(event);

        while self.events.len() > MAX_WAITING || (self.bytes > MAX_BYTES && self.events.len() > 1) {
            // only messages are lost: that it opened is always told
            let Some(at) = self
                .events
                .iter()
                .position(|event| matches!(event, LiveEvent::Message(_)))
            else {
                break;
            };

            if let Some(LiveEvent::Message(lost)) = self.events.remove(at) {
                self.dropped += 1;
                self.dropped_bytes += lost.size;
                self.bytes -= weight(&LiveEvent::Message(lost));
            }
        }
    }

    fn take(&mut self) -> Vec<LiveEvent> {
        let mut told: Vec<LiveEvent> = std::mem::take(&mut self.events).into();

        if self.dropped > 0 {
            // before the messages that were kept, which came later
            let at = told
                .iter()
                .position(|event| !matches!(event, LiveEvent::Open { .. }))
                .unwrap_or(told.len());

            told.insert(
                at,
                LiveEvent::Dropped {
                    messages: self.dropped,
                    bytes: self.dropped_bytes,
                },
            );
        }
        self.bytes = 0;
        self.dropped = 0;
        self.dropped_bytes = 0;

        told
    }

    fn clean(&self, details: Details) -> Details {
        details
            .into_iter()
            .map(|(name, value)| (self.redactor.whole(&name), self.redactor.whole(&value)))
            .collect()
    }
}

/// Where a connection leaves what it has to tell.
pub struct Outlet {
    waiting: Mutex<Waiting>,
    wake: Notify,
    tell: Tell,
    /// How many messages came.
    heard: watch::Sender<u64>,
}

impl Outlet {
    pub fn new(hidden: Vec<(String, String)>, tell: Tell) -> Self {
        Self {
            waiting: Mutex::new(Waiting {
                redactor: Redactor::new(hidden),
                ..Waiting::default()
            }),
            wake: Notify::new(),
            tell,
            heard: watch::Sender::new(0),
        }
    }

    /// Adds texts to take out of what comes from now on.
    pub fn hide(&self, hidden: Vec<(String, String)>) {
        if !hidden.is_empty() {
            self.waiting.lock().redactor.hide(hidden);
        }
    }

    /// A text with the secrets taken out.
    pub fn clean(&self, text: &str) -> String {
        self.waiting.lock().redactor.whole(text)
    }

    /// The next bytes of a place with the secrets out, for what is put inside a message.
    pub fn scrub(&self, place: &str, data: &[u8]) -> Vec<u8> {
        self.waiting.lock().redactor.bytes(place, data).0
    }

    /// Follows how many messages came.
    pub fn hears(&self) -> watch::Receiver<u64> {
        self.heard.subscribe()
    }

    pub fn open(&self, url: &str, details: Details) {
        {
            let mut waiting = self.waiting.lock();
            let event = LiveEvent::Open {
                url: waiting.redactor.whole(url),
                details: waiting.clean(details),
            };

            waiting.keep(event);
        }
        self.wake.notify_one();
    }

    pub fn message(&self, given: Given) {
        let Given {
            way,
            kind,
            label,
            data,
            details,
        } = given;

        {
            let mut waiting = self.waiting.lock();
            // what goes and what comes are followed apart, and so is each topic
            let place = format!("{way:?}\n{label}");
            let (mut data, redacted) = match (kind, std::str::from_utf8(data)) {
                (Kind::Binary, _) | (_, Err(_)) => waiting.redactor.bytes(&place, data),
                (_, Ok(text)) => {
                    let (text, count) = waiting.redactor.text(&place, text);

                    (text.into_bytes(), count)
                }
            };
            let size = given.data.len();
            let is_cut = data.len() > MAX_SHOWN;

            if is_cut {
                let mut end = MAX_SHOWN;

                // not through the middle of a letter
                while kind != Kind::Binary && end > 0 && data[end] & 0xc0 == 0x80 {
                    end -= 1;
                }
                data.truncate(end);
            }

            waiting.number += 1;

            let message = LiveEvent::Message(Message {
                number: waiting.number,
                at: chrono::Utc::now().timestamp_millis(),
                way,
                kind,
                label: waiting.redactor.whole(label),
                text: if kind == Kind::Binary {
                    crate::files::base64(&data)
                } else {
                    String::from_utf8_lossy(&data).into_owned()
                },
                size,
                is_cut,
                redacted,
                details: waiting.clean(details),
            });

            waiting.keep(message);
        }
        self.wake.notify_one();

        if way == Way::In && kind != Kind::Control {
            self.heard.send_modify(|count| *count += 1);
        }
    }

    /// Tells the page what waits, for as long as it is followed.
    pub async fn follow(&self) -> Infallible {
        loop {
            self.wake.notified().await;
            self.flush();
            tokio::time::sleep(TOLD_EVERY).await;
        }
    }

    fn flush(&self) {
        let told = self.waiting.lock().take();

        if !told.is_empty() {
            (self.tell)(told);
        }
    }

    /// Tells the last of it.
    pub fn close(&self, end: End) {
        {
            let mut waiting = self.waiting.lock();
            let event = LiveEvent::Closed(End {
                text: waiting.redactor.whole(&end.text),
                code: waiting.redactor.whole(&end.code),
                details: waiting.clean(end.details),
                by: end.by,
            });

            waiting.events.push_back(event);
        }
        self.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn outlet(hidden: Vec<(String, String)>) -> (Outlet, Arc<Mutex<Vec<Vec<LiveEvent>>>>) {
        let told: Arc<Mutex<Vec<Vec<LiveEvent>>>> = Arc::default();
        let heard = told.clone();

        (
            Outlet::new(hidden, Arc::new(move |events| heard.lock().push(events))),
            told,
        )
    }

    #[test]
    fn a_flood_loses_the_oldest_and_says_how_much() {
        let (outlet, told) = outlet(Vec::new());

        outlet.open("ws://x", Vec::new());
        for number in 0..1000 {
            let text = format!("message {number:04}");

            outlet.message(Given::new(Way::In, "", text.as_bytes(), false));
        }
        outlet.close(End::by_you());

        let told = told.lock();
        let events = &told[0];

        assert_eq!(told.len(), 1);
        assert_eq!(events.len(), MAX_WAITING + 2);
        assert!(matches!(events[0], LiveEvent::Open { .. }));
        assert_eq!(
            events[1],
            LiveEvent::Dropped {
                messages: 1001 - MAX_WAITING,
                bytes: 12 * (1001 - MAX_WAITING)
            }
        );
        assert!(
            matches!(&events[MAX_WAITING], LiveEvent::Message(message) if message.text == "message 0999" && message.number == 1000)
        );
        assert!(matches!(events[MAX_WAITING + 1], LiveEvent::Closed(_)));
    }

    #[test]
    fn a_long_message_is_cut_and_a_few_long_ones_are_all_that_wait() {
        let (outlet, told) = outlet(Vec::new());
        let long = "ñ".repeat(MAX_SHOWN);

        for _ in 0..5 {
            outlet.message(Given::new(Way::In, "", long.as_bytes(), false));
        }
        outlet.close(End::by_you());

        let told = told.lock();
        let kept: Vec<&Message> = told[0]
            .iter()
            .filter_map(|event| match event {
                LiveEvent::Message(message) => Some(message),
                _ => None,
            })
            .collect();

        assert_eq!(kept.len(), 2);
        assert!(kept[0].is_cut && kept[0].size == 2 * MAX_SHOWN);
        assert!(kept[0].text.len() <= MAX_SHOWN && kept[0].text.ends_with('ñ'));
    }

    #[test]
    fn every_part_of_a_message_is_cleaned() {
        let (outlet, told) = outlet(crate::broker::disguises("TOKEN", "abcd-1234-efgh"));
        let details = vec![("x".to_string(), "is abcd-1234-efgh".to_string())];

        outlet.open("ws://x?k=abcd-1234-efgh", details.clone());
        outlet.message(
            Given::new(Way::In, "t/abcd-1234-efgh", b"abcd-1234-efgh", false).with(details.clone()),
        );
        outlet.message(Given::new(Way::In, "t", b"\xffabcd-1234-efgh", false));
        outlet.close(End {
            details,
            ..End::new(By::Server, "1", "bye abcd-1234-efgh")
        });

        let text = serde_json::to_string(&*told.lock()).unwrap();

        assert!(!text.contains("abcd-1234-efgh"), "{text}");
        assert!(!text.contains(&crate::files::base64(b"\xffabcd-1234-efgh")));
        assert_eq!(text.matches("[secret:TOKEN]").count(), 7, "{text}");
    }

    /// The names the page reads (`ipc.model.ts`).
    #[test]
    fn it_is_told_by_the_names_the_page_knows() {
        let (outlet, told) = outlet(Vec::new());

        outlet.open("ws://x", vec![("a".into(), "b".into())]);
        outlet.message(Given::new(Way::Out, "l", b"t", false));
        outlet.close(End::new(By::Server, "1000", "bye"));

        let told: Vec<serde_json::Value> = told
            .lock()
            .iter()
            .flatten()
            .map(|event| serde_json::to_value(event).unwrap())
            .collect();
        let at = told[1]["at"].clone();

        assert_eq!(
            serde_json::Value::from(told),
            serde_json::json!([
                { "type": "open", "url": "ws://x", "details": [["a", "b"]] },
                {
                    "type": "message", "number": 1, "at": at, "way": "out", "kind": "text",
                    "label": "l", "text": "t", "size": 1, "isCut": false, "redacted": 0,
                    "details": []
                },
                { "type": "closed", "by": "server", "code": "1000", "text": "bye", "details": [] }
            ])
        );
        assert_eq!(
            serde_json::to_value(LiveEvent::Dropped { messages: 1, bytes: 2 }).unwrap(),
            serde_json::json!({ "type": "dropped", "messages": 1, "bytes": 2 })
        );
    }
}
