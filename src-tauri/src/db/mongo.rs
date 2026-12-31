//! MongoDB. What is asked is a command, and the documents that come are the rows of a table
//! whose columns are the fields they have.
//!
//! It has no session that only reads: what `risk` lets pass is all there is in the way of a
//! write, besides what the user may do.

use std::path::PathBuf;
use std::time::Duration;

use async_trait::async_trait;
use mongodb::bson::{doc, Bson, Document};
use mongodb::error::{Error, ErrorKind};
use mongodb::options::{
    AuthMechanism, ClientOptions, Credential, ServerAddress, Tls, TlsOptions,
};
use mongodb::{Client, ClientSession, Database};
use parking_lot::Mutex as Lock;
use tokio::sync::Mutex;

use super::error::{DbError, Trouble};
use super::mongo_shell::{self, Order};
use super::risk::Risk;
use super::script::Statement;
use super::session::{Opening, Session};
use super::settings::{Connection, TlsMode};
use super::tree::{named, ColumnInfo, Node, NodeKind, Room, Step, TableColumns};
use super::value::{Cell, Column, Flow, Limits, Output, ValueKind};
use super::wire;

/// How many documents tell which columns there are, before any is shown.
const FIRST: usize = 100;
/// How many documents are looked at to know the fields of a collection, and of how many
/// collections at once.
const SAMPLE: i32 = 20;
const MAX_SAMPLED: usize = 60;
/// The errors of a command that was stopped.
const STOPPED: &[i32] = &[11601, 46841, 237];

/// A file with the certificates this machine trusts, that goes away with who uses it: the
/// driver takes them in no other way.
struct Trusted(PathBuf);

impl Trusted {
    fn write(connection: &Connection) -> Result<Self, DbError> {
        use std::io::Write;

        let failed = |error: std::io::Error| {
            DbError::connect(format!(
                "the certificates this machine trusts could not be given to the driver: {error}"
            ))
        };
        let path = std::env::temp_dir().join(format!(
            "vektora-authorities-{}.pem",
            mongodb::bson::Uuid::new()
        ));
        let pem = wire::trusted_pem(connection)?;
        let mut file = std::fs::File::create_new(&path).map_err(failed)?;
        let file_of = Self(path);

        file.write_all(pem.as_bytes()).map_err(failed)?;

        Ok(file_of)
    }
}

