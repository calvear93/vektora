//! The way to a server: the connection, and TLS over it with the certificates this machine
//! trusts, as for any other part of the app.
//!
//! The protocols of databases go straight, with no proxy: one for the pages of the web does
//! not take them. What goes over HTTP (IRIS) goes by the way the settings say.

use std::sync::Arc;

use tokio::net::TcpStream;
use tokio_rustls::rustls::client::danger::{
    HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier,
};
use tokio_rustls::rustls::crypto::{
    aws_lc_rs, verify_tls12_signature, verify_tls13_signature, CryptoProvider,
};
use tokio_rustls::rustls::pki_types::pem::PemObject;
use tokio_rustls::rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use tokio_rustls::rustls::{
    ClientConfig, DigitallySignedStruct, Error, RootCertStore, SignatureScheme,
};
use tokio_rustls::TlsConnector;

use super::cause::{self, Cause, Stage};
use super::error::DbError;
use super::settings::{Connection, TlsMode};
use crate::http_net::Network;
use crate::live::net::{Net, Place, Wire};

/// Takes any certificate: only for a connection the person said so of.
#[derive(Debug)]
struct Anyone(Arc<CryptoProvider>);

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

/// The certificates of a file, as PEM.
fn certs_of(file: &str) -> Result<Vec<CertificateDer<'static>>, DbError> {
    let file = file.trim();
    let bad = |error: &dyn std::fmt::Display| {
        DbError::settings(format!("the certificate {file} could not be read: {error}"))
            .with_cause(Some(Cause::Certificate))
    };
    let certs = CertificateDer::pem_file_iter(file)
        .map_err(|error| bad(&error))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| bad(&error))?;

    if certs.is_empty() {
        return Err(bad(&"it has none, as PEM"));
    }

    Ok(certs)
}

/// TLS that trusts what this machine does and who the connection says, and that says who
/// this machine is when it was given a certificate.
fn own_tls(connection: &Connection) -> Result<Arc<ClientConfig>, DbError> {
    let provider = Arc::new(aws_lc_rs::default_provider());
    let failed = |error: &dyn std::fmt::Display| {
        DbError::connect(format!("the certificates could not be used: {error}"))
            .with_cause(Some(Cause::Certificate))
    };
    let authorities = if connection.ca_file.trim().is_empty() {
        Vec::new()
    } else {
        certs_of(&connection.ca_file)?
    };
    let verifier =
        rustls_platform_verifier::Verifier::new_with_extra_roots(authorities, provider.clone())
            .map_err(|error| failed(&error))?;
    let builder = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|error| failed(&error))?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(verifier));

    if connection.client_cert.trim().is_empty() {
        return Ok(Arc::new(builder.with_no_client_auth()));
    }

    let key = PrivateKeyDer::from_pem_file(connection.client_key.trim()).map_err(|error| {
        DbError::settings(format!(
            "the key {} could not be read: {error}",
            connection.client_key.trim()
        ))
        .with_cause(Some(Cause::Certificate))
    })?;

    builder
        .with_client_auth_cert(certs_of(&connection.client_cert)?, key)
        .map(Arc::new)
        .map_err(|error| failed(&error))
}

/// How TLS is spoken with the server of a connection; nothing when it is not.
pub(super) fn tls_of(
    connection: &Connection,
    network: &Network,
) -> Result<Option<Arc<ClientConfig>>, DbError> {
    let (host, port) = (connection.host(), connection.port());

    match connection.tls {
        TlsMode::Off => Ok(None),
        TlsMode::Verify => {
            // the settings of the requests do not turn off what this connection asks for
            if network.is_insecure(host, port) {
                return Err(DbError::settings(format!(
                    "the certificate of {host} is not checked, by the settings: say so of this \
                     connection as well, or take it out of there"
                )));
            }

            if !connection.ca_file.trim().is_empty() || !connection.client_cert.trim().is_empty() {
                return own_tls(connection).map(Some);
            }

            network
                .tls(host, port)
                .map(Some)
                .map_err(DbError::connect)
        }
        TlsMode::Insecure => {
            let provider = Arc::new(aws_lc_rs::default_provider());

            ClientConfig::builder_with_provider(provider.clone())
                .with_safe_default_protocol_versions()
                .map(|builder| {
                    Some(Arc::new(
                        builder
                            .dangerous()
                            .with_custom_certificate_verifier(Arc::new(Anyone(provider)))
                            .with_no_client_auth(),
                    ))
                })
                .map_err(|error| DbError::connect(error.to_string()))
        }
    }
}

