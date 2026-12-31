//! The cookies the sites give, one jar for each environment. They are kept and sent by the
//! rules of a browser (RFC 6265 and what came after it): to the host that gave them, or
//! to the domain it asked for when it is its own; by their path, over TLS when they ask
//! for it, and until they end.
//!
//! A jar lasts as long as the app. When the person asks for them to be kept, they go to
//! the store of the system, never to a file.

use std::sync::atomic::{AtomicBool, Ordering};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use url::{Host, Url};

use crate::broker::is_loopback;
use crate::vault::{Vault, MIN_VALUE};

/// The longest a cookie may be: its name and its value.
const MAX_COOKIE: usize = 4096;

/// The longest an attribute of one may be.
const MAX_ATTRIBUTE: usize = 1024;

/// How many a domain may give, and how many a jar has.
const MAX_OF_DOMAIN: usize = 180;
const MAX_OF_JAR: usize = 3000;

/// The longest one may last, in seconds: 400 days.
const MAX_LIFE: i64 = 400 * 24 * 60 * 60;

/// How much of a jar is kept between sessions: the store of the system is not for more.
const MAX_KEPT: usize = 96 * 1024;

/// A cookie, as the jar has it and as the person edits it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Cookie {
    pub name: String,
    pub value: String,
    /// The host it goes to.
    pub domain: String,
    /// Whether it goes to that host only, and not to the ones under it.
    pub host_only: bool,
    pub path: String,
    /// When it ends, in seconds since 1970; nothing for one that lasts as the session.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires: Option<i64>,
    /// Whether it goes only over TLS, or to this machine.
    pub secure: bool,
    pub http_only: bool,
    /// `Strict`, `Lax` or `None`, as it was said; empty when it was not. It is about the
    /// pages of a browser: nothing is decided by it here.
    pub same_site: String,
}

/// What tells a cookie from the others of a jar.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CookieKey {
    pub name: String,
    pub domain: String,
    pub path: String,
}

impl Cookie {
    fn is(&self, key: &CookieKey) -> bool {
        self.name == key.name && self.domain == key.domain && self.path == key.path
    }

    fn key(&self) -> CookieKey {
        CookieKey {
            name: self.name.clone(),
            domain: self.domain.clone(),
            path: self.path.clone(),
        }
    }

    fn is_over(&self, now: i64) -> bool {
        self.expires.is_some_and(|end| end <= now)
    }