impl Drop for Trusted {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// A session with MongoDB.
pub(super) struct Mongo {
    client: Client,
    session: Mutex<ClientSession>,
    /// The mark of the session for the server, to stop what it does.
    id: Lock<Document>,
    /// The database that is used.
    database: Lock<String>,
    _trusted: Option<Trusted>,
}

/// How the driver is told to connect.
async fn options(connection: &Connection, opening: &Opening) -> Result<ClientOptions, DbError> {
    let (host, port) = connection.way();
    let mut options = if connection.is_on("srv") {
        ClientOptions::parse(format!("mongodb+srv://{host}/"))
            .await
            .map_err(|error| failed(&error))?
    } else {
        // several, with a comma between them, are the ones of a replica set
        let hosts = host
            .split(',')
            .map(|host| {
                let host = host.trim();
                let is_with_port = host.contains(',') || host.matches(':').count() == 1;

                if is_with_port {
                    ServerAddress::parse(host).map_err(|error| failed(&error))
                } else {
                    Ok(ServerAddress::Tcp {
                        host: host.to_string(),
                        port: Some(port),
                    })
                }
            })
            .collect::<Result<Vec<_>, _>>()?;

        ClientOptions::builder().hosts(hosts).build()
    };

    if !connection.user.is_empty() {
        let mut credential = Credential::default();

        credential.username = Some(connection.user.clone());
        if !opening.password.is_empty() {
            credential.password = Some(opening.password.reveal().to_string());
        }
        credential.source = connection.option("authSource").map(String::from);
        credential.mechanism = connection
            .option("authMechanism")
            .map(str::parse::<AuthMechanism>)
            .transpose()
            .map_err(|_| DbError::settings("authMechanism is not one this program knows"))?;
        options.credential = Some(credential);
    }

    if let Some(name) = connection.option("replicaSet") {
        options.repl_set_name = Some(name.to_string());
    }
    // one alone is who is spoken to, wherever it says that the others are: it may be
    // reached by a tunnel
    if options.hosts.len() == 1 && options.repl_set_name.is_none() && !connection.is_on("srv") {
        options.direct_connection = Some(connection.option("direct") != Some("false"));
    }
    options.app_name = Some("vektora".into());
    options.max_pool_size = Some(4);
    options.connect_timeout = Some(Duration::from_secs(15));
    options.server_selection_timeout = Some(Duration::from_secs(20));

    Ok(options)
}

impl Mongo {
    /// Opens a session, that is ready to be asked.
    pub async fn open(opening: &Opening) -> Result<Self, DbError> {
        let connection = &opening.connection;
        let mut options = options(connection, opening).await?;
        let mut trusted = None;

        options.tls = Some(match connection.tls {
            TlsMode::Off => Tls::Disabled,
            TlsMode::Insecure => {
                let mut tls = TlsOptions::default();

                tls.allow_invalid_certificates = Some(true);

                Tls::Enabled(tls)
            }
            TlsMode::Verify => {
                let file = Trusted::write(connection)?;
                let mut tls = TlsOptions::default();

                tls.ca_file_path = Some(file.0.clone());
                if !connection.client_cert.trim().is_empty() {
                    tls.cert_key_file_path = Some(connection.client_cert.trim().into());
                }
                trusted = Some(file);

                Tls::Enabled(tls)
            }
        });

        let connecting = |error: Error| {
            let mut told = failed(&error);

            told.kind = Trouble::Connect;

            told
        };
        let client = Client::with_options(options).map_err(connecting)?;

        // it connects when it is first used
        client
            .database("admin")
            .run_command(doc! { "ping": 1 })
            .await
            .map_err(connecting)?;

        let session = client.start_session().await.map_err(connecting)?;
        let database = connection.database.trim();

        Ok(Self {
            id: Lock::new(session.id().clone()),
            session: Mutex::new(session),
            client,
            database: Lock::new(if database.is_empty() {
                "test".into()
            } else {
                database.into()
            }),
            _trusted: trusted,
        })
    }

    fn in_use(&self) -> Database {
        self.client.database(&self.database.lock())
    }

    fn of(&self, path: &[Step]) -> Database {
        match named(path, NodeKind::Database) {
            Some(name) => self.client.database(name),
            None => self.in_use(),
        }
    }

    /// All the documents of a cursor that is known to be short.
    async fn ask(database: &Database, command: Document) -> Result<Vec<Document>, DbError> {
        use futures_util::TryStreamExt;

        let mut cursor = database
            .run_cursor_command(command)
            .await
            .map_err(|error| failed(&error))?;
        let mut room = Room::default();
        let mut found = Vec::new();

        while let Some(document) = cursor.try_next().await.map_err(|error| failed(&error))? {
            // it is already here: what is counted is how many go on being kept
            room.take(document.to_vec().map_or(0, |bytes| bytes.len()))?;
            found.push(document);
        }

        Ok(found)
    }

    async fn collections(database: &Database) -> Result<Vec<Document>, DbError> {
        let mut found = Self::ask(
            database,
            doc! { "listCollections": 1, "nameOnly": true, "authorizedCollections": true },
        )
        .await?;

        found.sort_by_key(|item| {
            let name = item.get_str("name").unwrap_or_default().to_string();

            (name.starts_with("system."), name)
        });

        Ok(found)
    }

    async fn fields(database: &Database, collection: &str) -> Result<Vec<ColumnInfo>, DbError> {
        let found = Self::ask(
            database,
            doc! { "find": collection, "limit": SAMPLE, "maxTimeMS": 5000 },
        )
        .await?;

        Ok(fields(&found))
    }

