//! Certificates: the authorities that are trusted besides the ones of this machine, the
//! ones that say who asks, and the sites whose certificate is not looked at.
//!
//! An authority of the settings is used only once the person accepted it in the app, and
//! that is kept in the store of the system: who can write the settings cannot make the
//! app trust a certificate of its own.

use std::path::Path;
use std::sync::Arc;

use serde::Serialize;
use tokio_rustls::rustls::client::danger::{
    HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier,
};
use tokio_rustls::rustls::client::ResolvesClientCert;
use tokio_rustls::rustls::crypto::{
    aws_lc_rs, verify_tls12_signature, verify_tls13_signature, CryptoProvider,
};
use tokio_rustls::rustls::pki_types::pem::{PemObject, SectionKind};
use tokio_rustls::rustls::pki_types::{
    CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, UnixTime,
};
use tokio_rustls::rustls::sign::CertifiedKey;
use tokio_rustls::rustls::{DigitallySignedStruct, Error, SignatureScheme};
use x509_cert::der::Decode;

use crate::config::CertificateConfig;
use crate::http_auth::sha256;
use crate::vault::Vault;

/// The largest file of certificates that is read.
const MAX_FILE: u64 = 4 * 1024 * 1024;

/// What the store has the accepted authorities and the passphrases under.
const ACCEPTED: &str = "authorities";
const PASSPHRASE: &str = "passphrase";

/// Takes any certificate, for a site the person said so of. What comes is still signed by
/// who has its key.
#[derive(Debug)]
pub(super) struct Anyone(pub Arc<CryptoProvider>);

