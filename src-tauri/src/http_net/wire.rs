//! The connection under a request of the broker: the name of the host looked up, the
//! proxy, the socket and TLS, each with when it began and ended. Nothing is told of what
//! was not measured: a connection used again was not made again.

use std::sync::Arc;
use std::time::Instant;

use parking_lot::Mutex;
use serde::{Serialize, Serializer};
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::{ClientConnection, StreamOwned};
use ureq::config::Config;
use ureq::http::Uri;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::time::{Duration as Limit, Instant as Moment};
use ureq::unversioned::transport::{
    Buffers, ConnectProxyConnector, ConnectionDetails, Connector, LazyBuffers, NextTimeout,
    SocksConnector, TcpConnector, Transport, TransportAdapter,
};
use ureq::Error;

use super::Network;

/// How long each stage of an answer took. The ones of the last place it was asked to, when
/// it was redirected; what came before is told apart. A stage that did not happen is not
/// told: a connection that was used again, an address with no name to look up.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timings {
    /// What came before it: redirections, and the answer that asked who is there.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "as_millis")]
    pub earlier_ms: Option<u64>,
    /// Looking up the name of the host.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "as_millis")]
    pub lookup_ms: Option<u64>,
    /// Reaching the host, through the proxy when there is one.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "as_millis")]
    pub connect_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "as_millis")]
    pub tls_ms: Option<u64>,
    /// Writing the request.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "as_millis")]
    pub send_ms: Option<u64>,
    /// From the last of the request to the first of the answer.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "as_millis")]
    pub wait_ms: Option<u64>,
    /// From the first of the answer to its end; not told of a stream of events.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "as_millis")]
    pub download_ms: Option<u64>,
}

/// Held in millionths of a second, for a stage to be compared whole; told in thousandths.
fn as_millis<S: Serializer>(micros: &Option<u64>, serializer: S) -> Result<S::Ok, S::Error> {
    #[allow(clippy::cast_precision_loss)]
    serializer.serialize_f64(micros.unwrap_or_default() as f64 / 1000.0)
}

/// When each thing happened to the request under way.
#[derive(Debug, Clone, Copy, Default)]
struct Marks {
    looking: Option<Instant>,
    looked: Option<Instant>,
    connecting: Option<Instant>,
    connected: Option<Instant>,
    secured: Option<Instant>,
    /// When the connection was there to be written on.
    ready: Option<Instant>,
    sent: Option<Instant>,
    first: Option<Instant>,
}

/// Follows a request through its stages.
#[derive(Debug, Clone, Default)]
pub struct Clock(Arc<Mutex<Marks>>);

impl Clock {
    /// Begins again, for a request that may use the same connection.
    pub fn begin(&self) {
        *self.0.lock() = Marks {
            ready: Some(Instant::now()),
            ..Marks::default()
        };
    }

    fn mark(&self, change: impl FnOnce(&mut Marks, Instant)) {
        change(&mut self.0.lock(), Instant::now());
    }

    /// What was measured. `began` is when the first request went, `asked` when the last
    /// one did, and `ended` when its answer was whole; nothing while it goes on.
    pub fn timings(&self, began: Instant, asked: Instant, ended: Option<Instant>) -> Timings {
        let marks = *self.0.lock();
        let between = |from: Option<Instant>, to: Option<Instant>| {
            let time = to?.checked_duration_since(from?)?;

            Some(u64::try_from(time.as_micros()).unwrap_or(u64::MAX))
        };
        let earlier = between(Some(began), Some(asked));

        Timings {
            // less than this is only the time to begin
            earlier_ms: earlier.filter(|time| *time > 0),
            lookup_ms: between(marks.looking, marks.looked),
            connect_ms: between(marks.connecting, marks.connected),
            tls_ms: marks
                .secured
                .and_then(|secured| between(marks.connected, Some(secured))),
            send_ms: between(marks.ready, marks.sent),
            wait_ms: between(marks.sent, marks.first),
            download_ms: between(marks.first, ended),
        }
    }
}

/// Looks up the names of the hosts, and says how long that of the request took.
#[derive(Debug)]
pub struct Names {
    pub clock: Clock,
}

