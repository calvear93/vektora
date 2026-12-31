//! Where the browser comes back once the person logged in: a page of this machine that
//! lasts as long as that takes, and takes one answer.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use url::Url;

/// The most of a request that is read.
const MAX_HEAD: usize = 16 * 1024;

/// How long a browser has to say what it wants.
const TIMEOUT: Duration = Duration::from_secs(5);

/// How many may be talking at once.
const MAX_TALKS: usize = 16;

/// How often it looks at whether somebody came.
const CHECK: Duration = Duration::from_millis(20);

/// Reads the address the browser comes back to: of this machine, over http. Gives its
/// host, its port (zero for any that is free) and its path.
pub fn address(text: &str) -> Result<(String, u16, String), String> {
    let text = text.trim();

    if text.is_empty() {
        return Ok(("127.0.0.1".into(), 0, "/callback".into()));
    }

    let bad = || {
        "the browser can only come back to http://127.0.0.1 or http://localhost, with a port and a path"
            .to_string()
    };
    let url = Url::parse(text).map_err(|_| bad())?;
    let host = url.host_str().unwrap_or_default();

    if url.scheme() != "http"
        || !matches!(host, "127.0.0.1" | "localhost")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(bad());
    }

    // the port of http itself, when it is written, is one like any other
    let is_written = text
        .split_once("://")
        .and_then(|(_, rest)| rest.split('/').next())
        .is_some_and(|authority| authority.contains(':'));

    Ok((
        host.into(),
        url.port().unwrap_or(if is_written { 80 } else { 0 }),
        url.path().into(),
    ))
}

/// The page that waits for the browser.
pub struct Landing {
    listener: TcpListener,
    url: String,
    path: String,
    port: u16,
}

/// What the browser came back with.
type Came = Result<String, crate::error::AppError>;

impl Landing {
    /// Opens it on this machine, where nobody from outside comes.
    pub fn open(text: &str) -> Result<Self, String> {
        let (host, port, path) = address(text)?;
        let failed = |error: std::io::Error| {
            format!("the browser has nowhere to come back to on the port {port}: {error}")
        };
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).map_err(failed)?;
        let port = listener.local_addr().map_err(failed)?.port();

        listener.set_nonblocking(true).map_err(failed)?;

        Ok(Self {
            listener,
            // as it was written, for the server to know it
            url: format!("http://{host}:{port}{path}"),
            path,
            port,
        })
    }

    pub fn url(&self) -> &str {
        &self.url
    }

    /// Waits for the browser to come back with the code of the server. What comes with
    /// another mark is not of this time: it is told so, and it goes on waiting.
    pub fn wait(
        &self,
        state: &str,
        language: &str,
        patience: Duration,
        is_cancelled: &AtomicBool,
    ) -> Result<String, crate::error::AppError> {
        let started = Instant::now();
        let (tell, came) = mpsc::channel::<Came>();
        let is_done = Arc::new(AtomicBool::new(false));
        let talks = Arc::new(AtomicUsize::new(0));
        let is_spanish = language.starts_with("es");

        loop {
            if let Ok(came) = came.try_recv() {
                return came;
            }
            if is_cancelled.load(Ordering::Relaxed) {
                return Err(crate::error::AppError::new("cancelled", "it was cancelled"));
            }
            if started.elapsed() > patience {
                return Err(crate::error::AppError::new(
                    "oauth.late_login",
                    "nobody logged in, in time",
                ));
            }

            let Ok((stream, _)) = self.listener.accept() else {
                std::thread::sleep(CHECK);

                continue;
            };

            if talks.load(Ordering::Relaxed) >= MAX_TALKS {
                continue;
            }
            talks.fetch_add(1, Ordering::Relaxed);

            let (tell, is_done, talks) = (tell.clone(), is_done.clone(), talks.clone());
            let (state, path, port) = (state.to_string(), self.path.clone(), self.port);

            // one that says nothing does not keep the others waiting
            std::thread::spawn(move || {
                let mut stream = stream;
                let read = read_head(&mut stream)
                    .map_or(Said::Strange, |head| read(&head, &path, port, &state));
                let came = match read {
                    // one answer, and no more
                    Said::Came(came) if !is_done.swap(true, Ordering::Relaxed) => Some(came),
                    Said::Missing => {
                        write_page(&mut stream, "404 Not Found", "", is_spanish);

                        None
                    }
                    _ => {
                        write_page(&mut stream, "400 Bad Request", STRANGE[usize::from(is_spanish)], is_spanish);

                        None
                    }
                };

                if let Some(came) = came {
                    let text = match came {
                        Ok(_) => GOOD,
                        Err(_) => BAD,
                    }[usize::from(is_spanish)];

                    write_page(&mut stream, "200 OK", text, is_spanish);
                    tell.send(came).ok();
                }
                talks.fetch_sub(1, Ordering::Relaxed);
            });
        }
    }
}

