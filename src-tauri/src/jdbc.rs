//! The JDBC drivers of this machine, and the Java they need: which one each engine uses,
//! where they come from and whether they may run. A jar is a program, that is given
//! passwords: none runs that was not downloaded and checked by this app, or that a person
//! did not say yes to; and one that changed is asked about again.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::Digest as _;
use tauri::ipc::Channel;
use tauri::State;
use url::Url;

use crate::config::{JdbcConfig, JdbcDriver, JdbcSource};
use crate::databases::DbResult;
use crate::db::jdbc::Launch;
use crate::db::{Cause, Connection, DbError, EngineKind};
use crate::http_net::wire::{Clock, Names, Wire};
use crate::http_net::Network;
use crate::vault::Vault;
use crate::AppState;

/// The program that speaks with the drivers.
const BRIDGE: &[u8] = include_bytes!("../jdbc/bridge.jar");
/// What the passwords of the sources are kept as, in the store of the system.
const KIND: &str = "jdbc-source";
/// The most that is read of a list of versions, and of a file.
const MAX_LIST: u64 = 8 * 1024 * 1024;
const MAX_FILE: u64 = 1024 * 1024 * 1024;
/// How many times an address may send to another.
const MAX_HOPS: usize = 5;
/// Where Java is asked for, when a person asks for one only for this app.
const JAVA: &str = "https://api.adoptium.net/v3/assets/latest/21/hotspot";

/// A driver that is known: where it is, by its name in a repository of Maven.
struct Known {
    id: &'static str,
    name: &'static str,
    artifact: &'static str,
    /// The versions from here on are of another count, older than they look.
    below: u32,
    /// How its address begins, for the engines that only go this way.
    address: &'static str,
}

const KNOWN: &[Known] = &[
    Known {
        id: "postgres",
        name: "PostgreSQL",
        artifact: "org.postgresql:postgresql",
        below: u32::MAX,
        address: "",
    },
    Known {
        id: "sqlserver",
        name: "SQL Server",
        artifact: "com.microsoft.sqlserver:mssql-jdbc",
        below: u32::MAX,
        address: "",
    },
    Known {
        id: "mysql",
        name: "MySQL / MariaDB",
        artifact: "com.mysql:mysql-connector-j",
        below: u32::MAX,
        address: "",
    },
    Known {
        id: "iris",
        name: "InterSystems IRIS",
        artifact: "com.intersystems:intersystems-jdbc",
        below: 2000,
        address: "",
    },
    Known {
        id: "oracle",
        name: "Oracle",
        artifact: "com.oracle.database.jdbc:ojdbc8",
        below: u32::MAX,
        address: "jdbc:oracle:thin:@//server:1521/service",
    },
    Known {
        id: "db2",
        name: "IBM DB2",
        artifact: "com.ibm.db2:jcc",
        below: u32::MAX,
        address: "jdbc:db2://server:50000/database",
    },
    Known {
        id: "snowflake",
        name: "Snowflake",
        artifact: "net.snowflake:snowflake-jdbc",
        below: u32::MAX,
        address: "jdbc:snowflake://account.snowflakecomputing.com/?db=database",
    },
    Known {
        id: "mariadb",
        name: "MariaDB",
        artifact: "org.mariadb.jdbc:mariadb-java-client",
        below: u32::MAX,
        address: "jdbc:mariadb://server:3306/database",
    },
    Known {
        id: "h2",
        name: "H2",
        artifact: "com.h2database:h2",
        below: u32::MAX,
        address: "jdbc:h2:tcp://server:9092/database",
    },
];

/// The driver an engine has of its own, by its id.
fn id_of(connection: &Connection) -> &str {
    match connection.engine {
        EngineKind::Postgres => "postgres",
        EngineKind::SqlServer => "sqlserver",
        EngineKind::MySql => "mysql",
        EngineKind::Iris => "iris",
        _ => connection.jdbc_driver.trim(),
    }
}

/// How a driver is on this machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Standing {
    /// It was downloaded and checked, or said yes to.
    Ready,
    /// It is not here.
    Missing,
    /// It is here, and nobody said it may run, or it is another than the one that could.
    Unknown,
}

/// A driver, with what the settings say of it and what there is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverInfo {
    pub id: String,
    pub name: String,
    pub artifact: String,
    /// How its address begins; empty for the engines that have a form.
    pub address: String,
    /// The version that is used, and the ones that are here, the newest first.
    pub version: String,
    pub here: Vec<String>,
    /// The jar that is used; empty for none.
    pub jar: String,
    /// Whether the jar is one of the person.
    pub is_own: bool,
    pub standing: Standing,
}

/// The Java that is used.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Java {
    pub path: PathBuf,
    pub version: String,
    /// Whether it is the one that was downloaded for this app.
    pub is_own: bool,
}

/// All there is to connect by JDBC.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JdbcState {
    pub drivers: Vec<DriverInfo>,
    pub java: Option<Java>,
    /// The sources that have a password.
    pub with_password: Vec<String>,
}

/// How far a download is, in bytes.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    done: u64,
    total: u64,
}

fn folder() -> PathBuf {
    crate::config::data_dir().join("jdbc")
}

fn failed(what: &str, error: impl std::fmt::Display) -> DbError {
    DbError::settings(format!("{what}: {error}"))
}

fn sha256(bytes: &[u8]) -> String {
    hex(&sha2::Sha256::digest(bytes))
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;

    bytes.iter().fold(String::new(), |mut out, byte| {
        let _ = write!(out, "{byte:02x}");

        out
    })
}