    /// Whether it goes to an address.
    fn goes_to(&self, url: &Url, now: i64) -> bool {
        let Some(host) = host_of(url) else {
            return false;
        };
        let is_host = host == self.domain || (!self.host_only && is_under(&host, &self.domain));

        is_host
            && !self.is_over(now)
            && path_matches(url.path(), &self.path)
            && (!self.secure || is_safe(url))
    }
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

fn host_of(url: &Url) -> Option<String> {
    let host = url.host_str()?.trim_end_matches('.').to_ascii_lowercase();

    (!host.is_empty()).then_some(host)
}

fn is_address(host: &str) -> bool {
    host.starts_with('[') || host.parse::<std::net::IpAddr>().is_ok()
}

/// Whether a host is under a domain. An address is under nothing.
fn is_under(host: &str, domain: &str) -> bool {
    !is_address(host)
        && host
            .strip_suffix(domain)
            .is_some_and(|rest| rest.len() > 1 && rest.ends_with('.'))
}

/// Whether what is secret may go to an address: over TLS, or to this machine.
fn is_safe(url: &Url) -> bool {
    url.scheme() == "https" || is_loopback(url)
}

/// Whether a domain is one that names are given under (`com`, `co.uk`, `github.io`):
/// nobody's own.
fn is_public(domain: &str) -> bool {
    psl::suffix(domain.as_bytes()).is_some_and(|suffix| suffix == domain)
}

fn path_matches(asked: &str, path: &str) -> bool {
    asked.strip_prefix(path).is_some_and(|rest| {
        rest.is_empty() || path.ends_with('/') || rest.starts_with('/')
    })
}

/// The path of a cookie that says none: the folder of what was asked.
fn default_path(url: &Url) -> String {
    match url.path().rsplit_once('/') {
        Some((folder, _)) if folder.starts_with('/') => folder.into(),
        _ => "/".into(),
    }
}

/// Reads a date however it is written, as a browser does (RFC 6265, 5.1.1).
fn read_date(text: &str) -> Option<i64> {
    const MONTHS: [&str; 12] = [
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ];
    /// The number a word starts with, when it has so many digits and no more.
    fn number(word: &str, least: usize, most: usize) -> Option<u32> {
        let size = word.bytes().take_while(u8::is_ascii_digit).count();

        (least..=most)
            .contains(&size)
            .then(|| word[..size].parse().ok())
            .flatten()
    }
    fn time(word: &str) -> Option<(u32, u32, u32)> {
        let mut parts = word.splitn(3, ':');
        let part = |text: Option<&str>| text.and_then(|text| number(text, 1, 2));
        // only the last one may have something after it
        let is_whole = |text: &&str| text.bytes().all(|letter| letter.is_ascii_digit());

        Some((
            part(parts.next().filter(is_whole))?,
            part(parts.next().filter(is_whole))?,
            part(parts.next())?,
        ))
    }

    let (mut clock, mut day, mut month, mut year) = (None, None, None, None);
    let is_apart = |letter: char| {
        matches!(letter, '\t' | ' '..='/' | ';'..='@' | '['..='`' | '{'..='~')
    };

    for word in text.split(is_apart).filter(|word| !word.is_empty()) {
        if clock.is_none() {
            clock = time(word);
            if clock.is_some() {
                continue;
            }
        }
        if day.is_none() {
            day = number(word, 1, 2);
            if day.is_some() {
                continue;
            }
        }
        if month.is_none() {
            month = word.get(..3).and_then(|start| {
                MONTHS
                    .iter()
                    .position(|name| start.eq_ignore_ascii_case(name))
            });
            if month.is_some() {
                continue;
            }
        }
        if year.is_none() {
            year = number(word, 2, 4);
        }
    }

    let year = match year? {
        year @ 70..=99 => year + 1900,
        year @ 0..=69 => year + 2000,
        year => year,
    };
    let (hour, minute, second) = clock?;

    if year < 1601 {
        return None;
    }

    chrono::NaiveDate::from_ymd_opt(
        i32::try_from(year).ok()?,
        u32::try_from(month?).ok()? + 1,
        day?,
    )?
    .and_hms_opt(hour, minute, second)
    .map(|date| date.and_utc().timestamp())
}

/// Reads what a site says in `Set-Cookie`; nothing when it may not give that cookie.
fn read(text: &str, url: &Url, now: i64) -> Option<Cookie> {
    if text.chars().any(|c| c.is_control() && c != '\t') {
        return None;
    }

    let host = host_of(url)?;
    let mut parts = text.split(';');
    let (name, value) = parts.next()?.split_once('=')?;
    let (name, value) = (name.trim(), value.trim());

    if name.is_empty() || name.len() + value.len() > MAX_COOKIE {
        return None;
    }

    let mut cookie = Cookie {
        name: name.into(),
        value: value.into(),
        ..Cookie::default()
    };
    let (mut asked, mut life, mut end) = (String::new(), None, None);

    for part in parts {
        let (word, said) = part.split_once('=').unwrap_or((part, ""));
        let said = said.trim();

        if said.len() > MAX_ATTRIBUTE {
            continue;
        }

        match word.trim().to_ascii_lowercase().as_str() {
            "expires" => end = read_date(said).or(end),
            "max-age" => {
                let digits = said.strip_prefix('-').unwrap_or(said);

                if !digits.is_empty() && digits.bytes().all(|c| c.is_ascii_digit()) {
                    // one too long to be a number is only a long one
                    life = Some(if said.starts_with('-') {
                        0
                    } else {
                        digits.parse().unwrap_or(i64::MAX)
                    });
                }
            }
            "domain" => asked = said.strip_prefix('.').unwrap_or(said).into(),
            "path" => cookie.path = said.into(),
            "secure" => cookie.secure = true,
            "httponly" => cookie.http_only = true,
            "samesite" => {
                cookie.same_site = ["Strict", "Lax", "None"]
                    .into_iter()
                    .find(|kind| kind.eq_ignore_ascii_case(said))
                    .unwrap_or_default()
                    .into();
            }
            _ => {}
        }
    }

    let is_whole = cookie.path == "/";

    if !cookie.path.starts_with('/') {
        cookie.path = default_path(url);
    }
    // how long it lasts weighs more than when it ends
    cookie.expires = match life {
        Some(life) if life <= 0 => Some(0),
        Some(life) => Some(now.saturating_add(life.min(MAX_LIFE))),
        None => end.map(|end| end.min(now.saturating_add(MAX_LIFE))),
    };

    let mut domain = if asked.is_empty() {
        String::new()
    } else {
        // a name in other letters is compared as it is asked for
        Host::parse(&asked).ok()?.to_string().to_ascii_lowercase()
    };

    if !domain.is_empty() && is_public(&domain) {
        if domain != host {
            return None;
        }
        domain.clear();
    }
    if domain.is_empty() || is_address(&host) {
        if !domain.is_empty() && domain != host {
            return None;
        }
        cookie.host_only = true;
        cookie.domain = host;
    } else if domain == host || is_under(&host, &domain) {
        cookie.domain = domain;
    } else {
        return None;
    }

    let starts = |prefix: &str| {
        cookie
            .name
            .get(..prefix.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(prefix))
    };
    let is_refused = (cookie.secure && !is_safe(url))
        || (starts("__Secure-") && !cookie.secure)
        || (starts("__Host-") && !(cookie.secure && cookie.host_only && is_whole));

    (!is_refused).then_some(cookie)
}

/// The cookies of an environment. The first is the one that came first.
#[derive(Debug, Default)]
pub struct Jar {
    cookies: Mutex<Vec<Cookie>>,
    /// Whether it says something else than what was last kept.
    has_changed: AtomicBool,
}

impl Jar {
    fn change<T>(&self, change: impl FnOnce(&mut Vec<Cookie>) -> T) -> T {
        self.has_changed.store(true, Ordering::Relaxed);

        change(&mut self.cookies.lock())
    }

