//! What the tests of the requests share: servers of this machine, on a port that is free,
//! that answer what a test says and keep what they were asked. Over TLS with certificates
//! made there and then.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use rcgen::{BasicConstraints, CertificateParams, DnType, IsCa, Issuer, KeyPair};
use tokio_rustls::rustls::crypto::aws_lc_rs;
use tokio_rustls::rustls::pki_types::{CertificateDer, PrivatePkcs8KeyDer};
use tokio_rustls::rustls::server::WebPkiClientVerifier;
use tokio_rustls::rustls::{RootCertStore, ServerConfig, ServerConnection, StreamOwned};

/// A request, as a server got it.
#[derive(Debug, Clone, Default)]
pub struct Asked {
    pub head: String,
    pub body: String,
}

impl Asked {
    /// Its address, with no host.
    pub fn path(&self) -> &str {
        self.head.split(' ').nth(1).unwrap_or_default()
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.head.lines().skip(1).find_map(|line| {
            let (other, value) = line.split_once(':')?;

            other.eq_ignore_ascii_case(name).then(|| value.trim())
        })
    }
}

pub type Seen = Arc<Mutex<Vec<Asked>>>;

/// An answer, whole.
pub fn reply(status: &str, headers: &[(&str, &str)], body: &str) -> String {
    let headers: String = headers
        .iter()
        .map(|(name, value)| format!("{name}: {value}\r\n"))
        .collect();

    format!(
        "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\n\r\n{body}",
        body.len()
    )
}

/// Reads a request; nothing once the other side is gone.
pub fn read(reader: &mut impl BufRead) -> Option<Asked> {
    let mut head = String::new();

    loop {
        let mut line = String::new();

        if reader.read_line(&mut line).ok()? == 0 {
            return None;
        }
        if line == "\r\n" {
            break;
        }
        head.push_str(&line);
    }

    let mut asked = Asked {
        head,
        body: String::new(),
    };
    let length = asked
        .header("content-length")
        .and_then(|length| length.parse().ok())
        .unwrap_or(0);
    let mut body = vec![0; length];

    reader.read_exact(&mut body).ok()?;
    asked.body = String::from_utf8_lossy(&body).into_owned();

    Some(asked)
}

/// Answers all that is asked over a connection. An answer may have `\0NUMBER\0` in it: so
/// many thousandths of a second pass before what follows.
fn talk(stream: impl Read + Write, seen: &Seen, answer: &dyn Fn(&Asked) -> String) {
    let mut reader = BufReader::new(stream);

    while let Some(asked) = read(&mut reader) {
        let text = answer(&asked);

        seen.lock().push(asked);

        for (index, part) in text.split('\0').enumerate() {
            if index % 2 == 1 {
                std::thread::sleep(Duration::from_millis(part.parse().unwrap()));
            } else if reader.get_mut().write_all(part.as_bytes()).is_err()
                || reader.get_mut().flush().is_err()
            {
                return;
            }
        }
        if text.is_empty() {
            return;
        }
    }
}

/// A port that is free, and a thread for each who comes to it.
pub fn serve(talk: impl Fn(TcpStream) + Send + Sync + 'static) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let talk = Arc::new(talk);

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let talk = talk.clone();

            std::thread::spawn(move || talk(stream));
        }
    });

    port
}

/// A site over http: its port, and what it was asked.
pub fn site(answer: impl Fn(&Asked) -> String + Send + Sync + 'static) -> (u16, Seen) {
    let seen = Seen::default();
    let held = seen.clone();

    (
        serve(move |stream| talk(stream, &held, &answer)),
        seen,
    )
}

/// A site over TLS.
pub fn secure_site(
    config: Arc<ServerConfig>,
    answer: impl Fn(&Asked) -> String + Send + Sync + 'static,
) -> (u16, Seen) {
    let seen = Seen::default();
    let held = seen.clone();
    let port = serve(move |stream| {
        let session = ServerConnection::new(config.clone()).unwrap();

        talk(StreamOwned::new(session, stream), &held, &answer);
    });

    (port, seen)
}

/// An authority nobody knows, that signs what a test needs.
pub struct Pki {
    pub root: CertificateDer<'static>,
    issuer: Issuer<'static, KeyPair>,
}

impl Pki {
    pub fn new() -> Self {
        let key = KeyPair::generate().unwrap();
        let mut params = CertificateParams::new(Vec::<String>::new()).unwrap();

        params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        params
            .distinguished_name
            .push(DnType::CommonName, "The authority of a test");

        Self {
            root: params.self_signed(&key).unwrap().der().clone(),
            issuer: Issuer::new(params, key),
        }
    }

