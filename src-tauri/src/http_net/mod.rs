//! How a request leaves this machine: who is trusted at the other side, who it says it is
//! by certificate, and the way there. The broker and the connections that stay open go
//! through here alike.

pub mod proxy;
pub mod trust;
pub mod wire;

#[cfg(test)]
pub(crate) mod bench;
#[cfg(test)]
mod way_tests;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tokio_rustls::rustls::crypto::aws_lc_rs;
use tokio_rustls::rustls::pki_types::CertificateDer;
use tokio_rustls::rustls::sign::CertifiedKey;
use tokio_rustls::rustls::{self, ClientConfig};
use url::{Host, Url};

use crate::config::{CertificateConfig, NetworkConfig};
use crate::http_cookies::Jar;
use crate::vault::{host_allowed, Vault};
use proxy::Route;

/// How long what was read of the certificates and of the system is good for.
const FRESH: Duration = Duration::from_secs(30);

/// A site of the settings: `host`, `host:port`, `[::1]:port` or `*.domain`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Site {
    host: String,
    /// Nothing for any port.
    port: Option<u16>,
}

impl Site {
    /// Reads one as it is written; nothing for what is not a site.
    pub fn read(text: &str) -> Option<Self> {
        let text = text.trim().to_ascii_lowercase();
        let (stars, rest) = text
            .strip_prefix("*.")
            .map_or(("", text.as_str()), |rest| ("*.", rest));

        if rest.is_empty() || rest.contains(['/', '@', '?', '#', '*']) {
            return None;
        }

        let url = Url::parse(&format!("site://{rest}")).ok()?;
        let host = match Host::parse(url.host_str()?).ok()? {
            Host::Domain(name) => name,
            Host::Ipv4(ip) => ip.to_string(),
            Host::Ipv6(ip) => ip.to_string(),
        };

        Some(Self {
            host: format!("{stars}{host}"),
            port: url.port(),
        })
    }

    /// Whether a host, with no brackets, is of it.
    pub fn covers(&self, host: &str, port: u16) -> bool {
        self.port.is_none_or(|own| own == port)
            && host_allowed(host, std::slice::from_ref(&self.host))
    }
}

/// A certificate of the settings, read the first time it is needed.
struct Identity {
    site: Site,
    config: CertificateConfig,
    held: Mutex<Option<Result<Arc<CertifiedKey>, String>>>,
}

/// A way TLS is spoken: whether the certificate is not looked at, and the place of the one
/// that is given.
type Spoken = (bool, Option<usize>);

/// How the requests of a run leave this machine.
#[derive(Default)]
pub struct Network {
    route: Route,
    insecure: Vec<Site>,
    authorities: Vec<CertificateDer<'static>>,
    /// The authorities of the settings that are not used, and why.
    problems: Vec<String>,
    identities: Vec<Identity>,
    vault: Option<Arc<Vault>>,
    /// The ways TLS is spoken, by the certificate it goes with: a site that is asked again
    /// takes its session up.
    configs: Mutex<HashMap<Spoken, Arc<ClientConfig>>>,
}

impl std::fmt::Debug for Network {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.debug_struct("Network").finish_non_exhaustive()
    }
}

impl Network {
    /// The one the settings say, with what the store of the system has for it.
    pub fn new(config: &NetworkConfig, vault: &Arc<Vault>) -> Self {
        let (authorities, problems) = trust::accepted(&config.authorities, vault);

        Self {
            route: Route::new(&config.proxy, vault),
            insecure: config
                .insecure_sites
                .iter()
                .filter_map(|site| Site::read(site))
                .collect(),
            authorities,
            problems,
            identities: config
                .certificates
                .iter()
                .filter_map(|config| {
                    Some(Identity {
                        site: Site::read(&config.site)?,
                        config: config.clone(),
                        held: Mutex::default(),
                    })
                })
                .collect(),
            vault: Some(vault.clone()),
            configs: Mutex::default(),
        }
    }

