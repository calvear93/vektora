//! The broker over the network of the settings: certificates, sites that are not checked,
//! proxies, cookies and signatures, against servers of this machine.

use std::path::Path;
use std::sync::Arc;

use tempfile::TempDir;

use super::bench::{pem, proxy, reply, secure_site, site, socks, Pki, Seen};
use super::trust::{self, accept, authorities_of, check, keep_passphrase};
use super::{Network, Way};
use crate::broker::{deliver, prepare, Request, Response};
use crate::config::{CertificateConfig, NetworkConfig, ProxyConfig};
use crate::http_cookies::Jar;
use crate::http_file::Auth;
use crate::vault::{MemoryStore, Secret, Vault};

const TOKEN: &str = "tok_9f8e7d6c5b4a";

struct Bench {
    dir: TempDir,
    vault: Arc<Vault>,
    config: NetworkConfig,
    jar: Arc<Jar>,
}

impl Bench {
    fn new() -> Self {
        let dir = TempDir::new().unwrap();
        let vault = Arc::new(Vault::new(dir.path(), Box::<MemoryStore>::default()));
        let secret = Secret {
            name: "TOKEN".into(),
            allowed_hosts: vec!["127.0.0.1".into(), "api.example.com".into()],
            ..Secret::default()
        };

        vault.save(secret, Some(TOKEN)).unwrap();

        Self {
            dir,
            vault,
            // what this machine has set up is not of the test
            config: NetworkConfig {
                proxy: ProxyConfig {
                    mode: "none".into(),
                    ..ProxyConfig::default()
                },
                ..NetworkConfig::default()
            },
            jar: Arc::default(),
        }
    }

    fn file(&self, name: &str, bytes: impl AsRef<[u8]>) -> String {
        let path = self.dir.path().join(name);

        std::fs::write(&path, bytes).unwrap();

        path.display().to_string()
    }

    /// Trusts an authority as the person would.
    fn trust(&mut self, pki: &Pki) {
        let file = self.file("ca.pem", pem("CERTIFICATE", &pki.root));
        let marks: Vec<String> = authorities_of(&file, &self.vault)
            .unwrap()
            .into_iter()
            .map(|one| one.fingerprint)
            .collect();

        accept(&self.vault, &marks, true).unwrap();
        self.config.authorities = vec![file];
    }

    fn way(&self) -> Way {
        Way {
            network: Arc::new(Network::new(&self.config, &self.vault)),
            cookies: Some(self.jar.clone()),
        }
    }

    fn send(&self, url: &str, change: impl FnOnce(&mut Request)) -> Result<Response, String> {
        let mut request = Request {
            method: "GET".into(),
            url: url.into(),
            way: self.way(),
            ..Request::default()
        };

        change(&mut request);

        deliver(&prepare(&request, &*self.vault)?).map_err(String::from)
    }

    fn get(&self, url: &str) -> Result<Response, String> {
        self.send(url, |_| {})
    }
}

fn header(name: &str, value: &str) -> impl FnOnce(&mut Request) {
    let pair = (name.to_string(), value.to_string());

    move |request| request.headers.push(pair)
}

fn auth(auth: Auth) -> impl FnOnce(&mut Request) {
    move |request| request.auth = Some(auth)
}

fn hello(pki: &Pki, names: &[&str], asks: bool) -> (String, Seen) {
    let (port, seen) = secure_site(pki.server(names, asks), |_| {
        reply("200 OK", &[("Set-Cookie", "id=from-the-site")], "hello")
    });

    (format!("https://127.0.0.1:{port}/"), seen)
}

