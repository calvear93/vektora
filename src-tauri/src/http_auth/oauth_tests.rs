use std::io::{Read, Write};
use std::net::TcpStream;

use tempfile::TempDir;

use super::*;
use crate::config::HttpEnvironment;
use crate::http_net::bench::{reply, site, Asked, Seen};
use crate::vault::{MemoryStore, Secret};

const CLIENT_SECRET: &str = "shh & keep=it";

struct Bench {
    _dir: TempDir,
    around: Around,
    http: HttpConfig,
    opened: Mutex<Vec<String>>,
    told: Mutex<Vec<DeviceCode>>,
    is_cancelled: AtomicBool,
}

impl Bench {
    /// A server on a port gives the tokens.
    fn new(port: u16, grant: &str) -> Self {
        let dir = TempDir::new().unwrap();
        let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());

        vault
            .save(
                Secret {
                    name: "CLIENT".into(),
                    allowed_hosts: vec!["127.0.0.1".into()],
                    ..Secret::default()
                },
                Some(CLIENT_SECRET),
            )
            .unwrap();

        Self {
            _dir: dir,
            around: Around {
                vault: Arc::new(vault),
                network: Arc::default(),
            },
            http: HttpConfig {
                environments: vec![HttpEnvironment {
                    name: "qa".into(),
                    variables: [
                        ("server".to_string(), format!("http://127.0.0.1:{port}")),
                        ("base".into(), "{{server}}/oauth".into()),
                    ]
                    .into(),
                    auth: vec![OauthConfig {
                        name: "main".into(),
                        grant: grant.into(),
                        authorization_url: "{{base}}/authorize?tenant=a".into(),
                        token_url: "{{base}}/token".into(),
                        device_url: "{{base}}/device".into(),
                        client_id: "the client".into(),
                        scope: "read write".into(),
                        parameters: [("audience".to_string(), "api".to_string())].into(),
                        hosts: vec!["api.example.com".into()],
                        ..OauthConfig::default()
                    }],
                }],
                active_environment: "qa".into(),
                ..HttpConfig::default()
            },
            opened: Mutex::default(),
            told: Mutex::default(),
            is_cancelled: AtomicBool::new(false),
        }
    }

    fn config(&mut self) -> &mut OauthConfig {
        &mut self.http.environments[0].auth[0]
    }

    fn profile(&self) -> Result<Profile, crate::error::AppError> {
        Profile::of(&self.http, "qa", "main")
    }

    fn token(&self) -> Result<Token, Failure> {
        token(&self.profile().unwrap(), &self.around)
    }

    /// Logs in with a browser that does what a test says with the address it is given.
    fn login(&self, browse: impl Fn(Url) + Send + Clone + 'static) -> Result<TokenInfo, String> {
        login(
            &self.profile()?,
            &self.around,
            &Asking {
                open: &|url| {
                    let (url, browse) = (Url::parse(url).unwrap(), browse.clone());

                    self.opened.lock().push(url.to_string());
                    std::thread::spawn(move || browse(url));

                    Ok(())
                },
                tell: &|code| self.told.lock().push(code),
                language: "es",
                is_cancelled: &self.is_cancelled,
                patience: Duration::from_secs(20),
            },
        )
    }

    fn status(&self) -> Status {
        list(&self.http, "qa", &self.around.vault)[0].status
    }
}

fn form(asked: &Asked) -> HashMap<String, String> {
    url::form_urlencoded::parse(asked.body.as_bytes())
        .into_owned()
        .collect()
}

fn param(url: &Url, name: &str) -> String {
    url.query_pairs()
        .find(|(other, _)| other == name)
        .map(|(_, value)| value.into_owned())
        .unwrap_or_default()
}

/// Goes to the page the browser comes back to. Gives what it says.
fn come_back(url: &Url, query: &[(&str, &str)]) -> String {
    let mut back = Url::parse(&param(url, "redirect_uri")).unwrap();

    back.query_pairs_mut().extend_pairs(query);

    let mut stream = TcpStream::connect(("127.0.0.1", back.port().unwrap())).unwrap();
    let mut answer = String::new();

    write!(
        stream,
        "GET {}?{} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n\r\n",
        back.path(),
        back.query().unwrap(),
        back.port().unwrap()
    )
    .unwrap();
    stream.read_to_string(&mut answer).ok();

    answer
}

fn tokens(answer: impl Fn(&Asked, usize) -> String + Send + Sync + 'static) -> (u16, Seen) {
    let count = std::sync::atomic::AtomicUsize::new(0);

    site(move |asked| answer(asked, count.fetch_add(1, Ordering::Relaxed)))
}

fn json(status: &str, body: &str) -> String {
    reply(status, &[("Content-Type", "application/json")], body)
}

