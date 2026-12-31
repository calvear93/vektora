//! Digest (RFC 7616): the site asks, and is answered with a proof that the password is
//! known, never with it.

use md5::Md5;
use sha2::{Digest as _, Sha256};

use super::{hex, random_text};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Hash {
    Md5,
    Sha256,
}

impl Hash {
    fn of(self, text: &str) -> String {
        match self {
            Self::Md5 => hex(&Md5::digest(text.as_bytes())),
            Self::Sha256 => hex(&Sha256::digest(text.as_bytes())),
        }
    }
}

/// What a site asks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Challenge {
    realm: String,
    nonce: String,
    opaque: Option<String>,
    hash: Hash,
    /// As it was written, to be said back.
    algorithm: Option<String>,
    is_session: bool,
    /// Whether it asks for `qop=auth`; a site of before does not know of it.
    has_qop: bool,
    hides_user: bool,
    /// Whether only what it asked with was too old: the password may be right.
    pub is_stale: bool,
}

/// The challenges of a header: each its scheme and what it says.
fn challenges(header: &str) -> Vec<(String, Vec<(String, String)>)> {
    let mut found: Vec<(String, Vec<(String, String)>)> = Vec::new();
    let mut rest = header.trim_start_matches([' ', '\t', ',']);

    while !rest.is_empty() {
        let end = rest
            .find(|c: char| c.is_whitespace() || matches!(c, ',' | '='))
            .unwrap_or(rest.len());
        let word = &rest[..end];

        rest = rest[end..].trim_start();
        if word.is_empty() {
            // a sign where a word goes: it is left behind
            rest = rest.trim_start_matches(['=', ',']).trim_start();
            continue;
        }

        if let Some(after) = rest.strip_prefix('=') {
            let after = after.trim_start();
            let mut value = String::new();

            if let Some(quoted) = after.strip_prefix('"') {
                let mut letters = quoted.char_indices();
                let mut end = quoted.len();

                while let Some((at, letter)) = letters.next() {
                    match letter {
                        '"' => {
                            end = at + 1;
                            break;
                        }
                        '\\' => value.extend(letters.next().map(|(_, letter)| letter)),
                        letter => value.push(letter),
                    }
                }
                rest = &quoted[end..];
            } else {
                let end = after
                    .find(|c: char| c.is_whitespace() || c == ',')
                    .unwrap_or(after.len());

                value.push_str(&after[..end]);
                rest = &after[end..];
            }
            if let Some((_, said)) = found.last_mut() {
                said.push((word.to_ascii_lowercase(), value));
            }
        } else {
            found.push((word.to_ascii_lowercase(), Vec::new()));
        }
        rest = rest.trim_start_matches([' ', '\t', ',']);
    }

    found
}

fn read(said: &[(String, String)]) -> Option<Challenge> {
    let get = |name: &str| {
        said.iter()
            .find(|(other, _)| other == name)
            .map(|(_, value)| value.clone())
    };
    let is_true = |name: &str| get(name).is_some_and(|value| value.eq_ignore_ascii_case("true"));
    let algorithm = get("algorithm");
    let named = algorithm.as_deref().unwrap_or("MD5").to_ascii_uppercase();
    let (name, is_session) = named
        .strip_suffix("-SESS")
        .map_or((named.as_str(), false), |name| (name, true));
    let hash = match name {
        "MD5" => Hash::Md5,
        "SHA-256" => Hash::Sha256,
        _ => return None,
    };
    let qop = get("qop");
    let has_qop = qop.as_deref().is_some_and(|qop| {
        qop.split(',')
            .any(|one| one.trim().eq_ignore_ascii_case("auth"))
    });

    // it asks for the body to be signed too, and for nothing less
    if qop.is_some() && !has_qop {
        return None;
    }

    Some(Challenge {
        realm: get("realm").unwrap_or_default(),
        nonce: get("nonce").filter(|nonce| !nonce.is_empty())?,
        opaque: get("opaque"),
        hash,
        algorithm,
        is_session,
        has_qop,
        hides_user: is_true("userhash"),
        is_stale: is_true("stale"),
    })
}

/// What a site asks for in its headers `WWW-Authenticate`: the strongest it can be
/// answered.
pub fn asked<'a>(headers: impl Iterator<Item = &'a str>) -> Result<Challenge, crate::error::AppError> {
    let all: Vec<_> = headers
        .flat_map(challenges)
        .filter(|(scheme, _)| scheme == "digest")
        .collect();

    if all.is_empty() {
        return Err(crate::error::AppError::new(
            "digest.not_asked",
            "the site does not ask for Digest",
        ));
    }

    let mut read: Vec<Challenge> = all.iter().filter_map(|(_, said)| read(said)).collect();

    read.sort_by_key(|challenge| challenge.hash != Hash::Sha256);

    read.into_iter()
        .next()
        .ok_or_else(|| crate::error::AppError::new(
            "digest.unknown",
            "the site asks for a kind of Digest that is not spoken here",
        ))
}

