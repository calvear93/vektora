//! What a connection to a database is: where it goes, how it is spoken with and whether it
//! may write. Its password is not part of it: it is told apart, and never shown.

use std::collections::BTreeMap;
use std::fmt;

use serde::{Deserialize, Serialize};

use super::error::DbError;

/// What a database speaks.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineKind {
    #[default]
    Postgres,
    SqlServer,
    /// MySQL and MariaDB.
    MySql,
    Sqlite,
    MongoDb,
    Redis,
    /// InterSystems IRIS, over its REST API of the source files (Atelier).
    Iris,
    /// Anything with an ODBC driver on this machine. Only on Windows.
    Odbc,
    /// Anything with a JDBC driver, for the engines there is no other way to.
    Jdbc,
}

impl EngineKind {
    /// The port it usually listens on; 0 for what has none.
    pub fn usual_port(self) -> u16 {
        match self {
            Self::Postgres => 5432,
            Self::SqlServer => 1433,
            Self::MySql => 3306,
            Self::MongoDb => 27017,
            Self::Redis => 6379,
            Self::Iris => 52773,
            Self::Sqlite | Self::Odbc | Self::Jdbc => 0,
        }
    }

    /// Whether the session itself refuses to write on a connection that only reads. Where
    /// it does not, only the look at each statement (`risk`) stands in the way.
    pub fn has_read_only_session(self) -> bool {
        matches!(self, Self::Postgres | Self::MySql | Self::Sqlite)
    }
}

/// How the way to a server is protected.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TlsMode {
    /// TLS, with a certificate this machine trusts.
    #[default]
    Verify,
    /// TLS, whoever is at the other side.
    Insecure,
    /// No TLS: what is said can be read on the way.
    Off,
}

/// A connection to a database, as the settings keep it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Connection {
    pub id: String,
    pub name: String,
    pub engine: EngineKind,
    /// Empty for this machine. For MongoDB, several as `one:27017,other:27017`.
    pub host: String,
    /// 0 for the usual one of the engine.
    pub port: u16,
    /// The database it starts in: the namespace of IRIS, the number of Redis.
    pub database: String,
    pub user: String,
    /// What only some engines know: `authSource`, `replicaSet`, `srv`, `mechanism` and
    /// `direct` for MongoDB, `instance` for SQL Server, `schema` for PostgreSQL.
    pub options: BTreeMap<String, String>,
    pub tls: TlsMode,
    /// Whether nothing may be written through it. So it is, unless the person says other.
    pub read_only: bool,
    /// The file of SQLite; `:memory:` for one that is gone when it closes.
    pub file: String,
    /// The connection string of ODBC, or the name of a data source. With no password.
    pub odbc: String,
    /// `native` or `jdbc`: what it goes by, for the engines that have both. Empty for what
    /// the settings say.
    pub driver: String,
    /// The jar of its driver, or the version of it; empty for the one of the settings.
    pub jdbc_from: String,
    /// What its driver is told besides, as `name=value` in a line each. With no password.
    pub jdbc_properties: String,
    /// The driver of an engine that only goes by JDBC, and its address. With no password.
    pub jdbc_driver: String,
    pub jdbc_url: String,
    /// What goes before `/api/atelier` in the address of IRIS, as `/my-instance`.
    pub url_prefix: String,
    /// The certificate of who signs the one of the server, when this machine does not know
    /// them: a file, as PEM.
    pub ca_file: String,
    /// Who this machine says it is: its certificate and its key, as PEM.
    pub client_cert: String,
    pub client_key: String,
    /// The name the certificate of the server has, when it is not the one of the host.
    pub tls_name: String,
    /// The machine the way goes by, as `ssh` knows it; empty to go straight.
    pub ssh_host: String,
    /// The port of this machine the tunnel takes; 0 for any.
    pub ssh_port: u16,
    /// What is run as soon as it is open.
    pub init_sql: String,
    /// How long it is waited for, in seconds, and how many minutes it stays with nobody
    /// using it; 0 for what the settings say.
    pub connect_seconds: u32,
    pub idle_minutes: u32,
    /// How long a statement may take, in seconds: 0 for what the settings say, and less
    /// for as long as it needs.
    pub statement_seconds: i32,
    /// The port of this machine that leads to the server, while its tunnel is open.
    #[serde(skip)]
    pub by_port: Option<u16>,
}

