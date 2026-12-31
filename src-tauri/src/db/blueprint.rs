//! What a schema is made of besides its columns: its indexes, its keys whole, and its views,
//! routines and triggers with their code. It is what a diagram of it is drawn with.
//!
//! Each engine says it in its own catalog; the rows it is asked for have the same shape in
//! all of them, and are put together here.

use serde::Serialize;

use super::error::{DbError, Trouble};
use super::settings::EngineKind;
use super::tree::{self, named, quote_text, NodeKind, Row, Step};

/// The most rows of each part. Beyond it a diagram says nothing to anybody.
const MOST: usize = 20_000;

/// What is asked for apart: a server that does not let one be read may let the others.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Part {
    /// Schema, table, index, whether it is unique, whether it is the key, and a column; a
    /// yes after it when that column is an expression.
    Indexes,
    /// Schema, table, name, column, the schema, the table and the column it points at, what
    /// is done when that one goes, and when it changes.
    Keys,
    /// What it is told apart by, schema, name, kind, what it returns, code, and its table.
    Routines,
    /// What the routine is told apart by, the way it goes, name and type.
    Parameters,
    /// Schema, name and a value.
    Enums,
}

/// A part, and what it is asked with.
pub(super) type Question = (Part, String);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexInfo {
    pub schema: String,
    pub table: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub name: String,
    pub is_unique: bool,
    pub is_primary: bool,
    pub columns: Vec<IndexColumn>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexColumn {
    pub text: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_expression: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyInfo {
    pub schema: String,
    pub table: String,
    pub columns: Vec<String>,
    pub to_schema: String,
    pub to_table: String,
    /// Empty when it points at the key of that table, and does not say which it is.
    pub to_columns: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub on_delete: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub on_update: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineInfo {
    pub schema: String,
    pub name: String,
    /// `view`, `function`, `procedure` or `trigger`.
    pub kind: String,
    pub parameters: Vec<ParameterInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub returns: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    /// The table a trigger is of, in its schema.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub on: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParameterInfo {
    /// `in`, `out` or `inout`.
    pub direction: String,
    pub name: String,
    #[serde(rename = "type")]
    pub type_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnumInfo {
    pub schema: String,
    pub name: String,
    pub values: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Blueprint {
    pub indexes: Vec<IndexInfo>,
    pub keys: Vec<KeyInfo>,
    pub routines: Vec<RoutineInfo>,
    pub enums: Vec<EnumInfo>,
    /// What the server did not let be read.
    pub missing: Vec<Part>,
}

/// Whether what went wrong is only of the question: the session goes on, and the rest can be
/// asked.
pub(super) fn is_of_one(error: &DbError) -> bool {
    matches!(error.kind, Trouble::Server | Trouble::Unsupported)
}

fn some(row: &Row, index: usize) -> Option<String> {
    Some(tree::text(row, index).trim().to_string()).filter(|text| !text.is_empty())
}

fn is_yes(row: &Row, index: usize) -> bool {
    matches!(
        tree::text(row, index).to_ascii_lowercase().as_str(),
        "1" | "t" | "true" | "yes"
    )
}

/// What is done with a key, as the diagrams say it; nothing for what is always done.
fn action(row: &Row, index: usize) -> Option<String> {
    let said = tree::text(row, index).to_ascii_lowercase().replace('_', " ");

    match said.as_str() {
        "c" | "cascade" => Some("cascade"),
        "n" | "set null" => Some("set null"),
        "d" | "set default" => Some("set default"),
        "r" | "restrict" => Some("restrict"),
        _ => None,
    }
    .map(String::from)
}

impl Blueprint {
    /// Puts the rows of a part in their place. The ones of a same thing come together.
    pub(super) fn take(&mut self, part: Part, rows: &[Row]) {
        let mut last: Option<[String; 3]> = None;
        let mut is_new = |row: &Row, by: [usize; 3]| {
            let key = by.map(|index| tree::text(row, index).to_string());
            let is_new = last.as_ref() != Some(&key);

            last = Some(key);

            is_new
        };
        let of = |row: &Row, index| tree::text(row, index).to_string();

        for row in rows.iter().take(MOST) {
            match part {
                Part::Indexes => {
                    if is_new(row, [0, 1, 2]) {
                        self.indexes.push(IndexInfo {
                            schema: of(row, 0),
                            table: of(row, 1),
                            // the name SQLite gives by itself cannot be given by a person
                            name: some(row, 2)
                                .filter(|name| !name.starts_with("sqlite_autoindex_"))
                                .unwrap_or_default(),
                            is_unique: is_yes(row, 3),
                            is_primary: is_yes(row, 4),
                            columns: Vec::new(),
                        });
                    }
                    if let (Some(index), Some(text)) = (self.indexes.last_mut(), some(row, 5)) {
                        index.columns.push(IndexColumn {
                            text,
                            is_expression: is_yes(row, 6),
                        });
                    }
                }
                Part::Keys => {
                    if is_new(row, [0, 1, 2]) {
                        self.keys.push(KeyInfo {
                            schema: of(row, 0),
                            table: of(row, 1),
                            columns: Vec::new(),
                            to_schema: of(row, 4),
                            to_table: of(row, 5),
                            to_columns: Vec::new(),
                            on_delete: action(row, 7),
                            on_update: action(row, 8),
                        });
                    }
                    if let Some(key) = self.keys.last_mut() {
                        key.columns.extend(some(row, 3));
                        key.to_columns.extend(some(row, 6));
                    }
                }
                Part::Enums => {
                    if is_new(row, [0, 1, 1]) {
                        self.enums.push(EnumInfo {
                            schema: of(row, 0),
                            name: of(row, 1),
                            values: Vec::new(),
                        });
                    }
                    if let Some(one) = self.enums.last_mut() {
                        one.values.push(of(row, 2));
                    }
                }
                Part::Routines | Part::Parameters => {}
            }
        }
    }

    /// The routines, each with its parameters: these come in a list of their own.
    pub(super) fn take_routines(&mut self, rows: &[Row], parameters: &[Row]) {
        let mut taken: std::collections::HashMap<&str, Vec<ParameterInfo>> =
            std::collections::HashMap::new();

        for row in parameters.iter().take(MOST) {
            let direction = match tree::text(row, 1).to_ascii_lowercase().as_str() {
                "o" | "out" => "out",
                "b" | "inout" => "inout",
                _ => "in",
            };

            taken.entry(tree::text(row, 0)).or_default().push(ParameterInfo {
                direction: direction.to_string(),
                name: tree::text(row, 2).trim_start_matches('@').to_string(),
                type_name: tree::text(row, 3).to_string(),
            });
        }

        self.routines.extend(rows.iter().take(MOST).map(|row| RoutineInfo {
            schema: tree::text(row, 1).to_string(),
            name: tree::text(row, 2).to_string(),
            kind: tree::text(row, 3).to_ascii_lowercase(),
            parameters: taken.remove(tree::text(row, 0)).unwrap_or_default(),
            returns: some(row, 4),
            body: some(row, 5),
            on: some(row, 6),
        }));
    }
}

pub(super) fn postgres(path: &[Step]) -> Vec<Question> {
    let filter = match named(path, NodeKind::Schema) {
        Some(schema) => format!("n.nspname = {}", quote_text(EngineKind::Postgres, schema)),
        None => "n.nspname = ANY (current_schemas(false))".to_string(),
    };
    // what an extension brought is not of who made the schema
    let own = |catalog: &str, id: &str| {
        format!(
            "NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend e WHERE e.deptype = 'e' \
             AND e.classid = 'pg_catalog.{catalog}'::regclass AND e.objid = {id})"
        )
    };
    let (own_routine, own_class) = (own("pg_proc", "p.oid"), own("pg_class", "c.oid"));

    vec![
        (
            Part::Indexes,
            format!(
                "SELECT n.nspname, t.relname, i.relname, x.indisunique, x.indisprimary, \
                 coalesce(a.attname::text, pg_get_indexdef(x.indexrelid, k.at, true)), \
                 a.attname IS NULL \
                 FROM pg_catalog.pg_index x \
                 JOIN pg_catalog.pg_class t ON t.oid = x.indrelid \
                 JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid \
                 JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace \
                 CROSS JOIN LATERAL generate_series(1, \
                   coalesce((to_jsonb(x) ->> 'indnkeyatts')::int, x.indnatts)) AS k(at) \
                 LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid \
                   AND a.attnum = x.indkey[k.at - 1] AND a.attnum <> 0 \
                 WHERE {filter} ORDER BY n.nspname, t.relname, i.relname, k.at LIMIT {MOST}"
            ),
        ),
        (
            Part::Keys,
            format!(
                "SELECT n.nspname, t.relname, f.conname, a.attname, rn.nspname, rt.relname, \
                 ra.attname, f.confdeltype, f.confupdtype \
                 FROM pg_catalog.pg_constraint f \
                 JOIN pg_catalog.pg_class t ON t.oid = f.conrelid \
                 JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace \
                 JOIN pg_catalog.pg_class rt ON rt.oid = f.confrelid \
                 JOIN pg_catalog.pg_namespace rn ON rn.oid = rt.relnamespace \
                 CROSS JOIN LATERAL unnest(f.conkey, f.confkey) WITH ORDINALITY AS k(own, other, at) \
                 JOIN pg_catalog.pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = k.own \
                 JOIN pg_catalog.pg_attribute ra ON ra.attrelid = f.confrelid AND ra.attnum = k.other \
                 WHERE f.contype = 'f' AND {filter} \
                 ORDER BY n.nspname, t.relname, f.conname, k.at LIMIT {MOST}"
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT 'v' || c.oid, n.nspname, c.relname, 'view', NULL, \
                 pg_get_viewdef(c.oid, true), NULL FROM pg_catalog.pg_class c \
                 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace \
                 WHERE c.relkind IN ('v', 'm') AND {filter} AND {own_class} \
                 ORDER BY n.nspname, c.relname LIMIT {MOST}"
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT p.oid, n.nspname, p.proname, \
                 CASE WHEN pg_get_function_result(p.oid) IS NULL THEN 'procedure' ELSE 'function' END, \
                 pg_get_function_result(p.oid), pg_get_functiondef(p.oid), NULL \
                 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace \
                 WHERE p.prosrc <> 'aggregate_dummy' AND {filter} AND {own_routine} \
                 ORDER BY n.nspname, p.proname, p.oid LIMIT {MOST}"
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT 't' || g.oid, n.nspname, g.tgname, 'trigger', NULL, \
                 pg_get_triggerdef(g.oid, true), t.relname FROM pg_catalog.pg_trigger g \
                 JOIN pg_catalog.pg_class t ON t.oid = g.tgrelid \
                 JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace \
                 WHERE NOT g.tgisinternal AND {filter} \
                 ORDER BY n.nspname, t.relname, g.tgname LIMIT {MOST}"
            ),
        ),
        (
            Part::Parameters,
            // the columns of what returns a table are already in what it returns
            format!(
                "SELECT p.oid, k.mode, coalesce(nullif(k.name, ''), 'arg' || k.at), \
                 format_type(k.type, NULL) \
                 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace \
                 CROSS JOIN LATERAL unnest(coalesce(p.proallargtypes, p.proargtypes::oid[]), \
                   p.proargmodes, p.proargnames) WITH ORDINALITY AS k(type, mode, name, at) \
                 WHERE k.type IS NOT NULL AND coalesce(k.mode, 'i') <> 't' AND {filter} \
                 AND {own_routine} ORDER BY p.oid, k.at LIMIT {MOST}"
            ),
        ),
        (
            Part::Enums,
            format!(
                "SELECT n.nspname, y.typname, e.enumlabel FROM pg_catalog.pg_enum e \
                 JOIN pg_catalog.pg_type y ON y.oid = e.enumtypid \
                 JOIN pg_catalog.pg_namespace n ON n.oid = y.typnamespace \
                 WHERE {filter} ORDER BY n.nspname, y.typname, e.enumsortorder LIMIT {MOST}"
            ),
        ),
    ]
}

pub(super) fn sql_server(path: &[Step]) -> Vec<Question> {
    let before = named(path, NodeKind::Database)
        .map(|name| format!("{}.", tree::quote_name(EngineKind::SqlServer, name)))
        .unwrap_or_default();
    let filter = match named(path, NodeKind::Schema) {
        Some(schema) => format!("s.name = {}", quote_text(EngineKind::SqlServer, schema)),
        None => "o.is_ms_shipped = 0".to_string(),
    };
    let type_of = |of: &str| {
        format!(
            "t.name + CASE \
             WHEN t.name IN ('nvarchar', 'nchar') THEN '(' + CASE {of}.max_length WHEN -1 THEN 'max' \
               ELSE CONVERT(varchar, {of}.max_length / 2) END + ')' \
             WHEN t.name IN ('varchar', 'char', 'varbinary', 'binary') THEN '(' + \
               CASE {of}.max_length WHEN -1 THEN 'max' ELSE CONVERT(varchar, {of}.max_length) END + ')' \
             WHEN t.name IN ('decimal', 'numeric') THEN '(' + CONVERT(varchar, {of}.precision) + ',' \
               + CONVERT(varchar, {of}.scale) + ')' ELSE '' END"
        )
    };
    let returned = type_of("r");
    let taken = type_of("p");

    vec![
        (
            Part::Indexes,
            format!(
                "SELECT TOP {MOST} s.name, o.name, i.name, i.is_unique, i.is_primary_key, c.name, 0 \
                 FROM {before}sys.indexes i \
                 JOIN {before}sys.index_columns k ON k.object_id = i.object_id AND k.index_id = i.index_id \
                 JOIN {before}sys.columns c ON c.object_id = k.object_id AND c.column_id = k.column_id \
                 JOIN {before}sys.objects o ON o.object_id = i.object_id \
                 JOIN {before}sys.schemas s ON s.schema_id = o.schema_id \
                 WHERE o.type = 'U' AND i.name IS NOT NULL AND k.is_included_column = 0 AND {filter} \
                 ORDER BY s.name, o.name, i.name, k.key_ordinal"
            ),
        ),
        (
            Part::Keys,
            format!(
                "SELECT TOP {MOST} s.name, o.name, f.name, c.name, rs.name, ro.name, rc.name, \
                 f.delete_referential_action_desc, f.update_referential_action_desc \
                 FROM {before}sys.foreign_keys f \
                 JOIN {before}sys.foreign_key_columns k ON k.constraint_object_id = f.object_id \
                 JOIN {before}sys.objects o ON o.object_id = f.parent_object_id \
                 JOIN {before}sys.schemas s ON s.schema_id = o.schema_id \
                 JOIN {before}sys.columns c ON c.object_id = k.parent_object_id \
                   AND c.column_id = k.parent_column_id \
                 JOIN {before}sys.objects ro ON ro.object_id = f.referenced_object_id \
                 JOIN {before}sys.schemas rs ON rs.schema_id = ro.schema_id \
                 JOIN {before}sys.columns rc ON rc.object_id = k.referenced_object_id \
                   AND rc.column_id = k.referenced_column_id \
                 WHERE {filter} ORDER BY s.name, o.name, f.name, k.constraint_column_id"
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT TOP {MOST} o.object_id, s.name, o.name, \
                 CASE o.type WHEN 'V' THEN 'view' WHEN 'P' THEN 'procedure' WHEN 'TR' THEN 'trigger' \
                   ELSE 'function' END, \
                 CASE WHEN o.type IN ('IF', 'TF') THEN 'table' ELSE \
                   (SELECT {returned} FROM {before}sys.parameters r \
                     JOIN {before}sys.types t ON t.user_type_id = r.user_type_id \
                     WHERE r.object_id = o.object_id AND r.parameter_id = 0) END, \
                 m.definition, po.name \
                 FROM {before}sys.objects o \
                 JOIN {before}sys.schemas s ON s.schema_id = o.schema_id \
                 LEFT JOIN {before}sys.sql_modules m ON m.object_id = o.object_id \
                 LEFT JOIN {before}sys.objects po ON po.object_id = o.parent_object_id \
                 WHERE o.type IN ('V', 'P', 'TR', 'FN', 'IF', 'TF') AND {filter} \
                 ORDER BY CASE o.type WHEN 'V' THEN 0 WHEN 'TR' THEN 2 ELSE 1 END, s.name, o.name"
            ),
        ),
        (
            Part::Parameters,
            format!(
                "SELECT TOP {MOST} p.object_id, CASE p.is_output WHEN 1 THEN 'out' ELSE 'in' END, \
                 p.name, {taken} \
                 FROM {before}sys.parameters p \
                 JOIN {before}sys.objects o ON o.object_id = p.object_id \
                 JOIN {before}sys.schemas s ON s.schema_id = o.schema_id \
                 JOIN {before}sys.types t ON t.user_type_id = p.user_type_id \
                 WHERE p.parameter_id > 0 AND {filter} ORDER BY p.object_id, p.parameter_id"
            ),
        ),
    ]
}

pub(super) fn mysql(path: &[Step]) -> Vec<Question> {
    let database = named(path, NodeKind::Database)
        .map_or("DATABASE()".to_string(), |name| quote_text(EngineKind::MySql, name));

    vec![
        (
            Part::Indexes,
            format!(
                "SELECT TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, NON_UNIQUE = 0, \
                 INDEX_NAME = 'PRIMARY', COLUMN_NAME, 0 FROM information_schema.STATISTICS \
                 WHERE TABLE_SCHEMA = {database} \
                 ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX LIMIT {MOST}"
            ),
        ),
        (
            Part::Keys,
            format!(
                "SELECT k.TABLE_SCHEMA, k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME, \
                 k.REFERENCED_TABLE_SCHEMA, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, \
                 r.DELETE_RULE, r.UPDATE_RULE FROM information_schema.KEY_COLUMN_USAGE k \
                 JOIN information_schema.REFERENTIAL_CONSTRAINTS r \
                   ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA \
                   AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME \
                 WHERE k.TABLE_SCHEMA = {database} AND k.REFERENCED_TABLE_NAME IS NOT NULL \
                 ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION LIMIT {MOST}"
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT CONCAT('view.', TABLE_NAME), TABLE_SCHEMA, TABLE_NAME, 'view', NULL, \
                 VIEW_DEFINITION, NULL FROM information_schema.VIEWS \
                 WHERE TABLE_SCHEMA = {database} ORDER BY TABLE_NAME LIMIT {MOST}"
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT CONCAT(ROUTINE_TYPE, '.', SPECIFIC_NAME), ROUTINE_SCHEMA, ROUTINE_NAME, \
                 ROUTINE_TYPE, IF(ROUTINE_TYPE = 'FUNCTION', DTD_IDENTIFIER, NULL), \
                 ROUTINE_DEFINITION, NULL FROM information_schema.ROUTINES \
                 WHERE ROUTINE_SCHEMA = {database} ORDER BY ROUTINE_NAME LIMIT {MOST}"
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT CONCAT('trigger.', TRIGGER_NAME), TRIGGER_SCHEMA, TRIGGER_NAME, 'trigger', \
                 NULL, CONCAT('CREATE TRIGGER `', TRIGGER_NAME, '` ', ACTION_TIMING, ' ', \
                 EVENT_MANIPULATION, ' ON `', EVENT_OBJECT_TABLE, '` FOR EACH ROW\\n', \
                 ACTION_STATEMENT), EVENT_OBJECT_TABLE FROM information_schema.TRIGGERS \
                 WHERE TRIGGER_SCHEMA = {database} ORDER BY TRIGGER_NAME LIMIT {MOST}"
            ),
        ),
        (
            Part::Parameters,
            format!(
                "SELECT CONCAT(ROUTINE_TYPE, '.', SPECIFIC_NAME), PARAMETER_MODE, PARAMETER_NAME, \
                 DTD_IDENTIFIER FROM information_schema.PARAMETERS \
                 WHERE SPECIFIC_SCHEMA = {database} AND ORDINAL_POSITION > 0 \
                 ORDER BY SPECIFIC_NAME, ROUTINE_TYPE, ORDINAL_POSITION LIMIT {MOST}"
            ),
        ),
    ]
}

pub(super) fn sqlite(path: &[Step]) -> Vec<Question> {
    let name = named(path, NodeKind::Database).unwrap_or("main");
    let database = quote_text(EngineKind::Sqlite, name);
    let tables = format!(
        "(SELECT name FROM {}.sqlite_master WHERE type = 'table') t",
        tree::quote_name(EngineKind::Sqlite, name)
    );

    vec![
        (
            Part::Indexes,
            format!(
                "SELECT {database}, t.name, i.name, i.\"unique\", i.origin = 'pk', \
                 coalesce(k.name, '?'), k.name IS NULL FROM {tables} \
                 JOIN pragma_index_list(t.name, {database}) i \
                 JOIN pragma_index_info(i.name, {database}) k \
                 ORDER BY t.name, i.name, k.seqno LIMIT {MOST}"
            ),
        ),
        (
            Part::Keys,
            format!(
                "SELECT {database}, t.name, f.id, f.\"from\", {database}, f.\"table\", f.\"to\", \
                 f.on_delete, f.on_update FROM {tables} \
                 JOIN pragma_foreign_key_list(t.name, {database}) f \
                 ORDER BY t.name, f.id, f.seq LIMIT {MOST}"
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT type || '.' || name, {database}, name, type, NULL, sql, \
                 CASE type WHEN 'trigger' THEN tbl_name END FROM {}.sqlite_master \
                 WHERE type IN ('view', 'trigger') ORDER BY type DESC, name LIMIT {MOST}",
                tree::quote_name(EngineKind::Sqlite, name)
            ),
        ),
    ]
}

pub(super) fn iris(path: &[Step]) -> Vec<Question> {
    // each class brings a query of its own, that nobody wrote: it is not told
    let of = |column: &str| match named(path, NodeKind::Schema) {
        Some(schema) => format!("{column} = {}", quote_text(EngineKind::Iris, schema)),
        None => format!("NOT {column} %STARTSWITH '%' AND {column} <> 'INFORMATION_SCHEMA'"),
    };

    vec![
        (
            Part::Indexes,
            format!(
                "SELECT TOP {MOST} TABLE_SCHEMA AS c1, TABLE_NAME AS c2, INDEX_NAME AS c3, \
                 CASE NON_UNIQUE WHEN 0 THEN 1 ELSE 0 END AS c4, PRIMARY_KEY AS c5, \
                 COLUMN_NAME AS c6, 0 AS c7 FROM INFORMATION_SCHEMA.INDEXES WHERE {} \
                 ORDER BY TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, ORDINAL_POSITION",
                of("TABLE_SCHEMA")
            ),
        ),
        (
            Part::Keys,
            format!(
                "SELECT TOP {MOST} k.TABLE_SCHEMA AS c1, k.TABLE_NAME AS c2, \
                 k.CONSTRAINT_NAME AS c3, k.COLUMN_NAME AS c4, k.REFERENCED_TABLE_SCHEMA AS c5, \
                 k.REFERENCED_TABLE_NAME AS c6, k.REFERENCED_COLUMN_NAME AS c7, \
                 r.DELETE_RULE AS c8, r.UPDATE_RULE AS c9 \
                 FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k \
                 LEFT JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r \
                   ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA \
                   AND r.CONSTRAINT_TABLE_NAME = k.TABLE_NAME \
                   AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME \
                 WHERE k.REFERENCED_TABLE_NAME IS NOT NULL AND {} \
                 ORDER BY k.TABLE_SCHEMA, k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION",
                of("k.TABLE_SCHEMA")
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT TOP {MOST} 'view.' || TABLE_SCHEMA || '.' || TABLE_NAME AS c1, \
                 TABLE_SCHEMA AS c2, TABLE_NAME AS c3, 'view' AS c4, NULL AS c5, \
                 VIEW_DEFINITION AS c6 FROM INFORMATION_SCHEMA.VIEWS WHERE {} \
                 ORDER BY TABLE_SCHEMA, TABLE_NAME",
                of("TABLE_SCHEMA")
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT TOP {MOST} SPECIFIC_SCHEMA || '.' || SPECIFIC_NAME AS c1, \
                 ROUTINE_SCHEMA AS c2, ROUTINE_NAME AS c3, \
                 CASE WHEN DATA_TYPE IS NULL THEN 'procedure' ELSE 'function' END AS c4, \
                 DATA_TYPE AS c5, \
                 ROUTINE_DEFINITION AS c6 FROM INFORMATION_SCHEMA.ROUTINES \
                 WHERE ROUTINE_TYPE IN ('FUNCTION', 'PROCEDURE') \
                 AND NOT (ROUTINE_BODY = 'SQL' AND RIGHT(ROUTINE_NAME, 7) = '_Extent') AND {} \
                 ORDER BY ROUTINE_SCHEMA, ROUTINE_NAME",
                of("ROUTINE_SCHEMA")
            ),
        ),
        (
            Part::Routines,
            format!(
                "SELECT TOP {MOST} 'trigger.' || TABLE_NAME || '.' || TRIGGER_NAME AS c1, \
                 TABLE_SCHEMA AS c2, TRIGGER_NAME AS c3, 'trigger' AS c4, NULL AS c5, \
                 'CREATE TRIGGER ' || TRIGGER_NAME || ' ' || ACTION_TIMING || ' ' || \
                 EVENT_MANIPULATION || ' ON ' || TABLE_SCHEMA || '.' || TABLE_NAME || \
                 ' LANGUAGE OBJECTSCRIPT {{' || ACTION_STATEMENT || '}}' AS c6, TABLE_NAME AS c7 \
                 FROM INFORMATION_SCHEMA.TRIGGERS WHERE {} \
                 ORDER BY TABLE_SCHEMA, TABLE_NAME, TRIGGER_NAME",
                of("TABLE_SCHEMA")
            ),
        ),
        (
            Part::Parameters,
            format!(
                "SELECT TOP {MOST} SPECIFIC_SCHEMA || '.' || SPECIFIC_NAME AS c1, \
                 PARAMETER_MODE AS c2, PARAMETER_NAME AS c3, DATA_TYPE AS c4 \
                 FROM INFORMATION_SCHEMA.PARAMETERS WHERE PARAMETER_NAME <> '_isc_sp_ret_val' AND {} \
                 ORDER BY SPECIFIC_SCHEMA, SPECIFIC_NAME, ORDINAL_POSITION",
                of("SPECIFIC_SCHEMA")
            ),
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(rows: &[&[&str]]) -> Vec<Row> {
        rows.iter()
            .map(|row| {
                row.iter()
                    .map(|text| (*text != "-").then(|| (*text).to_string()))
                    .collect()
            })
            .collect()
    }

    #[test]
    fn a_key_of_two_columns_is_one() {
        let mut found = Blueprint::default();

        found.take(
            Part::Keys,
            &rows(&[
                &["s", "lines", "a", "order", "s", "orders", "id", "NO_ACTION", "SET_NULL"],
                &["s", "lines", "a", "year", "s", "orders", "year", "NO_ACTION", "SET_NULL"],
                &["s", "lines", "b", "item", "s", "items", "-", "c", "a"],
            ]),
        );

        assert_eq!(found.keys.len(), 2);
        assert_eq!(found.keys[0].columns, ["order", "year"]);
        assert_eq!(found.keys[0].to_columns, ["id", "year"]);
        assert_eq!(found.keys[0].on_delete, None);
        assert_eq!(found.keys[0].on_update.as_deref(), Some("set null"));
        // it does not say which column: the key of the other
        assert!(found.keys[1].to_columns.is_empty());
        assert_eq!(found.keys[1].on_delete.as_deref(), Some("cascade"));
    }

    #[test]
    fn the_parameters_go_with_their_routine() {
        let mut found = Blueprint::default();

        found.take_routines(
            &rows(&[
                &["1", "dbo", "close", "PROCEDURE", "-", "CREATE PROCEDURE …", "-"],
                &["2", "dbo", "close", "function", "int", "RETURN 1", "-"],
            ]),
            &rows(&[
                &["1", "in", "@month", "date"],
                &["1", "b", "total", "int"],
                &["9", "in", "nobody", "int"],
            ]),
        );

        assert_eq!(found.routines[0].kind, "procedure");
        assert_eq!(
            found.routines[0]
                .parameters
                .iter()
                .map(|one| (one.direction.as_str(), one.name.as_str()))
                .collect::<Vec<_>>(),
            [("in", "month"), ("inout", "total")]
        );
        assert!(found.routines[1].parameters.is_empty());
        assert_eq!(found.routines[1].returns.as_deref(), Some("int"));
    }
}