const GOOD: [&str; 2] = [
    "Signed in. You can close this tab and go back to Vektora.",
    "Sesión iniciada. Puedes cerrar esta pestaña y volver a Vektora.",
];
const BAD: [&str; 2] = [
    "The server did not sign you in. You can close this tab: Vektora says why.",
    "El servidor no inició la sesión. Puedes cerrar esta pestaña: Vektora dice por qué.",
];
const STRANGE: [&str; 2] = [
    "This is not the sign-in Vektora is waiting for.",
    "Este no es el inicio de sesión que Vektora espera.",
];

/// What a request of a browser is.
#[derive(Debug, PartialEq, Eq)]
enum Said {
    Came(Came),
    /// It asks for something else, as a browser does of an icon.
    Missing,
    /// It is not of this time, or not of a browser that was sent here.
    Strange,
}

fn read_head(stream: &mut TcpStream) -> Option<String> {
    let started = Instant::now();
    let mut head = Vec::new();
    let mut piece = [0; 1024];

    // on some systems it would come as the listener is
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(TIMEOUT)).ok()?;
    stream.set_write_timeout(Some(TIMEOUT)).ok()?;

    while !head.windows(4).any(|end| end == b"\r\n\r\n") {
        let length = stream.read(&mut piece).ok()?;

        if length == 0 || head.len() + length > MAX_HEAD || started.elapsed() > TIMEOUT {
            return None;
        }
        head.extend_from_slice(&piece[..length]);
    }

    Some(String::from_utf8_lossy(&head).into_owned())
}

/// Whether two texts are the same, in a time that does not say where they differ.
fn is_same(one: &str, other: &str) -> bool {
    one.len() == other.len()
        && one
            .bytes()
            .zip(other.bytes())
            .fold(0, |found, (a, b)| found | (a ^ b))
            == 0
}