impl Default for Connection {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            engine: EngineKind::default(),
            host: String::new(),
            port: 0,
            database: String::new(),
            user: String::new(),
            options: BTreeMap::new(),
            tls: TlsMode::default(),
            read_only: true,
            file: String::new(),
            odbc: String::new(),
            driver: String::new(),
            jdbc_from: String::new(),
            jdbc_properties: String::new(),
            jdbc_driver: String::new(),
            jdbc_url: String::new(),
            url_prefix: String::new(),
            ca_file: String::new(),
            client_cert: String::new(),
            client_key: String::new(),
            tls_name: String::new(),
            ssh_host: String::new(),
            ssh_port: 0,
            init_sql: String::new(),
            connect_seconds: 0,
            idle_minutes: 0,
            statement_seconds: 0,
            by_port: None,
        }
    }
}

impl fmt::Debug for Connection {
    /// Says nothing of what may hold a password when it was written where it should not.
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Connection")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("engine", &self.engine)
            .field("tls", &self.tls)
            .field("read_only", &self.read_only)
            .finish_non_exhaustive()
    }
}

impl Connection {
    /// The host it goes to.
    pub fn host(&self) -> &str {
        match self.host.trim() {
            "" => "localhost",
            host => host.trim_matches(['[', ']']),
        }
    }

    /// The port it goes to.
    pub fn port(&self) -> u16 {
        match self.port {
            // its drivers go to its superserver, and this app to its web
            0 if self.engine == EngineKind::Iris && self.driver == "jdbc" => 1972,
            0 => self.engine.usual_port(),
            port => port,
        }
    }

    /// Where to go to reach it: the server itself, or the end of its tunnel on this machine.
    pub fn way(&self) -> (&str, u16) {
        match self.by_port {
            Some(port) => ("127.0.0.1", port),
            None => (self.host(), self.port()),
        }
    }

    /// Whether it goes by another machine. What is on this one, or has a way of its own,
    /// does not.
    pub fn has_tunnel(&self) -> bool {
        !self.ssh_host.trim().is_empty()
            && !matches!(
                self.engine,
                EngineKind::Sqlite | EngineKind::Odbc | EngineKind::Jdbc
            )
    }

    /// The name its certificate has to have.
    pub fn tls_name(&self) -> &str {
        match self.tls_name.trim() {
            "" => self.host(),
            name => name,
        }
    }

    /// An option that is written; nothing for an empty one.
    pub fn option(&self, name: &str) -> Option<&str> {
        self.options
            .get(name)
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
    }

    /// Whether an option is on.
    pub fn is_on(&self, name: &str) -> bool {
        self.option(name)
            .is_some_and(|value| matches!(value, "true" | "1" | "yes" | "on"))
    }

    /// Says what of it cannot be used, before anything is asked to anybody.
    pub fn check(&self) -> Result<(), DbError> {
        let bad = |text: &str| Err(DbError::settings(text));

        if self.host.contains(['@', '/', '?', '#', '\\'])
            || self.host.chars().any(char::is_whitespace)
        {
            return bad("the host is only a name or an address: the rest goes in its own place");
        }
        if self.url_prefix.contains(['?', '#', '@', '\\'])
            || self.url_prefix.chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return bad("the prefix is only the beginning of a path, as /my-instance");
        }

        if self.ssh_host.trim().starts_with('-')
            || self.ssh_host.trim().chars().any(|c| c.is_whitespace() || c.is_control())
        {
            return bad("the machine of the tunnel is only a name of ssh, or user@machine");
        }
        if self.client_cert.trim().is_empty() != self.client_key.trim().is_empty()
            && self.engine != EngineKind::MongoDb
        {
            return bad("a certificate of a client goes with its key: write both files");
        }
        if self.has_tunnel() && self.engine == EngineKind::MongoDb {
            if self.is_on("srv") || self.host.contains(',') {
                return bad("a tunnel leads to one server: write one, with no SRV");
            }
            // its driver looks for the name of where it goes, which is this machine
            if self.tls == TlsMode::Verify {
                return bad(
                    "MongoDB cannot check a certificate through a tunnel: the tunnel is already \
                     encrypted, so choose to encrypt without checking",
                );
            }
        }

        match self.engine {
            EngineKind::Sqlite if self.file.trim().is_empty() => bad("say which file to open"),
            EngineKind::Odbc if self.odbc.trim().is_empty() => {
                bad("say the data source, or the connection string")
            }
            EngineKind::Odbc if has_password(&self.odbc) => {
                bad("the connection string has a password: write it apart, where it is kept safe")
            }
            EngineKind::Jdbc if !self.jdbc_url.trim().starts_with("jdbc:") => {
                bad("say the address of the driver, that begins with jdbc:")
            }
            EngineKind::Jdbc if self.jdbc_driver.trim().is_empty() => {
                bad("say which driver it goes by")
            }
            EngineKind::Jdbc if has_password_in_address(&self.jdbc_url) => {
                bad("the address has a password: write it apart, where it is kept safe")
            }
            _ if has_password(&self.jdbc_properties.replace('\n', ";")) => {
                bad("the properties have a password: write it apart, where it is kept safe")
            }
            EngineKind::Iris if self.database.trim().is_empty() => bad("say the namespace"),
            _ => Ok(()),
        }
    }
}