fn sha256_of(file: &Path) -> std::io::Result<String> {
    let mut from = std::fs::File::open(file)?;
    let mut sum = sha2::Sha256::new();
    let mut part = vec![0; 64 * 1024];

    loop {
        match from.read(&mut part)? {
            0 => break,
            size => sum.update(&part[..size]),
        }
    }

    Ok(hex(&sum.finalize()))
}

/// Writes a file whole, or leaves the one there was.
fn write_whole(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder)?;
    }

    let mut beside = tempfile::NamedTempFile::new_in(file.parent().unwrap_or(Path::new(".")))?;

    beside.write_all(bytes)?;
    beside.persist(file).map_err(|error| error.error)?;

    Ok(())
}

/// The jars that may run, by their contents.
struct Trusted(PathBuf);

impl Trusted {
    fn of(folder: &Path) -> Self {
        Self(folder.join("trusted.json"))
    }

    fn read(&self) -> BTreeMap<String, String> {
        std::fs::read_to_string(&self.0)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    fn has(&self, jar: &Path) -> std::io::Result<bool> {
        Ok(self.read().contains_key(&sha256_of(jar)?))
    }

    fn add(&self, jar: &Path) -> std::io::Result<()> {
        let mut all = self.read();

        all.insert(sha256_of(jar)?, jar.display().to_string());

        write_whole(&self.0, &serde_json::to_vec_pretty(&all)?)
    }
}

/// The parts of the name of something in a repository, when they can be a part of a path.
fn coordinates(artifact: &str) -> Option<(Vec<&str>, &str)> {
    let is_plain = |part: &str| {
        !part.is_empty()
            && part != ".."
            && part
                .chars()
                .all(|letter| letter.is_ascii_alphanumeric() || "-_".contains(letter))
    };
    let (group, name) = artifact.trim().split_once(':')?;
    let group: Vec<_> = group.split('.').collect();

    (group.iter().all(|part| is_plain(part))
        && name.split('.').all(is_plain))
    .then_some((group, name))
}

fn is_version(version: &str) -> bool {
    !version.is_empty()
        && !version.contains("..")
        && version
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || "-_.+".contains(letter))
}

/// The numbers a version begins with, to put them in order.
fn numbers(version: &str) -> Vec<u32> {
    version
        .split(['.', '-', '_'])
        .map_while(|part| part.parse().ok())
        .collect()
}

/// Whether a version is one to work with, and not one to try.
fn is_finished(version: &str) -> bool {
    let version = version.to_ascii_lowercase();

    !["alpha", "beta", "rc", "preview", "snapshot", "special", "-m", "pre", "dev", "-ea"]
        .iter()
        .any(|word| version.contains(word))
}

/// The versions of a list of a repository that can be used, the newest first. The ones of
/// SQL Server are made for a Java each.
fn versions_in(list: &str, below: u32, java: u32) -> Vec<String> {
    let mut versions: Vec<_> = list
        .split("<version>")
        .skip(1)
        .filter_map(|rest| rest.split("</version>").next())
        .map(str::trim)
        .filter(|version| is_version(version) && is_finished(version))
        .filter(|version| numbers(version).first().is_none_or(|first| *first < below))
        .filter(|version| {
            version
                .rsplit_once(".jre")
                .and_then(|(_, asked)| asked.parse::<u32>().ok())
                .is_none_or(|asked| if java >= 11 { asked == 11 } else { asked == 8 })
        })
        .map(String::from)
        .collect();

    versions.sort_by_key(|version| std::cmp::Reverse(numbers(version)));
    versions.dedup();

    versions
}

/// The driver of an id: the one of the settings over the one that is known.
fn driver(config: &JdbcConfig, id: &str) -> Option<(JdbcDriver, &'static str, u32)> {
    let own = config.drivers.get(id).cloned();
    let known = KNOWN.iter().find(|known| known.id == id);

    match (own, known) {
        (own, Some(known)) => {
            let own = own.unwrap_or_default();

            Some((
                JdbcDriver {
                    name: known.name.into(),
                    artifact: if own.artifact.trim().is_empty() {
                        known.artifact.into()
                    } else {
                        own.artifact.clone()
                    },
                    ..own
                },
                known.address,
                known.below,
            ))
        }
        (Some(own), None) => Some((own, "", u32::MAX)),
        (None, None) => None,
    }
}

fn drivers_folder(folder: &Path, artifact: &str) -> Option<PathBuf> {
    let (group, name) = coordinates(artifact)?;

    Some(folder.join("drivers").join(group.join(".")).join(name))
}

fn jar_of(folder: &Path, artifact: &str, version: &str) -> Option<PathBuf> {
    let (_, name) = coordinates(artifact)?;

    is_version(version).then_some(())?;

    Some(
        drivers_folder(folder, artifact)?
            .join(version)
            .join(format!("{name}-{version}.jar")),
    )
}

/// The versions of a driver that are on this machine, the newest first.
fn here(folder: &Path, artifact: &str) -> Vec<String> {
    let mut versions: Vec<_> = drivers_folder(folder, artifact)
        .and_then(|folder| std::fs::read_dir(folder).ok())
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|version| {
            jar_of(folder, artifact, version).is_some_and(|jar| jar.is_file())
        })
        .collect();

    versions.sort_by_key(|version| std::cmp::Reverse(numbers(version)));

    versions
}

