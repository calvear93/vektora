//! Connections that stay open: gRPC, WebSocket, events of a server, Socket.IO and MQTT.
//!
//! Each protocol has a module that speaks it. Here is the one way to open, send and
//! close, whatever is spoken. A connection is of a tab and of its window, and ends with
//! them; what it says reaches the page several messages at a time (`outlet`), with the
//! secrets out (`redact`), and what goes is looked at by the broker (`ask`).
//!
//! Nothing is started until a connection is opened: they run on the runtime the app has.

pub mod ask;
pub mod grpc;
pub mod mqtt;
pub mod net;
pub mod outlet;
pub mod proto;
pub mod redact;
pub mod socketio;
pub mod sse;
pub mod websocket;

#[cfg(test)]
pub(crate) mod bench;

use std::collections::{HashMap, VecDeque};
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::time::sleep;

pub use ask::{Act, Ask, Filler, Order, Outgoing, Protocol, Saved};
pub use outlet::{By, Details, End, Given, Kind, LiveEvent, Message, Outlet, Tell, Way};

/// How long a connection may take to open, when its request does not say.
const OPENING: Duration = Duration::from_secs(30);
/// How long one that is closed has to say goodbye.
const GOODBYE: Duration = Duration::from_secs(1);
/// How many messages may wait to be sent.
const MAX_ORDERS: usize = 64;
/// How many connections may be open at once.
const MAX_OPEN: usize = 100;
/// The largest message that is taken.
pub(crate) const MAX_TAKEN: usize = 16 * 1024 * 1024;

/// Whose a connection is.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Whose {
    /// What the page calls it.
    pub id: String,
    /// The tab it is of, and the window.
    pub pane: String,
    pub window: String,
}

/// A message to send, and who waits to know whether it went.
pub struct Sending {
    pub order: Order,
    pub reply: Option<oneshot::Sender<Result<(), crate::error::AppError>>>,
}

impl Sending {
    /// Tells who sent it how it went.
    pub fn answer(self, result: Result<(), crate::error::AppError>) {
        if let Some(reply) = self.reply {
            let _ = reply.send(result);
        }
    }
}

/// What a connection has to send: the messages of its file and then the ones it is given.
pub struct Orders {
    saved: VecDeque<Saved>,
    given: mpsc::Receiver<Sending>,
    stop: watch::Receiver<bool>,
    heard: watch::Receiver<u64>,
    /// How many messages had come when the last one was sent.
    mark: u64,
}

impl Orders {
    /// The messages of the file, to look at them before connecting.
    pub fn saved(&self) -> impl Iterator<Item = &Order> {
        self.saved.iter().map(|saved| &saved.order)
    }

    /// Takes the messages of the file away, for who sends them on its own.
    pub fn take_saved(&mut self) -> Vec<Saved> {
        std::mem::take(&mut self.saved).into()
    }

    /// The next message to send; nothing once the connection is to be closed. One that
    /// waits for the other side to speak lets the ones of the person go before.
    pub async fn next(&mut self) -> Option<Sending> {
        loop {
            if *self.stop.borrow() {
                return None;
            }

            let heard = *self.heard.borrow_and_update();
            let is_waiting = match self.saved.front() {
                Some(saved) if !saved.waits || heard > self.mark => {
                    self.mark = heard;

                    return self.saved.pop_front().map(|saved| Sending {
                        order: saved.order,
                        reply: None,
                    });
                }
                first => first.is_some(),
            };

            tokio::select! {
                biased;
                _ = self.stop.wait_for(|stop| *stop) => return None,
                sending = self.given.recv() => return sending,
                changed = self.heard.changed(), if is_waiting => {
                    changed.ok()?;
                }
            }
        }
    }
}

/// Tells who opened a connection how that went, once.
struct Opening(Mutex<Option<oneshot::Sender<Result<(), crate::error::AppError>>>>);

impl Opening {
    fn is_over(&self) -> bool {
        self.0.lock().is_none()
    }

    /// Says how it went. Gives whether nobody had been told yet.
    fn tell(&self, result: Result<(), crate::error::AppError>) -> bool {
        match self.0.lock().take() {
            Some(sender) => {
                let _ = sender.send(result);

                true
            }
            None => false,
        }
    }
}

/// What who speaks a protocol is given: what to send, and where to leave what comes.
pub struct Io {
    pub outlet: Arc<Outlet>,
    pub orders: Orders,
    opening: Arc<Opening>,
}

impl Io {
    /// Says that the connection is open, and what the other side said to open it.
    pub fn open(&self, url: &str, details: Details) {
        self.outlet.open(url, details);
        self.opening.tell(Ok(()));
    }
}

