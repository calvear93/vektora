//! A client of databases: it connects, tells what there is, and runs what a person writes.
//!
//! - `settings`: how a connection is told. Its password goes apart.
//! - `script`: where each statement of a script begins and ends.
//! - `risk`: what a statement may do, before it is sent. A connection only reads unless it
//!   says otherwise.
//! - `value`: what comes, in pages, and how much of it is taken.
//! - `tree`: what a database has.
//! - `session`: what an engine has to know; there is a file for each.
//! - `jdbc`: any of them by the driver of its maker, in a process of its own.
//! - `cause`: why a connection could not be opened, whatever the engine.
//! - `tunnel`: the way to a server by another machine.
//! - `export`: takes a table to a file, page by page, and goes on when it is cut.
//! - `edit`: the changes a person makes to the rows of a table.
//! - `pool`: the sessions that are open. It is the way in.

mod blueprint;
mod cause;
pub mod edit;
#[cfg(test)]
mod edit_tests;
pub mod error;
pub mod export;
mod iris;
pub mod jdbc;
#[cfg(test)]
mod jdbc_tests;
mod mongo;
mod mongo_shell;
mod mysql;
#[cfg(windows)]
pub mod odbc;
pub mod pool;
mod postgres;
mod redis;
mod redis_line;
pub mod risk;
pub mod script;
mod session;
pub mod settings;
mod sql_server;
mod sqlite;
pub mod tree;
pub mod value;
mod wire;
#[cfg(test)]
mod tests;
mod tunnel;
mod worker;

pub use blueprint::Blueprint;
pub use cause::{listening, Cause, Progress, Stage};
pub use edit::{Edit, Outcome};
pub use error::{DbError, Position, Trouble};
pub use pool::{test, Access, Pool, RunOptions, ServerInfo, Times};
pub use risk::{classify, judge, Risk, Verdict};
pub use script::{split, Statement};
pub use settings::{Connection, EngineKind, Password, TlsMode};
pub use tree::{quote_name, ColumnInfo, Node, NodeKind, Step, TableColumns};
pub use value::{Cell, Column, Event, Limits, Sink, Truncated, ValueKind};