#[test]
fn the_person_logs_in_with_the_browser_and_the_token_is_renewed() {
    let (port, seen) = tokens(|asked, count| {
        let is_renewal = asked.body.contains("refresh_token");

        json(
            "200 OK",
            &format!(
                r#"{{"access_token":"access-{count}-0123","token_type":"Bearer","expires_in":{}{}}}"#,
                if is_renewal { "\"3600\"" } else { "5" },
                if is_renewal { "" } else { r#","refresh_token":"the-refresh-token""# },
            ),
        )
    });
    let bench = Bench::new(port, "authorizationCode");
    let pages = Arc::new(Mutex::new(Vec::new()));
    let held = pages.clone();

    assert!(matches!(bench.token(), Err(Failure::Login(_))));

    let done = bench
        .login(move |url| {
            let state = param(&url, "state");
            let mut pages = held.lock();

            // what is not of this time does not end it
            pages.push(come_back(&url, &[("code", "stolen"), ("state", "another")]));
            pages.push(come_back(&url, &[("code", "stolen")]));
            pages.push(come_back(&url, &[("code", "the code"), ("state", &state)]));
        })
        .unwrap();

    assert_eq!(done.status, Status::Renewable);

    let url = Url::parse(&bench.opened.lock()[0]).unwrap();

    assert_eq!(url.path(), "/oauth/authorize");
    for (name, value) in [
        ("tenant", "a"),
        ("audience", "api"),
        ("response_type", "code"),
        ("client_id", "the client"),
        ("scope", "read write"),
        ("code_challenge_method", "S256"),
    ] {
        assert_eq!(param(&url, name), value);
    }
    assert!(param(&url, "redirect_uri").starts_with("http://127.0.0.1:"));
    assert!(param(&url, "state").len() >= 43);

    let first = form(&seen.lock()[0]);

    assert_eq!(first["code"], "the code");
    assert_eq!(first["redirect_uri"], param(&url, "redirect_uri"));
    assert_eq!(first["client_id"], "the client");
    {
        use base64::Engine;
        use sha2::Digest;

        assert_eq!(
            param(&url, "code_challenge"),
            base64::engine::general_purpose::URL_SAFE_NO_PAD
                .encode(sha2::Sha256::digest(first["code_verifier"].as_bytes()))
        );
    }

    let pages = loop {
        let pages = pages.lock();

        if pages.len() == 3 {
            break pages.clone();
        }
    };

    assert!(pages[0].starts_with("HTTP/1.1 400") && pages[1].starts_with("HTTP/1.1 400"));
    assert!(pages[2].starts_with("HTTP/1.1 200") && pages[2].contains("Sesión iniciada"));
    assert!(!pages[2].contains("the code") && pages[2].contains("no-store"));

    // it is about to end: it is renewed, once
    assert_eq!(bench.token().unwrap().value, "access-1-0123");
    assert_eq!(bench.token().unwrap().value, "access-1-0123");
    assert_eq!(form(&seen.lock()[1])["refresh_token"], "the-refresh-token");
    assert_eq!(seen.lock().len(), 2);
    assert_eq!(bench.status(), Status::Ready);
}

#[test]
fn a_token_is_not_used_with_other_settings() {
    let (port, seen) =
        tokens(|_, _| json("200 OK", r#"{"access_token":"access-0123","expires_in":3600}"#));
    let mut bench = Bench::new(port, "clientCredentials");

    bench.config().client_secret = "{{secret:CLIENT}}".into();
    // nobody said yes to it yet
    assert!(matches!(bench.token(), Err(Failure::Login(_))));
    assert!(seen.lock().is_empty());

    bench.login(|_| {}).unwrap();
    assert_eq!(bench.token().unwrap().hosts, ["api.example.com"]);

    let asked = seen.lock()[0].clone();
    let pair = crate::files::base64(b"the+client:shh+%26+keep%3Dit");

    assert_eq!(asked.header("authorization"), Some(format!("Basic {pair}").as_str()));
    assert_eq!(form(&asked)["grant_type"], "client_credentials");
    assert!(!form(&asked).contains_key("client_id"));

    // who writes the settings does not take it somewhere else
    bench.config().hosts.push("evil.example".into());
    assert!(matches!(bench.token(), Err(Failure::Login(_))));
    assert_eq!(bench.status(), Status::Missing);

    bench.config().credentials_in = "body".into();
    bench.login(|_| {}).unwrap();

    let asked = seen.lock().last().unwrap().clone();

    assert_eq!(form(&asked)["client_secret"], CLIENT_SECRET);
    assert_eq!(asked.header("authorization"), None);

    forget(&bench.around.vault, "qa", "main").unwrap();
    assert_eq!(bench.status(), Status::Missing);
}

#[test]
fn the_secret_of_the_client_goes_only_where_it_may() {
    let (port, seen) = tokens(|_, _| json("200 OK", "{}"));
    let mut bench = Bench::new(port, "clientCredentials");

    bench.config().client_secret = "{{secret:CLIENT}}".into();
    bench.config().token_url = format!("http://localhost:{port}/token");

    let error = bench.login(|_| {}).unwrap_err();

    assert!(error.contains("may not be sent to localhost"), "{error}");
    assert!(seen.lock().is_empty());

    for (change, expected) in [
        ((|one| one.client_secret = "written".into()) as fn(&mut OauthConfig), "named"),
        (|one| one.client_secret = "{{secret:CLIENT}} x".into(), "named"),
        (|one| one.client_secret = String::new(), "secret"),
        (|one| one.token_url = "http://example.com/token".into(), "https"),
        (|one| one.token_url = "https://a:b@example.com/".into(), "user"),
        (|one| one.client_id = "{{secret:CLIENT}}".into(), "only the secret"),
        (|one| one.client_id = String::new(), "client"),
        (|one| one.hosts = Vec::new(), "host"),
        (|one| one.hosts = vec!["*".into()], "not a host"),
        (|one| one.scope = "{{nothing}}".into(), "nothing"),
        (|one| one.grant = "password".into(), "password"),
        (
            |one| {
                one.grant = "authorizationCode".into();
                one.redirect_url = "https://evil.example/".into();
            },
            "127.0.0.1",
        ),
    ] {
        let mut bench = Bench::new(port, "clientCredentials");

        bench.config().client_secret = "{{secret:CLIENT}}".into();
        change(bench.config());

        let error = bench.profile().map(|_| ()).unwrap_err();

        assert!(error.detail.contains(expected), "{expected}: {error}");
    }
}

#[test]
fn what_goes_wrong_is_told_with_nothing_secret_in_it() {
    let (port, _) = tokens(|asked, count| match count {
        0 => json(
            "200 OK",
            r#"{"access_token":"access-0123","expires_in":1,"refresh_token":"refresh-0123456"}"#,
        ),
        // a server that says back what it was sent
        1 => json(
            "400 Bad Request",
            &format!(
                r#"{{"error":"invalid_request","error_description":"bad {}"}}"#,
                form(asked)["refresh_token"]
            ),
        ),
        _ => json("400 Bad Request", r#"{"error":"invalid_grant"}"#),
    });
    let bench = Bench::new(port, "authorizationCode");
    let enter = |url: Url| {
        come_back(&url, &[("code", "c"), ("state", &param(&url, "state"))]);
    };

    bench.login(enter).unwrap();

    let Err(Failure::Other(error)) = bench.token() else {
        panic!("it was renewed");
    };

    assert!(error.contains("invalid_request: bad [refresh_token]"), "{error}");
    assert!(matches!(bench.token(), Err(Failure::Login(_))));
    // it is not asked again with what was of no use
    assert!(matches!(bench.token(), Err(Failure::Login(why)) if why.contains("ended")));

    let error = bench
        .login(|url| {
            let state = param(&url, "state");

            come_back(&url, &[("error", "access_denied"), ("state", &state)]);
        })
        .unwrap_err();

    assert!(error.contains("access_denied"), "{error}");

    bench.is_cancelled.store(true, Ordering::Relaxed);
    assert!(bench.login(|_| {}).unwrap_err().contains("cancelled"));
}

#[test]
fn a_device_waits_for_the_code_to_be_written() {
    let (port, seen) = tokens(|asked, count| match (asked.path(), count) {
        ("/oauth/device", _) => json(
            "200 OK",
            r#"{"device_code":"the device","user_code":"ABCD-EF","verification_uri":"https://example.com/device","verification_uri_complete":"file:///evil","expires_in":60,"interval":1}"#,
        ),
        (_, 1) => json("400 Bad Request", r#"{"error":"authorization_pending"}"#),
        _ => json("200 OK", r#"{"access_token":"access-0123"}"#),
    });
    let bench = Bench::new(port, "deviceCode");

    assert_eq!(bench.login(|_| {}).unwrap().status, Status::Ready);
    assert_eq!(
        *bench.told.lock(),
        [DeviceCode {
            environment: "qa".into(),
            name: "main".into(),
            user_code: "ABCD-EF".into(),
            url: "https://example.com/device".into(),
            // a page of the web, or none
            complete_url: None,
            seconds: 60,
        }]
    );
    assert_eq!(form(&seen.lock()[2])["device_code"], "the device");
    assert!(bench.opened.lock().is_empty());
}

#[test]
fn an_answer_that_is_no_token_is_not_kept() {
    let read = |text: &str| {
        read_token(&serde_json::from_str(text).unwrap_or(Value::Null), None, String::new())
    };

    for bad in [
        "",
        "[]",
        "null",
        r#"{"access_token":5}"#,
        r#"{"access_token":""}"#,
        r#"{"access_token":"short"}"#,
        r#"{"access_token":"with\r\na: line"}"#,
        r#"{"access_token":"access-0123","token_type":"DPoP"}"#,
    ] {
        assert!(read(bad).is_err(), "{bad}");
    }
    assert_eq!(
        read(r#"{"access_token":"access-0123","expires_in":18446744073709551615}"#)
            .unwrap()
            .ends,
        None
    );
}
