//! The signature of AWS, version 4: the request signed with a key that never goes.

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use url::Url;

use super::{hex, sha256};

/// Who signs, and for what.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Key {
    pub access_key: String,
    pub secret_key: String,
    pub region: String,
    pub service: String,
    /// The token of a temporary session; empty for none.
    pub session: String,
}

fn mac(key: &[u8], text: &str) -> Vec<u8> {
    // a key of any length is one
    Hmac::<Sha256>::new_from_slice(key).map_or_else(
        |_| Vec::new(),
        |mut mac| {
            mac.update(text.as_bytes());

            mac.finalize().into_bytes().to_vec()
        },
    )
}

/// Writes a text as an address of AWS does: all but letters, digits and `-._~`.
fn encode(bytes: &[u8], keeps_slash: bool) -> String {
    let mut out = String::new();

    for &byte in bytes {
        if byte.is_ascii_alphanumeric()
            || matches!(byte, b'-' | b'.' | b'_' | b'~')
            || (keeps_slash && byte == b'/')
        {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }

    out
}

/// What `%41` and its like stand for.
fn decode(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;

    while at < bytes.len() {
        let code = (bytes[at] == b'%')
            .then(|| bytes.get(at + 1..at + 3))
            .flatten()
            .and_then(|digits| std::str::from_utf8(digits).ok())
            .filter(|digits| digits.bytes().all(|digit| digit.is_ascii_hexdigit()))
            .and_then(|digits| u8::from_str_radix(digits, 16).ok());

        out.push(code.unwrap_or(bytes[at]));
        at += if code.is_some() { 3 } else { 1 };
    }

    out
}

/// The parameters of an address, in the order they are signed in.
fn query(url: &Url) -> String {
    let mut parts: Vec<(String, String)> = url
        .query()
        .unwrap_or_default()
        .split('&')
        .filter(|part| !part.is_empty())
        .map(|part| {
            let (name, value) = part.split_once('=').unwrap_or((part, ""));

            (encode(&decode(name), false), encode(&decode(value), false))
        })
        .collect();

    parts.sort();
    parts
        .into_iter()
        .map(|(name, value)| format!("{name}={value}"))
        .collect::<Vec<_>>()
        .join("&")
}

/// The host as it is said to the site: as the request writes it, or with its port when it
/// is not the usual one.
fn host(url: &Url, headers: &[(String, String)]) -> String {
    let written = headers
        .iter()
        .find(|(name, _)| name.trim().eq_ignore_ascii_case("host"));

    if let Some((_, host)) = written {
        return host.trim().into();
    }

    let name = url.host_str().unwrap_or_default();

    url.port()
        .map_or_else(|| name.to_string(), |port| format!("{name}:{port}"))
}

/// The headers a signature writes: the ones a request writes of them are left out.
pub const OWN: [&str; 4] = [
    "authorization",
    "x-amz-content-sha256",
    "x-amz-date",
    "x-amz-security-token",
];

/// The headers that sign a request, to go with the ones it has.
pub fn sign(
    key: &Key,
    method: &str,
    url: &Url,
    headers: &[(String, String)],
    body: &[u8],
    now: chrono::DateTime<chrono::Utc>,
) -> Vec<(String, String)> {
    let time = now.format("%Y%m%dT%H%M%SZ").to_string();
    let day = &time[..8];
    let is_s3 = matches!(key.service.as_str(), "s3" | "s3-express" | "s3-outposts");
    let content = sha256(body);
    let mut added = vec![("X-Amz-Date".to_string(), time.clone())];

    if is_s3 {
        added.push(("X-Amz-Content-Sha256".into(), content.clone()));
    }
    if !key.session.is_empty() {
        added.push(("X-Amz-Security-Token".into(), key.session.clone()));
    }

    // what is signed: the host, what the body is, and all that is of AWS
    let mut signed: Vec<(String, String)> = headers
        .iter()
        .chain(&added)
        .map(|(name, value)| (name.trim().to_ascii_lowercase(), value))
        .filter(|(name, _)| {
            name == "content-type" || name == "range" || name.starts_with("x-amz-")
        })
        .map(|(name, value)| (name, value.split_whitespace().collect::<Vec<_>>().join(" ")))
        .collect();

    signed.push(("host".into(), host(url, headers)));
    // two of the same name are one, with a comma between them
    signed.sort_by(|a, b| a.0.cmp(&b.0));

    let mut lines: Vec<(String, String)> = Vec::new();

    for (name, value) in signed {
        match lines.last_mut() {
            Some((other, held)) if *other == name => {
                held.push(',');
                held.push_str(&value);
            }
            _ => lines.push((name, value)),
        }
    }

    let names = lines
        .iter()
        .map(|(name, _)| name.as_str())
        .collect::<Vec<_>>()
        .join(";");
    let written: String = lines
        .iter()
        .map(|(name, value)| format!("{name}:{value}\n"))
        .collect();
    // the path is written again over the one that goes, but for S3
    let path = if is_s3 {
        encode(&decode(url.path()), true)
    } else {
        encode(url.path().as_bytes(), true)
    };
    let request = format!(
        "{method}\n{path}\n{}\n{written}\n{names}\n{content}",
        query(url)
    );
    let scope = format!("{day}/{}/{}/aws4_request", key.region, key.service);
    let text = format!("AWS4-HMAC-SHA256\n{time}\n{scope}\n{}", sha256(request.as_bytes()));
    let signature = [&key.region, &key.service, "aws4_request"].iter().fold(
        mac(format!("AWS4{}", key.secret_key).as_bytes(), day),
        |held, part| mac(&held, part),
    );

    added.push((
        "Authorization".into(),
        format!(
            "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={names}, Signature={}",
            key.access_key,
            hex(&mac(&signature, &text))
        ),
    ));

    added
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn key(service: &str) -> Key {
        Key {
            access_key: "AKIDEXAMPLE".into(),
            secret_key: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY".into(),
            region: "us-east-1".into(),
            service: service.into(),
            session: String::new(),
        }
    }

    fn signature(key: &Key, url: &str, headers: &[(&str, &str)], time: (i32, u32, u32, u32, u32)) -> String {
        let headers: Vec<(String, String)> = headers
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect();
        let (year, month, day, hour, minute) = time;
        let signed = sign(
            key,
            "GET",
            &Url::parse(url).unwrap(),
            &headers,
            b"",
            chrono::Utc
                .with_ymd_and_hms(year, month, day, hour, minute, 0)
                .unwrap(),
        );

        signed.last().unwrap().1.rsplit_once('=').unwrap().1.into()
    }

    /// The examples AWS gives of what it expects.
    #[test]
    fn it_signs_as_the_examples_of_aws() {
        let time = (2015, 8, 30, 12, 36);

        for (url, expected) in [
            (
                "https://example.amazonaws.com/",
                "5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
            ),
            (
                "https://example.amazonaws.com/?Param2=value2&Param1=value1",
                "b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500",
            ),
        ] {
            assert_eq!(signature(&key("service"), url, &[], time), expected, "{url}");
        }

        assert_eq!(
            signature(
                &key("iam"),
                "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08",
                &[("Content-Type", "application/x-www-form-urlencoded; charset=utf-8")],
                time,
            ),
            "5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7"
        );

        // that of S3 signs what the body is, and does not write the path twice
        assert_eq!(
            signature(
                &Key {
                    access_key: "AKIAIOSFODNN7EXAMPLE".into(),
                    secret_key: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".into(),
                    ..key("s3")
                },
                "https://examplebucket.s3.amazonaws.com/test.txt",
                &[("Range", "bytes=0-9")],
                (2013, 5, 24, 0, 0),
            ),
            "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
        );
    }

    #[test]
    fn the_address_is_written_as_it_is_signed() {
        let url = Url::parse("https://x.example.com:8443/a%20b/ñ?b=%7E+1&a&=c&b=1%2").unwrap();

        assert_eq!(query(&url), "=c&a=&b=1%252&b=~%2B1");
        assert_eq!(host(&url, &[]), "x.example.com:8443");
        assert_eq!(host(&url, &[("Host".into(), "other".into())]), "other");
        assert_eq!(encode(url.path().as_bytes(), true), "/a%2520b/%25C3%25B1");
        assert_eq!(encode(&decode(url.path()), true), "/a%20b/%C3%B1");
        assert_eq!(decode("%é%4"), "%é%4".as_bytes());
    }

    #[test]
    fn a_temporary_session_goes_with_its_token() {
        let signed = sign(
            &Key {
                session: "tok".into(),
                ..key("execute-api")
            },
            "POST",
            &Url::parse("https://x.example.com/").unwrap(),
            &[("X-Amz-A".into(), " a   b ".into()), ("x-amz-a".into(), "c".into())],
            b"{}",
            chrono::Utc::now(),
        );

        assert_eq!(signed[1], ("X-Amz-Security-Token".into(), "tok".into()));
        assert!(signed[2].1.contains("SignedHeaders=host;x-amz-a;x-amz-date;x-amz-security-token,"));
    }
}