/// The jar a driver is run with: the one a connection asks for, or else the one of the
/// settings, or the newest there is. The second value is its version; none for one of the
/// person.
fn jar_for(folder: &Path, driver: &JdbcDriver, asked: &str) -> (Option<PathBuf>, Option<String>) {
    let asked = asked.trim();
    let is_file = |text: &str| text.to_ascii_lowercase().ends_with(".jar");
    let own = if is_file(asked) {
        asked
    } else if asked.is_empty() {
        driver.jar.trim()
    } else {
        ""
    };

    if !own.is_empty() {
        return (Some(PathBuf::from(own)), None);
    }

    let version = [asked, driver.version.trim()]
        .into_iter()
        .find(|version| !version.is_empty())
        .map(String::from)
        .or_else(|| here(folder, &driver.artifact).into_iter().next());

    (
        version
            .as_deref()
            .and_then(|version| jar_of(folder, &driver.artifact, version)),
        Some(version.unwrap_or_default()),
    )
}

/// What Java says of itself in the file beside it: `JAVA_VERSION="21.0.2"`.
fn version_in(release: &str) -> Option<String> {
    release
        .lines()
        .find_map(|line| line.strip_prefix("JAVA_VERSION="))
        .map(|version| version.trim().trim_matches('"').to_string())
}

/// The number people know a Java by: 8 for `1.8.0_402`.
fn major(version: &str) -> u32 {
    let numbers = numbers(version);

    match numbers.as_slice() {
        [1, second, ..] => *second,
        [first, ..] => *first,
        [] => 0,
    }
}

/// The Java of a folder, or of the program itself.
fn java_at(place: &Path) -> Option<Java> {
    let name = if cfg!(windows) { "java.exe" } else { "java" };
    let path = if place.is_file() {
        place.to_path_buf()
    } else {
        // the ones of macOS have it deeper
        [place.join("bin"), place.join("Contents/Home/bin")]
            .into_iter()
            .map(|folder| folder.join(name))
            .find(|path| path.is_file())?
    };
    // one of the system may be a link to where it is
    let path = dunce(&path);
    let version = path
        .parent()
        .and_then(Path::parent)
        .and_then(|home| std::fs::read_to_string(home.join("release")).ok())
        .and_then(|text| version_in(&text))
        .or_else(|| asked_version(&path))?;

    Some(Java {
        is_own: path.starts_with(folder()),
        path,
        version,
    })
}

/// A path as it really is, with none of the marks Windows puts before some.
fn dunce(path: &Path) -> PathBuf {
    let Ok(real) = path.canonicalize() else {
        return path.to_path_buf();
    };

    match real.to_str().and_then(|text| text.strip_prefix(r"\\?\")) {
        Some(text) if !text.starts_with("UNC") => PathBuf::from(text),
        _ => real,
    }
}

/// What a Java says when it is asked, for the ones with nothing written beside them.
fn asked_version(path: &Path) -> Option<String> {
    let mut command = std::process::Command::new(path);

    command.arg("-version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        command.creation_flags(0x0800_0000);
    }

    let said = command.output().ok()?;
    let said = String::from_utf8_lossy(&said.stderr).into_owned();

    said.split('"').nth(1).map(String::from)
}

/// Where a Java usually is, besides where the system says.
fn usual_places() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();

    if cfg!(windows) {
        for name in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            let Some(base) = std::env::var_os(name).map(PathBuf::from) else {
                continue;
            };

            for maker in [
                "Eclipse Adoptium",
                "Java",
                "Microsoft",
                "Amazon Corretto",
                "Zulu",
                "BellSoft",
                r"Programs\Eclipse Adoptium",
            ] {
                roots.push(base.join(maker));
            }
        }
    } else {
        roots.push("/usr/lib/jvm".into());
        roots.push("/Library/Java/JavaVirtualMachines".into());
    }
    if let Some(home) = dirs::home_dir() {
        roots.push(home.join(".jdks"));
    }

    roots
        .into_iter()
        .filter_map(|root| std::fs::read_dir(root).ok())
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .collect()
}

/// The Java the drivers run with: the one that was said, the one of this app, the one the
/// system uses, or the newest there is. One that was said and is not there is not changed
/// for another.
pub fn find_java(config: &JdbcConfig) -> Option<Java> {
    let said = config.java.trim();

    if !said.is_empty() {
        return java_at(Path::new(said));
    }

    let is_good = |java: &Java| major(&java.version) >= 8;

    java_at(&folder().join("java"))
        .or_else(|| java_at(Path::new(&std::env::var_os("JAVA_HOME")?)).filter(is_good))
        .or_else(|| java_at(&which::which("java").ok()?).filter(is_good))
        .or_else(|| {
            usual_places()
                .iter()
                .filter_map(|place| java_at(place))
                .filter(is_good)
                .max_by_key(|java| numbers(&java.version))
        })
}

/// Whether a connection goes by its JDBC driver: what it says, or else the settings.
pub fn is_by_jdbc(config: &JdbcConfig, connection: &Connection) -> bool {
    match connection.engine {
        EngineKind::Jdbc => true,
        EngineKind::Postgres | EngineKind::SqlServer | EngineKind::MySql | EngineKind::Iris => {
            match connection.driver.as_str() {
                "jdbc" => true,
                "native" => false,
                _ => config.engines.iter().any(|engine| engine == id_of(connection)),
            }
        }
        _ => false,
    }
}

