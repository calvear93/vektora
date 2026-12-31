//! The proxy on the way to a site: that of this machine, none, or the one of the
//! settings. This machine is always gone to directly.

use std::sync::Arc;

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use url::Url;

use super::Site;
use crate::config::ProxyConfig;
use crate::vault::{Vault, MIN_VALUE};

/// What the store has the password of a proxy under.
const PASSWORD: &str = "proxy";

/// The most of what a proxy says before the connection is of the site.
const MAX_HEAD: usize = 16 * 1024;

/// What is spoken with a proxy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Http,
    /// As the other, over TLS.
    Https,
    Socks4,
    Socks5,
}

/// A proxy, with who asks it.
#[derive(Clone, PartialEq, Eq)]
pub struct Proxy {
    pub kind: Kind,
    /// With no brackets.
    pub host: String,
    pub port: u16,
    pub user: String,
    pub password: String,
}

impl std::fmt::Debug for Proxy {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "Proxy({})", self.address())
    }
}

/// What `%41` and its like stand for, in the user and the password of an address.
fn unescape(text: &str) -> String {
    // `+` is a letter like any other here
    url::form_urlencoded::parse(format!("x={}", text.replace('+', "%2B").replace('&', "%26")).as_bytes())
        .next()
        .map(|(_, value)| value.into_owned())
        .unwrap_or_default()
}

impl Proxy {
    /// Reads one as it is written: `http://user:password@host:port`, or only its host and
    /// its port.
    pub fn read(text: &str) -> Result<Self, crate::error::AppError> {
        let text = text.trim();
        // what was written may have a password in it: it is not said back
        let bad = || crate::error::AppError::new(
            "proxy.bad_address",
            "the address of the proxy is not one",
        );
        let (scheme, rest) = text.split_once("://").unwrap_or(("http", text));
        let (kind, usual) = match scheme.to_ascii_lowercase().as_str() {
            "http" => (Kind::Http, 80),
            "https" => (Kind::Https, 443),
            "socks4" | "socks4a" => (Kind::Socks4, 1080),
            "socks" | "socks5" | "socks5h" => (Kind::Socks5, 1080),
            _ => return Err(crate::error::AppError::new(
                "proxy.bad_scheme",
                "a proxy is http://, https:// or socks5://",
            )),
        };
        let url = Url::parse(&format!("proxy://{rest}")).map_err(|_| bad())?;
        let host = url.host_str().unwrap_or_default().trim_matches(['[', ']']);

        if host.is_empty() || !matches!(url.path(), "" | "/") || url.query().is_some() {
            return Err(bad());
        }

        Ok(Self {
            kind,
            host: host.to_ascii_lowercase(),
            port: url.port().unwrap_or(usual),
            user: unescape(url.username()),
            password: unescape(url.password().unwrap_or_default()),
        })
    }

    /// Its address, with nothing of who asks it.
    pub fn address(&self) -> String {
        let scheme = match self.kind {
            Kind::Http => "http",
            Kind::Https => "https",
            Kind::Socks4 => "socks4",
            Kind::Socks5 => "socks5",
        };

        format!("{scheme}://{}", authority(&self.host, self.port))
    }

    /// As the broker opens its connections by it. The name of the site is looked up by the
    /// proxy: this machine may not know it.
    pub(crate) fn for_broker(&self) -> Result<ureq::Proxy, crate::error::AppError> {
        use ureq::ProxyProtocol;

        let host = if self.host.contains(':') {
            format!("[{}]", self.host)
        } else {
            self.host.clone()
        };
        let mut builder = ureq::Proxy::builder(match self.kind {
            Kind::Http => ProxyProtocol::Http,
            Kind::Https => ProxyProtocol::Https,
            Kind::Socks4 => ProxyProtocol::Socks4A,
            Kind::Socks5 => ProxyProtocol::Socks5h,
        })
        .host(&host)
        .port(self.port);

        if !self.user.is_empty() {
            builder = builder.username(&self.user).password(&self.password);
        }

        builder
            .build()
            .map_err(|_| crate::error::AppError::new(
                "proxy.bad_address",
                "the address of the proxy is not one",
            ))
    }