    async fn rows(
        &self,
        database: &Database,
        mut command: Document,
        output: &Output,
    ) -> Result<(), Error> {
        let mut session = self.session.lock().await;
        let page = output.limits.max_rows.saturating_add(1).min(1000);
        let page = i32::try_from(page).unwrap_or(1000);

        // no more than what is shown is asked for, unless something else was said
        if command.contains_key("find") && !command.contains_key("batchSize") {
            command.insert("batchSize", page);
        }
        if command.contains_key("aggregate")
            && command
                .get_document("cursor")
                .is_ok_and(|cursor| cursor.is_empty())
        {
            command.insert("cursor", doc! { "batchSize": page });
        }

        let mut cursor = database
            .run_cursor_command(command)
            .session(&mut *session)
            .await?;
        let mut table = Table::default();

        while let Some(document) = cursor.next(&mut session).await.transpose()? {
            if table.add(document, output) == Flow::Enough {
                break;
            }
        }
        let _ = table.begin(output);

        Ok(())
    }
}

/// The documents of a result as rows: the fields of the first ones are the columns, and
/// what comes later with another adds it at the end.
#[derive(Default)]
struct Table {
    columns: Vec<Column>,
    waiting: Vec<Vec<Cell>>,
    is_begun: bool,
}

impl Table {
    fn add(&mut self, document: Document, output: &Output) -> Flow {
        let known = self.columns.len();
        let mut row = vec![Cell::Null; known];

        for (name, value) in document {
            let (type_name, kind) = kind_of(&value);
            let cell = cell(&value, &output.limits);
            let index = self.columns.iter().position(|column| column.name == name);

            match index {
                Some(index) => {
                    if self.columns[index].kind == ValueKind::Null {
                        self.columns[index] = Column::new(name, type_name, kind);
                    }
                    row[index] = cell;
                }
                None => {
                    self.columns.push(Column::new(name, type_name, kind));
                    row.push(cell);
                }
            }
        }

        if self.is_begun {
            if self.columns.len() > known {
                output.more_columns(self.columns.clone());
            }

            return output.row(row);
        }

        self.waiting.push(row);
        if self.waiting.len() >= FIRST {
            return self.begin(output);
        }

        Flow::More
    }