/// What a connection by JDBC is opened with; nothing for one that goes by the native
/// engine. What is missing is said, and never changed for the other way.
pub fn launch_of(
    config: &JdbcConfig,
    folder: &Path,
    connection: &Connection,
) -> DbResult<Option<Launch>> {
    if !is_by_jdbc(config, connection) {
        return Ok(None);
    }

    let lacks = |code: &str, text: String| {
        DbError::connect(text)
            .with_code(code)
            .with_cause(Some(Cause::Driver))
    };
    let id = id_of(connection);
    let (driver, ..) = driver(config, id).ok_or_else(|| {
        lacks("jdbcMissing", format!("there is no JDBC driver called `{id}`"))
    })?;
    let jar = jar_for(folder, &driver, &connection.jdbc_from)
        .0
        .filter(|jar| jar.is_file())
        .ok_or_else(|| {
            lacks(
                "jdbcMissing",
                format!("the JDBC driver is not on this machine: {}", driver.artifact),
            )
        })?;

    if !Trusted::of(folder)
        .has(&jar)
        .map_err(|error| lacks("jdbcMissing", format!("{}: {error}", jar.display())))?
    {
        let error = lacks("jdbcTrust", "nobody said this driver may run".to_string());

        // what is asked about is this very file
        return Err(error.with_hint(Some(jar.display().to_string())));
    }

    let java = find_java(config).ok_or_else(|| {
        lacks(
            "jdbcJava",
            "there is no Java 8 or later on this machine".to_string(),
        )
    })?;
    // by what it is, so that another version of the app does not find its own changed
    let bridge = folder.join(format!("bridge-{}.jar", &sha256(BRIDGE)[..16]));

    if sha256_of(&bridge).ok().as_deref() != Some(sha256(BRIDGE).as_str()) {
        write_whole(&bridge, BRIDGE)
            .map_err(|error| failed("the bridge could not be written", error))?;
    }

    Ok(Some(Launch {
        java: java.path,
        bridge,
        jars: vec![jar],
        class: Some(driver.class.trim().to_string()).filter(|class| !class.is_empty()),
        memory_megabytes: config.memory_megabytes,
    }))
}

/// The same, with the folder of this app.
pub fn launch(config: &JdbcConfig, connection: &Connection) -> DbResult<Option<Launch>> {
    launch_of(config, &folder(), connection)
}

/// Where something is asked for, and who asks.
struct From<'a> {
    network: &'a Arc<Network>,
    /// The user and the password of the source, only for its own machine.
    who: Option<(String, String)>,
}

/// Asks for a file, by the way the settings say. Only over TLS, to a machine whose
/// certificate is looked at: what comes is a program.
fn ask(from: &From<'_>, address: &str) -> DbResult<(u64, Box<dyn Read + Send>)> {
    use base64::Engine;

    let cannot = |error: &dyn std::fmt::Display| {
        DbError::settings(format!("{address} could not be read: {error}")).with_code("jdbcSource")
    };
    let first = Url::parse(address).map_err(|error| cannot(&error))?;
    let mut url = first.clone();

    for _ in 0..=MAX_HOPS {
        let (host, port) = (
            url.host_str().unwrap_or_default().to_string(),
            url.port_or_known_default().unwrap_or(443),
        );

        if url.scheme() != "https" {
            return Err(cannot(&"only https is used"));
        }
        if from.network.is_insecure(&host, port) {
            return Err(cannot(
                &"the settings say not to look at the certificate of this machine, and what comes \
                  of it would run here",
            ));
        }

        let proxy = from
            .network
            .proxy(&host, port, true)
            .map_err(|error| cannot(&error))?;
        let config = ureq::Agent::config_builder()
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(30)))
            .timeout_recv_response(Some(Duration::from_secs(60)))
            .proxy(
                proxy
                    .as_deref()
                    .map(crate::http_net::proxy::Proxy::for_broker)
                    .transpose()
                    .map_err(|error| cannot(&String::from(error)))?,
            )
            .user_agent("vektora")
            .build();
        let clock = Clock::default();
        let agent = ureq::Agent::with_parts(
            config,
            Wire {
                network: from.network.clone(),
                clock: clock.clone(),
            },
            Names { clock },
        );
        let mut request = agent.get(url.as_str());

        if let Some((user, password)) = from.who.as_ref().filter(|_| url.origin() == first.origin())
        {
            let who = base64::engine::general_purpose::STANDARD.encode(format!("{user}:{password}"));

            request = request.header("Authorization", format!("Basic {who}"));
        }

        let answer = request.call().map_err(|error| cannot(&error))?;
        let header = |name: &str| {
            answer
                .headers()
                .get(name)
                .and_then(|value| value.to_str().ok())
                .map(String::from)
        };
        let status = answer.status().as_u16();

        match status {
            200 => {
                let size = header("content-length")
                    .and_then(|size| size.parse().ok())
                    .unwrap_or(0);

                return Ok((size, Box::new(answer.into_body().into_reader())));
            }
            301 | 302 | 303 | 307 | 308 => {
                let to = header("location").unwrap_or_default();

                url = url.join(&to).map_err(|error| cannot(&error))?;
            }
            404 => return Err(cannot(&"it is not there").with_code("jdbcNotThere")),
            401 | 403 => {
                return Err(cannot(&"it wants a user and a password").with_code("jdbcSourceLogin"))
            }
            _ => return Err(cannot(&format!("it answered {status}"))),
        }
    }

    Err(cannot(&"it was sent to another place too many times"))
}

fn text_from(from: &From<'_>, address: &str) -> DbResult<String> {
    let mut text = String::new();

    ask(from, address)?
        .1
        .take(MAX_LIST)
        .read_to_string(&mut text)
        .map_err(|error| failed(address, error))?;

    Ok(text)
}

/// How a sum of a file is told.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Sum {
    Sha256,
    Sha512,
    Sha1,
}

