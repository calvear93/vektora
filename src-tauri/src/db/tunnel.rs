//! The way to a server by another machine: the `ssh` of the system opens it, with the
//! settings and the keys the person already has. This program reads none of them, and asks
//! for no password: what needs one has to be set up in `ssh`.

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use parking_lot::Mutex;

use super::cause::Cause;
use super::error::DbError;
use super::settings::Connection;

/// The most that is kept of what `ssh` says.
const SAID: usize = 2000;

/// What `ssh` says once it is in and the local port is its own. That something answers in the
/// port proves nothing: another program may be there, and it would be given the password.
const READY: &str = "debug1: Entering interactive session";

/// The tunnels whose port the person chose: the sessions of a connection go by the same one,
/// as two cannot listen in it.
static SHARED: tokio::sync::Mutex<Vec<(Way, Weak<Tunnel>)>> = tokio::sync::Mutex::const_new(Vec::new());

/// Where a tunnel goes: the machine, the server behind it, and the local port.
#[derive(Clone, PartialEq, Eq)]
struct Way {
    by: String,
    host: String,
    port: u16,
    local: u16,
}

/// A tunnel that is open: it closes when the last one that goes by it lets it go.
pub(super) struct Tunnel {
    child: Mutex<Child>,
    /// Where it listens on this machine.
    pub port: u16,
}

