//! What an engine has to know how to do: one session with a server, that keeps its
//! database, its tables of a while and its transaction.

use std::sync::Arc;

use async_trait::async_trait;

use super::blueprint::{self, Blueprint, Part, Question};
use super::error::DbError;
use super::risk::Risk;
use super::script::Statement;
use super::settings::{Connection, EngineKind, Password};
use super::tree::{Node, Row, Step, TableColumns};
use super::value::Output;
use crate::http_net::Network;

/// What a session is opened with.
#[derive(Clone)]
pub(super) struct Opening {
    pub connection: Connection,
    pub password: Password,
    pub network: Arc<Network>,
    /// The JDBC driver it goes by; nothing for the native way.
    pub jdbc: Option<super::jdbc::Launch>,
}

/// Forgets that somebody asked to stop what is already over.
pub(super) fn forget(stop: &tokio::sync::Notify) {
    use futures_util::FutureExt;

    let _ = stop.notified().now_or_never();
}

/// A session with a server. One statement goes at a time: who holds it sees to that. Only
/// `cancel` may come while another call goes on.
#[async_trait]
pub(super) trait Session: Send + Sync {
    /// What the server says it is, and its version.
    async fn server(&self) -> Result<String, DbError>;

    /// What is under a branch of the tree; the root, for no path.
    async fn children(&self, path: &[Step]) -> Result<Vec<Node>, DbError>;

    /// The tables of a schema or a database with their columns, all at once.
    async fn columns(&self, path: &[Step]) -> Result<Vec<TableColumns>, DbError>;

    /// What its catalog is asked for a blueprint; nothing, for what does not tell.
    fn questions(&self, _path: &[Step]) -> Vec<Question> {
        Vec::new()
    }

    /// The rows of one of those questions.
    async fn catalog_rows(&self, _path: &[Step], _sql: String) -> Result<Vec<Row>, DbError> {
        Err(DbError::unsupported("it is not asked for more than its columns"))
    }

    /// Its indexes, its keys whole, and its views and routines with their code. What the
    /// server does not let be read is told as missing, and the rest is given.
    async fn blueprint(&self, path: &[Step]) -> Result<Blueprint, DbError> {
        let mut found = Blueprint::default();
        let (mut routines, mut parameters) = (Vec::new(), Vec::new());

        for (part, sql) in self.questions(path) {
            match self.catalog_rows(path, sql).await {
                Ok(rows) => match part {
                    Part::Routines => routines.extend(rows),
                    Part::Parameters => parameters.extend(rows),
                    _ => found.take(part, &rows),
                },
                Err(error) if blueprint::is_of_one(&error) => {
                    if !found.missing.contains(&part) {
                        found.missing.push(part);
                    }
                }
                Err(error) => return Err(error),
            }
        }
        found.take_routines(&routines, &parameters);

        Ok(found)
    }

    /// How a table is made.
    async fn ddl(&self, path: &[Step]) -> Result<String, DbError>;

    /// Runs a statement to its end, or until there is enough of it. `risk` is what it was
    /// told to be: what only reads may be stopped in the middle, and a write may not.
    async fn run(&self, statement: &Statement, risk: Risk, output: &Output)
        -> Result<(), DbError>;

    /// Asks the server to stop what it is doing. The call that waits for it ends with an
    /// error, soon.
    async fn cancel(&self);

    /// Whether it can still be used.
    fn is_alive(&self) -> bool {
        true
    }

    /// Says goodbye. What was not committed is lost.
    async fn close(&self) {}
}

/// Opens a session with the server of a connection.
pub(super) async fn open(opening: &Opening) -> Result<Box<dyn Session>, DbError> {
    if let Some(launch) = &opening.jdbc {
        return Ok(Box::new(super::jdbc::Jdbc::open(opening, launch).await?));
    }

    Ok(match opening.connection.engine {
        EngineKind::Jdbc => {
            return Err(DbError::unsupported("this connection needs a JDBC driver"));
        }
        EngineKind::Postgres => Box::new(super::postgres::Postgres::open(opening).await?),
        EngineKind::SqlServer => Box::new(super::sql_server::SqlServer::open(opening).await?),
        EngineKind::MySql => Box::new(super::mysql::MySql::open(opening).await?),
        EngineKind::Sqlite => Box::new(super::sqlite::Sqlite::open(opening).await?),
        EngineKind::MongoDb => Box::new(super::mongo::Mongo::open(opening).await?),
        EngineKind::Redis => Box::new(super::redis::Redis::open(opening).await?),
        EngineKind::Iris => Box::new(super::iris::Iris::open(opening).await?),
        #[cfg(windows)]
        EngineKind::Odbc => Box::new(super::odbc::Odbc::open(opening).await?),
        #[cfg(not(windows))]
        EngineKind::Odbc => {
            return Err(DbError::unsupported("ODBC is only used on Windows"));
        }
    })
}