/// Reaches the server of a connection, with nothing over it.
pub(super) async fn reach(connection: &Connection) -> Result<TcpStream, DbError> {
    let (host, port) = connection.way();
    let stream = TcpStream::connect((host, port)).await.map_err(|error| {
        DbError::connect(format!("could not connect to {host}:{port}: {error}"))
            .with_cause(Cause::of_io(&error))
    })?;

    cause::passed(Stage::Server);

    // what is asked is sent at once, however short
    let _ = stream.set_nodelay(true);

    Ok(stream)
}

/// Who the certificate has to be of.
pub(super) fn server_name(host: &str) -> Result<ServerName<'static>, DbError> {
    ServerName::try_from(host.to_string())
        .map_err(|_| DbError::settings(format!("`{host}` is not a name a certificate may have")))
}

/// Puts TLS over a connection, when it is to have it.
pub(super) async fn secure(
    stream: Wire,
    connection: &Connection,
    network: &Network,
) -> Result<Wire, DbError> {
    let Some(config) = tls_of(connection, network)? else {
        return Ok(stream);
    };
    let stream = TlsConnector::from(config)
        .connect(server_name(connection.tls_name())?, stream)
        .await
        .map_err(|error| tls_failed(connection, network, error))?;

    cause::passed(Stage::Encryption);

    Ok(Box::new(stream))
}

/// What is said when TLS cannot be begun.
pub(super) fn tls_failed(
    connection: &Connection,
    network: &Network,
    error: std::io::Error,
) -> DbError {
    DbError::connect(format!(
        "TLS could not be begun with {}:{}: {}",
        connection.host(),
        connection.port(),
        network.explain(error)
    ))
    .with_cause(Some(Cause::Certificate))
}

/// Reaches a server that speaks HTTP. It goes by the proxy of the settings only when the
/// certificate of the server is checked: a proxy, which any program may write in their file,
/// would read the password of the rest.
pub(super) async fn reach_http(
    connection: &Connection,
    network: &Arc<Network>,
) -> Result<Wire, DbError> {
    // the end of a tunnel is this machine: no proxy leads to it
    if connection.tls != TlsMode::Verify || connection.by_port.is_some() {
        let stream = reach(connection).await?;

        return secure(Box::new(stream), connection, network).await;
    }

    let place = Place {
        host: connection.host().to_string(),
        port: connection.port(),
        is_tls: false,
        network: network.clone(),
    };
    let stream = Net::default()
        .connect(&place, &[])
        .await
        .map_err(DbError::connect)?;

    secure(stream, connection, network).await
}

/// The certificates this machine trusts, as PEM, for the engines whose driver takes no
/// other way to be told (MySQL and MongoDB). They are not secret.
pub(super) fn trusted_pem(connection: &Connection) -> Result<String, DbError> {
    use base64::Engine;

    let own = if connection.ca_file.trim().is_empty() {
        Vec::new()
    } else {
        certs_of(&connection.ca_file)?
    };

    let mut known = RootCertStore::empty();
    // one that cannot be read would have the drivers take none
    let certs: Vec<_> = rustls_native_certs::load_native_certs()
        .certs
        .into_iter()
        .filter(|cert| known.add(cert.clone()).is_ok())
        .chain(own)
        .collect();

    if certs.is_empty() {
        return Err(DbError::connect(
            "the certificates this machine trusts could not be read",
        ));
    }

    Ok(certs
        .iter()
        .map(|cert| {
            let text = base64::engine::general_purpose::STANDARD.encode(cert);
            let lines: Vec<_> = text
                .as_bytes()
                .chunks(64)
                .map(|line| String::from_utf8_lossy(line))
                .collect();

            format!(
                "-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----\n",
                lines.join("\n")
            )
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::NetworkConfig;
    use crate::vault::{MemoryStore, Vault};

    #[test]
    fn a_connection_that_checks_is_not_turned_off_by_the_settings() {
        let dir = tempfile::TempDir::new().unwrap();
        let vault = Arc::new(Vault::new(dir.path(), Box::<MemoryStore>::default()));
        let network = Network::new(
            &NetworkConfig {
                insecure_sites: vec!["db.example.com".into()],
                ..NetworkConfig::default()
            },
            &vault,
        );
        let connection = |tls| Connection {
            host: "db.example.com".into(),
            tls,
            ..Connection::default()
        };

        assert!(tls_of(&connection(TlsMode::Verify), &network).is_err());
        assert!(tls_of(&connection(TlsMode::Insecure), &network)
            .unwrap()
            .is_some());
        assert!(tls_of(&connection(TlsMode::Off), &network)
            .unwrap()
            .is_none());
    }

    #[test]
    fn what_this_machine_trusts_is_given_as_pem() {
        // a machine of tests may have none
        if let Ok(pem) = trusted_pem(&Connection::default()) {
            assert!(CertificateDer::pem_slice_iter(pem.as_bytes()).all(|cert| cert.is_ok()));
        }
    }
}