    /// The one of what is asked with no person there (the tools of an agent): it says who
    /// asks to nobody.
    pub fn with_no_identity(config: &NetworkConfig, vault: &Arc<Vault>) -> Self {
        Self::new(
            &NetworkConfig {
                certificates: Vec::new(),
                ..config.clone()
            },
            vault,
        )
    }

    /// Whether the certificate of a site is not looked at. Nothing secret goes there.
    pub fn is_insecure(&self, host: &str, port: u16) -> bool {
        self.insecure.iter().any(|site| site.covers(host, port))
    }

    /// Whether an address is of a site whose certificate is not looked at.
    pub fn is_insecure_url(&self, url: &Url) -> bool {
        url.scheme() == "https"
            && url
                .host_str()
                .zip(url.port_or_known_default())
                .is_some_and(|(host, port)| {
                    self.is_insecure(host.trim_matches(['[', ']']), port)
                })
    }

    /// The proxy on the way to a host; nothing for none.
    pub fn proxy(
        &self,
        host: &str,
        port: u16,
        is_tls: bool,
    ) -> Result<Option<Arc<proxy::Proxy>>, String> {
        let proxy = self.route.to(host, port, is_tls)?;

        // it would be told a password, and it may be anybody
        if let Some(proxy) = &proxy {
            if proxy.kind == proxy::Kind::Https
                && !proxy.user.is_empty()
                && self.is_insecure(&proxy.host, proxy.port)
            {
                return Err(format!(
                    "no password is sent to the proxy {}: its certificate is not checked, by the settings",
                    proxy.address()
                ));
            }
        }

        Ok(proxy)
    }

    /// The certificate that says who asks, for a host.
    fn identity(&self, host: &str, port: u16) -> Result<Option<(usize, Arc<CertifiedKey>)>, crate::error::AppError> {
        // one that says its port weighs more, and then the longest name
        let found = self
            .identities
            .iter()
            .enumerate()
            .filter(|(_, one)| one.site.covers(host, port))
            .max_by_key(|(_, one)| (one.site.port.is_some(), one.site.host.len()));
        let Some((index, one)) = found else {
            return Ok(None);
        };
        let mut held = one.held.lock();
        let read = held.get_or_insert_with(|| {
            let passphrase = match &self.vault {
                Some(vault) => trust::passphrase(vault, &one.config)?,
                None => None,
            };

            trust::read_identity(&one.config, passphrase.as_deref())
                .map(Arc::new)
                .map_err(String::from)
        });

        match read {
            Ok(key) => Ok(Some((index, key.clone()))),
            Err(error) => Err(format!("the certificate for {host} is not used: {error}").into()),
        }
    }

    /// How TLS is spoken with a host.
    pub fn tls(&self, host: &str, port: u16) -> Result<Arc<ClientConfig>, String> {
        let is_insecure = self.is_insecure(host, port);
        // who it is, is not told to who may be anybody
        let identity = if is_insecure {
            None
        } else {
            self.identity(host, port)?
        };
        let key = (is_insecure, identity.as_ref().map(|(index, _)| *index));

        if let Some(config) = self.configs.lock().get(&key) {
            return Ok(config.clone());
        }

        let provider = Arc::new(aws_lc_rs::default_provider());
        let failed =
            |error: &dyn std::fmt::Display| format!("the certificates could not be read: {error}");
        let builder = ClientConfig::builder_with_provider(provider.clone())
            .with_safe_default_protocol_versions()
            .map_err(|error| failed(&error))?
            .dangerous();
        let builder = if is_insecure {
            builder.with_custom_certificate_verifier(Arc::new(trust::Anyone(provider)))
        } else {
            // it is what this machine trusts, not less
            let verifier = if self.authorities.is_empty() {
                rustls_platform_verifier::Verifier::new(provider)
            } else {
                rustls_platform_verifier::Verifier::new_with_extra_roots(
                    self.authorities.iter().cloned(),
                    provider,
                )
            }
            .map_err(|error| failed(&error))?;

            builder.with_custom_certificate_verifier(Arc::new(verifier))
        };
        let config = Arc::new(match identity {
            Some((_, key)) => {
                builder.with_client_cert_resolver(Arc::new(trust::Always(key)))
            }
            None => builder.with_no_client_auth(),
        });

        self.configs.lock().insert(key, config.clone());

        Ok(config)
    }