impl Resolver for Names {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, Error> {
        let is_name = uri.host().is_some_and(|host| {
            host.trim_matches(['[', ']'])
                .parse::<std::net::IpAddr>()
                .is_err()
        });
        let started = Instant::now();
        let found = DefaultResolver::default().resolve(uri, config, timeout);

        self.clock.mark(|marks, now| {
            // the name of a proxy is looked up while connecting: it is part of that
            if is_name && marks.connecting.is_none() {
                marks.looking = Some(started);
                marks.looked = Some(now);
            }
        });

        found
    }
}

/// Opens the connections of the broker.
#[derive(Debug)]
pub struct Wire {
    pub network: Arc<Network>,
    pub clock: Clock,
}

fn other(reason: String) -> Error {
    Error::Other(reason.into())
}

/// What is left of the time to connect.
fn time_left(details: &ConnectionDetails) -> Result<NextTimeout, Error> {
    let mut timeout = details.timeout;

    if let (Limit::Exact(limit), Moment::Exact(now), Moment::Exact(started)) =
        (timeout.after, (details.current_time)(), details.now)
    {
        let left = limit.saturating_sub(now.saturating_duration_since(started));

        if left.is_zero() {
            return Err(Error::Timeout(timeout.reason));
        }
        timeout.after = Limit::Exact(left);
    }

    Ok(timeout)
}

impl Wire {
    /// Puts TLS over a connection, trusting who this machine and the settings trust.
    fn secure(
        &self,
        details: &ConnectionDetails,
        stream: Box<dyn Transport>,
    ) -> Result<Box<dyn Transport>, Error> {
        let host = details.uri.host().unwrap_or_default();
        let host = host.trim_matches(['[', ']']).to_string();
        let port = details.uri.port_u16().unwrap_or(443);
        let config = self.network.tls(&host, port).map_err(other)?;
        let name = ServerName::try_from(host.clone())
            .map_err(|_| other(format!("`{host}` is not a name a certificate may have")))?;
        let mut session = ClientConnection::new(config, name)?;
        let mut socket = TransportAdapter::new(stream, details.current_time.clone());

        socket.set_timeout(time_left(details)?);
        session
            .complete_io(&mut socket)
            .map_err(|error| Error::Io(self.network.explain(error)))?;

        Ok(Box::new(Secure {
            buffers: LazyBuffers::new(
                details.config.input_buffer_size(),
                details.config.output_buffer_size(),
            ),
            stream: StreamOwned::new(session, socket),
        }))
    }
}

impl Connector<()> for Wire {
    type Out = Timed;

    fn connect(
        &self,
        details: &ConnectionDetails,
        _: Option<()>,
    ) -> Result<Option<Self::Out>, Error> {
        self.clock.mark(|marks, now| {
            // a proxy is connected to while connecting
            marks.connecting.get_or_insert(now);
        });

        let socks = SocksConnector::default().connect(details, None::<()>)?;
        let tunnel = ConnectProxyConnector::default().connect(details, socks)?;
        let Some(stream) = TcpConnector::default().connect(details, tunnel)? else {
            return Err(Error::ConnectionFailed);
        };
        let mut stream = stream.boxed();

        self.clock.mark(|marks, now| marks.connected = Some(now));

        if details.needs_tls() && !stream.is_tls() {
            stream = self.secure(details, stream)?;
            self.clock.mark(|marks, now| marks.secured = Some(now));
        } else {
            // TLS with a proxy is not TLS with the host
            self.clock.mark(|marks, _| marks.secured = None);
        }

        self.clock.mark(|marks, now| marks.ready = Some(now));

        Ok(Some(Timed {
            stream,
            clock: self.clock.clone(),
        }))
    }
}

/// A connection that says when it is written on, and when it is first answered.
#[derive(Debug)]
pub struct Timed {
    stream: Box<dyn Transport>,
    clock: Clock,
}

impl Transport for Timed {
    fn buffers(&mut self) -> &mut dyn Buffers {
        self.stream.buffers()
    }

    fn transmit_output(&mut self, amount: usize, timeout: NextTimeout) -> Result<(), Error> {
        self.stream.transmit_output(amount, timeout)?;
        self.clock.mark(|marks, now| {
            if marks.first.is_none() {
                marks.sent = Some(now);
            }
        });

        Ok(())
    }

