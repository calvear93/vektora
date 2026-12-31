//! What a database has, as a tree that is asked for one branch at a time.

use serde::{Deserialize, Serialize};

use super::error::DbError;
use super::settings::EngineKind;

/// How much of a catalog is taken at a time: a server that does not end is not followed.
const ROWS_MAX: usize = 200_000;
const BYTES_MAX: usize = 64 * 1024 * 1024;

/// The room there is for the rows of a catalog.
#[derive(Debug, Default)]
pub(super) struct Room {
    rows: usize,
    bytes: usize,
}

impl Room {
    /// Takes the place of a row, or tells that there is no more.
    pub(super) fn take(&mut self, bytes: usize) -> Result<(), DbError> {
        self.rows += 1;
        self.bytes += bytes;

        if self.rows > ROWS_MAX || self.bytes > BYTES_MAX {
            return Err(DbError::connect(
                "there is too much in this branch to list it: ask for it with a query",
            ));
        }

        Ok(())
    }

    /// The place of a row of texts.
    pub(super) fn take_row(&mut self, row: &Row) -> Result<(), DbError> {
        self.take(row.iter().flatten().map(String::len).sum())
    }
}

/// What a branch of the tree is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NodeKind {
    /// A database, a namespace of IRIS, or a number of Redis.
    Database,
    Schema,
    Table,
    View,
    Routine,
    Collection,
    /// The keys of Redis that begin alike.
    Prefix,
    Key,
    Column,
    Index,
}

/// A step from the root of the tree to a branch.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub kind: NodeKind,
    pub name: String,
}

impl Step {
    /// A step to a branch by its kind and its name.
    pub fn new(kind: NodeKind, name: impl Into<String>) -> Self {
        Self {
            kind,
            name: name.into(),
        }
    }
}

/// The name a path has for a kind of step.
pub(super) fn named(path: &[Step], kind: NodeKind) -> Option<&str> {
    path.iter()
        .rev()
        .find(|step| step.kind == kind)
        .map(|step| step.name.as_str())
}

/// What is known of a column.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnInfo {
    pub name: String,
    #[serde(rename = "type")]
    pub type_name: String,
    pub nullable: bool,
    pub primary_key: bool,
    /// The table and the column it is of, as `schema.table.column`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub foreign_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default: Option<String>,
}

/// A branch of the tree.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub kind: NodeKind,
    pub name: String,
    /// What is said beside its name: the columns of an index, the type of a key.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub detail: String,
    /// Whether there may be something under it.
    pub has_children: bool,
    /// Only of a column.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<ColumnInfo>,
}

impl Node {
    pub(super) fn new(kind: NodeKind, name: impl Into<String>) -> Self {
        Self {
            kind,
            name: name.into(),
            detail: String::new(),
            has_children: !matches!(
                kind,
                NodeKind::Routine | NodeKind::Column | NodeKind::Index | NodeKind::Key
            ),
            column: None,
        }
    }

    pub(super) fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = detail.into();

        self
    }

    pub(super) fn of_column(column: ColumnInfo) -> Self {
        Self {
            detail: column.type_name.clone(),
            column: Some(column.clone()),
            ..Self::new(NodeKind::Column, column.name)
        }
    }
}

/// A table with its columns, to complete what a person writes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableColumns {
    pub schema: String,
    pub table: String,
    pub columns: Vec<ColumnInfo>,
}

/// The most columns that are given at once to complete with.
pub(super) const MAX_COLUMNS: usize = 20_000;

/// A row of a catalog: every value as a text.
pub(super) type Row = Vec<Option<String>>;

/// A value of a row; empty for none.
pub(super) fn text(row: &[Option<String>], index: usize) -> &str {
    row.get(index)
        .and_then(Option::as_deref)
        .unwrap_or_default()
}

/// Whether a value of a row says yes, in any of the ways a catalog says it.
fn is_yes(row: &[Option<String>], index: usize) -> bool {
    matches!(
        text(row, index).trim().to_ascii_lowercase().as_str(),
        "yes" | "y" | "t" | "true" | "1" | "pri"
    )
}

fn some(row: &[Option<String>], index: usize) -> Option<String> {
    Some(text(row, index).to_string()).filter(|text| !text.is_empty())
}

/// The nodes of a list of kinds and names: `table`, `view`, `routine`, and a detail.
pub(super) fn objects(rows: &[Row]) -> Vec<Node> {
    rows.iter()
        .filter_map(|row| {
            let kind = match text(row, 0).trim().to_ascii_lowercase().as_str() {
                "view" | "system view" | "materialized view" => NodeKind::View,
                "routine" | "procedure" | "function" => NodeKind::Routine,
                "schema" => NodeKind::Schema,
                "database" => NodeKind::Database,
                "" => return None,
                _ => NodeKind::Table,
            };

            Some(Node::new(kind, text(row, 1)).with_detail(text(row, 2)))
        })
        .collect()
}