    /// A certificate for some names, and its key.
    pub fn issue(&self, names: &[&str]) -> (CertificateDer<'static>, Vec<u8>) {
        let key = KeyPair::generate().unwrap();
        let names: Vec<String> = names.iter().map(ToString::to_string).collect();
        let mut params = CertificateParams::new(names.clone()).unwrap();

        params
            .distinguished_name
            .push(DnType::CommonName, names[0].clone());

        let made = params.signed_by(&key, &self.issuer).unwrap();

        (made.der().clone(), key.serialize_der())
    }

    /// How a site of some names is served; with `asks`, only to who has a certificate of
    /// this authority.
    pub fn server(&self, names: &[&str], asks: bool) -> Arc<ServerConfig> {
        let provider = Arc::new(aws_lc_rs::default_provider());
        let (cert, key) = self.issue(names);
        let builder = ServerConfig::builder_with_provider(provider.clone())
            .with_safe_default_protocol_versions()
            .unwrap();
        let builder = if asks {
            let mut roots = RootCertStore::empty();

            roots.add(self.root.clone()).unwrap();
            builder.with_client_cert_verifier(
                WebPkiClientVerifier::builder_with_provider(Arc::new(roots), provider)
                    .build()
                    .unwrap(),
            )
        } else {
            builder.with_no_client_auth()
        };

        Arc::new(
            builder
                .with_single_cert(vec![cert], PrivatePkcs8KeyDer::from(key).into())
                .unwrap(),
        )
    }
}

/// Bytes as a block of a PEM file.
pub fn pem(kind: &str, bytes: &[u8]) -> String {
    let text = crate::files::base64(bytes);
    let lines: Vec<&str> = text
        .as_bytes()
        .chunks(64)
        .map(|line| std::str::from_utf8(line).unwrap())
        .collect();

    format!("-----BEGIN {kind}-----\n{}\n-----END {kind}-----\n", lines.join("\n"))
}

/// Takes what comes on one side to the other, both ways, until one of them ends.
fn join(one: TcpStream, other: TcpStream) {
    let (mut from, mut to) = (one.try_clone().unwrap(), other.try_clone().unwrap());

    std::thread::spawn(move || {
        std::io::copy(&mut from, &mut to).ok();
        to.shutdown(std::net::Shutdown::Write).ok();
    });

    let (mut from, mut to) = (other, one);

    std::io::copy(&mut from, &mut to).ok();
    to.shutdown(std::net::Shutdown::Write).ok();
}

/// A proxy over http, that takes everybody to one port of this machine and keeps what it
/// was asked.
pub fn proxy(to: u16, answer: &'static str) -> (u16, Seen) {
    let seen = Seen::default();
    let held = seen.clone();
    let port = serve(move |mut stream| {
        // nothing of the site comes before it is answered
        let Some(asked) = read(&mut BufReader::new(stream.try_clone().unwrap())) else {
            return;
        };

        held.lock().push(asked);
        write!(stream, "HTTP/1.1 {answer}\r\n\r\n").unwrap();
        if answer.starts_with('2') {
            join(stream, TcpStream::connect(("127.0.0.1", to)).unwrap());
        }
    });

    (port, seen)
}

/// A SOCKS 5 proxy that asks for a user and a password. Keeps who asked and for where.
pub fn socks(to: u16) -> (u16, Arc<Mutex<Vec<String>>>) {
    let seen = Arc::<Mutex<Vec<String>>>::default();
    let held = seen.clone();
    let port = serve(move |mut stream| {
        let mut take = |length: usize| {
            let mut bytes = vec![0; length];

            stream.read_exact(&mut bytes).unwrap();
            bytes
        };
        let text = |bytes: Vec<u8>| String::from_utf8(bytes).unwrap();
        let count = take(2)[1];
        let ways = take(count.into());

        assert!(ways.contains(&2));
        stream.write_all(&[5, 2]).unwrap();

        let mut take = |length: usize| {
            let mut bytes = vec![0; length];

            stream.read_exact(&mut bytes).unwrap();
            bytes
        };
        let length = take(2)[1];
        let user = text(take(length.into()));
        let length = take(1)[0];
        let password = text(take(length.into()));

        stream.write_all(&[1, 0]).unwrap();

        let mut take = |length: usize| {
            let mut bytes = vec![0; length];

            stream.read_exact(&mut bytes).unwrap();
            bytes
        };
        let kind = take(4)[3];

        assert_eq!(kind, 3, "the name is for the proxy to look up");

        let length = take(1)[0];
        let host = text(take(length.into()));
        let port = take(2);

        held.lock().push(format!(
            "{user}:{password} {host}:{}",
            u16::from_be_bytes([port[0], port[1]])
        ));
        stream.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).unwrap();
        join(stream, TcpStream::connect(("127.0.0.1", to)).unwrap());
    });

    (port, seen)
}
