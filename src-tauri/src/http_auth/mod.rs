//! The ways a request says who it is that are more than a header written as it is: Digest,
//! the signature of AWS and the tokens of OAuth 2.

pub mod aws;
pub mod digest;
pub mod landing;
pub mod oauth;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest as _, Sha256};

/// What signs a request when it is about to go, with its secrets in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Signer {
    /// It answers what the site asks.
    Digest { user: String, password: String },
    Aws(aws::Key),
}

/// A text nobody can guess, of so many random bytes.
pub fn random_text(bytes: usize) -> Result<String, String> {
    let mut held = vec![0; bytes];

    getrandom::fill(&mut held)
        .map_err(|error| format!("this machine gives no random numbers: {error}"))?;

    Ok(URL_SAFE_NO_PAD.encode(held))
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub(crate) fn sha256(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}