fn quoted(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

/// The header `Authorization` that answers a site.
pub fn answer(
    challenge: &Challenge,
    user: &str,
    password: &str,
    method: &str,
    uri: &str,
) -> Result<String, crate::error::AppError> {
    // a line in it would end the header
    if [&challenge.realm, &challenge.nonce, user]
        .iter()
        .any(|text| text.chars().any(char::is_control))
    {
        return Err(crate::error::AppError::new(
            "digest.not_text",
            "the site asks for Digest with what is not text",
        ));
    }

    Ok(answer_with(
        challenge,
        user,
        password,
        method,
        uri,
        &random_text(18)?,
    ))
}

fn answer_with(
    challenge: &Challenge,
    user: &str,
    password: &str,
    method: &str,
    uri: &str,
    own: &str,
) -> String {
    const COUNT: &str = "00000001";

    let Challenge {
        realm,
        nonce,
        hash,
        ..
    } = challenge;
    let mut secret = hash.of(&format!("{user}:{realm}:{password}"));

    if challenge.is_session {
        secret = hash.of(&format!("{secret}:{nonce}:{own}"));
    }

    let asked = hash.of(&format!("{method}:{uri}"));
    let response = if challenge.has_qop {
        hash.of(&format!("{secret}:{nonce}:{COUNT}:{own}:auth:{asked}"))
    } else {
        hash.of(&format!("{secret}:{nonce}:{asked}"))
    };
    let user = if challenge.hides_user {
        hash.of(&format!("{user}:{realm}"))
    } else {
        user.to_string()
    };
    let mut parts = vec![
        format!("username={}", quoted(&user)),
        format!("realm={}", quoted(realm)),
        format!("nonce={}", quoted(nonce)),
        format!("uri={}", quoted(uri)),
        format!("response=\"{response}\""),
    ];

    if let Some(algorithm) = &challenge.algorithm {
        parts.push(format!("algorithm={algorithm}"));
    }
    if let Some(opaque) = &challenge.opaque {
        parts.push(format!("opaque={}", quoted(opaque)));
    }
    if challenge.has_qop {
        parts.extend(["qop=auth".into(), format!("nc={COUNT}")]);
    }
    if challenge.has_qop || challenge.is_session {
        parts.push(format!("cnonce={}", quoted(own)));
    }
    if challenge.hides_user {
        parts.push("userhash=true".into());
    }

    format!("Digest {}", parts.join(", "))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The example of RFC 7616, 3.9.1.
    const ASKED: [&str; 2] = [
        r#"Digest realm="http-auth@example.org", qop="auth, auth-int", algorithm=MD5, nonce="7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v", opaque="FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS""#,
        r#"Digest realm="http-auth@example.org", qop="auth, auth-int", algorithm=SHA-256, nonce="7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v", opaque="FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS""#,
    ];
    const OWN: &str = "f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ";

    #[test]
    fn it_answers_as_the_examples_of_the_standard() {
        let answers = ASKED.map(|header| {
            answer_with(
                &asked([header].into_iter()).unwrap(),
                "Mufasa",
                "Circle of Life",
                "GET",
                "/dir/index.html",
                OWN,
            )
        });

        assert!(answers[0].contains(r#"response="8ca523f5e9506fed4657c9700eebdbec""#));
        assert!(answers[1].contains(
            r#"response="753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1""#
        ));
        assert!(answers[1].contains("algorithm=SHA-256") && answers[1].contains("qop=auth, nc="));

        // the one of before, with no `qop`: the example of RFC 2069 as it was corrected
        let before = asked(
            [r#"Digest realm="testrealm@host.com", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41""#]
                .into_iter(),
        )
        .unwrap();
        let answer = answer_with(&before, "Mufasa", "CircleOfLife", "GET", "/dir/index.html", OWN);

        assert!(answer.contains(r#"response="1949323746fe6a43ef61f9606e7febea""#), "{answer}");
        assert!(!answer.contains("cnonce") && !answer.contains("algorithm"));
    }

    #[test]
    fn the_strongest_is_answered_and_what_is_not_spoken_is_said() {
        let both = asked(ASKED.into_iter()).unwrap();

        assert_eq!(both.hash, Hash::Sha256);

        let one = format!(r#"Basic realm="a, b=c", {}, Bearer"#, ASKED[0]);

        assert_eq!(asked([&*one].into_iter()).unwrap().realm, "http-auth@example.org");
        assert!(asked(["Basic realm=x"].into_iter()).is_err());
        assert!(asked([r#"Digest nonce="a", algorithm=SHA-512-256"#].into_iter()).is_err());
        assert!(asked([r#"Digest nonce="a", qop="auth-int""#].into_iter()).is_err());
        assert!(asked([r#"Digest realm="a""#].into_iter()).is_err());
        assert!(asked([r#"Digest nonce="a", stale=TRUE"#].into_iter()).unwrap().is_stale);
    }

    #[test]
    fn a_user_may_be_hidden_and_quotes_do_not_break_it() {
        let challenge = asked(
            [r#"digest realm="a \"b\" \\c", nonce="n", qop=auth, algorithm=SHA-256-sess, userhash=true"#]
                .into_iter(),
        )
        .unwrap();

        assert_eq!(challenge.realm, r#"a "b" \c"#);

        let answer = answer(&challenge, "ana", "x", "GET", "/").unwrap();

        assert!(answer.contains(r#"realm="a \"b\" \\c""#), "{answer}");
        assert!(!answer.contains("ana") && answer.contains("userhash=true"));
    }

    #[test]
    fn what_comes_broken_is_not_understood_and_nothing_fails() {
        let mut dice = crate::live::bench::dice();
        let pieces = [
            "Digest", " ", ",", "=", "\"", "\\", "nonce", "realm", "é", "qop", "\t", "algorithm",
            "MD5", "-sess", "auth", "\u{0}",
        ];

        for _ in 0..5000 {
            let text: String = (0..dice(16)).map(|_| pieces[dice(pieces.len())]).collect();

            if let Ok(challenge) = asked([&*text].into_iter()) {
                answer(&challenge, "é\"", "p", "GET", "/").ok();
            }
        }
    }
}