/// A column, from what a catalog says: name, type, whether it may be null, whether it is
/// of the key, what it refers to, and what it is when nothing is said.
pub(super) fn column(row: &[Option<String>]) -> ColumnInfo {
    ColumnInfo {
        name: text(row, 0).to_string(),
        type_name: text(row, 1).to_string(),
        nullable: is_yes(row, 2),
        primary_key: is_yes(row, 3),
        foreign_key: some(row, 4),
        default: some(row, 5),
    }
}

/// The columns of a table and then its indexes: each row of these is a name, its columns
/// and whether it is unique.
pub(super) fn table(columns: &[Row], indexes: &[Row]) -> Vec<Node> {
    let mut seen = std::collections::HashSet::new();

    columns
        .iter()
        .map(|row| column(row))
        // one with two references comes twice
        .filter(|column| seen.insert(column.name.clone()))
        .map(Node::of_column)
        .chain(indexes.iter().map(|row| {
            let unique = if is_yes(row, 2) { "unique " } else { "" };

            Node::new(NodeKind::Index, text(row, 0))
                .with_detail(format!("{unique}({})", text(row, 1)))
        }))
        .collect()
}

/// The tables of a list of columns that is in order: schema, table, and then a column.
pub(super) fn grouped(rows: &[Row]) -> Vec<TableColumns> {
    let mut tables: Vec<TableColumns> = Vec::new();

    for row in rows.iter().take(MAX_COLUMNS) {
        let (schema, name) = (text(row, 0), text(row, 1));
        let is_same = tables
            .last()
            .is_some_and(|last| last.schema == schema && last.table == name);

        if !is_same {
            tables.push(TableColumns {
                schema: schema.to_string(),
                table: name.to_string(),
                columns: Vec::new(),
            });
        }
        if let Some(last) = tables.last_mut() {
            last.columns.push(column(row.get(2..).unwrap_or_default()));
        }
    }

    tables
}

/// A name in the quotes of an engine.
pub fn quote_name(engine: EngineKind, name: &str) -> String {
    match engine {
        EngineKind::SqlServer => format!("[{}]", name.replace(']', "]]")),
        EngineKind::MySql => format!("`{}`", name.replace('`', "``")),
        _ => format!("\"{}\"", name.replace('"', "\"\"")),
    }
}

/// A text in the quotes of an engine.
pub(super) fn quote_text(engine: EngineKind, text: &str) -> String {
    let doubled = text.replace('\'', "''");

    match engine {
        EngineKind::MySql => format!("'{}'", doubled.replace('\\', "\\\\")),
        EngineKind::Postgres if text.contains('\\') => {
            format!("E'{}'", doubled.replace('\\', "\\\\"))
        }
        EngineKind::SqlServer => format!("N'{doubled}'"),
        _ => format!("'{doubled}'"),
    }
}