    /// Asks the proxy, over a connection to it, for one to a site.
    pub async fn ask<S>(&self, stream: &mut S, host: &str, port: u16) -> Result<(), crate::error::AppError>
    where
        S: AsyncRead + AsyncWrite + Unpin,
    {
        let failed = |error: std::io::Error| format!("the proxy did not answer: {error}");

        match self.kind {
            Kind::Http | Kind::Https => self.connect(stream, host, port).await?,
            Kind::Socks5 => self.socks5(stream, host, port).await?,
            Kind::Socks4 => {
                return Err(crate::error::AppError::new(
                    "proxy.socks4",
                    "what stays open does not go through a SOCKS 4 proxy: use SOCKS 5",
                ))
            }
        }

        stream.flush().await.map_err(|error| failed(error).into())
    }

    async fn connect<S>(&self, stream: &mut S, host: &str, port: u16) -> Result<(), crate::error::AppError>
    where
        S: AsyncRead + AsyncWrite + Unpin,
    {
        let failed = |error: std::io::Error| format!("the proxy did not answer: {error}");
        let site = authority(host, port);
        let who = if self.user.is_empty() {
            String::new()
        } else {
            let pair = format!("{}:{}", self.user, self.password);

            format!(
                "Proxy-Authorization: Basic {}\r\n",
                crate::files::base64(pair.as_bytes())
            )
        };

        stream
            .write_all(
                format!("CONNECT {site} HTTP/1.1\r\nHost: {site}\r\nUser-Agent: vektora\r\n{who}\r\n")
                    .as_bytes(),
            )
            .await
            .map_err(failed)?;
        stream.flush().await.map_err(failed)?;

        let mut head = Vec::new();

        // a letter at a time: what comes after it is of the site
        while !head.ends_with(b"\r\n\r\n") {
            if head.len() >= MAX_HEAD {
                return Err(crate::error::AppError::new(
                    "proxy.too_much",
                    "the proxy says too much",
                ));
            }
            head.push(stream.read_u8().await.map_err(failed)?);
        }

        let head = String::from_utf8_lossy(&head);
        let line = head.lines().next().unwrap_or_default();

        match line.split_whitespace().nth(1) {
            Some(status) if status.len() == 3 && status.starts_with('2') => Ok(()),
            Some("407") => Err(crate::error::AppError::new(
                "proxy.auth",
                "the proxy asks for a user and a password, or they are not these (407)",
            )),
            _ => Err(crate::error::AppError::new(
                "proxy.refused",
                format!("the proxy refused: {line}"),
            )),
        }
    }

    async fn socks5<S>(&self, stream: &mut S, host: &str, port: u16) -> Result<(), crate::error::AppError>
    where
        S: AsyncRead + AsyncWrite + Unpin,
    {
        const STRANGE: &str = "the proxy does not speak SOCKS 5";

        let failed = |error: std::io::Error| format!("the proxy did not answer: {error}");
        let short = |text: &str, what: &str| {
            u8::try_from(text.len()).map_err(|_| crate::error::AppError::new(
                "proxy.too_long",
                format!("{what} is too long for the proxy"),
            )
            .with("name", what.to_string()))
        };
        let hello: &[u8] = if self.user.is_empty() {
            &[5, 1, 0]
        } else {
            &[5, 2, 0, 2]
        };
        let mut said = [0; 2];

        stream.write_all(hello).await.map_err(failed)?;
        stream.flush().await.map_err(failed)?;
        stream.read_exact(&mut said).await.map_err(failed)?;

        match said {
            [5, 0] => {}
            [5, 2] if !self.user.is_empty() => {
                let mut who = vec![1, short(&self.user, "the user")?];

                who.extend(self.user.as_bytes());
                who.push(short(&self.password, "the password")?);
                who.extend(self.password.as_bytes());
                stream.write_all(&who).await.map_err(failed)?;
                stream.flush().await.map_err(failed)?;
                stream.read_exact(&mut said).await.map_err(failed)?;
                if said[1] != 0 {
                    return Err(crate::error::AppError::new(
                        "proxy.auth",
                        "the user or the password of the proxy are not these",
                    ));
                }
            }
            [5, _] => return Err(crate::error::AppError::new(
                "proxy.auth",
                "the proxy asks for a user and a password",
            )),
            _ => return Err(STRANGE.into()),
        }

        let mut ask = vec![5, 1, 0];

        match host.parse::<std::net::IpAddr>() {
            Ok(std::net::IpAddr::V4(ip)) => {
                ask.push(1);
                ask.extend(ip.octets());
            }
            Ok(std::net::IpAddr::V6(ip)) => {
                ask.push(4);
                ask.extend(ip.octets());
            }
            Err(_) => {
                ask.extend([3, short(host, "the host")?]);
                ask.extend(host.as_bytes());
            }
        }
        ask.extend(port.to_be_bytes());
        stream.write_all(&ask).await.map_err(failed)?;
        stream.flush().await.map_err(failed)?;

        let mut head = [0; 4];

        stream.read_exact(&mut head).await.map_err(failed)?;
        if head[0] != 5 {
            return Err(STRANGE.into());
        }
        if head[1] != 0 {
            return Err(format!(
                "the proxy refused: {}",
                match head[1] {
                    2 => "it is not allowed",
                    3 => "the network cannot be reached",
                    4 => "the host cannot be reached",
                    5 => "the host refused the connection",
                    6 => "it took too long",
                    _ => "it could not connect",
                }
            )
            .into());
        }

        let length = match head[3] {
            1 => 4,
            4 => 16,
            3 => usize::from(stream.read_u8().await.map_err(failed)?),
            _ => return Err(STRANGE.into()),
        };
        // where it goes out from, and its port: of no use here
        let mut rest = vec![0; length + 2];

        stream.read_exact(&mut rest).await.map_err(failed)?;

        Ok(())
    }
}

