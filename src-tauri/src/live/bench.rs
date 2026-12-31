//! What the tests of the protocols share: requests written as in a file, what a
//! connection told, and secrets that may go to this machine or not. The servers are of
//! each test, on this machine and on a port that is free.

use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tempfile::TempDir;
use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::rustls::crypto::aws_lc_rs;
use tokio_rustls::rustls::pki_types::PrivatePkcs8KeyDer;
use tokio_rustls::rustls::{ClientConfig, RootCertStore, ServerConfig};
use tokio_rustls::TlsAcceptor;

use super::{Ask, End, LiveEvent, LiveManager, Message, Outgoing, Tell, Way, Whose};
use crate::config::HttpConfig;
use crate::http_run::{self, Call, Session, Step};
use crate::vault::{MemoryStore, Secret, Vault};

/// A secret that may go to this machine.
pub const TOKEN: &str = "tok_9f8e7d6c5b4a";
/// How long anything may take before a test is lost.
const PATIENCE: Duration = Duration::from_secs(20);

pub fn block<T>(work: impl Future<Output = T>) -> T {
    tauri::async_runtime::block_on(async {
        tokio::time::timeout(Duration::from_secs(60), work)
            .await
            .expect("the test takes too long")
    })
}

/// A free port of this machine, and a task for each who comes to it.
pub async fn serve<F>(talk: impl Fn(TcpStream) -> F + Send + 'static) -> u16
where
    F: Future<Output = ()> + Send + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();

    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(talk(stream));
        }
    });

    port
}

/// What a connection told.
#[derive(Clone, Default)]
pub struct Told(Arc<Mutex<Vec<LiveEvent>>>);

impl Told {
    pub fn tell(&self) -> Tell {
        let told = self.0.clone();

        Arc::new(move |events| told.lock().extend(events))
    }

    pub fn events(&self) -> Vec<LiveEvent> {
        self.0.lock().clone()
    }