#[test]
fn an_authority_of_the_settings_is_trusted_once_the_person_accepts_it() {
    let pki = Pki::new();
    let (url, seen) = hello(&pki, &["127.0.0.1"], false);
    let mut bench = Bench::new();

    assert!(bench.get(&url).unwrap_err().contains("certificate"));

    // who writes the settings does not make it be trusted
    let file = bench.file("ca.der", &pki.root);
    let known = authorities_of(&file, &bench.vault).unwrap();

    bench.config.authorities = vec![file.clone(), "not-there.pem".into()];

    let error = bench.get(&url).unwrap_err();

    assert!(error.contains("not accepted") && error.contains("not-there.pem"), "{error}");
    assert!(known[0].subject.contains("The authority of a test"), "{known:?}");
    assert!(!known[0].is_accepted && known[0].ends > known[0].starts);
    assert_eq!(known[0].fingerprint, crate::http_auth::sha256(&pki.root));

    let marks = [known[0].fingerprint.clone()];

    accept(&bench.vault, &marks, true).unwrap();
    assert!(authorities_of(&file, &bench.vault).unwrap()[0].is_accepted);

    let answer = bench.get(&url).unwrap();

    assert_eq!(answer.body, "hello");
    assert!(!answer.is_insecure && answer.timings.unwrap().tls_ms.is_some());

    // it is of the certificate, not of its file; and it is for its name only
    let other = Pki::new();

    std::fs::write(&file, &other.root).unwrap();
    assert!(bench.get(&url).is_err());
    std::fs::write(&file, &pki.root).unwrap();

    let (wrong, _) = hello(&pki, &["other.example.com"], false);

    assert!(bench.get(&wrong).is_err());

    accept(&bench.vault, &marks, false).unwrap();
    assert!(bench.get(&url).is_err());
    assert_eq!(seen.lock().len(), 1);
    assert!(accept(&bench.vault, &["a\nb".into()], true).is_err());
}

#[test]
fn a_certificate_says_who_asks_to_its_site_only() {
    let pki = Pki::new();
    let (url, seen) = hello(&pki, &["127.0.0.1"], true);
    let mut bench = Bench::new();

    bench.trust(&pki);
    assert!(bench.get(&url).is_err());

    let (cert, key) = pki.issue(&["me"]);
    let whole = pem("CERTIFICATE", &cert) + &pem("PRIVATE KEY", &key);
    let encrypted = {
        use pkcs8::PrivateKeyInfoRef;

        let info = PrivateKeyInfoRef::try_from(key.as_slice()).unwrap();

        pem(
            "ENCRYPTED PRIVATE KEY",
            info.encrypt("the passphrase").unwrap().as_bytes(),
        )
    };
    let p12 = {
        use p12_keystore::{Certificate, KeyStore, KeyStoreEntry, PrivateKey, PrivateKeyChain};

        let mut store = KeyStore::new();

        store.add_entry(
            "me",
            KeyStoreEntry::PrivateKeyChain(PrivateKeyChain::new(
                vec![1u8, 2, 3],
                PrivateKey::from_der(&key).unwrap(),
                [Certificate::from_der(&cert).unwrap()],
            )),
        );
        store
            .writer("the passphrase")
            .encryption_iterations(2048)
            .mac_iterations(2048)
            .write()
            .unwrap()
    };
    let config = |file: String, key_file: String| CertificateConfig {
        site: "127.0.0.1".into(),
        file,
        key_file,
    };
    let ways = [
        (config(bench.file("whole.pem", whole), String::new()), false),
        (
            config(
                bench.file("cert.pem", pem("CERTIFICATE", &cert)),
                bench.file("key.pem", encrypted),
            ),
            true,
        ),
        (config(bench.file("me.p12", &p12), String::new()), true),
    ];

    for (one, has_passphrase) in ways {
        bench.config.certificates = vec![one.clone()];
        if has_passphrase {
            let error = bench.get(&url).unwrap_err();

            assert!(error.contains("passphrase"), "{error}");
            keep_passphrase(&bench.vault, &one, "a wrong guess").unwrap();

            let error = check(&bench.vault, &one).unwrap_err();

            assert!(error.detail.contains("passphrase") && !error.detail.contains("wrong guess"), "{error}");
            keep_passphrase(&bench.vault, &one, "the passphrase").unwrap();

            // the passphrase is of a site and of a file
            assert!(check(
                &bench.vault,
                &CertificateConfig {
                    site: "evil.example".into(),
                    ..one.clone()
                }
            )
            .is_err());
        }

        assert!(check(&bench.vault, &one).unwrap().subject.contains("me"));
        assert_eq!(bench.get(&url).unwrap().body, "hello", "{one:?}");
    }

    // that of another site is not given
    bench.config.certificates[0].site = "other.example.com".into();
    assert!(bench.get(&url).is_err());
    assert_eq!(seen.lock().len(), 3);

    // a key of another certificate
    let (other, _) = pki.issue(&["other"]);
    let mixed = pem("CERTIFICATE", &other) + &pem("PRIVATE KEY", &key);
    let error = check(&bench.vault, &config(bench.file("mixed.pem", mixed), String::new()));

    assert!(error.unwrap_err().detail.contains("another certificate"));
}