/// A `CREATE TABLE` made of what is known of the columns of a table. It says how it is,
/// not all it has: checks, partitions and the like are not in it.
pub(super) fn create_table(engine: EngineKind, path: &[&str], nodes: &[Node]) -> String {
    let quote = |name: &str| quote_name(engine, name);
    let name = path
        .iter()
        .filter(|part| !part.is_empty())
        .map(|part| quote(part))
        .collect::<Vec<_>>()
        .join(".");
    let columns: Vec<_> = nodes.iter().filter_map(|node| node.column.as_ref()).collect();
    let keys: Vec<_> = columns
        .iter()
        .filter(|column| column.primary_key)
        .map(|column| quote(&column.name))
        .collect();
    let mut lines: Vec<String> = columns
        .iter()
        .map(|column| {
            let default = column
                .default
                .as_ref()
                .map(|value| format!(" DEFAULT {value}"))
                .unwrap_or_default();
            let null = if column.nullable { "" } else { " NOT NULL" };

            format!("  {} {}{default}{null}", quote(&column.name), column.type_name)
        })
        .collect();

    if !keys.is_empty() {
        lines.push(format!("  PRIMARY KEY ({})", keys.join(", ")));
    }
    for column in &columns {
        if let Some(target) = &column.foreign_key {
            let (table, field) = target.rsplit_once('.').unwrap_or((target, ""));
            let table = table.split('.').map(quote).collect::<Vec<_>>().join(".");
            let field = if field.is_empty() {
                String::new()
            } else {
                format!(" ({})", quote(field))
            };

            lines.push(format!(
                "  FOREIGN KEY ({}) REFERENCES {table}{field}",
                quote(&column.name)
            ));
        }
    }

    let mut out = format!("CREATE TABLE {name} (\n{}\n);", lines.join(",\n"));

    for index in nodes.iter().filter(|node| node.kind == NodeKind::Index) {
        let (unique, list) = match index.detail.strip_prefix("unique ") {
            Some(list) => ("UNIQUE ", list),
            None => ("", index.detail.as_str()),
        };

        out.push_str(&format!(
            "\n-- CREATE {unique}INDEX {} ON {name} {list};",
            quote(&index.name)
        ));
    }

    out
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    /// A row of a catalog, with nothing for `-`.
    pub fn row(values: &[&str]) -> Row {
        values
            .iter()
            .map(|value| (*value != "-").then(|| (*value).to_string()))
            .collect()
    }

    #[test]
    fn the_rows_of_a_catalog_are_nodes() {
        let nodes = objects(&[
            row(&["BASE TABLE", "a", "-"]),
            row(&["VIEW", "b"]),
            row(&["routine", "c", "function"]),
            row(&["-", "none"]),
        ]);

        assert_eq!(
            nodes
                .iter()
                .map(|node| (node.kind, node.name.as_str(), node.has_children))
                .collect::<Vec<_>>(),
            [
                (NodeKind::Table, "a", true),
                (NodeKind::View, "b", true),
                (NodeKind::Routine, "c", false)
            ]
        );
        assert_eq!(nodes[2].detail, "function");
    }

    #[test]
    fn a_table_has_columns_and_indexes() {
        let nodes = table(
            &[
                row(&["id", "int", "NO", "t", "-", "nextval('x')"]),
                row(&["owner", "int", "YES", "f", "public.people.id", "-"]),
                row(&["owner", "int", "YES", "f", "public.other.id", "-"]),
            ],
            &[row(&["a_owner", "owner, id", "1"])],
        );

        assert_eq!(nodes.len(), 3);
        assert_eq!(
            nodes[0].column,
            Some(ColumnInfo {
                name: "id".into(),
                type_name: "int".into(),
                nullable: false,
                primary_key: true,
                foreign_key: None,
                default: Some("nextval('x')".into()),
            })
        );
        assert_eq!(nodes[2].detail, "unique (owner, id)");
        assert_eq!(
            create_table(EngineKind::Postgres, &["public", "a\"b"], &nodes),
            "CREATE TABLE \"public\".\"a\"\"b\" (\n  \"id\" int DEFAULT nextval('x') NOT NULL,\n  \
             \"owner\" int,\n  PRIMARY KEY (\"id\"),\n  \
             FOREIGN KEY (\"owner\") REFERENCES \"public\".\"people\" (\"id\")\n);\n\
             -- CREATE UNIQUE INDEX \"a_owner\" ON \"public\".\"a\"\"b\" (owner, id);"
        );
    }

    #[test]
    fn the_columns_are_joined_by_table() {
        let tables = grouped(&[
            row(&["s", "a", "x", "int", "NO"]),
            row(&["s", "a", "y", "text", "YES"]),
            row(&["s", "b", "x", "int", "NO"]),
        ]);

        assert_eq!(tables.len(), 2);
        assert_eq!(tables[0].columns.len(), 2);
        assert!(tables[0].columns[1].nullable);
    }

    #[test]
    fn a_name_does_not_leave_its_quotes() {
        assert_eq!(quote_name(EngineKind::SqlServer, "a]b"), "[a]]b]");
        assert_eq!(quote_name(EngineKind::MySql, "a`b"), "`a``b`");
        assert_eq!(quote_text(EngineKind::MySql, "a\\'b"), "'a\\\\''b'");
        assert_eq!(quote_text(EngineKind::Postgres, "a\\'b"), "E'a\\\\''b'");
        assert_eq!(quote_text(EngineKind::Sqlite, "a\\'b"), "'a\\''b'");

        // and what is written is read as one text again
        for engine in [
            EngineKind::Postgres,
            EngineKind::MySql,
            EngineKind::Sqlite,
            EngineKind::SqlServer,
        ] {
            for bad in ["'; DROP TABLE a; --", "\\'; DROP TABLE a; --", "\\", "''\\''"] {
                let text = format!("SELECT {}", quote_text(engine, bad));

                assert_eq!(super::super::script::split(engine, &text).len(), 1, "{text}");
                assert_eq!(
                    super::super::risk::classify(engine, &text),
                    super::super::risk::Risk::Read
                );
            }
        }
    }
}