fn read(head: &str, path: &str, port: u16, state: &str) -> Said {
    let mut lines = head.split("\r\n");
    let mut words = lines.next().unwrap_or_default().split(' ');
    let (Some(method), Some(target)) = (words.next(), words.next()) else {
        return Said::Strange;
    };
    let mut hosts = lines.filter_map(|line| {
        let (name, value) = line.split_once(':')?;

        name.eq_ignore_ascii_case("host").then(|| value.trim())
    });
    let is_here = hosts.next().is_some_and(|host| {
        host == format!("127.0.0.1:{port}")
            || host.eq_ignore_ascii_case(&format!("localhost:{port}"))
            || (port == 80 && (host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost")))
    });

    // a page of another name that leads to this machine is not the server
    if method != "GET" || !is_here || !target.starts_with('/') {
        return Said::Strange;
    }

    let Ok(url) = Url::parse(&format!("http://127.0.0.1{target}")) else {
        return Said::Strange;
    };

    if url.path() != path {
        return Said::Missing;
    }

    let get = |name: &str| {
        let mut found = url.query_pairs().filter(|(other, _)| other == name);

        // written twice, nobody knows which is good
        found
            .next()
            .filter(|_| found.next().is_none())
            .map(|(_, value)| value.into_owned())
    };

    if !get("state").is_some_and(|came| is_same(&came, state)) {
        return Said::Strange;
    }
    if let Some(error) = get("error") {
        let more = get("error_description").unwrap_or_default();
        let clean: String = format!("{error} {more}")
            .trim()
            .chars()
            .map(|c| if c.is_control() { ' ' } else { c })
            .take(300)
            .collect();

        return Said::Came(Err(crate::error::AppError::new(
            "oauth.refused",
            format!("the server did not log in: {clean}"),
        )));
    }

    match get("code").filter(|code| !code.is_empty()) {
        Some(code) => Said::Came(Ok(code)),
        None => Said::Strange,
    }
}

/// A page with only a line of text: nothing of what came is written on it.
fn write_page(stream: &mut TcpStream, status: &str, text: &str, is_spanish: bool) {
    let page = format!(
        "<!doctype html><html lang=\"{}\"><meta charset=\"utf-8\"><title>Vektora</title>\
         <meta name=\"color-scheme\" content=\"light dark\">\
         <body style=\"font:16px system-ui;margin:20vh auto;max-width:32rem;padding:0 1rem;text-align:center\">\
         <p>{text}</p></body></html>",
        if is_spanish { "es" } else { "en" }
    );

    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'\r\n\
         X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n{page}",
        page.len()
    )
    .ok();
    stream.flush().ok();
    stream.shutdown(std::net::Shutdown::Write).ok();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn head(target: &str, host: &str) -> String {
        format!("GET {target} HTTP/1.1\r\nHost: {host}\r\n\r\n")
    }

    #[test]
    fn the_browser_comes_back_to_this_machine_only() {
        assert_eq!(address("").unwrap(), ("127.0.0.1".into(), 0, "/callback".into()));
        assert_eq!(
            address("http://localhost:8400/a/b").unwrap(),
            ("localhost".into(), 8400, "/a/b".into())
        );
        assert_eq!(address("http://localhost").unwrap().1, 0);
        assert_eq!(address("http://localhost:80").unwrap().1, 80);
        for bad in [
            "https://127.0.0.1:1/x",
            "http://example.com/x",
            "http://0.0.0.0:1/",
            "http://127.0.0.1.evil.net/",
            "http://a@127.0.0.1/",
            "http://127.0.0.1/?a=1",
            "x",
        ] {
            assert!(address(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_what_has_the_mark_of_this_time_is_taken() {
        let read = |target: &str, host: &str| read(&head(target, host), "/callback", 99, "mark");

        assert_eq!(
            read("/callback?code=a%20b&state=mark", "127.0.0.1:99"),
            Said::Came(Ok("a b".into()))
        );
        assert_eq!(
            read("/callback?code=c&state=mark", "LOCALHOST:99"),
            Said::Came(Ok("c".into()))
        );
        assert!(matches!(
            read("/callback?error=access_denied&state=mark&error_description=no%0d%0ax", "127.0.0.1:99"),
            Said::Came(Err(text)) if text.detail.contains("access_denied no  x")
        ));
        assert_eq!(read("/favicon.ico", "127.0.0.1:99"), Said::Missing);
        for (target, host) in [
            ("/callback?code=c", "127.0.0.1:99"),
            ("/callback?code=c&state=other", "127.0.0.1:99"),
            ("/callback?code=c&state=mark&state=mark", "127.0.0.1:99"),
            ("/callback?state=mark", "127.0.0.1:99"),
            ("/callback?error=x", "127.0.0.1:99"),
            ("/callback?code=c&state=mark", "evil.example:99"),
            ("/callback?code=c&state=mark", "127.0.0.1:98"),
            ("http://evil/callback?code=c&state=mark", "127.0.0.1:99"),
        ] {
            assert_eq!(read(target, host), Said::Strange, "{target} {host}");
        }
        for broken in ["", "GET", "GET \r\n\r\n", "\0\r\n: \r\n", "POST /callback?code=c&state=mark HTTP/1.1\r\nHost: 127.0.0.1:99"] {
            assert_eq!(super::read(broken, "/callback", 99, "mark"), Said::Strange, "{broken:?}");
        }
    }
}