    /// Shows what waits.
    fn begin(&mut self, output: &Output) -> Flow {
        if self.is_begun {
            return Flow::More;
        }
        self.is_begun = true;
        output.columns(self.columns.clone());

        for mut row in std::mem::take(&mut self.waiting) {
            row.resize(self.columns.len(), Cell::Null);
            if output.row(row) == Flow::Enough {
                return Flow::Enough;
            }
        }

        Flow::More
    }
}

/// The fields of some documents, each with the type it first has.
fn fields(documents: &[Document]) -> Vec<ColumnInfo> {
    let mut found: Vec<ColumnInfo> = Vec::new();

    for document in documents {
        for (name, value) in document {
            let (type_name, _) = kind_of(value);

            match found.iter_mut().find(|field| field.name == *name) {
                Some(field) => {
                    if field.type_name == "null" {
                        field.type_name = type_name.to_string();
                    }
                }
                None => found.push(ColumnInfo {
                    name: name.clone(),
                    type_name: type_name.to_string(),
                    nullable: name != "_id",
                    primary_key: name == "_id",
                    ..ColumnInfo::default()
                }),
            }
        }
    }

    found
}

/// The name of the type of a value, as the server calls it, and what it is.
fn kind_of(value: &Bson) -> (&'static str, ValueKind) {
    use ValueKind::{Binary, Bool, Date, Json, Null, Number, Text};

    match value {
        Bson::Double(_) => ("double", Number),
        Bson::Int32(_) => ("int", Number),
        Bson::Int64(_) => ("long", Number),
        Bson::Decimal128(_) => ("decimal", Number),
        Bson::String(_) => ("string", Text),
        Bson::Document(_) => ("object", Json),
        Bson::Array(_) => ("array", Json),
        Bson::Boolean(_) => ("bool", Bool),
        Bson::Null | Bson::Undefined => ("null", Null),
        Bson::ObjectId(_) => ("objectId", Text),
        Bson::DateTime(_) => ("date", Date),
        Bson::Binary(binary) if binary.to_uuid().is_ok() => ("uuid", Text),
        Bson::Binary(_) => ("binData", Binary),
        Bson::RegularExpression(_) => ("regex", Text),
        Bson::Timestamp(_) => ("timestamp", Text),
        _ => ("other", Text),
    }
}

fn cell(value: &Bson, limits: &Limits) -> Cell {
    match value {
        Bson::Double(value) => Cell::float(*value),
        Bson::Int32(value) => Cell::Int((*value).into()),
        Bson::Int64(value) => Cell::int(*value),
        Bson::Decimal128(value) => Cell::Text(value.to_string()),
        Bson::String(text) | Bson::Symbol(text) => limits.text(text.as_str()),
        Bson::Boolean(value) => Cell::Bool(*value),
        Bson::Null | Bson::Undefined => Cell::Null,
        Bson::ObjectId(id) => Cell::Text(id.to_hex()),
        Bson::DateTime(date) => Cell::Text(
            date.try_to_rfc3339_string()
                .unwrap_or_else(|_| date.timestamp_millis().to_string()),
        ),
        Bson::Binary(binary) => match binary.to_uuid() {
            Ok(uuid) => Cell::Text(uuid.to_string()),
            Err(_) => limits.binary(&binary.bytes),
        },
        Bson::Document(_) | Bson::Array(_) => limits.text(mongo_shell::json(value)),
        other => limits.text(other.to_string()),
    }
}

/// An error of the driver, as this program tells it.
fn failed(error: &Error) -> DbError {
    match error.kind.as_ref() {
        ErrorKind::Command(told) if STOPPED.contains(&told.code) => {
            DbError::new(Trouble::Cancelled, "it was stopped")
        }
        ErrorKind::Command(told) => DbError::server(&told.message).with_code(
            Some(&told.code_name)
                .filter(|name| !name.is_empty())
                .cloned()
                .unwrap_or_else(|| told.code.to_string()),
        ),
        ErrorKind::Authentication { .. }
        | ErrorKind::ServerSelection { .. }
        | ErrorKind::DnsResolve { .. }
        | ErrorKind::InvalidTlsConfig { .. } => DbError::connect(error.kind.to_string()),
        ErrorKind::Io(_) | ErrorKind::ConnectionPoolCleared { .. } | ErrorKind::Shutdown => {
            DbError::lost(error.kind.to_string())
        }
        _ => DbError::server(error.kind.to_string()),
    }
}

/// The errors a write tells inside an answer that says it is good.
fn write_error(answer: &Document) -> Option<DbError> {
    let error = answer
        .get_array("writeErrors")
        .ok()
        .and_then(|errors| errors.first())
        .and_then(Bson::as_document)
        .or_else(|| answer.get_document("writeConcernError").ok())?;

    Some(
        DbError::server(error.get_str("errmsg").unwrap_or("the write failed")).with_code(
            error
                .get("code")
                .and_then(mongo_shell::number)
                .unwrap_or_default(),
        ),
    )
}

/// Leaves what a command that has no cursor answers.
fn answer(command: &Document, mut answer: Document, output: &Output) -> Result<(), DbError> {
    let name = command.keys().next().map_or("", String::as_str);
    let mut table = Table::default();

    if matches!(name, "insert" | "update" | "delete") {
        let count = answer.get("nModified").or_else(|| answer.get("n"));

        if let Some(count) = count.and_then(mongo_shell::number) {
            output.affected(count.unsigned_abs());
        }
        if let Some(error) = write_error(&answer) {
            return Err(error);
        }
    }
    for noise in ["ok", "$clusterTime", "operationTime", "signature"] {
        answer.remove(noise);
    }

    // some have a list that is what was asked for
    let list = match name {
        "distinct" => answer.get_array("values").ok(),
        "listDatabases" => answer.get_array("databases").ok(),
        _ => None,
    };

    match list {
        Some(items) => {
            for item in items {
                let document = match item {
                    Bson::Document(document) => document.clone(),
                    other => doc! { "value": other.clone() },
                };

                if table.add(document, output) == Flow::Enough {
                    break;
                }
            }
        }
        None if answer.is_empty() => return Ok(()),
        None => {
            let _ = table.add(answer, output);
        }
    }
    let _ = table.begin(output);

    Ok(())
}

#[async_trait]
impl Session for Mongo {
    async fn server(&self) -> Result<String, DbError> {
        let info = self
            .client
            .database("admin")
            .run_command(doc! { "buildInfo": 1 })
            .await
            .map_err(|error| failed(&error))?;

        Ok(format!(
            "MongoDB {}",
            info.get_str("version").unwrap_or_default()
        ))
    }

    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError> {
        if path.is_empty() {
            let found = self
                .client
                .list_database_names()
                .await
                .map_err(|error| failed(&error));
            // who may only see one is told nothing of the others
            let mut names = found.unwrap_or_default();
            let in_use = self.database.lock().clone();

            if !names.contains(&in_use) {
                names.push(in_use);
            }
            names.sort_by_key(|name| {
                (
                    matches!(name.as_str(), "admin" | "config" | "local"),
                    name.clone(),
                )
            });

            return Ok(names
                .into_iter()
                .map(|name| Node::new(NodeKind::Database, name))
                .collect());
        }

        let database = self.of(path);
        let Some(collection) = named(path, NodeKind::Collection) else {
            return Ok(Self::collections(&database)
                .await?
                .iter()
                .map(|item| {
                    Node::new(
                        NodeKind::Collection,
                        item.get_str("name").unwrap_or_default(),
                    )
                    .with_detail(match item.get_str("type") {
                        Ok("collection") | Err(_) => "",
                        Ok(kind) => kind,
                    })
                })
                .collect());
        };
        let mut nodes: Vec<Node> = Self::fields(&database, collection)
            .await?
            .into_iter()
            .map(Node::of_column)
            .collect();
        // a view has none, and says so with an error
        let indexes = Self::ask(&database, doc! { "listIndexes": collection })
            .await
            .unwrap_or_default();

        nodes.extend(indexes.iter().map(index));

        Ok(nodes)
    }