impl ServerCertVerifier for Anyone {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        verify_tls12_signature(message, cert, dss, &self.0.signature_verification_algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        verify_tls13_signature(message, cert, dss, &self.0.signature_verification_algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

/// Gives the certificate of a site whoever it says it trusts: the site is who refuses it.
#[derive(Debug)]
pub(super) struct Always(pub Arc<CertifiedKey>);

impl ResolvesClientCert for Always {
    fn resolve(&self, _: &[&[u8]], _: &[SignatureScheme]) -> Option<Arc<CertifiedKey>> {
        Some(self.0.clone())
    }

    fn has_certs(&self) -> bool {
        true
    }
}

fn read_file(path: &str) -> Result<Vec<u8>, crate::error::AppError> {
    let path = Path::new(path.trim());
    let failed = |error: std::io::Error| format!("{} could not be read: {error}", path.display());
    let known = std::fs::metadata(path).map_err(failed)?;

    if !known.is_file() || known.len() > MAX_FILE {
        return Err(crate::error::AppError::new(
            "certs.not_file",
            format!("{} is not a file of certificates", path.display()),
        )
        .with("name", path.display().to_string()));
    }

    std::fs::read(path).map_err(|error| failed(error).into())
}

/// The certificates of a file: PEM, as many as it has, or one as it is (DER).
fn certificates(bytes: &[u8]) -> Result<Vec<CertificateDer<'static>>, crate::error::AppError> {
    let found: Vec<_> = CertificateDer::pem_slice_iter(bytes)
        .filter_map(Result::ok)
        .collect();

    if !found.is_empty() {
        return Ok(found);
    }

    x509_cert::Certificate::from_der(bytes)
        .map(|_| vec![CertificateDer::from(bytes.to_vec())])
        .map_err(|_| crate::error::AppError::new("certs.none", "it has no certificate"))
}

/// A certificate, as the person is told of it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CertificateInfo {
    pub subject: String,
    pub issuer: String,
    /// When it is good from and until, in seconds since 1970.
    pub starts: i64,
    pub ends: i64,
    /// The SHA-256 of it.
    pub fingerprint: String,
    /// Whether it is trusted: only told of an authority.
    pub is_accepted: bool,
}

fn info(der: &CertificateDer<'_>) -> CertificateInfo {
    let fingerprint = sha256(der);

    x509_cert::Certificate::from_der(der).map_or_else(
        |_| CertificateInfo {
            fingerprint: fingerprint.clone(),
            ..CertificateInfo::default()
        },
        |read| {
            let of = read.tbs_certificate();
            let seconds = |time: x509_cert::time::Time| {
                i64::try_from(time.to_unix_duration().as_secs()).unwrap_or(i64::MAX)
            };

            CertificateInfo {
                subject: of.subject().to_string(),
                issuer: of.issuer().to_string(),
                starts: seconds(of.validity().not_before),
                ends: seconds(of.validity().not_after),
                fingerprint: fingerprint.clone(),
                is_accepted: false,
            }
        },
    )
}

/// The marks of the authorities the person accepted.
fn marks(vault: &Vault) -> Vec<String> {
    vault
        .read_long(ACCEPTED, "")
        .ok()
        .flatten()
        .map(|text| text.lines().map(String::from).collect())
        .unwrap_or_default()
}

/// The certificates of a file of authorities, and which of them are trusted.
pub fn authorities_of(path: &str, vault: &Vault) -> Result<Vec<CertificateInfo>, String> {
    let marks = marks(vault);

    Ok(certificates(&read_file(path)?)?
        .iter()
        .map(|der| {
            let mut info = info(der);

            info.is_accepted = marks.contains(&info.fingerprint);

            info
        })
        .collect())
}

/// Trusts authorities by their marks, or no longer does.
pub fn accept(vault: &Vault, given: &[String], is_accepted: bool) -> Result<(), crate::error::AppError> {
    let is_mark = |mark: &String| mark.len() == 64 && mark.bytes().all(|c| c.is_ascii_hexdigit());

    if !given.iter().all(is_mark) {
        return Err(crate::error::AppError::new(
            "certs.bad_mark",
            "it is not the mark of a certificate",
        ));
    }

    let mut marks = marks(vault);

    marks.retain(|mark| !given.contains(mark));
    if is_accepted {
        marks.extend(given.iter().cloned());
    }
    super::has_changed();

    if marks.is_empty() {
        vault.forget_long(ACCEPTED, "")
    } else {
        vault.keep_long(ACCEPTED, "", &marks.join("\n"))
    }
}

/// The authorities of some files that the person accepted, and why the others are not used.
pub(super) fn accepted(
    paths: &[String],
    vault: &Vault,
) -> (Vec<CertificateDer<'static>>, Vec<String>) {
    let mut found = Vec::new();
    let mut problems = Vec::new();

    if paths.is_empty() {
        return (found, problems);
    }

    let marks = marks(vault);

    for path in paths {
        match read_file(path).and_then(|bytes| certificates(&bytes)) {
            Ok(all) => {
                let (good, other): (Vec<_>, Vec<_>) =
                    all.into_iter().partition(|der| marks.contains(&sha256(der)));

                found.extend(good);
                if !other.is_empty() {
                    problems.push(format!(
                        "the authorities of {path} are not accepted in the settings"
                    ));
                }
            }
            Err(error) => problems.push(format!("the authorities of {path} are not used: {error}")),
        }
    }

    (found, problems)
}

fn passphrase_key(config: &CertificateConfig) -> String {
    // of the site and the file: one written for another site does not have it
    format!("{}\n{}", config.site.trim().to_ascii_lowercase(), config.file.trim())
}

/// Keeps the passphrase of a certificate in the store of the system; an empty one is
/// forgotten.
pub fn keep_passphrase(
    vault: &Vault,
    config: &CertificateConfig,
    passphrase: &str,
) -> Result<(), crate::error::AppError> {
    super::has_changed();

    if passphrase.is_empty() {
        vault.forget_long(PASSPHRASE, &passphrase_key(config))
    } else {
        vault.keep_long(PASSPHRASE, &passphrase_key(config), passphrase)
    }
}

/// The passphrase of a certificate, when it has one.
pub(super) fn passphrase(
    vault: &Vault,
    config: &CertificateConfig,
) -> Result<Option<String>, String> {
    vault
        .read_long(PASSPHRASE, &passphrase_key(config))
        .map_err(Into::into)
}

/// What the person is told of a certificate that says who asks: whether it can be used,
/// and whose it is.
pub fn check(vault: &Vault, config: &CertificateConfig) -> Result<CertificateInfo, crate::error::AppError> {
    let key = read_identity(config, passphrase(vault, config)?.as_deref())?;

    key.cert
        .first()
        .map(info)
        .ok_or_else(|| crate::error::AppError::new("certs.none", "it has no certificate"))
}

/// The key of a PEM file, with its passphrase when it asks for it.
fn read_key(pem: &[u8], passphrase: Option<&str>) -> Result<PrivateKeyDer<'static>, String> {
    if let Ok(key) = PrivateKeyDer::from_pem_slice(pem) {
        // one encrypted in the way of before is told by a line of its own
        if String::from_utf8_lossy(pem).contains("Proc-Type: 4,ENCRYPTED") {
            return Err(
                "its key is encrypted in an old way: write it again with `openssl pkcs8 -topk8`"
                    .into(),
            );
        }

        return Ok(key);
    }