#[test]
fn a_broken_file_of_certificates_is_told_and_nothing_fails() {
    let pki = Pki::new();
    let bench = Bench::new();
    let (cert, key) = pki.issue(&["me"]);
    let whole = (pem("CERTIFICATE", &cert) + &pem("PRIVATE KEY", &key)).into_bytes();
    let mut dice = crate::live::bench::dice();

    for round in 0..300 {
        let mut bytes = if round % 2 == 0 {
            whole.clone()
        } else {
            cert.to_vec()
        };

        for _ in 0..=dice(6) {
            let at = dice(bytes.len());

            match dice(3) {
                0 => bytes.truncate(at),
                1 => bytes[at] = u8::try_from(dice(256)).unwrap(),
                _ => {
                    bytes.remove(at);
                }
            }
            if bytes.is_empty() {
                bytes.push(0);
            }
        }

        let file = bench.file("broken", &bytes);

        authorities_of(&file, &bench.vault).ok();
        for passphrase in [None, Some("x")] {
            trust::read_identity(
                &CertificateConfig {
                    site: "a".into(),
                    file: file.clone(),
                    key_file: String::new(),
                },
                passphrase,
            )
            .ok();
        }
    }

    let folder = Path::new(&bench.file("x", "")).parent().unwrap().display().to_string();

    assert!(authorities_of(&folder, &bench.vault).is_err());
    assert!(authorities_of(&bench.file("empty", ""), &bench.vault).is_err());
}

#[test]
fn nothing_secret_goes_to_a_site_that_is_not_checked() {
    let pki = Pki::new();
    let (url, seen) = hello(&pki, &["other.example.com"], false);
    let mut bench = Bench::new();
    let port = url.trim_end_matches('/').rsplit(':').next().unwrap().to_string();

    // of another port it is still looked at
    bench.config.insecure_sites = vec!["127.0.0.1:1".into()];
    assert!(bench.get(&url).is_err());

    bench.config.insecure_sites = vec![format!("127.0.0.1:{port}")];

    let answer = bench.get(&url).unwrap();

    assert!(answer.is_insecure);
    // what it gives is not kept, and what there is does not go
    assert!(bench.jar.list().is_empty());
    bench.jar.take(&url.parse().unwrap(), "mine=1; Secure");
    assert!(bench.get(&url).unwrap().cookies_sent.is_empty());
    assert_eq!(seen.lock()[1].header("cookie"), None);

    let count = seen.lock().len();
    let user = || "ana".to_string();
    let refused: Vec<Box<dyn FnOnce(&mut Request)>> = vec![
        Box::new(header("X-Key", "{{secret:TOKEN}}")),
        Box::new(header("Authorization", "Bearer written-as-it-is")),
        Box::new(header("Cookie", "a=b")),
        Box::new(|request| request.body = Some("{{secret:TOKEN}}".into())),
        Box::new(auth(Auth::Bearer { token: "x".into() })),
        Box::new(auth(Auth::Basic { user: user(), password: user() })),
        Box::new(auth(Auth::Digest { user: user(), password: user() })),
    ];

    for change in refused {
        let error = bench.send(&url, change).unwrap_err();

        assert!(error.contains("certificate is not checked"), "{error}");
        assert!(!error.contains(TOKEN));
    }
    // the ones of the address go as a header
    let named = url.replace("https://", "https://ana:written@");

    assert!(bench.get(&named).unwrap_err().contains("certificate is not checked"));
    assert!(bench.send(&format!("{url}?a={{{{secret:TOKEN}}}}"), |_| {}).is_err());
    assert_eq!(seen.lock().len(), count);

    // nor by being led there
    let to = url.clone();
    let (first, _) = site(move |_| reply("307 Temporary Redirect", &[("Location", &to)], ""));
    let answer = bench
        .send(&format!("http://127.0.0.1:{first}/"), |request| {
            request.follow = true;
            header("Authorization", "Bearer {{secret:TOKEN}}")(request);
        })
        .unwrap();
    let last = seen.lock().last().unwrap().clone();

    assert!(answer.is_insecure);
    assert_eq!((last.header("authorization"), last.header("cookie")), (None, None));
}

