//! Why a connection could not be opened, in the few ways that ask for something different
//! of the person, and how far it went: each engine says it with codes of its own.

use serde::Serialize;

use super::error::DbError;
use super::settings::EngineKind;

/// What has to be looked at for a connection to work.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Cause {
    /// No machine has that name here.
    Host,
    /// The machine is there, and nothing answers in that port.
    Port,
    /// Nobody answered in time.
    Timeout,
    /// The way could not be protected, or it is not known who is at the other side.
    Certificate,
    /// The user or the password are not the ones.
    Login,
    /// The server has no such database.
    Database,
    /// The user is known, and may not come in.
    Permission,
    /// What speaks with the server is not on this machine.
    Driver,
    /// The machine in the middle could not be used.
    Tunnel,
}

/// The steps to be in, in their order.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Server,
    Encryption,
    Credentials,
    Database,
}

impl Cause {
    /// The step that is not taken because of it.
    pub fn stage(self) -> Stage {
        match self {
            Self::Host | Self::Port | Self::Timeout | Self::Driver | Self::Tunnel => Stage::Server,
            Self::Certificate => Stage::Encryption,
            Self::Login => Stage::Credentials,
            Self::Database | Self::Permission => Stage::Database,
        }
    }

    /// Why a server could not be reached, by what the system says.
    pub fn of_io(error: &std::io::Error) -> Option<Self> {
        use std::io::ErrorKind;

        // a name nobody has: the system has no kind for it
        const UNKNOWN: &[i32] = &[11001, 11002, 11004];

        match error.kind() {
            ErrorKind::TimedOut => Some(Self::Timeout),
            ErrorKind::ConnectionRefused | ErrorKind::ConnectionReset => Some(Self::Port),
            ErrorKind::HostUnreachable | ErrorKind::NetworkUnreachable => Some(Self::Host),
            _ if error.raw_os_error().is_some_and(|code| UNKNOWN.contains(&code)) => {
                Some(Self::Host)
            }
            _ => Self::of_words(&error.to_string()),
        }
    }

    /// What a server means with the code of an error.
    fn of_code(engine: EngineKind, code: &str) -> Option<Self> {
        Some(match (engine, code) {
            (EngineKind::Postgres, "28P01" | "28000")
            | (EngineKind::SqlServer, "18456" | "18452" | "18470" | "18486" | "18487" | "18488")
            | (EngineKind::MySql, "1045" | "1698" | "1862")
            | (EngineKind::MongoDb, "AuthenticationFailed" | "18")
            | (EngineKind::Redis, "WRONGPASS" | "NOAUTH")
            | (EngineKind::Iris, "401")
            | (EngineKind::Odbc, "28000") => Self::Login,
            (EngineKind::Postgres, "3D000")
            | (EngineKind::SqlServer, "4060" | "911")
            | (EngineKind::MySql, "1049")
            | (EngineKind::Odbc, "3D000") => Self::Database,
            (EngineKind::Postgres, "42501")
            | (EngineKind::SqlServer, "916" | "18461")
            | (EngineKind::MySql, "1044" | "1130" | "1142")
            | (EngineKind::MongoDb, "Unauthorized" | "13")
            | (EngineKind::Redis, "NOPERM")
            | (EngineKind::Iris, "403")
            | (EngineKind::Sqlite, "23" | "3" | "14") => Self::Permission,
            (EngineKind::Odbc, "IM002" | "IM003" | "IM004") => Self::Driver,
            (EngineKind::Odbc, "HYT00" | "HYT01") => Self::Timeout,
            (EngineKind::Odbc, "08001") => Self::Port,
            _ => return None,
        })
    }

    /// What is meant by what is said, for the drivers that give no code.
    fn of_words(text: &str) -> Option<Self> {
        let text = text.to_lowercase();
        let says = |words: &[&str]| words.iter().any(|word| text.contains(word));

        if says(&["certificate", "unknownissuer", "not speak tls", "not support tls", "tls could"])
        {
            Some(Self::Certificate)
        } else if says(&["authentication fail", "auth error", "login failed", "access denied for"]) {
            Some(Self::Login)
        } else if says(&[
            "no such host",
            "host is known",
            "name or service not known",
            "failed to lookup",
            "nodename nor servname",
            "os error 11001",
            "dns",
        ]) {
            Some(Self::Host)
        } else if says(&["os error 10061", "connection refused", "actively refused"]) {
            Some(Self::Port)
        } else if says(&["timed out", "timeout", "did not answer", "os error 10060"]) {
            Some(Self::Timeout)
        } else {
            None
        }
    }

    /// Why a connection was not opened, by what is known of it.
    pub fn of(engine: EngineKind, error: &DbError) -> Option<Self> {
        error
            .code
            .as_deref()
            .and_then(|code| Self::of_code(engine, code))
            .or_else(|| Self::of_words(&error.message))
    }
}

/// How far a connection that is being opened is. It is told to who tries it, from where
/// each step is taken: nobody else listens.
pub type Progress = std::sync::Arc<dyn Fn(Stage) + Send + Sync>;

tokio::task_local! {
    static PROGRESS: Progress;
}

/// Tells that a step was taken, when somebody listens.
pub(super) fn passed(stage: Stage) {
    let _ = PROGRESS.try_with(|tell| tell(stage));
}

/// Does something with somebody listening to its steps.
pub async fn listening<T>(
    progress: Progress,
    work: impl std::future::Future<Output = T>,
) -> T {
    PROGRESS.scope(progress, work).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_engine_says_it_with_its_own_code() {
        for (engine, code, cause) in [
            (EngineKind::Postgres, "28P01", Cause::Login),
            (EngineKind::Postgres, "3D000", Cause::Database),
            (EngineKind::SqlServer, "18456", Cause::Login),
            (EngineKind::SqlServer, "4060", Cause::Database),
            (EngineKind::SqlServer, "916", Cause::Permission),
            (EngineKind::MySql, "1045", Cause::Login),
            (EngineKind::MySql, "1049", Cause::Database),
            (EngineKind::MongoDb, "AuthenticationFailed", Cause::Login),
            (EngineKind::Redis, "WRONGPASS", Cause::Login),
            (EngineKind::Iris, "403", Cause::Permission),
            (EngineKind::Odbc, "IM002", Cause::Driver),
        ] {
            let error = DbError::connect("no").with_code(code);

            assert_eq!(Cause::of(engine, &error), Some(cause), "{engine:?} {code}");
        }
        // a code means what it means only in its engine
        let other = DbError::connect("no").with_code("1045");

        assert_eq!(Cause::of(EngineKind::Postgres, &other), None);
    }

    #[test]
    fn what_the_system_and_the_drivers_say_is_understood() {
        for (text, cause) in [
            ("TLS could not be begun with db:1: UnknownIssuer", Cause::Certificate),
            ("could not connect to db:1: No such host is known. (os error 11001)", Cause::Host),
            ("could not connect to db:1: refused (os error 10061)", Cause::Port),
            ("the server did not answer in 30 seconds", Cause::Timeout),
        ] {
            assert_eq!(
                Cause::of(EngineKind::Redis, &DbError::connect(text)),
                Some(cause),
                "{text}"
            );
        }
        assert_eq!(
            Cause::of_io(&std::io::Error::from_raw_os_error(if cfg!(windows) {
                10061
            } else if cfg!(target_os = "macos") {
                61
            } else {
                111
            })),
            Some(Cause::Port)
        );
        assert_eq!(Cause::Certificate.stage(), Stage::Encryption);
    }
}