    /// Puts a cookie in, in the place of the one it had.
    fn put(cookies: &mut Vec<Cookie>, cookie: Cookie, now: i64) {
        let key = cookie.key();
        let held = cookies.iter().position(|one| one.is(&key));

        match held {
            _ if cookie.is_over(now) => cookies.retain(|one| !one.is(&key)),
            Some(index) => cookies[index] = cookie,
            None => cookies.push(cookie),
        }
        cookies.retain(|one| !one.is_over(now));

        // the oldest ones make room
        let of_domain = |cookies: &[Cookie]| {
            cookies
                .iter()
                .filter(|one| one.domain == key.domain)
                .count()
        };

        if of_domain(cookies) > MAX_OF_DOMAIN {
            if let Some(index) = cookies.iter().position(|one| one.domain == key.domain) {
                cookies.remove(index);
            }
        }
        if cookies.len() > MAX_OF_JAR {
            cookies.remove(0);
        }
    }

    /// Takes a cookie a site gives (`Set-Cookie`), when it may give it.
    pub fn take(&self, url: &Url, text: &str) {
        self.take_at(url, text, now());
    }

    fn take_at(&self, url: &Url, text: &str, now: i64) {
        let Some(cookie) = read(text, url, now) else {
            return;
        };

        self.change(|cookies| {
            // what came over TLS is not changed by who could not have read it
            let is_guarded = !cookie.secure
                && !is_safe(url)
                && cookies.iter().any(|one| {
                    one.secure
                        && one.name == cookie.name
                        && (one.domain == cookie.domain
                            || is_under(&one.domain, &cookie.domain)
                            || is_under(&cookie.domain, &one.domain))
                        && path_matches(&cookie.path, &one.path)
                });

            if !is_guarded {
                Self::put(cookies, cookie, now);
            }
        });
    }