/// What a connection is opened with, whatever it speaks.
pub struct Line {
    /// What has to be taken out of all that comes.
    pub hidden: Vec<(String, String)>,
    pub saved: Vec<Saved>,
    /// How the messages of the person are made ready; nothing for what only listens.
    pub filler: Option<Filler>,
    /// How long it may take to open.
    pub timeout: Option<Duration>,
}

struct Held {
    whose: Whose,
    /// Tells one from another that took its name.
    number: u64,
    given: mpsc::Sender<Sending>,
    stop: watch::Sender<bool>,
    outlet: Arc<Outlet>,
    filler: Option<Arc<Filler>>,
}

/// The connections that are open.
#[derive(Default)]
pub struct LiveManager {
    held: Mutex<HashMap<String, Held>>,
    opened: AtomicU64,
    net: net::Net,
}

impl LiveManager {
    #[cfg(test)]
    pub fn with_net(net: net::Net) -> Self {
        Self {
            net,
            ..Self::default()
        }
    }

    /// Opens what a request asks for, and waits until it is open. What it says comes to
    /// `tell`, the last of it how it ended.
    pub async fn open(self: &Arc<Self>, whose: Whose, ask: Ask, tell: Tell) -> Result<(), crate::error::AppError> {
        let Ask {
            protocol,
            prepared,
            place,
            timeout,
            filler,
            saved,
            protos,
            proto_paths,
            folder,
        } = ask;
        let line = Line {
            hidden: prepared.hidden.clone(),
            saved,
            filler: Some(filler),
            timeout,
        };
        let manager = self.clone();

        match protocol {
            Protocol::Grpc => {
                let source = proto::Source {
                    protos,
                    paths: proto_paths,
                    folder,
                };

                self.run(whose, line, tell, move |io| async move {
                    grpc::talk(&manager.net, &prepared, &place, source, timeout, io).await
                })
                .await
            }
            Protocol::WebSocket => {
                self.run(whose, line, tell, move |io| async move {
                    websocket::talk(&manager.net, &prepared, &place, io).await
                })
                .await
            }
            Protocol::Sse => {
                self.run(whose, line, tell, move |io| sse::talk(prepared, io))
                    .await
            }
            Protocol::SocketIo => {
                self.run(whose, line, tell, move |io| async move {
                    socketio::talk(&manager.net, &prepared, &place, io).await
                })
                .await
            }
            Protocol::Mqtt => {
                self.run(whose, line, tell, move |io| async move {
                    mqtt::talk(&manager.net, &prepared, &place, io).await
                })
                .await
            }
        }
    }

    /// The services a gRPC request may call, from its `.proto` files or from the server.
    pub async fn services(&self, ask: Ask) -> Result<Vec<proto::Service>, String> {
        let limit = ask.timeout.unwrap_or(OPENING);
        let hidden = ask.prepared.hidden.clone();
        let source = proto::Source {
            protos: ask.protos,
            paths: ask.proto_paths,
            folder: ask.folder,
        };
        let read = grpc::services(&self.net, &ask.prepared, &ask.place, source);

        match tokio::time::timeout(limit, read).await {
            Ok(Ok(mut services)) => {
                let clean = |text: &mut String| *text = crate::broker::redact(text, &hidden).0;

                // a server may say back what it was asked with
                for service in &mut services {
                    clean(&mut service.name);
                    for method in &mut service.methods {
                        clean(&mut method.name);
                        clean(&mut method.path);
                        clean(&mut method.input);
                        clean(&mut method.output);
                        clean(&mut method.sample);
                    }
                }

                Ok(services)
            }
            Ok(Err(error)) => Err(crate::broker::redact(&error, &hidden).0),
            Err(_) => Err(late(limit)),
        }
    }