/// Brings a file and checks that it is the one that was told: with no sum, or another one,
/// nothing is left.
fn bring(
    from: &From<'_>,
    address: &str,
    to: &Path,
    (kind, told): (Sum, &str),
    on_step: &dyn Fn(Step),
) -> DbResult<()> {
    let (total, reader) = ask(from, address)?;
    let folder = to.parent().unwrap_or(Path::new("."));

    std::fs::create_dir_all(folder).map_err(|error| failed("the folder could not be made", error))?;

    let mut file = tempfile::NamedTempFile::new_in(folder)
        .map_err(|error| failed("the file could not be written", error))?;
    let mut reader = reader.take(MAX_FILE);
    let (mut one, mut two, mut five) = (
        sha1::Sha1::new(),
        sha2::Sha256::new(),
        sha2::Sha512::new(),
    );
    let mut part = vec![0; 64 * 1024];
    let mut done = 0;
    let mut said = std::time::Instant::now();

    on_step(Step { done, total });
    loop {
        let size = reader
            .read(&mut part)
            .map_err(|error| failed("the download was cut", error).with_code("jdbcSource"))?;

        if size == 0 {
            break;
        }

        let part = &part[..size];

        match kind {
            Sum::Sha1 => one.update(part),
            Sum::Sha256 => two.update(part),
            Sum::Sha512 => five.update(part),
        }
        file.write_all(part)
            .map_err(|error| failed("the file could not be written", error))?;
        done += size as u64;
        if said.elapsed() > Duration::from_millis(100) {
            on_step(Step { done, total });
            said = std::time::Instant::now();
        }
    }

    let sum = match kind {
        Sum::Sha1 => hex(&one.finalize()),
        Sum::Sha256 => hex(&two.finalize()),
        Sum::Sha512 => hex(&five.finalize()),
    };

    // what is told may have the name of the file after it
    if told.split_whitespace().next().map(str::to_ascii_lowercase) != Some(sum) {
        return Err(DbError::settings(format!(
            "what came of {address} is not what its source says it is: it was not kept"
        ))
        .with_code("jdbcSum"));
    }
    file.persist(to)
        .map_err(|error| failed("the file could not be written", error.error))?;
    on_step(Step { done, total: done });

    Ok(())
}

/// Where a source has something of an artifact.
fn address_in(source: &str, artifact: &str, rest: &str) -> DbResult<String> {
    let (group, name) = coordinates(artifact).ok_or_else(|| {
        DbError::settings("a driver is told as group:name, as in Maven").with_code("jdbcArtifact")
    })?;

    Ok(format!(
        "{}/{}/{name}/{rest}",
        source.trim().trim_end_matches('/'),
        group.join("/")
    ))
}

/// The first source that has it, or what the first one that failed said.
fn by_source<T>(
    config: &JdbcConfig,
    vault: &Vault,
    network: &Arc<Network>,
    mut get: impl FnMut(&JdbcSource, &From<'_>) -> DbResult<T>,
) -> DbResult<T> {
    let mut wrong: Option<DbError> = None;

    for source in config.sources.iter().filter(|source| source.is_on) {
        let from = From {
            network,
            who: password_of(vault, source)
                .map(|password| (source.user.trim().to_string(), password)),
        };

        match get(source, &from) {
            Ok(found) => return Ok(found),
            // one that was not reached says more than one that has it not
            Err(error)
                if wrong
                    .as_ref()
                    .is_none_or(|wrong| wrong.code.as_deref() == Some("jdbcNotThere")) =>
            {
                wrong = Some(error);
            }
            Err(_) => {}
        }
    }

    Err(wrong.unwrap_or_else(|| {
        DbError::settings("no source of drivers is on").with_code("jdbcNoSource")
    }))
}

/// What is kept of the password of a source: it, and where it may be sent.
#[derive(Serialize, Deserialize)]
struct Kept {
    password: String,
    to: String,
}

fn target(source: &JdbcSource) -> String {
    format!("{}\n{}", source.url.trim(), source.user.trim())
}

/// The password of a source, only for where it was given for.
fn password_of(vault: &Vault, source: &JdbcSource) -> Option<String> {
    let text = vault.read_long(KIND, &source.id).ok()??;
    let kept: Kept = serde_json::from_str(&text).ok()?;

    (kept.to == target(source)).then_some(kept.password)
}

/// Brings a version of a driver from the first source that has it.
fn download(
    config: &JdbcConfig,
    vault: &Vault,
    network: &Arc<Network>,
    folder: &Path,
    (id, version): (&str, &str),
    on_step: &dyn Fn(Step),
) -> DbResult<()> {
    let (driver, ..) =
        driver(config, id).ok_or_else(|| DbError::settings("this driver is not known"))?;
    let jar = jar_of(folder, &driver.artifact, version)
        .ok_or_else(|| DbError::settings("that is not a version").with_code("jdbcArtifact"))?;
    let name = jar
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();

    by_source(config, vault, network, |source, from| {
        let address = address_in(&source.url, &driver.artifact, &format!("{version}/{name}"))?;
        // the best sum it has: not all of them were made with the newer ones
        let sum = [
            (Sum::Sha256, "sha256"),
            (Sum::Sha512, "sha512"),
            (Sum::Sha1, "sha1"),
        ]
        .into_iter()
        .find_map(|(kind, ending)| {
            match text_from(from, &format!("{address}.{ending}")) {
                Ok(text) => Some(Ok((kind, text))),
                Err(error) if error.code.as_deref() == Some("jdbcNotThere") => None,
                Err(error) => Some(Err(error)),
            }
        })
        .unwrap_or_else(|| {
            Err(DbError::settings(format!("{address} is not there")).with_code("jdbcNotThere"))
        })?;

        bring(from, &address, &jar, (sum.0, &sum.1), on_step)
    })?;

    Trusted::of(folder)
        .add(&jar)
        .map_err(|error| failed("the driver could not be written down", error))
}

/// What a list of builds of Java says of the one to take: its address and its sum.
fn build_in(list: &str) -> Option<(String, String)> {
    let list: serde_json::Value = serde_json::from_str(list).ok()?;
    let package = list.get(0)?.get("binary")?.get("package")?;

    Some((
        package.get("link")?.as_str()?.to_string(),
        package.get("checksum")?.as_str()?.to_string(),
    ))
}

/// Brings a Java only for this app, in its own folder: nothing of the system changes.
fn download_java(
    network: &Arc<Network>,
    folder: &Path,
    on_step: &dyn Fn(Step),
) -> DbResult<()> {
    let from = From { network, who: None };
    let system = match std::env::consts::OS {
        "macos" => "mac",
        other => other,
    };
    let machine = match std::env::consts::ARCH {
        "x86_64" => "x64",
        other => other,
    };
    let list = text_from(
        &from,
        &format!("{JAVA}?architecture={machine}&image_type=jre&os={system}&vendor=eclipse"),
    )?;
    let (address, sum) = build_in(&list).ok_or_else(|| {
        DbError::settings("there is no Java for this machine").with_code("jdbcNotThere")
    })?;
    let failed = |error: std::io::Error| failed("Java could not be written", error);

    std::fs::create_dir_all(folder).map_err(failed)?;

    let beside = tempfile::Builder::new()
        .prefix("java-")
        .tempdir_in(folder)
        .map_err(failed)?;
    let packed = beside.path().join("packed");
    let out = beside.path().join("out");

    bring(&from, &address, &packed, (Sum::Sha256, &sum), on_step)?;
    std::fs::create_dir(&out).map_err(failed)?;

    // the one of the system, that also opens a zip in Windows
    let tar = std::env::var_os("SystemRoot").map_or_else(
        || PathBuf::from("tar"),
        |root| PathBuf::from(root).join("System32").join("tar.exe"),
    );
    let mut command = std::process::Command::new(tar);

    command.arg("-xf").arg(&packed).arg("-C").arg(&out);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;

        command.creation_flags(0x0800_0000);
    }

    let done = command.output().map_err(failed)?;
    let home = std::fs::read_dir(&out)
        .map_err(failed)?
        .flatten()
        .map(|entry| entry.path())
        .find(|path| java_at(path).is_some())
        .filter(|_| done.status.success())
        .ok_or_else(|| {
            DbError::settings(format!(
                "Java could not be opened: {}",
                String::from_utf8_lossy(&done.stderr).trim()
            ))
        })?;
    let place = folder.join("java");

    if place.exists() {
        std::fs::remove_dir_all(&place).map_err(failed)?;
    }

    std::fs::rename(home, place).map_err(failed)
}