    /// The cookies that go to an address, by name: the ones of a longer path first.
    pub fn for_url(&self, url: &Url) -> Vec<(String, String)> {
        self.for_url_at(url, now())
    }

    fn for_url_at(&self, url: &Url, now: i64) -> Vec<(String, String)> {
        let cookies = self.cookies.lock();
        let mut found: Vec<&Cookie> = cookies
            .iter()
            .filter(|cookie| cookie.goes_to(url, now))
            .collect();

        found.sort_by_key(|cookie| std::cmp::Reverse(cookie.path.len()));

        found
            .into_iter()
            .map(|cookie| (cookie.name.clone(), cookie.value.clone()))
            .collect()
    }

    /// The header `Cookie` of a request to an address, after what it writes of its own,
    /// which weighs more; and the names of the ones the jar put in.
    pub fn header(&self, url: &Url, own: Option<&str>) -> Option<(String, Vec<String>)> {
        let written: Vec<&str> = own
            .unwrap_or_default()
            .split(';')
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .collect();
        let found: Vec<(String, String)> = self
            .for_url(url)
            .into_iter()
            .filter(|(name, _)| {
                !written
                    .iter()
                    .any(|part| part.split('=').next().map(str::trim) == Some(name))
            })
            .collect();

        if found.is_empty() {
            return None;
        }

        let names = found.iter().map(|(name, _)| name.clone()).collect();
        let parts: Vec<String> = written
            .into_iter()
            .map(String::from)
            .chain(found.iter().map(|(name, value)| format!("{name}={value}")))
            .collect();

        Some((parts.join("; "), names))
    }

    /// Every cookie that has not ended, by its domain.
    pub fn list(&self) -> Vec<Cookie> {
        let now = now();
        let mut cookies: Vec<Cookie> = self
            .cookies
            .lock()
            .iter()
            .filter(|cookie| !cookie.is_over(now))
            .cloned()
            .collect();

        cookies.sort_by(|a, b| {
            (&a.domain, &a.path, &a.name).cmp(&(&b.domain, &b.path, &b.name))
        });

        cookies
    }

    /// Puts a cookie the person wrote, in the place of another when it was one.
    pub fn save(&self, mut cookie: Cookie, before: Option<&CookieKey>) -> Result<(), crate::error::AppError> {
        let is_bad = |text: &str| text.chars().any(|c| c.is_control() || c == ';');

        cookie.name = cookie.name.trim().into();
        cookie.value = cookie.value.trim().into();
        if cookie.name.is_empty() || cookie.name.contains('=') || is_bad(&cookie.name) {
            return Err(crate::error::AppError::new(
                "cookies.bad_name",
                "a cookie needs a name, with no `=` nor `;` in it",
            ));
        }
        if is_bad(&cookie.value) {
            return Err(crate::error::AppError::new(
                "cookies.bad_value",
                "the value of a cookie has no `;` nor lines in it",
            ));
        }
        if cookie.name.len() + cookie.value.len() > MAX_COOKIE {
            return Err(crate::error::AppError::new(
                "cookies.too_long",
                format!("a cookie has {MAX_COOKIE} letters at most"),
            )
            .with("name", MAX_COOKIE.to_string()));
        }

        let domain = cookie.domain.trim().trim_start_matches('.');

        cookie.domain = Host::parse(domain)
            .map_err(|_| crate::error::AppError::new(
                "http.bad_host",
                format!("`{domain}` is not a host"),
            )
            .with("name", domain.to_string()))?
            .to_string()
            .to_ascii_lowercase();
        if is_address(&cookie.domain) {
            cookie.host_only = true;
        }
        if !cookie.host_only && is_public(&cookie.domain) {
            return Err(format!(
                "`{}` is of nobody: a cookie cannot be of all that is under it",
                cookie.domain
            )
            .into());
        }
        if cookie.path.trim().is_empty() {
            cookie.path = "/".into();
        }
        if !cookie.path.starts_with('/') || is_bad(&cookie.path) {
            return Err(crate::error::AppError::new(
                "cookies.bad_path",
                "the path of a cookie starts with `/`",
            ));
        }

        self.change(|cookies| {
            if let Some(before) = before {
                // it stays where it was among the others
                if let Some(index) = cookies.iter().position(|one| one.is(before)) {
                    let key = cookie.key();

                    cookies[index] = cookie.clone();

                    let mut place = 0;

                    cookies.retain(|one| {
                        place += 1;

                        place - 1 == index || !one.is(&key)
                    });
                }
            }
            Self::put(cookies, cookie, now());
        });

        Ok(())
    }