    /// Waits until something is so of what was told.
    pub async fn until<T>(&self, read: impl Fn(&[LiveEvent]) -> Option<T>) -> T {
        let started = Instant::now();

        loop {
            if let Some(found) = read(&self.0.lock()) {
                return found;
            }
            assert!(started.elapsed() < PATIENCE, "{:#?}", self.events());
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// How it ended, once it does.
    pub async fn end(&self) -> End {
        self.until(|events| match events.last() {
            Some(LiveEvent::Closed(end)) => Some(end.clone()),
            _ => None,
        })
        .await
    }

    pub fn messages(&self) -> Vec<Message> {
        self.events()
            .into_iter()
            .filter_map(|event| match event {
                LiveEvent::Message(message) => Some(message),
                _ => None,
            })
            .collect()
    }

    /// What came, once there is so much of it.
    pub async fn came(&self, count: usize) -> Vec<String> {
        self.until(|events| {
            let came: Vec<String> = events
                .iter()
                .filter_map(|event| match event {
                    LiveEvent::Message(message)
                        if message.way == Way::In && message.kind != super::Kind::Control =>
                    {
                        Some(message.text.clone())
                    }
                    _ => None,
                })
                .collect();

            (came.len() >= count).then_some(came)
        })
        .await
    }
}

pub struct Bench {
    pub dir: TempDir,
    pub manager: Arc<LiveManager>,
    pub vault: Arc<Vault>,
    pub session: Mutex<Session>,
    pub http: HttpConfig,
}

impl Bench {
    pub fn new() -> Self {
        Self::with(LiveManager::default())
    }

    pub fn with(manager: LiveManager) -> Self {
        let dir = TempDir::new().unwrap();
        let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());

        for (name, host, value) in [
            ("TOKEN", "127.0.0.1", TOKEN),
            ("LOCAL", "localhost", "only-for-localhost"),
            ("OTHER", "api.example.com", "other-secret-value"),
        ] {
            let secret = Secret {
                name: name.into(),
                allowed_hosts: vec![host.into()],
                ..Secret::default()
            };

            vault.save(secret, Some(value)).unwrap();
        }

        Self {
            dir,
            manager: Arc::new(manager),
            vault: Arc::new(vault),
            session: Mutex::default(),
            http: HttpConfig::default(),
        }
    }

    /// Reads the last request of a file, after running what it depends on.
    pub fn read(&self, text: &str) -> (Vec<Step>, Option<Ask>) {
        let file = crate::http_file::parse(text);
        let call = Call {
            file: "x.http".into(),
            folder: Some(PathBuf::from(self.dir.path())),
            index: file.requests.len() - 1,
            ..Call::default()
        };

        http_run::prepare_live(
            &file,
            &call,
            &self.http,
            &self.vault,
            &self.session,
            &AtomicBool::new(false),
        )
        .unwrap()
    }

    /// Why a request cannot be opened, before anything is connected to.
    pub fn refused(&self, text: &str) -> String {
        let (steps, ask) = self.read(text);

        assert!(ask.is_none(), "it may be opened: {text}");

        steps.last().unwrap().error.clone().unwrap()
    }

    pub async fn open_as(&self, whose: Whose, text: &str) -> Result<Told, String> {
        let told = Told::default();
        let (steps, ask) = tokio::task::block_in_place(|| self.read(text));
        let ask = ask.ok_or_else(|| format!("{:?}", steps.last().unwrap().error))?;

        self.manager.open(whose, ask, told.tell()).await?;

        Ok(told)
    }

    /// Opens a request as the connection `a` of the tab `pane` of the window `main`.
    pub async fn open(&self, text: &str) -> Result<Told, String> {
        self.open_as(whose("a"), text).await
    }

    pub async fn send(&self, message: Outgoing) -> Result<(), String> {
        self.manager
            .send("main", "a", message)
            .await
            .map_err(String::from)
    }

    pub async fn say(&self, text: &str) -> Result<(), String> {
        self.send(Outgoing {
            text: text.into(),
            ..Outgoing::default()
        })
        .await
    }

    pub fn close(&self) {
        self.manager.close("main", "a");
    }
}

/// Numbers that look like any, the same each time: up to the one given, without it.
pub fn dice() -> impl FnMut(usize) -> usize {
    let mut state = 0x2545_f491_4f6c_dd1d_u64;

    move |limit| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;

        usize::try_from(state % limit as u64).unwrap()
    }
}

pub fn whose(id: &str) -> Whose {
    Whose {
        id: id.into(),
        pane: "pane".into(),
        window: "main".into(),
    }
}

/// A certificate of this machine that nobody signed: who serves with it, and who trusts it.
pub fn tls(speaks: &[&[u8]]) -> (TlsAcceptor, ClientConfig) {
    let made = rcgen::generate_simple_self_signed(vec!["127.0.0.1".to_string()]).unwrap();
    let provider = Arc::new(aws_lc_rs::default_provider());
    let key = PrivatePkcs8KeyDer::from(made.signing_key.serialize_der());
    let mut served = ServerConfig::builder_with_provider(provider.clone())
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![made.cert.der().clone()], key.into())
        .unwrap();
    let mut roots = RootCertStore::empty();

    served.alpn_protocols = speaks.iter().map(|one| one.to_vec()).collect();
    roots.add(made.cert.der().clone()).unwrap();

    let trusting = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();

    (TlsAcceptor::from(Arc::new(served)), trusting)
}

pub fn details(event: &LiveEvent) -> HashMap<String, String> {
    match event {
        LiveEvent::Open { details, .. } => details.iter().cloned().collect(),
        LiveEvent::Message(message) => message.details.iter().cloned().collect(),
        LiveEvent::Closed(end) => end.details.iter().cloned().collect(),
        LiveEvent::Dropped { .. } => HashMap::new(),
    }
}

/// Whether a secret is nowhere in what was told, however it is written.
pub fn assert_clean(told: &Told) {
    let text = serde_json::to_string(&told.events()).unwrap();

    for form in crate::broker::disguises("TOKEN", TOKEN) {
        assert!(!text.contains(&form.0), "{text}");
    }
}