    async fn columns(&self, path: &[Step]) -> Result<Vec<TableColumns>, DbError> {
        let database = self.of(path);
        let mut tables = Vec::new();

        for item in Self::collections(&database).await?.iter().take(MAX_SAMPLED) {
            let name = item.get_str("name").unwrap_or_default();

            tables.push(TableColumns {
                schema: database.name().to_string(),
                table: name.to_string(),
                columns: Self::fields(&database, name).await.unwrap_or_default(),
            });
        }

        Ok(tables)
    }

    async fn ddl(&self, _: &[Step]) -> Result<String, DbError> {
        Err(DbError::unsupported("a collection is not made with a statement"))
    }

    async fn run(
        &self,
        statement: &Statement,
        _: Risk,
        output: &Output,
    ) -> Result<(), DbError> {
        let (database, command) = match mongo_shell::parse(&statement.text)? {
            Order::Use(name) => {
                output.notice(format!("now in {name}"));
                *self.database.lock() = name;

                return Ok(());
            }
            Order::Run { database, command } => (
                match database {
                    Some(name) => self.client.database(&name),
                    None => self.in_use(),
                },
                command,
            ),
        };
        let result = if mongo_shell::has_cursor(&command) {
            self.rows(&database, command, output).await
        } else {
            let mut session = self.session.lock().await;
            let told = database
                .run_command(command.clone())
                .session(&mut *session)
                .await;

            match told {
                Ok(told) => return answer(&command, told, output),
                Err(error) => Err(error),
            }
        };

        match result {
            Ok(()) => Ok(()),
            Err(error) => {
                let error = failed(&error);

                // one that was stopped is not used again
                if error.kind == Trouble::Cancelled {
                    if let Ok(new) = self.client.start_session().await {
                        *self.id.lock() = new.id().clone();
                        *self.session.lock().await = new;
                    }
                }

                Err(error)
            }
        }
    }

    async fn cancel(&self) {
        let id = self.id.lock().clone();
        let _ = self
            .client
            .database("admin")
            .run_command(doc! { "killSessions": [id] })
            .await;
    }