fn authority(host: &str, port: u16) -> String {
    if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}

/// The hosts that are gone to directly, as a list of the environment, of Windows or of
/// the settings writes them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct Exclusions(Vec<String>);

impl Exclusions {
    fn read(text: &str) -> Self {
        Self(
            text.split([',', ';', ' ', '\n'])
                .map(|one| one.trim().to_ascii_lowercase())
                .filter(|one| !one.is_empty())
                .collect(),
        )
    }

    /// Whether a host is one of them. A name is also of the ones under it, as the others
    /// that read these lists do.
    fn has(&self, host: &str, port: u16) -> bool {
        self.0.iter().any(|one| {
            if one == "*" {
                return true;
            }
            if one == "<local>" {
                return !host.contains(['.', ':']);
            }

            let one = one.strip_prefix("*.").or(one.strip_prefix('.')).unwrap_or(one);

            // `10.*`, as Windows writes a network
            if let Some(start) = one.strip_suffix('*') {
                return !start.is_empty() && host.starts_with(start);
            }

            Site::read(one).is_some_and(|site| {
                site.port.is_none_or(|own| own == port)
                    && (host == site.host || host.ends_with(&format!(".{}", site.host)))
            })
        })
    }
}

/// The proxy of the settings of this machine.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct System {
    /// For what goes over TLS and for what does not.
    secure: Option<Arc<Proxy>>,
    plain: Option<Arc<Proxy>>,
    exclusions: Exclusions,
}

impl System {
    /// The one the variables of the environment say; nothing when they say none.
    fn of_environment(read: impl Fn(&str) -> Option<String>) -> Option<Self> {
        let get = |names: [&str; 3]| {
            names
                .iter()
                .flat_map(|name| [name.to_ascii_lowercase(), (*name).to_string()])
                .filter_map(|name| read(&name))
                .filter(|value| !value.trim().is_empty())
                .find_map(|value| Proxy::read(&value).ok())
                .map(Arc::new)
        };
        let secure = get(["HTTPS_PROXY", "ALL_PROXY", "HTTP_PROXY"]);
        let plain = get(["HTTP_PROXY", "ALL_PROXY", "HTTPS_PROXY"]);

        (secure.is_some() || plain.is_some()).then(|| Self {
            secure,
            plain,
            exclusions: Exclusions::read(
                &read("no_proxy").or_else(|| read("NO_PROXY")).unwrap_or_default(),
            ),
        })
    }

    /// What Windows writes in its settings: `host:port` for all, or one for each kind of
    /// address (`http=…;https=…;socks=…`).
    #[cfg_attr(not(windows), allow(dead_code))]
    fn of_windows(server: &str, exclusions: &str) -> Option<Self> {
        let server = server.trim();
        let get = |kind: &str| {
            let one = if server.contains('=') {
                server.split(';').find_map(|part| {
                    let (name, value) = part.split_once('=')?;

                    name.trim().eq_ignore_ascii_case(kind).then(|| value.trim())
                })?
            } else {
                Some(server).filter(|server| !server.is_empty() && kind != "socks")?
            };
            let one = if kind == "socks" && !one.contains("://") {
                format!("socks5://{one}")
            } else {
                one.to_string()
            };

            Proxy::read(&one).ok().map(Arc::new)
        };
        let secure = get("https").or_else(|| get("socks"));
        let plain = get("http").or_else(|| get("socks"));

        (secure.is_some() || plain.is_some()).then(|| Self {
            secure,
            plain,
            exclusions: Exclusions::read(exclusions),
        })
    }

