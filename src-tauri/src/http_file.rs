//! Reads a `.http` file: requests with `###` between them, and what is written about each
//! one in its comments: its name, what it needs run before, what it keeps of its answer.
//! The interface edits the same file with a reader of its own; both are held to the same
//! cases (`fixtures/http`).

use serde::{Deserialize, Serialize};

const METHODS: [&str; 7] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/// What is written in the place of the method for a connection that stays open.
const LIVE: [&str; 5] = ["GRPC", "WEBSOCKET", "SSE", "SOCKETIO", "MQTT"];

/// A value a request keeps of its answer (`# @save NAME = $.path [secret host…]`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Save {
    pub name: String,
    pub path: String,
    /// Whether it is kept as a secret that lasts until the app is closed.
    pub is_secret: bool,
    /// Where such a secret may be sent.
    pub hosts: Vec<String>,
}

/// A message written in the body of a live request, between lines `===`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMessage {
    pub text: String,
    /// Whether it waits for the other side to speak (`=== wait-for-server`).
    pub waits: bool,
    /// Whether it is no message: nothing more is sent (`=== end`).
    pub ends: bool,
}

/// Who a request says it is (`# @auth kind …`), as it is written: with the names of
/// variables and secrets in it.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum Auth {
    /// Nobody: what its file says is left out.
    None,
    Bearer {
        token: String,
    },
    Basic {
        user: String,
        password: String,
    },
    Digest {
        user: String,
        password: String,
    },
    /// A token of OAuth 2, by the name it has in the settings.
    Oauth2 {
        name: String,
    },
    /// The signature of AWS, version 4.
    Aws {
        access_key: String,
        secret_key: String,
        region: String,
        service: String,
        /// The token of a temporary session; empty for none.
        session: String,
    },
    /// What is not understood: the request is not sent.
    Unknown {
        text: String,
    },
}

impl Auth {
    /// The texts of it that may name others.
    pub fn texts(&self) -> Vec<&str> {
        match self {
            Self::None | Self::Unknown { .. } | Self::Oauth2 { .. } => Vec::new(),
            Self::Bearer { token } => vec![token],
            Self::Basic { user, password } | Self::Digest { user, password } => {
                vec![user, password]
            }
            Self::Aws {
                access_key,
                secret_key,
                region,
                service,
                session,
            } => vec![access_key, secret_key, region, service, session],
        }
    }
}

/// What the requests of a file have in common, said in comments before the first one.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Common {
    /// `# @common-header Name: value`.
    pub headers: Vec<(String, String)>,
    /// `# @common-auth kind …`.
    pub auth: Option<Auth>,
}

impl Common {
    fn is_empty(&self) -> bool {
        self.headers.is_empty() && self.auth.is_none()
    }
}

/// A request of a file, as it is written.
#[derive(Debug, Clone, Default, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRequest {
    /// What others name it by (`# @name`); empty for one with no name.
    pub id: String,
    /// What it is called: its title, its name, or its method and address.
    pub name: String,
    /// The line of its method, from one.
    pub line: usize,
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    /// The requests that run before it, by their names.
    pub depends: Vec<String>,
    pub saves: Vec<Save>,
    /// The scripts that run before it is sent, and after its answer.
    pub before: String,
    pub after: String,
    pub timeout_ms: Option<u64>,
    pub follow: bool,
    /// gRPC: the `.proto` files (`# @proto path`); with none, the server is asked.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub protos: Vec<String>,
    /// gRPC: the folders where they look for others (`# @proto-path folder`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub proto_paths: Vec<String>,
    /// What a live request sends once it is open.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub messages: Vec<FileMessage>,
    /// Its answers kept in files beside it, as they are written (`<> file`). Never read here.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub examples: Vec<String>,
    /// Who it says it is, when it says so itself (`# @auth`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth: Option<Auth>,
    /// Whether that is of its file, and not its own. The reader never says so.
    #[serde(skip)]
    pub is_auth_common: bool,
    /// The headers of its file it does not take (`# @without Name, Other`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub without: Vec<String>,
    /// Whether it goes with no cookies and keeps none (`# @no-cookie-jar`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub no_cookies: bool,
}