#[test]
fn a_proxy_takes_what_is_asked_to_the_site_and_reads_nothing_of_it() {
    let pki = Pki::new();
    let (port, seen) = secure_site(pki.server(&["api.example.com"], false), |_| {
        reply("200 OK", &[], "from afar")
    });
    let (by, asked) = proxy(port, "200 Connection established");
    let mut bench = Bench::new();

    bench.trust(&pki);
    bench.config.proxy = ProxyConfig {
        mode: "manual".into(),
        url: format!("http://127.0.0.1:{by}"),
        user: "ana".into(),
        exclusions: vec!["*.direct.invalid".into()],
    };
    super::proxy::keep_password(&bench.vault, &bench.config.proxy, "p@ss: word").unwrap();
    assert!(super::proxy::has_password(&bench.vault, &bench.config.proxy));

    // a name this machine may not know: the proxy looks it up
    let answer = bench
        .send("https://api.example.com/x", header("X-Key", "{{secret:TOKEN}}"))
        .unwrap();

    assert_eq!(answer.body, "from afar");
    assert_eq!(seen.lock()[0].header("x-key"), Some(TOKEN));

    let asks = asked.lock()[0].clone();

    assert!(asks.head.starts_with("CONNECT api.example.com:443 HTTP/1.1"), "{}", asks.head);
    assert_eq!(
        asks.header("proxy-authorization"),
        Some(format!("Basic {}", crate::files::base64(b"ana:p@ss: word")).as_str())
    );
    assert!(!asks.head.contains(TOKEN));

    // this machine is gone to directly, and so is what is left out
    let (here, _) = site(|_| reply("200 OK", &[], "here"));

    assert_eq!(bench.get(&format!("http://127.0.0.1:{here}/")).unwrap().body, "here");
    assert!(bench.get("https://a.direct.invalid/").is_err());
    assert_eq!(asked.lock().len(), 1);

    // the password is of that proxy: another does not get it
    let mut other = bench.config.proxy.clone();

    other.url = "http://evil.example:1".into();
    assert!(!super::proxy::has_password(&bench.vault, &other));

    let (no, _) = proxy(port, "407 Proxy Authentication Required");

    bench.config.proxy.url = format!("http://127.0.0.1:{no}");
    assert!(bench.get("https://api.example.com/").unwrap_err().contains("407"));

    // one that may be anybody is told no password
    bench.config.proxy.url = "https://proxy.example.com".into();
    bench.config.insecure_sites = vec!["proxy.example.com".into()];
    assert!(bench
        .get("https://api.example.com/")
        .unwrap_err()
        .contains("no password is sent to the proxy"));

    bench.config.proxy.url = "ftp://x".into();
    assert!(bench.get("https://api.example.com/").unwrap_err().contains("proxy"));
}

#[test]
fn a_socks_proxy_is_asked_for_the_name_of_the_site() {
    let pki = Pki::new();
    let (port, _) = secure_site(pki.server(&["api.example.com"], false), |_| {
        reply("200 OK", &[], "from afar")
    });
    let (by, asked) = socks(port);
    let mut bench = Bench::new();

    bench.trust(&pki);
    bench.config.proxy = ProxyConfig {
        mode: "manual".into(),
        url: format!("socks5://127.0.0.1:{by}"),
        user: "ana".into(),
        exclusions: Vec::new(),
    };
    super::proxy::keep_password(&bench.vault, &bench.config.proxy, "secret one").unwrap();

    assert_eq!(bench.get("https://api.example.com/").unwrap().body, "from afar");
    assert_eq!(*asked.lock(), ["ana:secret one api.example.com:443"]);
}