    /// Runs who speaks a protocol for as long as the connection lasts, and waits until it
    /// is open.
    pub async fn run<F>(
        self: &Arc<Self>,
        whose: Whose,
        line: Line,
        tell: Tell,
        talk: impl FnOnce(Io) -> F + Send + 'static,
    ) -> Result<(), crate::error::AppError>
    where
        F: Future<Output = Result<End, crate::error::AppError>> + Send + 'static,
    {
        let outlet = Arc::new(Outlet::new(line.hidden, tell));
        let (given, orders) = mpsc::channel(MAX_ORDERS);
        let (stop, stopped) = watch::channel(false);
        let (told, opened) = oneshot::channel();
        let opening = Arc::new(Opening(Mutex::new(Some(told))));
        let number = self.opened.fetch_add(1, Ordering::Relaxed);
        let limit = line.timeout.unwrap_or(OPENING);
        let id = whose.id.clone();

        {
            let mut held = self.held.lock();

            if held.len() >= MAX_OPEN && !held.contains_key(&id) {
                return Err("too many connections are open: close one first".into());
            }

            let before = held.insert(
                id.clone(),
                Held {
                    whose,
                    number,
                    given,
                    stop,
                    outlet: outlet.clone(),
                    filler: line.filler.map(Arc::new),
                },
            );

            // the one that had its name ends
            if let Some(before) = before {
                before.stop.send_replace(true);
            }
        }

        let io = Io {
            orders: Orders {
                saved: line.saved.into(),
                given: orders,
                stop: stopped.clone(),
                heard: outlet.hears(),
                mark: 0,
            },
            outlet: outlet.clone(),
            opening: opening.clone(),
        };
        let manager = self.clone();

        tauri::async_runtime::spawn(async move {
            let end = {
                let talk = talk(io);
                let goodbye = async {
                    let mut stopped = stopped;

                    let _ = stopped.wait_for(|stop| *stop).await;
                    if opening.is_over() {
                        sleep(GOODBYE).await;
                    }
                };
                let too_late = async {
                    sleep(limit).await;
                    if opening.is_over() {
                        std::future::pending::<()>().await;
                    }
                };

                tokio::select! {
                    biased;
                    end = talk => end,
                    () = goodbye => Ok(End::by_you()),
                    () = too_late => Err(late(limit).into()),
                    never = outlet.follow() => match never {},
                }
            };

            // its name is free before anybody knows that it ended
            manager.forget(&id, number);

            let why = match &end {
                Ok(end) if end.by == By::You => {
                    crate::error::AppError::new("cancelled", "it was cancelled")
                }
                Ok(end) => outlet.clean(&end.text).into(),
                // with its code: what it says is cleaned as any other text of it
                Err(error) => error.clone().cleaned(|text| outlet.clean(text)),
            };

            if !opening.tell(Err(why)) {
                outlet.close(end.unwrap_or_else(|error| End::new(By::Error, "", error)));
            }
        });

        opened
            .await
            .unwrap_or_else(|_| Err("the connection could not be opened".into()))
    }

    fn forget(&self, id: &str, number: u64) {
        let mut held = self.held.lock();

        if held.get(id).is_some_and(|one| one.number == number) {
            held.remove(id);
        }
    }

    /// Sends a message over a connection of a window. Waits until it is written, and says
    /// why when it cannot be.
    pub async fn send(&self, window: &str, id: &str, message: Outgoing) -> Result<(), crate::error::AppError> {
        const CLOSED: &str = "the connection is closed";

        let (given, outlet, filler) = {
            let held = self.held.lock();
            let one = held
                .get(id)
                .filter(|one| one.whose.window == window)
                .ok_or(CLOSED)?;

            (one.given.clone(), one.outlet.clone(), one.filler.clone())
        };
        let filler = filler.ok_or("this connection only listens")?;
        // the store of the system may take its time
        let (order, hidden) =
            tauri::async_runtime::spawn_blocking(move || filler.ready(message))
                .await
                .map_err(|_| "the message could not be read".to_string())?
                .map_err(|error| outlet.clean(&error))?;

        // before it goes: its answer may come at once
        outlet.hide(hidden);

        let (reply, answer) = oneshot::channel();

        given
            .try_send(Sending {
                order,
                reply: Some(reply),
            })
            .map_err(|error| match error {
                mpsc::error::TrySendError::Full(_) => {
                    "too many messages are waiting to be sent".to_string()
                }
                mpsc::error::TrySendError::Closed(_) => CLOSED.to_string(),
            })?;
        // so that the connection may tell that nobody else will send
        drop(given);

        answer
            .await
            .unwrap_or_else(|_| Err("it was closed before the message went".into()))
            .map_err(|error| error.cleaned(|text| outlet.clean(text)))
    }

    /// Closes a connection of a window, or stops opening it.
    pub fn close(&self, window: &str, id: &str) {
        self.close_where(|whose| whose.window == window && whose.id == id);
    }

    /// Closes what a tab has open.
    pub fn close_pane(&self, window: &str, pane: &str) {
        self.close_where(|whose| whose.window == window && whose.pane == pane);
    }

    /// Closes what a window has open.
    pub fn close_window(&self, window: &str) {
        self.close_where(|whose| whose.window == window);
    }

    fn close_where(&self, is_one: impl Fn(&Whose) -> bool) {
        for one in self.held.lock().values() {
            if is_one(&one.whose) {
                one.stop.send_replace(true);
            }
        }
    }

    /// How many connections are open.
    pub fn count(&self) -> usize {
        self.held.lock().len()
    }
}

/// What is said of what took too long.
pub(crate) fn late(limit: Duration) -> String {
    format!("there was no answer in {} s", limit.as_secs_f32())
}