    pub fn remove(&self, key: &CookieKey) {
        self.change(|cookies| cookies.retain(|one| !one.is(key)));
    }

    /// Takes all of them away, or the ones of a domain.
    pub fn clear(&self, domain: Option<&str>) {
        self.change(|cookies| {
            cookies.retain(|one| domain.is_some_and(|domain| one.domain != domain));
        });
    }

    /// The values, each with what is written in its place where they are not told. A short
    /// one is not told from any other text.
    pub fn hidden(&self) -> Vec<(String, String)> {
        let mut hidden = self
            .cookies
            .lock()
            .iter()
            .filter(|cookie| cookie.value.len() >= MIN_VALUE)
            .map(|cookie| (cookie.value.clone(), format!("[cookie:{}]", cookie.name)))
            .collect();

        crate::broker::longest_first(&mut hidden);

        hidden
    }

    /// Says that what is kept is not what it has.
    pub fn touch(&self) {
        self.has_changed.store(true, Ordering::Relaxed);
    }

    /// Keeps the cookies in the store of the system, when they say something else than
    /// what it has. When there are too many, the last ones.
    pub fn keep(&self, vault: &Vault, environment: &str) -> Result<(), crate::error::AppError> {
        if !self.has_changed.swap(false, Ordering::Relaxed) {
            return Ok(());
        }

        let now = now();
        let mut size = 2;
        let mut kept: Vec<Cookie> = self
            .cookies
            .lock()
            .iter()
            .rev()
            .filter(|cookie| !cookie.is_over(now))
            .take_while(|cookie| {
                size += serde_json::to_string(cookie).map_or(0, |text| text.len() + 1);

                size <= MAX_KEPT
            })
            .cloned()
            .collect();

        kept.reverse();

        let done = if kept.is_empty() {
            vault.forget_long(KEPT, environment)
        } else {
            serde_json::to_string(&kept)
                .map_err(|error| crate::error::AppError::from(error.to_string()))
                .and_then(|text| vault.keep_long(KEPT, environment, &text))
        };

        done.map_err(|error| {
            self.has_changed.store(true, Ordering::Relaxed);

            format!("the cookies could not be kept: {error}").into()
        })
    }