#[test]
fn what_stays_open_goes_by_the_same_way() {
    use crate::live::net::{Net, Place};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let pki = Pki::new();
    let (port, _) = secure_site(pki.server(&["api.example.com"], true), |_| {
        reply("200 OK", &[], "from afar")
    });
    let (cert, key) = pki.issue(&["me"]);
    let mut bench = Bench::new();

    bench.trust(&pki);
    bench.config.certificates = vec![CertificateConfig {
        site: "*.example.com:443".into(),
        file: bench.file("me.pem", pem("CERTIFICATE", &cert) + &pem("PRIVATE KEY", &key)),
        key_file: String::new(),
    }];

    let (by, _) = proxy(port, "200 OK");
    let (socks, asked) = socks(port);

    for url in [
        format!("http://127.0.0.1:{by}"),
        format!("socks5://127.0.0.1:{socks}"),
    ] {
        bench.config.proxy = ProxyConfig {
            mode: "manual".into(),
            url,
            user: "ana".into(),
            exclusions: Vec::new(),
        };
        super::proxy::keep_password(&bench.vault, &bench.config.proxy, "secret one").unwrap();

        let place = Place {
            host: "api.example.com".into(),
            port: 443,
            is_tls: true,
            network: bench.way().network,
        };
        let text = crate::live::bench::block(async {
            let mut wire = Net::default().connect(&place, &[]).await.unwrap();
            let mut answer = [0; 64];

            wire.write_all(b"GET / HTTP/1.1\r\n\r\n").await.unwrap();

            let length = wire.read(&mut answer).await.unwrap();

            String::from_utf8_lossy(&answer[..length]).into_owned()
        });

        assert!(text.starts_with("HTTP/1.1 200"), "{text}");
    }
    assert_eq!(asked.lock().len(), 1);

    let (no, _) = proxy(port, "403 Forbidden");

    bench.config.proxy.url = format!("http://127.0.0.1:{no}");

    let place = Place {
        host: "api.example.com".into(),
        port: 443,
        is_tls: true,
        network: bench.way().network,
    };
    let error = crate::live::bench::block(async { Net::default().connect(&place, &[]).await })
        .map(|_| ())
        .unwrap_err();

    assert!(error.contains("403"), "{error}");
}

#[test]
fn cookies_go_and_come_by_each_place_it_is_led_to() {
    let (port, seen) = site(|asked| match asked.path() {
        "/login" => reply(
            "302 Found",
            &[
                ("Set-Cookie", "id=abc; Path=/; HttpOnly"),
                ("Set-Cookie", "deep=1; Path=/in"),
                ("Location", "/in/home"),
            ],
            "",
        ),
        _ => reply("200 OK", &[("Set-Cookie", "id=def; Path=/")], "in"),
    });
    let bench = Bench::new();
    let answer = bench
        .send(&format!("http://127.0.0.1:{port}/login"), |request| {
            request.follow = true;
            header("Cookie", "own=1")(request);
        })
        .unwrap();

    assert_eq!(answer.cookies_sent, ["deep", "id"]);
    {
        let seen = seen.lock();

        assert_eq!(seen[0].header("cookie"), Some("own=1"));
        assert_eq!(seen[1].header("cookie"), Some("own=1; deep=1; id=abc"));
    }

    bench.get(&format!("http://127.0.0.1:{port}/")).unwrap();
    assert_eq!(seen.lock()[2].header("cookie"), Some("id=def"));

    // another host of this machine is another host
    bench.get(&format!("http://localhost:{port}/")).unwrap();
    assert_eq!(seen.lock()[3].header("cookie"), None);
}