    const BEGIN: &str = "-----BEGIN ENCRYPTED PRIVATE KEY-----";
    const END: &str = "-----END ENCRYPTED PRIVATE KEY-----";

    let text = String::from_utf8_lossy(pem);
    let inside = text
        .split_once(BEGIN)
        .and_then(|(_, rest)| rest.split_once(END))
        .map(|(inside, _)| inside.split_whitespace().collect::<String>())
        .ok_or(crate::error::AppError::new("certs.no_key", "it has no key"))?;
    let passphrase = passphrase.ok_or(crate::error::AppError::new(
        "certs.needs_passphrase",
        "its key needs a passphrase",
    ))?;
    let der = {
        use base64::Engine;

        base64::engine::general_purpose::STANDARD
            .decode(inside)
            .map_err(|_| crate::error::AppError::new(
                "certs.bad_key",
                "its key is not well written",
            ))?
    };
    let key = pkcs8::EncryptedPrivateKeyInfoRef::try_from(der.as_slice())
        .map_err(|_| crate::error::AppError::new("certs.bad_key", "its key is not well written"))?
        .decrypt(passphrase)
        .map_err(|_| crate::error::AppError::new(
            "certs.bad_passphrase",
            "its passphrase is not that one, or its key is encrypted in a way that is not read here",
        ))?;

    Ok(PrivatePkcs8KeyDer::from(key.as_bytes().to_vec()).into())
}

/// Reads a certificate and its key: PKCS #12, or PEM in one file or in two.
pub(super) fn read_identity(
    config: &CertificateConfig,
    passphrase: Option<&str>,
) -> Result<CertifiedKey, crate::error::AppError> {
    let bytes = read_file(&config.file)?;
    let is_pem = <(SectionKind, Vec<u8>)>::pem_slice_iter(&bytes).next().is_some();
    let (chain, key) = if is_pem {
        let chain: Vec<_> = CertificateDer::pem_slice_iter(&bytes)
            .filter_map(Result::ok)
            .collect();
        let key = if config.key_file.trim().is_empty() {
            read_key(&bytes, passphrase)?
        } else {
            read_key(&read_file(&config.key_file)?, passphrase)?
        };

        (chain, key)
    } else {
        let store = p12_keystore::KeyStore::from_pkcs12(
            &bytes,
            passphrase.unwrap_or_default(),
            p12_keystore::Pkcs12ImportPolicy::Relaxed,
        )
        .map_err(|_| {
            if passphrase.is_none() {
                "it is not PEM, and as PKCS #12 it needs a passphrase".to_string()
            } else {
                "it is not PKCS #12, or its passphrase is not that one".to_string()
            }
        })?;
        let (_, held) = store.private_key_chain().ok_or(crate::error::AppError::new(
            "certs.no_key",
            "it has no key",
        ))?;

        (
            held.certs()
                .iter()
                .map(|cert| CertificateDer::from(cert.as_der().to_vec()))
                .collect(),
            PrivatePkcs8KeyDer::from(held.key().as_der().to_vec()).into(),
        )
    };

    if chain.is_empty() {
        return Err(crate::error::AppError::new("certs.none", "it has no certificate"));
    }

    CertifiedKey::from_der(chain, key, &aws_lc_rs::default_provider()).map_err(|error| match error {
        Error::InconsistentKeys(_) => "its key is of another certificate".into(),
        error => format!("its key is not one that is used here: {error}").into(),
    })
}