impl FileRequest {
    /// Whether it is a connection that stays open, and not a request with an answer.
    pub fn is_live(&self) -> bool {
        LIVE.contains(&self.method.as_str())
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpFile {
    pub requests: Vec<FileRequest>,
    /// What the lines `@name = value` give, for every request of the file.
    pub variables: Vec<(String, String)>,
    /// What its requests have in common.
    #[serde(skip_serializing_if = "Common::is_empty")]
    pub common: Common,
}

fn is_word(text: &str) -> bool {
    !text.is_empty()
        && text
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

impl HttpFile {
    /// The file with what its requests have in common put in each one. A header a request
    /// writes, or the way it says who it is, weighs more than the one of its file.
    #[must_use]
    pub fn inherited(&self) -> Self {
        let mut file = self.clone();
        let common = std::mem::take(&mut file.common);

        for request in &mut file.requests {
            // what it writes as headers are options of its own: nothing of http is one
            if request.method == "MQTT" {
                continue;
            }

            let has = |request: &FileRequest, name: &str| {
                request
                    .headers
                    .iter()
                    .any(|(other, _)| other.eq_ignore_ascii_case(name))
            };
            let mut headers: Vec<(String, String)> = common
                .headers
                .iter()
                .filter(|(name, _)| {
                    !has(request, name)
                        // its own way to say who it is weighs more than any header
                        && !(request.auth.is_some() && name.eq_ignore_ascii_case("authorization"))
                        && !request
                            .without
                            .iter()
                            .any(|other| other.eq_ignore_ascii_case(name))
                })
                .cloned()
                .collect();

            headers.append(&mut request.headers);
            request.headers = headers;

            if request.auth.is_none() && !has(request, "authorization") {
                request.auth.clone_from(&common.auth);
                request.is_auth_common = true;
            }
        }

        file
    }

    /// Whether running it does more than ask: it has scripts, or reads files of this
    /// machine. It is told from what was read, which is what would run.
    pub fn needs_trust(&self) -> bool {
        self.requests.iter().any(|request| {
            !request.before.is_empty()
                || !request.after.is_empty()
                || !request.protos.is_empty()
                || !request.proto_paths.is_empty()
                || request
                    .body
                    .as_deref()
                    .is_some_and(|body| body.split('\n').any(may_read_a_file))
        })
    }
}

/// Whether a line of a body may be `< file` once it is read. A message is taken without
/// the blanks around it, and one of Socket.IO without the `ack` before it.
fn may_read_a_file(line: &str) -> bool {
    let line = line.trim_start();

    line.strip_prefix("ack")
        .unwrap_or(line)
        .trim_start()
        .strip_prefix('<')
        .is_some_and(|rest| rest.starts_with(char::is_whitespace))
}

/// What is said in a comment about a request: `# @word rest`.
fn directive(line: &str) -> Option<(&str, &str)> {
    let said = line
        .strip_prefix('#')
        .or_else(|| line.strip_prefix("//"))?
        .trim_start()
        .strip_prefix('@')?;
    let (word, rest) = said.split_once(char::is_whitespace).unwrap_or((said, ""));

    Some((word, rest.trim()))
}

fn read_save(text: &str) -> Option<Save> {
    let (name, rest) = text.split_once('=')?;
    let rest = rest.trim();
    let end = path_end(rest);
    let path = rest[..end].to_string();
    let mut words = rest[end..].split_whitespace();

    if path.is_empty() {
        return None;
    }

    let is_secret = words.next() == Some("secret");

    is_word(name.trim()).then(|| Save {
        name: name.trim().into(),
        path,
        is_secret,
        hosts: words.map(String::from).collect(),
    })
}

/// Where the path of a value that is kept ends: at its first blank that is not in the
/// name of a key between quotes (`$.a["b c"]`).
fn path_end(text: &str) -> usize {
    let mut quote = None;

    for (at, letter) in text.char_indices() {
        match quote {
            Some(open) if letter == open => quote = None,
            Some(_) => {}
            None if letter == '"' || letter == '\'' => quote = Some(letter),
            None if letter.is_whitespace() => return at,
            None => {}
        }
    }

    text.len()
}

/// The words of a text. What is between braces is one, with the blanks it has.
fn words_of(text: &str) -> Vec<String> {
    let mut words = vec![String::new()];
    let mut rest = text;
    // looked for once: a text of only `{` would be looked at to its end for each
    let end = text.rfind("}}").unwrap_or(0);

    while let Some(letter) = rest.chars().next() {
        let is_open = rest.starts_with("{{") && text.len() - rest.len() < end;
        let name = is_open
            .then(|| rest.find("}}"))
            .flatten()
            .map(|end| end + 2);
        let size = name.unwrap_or(letter.len_utf8());

        if name.is_none() && letter.is_whitespace() {
            words.push(String::new());
        } else if let Some(word) = words.last_mut() {
            word.push_str(&rest[..size]);
        }
        rest = &rest[size..];
    }
    words.retain(|word| !word.is_empty());

    words
}

/// Reads what follows `# @auth`.
fn read_auth(text: &str) -> Auth {
    let text = text.trim();
    let unknown = || Auth::Unknown { text: text.into() };
    let (kind, rest) = text
        .split_once(char::is_whitespace)
        .map_or((text, ""), |(kind, rest)| (kind, rest.trim()));

    match kind.to_ascii_lowercase().as_str() {
        "none" if rest.is_empty() => Auth::None,
        "bearer" if !rest.is_empty() => Auth::Bearer { token: rest.into() },
        "oauth2" if !rest.is_empty() => Auth::Oauth2 { name: rest.into() },
        kind @ ("basic" | "digest") if !rest.is_empty() => {
            let user = words_of(rest).swap_remove(0);
            // a password is what is left of the line: it may have blanks
            let password = rest[user.len()..].trim().to_string();

            if kind == "basic" {
                Auth::Basic { user, password }
            } else {
                Auth::Digest { user, password }
            }
        }
        "aws" => {
            let mut words = words_of(rest).into_iter();
            let (Some(access_key), Some(secret_key)) = (words.next(), words.next()) else {
                return unknown();
            };
            let (mut region, mut service, mut session) =
                (String::new(), String::new(), String::new());

            for word in words {
                match word.split_once('=') {
                    Some(("region", value)) => region = value.into(),
                    Some(("service", value)) => service = value.into(),
                    Some(("session", value)) => session = value.into(),
                    _ => return unknown(),
                }
            }
            if region.is_empty() || service.is_empty() {
                return unknown();
            }

            Auth::Aws {
                access_key,
                secret_key,
                region,
                service,
                session,
            }
        }
        _ => unknown(),
    }
}

/// Reads a comment that says something of all the requests of a file. Says whether it is
/// one.
fn note_common(common: &mut Common, line: &str) -> bool {
    match directive(line) {
        Some(("common-header", header)) => {
            if let Some((name, value)) = header.split_once(':') {
                if !name.trim().is_empty() {
                    common
                        .headers
                        .push((name.trim().into(), value.trim().into()));
                }
            }

            true
        }
        Some(("common-auth", auth)) => {
            common.auth = Some(read_auth(auth));

            true
        }
        _ => false,
    }
}

/// Reads a comment of a request into it.
fn note(request: &mut FileRequest, line: &str) {
    match directive(line) {
        Some(("name", name)) => request.id = name.into(),
        Some(("depends" | "ref", names)) => request.depends.extend(
            names
                .split([',', ' '])
                .filter(|name| !name.is_empty())
                .map(String::from),
        ),
        Some(("save", save)) => request.saves.extend(read_save(save)),
        Some(("timeout", time)) => request.timeout_ms = time.parse().ok(),
        Some(("follow", _)) => request.follow = true,
        Some(("auth", auth)) => request.auth = Some(read_auth(auth)),
        Some(("without", names)) => request.without.extend(
            names
                .split([',', ' '])
                .filter(|name| !name.is_empty())
                .map(String::from),
        ),
        Some(("no-cookie-jar", _)) => request.no_cookies = true,
        Some(("proto", path)) if !path.is_empty() => request.protos.push(path.into()),
        Some(("proto-path", path)) if !path.is_empty() => request.proto_paths.push(path.into()),
        _ => {}
    }
}

/// Takes the scripts out of the lines of a request: `< {% … %}` goes before it, and
/// `> {% … %}` after. Gives the lines that are left, each with its number.
fn take_scripts<'a>(
    lines: &[(usize, &'a str)],
    request: &mut FileRequest,
) -> Vec<(usize, &'a str)> {
    let mut left = Vec::new();
    // the script being read, and whether it goes after
    let mut open: Option<(bool, Vec<&str>)> = None;

    for &(number, line) in lines {
        if let Some((is_after, script)) = &mut open {
            let end = line.trim_end().strip_suffix("%}");

            script.push(end.unwrap_or(line));

            if end.is_some() {
                let text = script.join("\n").trim().to_string();
                let held = if *is_after {
                    &mut request.after
                } else {
                    &mut request.before
                };

                if !held.is_empty() {
                    held.push('\n');
                }
                held.push_str(&text);
                open = None;
            }

            continue;
        }

        let trimmed = line.trim();
        let start = [("<", false), (">", true)]
            .into_iter()
            .find_map(|(mark, is_after)| {
                trimmed
                    .strip_prefix(mark)?
                    .trim_start()
                    .strip_prefix("{%")
                    .map(|rest| (is_after, rest))
            });

        match start {
            Some((is_after, rest)) => match rest.strip_suffix("%}") {
                Some(script) => {
                    let held = if is_after {
                        &mut request.after
                    } else {
                        &mut request.before
                    };

                    if !held.is_empty() {
                        held.push('\n');
                    }
                    held.push_str(script.trim());
                }
                None => open = Some((is_after, vec![rest])),
            },
            None => left.push((number, line)),
        }
    }

    left
}

/// The messages of the body of a live request, between lines `===`. After one of these
/// lines, `wait-for-server` holds the message that follows until the other side says
/// something, and `end` says that nothing more is sent.
pub fn messages(body: &str) -> Vec<FileMessage> {
    let mut messages = Vec::new();
    let mut lines: Vec<&str> = Vec::new();
    let mut waits = false;
    let body = body.replace("\r\n", "\n");
    let close = |lines: &mut Vec<&str>, waits: bool, messages: &mut Vec<FileMessage>| {
        let text = lines.join("\n").trim().to_string();

        lines.clear();
        if !text.is_empty() {
            messages.push(FileMessage {
                text,
                waits,
                ends: false,
            });
        }
    };

    for line in body.split('\n') {
        let word = line.strip_prefix("===").and_then(|rest| {
            let word = rest.trim();
            let is_apart = word.is_empty() || rest.starts_with(char::is_whitespace);

            (is_apart && matches!(word, "" | "wait-for-server" | "end")).then_some(word)
        });
        let Some(word) = word else {
            lines.push(line);
            continue;
        };

        close(&mut lines, waits, &mut messages);
        waits = word == "wait-for-server";
        if word == "end" {
            messages.push(FileMessage {
                ends: true,
                ..FileMessage::default()
            });
        }
    }
    close(&mut lines, waits, &mut messages);

    messages
}

/// Reads the lines between two `###`.
fn read_block(title: &str, lines: &[(usize, &str)], file: &mut HttpFile) {
    let mut request = FileRequest::default();
    let lines = take_scripts(lines, &mut request);
    let mut body: Vec<&str> = Vec::new();
    let mut is_body = false;

    for (number, raw) in lines {
        let line = raw.trim();

        if is_body {
            body.push(raw);
        } else if line.is_empty() {
            is_body = request.line > 0;
        } else if line.starts_with('#') || line.starts_with("//") {
            // only before the first request: what comes later is a comment as any other
            let is_common =
                request.line == 0 && file.requests.is_empty() && note_common(&mut file.common, line);

            if !is_common {
                note(&mut request, line);
            }
        } else if request.line == 0 {
            if let Some((name, value)) = line
                .strip_prefix('@')
                .and_then(|rest| rest.split_once('='))
                .filter(|(name, _)| is_word(name.trim()))
            {
                file.variables.retain(|(other, _)| other != name.trim());
                file.variables
                    .push((name.trim().into(), value.trim().into()));

                continue;
            }

            let mut words: Vec<&str> = line.split_whitespace().collect();
            let method = words[0].to_ascii_uppercase();

            if METHODS.contains(&method.as_str()) || LIVE.contains(&method.as_str()) {
                words.remove(0);
                request.method = method;
            } else {
                request.method = "GET".into();
            }

            // `HTTP/1.1` after the address says nothing the broker needs
            words.retain(|word| {
                !word
                    .to_ascii_lowercase()
                    .strip_prefix("http/")
                    .is_some_and(|rest| rest.chars().all(|c| c.is_ascii_digit() || c == '.'))
            });
            request.url = words.join(" ");
            request.line = number;
        } else if let Some((name, value)) = line.split_once(':').filter(|(name, _)| !name.is_empty())
        {
            request
                .headers
                .push((name.trim().into(), value.trim().into()));
        }
    }

    if request.line == 0 {
        return;
    }

    // the answers kept as examples are said last, and are not sent
    while let Some(line) = body.last().map(|line| line.trim()) {
        if let Some(path) = line
            .strip_prefix("<>")
            .filter(|rest| rest.starts_with(char::is_whitespace))
        {
            request.examples.insert(0, path.trim().into());
        } else if !line.is_empty() {
            break;
        }

        body.pop();
    }

    let body = body.join("\n").trim().to_string();

    if request.is_live() {
        request.messages = messages(&body);
    }
    request.body = (!body.is_empty()).then_some(body);
    request.name = [title, request.id.as_str()]
        .into_iter()
        .find(|name| !name.is_empty())
        .map_or_else(
            || format!("{} {}", request.method, request.url),
            String::from,
        );
    file.requests.push(request);
}

/// Reads the text of a `.http` file.
pub fn parse(text: &str) -> HttpFile {
    let text = text.replace("\r\n", "\n");
    let mut file = HttpFile::default();
    let mut title = "";
    let mut block: Vec<(usize, &str)> = Vec::new();

    for (index, line) in text.split('\n').enumerate() {
        if let Some(next) = line.trim().strip_prefix("###") {
            read_block(title, &block, &mut file);
            block.clear();
            title = next.trim();
        } else {
            block.push((index + 1, line));
        }
    }

    read_block(title, &block, &mut file);

    file
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_kept_from_a_key_with_blanks_is_read_whole() {
        let file = parse(
            "# @save ONE = $.a[\"b c\"].d secret api.example.com\n# @save TWO = $.x\nGET http://x",
        );
        let saves = &file.requests[0].saves;

        assert_eq!(saves[0].path, "$.a[\"b c\"].d");
        assert!(saves[0].is_secret);
        assert_eq!(saves[0].hosts, ["api.example.com"]);
        assert_eq!((saves[1].path.as_str(), saves[1].is_secret), ("$.x", false));
        assert!(parse("# @save NONE =\nGET http://x").requests[0].saves.is_empty());
    }

    /// The cases the reader of the interface is held to as well.
    #[test]
    fn a_file_with_scripts_or_files_needs_trust() {
        for plain in ["GET http://x", "POST http://x\n\n<a>1</a>"] {
            assert!(!parse(plain).needs_trust(), "{plain}");
        }
        for text in [
            "GET http://x\n\u{85}< {% a() %}",
            "GET http://x\n\n>\u{85}{% a() %}",
            "POST http://x\n\n< C:/secret.txt",
            "GET http://x\n### other\nPOST http://y\n\n\u{85}< C:/secret.txt",
            "# @proto C:/secret.proto\nGRPC localhost/a.B/C",
            "\u{85}//\u{85}@proto-path C:/\nGRPC localhost/a.B/C",
            "WEBSOCKET ws://x\n\n===\n< C:/secret.txt",
            "SOCKETIO ws://x\n\nack < C:/secret.txt",
            "SOCKETIO ws://x\n\n[\"a\"]\n===\nack\u{85}\n < C:/secret.txt",
            "GRPC localhost/a.B/C\n\n{}\n===\n < C:/secret.txt",
        ] {
            assert!(parse(text).needs_trust(), "{text}");
        }
    }

    #[test]
    fn reads_the_cases_both_readers_share() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/http");
        let mut count = 0;

        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();

            if path.extension().is_some_and(|kind| kind == "http") {
                let expected: serde_json::Value = serde_json::from_str(
                    &std::fs::read_to_string(path.with_extension("json")).unwrap(),
                )
                .unwrap();
                let read =
                    serde_json::to_value(parse(&std::fs::read_to_string(&path).unwrap())).unwrap();

                assert_eq!(read, expected, "{}", path.display());
                count += 1;
            }
        }

        assert!(count >= 3);
    }

    #[test]
    fn a_script_on_one_line_and_two_scripts_are_read() {
        let file = parse("< {% a() %}\nGET http://x\n\n> {% b() %}\n> {%\nc()\n%}\n");

        assert_eq!(file.requests[0].before, "a()");
        assert_eq!(file.requests[0].after, "b()\nc()");
        assert_eq!(file.requests[0].body, None);
    }
}