    fn read() -> Self {
        let found = Self::of_environment(|name| std::env::var(name).ok());

        #[cfg(windows)]
        let found = found.or_else(windows::read);

        found.unwrap_or_default()
    }
}

/// The settings of the proxy that Windows has for the person.
#[cfg(windows)]
mod windows {
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
    };

    const PATH: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    fn text(name: &str) -> Option<String> {
        let mut held = vec![0u16; 8192];
        let mut size = u32::try_from(held.len() * 2).ok()?;
        let (path, name) = (wide(PATH), wide(name));
        // SAFETY: the names end in zero, and the size is that of what is written on
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                path.as_ptr(),
                name.as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                held.as_mut_ptr().cast(),
                &raw mut size,
            )
        };

        if status != 0 {
            return None;
        }

        let end = held.iter().position(|letter| *letter == 0)?;

        Some(String::from_utf16_lossy(&held[..end]))
    }

    fn number(name: &str) -> Option<u32> {
        let mut held = 0u32;
        let mut size = 4u32;
        let (path, name) = (wide(PATH), wide(name));
        // SAFETY: as above, over a number of four bytes
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                path.as_ptr(),
                name.as_ptr(),
                RRF_RT_REG_DWORD,
                std::ptr::null_mut(),
                (&raw mut held).cast(),
                &raw mut size,
            )
        };

        (status == 0).then_some(held)
    }

    pub fn read() -> Option<super::System> {
        if number("ProxyEnable")? == 0 {
            return None;
        }

        super::System::of_windows(
            &text("ProxyServer")?,
            &text("ProxyOverride").unwrap_or_default(),
        )
    }
}

/// How the proxy of a site is told.
#[derive(Debug, Clone, Default)]
pub(super) enum Route {
    #[default]
    Direct,
    System(System),
    Manual(Result<Arc<Proxy>, crate::error::AppError>, Exclusions),
}

impl Route {
    pub fn new(config: &ProxyConfig, vault: &Vault) -> Self {
        match config.mode.as_str() {
            "none" => Self::Direct,
            "manual" => {
                let proxy = Proxy::read(&config.url).and_then(|mut proxy| {
                    if !config.user.trim().is_empty() {
                        proxy.user = config.user.trim().into();
                        proxy.password = vault
                            .read_long(PASSWORD, &password_key(&proxy))?
                            .unwrap_or_default();
                    }

                    Ok(Arc::new(proxy))
                });

                Self::Manual(
                    proxy,
                    Exclusions::read(&config.exclusions.join(",")),
                )
            }
            _ => Self::System(System::read()),
        }
    }

    pub fn to(&self, host: &str, port: u16, is_tls: bool) -> Result<Option<Arc<Proxy>>, String> {
        let host = host.trim_matches(['[', ']']).trim_end_matches('.').to_ascii_lowercase();
        let is_here = host == "localhost"
            || host
                .parse::<std::net::IpAddr>()
                .is_ok_and(|address| address.is_loopback());

        // what is secret goes to this machine with no TLS: it does not leave it
        if is_here {
            return Ok(None);
        }

        match self {
            Self::Direct => Ok(None),
            Self::System(system) => Ok(if system.exclusions.has(&host, port) {
                None
            } else if is_tls {
                system.secure.clone()
            } else {
                system.plain.clone()
            }),
            Self::Manual(proxy, exclusions) => {
                if exclusions.has(&host, port) {
                    Ok(None)
                } else {
                    proxy.clone().map(Some).map_err(Into::into)
                }
            }
        }
    }

    /// The passwords of its proxies: they are not told where something went wrong.
    pub fn hidden(&self) -> Vec<(String, String)> {
        let proxies: Vec<&Arc<Proxy>> = match self {
            Self::Direct => Vec::new(),
            Self::System(system) => {
                system.secure.iter().chain(&system.plain).collect()
            }
            Self::Manual(proxy, _) => proxy.iter().collect(),
        };

        proxies
            .into_iter()
            .filter(|proxy| proxy.password.len() >= MIN_VALUE)
            .map(|proxy| (proxy.password.clone(), "[proxy]".to_string()))
            .collect()
    }
}

fn password_key(proxy: &Proxy) -> String {
    format!("{}\n{}", proxy.address(), proxy.user)
}