impl Tunnel {
    fn is_open(&self) -> bool {
        matches!(self.child.lock().try_wait(), Ok(None))
    }
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        let child = self.child.get_mut();
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// What `ssh` is told, to take a local port to the server of a connection.
fn words(connection: &Connection, port: u16, wait: Duration) -> Vec<String> {
    let host = connection.host();
    // an address of IPv6 has its own colons
    let host = if host.contains(':') {
        format!("[{host}]")
    } else {
        host.to_string()
    };

    [
        // it tells when it is ready
        "-v",
        "-N",
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "ExitOnForwardFailure=yes",
        // of its own: one that is shared would listen for it, and outlive it
        "-o",
        "ControlPath=none",
        "-o",
        "ServerAliveInterval=30",
        "-o",
    ]
    .map(String::from)
    .into_iter()
    .chain([
        format!("ConnectTimeout={}", wait.as_secs().max(1)),
        "-L".into(),
        format!("127.0.0.1:{port}:{host}:{}", connection.port()),
        "--".into(),
        connection.ssh_host.trim().to_string(),
    ])
    .collect()
}

fn failed(connection: &Connection, said: &str) -> DbError {
    let said = said.trim();

    DbError::connect(format!(
        "the tunnel by {} could not be opened{}{said}",
        connection.ssh_host.trim(),
        if said.is_empty() { "" } else { ": " }
    ))
    .with_cause(Some(Cause::Tunnel))
}

/// A port of this machine nobody uses.
fn free_port() -> std::io::Result<u16> {
    Ok(std::net::TcpListener::bind(("127.0.0.1", 0))?
        .local_addr()?
        .port())
}

/// Opens the tunnel of a connection, and waits until something can go through it.
pub(super) async fn open(connection: &Connection, wait: Duration) -> Result<Arc<Tunnel>, DbError> {
    if connection.ssh_port == 0 {
        let port = free_port().map_err(|error| failed(connection, &error.to_string()))?;

        return start(ssh(connection, port, wait), connection, port, wait)
            .await
            .map(Arc::new);
    }

    let way = Way {
        by: connection.ssh_host.trim().to_string(),
        host: connection.host().to_string(),
        port: connection.port(),
        local: connection.ssh_port,
    };
    // held while it opens: the one that comes at the same time goes by it as well
    let mut shared = SHARED.lock().await;

    shared.retain(|(_, tunnel)| tunnel.strong_count() > 0);
    if let Some(tunnel) = shared
        .iter()
        .find(|(one, _)| *one == way)
        .and_then(|(_, tunnel)| tunnel.upgrade())
        .filter(|tunnel| tunnel.is_open())
    {
        return Ok(tunnel);
    }

    let tunnel = start(
        ssh(connection, way.local, wait),
        connection,
        way.local,
        wait,
    )
    .await
    .map(Arc::new)?;

    shared.push((way, Arc::downgrade(&tunnel)));

    Ok(tunnel)
}

/// The program that opens the tunnel.
fn ssh(connection: &Connection, port: u16, wait: Duration) -> Command {
    let mut command = Command::new("ssh");

    command.args(words(connection, port, wait));

    command
}

/// Starts it, and waits until it says that the port is its own.
async fn start(
    mut command: Command,
    connection: &Connection,
    port: u16,
    wait: Duration,
) -> Result<Tunnel, DbError> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        // with no window of its own
        command.creation_flags(0x0800_0000);
    }

    let mut child = command.spawn().map_err(|error| {
        failed(
            connection,
            &if error.kind() == std::io::ErrorKind::NotFound {
                "there is no ssh on this machine".to_string()
            } else {
                error.to_string()
            },
        )
    })?;
    let words = child.stderr.take();
    let tunnel = Tunnel {
        child: Mutex::new(child),
        port,
    };
    let said = Arc::new(Mutex::new(String::new()));
    let is_ready = Arc::new(AtomicBool::new(false));

    // it is read all along: a program whose words nobody takes stops
    if let Some(words) = words {
        let said = said.clone();
        let is_ready = is_ready.clone();

        std::thread::spawn(move || {
            let mut words = BufReader::new(words);
            let mut line = Vec::new();

            while let Ok(1..) = words.read_until(b'\n', &mut line) {
                let text = String::from_utf8_lossy(&line);

                if text.starts_with(READY) {
                    is_ready.store(true, Ordering::Release);
                }

                let mut said = said.lock();

                // only what is for the person
                if is_for_person(&text) && said.len() < SAID {
                    said.push_str(&text);
                }
                drop(said);
                line.clear();
            }
        });
    }

    let begun = Instant::now();

    loop {
        if !tunnel.is_open() {
            // its last words may still be on their way
            tokio::time::sleep(Duration::from_millis(50)).await;

            return Err(failed(connection, &said.lock().clone()));
        }
        if is_ready.load(Ordering::Acquire) {
            return Ok(tunnel);
        }
        if begun.elapsed() > wait {
            return Err(failed(connection, "nobody answered in time"));
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
}

/// Whether a line of `ssh` is a reason, and not a step it tells because it was asked to.
fn is_for_person(line: &str) -> bool {
    !["debug1:", "OpenSSH_", "Authenticated to ", "Transferred: ", "Bytes per second: "]
        .iter()
        .any(|begins| line.starts_with(begins))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ssh_is_told_where_to_go_and_never_asks() {
        let connection = Connection {
            host: "::1".into(),
            ssh_host: " bastion ".into(),
            ..Connection::default()
        };
        let told = words(&connection, 4000, Duration::from_secs(9)).join(" ");

        assert!(told.contains("BatchMode=yes"), "{told}");
        assert!(told.contains("ConnectTimeout=9"), "{told}");
        assert!(told.ends_with("-L 127.0.0.1:4000:[::1]:5432 -- bastion"), "{told}");
    }

    /// A program that says something and stays for some seconds, in the place of `ssh`.
    #[cfg(windows)]
    fn says(words: &str) -> Command {
        let mut command = Command::new("cmd");

        command.args(["/d", "/c"]).arg(format!(
            "echo {words} 1>&2& ping -n 4 127.0.0.1 >nul"
        ));

        command
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_port_that_answers_is_not_a_tunnel() {
        // another program is in the port, and `ssh` has not said that it is its own
        let other = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = other.local_addr().unwrap().port();
        let opened = start(
            says("debug1: Connecting to bastion"),
            &Connection::default(),
            port,
            Duration::from_millis(700),
        )
        .await;

        assert!(opened.is_err());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn it_is_open_when_ssh_says_so() {
        let tunnel = start(
            says("debug1: Entering interactive session."),
            &Connection::default(),
            4000,
            Duration::from_secs(10),
        )
        .await
        .unwrap();

        assert!(tunnel.is_open());
    }

    #[test]
    fn a_reason_is_told_without_the_steps() {
        assert!(is_for_person("bind [127.0.0.1]:4000: Address already in use"));
        assert!(is_for_person("ana@bastion: Permission denied (publickey)."));
        assert!(!is_for_person("debug1: Reading configuration data"));
        assert!(!is_for_person("OpenSSH_10.6p2, OpenSSL 4.1.0"));
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn the_sessions_of_a_connection_share_a_port_that_is_chosen() {
        let connection = Connection {
            host: "db".into(),
            port: 5432,
            ssh_host: "shared-bastion".into(),
            ssh_port: 4001,
            ..Connection::default()
        };
        let first = Arc::new(
            start(
                says("debug1: Entering interactive session."),
                &connection,
                4001,
                Duration::from_secs(10),
            )
            .await
            .unwrap(),
        );
        let way = Way {
            by: "shared-bastion".into(),
            host: "db".into(),
            port: 5432,
            local: 4001,
        };

        SHARED.lock().await.push((way, Arc::downgrade(&first)));

        let second = open(&connection, Duration::from_secs(1)).await.unwrap();

        assert!(Arc::ptr_eq(&first, &second));
    }
}