    /// What went wrong on a connection, with what of the settings may have to do with it.
    pub fn explain(&self, error: std::io::Error) -> std::io::Error {
        let is_distrust = error
            .get_ref()
            .and_then(|inner| inner.downcast_ref::<rustls::Error>())
            .is_some_and(|error| matches!(error, rustls::Error::InvalidCertificate(_)));

        if !is_distrust || self.problems.is_empty() {
            return error;
        }

        std::io::Error::new(
            error.kind(),
            format!("{error}; {}", self.problems.join("; ")),
        )
    }

    /// What of the settings is not told where something went wrong.
    pub fn hidden(&self) -> Vec<(String, String)> {
        self.route.hidden()
    }
}

/// What a request goes with, said by who read it and never by a page.
#[derive(Debug, Clone, Default)]
pub struct Way {
    pub network: Arc<Network>,
    /// The cookies it takes and gives; nothing for none.
    pub cookies: Option<Arc<Jar>>,
}

impl PartialEq for Way {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.network, &other.network)
            && match (&self.cookies, &other.cookies) {
                (Some(one), Some(other)) => Arc::ptr_eq(one, other),
                (one, other) => one.is_none() && other.is_none(),
            }
    }
}

impl Eq for Way {}

/// How many times what the store has for the network was changed.
static CHANGES: AtomicU64 = AtomicU64::new(0);

/// Says that what the store has for the network is another.
pub fn has_changed() {
    CHANGES.fetch_add(1, Ordering::Relaxed);
}

/// The last network that was read, for a run after another not to read it again.
#[derive(Debug, Default)]
pub struct Networks(Mutex<Option<Last>>);

#[derive(Debug)]
struct Last {
    config: NetworkConfig,
    changes: u64,
    read: Instant,
    network: Arc<Network>,
}

impl Networks {
    /// The network the settings say.
    pub fn get(&self, config: &NetworkConfig, vault: &Arc<Vault>) -> Arc<Network> {
        let changes = CHANGES.load(Ordering::Relaxed);
        let mut last = self.0.lock();

        if let Some(last) = last.as_ref().filter(|last| {
            last.config == *config && last.changes == changes && last.read.elapsed() < FRESH
        }) {
            return last.network.clone();
        }

        let network = Arc::new(Network::new(config, vault));

        *last = Some(Last {
            config: config.clone(),
            changes,
            read: Instant::now(),
            network: network.clone(),
        });

        network
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_site_is_a_host_with_a_port_or_with_any() {
        for (site, host, port, is_covered) in [
            ("a.example.com", "a.example.com", 443, true),
            ("a.example.com", "a.example.com", 8443, true),
            ("A.example.com:8443", "a.example.com", 8443, true),
            ("a.example.com:8443", "a.example.com", 443, false),
            // the usual port is one like any other
            ("a.example.com:443", "a.example.com", 8443, false),
            ("*.example.com", "a.example.com", 443, true),
            ("*.example.com", "evil-example.com", 443, false),
            ("[::1]:9", "::1", 9, true),
            ("10.0.0.1", "10.0.0.1", 443, true),
        ] {
            assert_eq!(
                Site::read(site).unwrap().covers(host, port),
                is_covered,
                "{site} {host}:{port}"
            );
        }
        for bad in ["", "*", "https://a.org", "a.org/x", "a:b@c", "a b", "*.*.com", "a.org:99999"] {
            assert_eq!(Site::read(bad), None, "{bad}");
        }
    }
}