/// Whether a connection string of ODBC says a password.
fn has_password(text: &str) -> bool {
    text.split(';').any(|part| {
        part.split_once('=').is_some_and(|(name, value)| {
            let name: String = name
                .chars()
                .filter(char::is_ascii_alphanumeric)
                .map(|letter| letter.to_ascii_lowercase())
                .collect();

            !value.trim().is_empty()
                && ["pwd", "password", "passwd", "passphrase", "token", "secret", "apikey"]
                    .iter()
                    .any(|known| name.ends_with(known))
        })
    })
}

/// Whether the address of a JDBC driver says a password: before its machine
/// (`ana:word@db`, `scott/tiger@db`), or among its options.
fn has_password_in_address(address: &str) -> bool {
    let before = match address.split_once("//") {
        Some((_, rest)) => rest.split(['/', '?', ';']).next().unwrap_or_default(),
        None => address.splitn(4, ':').nth(3).unwrap_or_default(),
    };
    let is_said = |text: &str| {
        text.rsplit_once('@')
            .is_some_and(|(who, _)| who.contains([':', '/']))
    };

    is_said(before)
        // as Oracle has it: `jdbc:oracle:thin:scott/tiger@//db`
        || is_said(address.splitn(4, ':').nth(3).unwrap_or_default().split("//").next().unwrap_or_default())
        || has_password(&address.replace(['?', '&', ',', ':'], ";"))
}

/// The password of a connection. It is not written anywhere, however it is asked.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct Password(String);

impl Password {
    /// Keeps a password.
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    /// The password itself, for who opens the connection.
    pub(super) fn reveal(&self) -> &str {
        &self.0
    }

    /// Whether there is none.
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl fmt::Debug for Password {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Password")
    }
}

/// What must not be in anything that is told: the password, in every way it may be written,
/// and the connection string.
#[derive(Clone, Default)]
pub struct Hidden(Vec<(String, String)>);

impl fmt::Debug for Hidden {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Hidden")
    }
}

impl Hidden {
    /// What is hidden of a connection.
    pub fn of(connection: &Connection, password: &Password) -> Self {
        use base64::Engine;

        const LABEL: &str = "[password]";

        let mut hidden = Vec::new();
        let password = password.reveal();
        let encode = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);

        if !password.is_empty() {
            let encoded: String =
                url::form_urlencoded::byte_serialize(password.as_bytes()).collect();

            for form in [
                password.to_string(),
                encoded.replace('+', "%20"),
                encoded,
                password.replace('}', "}}"),
                encode(password.as_bytes()),
                encode(format!("{}:{password}", connection.user).as_bytes()),
                // as a text written in a program
                format!("{password:?}").trim_matches('"').to_string(),
            ] {
                hidden.push((form, LABEL.to_string()));
            }
        }
        if connection.odbc.contains('=') {
            hidden.push((connection.odbc.clone(), "[connection string]".into()));
        }
        crate::broker::longest_first(&mut hidden);

        Self(hidden)
    }

    /// A text with nothing hidden in it.
    pub fn clean(&self, text: &str) -> String {
        let (long, short): (Vec<_>, Vec<_>) =
            self.0.iter().cloned().partition(|(form, _)| form.chars().count() >= 4);
        let mut text = crate::broker::redact(text, &long).0;

        // a very short one is in any text: it is taken out where it stands alone, for the
        // holes it would leave not to tell it
        for (form, label) in &short {
            text = replace_alone(&text, form, label);
        }

        text
    }
}