    /// The jar that was kept for an environment.
    pub fn kept(vault: &Vault, environment: &str) -> Self {
        let cookies = vault
            .read_long(KEPT, environment)
            .ok()
            .flatten()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();

        Self {
            cookies: Mutex::new(cookies),
            has_changed: AtomicBool::new(false),
        }
    }
}

/// What the cookies are kept as in the store of the system.
pub const KEPT: &str = "cookies";

/// `Set-Cookie` with no value, to be told where no value is.
pub fn without_value(text: &str) -> String {
    let (pair, rest) = text.split_once(';').map_or((text, ""), |(pair, rest)| (pair, rest));
    let name = pair.split('=').next().unwrap_or_default().trim();

    if rest.is_empty() {
        format!("{name}=[cookie]")
    } else {
        format!("{name}=[cookie];{rest}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::MemoryStore;

    const NOW: i64 = 1_800_000_000;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    fn sent(jar: &Jar, to: &str) -> String {
        jar.for_url_at(&url(to), NOW)
            .into_iter()
            .map(|(name, value)| format!("{name}={value}"))
            .collect::<Vec<_>>()
            .join("; ")
    }

    fn jar(from: &str, texts: &[&str]) -> Jar {
        let jar = Jar::default();

        for text in texts {
            jar.take_at(&url(from), text, NOW);
        }

        jar
    }

    #[test]
    fn a_cookie_goes_to_the_host_that_gave_it_and_to_no_other() {
        let jar = jar("https://api.example.com/v1/login", &["id=1; Path=/"]);

        assert_eq!(sent(&jar, "https://api.example.com/x"), "id=1");
        assert_eq!(sent(&jar, "https://API.example.com.:8443/x"), "id=1");
        for other in [
            "https://example.com/",
            "https://a.api.example.com/",
            "https://evil-api.example.com/",
            "https://api.example.com.evil.net/",
            "https://127.0.0.1/",
        ] {
            assert_eq!(sent(&jar, other), "", "{other}");
        }
    }

    #[test]
    fn a_domain_is_only_taken_when_it_is_of_who_gives_it() {
        let wide = jar(
            "https://api.example.com/",
            &["a=1; Domain=.Example.com; Path=/", "b=2; domain=api.example.com"],
        );

        assert_eq!(sent(&wide, "https://example.com/"), "a=1");
        assert_eq!(sent(&wide, "https://x.example.com/"), "a=1");
        assert_eq!(sent(&wide, "https://x.api.example.com/"), "a=1; b=2");
        assert_eq!(sent(&wide, "https://notexample.com/"), "");

        for (from, text) in [
            ("https://api.example.com/", "a=1; Domain=other.com"),
            ("https://api.example.com/", "a=1; Domain=x.api.example.com"),
            ("https://api.example.com/", "a=1; Domain=com"),
            ("https://a.example.co.uk/", "a=1; Domain=co.uk"),
            ("https://me.github.io/", "a=1; Domain=github.io"),
            ("https://a.intranet/", "a=1; Domain=intranet"),
            ("https://127.0.0.1/", "a=1; Domain=0.0.1"),
            ("https://127.0.0.1/", "a=1; Domain=1"),
            ("https://api.example.com/", "a=1; Domain=exa mple.com"),
        ] {
            assert!(jar(from, &[text]).list().is_empty(), "{from} {text}");
        }

        // a domain names are given under may have a cookie of its own, for itself
        let own = jar("https://github.io/", &["a=1; Domain=github.io"]);

        assert_eq!(sent(&own, "https://github.io/"), "a=1");
        assert_eq!(sent(&own, "https://me.github.io/"), "");
        assert!(own.list()[0].host_only);

        // letters of other alphabets are the same name
        let other = jar("https://api.xn--mnchen-3ya.de/", &["a=1; Domain=münchen.de"]);

        assert_eq!(sent(&other, "https://münchen.de/"), "a=1");
    }

    #[test]
    fn a_path_is_a_folder_and_not_the_start_of_a_name() {
        let jar = jar(
            "https://x.example.com/docs/web/page",
            &["a=1", "b=2; Path=/docs", "c=3; Path=relative", "d=4; Path=/"],
        );

        assert_eq!(sent(&jar, "https://x.example.com/docs/web"), "a=1; c=3; b=2; d=4");
        assert_eq!(sent(&jar, "https://x.example.com/docs/web/"), "a=1; c=3; b=2; d=4");
        assert_eq!(sent(&jar, "https://x.example.com/docs/website"), "b=2; d=4");
        assert_eq!(sent(&jar, "https://x.example.com/docsets"), "d=4");
    }

    #[test]
    fn a_secure_one_goes_over_tls_or_to_this_machine() {
        let secure = jar("https://x.example.com/", &["a=1; Secure; HttpOnly"]);

        assert_eq!(sent(&secure, "https://x.example.com/"), "a=1");
        assert_eq!(sent(&secure, "http://x.example.com/"), "");
        assert!(secure.list().is_empty() || secure.list()[0].http_only);

        // who has no TLS neither gives one nor writes over one
        secure.take_at(&url("http://x.example.com/"), "a=2", NOW);
        secure.take_at(&url("http://x.example.com/"), "b=2; Secure", NOW);
        assert_eq!(sent(&secure, "https://x.example.com/"), "a=1");
        assert_eq!(sent(&secure, "http://x.example.com/"), "");

        let here = jar("http://localhost:3000/", &["a=1; Secure"]);

        assert_eq!(sent(&here, "http://localhost:4000/"), "a=1");
    }

    #[test]
    fn the_names_that_promise_something_keep_it() {
        for (text, is_taken) in [
            ("__Host-a=1; Secure; Path=/", true),
            ("__Host-a=1; Secure", false),
            ("__Host-a=1; Path=/", false),
            ("__HOST-a=1; Secure; Path=/; Domain=x.example.com", false),
            ("__Secure-a=1; Secure", true),
            ("__Secure-a=1", false),
        ] {
            let jar = jar("https://x.example.com/", &[text]);

            assert_eq!(!jar.cookies.lock().is_empty(), is_taken, "{text}");
        }
    }

    #[test]
    fn one_lasts_what_it_says() {
        for (text, is_there) in [
            ("a=1", true),
            ("a=1; Max-Age=10", true),
            ("a=1; Max-Age=0", false),
            ("a=1; Max-Age=-5", false),
            ("a=1; Max-Age=99999999999999999999999", true),
            ("a=1; Max-Age=soon", true),
            ("a=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT", false),
            ("a=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=60", true),
            ("a=1; Expires=not a date", true),
        ] {
            let jar = jar("https://x.example.com/", &["a=0", text]);

            assert_eq!(!sent(&jar, "https://x.example.com/").is_empty(), is_there, "{text}");
        }

        let jar = jar("https://x.example.com/", &["a=1; Max-Age=10", "b=1; Max-Age=99999999999"]);
        let later = |after| jar.for_url_at(&url("https://x.example.com/"), NOW + after).len();

        assert_eq!((later(9), later(10), later(MAX_LIFE)), (2, 1, 0));
    }

    #[test]
    fn a_date_is_read_however_it_is_written() {
        let expected = chrono::DateTime::parse_from_rfc3339("1994-11-06T08:49:37Z")
            .unwrap()
            .timestamp();

        for text in [
            "Sun, 06 Nov 1994 08:49:37 GMT",
            "Sunday, 06-Nov-94 08:49:37 GMT",
            "Sun Nov  6 08:49:37 1994",
            "06 november 1994 8:49:37",
        ] {
            assert_eq!(read_date(text), Some(expected), "{text}");
        }
        for text in [
            "",
            "Sun, 06 Nov 1994",
            "99 Nov 1994 08:49:37",
            "30 Feb 2030 08:49:37",
            "06 Nov 1994 25:00:00",
            "06 Nov 1500 08:49:37",
            "é é é",
            ":::",
        ] {
            assert_eq!(read_date(text), None, "{text}");
        }
    }

    #[test]
    fn what_comes_broken_is_left_and_nothing_fails() {
        let mut dice = crate::live::bench::dice();
        let pieces = [
            "=", ";", "a", "é", "Domain", "Path", "Expires", "Max-Age", " ", "\t", "\u{0}", "-",
            "9", ":", ".", "/", "__Host-", "ñ.com", "[::1]", "Nov", "\u{7f}", ",", "%", "Secure",
        ];

        for _ in 0..5000 {
            let text: String = (0..dice(14)).map(|_| pieces[dice(pieces.len())]).collect();

            read(&text, &url("https://a.example.com/x/y"), NOW);
            read(&text, &url("http://[::1]:3/"), NOW);
            read_date(&text);
        }

        for text in ["", "a", "=1", ";a=1", "a=1\u{0}", "a=\r\nX: 1"] {
            assert!(read(text, &url("https://a.example.com/"), NOW).is_none(), "{text:?}");
        }
        assert!(read(&format!("a={}", "x".repeat(5000)), &url("https://a.org"), NOW).is_none());
    }

    #[test]
    fn a_new_value_takes_the_place_of_the_old_one_and_the_oldest_make_room() {
        let jar = jar("https://x.example.com/", &["a=1", "b=1", "a=2"]);

        assert_eq!(sent(&jar, "https://x.example.com/"), "a=2; b=1");

        for index in 0..300 {
            jar.take_at(&url("https://x.example.com/"), &format!("n{index}=1"), NOW);
        }
        assert_eq!(jar.cookies.lock().len(), MAX_OF_DOMAIN);
        assert_eq!(jar.cookies.lock().last().unwrap().name, "n299");
    }

    #[test]
    fn the_header_of_a_request_weighs_more_than_the_jar() {
        let jar = jar("https://x.example.com/", &["a=1", "b=2"]);
        let to = url("https://x.example.com/");
        let (header, names) = jar.header(&to, Some("b=mine; c=3")).unwrap();

        assert_eq!(header, "b=mine; c=3; a=1");
        assert_eq!(names, ["a"]);
        assert_eq!(jar.header(&url("https://other.example/"), Some("b=1")), None);
    }

    #[test]
    fn the_person_writes_changes_and_takes_them_away() {
        let jar = Jar::default();
        let cookie = |name: &str, domain: &str| Cookie {
            name: name.into(),
            value: "v".into(),
            domain: domain.into(),
            ..Cookie::default()
        };

        jar.save(cookie("a", ".Example.com"), None).unwrap();
        jar.save(cookie("b", "10.0.0.1"), None).unwrap();

        let listed = jar.list();

        assert_eq!(listed[1].domain, "example.com");
        assert_eq!(listed[1].path, "/");
        assert!(listed[0].host_only && !listed[1].host_only);

        let before = listed[1].key();

        jar.save(cookie("renamed", "example.com"), Some(&before)).unwrap();
        assert_eq!(jar.list().len(), 2);
        assert!(jar.list().iter().all(|one| one.name != "a"));

        for bad in [
            cookie("", "example.com"),
            cookie("a=b", "example.com"),
            cookie("a", "com"),
            cookie("a", ""),
            cookie("a", "a b"),
            Cookie {
                value: "x; Domain=y".into(),
                ..cookie("a", "example.com")
            },
            Cookie {
                path: "x".into(),
                ..cookie("a", "example.com")
            },
        ] {
            assert!(jar.save(bad.clone(), None).is_err(), "{bad:?}");
        }

        jar.clear(Some("example.com"));
        assert_eq!(jar.list().len(), 1);
        jar.remove(&jar.list()[0].key());
        assert!(jar.list().is_empty());
    }

    #[test]
    fn they_are_kept_only_in_the_store_and_the_last_ones_when_there_are_many() {
        let dir = tempfile::TempDir::new().unwrap();
        let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());
        let jar = Jar::default();
        let site = url("https://x.example.com/");

        for index in 0..60 {
            jar.take(&site, &format!("n{index}={}; Path=/", "é".repeat(1000)));
        }
        jar.keep(&vault, "qa").unwrap();

        let kept = Jar::kept(&vault, "qa").list();

        assert!(kept.len() > 20 && kept.len() < 60, "{}", kept.len());
        assert!(kept.iter().any(|cookie| cookie.name == "n59"));
        assert!(Jar::kept(&vault, "QA").list().is_empty());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);

        jar.clear(None);
        jar.keep(&vault, "qa").unwrap();
        assert!(Jar::kept(&vault, "qa").list().is_empty());
    }

    #[test]
    fn one_is_told_with_no_value() {
        assert_eq!(without_value("a=b=c; Path=/; Secure"), "a=[cookie]; Path=/; Secure");
        assert_eq!(without_value("a=b"), "a=[cookie]");
    }
}
