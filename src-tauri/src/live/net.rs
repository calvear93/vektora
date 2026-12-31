//! The wire under every live protocol: a connection to a host, with TLS or without it.
//! The certificates are the ones this machine trusts, as for any other request.

use std::sync::Arc;

use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio_rustls::rustls::pki_types::ServerName;
use tokio_rustls::rustls::ClientConfig;
use tokio_rustls::TlsConnector;
use url::{Host, Url};

use super::Protocol;
use crate::http_net::proxy::Kind;
use crate::http_net::Network;

/// Where a connection goes, and by which way.
#[derive(Debug, Clone)]
pub struct Place {
    pub host: String,
    pub port: u16,
    pub is_tls: bool,
    pub network: Arc<Network>,
}

/// What goes and comes, whatever is under it.
pub trait Duplex: AsyncRead + AsyncWrite + Send + Unpin {}

impl<T: AsyncRead + AsyncWrite + Send + Unpin> Duplex for T {}

pub type Wire = Box<dyn Duplex>;

/// Opens connections, all with the same idea of who to trust.
#[derive(Default)]
pub struct Net {
    /// Who is trusted, whatever the settings say: for tests.
    config: Option<Arc<ClientConfig>>,
}

impl Net {
    /// One that trusts what it is told to: for tests, with certificates of their own.
    #[cfg(test)]
    pub fn trusting(config: ClientConfig) -> Self {
        Self {
            config: Some(Arc::new(config)),
        }
    }

    /// Reaches a host, by its proxy when there is one.
    async fn reach(place: &Place) -> Result<Wire, String> {
        let Place {
            host,
            port,
            is_tls,
            network,
        } = place;
        let proxy = network.proxy(host, *port, *is_tls)?;
        let (to, by) = proxy
            .as_ref()
            .map_or((host, *port), |proxy| (&proxy.host, proxy.port));
        let stream = TcpStream::connect((to.as_str(), by))
            .await
            .map_err(|error| match &proxy {
                Some(proxy) => {
                    format!("could not connect to the proxy {}: {error}", proxy.address())
                }
                None => format!("could not connect to {host}:{port}: {error}"),
            })?;

        // a message is sent when it is written, however short
        let _ = stream.set_nodelay(true);

        let Some(proxy) = proxy else {
            return Ok(Box::new(stream));
        };
        let mut stream: Wire = Box::new(stream);

        if proxy.kind == Kind::Https {
            stream = secure(
                stream,
                &proxy.host,
                proxy.port,
                network.tls(&proxy.host, proxy.port)?,
                network,
            )
            .await?;
        }
        proxy.ask(&mut stream, host, *port).await?;

        Ok(stream)
    }

    /// Connects to a place. `speaks` is what is said over TLS that will be spoken.
    pub async fn connect(&self, place: &Place, speaks: &[&[u8]]) -> Result<Wire, String> {
        let stream = Self::reach(place).await?;

        if !place.is_tls {
            return Ok(stream);
        }

        let mut config = match &self.config {
            Some(config) => (**config).clone(),
            None => (*place.network.tls(&place.host, place.port)?).clone(),
        };

        config.alpn_protocols = speaks.iter().map(|name| name.to_vec()).collect();

        secure(
            stream,
            &place.host,
            place.port,
            Arc::new(config),
            &place.network,
        )
        .await
    }
}

/// Puts TLS over a connection to a host.
async fn secure(
    stream: Wire,
    host: &str,
    port: u16,
    config: Arc<ClientConfig>,
    network: &Network,
) -> Result<Wire, String> {
    let name = ServerName::try_from(host.to_string())
        .map_err(|_| format!("`{host}` is not a name a certificate may have"))?;
    let stream = TlsConnector::from(config)
        .connect(name, stream)
        .await
        .map_err(|error| {
            format!(
                "could not connect to {host}:{port}: {}",
                network.explain(error)
            )
        })?;

    Ok(Box::new(stream))
}

/// The address of a live request as an address over http, which is how the broker looks at
/// where it goes. One with no scheme goes over TLS, unless it is to this machine.
pub fn as_http(protocol: Protocol, address: &str) -> Result<String, String> {
    let address = address.trim();
    let scheme = address.split_once("://").filter(|(scheme, _)| {
        !scheme.is_empty()
            && scheme
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    });
    let Some((scheme, rest)) = scheme else {
        // no name of a host is read here: what cannot be told is taken as another machine
        let is_here = Url::parse(&format!("http://{address}"))
            .is_ok_and(|url| crate::broker::is_loopback(&url));

        return Ok(format!(
            "{}://{address}",
            if is_here { "http" } else { "https" }
        ));
    };
    let (plain, safe): (&[&str], &[&str]) = match protocol {
        Protocol::Grpc => (&["grpc", "http"], &["grpcs", "https"]),
        Protocol::Sse => (&["http"], &["https"]),
        Protocol::WebSocket | Protocol::SocketIo => (&["ws", "http"], &["wss", "https"]),
        Protocol::Mqtt => (&["mqtt", "tcp"], &["mqtts", "ssl", "tls"]),
    };
    let scheme = scheme.to_ascii_lowercase();

    if plain.contains(&scheme.as_str()) {
        Ok(format!("http://{rest}"))
    } else if safe.contains(&scheme.as_str()) {
        Ok(format!("https://{rest}"))
    } else {
        Err(format!(
            "{} goes to {}:// or {}://, not to {scheme}://",
            protocol.name(),
            plain[0],
            safe[0]
        ))
    }
}