#[test]
fn digest_answers_what_the_site_asks_and_goes_nowhere_else() {
    let (other, elsewhere) = site(|_| reply("200 OK", &[], "elsewhere"));
    let to = format!("http://localhost:{other}/");
    let (port, seen) = site(move |asked| {
        let ask = |more: &str| {
            reply(
                "401 Unauthorized",
                &[("WWW-Authenticate", &format!("Digest realm=\"r\", qop=\"auth\", algorithm=SHA-256, nonce=\"n\"{more}"))],
                "who?",
            )
        };

        match (asked.path(), asked.header("authorization")) {
            ("/away", Some(_)) => reply("302 Found", &[("Location", &to)], ""),
            ("/no", _) => ask(""),
            (_, None) => ask(""),
            (_, Some(said)) => reply("200 OK", &[], said),
        }
    });
    let bench = Bench::new();
    let digest = || {
        auth(Auth::Digest {
            user: "ana".into(),
            password: "{{secret:TOKEN}}".into(),
        })
    };
    let answer = bench
        .send(&format!("http://127.0.0.1:{port}/a?b=1"), |request| {
            digest()(request);
            request.method = "POST".into();
            request.body = Some("the body".into());
        })
        .unwrap();

    assert!(answer.body.contains("uri=\"/a?b=1\"") && !answer.body.contains(TOKEN));
    assert!(answer.timings.unwrap().earlier_ms.is_some());
    assert_eq!(seen.lock()[1].body, "the body");

    // one that is not let in is told so, and not asked for ever
    assert_eq!(bench.send(&format!("http://127.0.0.1:{port}/no"), digest()).unwrap().status, 401);
    assert_eq!(seen.lock().len(), 4);

    bench
        .send(&format!("http://127.0.0.1:{port}/away"), |request| {
            digest()(request);
            request.follow = true;
        })
        .unwrap();
    assert_eq!(elsewhere.lock()[0].header("authorization"), None);
}

#[test]
fn who_one_says_one_is_goes_as_each_way_writes_it() {
    let (port, seen) = site(|asked| {
        reply("200 OK", &[], asked.header("authorization").unwrap_or("nobody"))
    });
    let bench = Bench::new();
    let url = format!("http://127.0.0.1:{port}/a%20b?x=1");
    let answer = bench
        .send(&url, auth(Auth::Bearer { token: "{{ secret:TOKEN }}".into() }))
        .unwrap();

    assert_eq!(answer.body, "Bearer [secret:TOKEN]");

    // the encoded one is as secret as what is in it
    let answer = bench
        .send(
            &url,
            auth(Auth::Basic {
                user: "a b".into(),
                password: "{{secret:TOKEN}}".into(),
            }),
        )
        .unwrap();

    assert_eq!(answer.body, "Basic [secret]");
    assert_eq!(
        seen.lock()[1].header("authorization").unwrap(),
        format!("Basic {}", crate::files::base64(format!("a b:{TOKEN}").as_bytes()))
    );

    let key = Auth::Aws {
        access_key: "AKID".into(),
        secret_key: "{{secret:TOKEN}}".into(),
        region: "us-east-1".into(),
        service: "s3".into(),
        session: String::new(),
    };
    let answer = bench
        .send(&url, |request| {
            auth(key)(request);
            header("X-Amz-Date", "written by hand")(request);
        })
        .unwrap();
    let last = seen.lock().last().unwrap().clone();

    assert!(answer.body.starts_with("AWS4-HMAC-SHA256 Credential=AKID/"), "{answer:?}");
    assert!(last.header("x-amz-date").unwrap().ends_with('Z'));
    assert_eq!(last.path(), "/a%20b?x=1");
    assert!(!last.head.contains(TOKEN));

    // twice, nobody knows which: but what is of the file gives way
    let twice = |is_common: bool| {
        bench.send(&url, |request| {
            header("Authorization", "Own")(request);
            auth(Auth::Bearer { token: "x".into() })(request);
            request.is_auth_common = is_common;
        })
    };

    assert!(twice(false).unwrap_err().contains("leave one"));
    assert_eq!(twice(true).unwrap().body, "Own");
    assert!(bench
        .send(&url, auth(Auth::Unknown { text: "magic".into() }))
        .unwrap_err()
        .contains("magic"));
}