fn state_of(config: &JdbcConfig, vault: &Vault, folder: &Path) -> JdbcState {
    let own = config
        .drivers
        .keys()
        .map(String::as_str)
        .filter(|id| KNOWN.iter().all(|known| known.id != *id));
    let trusted = Trusted::of(folder);
    let drivers = KNOWN
        .iter()
        .map(|known| known.id)
        .chain(own)
        .filter_map(|id| {
            let (driver, address, _) = driver(config, id)?;
            let (jar, version) = jar_for(folder, &driver, "");
            let standing = match &jar {
                Some(jar) if jar.is_file() => {
                    if trusted.has(jar).unwrap_or(false) {
                        Standing::Ready
                    } else {
                        Standing::Unknown
                    }
                }
                _ => Standing::Missing,
            };

            Some(DriverInfo {
                id: id.to_string(),
                here: here(folder, &driver.artifact),
                name: driver.name,
                artifact: driver.artifact,
                address: address.to_string(),
                is_own: version.is_none(),
                version: version.unwrap_or_default(),
                jar: jar.map(|jar| jar.display().to_string()).unwrap_or_default(),
                standing,
            })
        })
        .collect();

    JdbcState {
        drivers,
        java: find_java(config),
        with_password: config
            .sources
            .iter()
            .filter(|source| password_of(vault, source).is_some())
            .map(|source| source.id.clone())
            .collect(),
    }
}

/// Does something that waits, out of the thread of the window.
async fn apart<T: Send + 'static>(
    work: impl FnOnce() -> DbResult<T> + Send + 'static,
) -> DbResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| DbError::settings(error.to_string()))?
}

/// What the page is told of, with the settings it is changing: they may not be applied yet.
#[tauri::command]
pub async fn jdbc_state(state: State<'_, AppState>, config: JdbcConfig) -> DbResult<JdbcState> {
    let vault = state.vault.clone();

    apart(move || Ok(state_of(&config, &vault, &folder()))).await
}

/// The versions of a driver its sources have, the newest first.
#[tauri::command]
pub async fn jdbc_versions(
    state: State<'_, AppState>,
    config: JdbcConfig,
    id: String,
) -> DbResult<Vec<String>> {
    let vault = state.vault.clone();
    let network = crate::databases::network(&state);

    apart(move || {
        let (driver, _, below) =
            driver(&config, &id).ok_or_else(|| DbError::settings("this driver is not known"))?;
        let java = find_java(&config).map_or(21, |java| major(&java.version));

        by_source(&config, &vault, &network, |source, from| {
            text_from(
                from,
                &address_in(&source.url, &driver.artifact, "maven-metadata.xml")?,
            )
            .map(|list| versions_in(&list, below, java))
        })
    })
    .await
}

/// Brings a version of a driver, that is checked before it is kept.
#[tauri::command]
pub async fn jdbc_download(
    state: State<'_, AppState>,
    config: JdbcConfig,
    id: String,
    version: String,
    on_step: Channel<Step>,
) -> DbResult<JdbcState> {
    let vault = state.vault.clone();
    let network = crate::databases::network(&state);

    apart(move || {
        let folder = folder();

        download(&config, &vault, &network, &folder, (&id, &version), &|step| {
            let _ = on_step.send(step);
        })?;

        Ok(state_of(&config, &vault, &folder))
    })
    .await
}