    fn await_input(&mut self, timeout: NextTimeout) -> Result<bool, Error> {
        let has_come = self.stream.await_input(timeout)?;

        if has_come {
            self.clock.mark(|marks, now| {
                marks.first.get_or_insert(now);
            });
        }

        Ok(has_come)
    }

    fn is_open(&mut self) -> bool {
        self.stream.is_open()
    }

    fn is_tls(&self) -> bool {
        self.stream.is_tls()
    }
}

/// A connection over TLS.
struct Secure {
    buffers: LazyBuffers,
    stream: StreamOwned<ClientConnection, TransportAdapter>,
}

impl std::fmt::Debug for Secure {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.debug_struct("Secure").finish()
    }
}

impl Transport for Secure {
    fn buffers(&mut self) -> &mut dyn Buffers {
        &mut self.buffers
    }

    fn transmit_output(&mut self, amount: usize, timeout: NextTimeout) -> Result<(), Error> {
        use std::io::Write;

        self.stream.get_mut().set_timeout(timeout);
        self.stream.write_all(&self.buffers.output()[..amount])?;

        Ok(())
    }

    fn await_input(&mut self, timeout: NextTimeout) -> Result<bool, Error> {
        use std::io::Read;

        self.stream.get_mut().set_timeout(timeout);

        let amount = self.stream.read(self.buffers.input_append_buf())?;

        self.buffers.input_appended(amount);

        Ok(amount > 0)
    }

    fn is_open(&mut self) -> bool {
        self.stream.get_mut().get_mut().is_open()
    }

    fn is_tls(&self) -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::super::bench::{reply, site};
    use crate::broker::{deliver, prepare, Request, Response};
    use crate::vault::{MemoryStore, Vault};

    fn get(url: String) -> Response {
        let dir = tempfile::TempDir::new().unwrap();
        let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());
        let request = Request {
            method: "GET".into(),
            url,
            follow: true,
            ..Request::default()
        };

        deliver(&prepare(&request, &vault).unwrap()).unwrap()
    }

    #[test]
    fn each_stage_is_told_and_only_the_ones_there_were() {
        let (port, _) = site(|_| {
            "\u{0}80\u{0}HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nab\u{0}120\u{0}cd".into()
        });
        let answer = get(format!("http://127.0.0.1:{port}/"));
        let timings = answer.timings.unwrap();

        assert_eq!(answer.body, "abcd");
        // an address with no name, and with no TLS
        assert_eq!((timings.lookup_ms, timings.tls_ms), (None, None));
        assert!(timings.connect_ms.is_some() && timings.send_ms.is_some());
        assert!(timings.wait_ms.unwrap() >= 75_000, "{timings:?}");
        assert!(timings.download_ms.unwrap() >= 110_000, "{timings:?}");
        assert!(timings.earlier_ms.unwrap_or(0) < 70_000, "{timings:?}");

        // they are what the whole is made of
        let sum: u64 = [
            timings.earlier_ms,
            timings.connect_ms,
            timings.send_ms,
            timings.wait_ms,
            timings.download_ms,
        ]
        .into_iter()
        .flatten()
        .sum();

        assert!(sum / 1000 <= answer.elapsed_ms + 1, "{sum} {answer:?}");

        let told = serde_json::to_value(timings).unwrap();

        assert!(told.get("tlsMs").is_none(), "{told}");
        assert!(told["waitMs"].as_f64().unwrap() >= 75.0, "{told}");
    }

    #[test]
    fn a_name_is_looked_up_and_a_connection_used_again_was_not_made_again() {
        let (port, seen) = site(|asked| {
            if asked.path() == "/first" {
                format!(
                    "\u{0}60\u{0}{}",
                    reply("302 Found", &[("Location", "/second")], "")
                )
            } else {
                reply("200 OK", &[], "done")
            }
        });

        let named = get(format!("http://localhost:{port}/second")).timings.unwrap();

        assert!(named.lookup_ms.is_some(), "{named:?}");

        let moved = get(format!("http://127.0.0.1:{port}/first")).timings.unwrap();

        assert_eq!(seen.lock().len(), 3);
        assert_eq!((moved.lookup_ms, moved.connect_ms), (None, None), "{moved:?}");
        assert!(moved.earlier_ms.unwrap() >= 55_000, "{moved:?}");
        assert!(moved.wait_ms.unwrap() < 55_000, "{moved:?}");
    }
}