/// Keeps the password of the proxy of the settings in the store of the system; an empty
/// one is forgotten. It is of its address and of its user: another proxy does not have it.
pub fn keep_password(vault: &Vault, config: &ProxyConfig, password: &str) -> Result<(), crate::error::AppError> {
    let mut proxy = Proxy::read(&config.url)?;

    proxy.user = config.user.trim().into();
    if proxy.user.is_empty() {
        return Err(crate::error::AppError::new("proxy.no_user", "a password goes with a user"));
    }
    super::has_changed();

    if password.is_empty() {
        vault.forget_long(PASSWORD, &password_key(&proxy))
    } else {
        vault.keep_long(PASSWORD, &password_key(&proxy), password)
    }
}

/// Whether there is a password for the proxy of the settings.
pub fn has_password(vault: &Vault, config: &ProxyConfig) -> bool {
    Proxy::read(&config.url).is_ok_and(|mut proxy| {
        proxy.user = config.user.trim().into();

        matches!(vault.read_long(PASSWORD, &password_key(&proxy)), Ok(Some(_)))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_proxy_is_read_and_its_password_is_not_told() {
        let read = Proxy::read("http://ana:p%40ss+1@Proxy.corp:8080/").unwrap();

        assert_eq!((read.user.as_str(), read.password.as_str()), ("ana", "p@ss+1"));
        assert_eq!(read.address(), "http://proxy.corp:8080");
        assert!(!format!("{read:?}").contains("p@ss"));
        assert_eq!(Proxy::read("proxy:3128").unwrap().port, 3128);
        assert_eq!(Proxy::read("socks5h://[::1]").unwrap().address(), "socks5://[::1]:1080");

        for bad in ["", "ftp://user:hidden@x", "http://", "http://user:hidden@x/path", "a b:1"] {
            assert!(!Proxy::read(bad).unwrap_err().detail.contains("hidden"), "{bad}");
        }
        for text in ["http://proxy:1", "https://[::1]:2", "socks4://a@b:3", "socks5://x"] {
            Proxy::read(text).unwrap().for_broker().unwrap();
        }
    }

    #[test]
    fn some_hosts_are_gone_to_directly() {
        let list = Exclusions::read("intra.corp, *.lab.corp;.dot.corp 10.* <local>,api.x:8443");

        for (host, port, is_out) in [
            ("intra.corp", 443, true),
            ("a.intra.corp", 443, true),
            ("notintra.corp", 443, false),
            ("x.lab.corp", 443, true),
            ("x.dot.corp", 443, true),
            ("10.1.2.3", 80, true),
            ("110.1.2.3", 80, false),
            ("server", 80, true),
            ("api.x", 8443, true),
            ("api.x", 443, false),
        ] {
            assert_eq!(list.has(host, port), is_out, "{host}:{port}");
        }
        assert!(Exclusions::read("*").has("anything", 1));
    }

    #[test]
    fn the_one_of_this_machine_is_read_from_where_it_is_written() {
        let variables = |given: &'static [(&str, &str)]| {
            System::of_environment(move |name| {
                given
                    .iter()
                    .find(|(other, _)| *other == name)
                    .map(|(_, value)| (*value).to_string())
            })
        };

        assert_eq!(variables(&[]), None);
        assert_eq!(variables(&[("HTTPS_PROXY", "  ")]), None);

        let read = variables(&[
            ("https_proxy", "http://a:1"),
            ("ALL_PROXY", "socks5://b:2"),
            ("NO_PROXY", "x.org"),
        ])
        .unwrap();
        let route = Route::System(read);
        let by = |host: &str, is_tls| {
            route
                .to(host, 443, is_tls)
                .unwrap()
                .map(|proxy| proxy.address())
        };

        assert_eq!(by("y.org", true).as_deref(), Some("http://a:1"));
        assert_eq!(by("y.org", false).as_deref(), Some("socks5://b:2"));
        assert_eq!(by("x.org", true), None);
        for here in ["localhost", "LOCALHOST.", "127.0.0.9", "[::1]"] {
            assert_eq!(by(here, false), None, "{here}");
        }

        let one = System::of_windows("proxy:8080", "*.corp;<local>").unwrap();

        assert_eq!(one.secure, one.plain);
        assert!(one.exclusions.has("server", 1));

        let each = System::of_windows("http=a:1;https=b:2;socks=c:3", "").unwrap();

        assert_eq!(each.plain.unwrap().address(), "http://a:1");
        assert_eq!(each.secure.unwrap().address(), "http://b:2");

        let socks = System::of_windows("socks=c:3", "").unwrap();

        assert_eq!(socks.secure.unwrap().address(), "socks5://c:3");
        assert_eq!(System::of_windows("", ""), None);
        assert_eq!(System::of_windows("ftp=a:1", ""), None);

        // whatever this machine has, it is read
        System::read();
    }
}