/// Lets a jar of the person run, as it is now.
#[tauri::command]
pub async fn jdbc_trust(
    state: State<'_, AppState>,
    config: JdbcConfig,
    jar: PathBuf,
) -> DbResult<JdbcState> {
    let vault = state.vault.clone();

    apart(move || {
        let folder = folder();

        Trusted::of(&folder)
            .add(&jar)
            .map_err(|error| failed(&jar.display().to_string(), error))?;

        Ok(state_of(&config, &vault, &folder))
    })
    .await
}

/// Brings a Java only for this app.
#[tauri::command]
pub async fn jdbc_java(
    state: State<'_, AppState>,
    config: JdbcConfig,
    on_step: Channel<Step>,
) -> DbResult<JdbcState> {
    let vault = state.vault.clone();
    let network = crate::databases::network(&state);

    apart(move || {
        let folder = folder();

        download_java(&network, &folder, &|step| {
            let _ = on_step.send(step);
        })?;

        Ok(state_of(&config, &vault, &folder))
    })
    .await
}

/// Keeps the password of a source, for its address and its user; an empty one is
/// forgotten.
#[tauri::command(async)]
pub fn jdbc_source_password(
    state: State<'_, AppState>,
    source: JdbcSource,
    password: String,
) -> DbResult<()> {
    if password.is_empty() {
        return state
            .vault
            .forget_long(KIND, &source.id)
            .map_err(DbError::settings);
    }

    let kept = serde_json::to_string(&Kept {
        to: target(&source),
        password,
    })
    .map_err(|error| DbError::settings(error.to_string()))?;

    state
        .vault
        .keep_long(KIND, &source.id, &kept)
        .map_err(DbError::settings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::MemoryStore;

    fn connection(engine: EngineKind) -> Connection {
        Connection {
            engine,
            ..Connection::default()
        }
    }

    /// A machine with a Java that is only a file, and a driver.
    fn with_folder(run: impl FnOnce(&Path, JdbcConfig)) {
        let home = tempfile::tempdir().unwrap();
        let java = home.path().join("jre");
        let name = if cfg!(windows) { "java.exe" } else { "java" };

        std::fs::create_dir_all(java.join("bin")).unwrap();
        std::fs::write(java.join("bin").join(name), "").unwrap();
        std::fs::write(java.join("release"), "JAVA_VERSION=\"21.0.2\"\n").unwrap();
        run(
            home.path(),
            JdbcConfig {
                java: java.display().to_string(),
                ..JdbcConfig::default()
            },
        );
    }

    fn leave(folder: &Path, version: &str) -> PathBuf {
        let jar = jar_of(folder, "org.postgresql:postgresql", version).unwrap();

        write_whole(&jar, version.as_bytes()).unwrap();

        jar
    }

    #[test]
    fn a_connection_goes_the_native_way_unless_somebody_says_other() {
        let mut config = JdbcConfig::default();
        let mut one = connection(EngineKind::Postgres);

        assert!(!is_by_jdbc(&config, &one));
        config.engines.push("postgres".into());
        assert!(is_by_jdbc(&config, &one));
        assert!(!is_by_jdbc(&config, &connection(EngineKind::MySql)));
        one.driver = "native".into();
        assert!(!is_by_jdbc(&config, &one));
        assert!(is_by_jdbc(&JdbcConfig::default(), &connection(EngineKind::Jdbc)));
        one.driver = "jdbc".into();
        assert!(is_by_jdbc(&JdbcConfig::default(), &one));

        // what has no driver of these does not go by one, whatever it says
        let mut redis = connection(EngineKind::Redis);

        redis.driver = "jdbc".into();
        assert!(!is_by_jdbc(&config, &redis));
    }

    #[test]
    fn a_jar_runs_only_when_it_was_said_yes_to_and_is_still_the_same() {
        with_folder(|folder, config| {
            let mut one = connection(EngineKind::Postgres);
            let code = |one: &Connection| {
                let error = launch_of(&config, folder, one).unwrap_err();

                assert_eq!(error.cause, Some(Cause::Driver));
                if error.code.as_deref() == Some("jdbcTrust") {
                    assert!(error.hint.unwrap().ends_with(".jar"));
                }

                error.code.unwrap()
            };

            assert_eq!(launch_of(&config, folder, &one), Ok(None));
            one.driver = "jdbc".into();
            assert_eq!(code(&one), "jdbcMissing");

            let jar = leave(folder, "42.7.4");

            assert_eq!(code(&one), "jdbcTrust");
            Trusted::of(folder).add(&jar).unwrap();

            let launch = launch_of(&config, folder, &one).unwrap().unwrap();

            assert_eq!(launch.jars, [jar.clone()]);
            assert_eq!(sha256_of(&launch.bridge).unwrap(), sha256(BRIDGE));

            // a bridge that was changed is written again
            std::fs::write(&launch.bridge, "other").unwrap();
            launch_of(&config, folder, &one).unwrap();
            assert_eq!(sha256_of(&launch.bridge).unwrap(), sha256(BRIDGE));

            std::fs::write(&jar, "another").unwrap();
            assert_eq!(code(&one), "jdbcTrust");
        });
    }

    #[test]
    fn the_jar_is_the_one_of_the_connection_the_settings_or_the_newest() {
        with_folder(|folder, _| {
            for version in ["42.7.4", "42.7.15", "42.6.0"] {
                leave(folder, version);
            }

            let mut driver = JdbcDriver {
                artifact: "org.postgresql:postgresql".into(),
                ..JdbcDriver::default()
            };
            let version = |driver: &JdbcDriver, asked: &str| jar_for(folder, driver, asked).1;

            // by its numbers, and not by its letters
            assert_eq!(version(&driver, "").as_deref(), Some("42.7.15"));
            driver.version = "42.6.0".into();
            assert_eq!(version(&driver, "").as_deref(), Some("42.6.0"));
            assert_eq!(version(&driver, "42.7.4").as_deref(), Some("42.7.4"));
            driver.jar = r"D:\own.jar".into();
            assert_eq!(jar_for(folder, &driver, ""), (Some(r"D:\own.jar".into()), None));
            assert_eq!(version(&driver, "42.7.4").as_deref(), Some("42.7.4"));
        });
    }

    #[test]
    fn the_versions_that_are_offered_can_be_used() {
        let list = |versions: &[&str]| {
            versions
                .iter()
                .map(|version| format!("<version>{version}</version>\n"))
                .collect::<String>()
        };

        assert_eq!(
            versions_in(
                &list(&["3.9.0", "3.11.1", "2018.1.2.609.0", "3.10.5", "3.12.0-beta"]),
                2000,
                21
            ),
            ["3.11.1", "3.10.5", "3.9.0"]
        );

        let server = list(&["12.8.1.jre8", "12.8.1.jre11", "13.1.0.jre11-preview"]);

        assert_eq!(versions_in(&server, u32::MAX, 21), ["12.8.1.jre11"]);
        assert_eq!(versions_in(&server, u32::MAX, 8), ["12.8.1.jre8"]);
        // nothing of a list goes anywhere but in its folder
        assert!(versions_in(&list(&["../../x", "1.0/../x"]), u32::MAX, 21).is_empty());
    }

    #[test]
    fn a_name_of_a_driver_does_not_leave_its_folder() {
        assert!(coordinates("com.ibm.db2:jcc").is_some());
        for bad in ["jcc", "a..b:c", "../a:b", "a:../b", "a/b:c", ":", r"a:b\c"] {
            assert!(coordinates(bad).is_none(), "{bad}");
        }
        assert!(jar_of(Path::new("x"), "a:b", "../1").is_none());
        assert!(address_in("https://x/maven/", "a.b:c", "1/c-1.jar")
            .is_ok_and(|address| address == "https://x/maven/a/b/c/1/c-1.jar"));
    }

    #[test]
    fn a_java_is_known_by_its_number() {
        assert_eq!(major("1.8.0_402"), 8);
        assert_eq!(major("21.0.2"), 21);
        assert_eq!(version_in("X=1\nJAVA_VERSION=\"17.0.1\"\r\n").unwrap(), "17.0.1");
    }

    #[test]
    fn a_password_of_a_source_only_goes_where_it_was_given_for() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path(), Box::<MemoryStore>::default());
        let mut source = JdbcSource {
            id: "nexus".into(),
            url: "https://nexus.test/maven".into(),
            user: "ana".into(),
            ..JdbcSource::default()
        };
        let kept = Kept {
            password: "s3cret-word".into(),
            to: target(&source),
        };

        vault
            .keep_long(KIND, "nexus", &serde_json::to_string(&kept).unwrap())
            .unwrap();
        assert_eq!(password_of(&vault, &source).as_deref(), Some("s3cret-word"));
        source.url = "https://other.test/maven".into();
        assert_eq!(password_of(&vault, &source), None);
    }

    #[test]
    fn nothing_comes_over_a_way_that_is_not_checked() {
        let network = Arc::new(Network::default());
        let from = From {
            network: &network,
            who: None,
        };
        let told = ask(&from, "http://127.0.0.1:9/x").err().unwrap();

        assert!(told.message.contains("only https"), "{told}");
    }

    /// Goes to the sources there are, and brings a driver and a Java: it needs a network.
    #[test]
    #[ignore = "it needs a network"]
    fn a_driver_and_a_java_are_brought_and_checked() {
        let home = tempfile::tempdir().unwrap();
        let vault = Vault::new(home.path(), Box::<MemoryStore>::default());
        let network = Arc::new(Network::default());
        let config = JdbcConfig::default();
        let steps = std::sync::atomic::AtomicUsize::new(0);
        let on_step = |_: Step| {
            steps.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        };

        for known in KNOWN {
            let versions = by_source(&config, &vault, &network, |source, from| {
                text_from(
                    from,
                    &address_in(&source.url, known.artifact, "maven-metadata.xml")?,
                )
                .map(|list| versions_in(&list, known.below, 21))
            })
            .unwrap();

            println!("{}: {:?}", known.id, &versions[..versions.len().min(3)]);
            assert!(!versions.is_empty(), "{}", known.id);
            if known.id == "postgres" {
                download(
                    &config,
                    &vault,
                    &network,
                    home.path(),
                    ("postgres", &versions[0]),
                    &on_step,
                )
                .unwrap();
            }
        }
        download_java(&network, home.path(), &on_step).unwrap();

        let java = java_at(&home.path().join("java")).unwrap();

        println!("{java:?}, {steps:?} steps");
        assert_eq!(major(&java.version), 21);
        assert_eq!(state_of(&config, &vault, home.path()).drivers[0].standing, Standing::Ready);

        // one that is not what its source says is not kept
        let from = From {
            network: &network,
            who: None,
        };
        let to = home.path().join("bad.jar");
        let told = bring(
            &from,
            "https://repo1.maven.org/maven2/com/h2database/h2/maven-metadata.xml",
            &to,
            (Sum::Sha1, "00"),
            &on_step,
        )
        .unwrap_err();

        assert_eq!(told.code.as_deref(), Some("jdbcSum"));
        assert!(!to.exists());
    }
}