/// Replaces a text where no letter or digit is next to it.
fn replace_alone(text: &str, form: &str, label: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut from = 0;

    for (at, _) in text.match_indices(form) {
        let is_alone = !text[..at].ends_with(char::is_alphanumeric)
            && !text[at + form.len()..].starts_with(char::is_alphanumeric);

        if is_alone && at >= from {
            out.push_str(&text[from..at]);
            out.push_str(label);
            from = at + form.len();
        }
    }
    out.push_str(&text[from..]);

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_connection_only_reads_unless_it_says_other() {
        let read: Connection = serde_json::from_str(r#"{"engine":"mysql","host":"db"}"#).unwrap();

        assert!(read.read_only);
        assert_eq!(read.tls, TlsMode::Verify);
        assert_eq!(read.port(), 3306);

        let text = serde_json::to_string(&read).unwrap();

        assert!(text.contains(r#""readOnly":true"#), "{text}");
        assert_eq!(serde_json::from_str::<Connection>(&text).unwrap(), read);
    }

    #[test]
    fn what_cannot_be_used_is_told_before_connecting() {
        let check = |json: &str| serde_json::from_str::<Connection>(json).unwrap().check();

        assert!(check(r#"{"host":"db.example.com"}"#).is_ok());
        for bad in [
            r#"{"host":"me:secret@db"}"#,
            r#"{"engine":"sqlite"}"#,
            r#"{"engine":"iris","host":"x"}"#,
            r#"{"engine":"iris","database":"USER","urlPrefix":"/a?b"}"#,
            r#"{"engine":"odbc"}"#,
            r#"{"engine":"odbc","odbc":"Driver={X};PWD=secret"}"#,
            r#"{"engine":"odbc","odbc":"Driver={X}; Password = secret"}"#,
            r#"{"engine":"odbc","odbc":"DSN=x;PRIV_KEY_FILE_PWD=secret"}"#,
            r#"{"engine":"odbc","odbc":"DSN=x;ClientSecret=secret"}"#,
            r#"{"engine":"odbc","odbc":"DSN=x;Auth_Client_Secret=secret"}"#,
            r#"{"engine":"odbc","odbc":"DSN=x;RefreshToken=secret"}"#,
            r#"{"engine":"odbc","odbc":"DSN=x;Api Key=secret"}"#,
        ] {
            let error = check(bad).unwrap_err().to_string();

            assert!(!error.contains("secret"), "{error}");
        }
        assert!(check(r#"{"engine":"odbc","odbc":"DSN=x;PWD="}"#).is_ok());
    }

    #[test]
    fn a_password_is_in_no_text() {
        let password = Password::new("p@ss w}rd");
        let connection = Connection {
            engine: EngineKind::Odbc,
            user: "me".into(),
            odbc: "Driver={X};Server=hidden-host".into(),
            ..Connection::default()
        };
        let hidden = Hidden::of(&connection, &password);

        for text in [
            format!("{password:?}"),
            format!("{connection:?}"),
            format!("{hidden:?}"),
            hidden.clean("no user me with p@ss w}rd"),
            hidden.clean("PWD={p@ss w}}rd}"),
            hidden.clean("mongodb://me:p%40ss%20w%7Drd@host and p%40ss+w%7Drd"),
            hidden.clean("Basic bWU6cEBzcyB3fXJk"),
            hidden.clean("failed: Driver={X};Server=hidden-host;UID=me"),
        ] {
            for bad in ["p@ss", "w}rd", "w}}rd", "p%40ss", "bWU6cEBz", "hidden-host"] {
                assert!(!text.contains(bad), "{text}");
            }
        }
    }

    #[test]
    fn a_short_password_is_not_told_by_its_holes() {
        let hidden = Hidden::of(&Connection::default(), &Password::new("1"));

        assert_eq!(
            hidden.clean("no answer from 127.0.0.12; the password is '1'"),
            "no answer from 127.0.0.12; the password is '[password]'"
        );
    }

    #[test]
    fn a_password_is_not_left_in_what_is_told_to_a_driver() {
        let check = |url: &str, properties: &str| {
            Connection {
                engine: EngineKind::Jdbc,
                jdbc_driver: "one".into(),
                jdbc_url: url.into(),
                jdbc_properties: properties.into(),
                ..Connection::default()
            }
            .check()
            .is_ok()
        };

        for good in [
            "jdbc:oracle:thin:@//db:1521/shop",
            "jdbc:oracle:thin:@db:1521:shop",
            "jdbc:db2://db:50000/shop",
            "jdbc:snowflake://a.test/?db=shop&warehouse=x",
            "jdbc:h2:tcp://db:9092/~/shop",
            "jdbc:mysql://ana@db/shop",
        ] {
            assert!(check(good, "a=b\nc=d"), "{good}");
        }
        for bad in [
            "postgres://db/shop",
            "jdbc:mysql://ana:word@db/shop",
            "jdbc:oracle:thin:scott/tiger@//db:1521/shop",
            "jdbc:oracle:thin:scott/tiger@db:1521:shop",
            "jdbc:db2://db:50000/shop:user=ana;password=x;",
            "jdbc:snowflake://a.test/?user=ana&password=x",
        ] {
            assert!(!check(bad, ""), "{bad}");
        }
        assert!(!check("jdbc:db2://db/shop", "a=b\npassword=x"));
    }
}