    async fn close(&self) {
        self.client.clone().shutdown().immediate(true).await;
    }
}

/// An index, from how the server tells it.
fn index(item: &Document) -> Node {
    let keys = item
        .get_document("key")
        .map(|keys| {
            keys.iter()
                .map(|(name, way)| format!("{name}: {}", mongo_shell::json(way)))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
    let unique = if item.get_bool("unique").unwrap_or(false) {
        "unique "
    } else {
        ""
    };

    Node::new(NodeKind::Index, item.get_str("name").unwrap_or_default())
        .with_detail(format!("{unique}({keys})"))
}

#[cfg(test)]
mod tests {
    use mongodb::bson::oid::ObjectId;

    use super::super::value::tests::{kept, rows_of};
    use super::super::value::Event;
    use super::*;

    #[test]
    fn documents_that_differ_are_one_table() {
        let (output, events) = kept(Limits::default());
        let mut table = Table::default();
        let id = ObjectId::parse_str("507f1f77bcf86cd799439011").unwrap();

        output.begin(0);
        for document in [
            doc! { "_id": id, "a": 1, "b": Bson::Null },
            doc! { "_id": 2, "b": { "z": 1, "y": [1_i64 << 60] }, "c": true },
        ] {
            assert_eq!(table.add(document, &output), Flow::More);
        }
        assert_eq!(table.begin(&output), Flow::More);
        // one with something new, when the others were shown already
        assert_eq!(table.add(doc! { "d": "x" }, &output), Flow::More);
        output.end_result();

        let told = events.lock();
        let columns: Vec<Vec<String>> = told
            .iter()
            .filter_map(|event| match event {
                Event::Columns { columns, .. } => {
                    Some(columns.iter().map(|column| column.name.clone()).collect())
                }
                _ => None,
            })
            .collect();

        assert_eq!(
            columns,
            [vec!["_id", "a", "b", "c"], vec!["_id", "a", "b", "c", "d"]]
        );
        assert_eq!(
            rows_of(&told),
            [
                vec![
                    Cell::Text("507f1f77bcf86cd799439011".into()),
                    Cell::Int(1),
                    Cell::Null,
                    Cell::Null
                ],
                vec![
                    Cell::Int(2),
                    Cell::Null,
                    Cell::Text(r#"{"z":1,"y":[1152921504606846976]}"#.into()),
                    Cell::Bool(true)
                ],
                vec![
                    Cell::Null,
                    Cell::Null,
                    Cell::Null,
                    Cell::Null,
                    Cell::Text("x".into())
                ],
            ]
        );
    }

    #[test]
    fn a_write_that_failed_inside_is_an_error() {
        let (output, _) = kept(Limits::default());
        let error = answer(
            &doc! { "insert": "a" },
            doc! { "n": 1, "ok": 1, "writeErrors": [{ "code": 11000, "errmsg": "duplicate" }] },
            &output,
        )
        .unwrap_err();

        assert_eq!(error.code.as_deref(), Some("11000"));
        assert_eq!(output.total_affected(), Some(1));
    }

    #[test]
    fn an_answer_is_a_row_or_the_list_it_has() {
        let (output, events) = kept(Limits::default());

        output.begin(0);
        answer(
            &doc! { "distinct": "a" },
            doc! { "values": ["x", 2], "ok": 1.0 },
            &output,
        )
        .unwrap();
        answer(&doc! { "count": "a" }, doc! { "n": 7, "ok": 1.0 }, &output).unwrap();
        output.end_result();
        assert_eq!(
            rows_of(&events.lock()),
            [
                vec![Cell::Text("x".into())],
                vec![Cell::Int(2)],
                vec![Cell::Int(7)]
            ]
        );
    }

    #[test]
    fn a_catalog_is_nodes() {
        let node = index(&doc! { "name": "a_1", "key": { "a": 1, "b": "text" }, "unique": true });

        assert_eq!(node.detail, "unique (a: 1, b: \"text\")");

        let found = fields(&[doc! { "_id": 1, "x": Bson::Null }, doc! { "x": "a", "y": 1.5 }]);

        assert_eq!(
            found
                .iter()
                .map(|field| (field.name.as_str(), field.type_name.as_str()))
                .collect::<Vec<_>>(),
            [("_id", "int"), ("x", "string"), ("y", "double")]
        );
        assert!(found[0].primary_key && !found[0].nullable);
    }
}