/// An address over http as its protocol writes it, to be shown.
pub fn as_shown(protocol: Protocol, address: &str) -> String {
    match protocol {
        Protocol::WebSocket => address.replacen("http", "ws", 1),
        Protocol::Mqtt => address
            .replacen("http", "mqtt", 1)
            .trim_end_matches('/')
            .to_string(),
        _ => address.to_string(),
    }
}

/// Where an address over http goes, with the port of the protocol when it says none.
pub fn place_of(protocol: Protocol, address: &str) -> Result<Place, String> {
    let url = Url::parse(address).map_err(|error| format!("it is not an address: {error}"))?;
    let is_tls = url.scheme() == "https";
    let host = match url.host() {
        Some(Host::Domain(name)) => name.to_string(),
        Some(Host::Ipv4(ip)) => ip.to_string(),
        Some(Host::Ipv6(ip)) => ip.to_string(),
        None => return Err("the address has no host".into()),
    };
    // a port that is the usual one of http is lost as such: it is read as of no scheme
    let written = address
        .split_once("://")
        .and_then(|(_, rest)| Url::parse(&format!("live://{rest}")).ok())
        .and_then(|url| url.port());
    let usual = match (protocol, is_tls) {
        (Protocol::Mqtt, true) => 8883,
        (Protocol::Mqtt, false) => 1883,
        (_, true) => 443,
        (_, false) => 80,
    };

    Ok(Place {
        host,
        port: written.unwrap_or(usual),
        is_tls,
        network: Arc::default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_is_shown_as_its_protocol_writes_it() {
        for (protocol, address, shown) in [
            (Protocol::WebSocket, "https://http.org/x", "wss://http.org/x"),
            (Protocol::Mqtt, "https://broker:8883/", "mqtts://broker:8883"),
            (Protocol::Mqtt, "http://localhost", "mqtt://localhost"),
            (Protocol::Grpc, "https://a.org/b.C/D", "https://a.org/b.C/D"),
        ] {
            assert_eq!(as_shown(protocol, address), shown);
        }
    }

    #[test]
    fn an_address_with_no_scheme_goes_over_tls_unless_it_is_this_machine() {
        for (protocol, address, expected) in [
            (Protocol::Grpc, "localhost:50051/a.B/C", "http://localhost:50051/a.B/C"),
            (Protocol::Grpc, "[::1]:1/a.B/C", "http://[::1]:1/a.B/C"),
            (Protocol::Grpc, "api.example.com/a.B/C", "https://api.example.com/a.B/C"),
            // a name that only starts like this machine is another one
            (Protocol::Mqtt, "localhost.evil.example", "https://localhost.evil.example"),
            (Protocol::WebSocket, "WSS://x/y?u=http://z", "https://x/y?u=http://z"),
            (Protocol::SocketIo, "ws://x", "http://x"),
            (Protocol::Mqtt, "mqtts://x:8883", "https://x:8883"),
            (Protocol::Grpc, "x/a?u=http://z", "https://x/a?u=http://z"),
        ] {
            assert_eq!(as_http(protocol, address).as_deref(), Ok(expected));
        }

        assert!(as_http(Protocol::Mqtt, "https://x").is_err());
        assert!(as_http(Protocol::Sse, "file:///etc/passwd").is_err());
    }

    #[test]
    fn a_place_has_the_port_that_is_written_or_the_usual_one() {
        for (protocol, address, port) in [
            (Protocol::Mqtt, "http://x", 1883),
            (Protocol::Mqtt, "https://x", 8883),
            (Protocol::Mqtt, "https://x:443", 443),
            (Protocol::Mqtt, "http://x:80/", 80),
            (Protocol::Grpc, "https://x/a.B/C", 443),
            (Protocol::WebSocket, "http://x", 80),
            (Protocol::WebSocket, "http://[::1]:9/a", 9),
        ] {
            assert_eq!(place_of(protocol, address).unwrap().port, port, "{address}");
        }
        assert_eq!(place_of(Protocol::Grpc, "http://[::1]:9/a").unwrap().host, "::1");
    }
}
