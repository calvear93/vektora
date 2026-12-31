//! What a statement may do, told from its text before it is sent.
//!
//! This is the second lock of a connection that only reads. PostgreSQL, MySQL and SQLite
//! have a session that refuses to write, and that is the first. **SQL Server, IRIS, ODBC,
//! MongoDB and Redis have none: there, what is here is all there is.** So it only lets
//! pass what it knows to read, and what it does not know is a write. It cannot see inside
//! what the server keeps: a view, or a function of the database that writes when it is
//! asked, is not told apart where the session does not refuse it. A user of the server
//! that can only read is the one lock that needs no trust in this program.

use serde::{Deserialize, Serialize};

use super::mongo_shell;
use super::redis_line;
use super::script::{self, Piece};
use super::settings::EngineKind;

/// What a statement may do, from the least to the worst.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Risk {
    /// It only reads.
    Read,
    /// It writes, or it is not known what it does.
    Write,
    /// It changes or deletes every row of a table: it has no condition.
    WriteWithoutCondition,
    /// It takes away what cannot be brought back.
    Destroys,
}

/// What a statement may do, and why it is thought so.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Verdict {
    pub risk: Risk,
    /// What of it says so, in plain words. Empty for one that only reads.
    pub reason: String,
}

impl Verdict {
    pub(super) fn read() -> Self {
        Self {
            risk: Risk::Read,
            reason: String::new(),
        }
    }

    pub(super) fn write(reason: impl Into<String>) -> Self {
        Self {
            risk: Risk::Write,
            reason: reason.into(),
        }
    }

    pub(super) fn new(risk: Risk, reason: impl Into<String>) -> Self {
        Self {
            risk,
            reason: reason.into(),
        }
    }
}

/// What a statement may do.
pub fn classify(engine: EngineKind, statement: &str) -> Risk {
    judge(engine, statement).risk
}

/// What a statement may do, and why.
pub fn judge(engine: EngineKind, statement: &str) -> Verdict {
    if statement.contains('\0') {
        return Verdict::write("it has a letter that ends a text for some servers");
    }

    match engine {
        EngineKind::MongoDb => mongo_shell::judge(statement),
        EngineKind::Redis => redis_line::judge(statement),
        _ => Sql::new(engine, statement).judge(),
    }
}

/// A piece of a statement that is not a comment.
#[derive(Debug, Clone)]
struct Part {
    piece: Piece,
    /// A word in capitals; the name inside its quotes; the text as it is for the rest.
    text: String,
    /// How many parentheses it is in.
    depth: usize,
}

impl Part {
    fn is_symbol(&self, symbol: char) -> bool {
        self.piece == Piece::Symbol(symbol)
    }

    fn is_word(&self, word: &str) -> bool {
        self.piece == Piece::Word && self.text == word
    }

    fn is_one_of(&self, words: &[&str]) -> bool {
        self.piece == Piece::Word && words.contains(&self.text.as_str())
    }
}

/// The words that write, in any place of a statement where nothing says where one ends and
/// the next begins: SQL Server takes `SELECT 1 DELETE FROM a` as two. All of them are
/// reserved there, so none is the name of a column with no quotes.
const FORBIDDEN: &[&str] = &[
    "ADD", "ALTER", "BACKUP", "BULK", "CALL", "CHECKPOINT", "COMMENT", "CONVERSATION", "COPY",
    "CREATE", "DBCC", "DELETE", "DENY", "DIALOG", "DISTRIBUTED", "DROP", "DUMP", "EXEC", "EXECUTE",
    "GRANT", "IMPORT", "INSERT", "INTO", "KILL", "LOAD", "LOCK", "MERGE", "OPENDATASOURCE",
    "OPENQUERY", "OPENROWSET", "PURGE", "RECEIVE", "RECONFIGURE", "RENAME", "RESTORE", "REVERT",
    "REVOKE", "SETUSER", "SHUTDOWN", "TABLOCKX", "TRIGGER", "TRUNCATE", "TUNE", "UNLOAD",
    "UPDATE", "UPDATETEXT", "UPDLOCK", "UPSERT", "WRITETEXT", "XLOCK",
];

/// The words that write inside something that begins as a read, where a statement is known
/// to be only one.
const INSIDE: &[&str] = &["DELETE", "INSERT", "INTO", "LOCK", "MERGE", "SHARE", "UPDATE"];

/// What a transaction is begun and ended with. `WRITE` is not here.
const TRANSACTION: &[&str] = &[
    "ABORT", "AND", "BEGIN", "CHAIN", "COMMIT", "COMMITTED", "CONSISTENT", "DEFERRABLE",
    "DEFERRED", "END", "ISOLATION", "LEVEL", "NO", "NOT", "ONLY", "READ", "RELEASE",
    "REPEATABLE", "ROLLBACK", "SAVE", "SAVEPOINT", "SERIALIZABLE", "SNAPSHOT", "START", "TO",
    "TRAN", "TRANSACTION", "UNCOMMITTED", "WITH", "WORK",
];

/// The functions of PostgreSQL that do something a transaction that only reads lets do.
const POSTGRES_ACTS: &[&str] = &[
    "nextval", "setval", "set_config", "pg_cancel_backend", "pg_terminate_backend",
    "pg_reload_conf", "pg_rotate_logfile", "pg_promote", "pg_notify", "pg_switch_wal",
    "pg_create_restore_point", "pg_backup_start", "pg_backup_stop", "pg_start_backup",
    "pg_stop_backup", "pg_wal_replay_pause", "pg_wal_replay_resume", "pg_file_write",
    "pg_file_rename", "pg_file_unlink", "pg_file_sync", "pg_logfile_rotate",
    "pg_logical_emit_message", "pg_import_system_collations", "pg_stat_statements_reset",
    "pg_log_backend_memory_contexts",
    "pg_drop_replication_slot", "pg_logical_slot_get_changes",
    "pg_logical_slot_get_binary_changes",
    // these run a statement that is given as a text
    "query_to_xml", "query_to_xmlschema", "query_to_xml_and_xmlschema", "ts_stat", "ts_rewrite",
    "xpath_table", "connectby",
];
const POSTGRES_ACTS_BY_START: &[&str] = &[
    "dblink", "lo_", "pg_create_", "pg_replication_", "pg_copy_", "pg_sync_",
    "pg_advisory_unlock", "pg_stat_reset", "crosstab",
];

/// What a session of PostgreSQL may be told and still be the same to read and to be read.
const POSTGRES_SETTINGS: &[&str] = &[
    "APPLICATION_NAME", "BYTEA_OUTPUT", "CONSTRAINT_EXCLUSION", "CURSOR_TUPLE_FRACTION",
    "DATESTYLE", "EXTRA_FLOAT_DIGITS", "FROM_COLLAPSE_LIMIT", "GEQO", "HASH_MEM_MULTIPLIER",
    "IDLE_IN_TRANSACTION_SESSION_TIMEOUT", "INTERVALSTYLE", "JIT", "JOIN_COLLAPSE_LIMIT",
    "LOCK_TIMEOUT", "MAX_PARALLEL_WORKERS_PER_GATHER", "RANDOM_PAGE_COST", "SEARCH_PATH",
    "SEQ_PAGE_COST", "STATEMENT_TIMEOUT", "TIME", "TIMEZONE", "TRANSACTION", "WORK_MEM",
    "XMLOPTION",
];

/// The same for MySQL. `NAMES` and `SQL_MODE` are not here: they change where a quote ends.
const MYSQL_SETTINGS: &[&str] = &[
    "GROUP_CONCAT_MAX_LEN", "JOIN_BUFFER_SIZE", "LC_TIME_NAMES", "LOCK_WAIT_TIMEOUT",
    "MAX_EXECUTION_TIME", "MAX_HEAP_TABLE_SIZE", "MAX_STATEMENT_TIME", "OPTIMIZER_SWITCH",
    "PROFILING", "READ_BUFFER_SIZE", "SORT_BUFFER_SIZE", "SQL_BIG_SELECTS", "SQL_SELECT_LIMIT",
    "TIME_ZONE", "TMP_TABLE_SIZE", "TRANSACTION",
];

/// The same for SQL Server.
const SERVER_SETTINGS: &[&str] = &[
    "ANSI_DEFAULTS", "ANSI_NULLS", "ANSI_NULL_DFLT_OFF", "ANSI_NULL_DFLT_ON", "ANSI_PADDING",
    "ANSI_WARNINGS", "ARITHABORT", "ARITHIGNORE", "CONCAT_NULL_YIELDS_NULL", "DATEFIRST",
    "DATEFORMAT", "DEADLOCK_PRIORITY", "LANGUAGE", "LOCK_TIMEOUT", "NOCOUNT",
    "NUMERIC_ROUNDABORT", "QUOTED_IDENTIFIER", "ROWCOUNT", "SHOWPLAN_ALL", "SHOWPLAN_TEXT",
    "SHOWPLAN_XML", "STATISTICS", "TEXTSIZE", "TRANSACTION", "XACT_ABORT",
];

/// What a statement of SQL Server may begin with, and still only read.
const SERVER_STARTS: &[&str] = &[
    "BEGIN", "BREAK", "COMMIT", "CONTINUE", "DECLARE", "ELSE", "END", "IF", "PRINT", "RETURN",
    "ROLLBACK", "SAVE", "SELECT", "SET", "USE", "WHILE", "WITH",
];

/// The pragmas of SQLite that only tell, with something between parentheses or without it.
const PRAGMAS_ASKED: &[&str] = &[
    "COLLATION_LIST", "COMPILE_OPTIONS", "DATABASE_LIST", "FOREIGN_KEY_CHECK",
    "FOREIGN_KEY_LIST", "FUNCTION_LIST", "INDEX_INFO", "INDEX_LIST", "INDEX_XINFO",
    "INTEGRITY_CHECK", "MODULE_LIST", "PRAGMA_LIST", "QUICK_CHECK", "TABLE_INFO", "TABLE_LIST",
    "TABLE_XINFO",
];
/// The ones that tell when they are given nothing, and change when they are.
const PRAGMAS_ALONE: &[&str] = &[
    "APPLICATION_ID", "AUTO_VACUUM", "CACHE_SIZE", "DATA_VERSION", "ENCODING", "FOREIGN_KEYS",
    "FREELIST_COUNT", "JOURNAL_MODE", "JOURNAL_SIZE_LIMIT", "MAX_PAGE_COUNT", "MMAP_SIZE",
    "PAGE_COUNT", "PAGE_SIZE", "QUERY_ONLY", "SCHEMA_VERSION", "SYNCHRONOUS", "TEMP_STORE",
    "USER_VERSION",
];

/// What may be before a parenthesis with no function being called, and the types that have
/// a size.
const NOT_CALLS: &[&str] = &[
    "ALL", "AND", "ANY", "AS", "BETWEEN", "BY", "CASE", "CUBE", "DISTINCT", "ELSE", "EXCEPT",
    "EXISTS", "FETCH", "FILTER", "FIRST", "FROM", "HAVING", "IN", "INTERSECT", "IS", "JOIN",
    "KEEP", "LATERAL", "LIKE", "LIMIT", "MINUS", "NEXT", "NOT", "OF", "OFFSET", "ON", "OR",
    "OVER", "PARTITION", "PIVOT", "QUALIFY", "ROLLUP", "SELECT", "SETS", "SOME", "TABLE", "THEN",
    "TOP", "UNION", "UNPIVOT", "USING", "VALUES", "WHEN", "WHERE", "WITH", "WITHIN",
    // types
    "BIGINT", "BINARY", "BIT", "CHAR", "CHARACTER", "CLOB", "DATETIME", "DEC", "DECFLOAT",
    "DECIMAL", "DOUBLE", "FLOAT", "GRAPHIC", "INTEGER", "NCHAR", "NUMBER", "NUMERIC",
    "NVARCHAR", "NVARCHAR2", "RAW", "STRING", "TEXT", "TIME", "TIMESTAMP", "TIMESTAMP_LTZ",
    "TIMESTAMP_NTZ", "TIMESTAMP_TZ", "VARBINARY", "VARCHAR", "VARCHAR2", "VARYING",
];

/// The functions known to only give a value, whoever has them. Where a function of the
/// database may write (IRIS, ODBC) no other is let pass.
const KNOWN_FUNCTIONS: &[&str] = &[
    "ABS", "ACOS", "ADD_MONTHS", "ANY_VALUE", "APPROX_COUNT_DISTINCT", "ARRAY_AGG",
    "ARRAY_CONSTRUCT", "ARRAY_SIZE", "ASCII", "ASIN", "ATAN", "ATAN2", "AVG", "BITAND", "BITOR",
    "BITXOR", "CAST", "CEIL", "CEILING", "CHARINDEX", "CHARACTER_LENGTH", "CHAR_LENGTH", "CHR",
    "COALESCE", "COLLATE", "CONCAT", "CONCAT_WS", "CONTAINS", "CONVERT", "CORR", "COS", "COT",
    "COUNT", "COUNT_BIG", "COUNT_IF", "COVAR_POP", "COVAR_SAMP", "CUME_DIST", "CURDATE",
    "CURRENT_DATE", "CURRENT_TIME", "CURRENT_TIMESTAMP", "CURTIME", "DATALENGTH", "DATE",
    "DATEADD", "DATEDIFF", "DATEFROMPARTS", "DATENAME", "DATEPART", "DATE_PART", "DATE_TRUNC",
    "DAY", "DAYNAME", "DAYOFMONTH", "DAYOFWEEK", "DAYOFYEAR", "DAYS", "DECODE", "DEGREES",
    "DENSE_RANK", "DLIST", "EDITDISTANCE", "ENDSWITH", "EOMONTH", "EXACT", "EXP", "EXTERNAL",
    "EXTRACT", "FIND", "FIRST_VALUE", "FLATTEN", "FLOOR", "FORMAT", "FROM_TZ", "GETDATE",
    "GETUTCDATE", "GREATEST", "GROUPING", "GROUPING_ID", "GROUP_CONCAT", "HOUR", "IF",
    "IFF", "IFNULL", "INITCAP", "INSERT", "INSTR", "INTERNAL", "ISDATE", "ISNULL", "ISNUMERIC",
    "JSON_ARRAY", "JSON_ARRAYAGG", "JSON_EXISTS", "JSON_EXTRACT", "JSON_OBJECT",
    "JSON_OBJECTAGG", "JSON_QUERY", "JSON_TABLE", "JSON_VALUE", "JUSTIFY", "LAG", "LAST_DAY",
    "LAST_VALUE", "LCASE", "LEAD", "LEAST", "LEFT", "LEN", "LENGTH", "LENGTHB", "LEVENSHTEIN",
    "LIST", "LISTAGG", "LN", "LOCATE", "LOG", "LOG10", "LOWER", "LPAD", "LTRIM", "MAX", "MD5",
    "MEDIAN", "MICROSECOND", "MIN", "MINUTE", "MOD", "MONTH", "MONTHNAME", "MONTHS_BETWEEN",
    "NOW", "NTH_VALUE", "NTILE", "NULLIF", "NUMTODSINTERVAL", "NUMTOYMINTERVAL", "NVL", "NVL2",
    "OBJECT_CONSTRUCT", "OCTET_LENGTH", "PARSE_JSON", "PATINDEX", "PERCENTILE_CONT",
    "PERCENTILE_DISC", "PERCENT_RANK", "PI", "PLUS", "POSITION", "POWER", "QUARTER", "RADIANS",
    "RANK", "RATIO_TO_REPORT", "REGEXP_COUNT", "REGEXP_INSTR", "REGEXP_LIKE", "REGEXP_REPLACE",
    "REGEXP_SUBSTR", "REPEAT", "REPLACE", "REPLICATE", "REVERSE", "RIGHT", "ROUND", "ROW",
    "ROW_NUMBER", "RPAD", "RTRIM", "SECOND", "SIGN", "SIN", "SOUNDEX", "SPACE", "SPLIT",
    "SPLIT_PART", "SQLDATE", "SQLSTRING", "SQLUPPER", "SQRT", "STARTSWITH", "STDDEV",
    "STDDEV_POP", "STDDEV_SAMP", "STDEV", "STR", "STRING_AGG", "STRPOS", "STUFF", "SUBSTR",
    "SUBSTRB", "SUBSTRING", "SUM", "SYSDATE", "TAN", "TIMESTAMPADD", "TIMESTAMPDIFF",
    "TIMESTAMP_FORMAT", "TIME_SLICE", "TOCHAR", "TODATE", "TOTIMESTAMP", "TO_BINARY",
    "TO_BOOLEAN", "TO_CHAR", "TO_CLOB", "TO_DATE", "TO_DECIMAL", "TO_JSON", "TO_NCHAR",
    "TO_NUMBER", "TO_TIME", "TO_TIMESTAMP", "TO_TIMESTAMP_TZ", "TO_VARCHAR", "TRANSLATE",
    "TRIM", "TRUNC", "TRUNCATE", "TRY_CAST", "TRY_CONVERT", "TRY_TO_DATE", "TRY_TO_NUMBER",
    "UCASE", "UNICODE", "UNNEST", "UPPER", "VALUE", "VARCHAR_FORMAT", "VARIANCE", "VAR_POP",
    "VAR_SAMP", "WEEK", "WEEKDAY", "XMLAGG", "XMLELEMENT", "XMLQUERY", "XMLSERIALIZE", "YEAR",
    "ZEROIFNULL",
    // of IRIS, that go with a `$` or a `%` before them
    "EXTERNALCLASS", "INLIST", "LISTBUILD", "LISTFIND", "LISTFROMSTRING", "LISTGET",
    "LISTLENGTH", "LISTTOSTRING", "PIECE", "SIMILARITY",
];

/// A statement of SQL, looked at.
struct Sql {
    engine: EngineKind,
    parts: Vec<Part>,
    /// Every word of the text, quoted or not, in capitals.
    raw: Vec<String>,
    /// The words that have a parenthesis or a comment after them, wherever they are.
    raw_calls: Vec<String>,
    /// Whether another server could read it in another way.
    is_ambiguous: bool,
    is_executable: bool,
}

/// Whether a word writes, or does after a number it is stuck to: `1DELETE` is two things for
/// SQL Server.
fn is_or_ends_in_forbidden(word: &str) -> bool {
    let has_number = word.starts_with(|c: char| c.is_ascii_digit());

    FORBIDDEN
        .iter()
        .any(|known| word == *known || (has_number && word.ends_with(known)))
}

/// The words of a text that may be the name of a function, in a text or a comment as well.
fn raw_calls(statement: &str) -> Vec<String> {
    let is_name = |c: char| c.is_alphanumeric() || c == '_';

    statement
        .char_indices()
        .filter(|(_, letter)| matches!(letter, '(' | '/' | '-'))
        .filter_map(|(at, _)| {
            let before = statement[..at].trim_end().trim_end_matches(['"', '`', ']']);
            let name = &before[before.trim_end_matches(is_name).len()..];

            (!name.is_empty() && !name.starts_with(|c: char| c.is_ascii_digit()))
                .then(|| name.to_uppercase())
        })
        .collect()
}

impl Sql {
    fn new(engine: EngineKind, statement: &str) -> Self {
        let read = script::read(engine, statement);
        let mut depth = 0usize;
        let mut is_executable = false;
        let mut parts = Vec::with_capacity(read.tokens.len());

        for token in read.tokens {
            let text = &statement[token.start..token.end];
            let text = match token.piece {
                Piece::Comment => continue,
                Piece::Executable => {
                    is_executable = true;

                    continue;
                }
                Piece::Word => text.to_uppercase(),
                Piece::Quoted => text
                    .get(1..text.len().saturating_sub(1))
                    .unwrap_or_default()
                    .to_string(),
                _ => text.to_string(),
            };

            if token.piece == Piece::Symbol(')') {
                depth = depth.saturating_sub(1);
            }
            parts.push(Part {
                piece: token.piece,
                text,
                depth,
            });
            if token.piece == Piece::Symbol('(') {
                depth += 1;
            }
        }

        Self {
            engine,
            parts,
            raw: statement
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .filter(|word| !word.is_empty())
                .map(str::to_ascii_uppercase)
                .collect(),
            raw_calls: if read.is_ambiguous {
                raw_calls(statement)
            } else {
                Vec::new()
            },
            is_ambiguous: read.is_ambiguous,
            is_executable,
        }
    }

    fn word(&self, index: usize) -> &str {
        self.parts
            .get(index)
            .filter(|part| part.piece == Piece::Word)
            .map_or("", |part| &part.text)
    }

    fn is_symbol(&self, index: usize, symbol: char) -> bool {
        self.parts
            .get(index)
            .is_some_and(|part| part.is_symbol(symbol))
    }

    /// Whether a part is a name after a dot: `a.delete`.
    fn is_after_dot(&self, index: usize) -> bool {
        index > 0 && self.is_symbol(index - 1, '.')
    }

    /// Where the first word is: a read may be in parentheses.
    fn first(&self) -> usize {
        self.parts
            .iter()
            .position(|part| !part.is_symbol('('))
            .unwrap_or(0)
    }

    fn judge(&self) -> Verdict {
        let start = self.first();

        match self.reads(start) {
            Ok(()) => Verdict::read(),
            Err(reason) => self.worst(start, reason),
        }
    }

    /// Whether it only reads from a word on; the reason when it does not, or it is not
    /// known.
    fn reads(&self, start: usize) -> Result<(), String> {
        if self.is_executable {
            return Err("it has a comment that the server runs".into());
        }

        let first = self.word(start);

        if first.is_empty() {
            return Err("it does not begin with a word this program knows".into());
        }

        // a batch of SQL Server may have several, and all of it is looked at
        let is_several = self.engine != EngineKind::SqlServer
            && self
                .parts
                .iter()
                .position(|part| part.is_symbol(';'))
                .is_some_and(|end| self.parts[end..].iter().any(|part| !part.is_symbol(';')));

        if is_several {
            return Err("it has more than one statement".into());
        }

        match self.engine {
            EngineKind::Postgres => self.reads_postgres(start, first),
            EngineKind::MySql => self.reads_mysql(start, first),
            EngineKind::Sqlite => self.reads_sqlite(start, first),
            EngineKind::SqlServer => self.reads_server(),
            _ => self.reads_strictly(start, first),
        }
    }

    fn unknown<T>(first: &str) -> Result<T, String> {
        Err(format!("{first} is not known to only read"))
    }

    fn reads_postgres(&self, start: usize, first: &str) -> Result<(), String> {
        // `U&"set\0076al"` is a name that does not look as it is
        let is_coded = self.parts.windows(3).any(|parts| {
            parts[0].is_word("U") && parts[1].is_symbol('&') && parts[2].piece == Piece::Quoted
        });

        if is_coded {
            return Err("it has a name written with codes".into());
        }

        match first {
            "SELECT" | "WITH" | "VALUES" | "TABLE" | "DECLARE" => {
                self.has_none(start, INSIDE)?;
                self.calls_nothing_known(|name| {
                    POSTGRES_ACTS.contains(&name)
                        || (name != "lo_get"
                            && POSTGRES_ACTS_BY_START
                                .iter()
                                .any(|start| name.starts_with(start)))
                })
            }
            "SHOW" | "FETCH" | "CLOSE" | "MOVE" => Ok(()),
            "EXPLAIN" => {
                let (next, is_run) = self.after_explain(start + 1);

                if is_run {
                    self.reads(next)
                } else {
                    Ok(())
                }
            }
            "BEGIN" | "START" | "COMMIT" | "END" | "ROLLBACK" | "ABORT" | "SAVEPOINT"
            | "RELEASE" => self.is_transaction(start),
            "SET" => {
                let mut name = start + 1;

                if matches!(self.word(name), "SESSION" | "LOCAL") {
                    name += 1;
                }

                let setting = self.word(name);

                if !POSTGRES_SETTINGS.contains(&setting) && !setting.starts_with("ENABLE_") {
                    return Self::unknown(&format!("SET {setting}"));
                }
                self.has_none(start, &["WRITE", "SELECT"])
            }
            _ => Self::unknown(first),
        }
    }

    fn reads_mysql(&self, start: usize, first: &str) -> Result<(), String> {
        match first {
            "SELECT" | "WITH" | "VALUES" | "TABLE" => {
                self.has_none(start, INSIDE)?;
                self.calls_nothing_known(|name| {
                    matches!(name, "sys_exec" | "sys_eval" | "sys_set")
                })
            }
            "SHOW" | "USE" | "HELP" => Ok(()),
            // `ANALYZE UPDATE ...` of MariaDB does the update
            "EXPLAIN" | "DESCRIBE" | "DESC" | "ANALYZE" => {
                let mut next = start + 1;
                let mut is_run = first == "ANALYZE";

                loop {
                    match self.word(next) {
                        "ANALYZE" => {
                            is_run = true;
                            next += 1;
                        }
                        "EXTENDED" | "PARTITIONS" => next += 1,
                        "FORMAT" if self.is_symbol(next + 1, '=') => next += 3,
                        _ => break,
                    }
                }

                // `ANALYZE TABLE` writes what it finds
                if first == "ANALYZE" && self.word(next) == "TABLE" {
                    return Self::unknown("ANALYZE TABLE");
                }
                if is_run {
                    self.reads(next)
                } else {
                    Ok(())
                }
            }
            "BEGIN" | "START" | "COMMIT" | "ROLLBACK" | "SAVEPOINT" | "RELEASE" => {
                self.is_transaction(start)
            }
            "SET" => {
                self.has_none(start, INSIDE)?;

                // every one of what is set
                let mut is_name = true;

                for index in start + 1..self.parts.len() {
                    let part = &self.parts[index];

                    if part.depth == 0 && part.is_symbol(',') {
                        is_name = true;
                    } else if is_name {
                        let name = self.word(index);

                        if matches!(name, "SESSION" | "LOCAL" | "@@SESSION" | "@@LOCAL")
                            || part.is_symbol('.')
                        {
                            continue;
                        }

                        let is_own = name.starts_with('@') && !name.starts_with("@@");
                        let is_known =
                            MYSQL_SETTINGS.contains(&name.trim_start_matches("@@")) && name != "@";

                        if !is_own && !is_known {
                            return Self::unknown(&format!("SET {name}"));
                        }
                        if name == "TRANSACTION" {
                            return self.has_none(index, &["WRITE"]);
                        }
                        is_name = false;
                    }
                }

                Ok(())
            }
            _ => Self::unknown(first),
        }
    }

    fn reads_sqlite(&self, start: usize, first: &str) -> Result<(), String> {
        match first {
            "SELECT" | "WITH" | "VALUES" => {
                self.has_none(start, &["DELETE", "INSERT", "INTO", "UPDATE"])?;
                self.calls_nothing_known(|name| {
                    matches!(name, "load_extension" | "writefile" | "edit" | "fts3_tokenizer")
                })
            }
            "EXPLAIN" => {
                let next = if self.word(start + 1) == "QUERY" {
                    start + 3
                } else {
                    start + 1
                };

                // a pragma may act when it is only read
                if self.word(next) == "PRAGMA" {
                    self.reads_sqlite(next, "PRAGMA")
                } else {
                    Ok(())
                }
            }
            "PRAGMA" => {
                let mut name = start + 1;

                if self.is_symbol(name + 1, '.') {
                    name += 2;
                }

                let pragma = self.word(name);
                let is_alone = self.parts.len() == name + 1;
                let is_asked = is_alone || self.is_symbol(name + 1, '(');

                if (is_asked && PRAGMAS_ASKED.contains(&pragma))
                    || (is_alone && PRAGMAS_ALONE.contains(&pragma))
                {
                    Ok(())
                } else {
                    Self::unknown(&format!("PRAGMA {}", pragma.to_lowercase()))
                }
            }
            "BEGIN" | "COMMIT" | "END" | "ROLLBACK" | "SAVEPOINT" | "RELEASE" => {
                self.is_transaction(start)
            }
            _ => Self::unknown(first),
        }
    }

    /// A batch of SQL Server: every word of it counts, as one statement may come after
    /// another with nothing between them.
    fn reads_server(&self) -> Result<(), String> {
        if self.is_ambiguous {
            return Err("a line of a comment ends in a way that may hide what follows".into());
        }
        self.has_nothing_forbidden()?;

        let mut is_start = true;

        for (index, part) in self.parts.iter().enumerate() {
            if part.is_symbol(';') {
                is_start = true;

                continue;
            }
            if is_start && !part.is_symbol('(') {
                if !part.is_one_of(SERVER_STARTS) {
                    // a name alone at the beginning runs a procedure
                    return Self::unknown(&part.text);
                }
                is_start = false;
            }
            if part.is_word("SET") && !self.is_after_dot(index) {
                let name = self.word(index + 1);

                if !name.starts_with('@') && !SERVER_SETTINGS.contains(&name) {
                    return Self::unknown(&format!("SET {name}"));
                }
            }
            if part.is_word("NEXT") && self.word(index + 1) == "VALUE" {
                return Err("NEXT VALUE FOR moves a sequence".into());
            }
            if part.piece == Piece::Word
                && (part.text.starts_with("XP_") || part.text.starts_with("SP_"))
            {
                return Err(format!("{} is a procedure", part.text.to_lowercase()));
            }
        }

        Ok(())
    }

    /// Whoever it is: only what is known passes, functions as well.
    fn reads_strictly(&self, start: usize, first: &str) -> Result<(), String> {
        if self.is_ambiguous {
            // what looks like a text here may not be one for the server
            if let Some(word) = self
                .raw
                .iter()
                .find(|word| is_or_ends_in_forbidden(word))
            {
                return Err(format!(
                    "its quotes or comments may be read in another way, and it has {word}"
                ));
            }
            if let Some(word) = self.raw_calls.iter().find(|word| {
                !NOT_CALLS.contains(&word.as_str()) && !KNOWN_FUNCTIONS.contains(&word.as_str())
            }) {
                return Err(format!(
                    "its quotes or comments may be read in another way, and it may call {word}"
                ));
            }
        }

        let is_told = matches!(first, "SHOW" | "DESCRIBE" | "DESC");

        match first {
            "SELECT" | "WITH" | "VALUES" => {}
            "SHOW" | "DESCRIBE" | "DESC" if matches!(self.engine, EngineKind::Odbc | EngineKind::Jdbc) => {}
            // the one of Oracle writes the plan in a table
            "EXPLAIN" if self.word(start + 1) != "PLAN" => {
                let (next, _) = self.after_explain(start + 1);

                return self.reads(next);
            }
            _ => return Self::unknown(first),
        }

        for (index, part) in self.parts.iter().enumerate() {
            let is_only_shown = is_told && index == start + 1;

            if !is_only_shown {
                self.is_forbidden(index)?;
            }
            if part.is_symbol('$') && self.is_symbol(index + 1, '$') {
                return Err("it calls a function of a routine".into());
            }
            if part.is_word("NEXT") && self.word(index + 1) == "VALUE" {
                return Err("NEXT VALUE FOR moves a sequence".into());
            }
            if part.is_word("NEXTVAL") || part.text.eq_ignore_ascii_case("nextval") {
                return Err("NEXTVAL moves a sequence".into());
            }
            if self.is_symbol(index + 1, '(') && !self.is_known_call(index) {
                return Err(format!(
                    "`{}` is not a function this program knows",
                    part.text.to_lowercase()
                ));
            }
        }

        Ok(())
    }

    /// Whether what is before a parenthesis is known not to write.
    fn is_known_call(&self, index: usize) -> bool {
        let part = &self.parts[index];

        if !matches!(part.piece, Piece::Word | Piece::Quoted) {
            return true;
        }
        if self.is_after_dot(index) {
            return false;
        }

        let is_known = part.piece == Piece::Word
            && (NOT_CALLS.contains(&part.text.as_str())
                || KNOWN_FUNCTIONS.contains(&part.text.as_str()));

        is_known || self.is_name_of_columns(index)
    }

    /// Whether what is in parentheses after a name is the names of its columns:
    /// `WITH a (x, y) AS (...)`, `(...) AS a (x, y)`.
    fn is_name_of_columns(&self, index: usize) -> bool {
        let Some(before) = index.checked_sub(1).map(|before| &self.parts[before]) else {
            return false;
        };

        if before.is_word("AS") {
            return true;
        }
        if before.is_symbol(')') {
            return self.is_after_table(index);
        }

        let depth = self.parts[index].depth;
        let after = self.parts[index + 1..]
            .iter()
            .position(|part| part.is_symbol(')') && part.depth == depth)
            .map(|end| index + 1 + end + 1);

        (before.is_one_of(&["WITH", "RECURSIVE"]) || before.is_symbol(','))
            && after.is_some_and(|after| self.word(after) == "AS" && self.is_symbol(after + 1, '('))
    }

    /// Whether a name comes right after a table that is written in parentheses, and what
    /// follows is only names: `FROM (SELECT 1) t (x)`, and not `TOP (1) do_it(1)`.
    fn is_after_table(&self, index: usize) -> bool {
        let depth = self.parts[index].depth;
        let Some(open) = self.parts[..index]
            .iter()
            .rposition(|part| part.is_symbol('(') && part.depth == depth)
        else {
            return false;
        };
        let is_table = open.checked_sub(1).is_some_and(|before| {
            let before = &self.parts[before];

            before.is_one_of(&["FROM", "JOIN", "LATERAL", "APPLY"]) || before.is_symbol(',')
        }) && self.is_one_of(open + 1, &["SELECT", "VALUES", "WITH"]);

        is_table
            && self.parts[index + 2..]
                .iter()
                .take_while(|part| !part.is_symbol(')'))
                .enumerate()
                .all(|(at, part)| {
                    if at % 2 == 0 {
                        matches!(part.piece, Piece::Word | Piece::Quoted)
                    } else {
                        part.is_symbol(',')
                    }
                })
    }

    /// Where what is explained begins, and whether it is run to explain it.
    fn after_explain(&self, mut next: usize) -> (usize, bool) {
        let mut is_run = false;

        if self.is_symbol(next, '(') && !self.is_one_of(next + 1, &["SELECT", "WITH", "VALUES"]) {
            let depth = self.parts[next].depth;

            next += 1;
            while let Some(part) = self.parts.get(next) {
                next += 1;
                if part.is_symbol(')') && part.depth == depth {
                    break;
                }
                // an option in quotes is the same option
                is_run |= part.is_one_of(&["ANALYZE", "ANALYSE"]) || part.piece == Piece::Quoted;
            }
        } else {
            while self.is_one_of(next, &["ANALYZE", "ANALYSE", "VERBOSE"]) {
                is_run |= self.word(next) != "VERBOSE";
                next += 1;
            }
        }
        while self.is_symbol(next, '(') {
            next += 1;
        }

        (next, is_run)
    }

    fn is_one_of(&self, index: usize, words: &[&str]) -> bool {
        self.parts
            .get(index)
            .is_some_and(|part| part.is_one_of(words))
    }

    /// Whether it only begins or ends a transaction, and not one to write.
    fn is_transaction(&self, start: usize) -> Result<(), String> {
        if self.word(start) == "START" && self.word(start + 1) != "TRANSACTION" {
            return Self::unknown("START");
        }

        for (index, part) in self.parts.iter().enumerate().skip(start + 1) {
            let is_name = matches!(part.piece, Piece::Word | Piece::Quoted)
                && matches!(self.word(index - 1), "SAVEPOINT" | "TO" | "RELEASE")
                && index + 1 == self.parts.len();

            if !is_name && !part.is_one_of(TRANSACTION) && !part.is_symbol(',') {
                return Err(format!("{} is not known to only read", part.text));
            }
        }

        Ok(())
    }

    /// Whether it has none of some words, but as the name of something.
    fn has_none(&self, start: usize, words: &[&str]) -> Result<(), String> {
        for (index, part) in self.parts.iter().enumerate().skip(start) {
            if !part.is_one_of(words) || self.is_after_dot(index) {
                continue;
            }
            // `INSERT(text, 1, 2, 'x')` is a function of MySQL
            if part.text == "INSERT"
                && self.engine == EngineKind::MySql
                && self.is_symbol(index + 1, '(')
            {
                continue;
            }
            if part.text == "SHARE" && self.word(index.wrapping_sub(1)) != "FOR"
                && self.word(index.wrapping_sub(1)) != "KEY"
            {
                continue;
            }

            return Err(format!("it has {}", part.text));
        }

        Ok(())
    }

    fn has_nothing_forbidden(&self) -> Result<(), String> {
        (0..self.parts.len()).try_for_each(|index| self.is_forbidden(index))
    }

    /// Whether a word writes, where any word may begin a statement.
    fn is_forbidden(&self, index: usize) -> Result<(), String> {
        let part = &self.parts[index];

        if part.piece != Piece::Word {
            return Ok(());
        }

        // a letter this program takes as part of a word may not be one for the server
        let found = part
            .text
            .split(|c: char| !c.is_ascii())
            .find(|piece| FORBIDDEN.contains(piece));
        let Some(found) = found else {
            return Ok(());
        };
        let is_call = self.is_symbol(index + 1, '(')
            && self.engine != EngineKind::SqlServer
            && matches!(found, "INSERT" | "TRUNCATE");
        // `a INNER MERGE JOIN b`
        let is_join = found == "MERGE" && matches!(self.word(index + 1), "JOIN" | "UNION");
        // a name after a dot, for who only looks: `SELECT a.comment`
        let is_name = self.is_after_dot(index)
            && !matches!(
                self.parts.get(index.wrapping_sub(2)).map(|part| part.piece),
                None | Some(Piece::Number | Piece::Symbol(_))
            );

        if is_call || is_join || is_name {
            Ok(())
        } else {
            Err(format!("it has {found}"))
        }
    }

    /// Whether it calls none of some functions, by their names in small letters.
    fn calls_nothing_known(&self, is_one: impl Fn(&str) -> bool) -> Result<(), String> {
        for (index, part) in self.parts.iter().enumerate() {
            if matches!(part.piece, Piece::Word | Piece::Quoted)
                && self.is_symbol(index + 1, '(')
                && is_one(&part.text.to_lowercase())
            {
                return Err(format!("{} acts on the server", part.text.to_lowercase()));
            }
        }

        Ok(())
    }

    /// How bad something that is not a read is.
    fn worst(&self, start: usize, reason: String) -> Verdict {
        let first = self.word(start);
        let explained = matches!(first, "EXPLAIN" | "ANALYZE" | "DESCRIBE" | "DESC");
        let start = if explained { self.after_explain(start + 1).0 } else { start };
        let first = self.word(start);
        let has_raw = |words: &[&str]| self.raw.iter().any(|word| words.contains(&word.as_str()));
        let destroys =
            |what: &str| Verdict::new(Risk::Destroys, format!("{what} cannot be undone"));

        // what only makes a routine does nothing of what is in it
        let is_definition = matches!(first, "CREATE" | "ALTER")
            && self.parts.iter().skip(start + 1).take(12).any(|part| {
                part.is_one_of(&[
                    "PROCEDURE", "PROC", "FUNCTION", "TRIGGER", "EVENT", "PACKAGE", "RULE",
                ])
            });

        if is_definition {
            return Verdict::write(format!("{first} changes the database"));
        }
        // what is in a text, or in a comment that is run, may be a statement
        if self.is_executable
            || self.is_ambiguous
            || matches!(first, "DO" | "EXEC" | "EXECUTE" | "CALL" | "PREPARE" | "BEGIN" | "DECLARE")
            || self.parts.iter().any(|part| part.is_one_of(&["EXEC", "EXECUTE"]))
        {
            for word in ["DROP", "TRUNCATE", "XP_CMDSHELL"] {
                if has_raw(&[word]) {
                    return destroys(word);
                }
            }
        }
        if first == "CREATE"
            && self.word(start + 1) == "OR"
            && self.word(start + 2) == "REPLACE"
            && self.parts.iter().skip(start).take(6).any(|part| part.is_word("TABLE"))
        {
            return destroys("CREATE OR REPLACE TABLE");
        }
        if matches!(first, "PURGE" | "RESTORE" | "SHUTDOWN" | "FLASHBACK")
            || (first == "RESET" && self.engine == EngineKind::MySql)
        {
            return destroys(first);
        }

        let mut worst = Verdict::write(reason);

        for (index, part) in self.parts.iter().enumerate().skip(start) {
            let is_call = self.is_symbol(index + 1, '(');

            if self.is_after_dot(index) {
                continue;
            }
            if part.is_word("DROP") || (part.is_word("TRUNCATE") && !is_call) {
                return destroys(&part.text);
            }
            if part.is_one_of(&["DELETE", "UPDATE"])
                && self.is_statement(start, index)
                && !self.has_condition(index)
            {
                worst = Verdict::new(
                    Risk::WriteWithoutCondition,
                    format!("{} has no condition: it is for every row", part.text),
                );
            }
        }

        worst
    }

    /// Whether an `UPDATE` or a `DELETE` is one, and not part of something else
    /// (`ON DELETE CASCADE`, `GRANT UPDATE`, `ON CONFLICT DO UPDATE`).
    fn is_statement(&self, start: usize, index: usize) -> bool {
        const PARTS: &[&str] = &[
            "AFTER", "BEFORE", "DO", "FOR", "GRANT", "KEY", "MATCHED", "OF", "ON", "OR", "REVOKE",
            "THEN",
        ];

        if matches!(self.word(start), "GRANT" | "REVOKE" | "DENY" | "MERGE") {
            return false;
        }

        index == start
            || (!self.is_symbol(index - 1, ',') && !self.is_one_of(index - 1, PARTS))
            // `IF x THEN DELETE` of SQL Server has no `THEN`; one after it is of a `MERGE`
            || (self.word(index - 1) == "DO" && self.word(start) == "DO")
    }

    /// Whether an `UPDATE` or a `DELETE` says which rows it is for.
    fn has_condition(&self, index: usize) -> bool {
        const OTHERS: &[&str] = &[
            "ALTER", "CREATE", "DELETE", "DROP", "EXEC", "EXECUTE", "INSERT", "MERGE", "SELECT",
            "TRUNCATE", "UPDATE",
        ];

        let depth = self.parts[index].depth;
        let mut condition = Vec::new();
        let mut is_in = false;

        for part in &self.parts[index + 1..] {
            // it ends with its parentheses, or with another statement
            if part.depth < depth
                || part.is_symbol(')') && part.depth + 1 == depth
                || (part.depth == depth
                    && (part.is_symbol(';') || part.is_one_of(OTHERS)))
            {
                break;
            }
            if part.depth == depth && part.is_word("WHERE") {
                is_in = true;
            } else if part.depth == depth
                && part.is_one_of(&["RETURNING", "ORDER", "LIMIT", "OPTION"])
            {
                is_in = false;
            } else if is_in {
                condition.push(part);
            }
        }

        // brackets around all of it say nothing: `WHERE (1=1)` is `WHERE 1=1`
        let mut condition = condition.as_slice();

        while let [first, inner @ .., last] = condition {
            if !(first.is_symbol('(') && last.is_symbol(')')) || inner.iter().any(|part| part.depth <= first.depth && part.is_symbol(')')) {
                break;
            }
            condition = inner;
        }

        // one that is always true is none
        let is_nothing = match condition {
            [] => true,
            [one] => one.is_word("TRUE") || (one.piece == Piece::Number && one.text != "0"),
            [one, equal, other] => {
                equal.is_symbol('=')
                    && one.text == other.text
                    && one.piece == other.piece
                    && matches!(one.piece, Piece::Number | Piece::Text)
            }
            _ => false,
        };

        !is_nothing
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use EngineKind::{Iris, Jdbc, MySql, Odbc, Postgres, SqlServer, Sqlite};

    const ALL: [EngineKind; 7] = [Postgres, SqlServer, MySql, Sqlite, Iris, Odbc, Jdbc];

    #[track_caller]
    fn is(engine: EngineKind, risk: Risk, statements: &[&str]) {
        for statement in statements {
            let verdict = judge(engine, statement);

            assert_eq!(verdict.risk, risk, "{engine:?}: {statement} ({})", verdict.reason);
            assert_eq!(verdict.reason.is_empty(), risk == Risk::Read, "{statement}");
        }
    }

    #[test]
    fn a_plain_read_is_a_read_everywhere() {
        for engine in ALL {
            is(
                engine,
                Risk::Read,
                &[
                    "SELECT 1",
                    "select * from a where b = 'DROP TABLE x; DELETE FROM y'",
                    "SELECT \"delete\", \"update\" FROM \"insert\" -- DROP TABLE a",
                    "SELECT /* DELETE FROM a */ COUNT(*), MAX(b) FROM a GROUP BY c HAVING COUNT(*) > 1",
                    "WITH a (x, y) AS (SELECT 1, 2), b AS (SELECT * FROM a) SELECT * FROM b",
                    "SELECT REPLACE(a, 'x', 'y') FROM b ORDER BY 1",
                    "SELECT a FROM (SELECT b AS a FROM c) AS d WHERE a IN (1, 2) UNION ALL SELECT 3",
                    "(SELECT 1) UNION (SELECT 2)",
                ],
            );
        }
    }

    #[test]
    fn what_writes_does_so_everywhere() {
        for engine in ALL {
            is(
                engine,
                Risk::Write,
                &[
                    "INSERT INTO a VALUES (1)",
                    "insert into a select * from b",
                    "UPDATE a SET b = 1 WHERE c = 2",
                    "DELETE FROM a WHERE b = 1",
                    "DELETE FROM a WHERE (b = 1)",
                    "DELETE FROM a WHERE (b = 1) AND (c = 2)",
                    "DELETE FROM a WHERE (1 = 1) AND (c = 2)",
                    "/* SELECT */ DELETE FROM a WHERE b = 1",
                    "CREATE TABLE a (b int)",
                    "ALTER TABLE a ADD b int",
                    "GRANT DELETE, UPDATE ON a TO b",
                    "SELECT * INTO b FROM a",
                    "CALL p()",
                    "whatever is this",
                    "",
                    "-- nothing",
                    "1 + 1",
                    "SELECT 1\0",
                ],
            );
            is(
                engine,
                Risk::WriteWithoutCondition,
                &[
                    "UPDATE a SET b = 1",
                    "DELETE FROM a",
                    "delete from a -- where b = 1",
                    "UPDATE a SET b = (SELECT MAX(c) FROM d WHERE e = 1)",
                    "DELETE FROM a WHERE 1 = 1",
                    "DELETE FROM a WHERE (1 = 1)",
                    "DELETE FROM a WHERE ((1=1))",
                    "UPDATE a SET b = 1 WHERE (TRUE)",
                    "DELETE FROM a WHERE 1",
                    "UPDATE a SET b = 'WHERE c = 1'",
                    "UPDATE a SET b = 1 WHERE TRUE",
                ],
            );
            is(
                engine,
                Risk::Destroys,
                &[
                    "DROP TABLE a",
                    "drop /* it */ database b",
                    "TRUNCATE TABLE a",
                    "ALTER TABLE a DROP COLUMN b",
                ],
            );
        }
    }

    #[test]
    fn postgres() {
        is(
            Postgres,
            Risk::Read,
            &[
                "TABLE a",
                "VALUES (1), (2)",
                "SHOW search_path",
                "EXPLAIN DELETE FROM a",
                "EXPLAIN (VERBOSE, FORMAT json) UPDATE a SET b = 1",
                "EXPLAIN ANALYZE SELECT 1",
                "EXPLAIN (ANALYZE, BUFFERS) WITH a AS (SELECT 1) SELECT * FROM a",
                "SELECT $$DELETE FROM a$$, E'\\'; DROP TABLE a'",
                "SELECT a.delete, a.update FROM a",
                "SELECT substring(a FROM 1 FOR 2), insert_date, deleted FROM b",
                "BEGIN",
                "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY",
                "COMMIT",
                "ROLLBACK TO SAVEPOINT x",
                "SET search_path TO a, b",
                "SET LOCAL statement_timeout = 100",
                "SET TIME ZONE 'UTC'",
                "SET enable_seqscan = off",
                "DECLARE c CURSOR FOR SELECT 1",
                "FETCH 10 FROM c",
                "SELECT lo_get(1)",
                "SELECT share FROM a",
            ],
        );
        is(
            Postgres,
            Risk::Write,
            &[
                "WITH a AS (DELETE FROM b WHERE c = 1 RETURNING *) SELECT * FROM a",
                "WITH a AS (INSERT INTO b VALUES (1) RETURNING *) SELECT * FROM a",
                "WITH a AS (SELECT 1) INSERT INTO b SELECT * FROM a",
                "SELECT * INTO TEMP b FROM a",
                "SELECT * FROM a FOR UPDATE",
                "SELECT * FROM a FOR NO KEY UPDATE",
                "SELECT * FROM a FOR SHARE",
                "SELECT * FROM a FOR KEY SHARE",
                "EXPLAIN ANALYZE INSERT INTO a VALUES (1)",
                "EXPLAIN (ANALYZE) DELETE FROM a WHERE b = 1",
                "EXPLAIN (\"analyze\" true) DELETE FROM a WHERE b = 1",
                "EXPLAIN (analyse on, verbose) DELETE FROM a WHERE b = 1",
                "EXPLAIN VERBOSE ANALYZE CREATE TABLE a AS SELECT 1",
                "COPY a FROM PROGRAM 'x'",
                "COPY a TO '/tmp/x'",
                "COPY (SELECT 1) TO PROGRAM 'x'",
                "DO $$ BEGIN PERFORM 1; END $$",
                "SELECT nextval('a')",
                "SELECT setval ('a', 1)",
                "SELECT set_config('default_transaction_read_only', 'off', false)",
                "SELECT pg_catalog.set_config('transaction_read_only', 'off', false)",
                "SELECT \"set_config\"('a', 'b', false)",
                "SELECT dblink_exec('x', 'DELETE FROM a')",
                "SELECT lo_export(1, '/tmp/x')",
                "SELECT pg_terminate_backend(1)",
                "BEGIN READ WRITE",
                "START TRANSACTION READ WRITE",
                "SET TRANSACTION READ WRITE",
                "SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE",
                "SET default_transaction_read_only = off",
                "SET standard_conforming_strings = off",
                "SET SESSION AUTHORIZATION a",
                "SET ROLE a",
                "RESET ALL",
                "DISCARD ALL",
                "PREPARE TRANSACTION 'x'",
                "COMMIT PREPARED 'x'",
                "PREPARE a AS DELETE FROM b WHERE c = $1",
                "EXECUTE a",
                "VACUUM a",
                "REFRESH MATERIALIZED VIEW a",
                "NOTIFY a",
                "LOCK TABLE a",
                "MERGE INTO a USING b ON a.c = b.c WHEN MATCHED THEN DELETE",
                "INSERT INTO a VALUES (1) ON CONFLICT (b) DO UPDATE SET c = 1",
                "CREATE FUNCTION f() RETURNS void LANGUAGE sql AS 'DROP TABLE a; DELETE FROM b'",
                "CREATE TABLE a (b int REFERENCES c ON DELETE CASCADE ON UPDATE CASCADE)",
            ],
        );
        is(
            Postgres,
            Risk::WriteWithoutCondition,
            &[
                "WITH a AS (DELETE FROM b RETURNING *) SELECT * FROM a WHERE c = 1",
                "EXPLAIN ANALYZE DELETE FROM a",
                "UPDATE a SET b = 1 FROM c RETURNING *",
            ],
        );
        is(
            Postgres,
            Risk::Destroys,
            &["DO $$ BEGIN DROP TABLE a; END $$", "TRUNCATE a, b", "DROP OWNED BY a"],
        );
    }

    #[test]
    fn mysql() {
        is(
            MySql,
            Risk::Read,
            &[
                "SHOW CREATE TABLE a",
                "SHOW GRANTS",
                "DESCRIBE a",
                "desc a",
                "USE b",
                "EXPLAIN UPDATE a SET b = 1",
                "EXPLAIN FORMAT=JSON SELECT 1",
                "EXPLAIN ANALYZE SELECT 1",
                "ANALYZE FORMAT=JSON SELECT 1",
                "SELECT INSERT('abc', 1, 2, 'x'), TRUNCATE(1.5, 1), `delete` FROM `update`",
                "SELECT \"DROP TABLE a\" # DELETE FROM b",
                "SELECT 'a\\'; DELETE FROM b; -- '",
                "SELECT 1 --1",
                "START TRANSACTION READ ONLY",
                "START TRANSACTION WITH CONSISTENT SNAPSHOT",
                "BEGIN",
                "SET @a = 1, @b := 2",
                "SET SESSION max_execution_time = 1000",
                "SET @@session.time_zone = '+00:00'",
                "SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED",
            ],
        );
        is(
            MySql,
            Risk::Write,
            &[
                "SELECT * FROM a INTO OUTFILE '/tmp/x'",
                "SELECT 'x' INTO DUMPFILE '/tmp/x'",
                "SELECT * FROM a FOR UPDATE",
                "SELECT * FROM a LOCK IN SHARE MODE",
                "SELECT /*! 1 */ 1",
                "SELECT sys_exec('x')",
                "REPLACE INTO a VALUES (1)",
                "LOAD DATA LOCAL INFILE 'x' INTO TABLE a",
                "ANALYZE UPDATE a SET b = 1 WHERE c = 1",
                "ANALYZE FORMAT=JSON DELETE FROM a WHERE c = 1",
                "ANALYZE TABLE a",
                "OPTIMIZE TABLE a",
                "START SLAVE",
                "START GROUP_REPLICATION",
                "BEGIN NOT ATOMIC DELETE FROM a WHERE b = 1; END",
                "START TRANSACTION READ WRITE",
                "SET SESSION TRANSACTION READ WRITE",
                "SET GLOBAL max_connections = 1",
                "SET @@global.read_only = 0",
                "SET @a = 1, sql_mode = ''",
                "SET sql_mode = 'NO_BACKSLASH_ESCAPES'",
                "SET NAMES gbk",
                "SET STATEMENT max_statement_time = 1 FOR DELETE FROM a WHERE b = 1",
                "SET PASSWORD = 'x'",
                "INSERT INTO a VALUES (1) ON DUPLICATE KEY UPDATE b = 1",
                "DO sleep(1)",
                "HANDLER a OPEN",
                "PREPARE s FROM 'SELECT 1'",
                "KILL 1",
                "FLUSH TABLES",
                "INSTALL PLUGIN a SONAME 'b'",
            ],
        );
        is(
            MySql,
            Risk::Destroys,
            &[
                "/*!50000 DROP TABLE a */",
                "SELECT 1 /*!, 2; DROP TABLE a */",
                "PREPARE s FROM 'DROP TABLE a'",
                "RESET MASTER",
                "PURGE BINARY LOGS TO 'x'",
                "BEGIN NOT ATOMIC DROP TABLE a; END",
            ],
        );
        is(
            MySql,
            Risk::WriteWithoutCondition,
            &["UPDATE a, b SET a.c = 1", "DELETE a FROM a JOIN b", "DELETE FROM a LIMIT 1"],
        );
    }

    #[test]
    fn sqlite() {
        is(
            Sqlite,
            Risk::Read,
            &[
                "EXPLAIN DELETE FROM a",
                "EXPLAIN QUERY PLAN SELECT 1",
                "PRAGMA table_info(a)",
                "PRAGMA main.table_info('a')",
                "PRAGMA user_version",
                "PRAGMA journal_mode",
                "SELECT [delete], `insert` FROM [drop]",
                "BEGIN",
                "END TRANSACTION",
                "VALUES (1)",
            ],
        );
        is(
            Sqlite,
            Risk::Write,
            &[
                "ATTACH 'x.db' AS y",
                "DETACH y",
                "VACUUM",
                "VACUUM INTO 'x'",
                "PRAGMA user_version = 3",
                "PRAGMA user_version(3)",
                "PRAGMA journal_mode = WAL",
                "PRAGMA query_only = off",
                "PRAGMA writable_schema",
                "PRAGMA wal_checkpoint",
                "PRAGMA optimize",
                "EXPLAIN PRAGMA journal_mode = WAL",
                "EXPLAIN QUERY PLAN PRAGMA user_version = 3",
                "SELECT load_extension('x')",
                "BEGIN IMMEDIATE",
                "BEGIN EXCLUSIVE",
                "WITH a AS (SELECT 1) DELETE FROM b WHERE c IN a",
                "WITH a AS (SELECT 1) REPLACE INTO b SELECT * FROM a",
                "REINDEX",
                "CREATE TRIGGER t AFTER DELETE ON a BEGIN DELETE FROM b; END",
            ],
        );
    }

    #[test]
    fn sql_server() {
        is(
            SqlServer,
            Risk::Read,
            &[
                "DECLARE @drop int = 1; SELECT @drop, [delete], N'DROP TABLE a' FROM #update",
                "SET NOCOUNT ON; SELECT 1",
                "SET @a = 1",
                "IF 1 = 1 SELECT 1 ELSE SELECT 2",
                "WHILE @i < 3 BEGIN SET @i = @i + 1 SELECT @i END",
                "SELECT * FROM a INNER MERGE JOIN b ON a.c = b.c OPTION (MERGE JOIN)",
                "SELECT a.b.value('(/x)[1]', 'int'), dbo.f(1) FROM a",
                "BEGIN TRANSACTION; SELECT 1; COMMIT",
                "USE b",
                "SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED SELECT 1",
                "PRINT 'DELETE'",
                "SELECT /* /* x */ DELETE FROM a */ 1",
                "SELECT * FROM a ORDER BY b OFFSET 1 ROWS FETCH NEXT 2 ROWS ONLY",
            ],
        );
        is(
            SqlServer,
            Risk::Write,
            &[
                "EXEC p",
                "EXECUTE ('SELECT 1')",
                "p",
                "sp_who",
                "[sp_who]",
                "SELECT 1; sp_who2",
                "EXEC sp_executesql N'SELECT 1'",
                "SELECT 1 DELETE FROM a WHERE b = 1",
                "SELECT 1DELETE FROM a WHERE b = 1",
                "SELECT 1eDELETE FROM a WHERE b = 1",
                "SELECT 1.DELETE FROM a WHERE b = 1",
                "SELECT .5DELETE FROM a WHERE b = 1",
                "SELECT $DELETE FROM a WHERE b = 1",
                "SELECT a\u{e9}DELETE FROM a WHERE b = 1",
                "SELECT * FROM OPENROWSET('x', 'y', 'z')",
                "SELECT * FROM OPENQUERY(a, 'DELETE FROM b')",
                "SELECT NEXT VALUE FOR a",
                "SELECT * FROM a WITH (TABLOCKX)",
                "SELECT * FROM a WITH (UPDLOCK, HOLDLOCK)",
                "SET IDENTITY_INSERT a ON",
                "WITH a AS (SELECT 1 b) MERGE c USING a ON 1 = 1 WHEN MATCHED THEN UPDATE SET d = 1;",
                "IF 1 = 1 INSERT a VALUES (1)",
                "BACKUP DATABASE a TO DISK = 'x'",
                "DBCC FREEPROCCACHE",
                "BULK INSERT a FROM 'x'",
                "WAITFOR DELAY '00:00:05'",
                "RECEIVE * FROM a",
                "THROW 50000, 'x', 1",
            ],
        );
        is(
            SqlServer,
            Risk::Destroys,
            &[
                "EXEC xp_cmdshell 'dir'",
                "EXEC master..xp_cmdshell 'dir'",
                "EXEC ('DROP TABLE a')",
                "SELECT 1 DROP TABLE a",
                "DECLARE @s nvarchar(99) = N'DROP TABLE a' EXEC (@s)",
                "SHUTDOWN",
                "RESTORE DATABASE a FROM DISK = 'x'",
            ],
        );
        is(
            SqlServer,
            Risk::WriteWithoutCondition,
            &[
                "DELETE a SELECT * FROM b WHERE c = 1",
                "IF 1 = 1 DELETE FROM a",
                "SELECT 1; UPDATE a SET b = 1; SELECT * FROM a WHERE b = 1",
                "UPDATE a SET b = 1 WHERE c = 1 DELETE FROM a",
            ],
        );
    }

    #[test]
    fn two_statements_are_not_a_read() {
        for engine in [Postgres, MySql, Sqlite, Iris, Odbc, Jdbc] {
            is(engine, Risk::Read, &["SELECT 1;", "SELECT ';' ; ;"]);
            for text in ["SELECT 1; SELECT 2", "SELECT 1; DROP TABLE a", "BEGIN; do_it"] {
                assert_ne!(classify(engine, text), Risk::Read, "{engine:?}: {text}");
            }
        }
        // these two minus are not a comment for MySQL
        assert_ne!(classify(MySql, "SELECT 1 --1; DROP TABLE a"), Risk::Read);
        assert_ne!(
            classify(Postgres, "SELECT U&\"pg_terminate\\005fbackend\"(1)"),
            Risk::Read
        );
    }

    #[test]
    fn who_is_not_known_is_only_let_do_what_is() {
        for engine in [Iris, Odbc, Jdbc] {
            is(
                engine,
                Risk::Read,
                &[
                    "SELECT TOP 10 ID, Name FROM Sample.Person WHERE Name LIKE 'A%'",
                    "SELECT CAST(a AS DECIMAL(10, 2)), {fn UCASE(b)}, {d '2020-01-01'} FROM c",
                    "SELECT x FROM (SELECT 1 AS x) t (x)",
                    "SELECT x FROM a, (SELECT 1, 2) t (x, y) JOIN (VALUES (1)) u (z) ON x = z",
                    "SELECT a -- one\r\nFROM b",
                    "SELECT a.comment, a.\"update\" FROM a",
                    "SELECT SUM(a) OVER (PARTITION BY b ORDER BY c) FROM d",
                    "EXPLAIN SELECT 1",
                ],
            );
            is(
                engine,
                Risk::Write,
                &[
                    "SELECT 1; SELECT 2",
                    "SELECT 1 DELETE FROM a WHERE b = 1",
                    "SELECT Sample.Do_It(1)",
                    "SELECT TOP (1) do_it(1) FROM a",
                    "SELECT DISTINCT BY (ID) do_it(ID) FROM Sample.Person",
                    "SELECT DISTINCT ON (1) do_it(1) FROM a",
                    "SELECT a, (SELECT 1) do_it(1) FROM a",
                    "SELECT x FROM (SELECT 1 AS x) do_it (f(1))",
                    "WITH a AS (SELECT 1) /*!80000 DELETE FROM b WHERE */ 1=1",
                    "SELECT 1 /*!50000 INTO OUTFILE '/tmp/x' */ FROM a",
                    "WITH a AS (SELECT $x$ ' $x$) DELETE FROM b --'",
                    "WITH a AS (SELECT $é$ ' $é$) DELETE FROM b --'",
                    "SELECT 1 AS [a'], 1DELETE FROM b WHERE 1=1--']",
                    "SELECT 1 AS [a'], 1e5DELETE FROM b WHERE 1=1--']",
                    "SELECT 1 --\rDELETE FROM b WHERE\n1=1",
                    "SELECT do_it(1) FROM a",
                    "SELECT \"do it\"(1) FROM a",
                    "SELECT a.b.do_it (1) FROM a",
                    "{call p(1)}",
                    "{? = call p(1)}",
                    "SELECT 'a\\' DELETE FROM b WHERE c = 1 --'",
                    "SELECT 1 /* /* */ DELETE FROM b WHERE c = 1 -- */",
                    "SELECT [a'] DELETE FROM b WHERE c = 1 --']",
                    "SELECT q'[']' FROM a INSERT b VALUES (1) --'",
                    "SELECT a.NEXTVAL FROM dual",
                    "SELECT NEXT VALUE FOR a",
                    "SELECT q'[']' || do_it(1) || q'[']' FROM dual",
                    "SELECT q'[']' || do_it/**/(1) || q'[']' FROM dual",
                    "SELECT $$'$$, do_it(1), $$'$$",
                    "SELECT 'a\\', do_it(1), '",
                    "EXPLAIN PLAN FOR SELECT 1",
                    "LOCK TABLE a IN EXCLUSIVE MODE",
                    "BEGIN p; END",
                    "SET a = 1",
                    "PUT file://x @y",
                    "COMMIT",
                    "%PURGE x",
                ],
            );
        }
        is(
            Iris,
            Risk::Read,
            &[
                "SELECT %EXACT(Name), $PIECE(a, ',', 2), $LISTGET(b, 1) FROM %NOLOCK Sample.Person",
                "SELECT * FROM a WHERE b %STARTSWITH 'x' AND c %INLIST $LISTBUILD(1, 2)",
            ],
        );
        is(
            Iris,
            Risk::Write,
            &["SELECT $$func^Routine(1)", "SELECT 1 # DELETE FROM a WHERE b = 1\n", "SHOW x"],
        );
        is(
            Odbc,
            Risk::Read,
            &["SHOW TABLES", "DESCRIBE TABLE a", "SHOW CREATE TABLE a", "DESC a"],
        );
        is(Odbc, Risk::Destroys, &["CREATE OR REPLACE TABLE a (b int)", "PURGE TABLE a"]);
    }

    #[test]
    fn what_postgres_reads_in_its_own_way() {
        is(
            Postgres,
            Risk::Write,
            &[
                "SELECT query_to_xml('SELECT dblink_exec(''a'',''DELETE FROM b'')',true,true,'')",
                "SELECT pg_stat_reset_single_table_counters(1)",
                "SELECT ts_stat('select 1')",
                "SELECT E'a'\n'\\'', pg_terminate_backend(123) --'",
                "SELECT E'a' -- one\n '\\'', pg_terminate_backend(123) --'",
                "SELECT $😀$ ' $😀$, dblink_exec('a','b') --'",
                "SELECT 1 AS 😀$a$, dblink_exec('a','b'), 2 AS c$a$",
                "SELECT 1 AS \u{a0}$a$, dblink_exec('a','b'), 2 AS c$a$",
                "BEGIN --\rREAD WRITE\nISOLATION LEVEL SERIALIZABLE",
            ],
        );
        is(
            Postgres,
            Risk::WriteWithoutCondition,
            &["WITH a AS (SELECT 1) --\rDELETE FROM b WHERE\n1=1"],
        );
        is(
            Postgres,
            Risk::Read,
            &["SELECT E'it\\'s'\n' here'", "SELECT 'a'\n'b' AS \"señal\", año FROM días"],
        );
        is(SqlServer, Risk::Write, &["SELECT 1 --\rDELETE FROM b WHERE\n1=1"]);
        is(SqlServer, Risk::Read, &["SELECT 1 -- one\r\nFROM b"]);
    }

    #[test]
    fn the_worst_is_the_most() {
        assert!(Risk::Read < Risk::Write);
        assert!(Risk::Write < Risk::WriteWithoutCondition);
        assert!(Risk::WriteWithoutCondition < Risk::Destroys);
        assert_eq!(
            serde_json::to_string(&Risk::WriteWithoutCondition).unwrap(),
            r#""writeWithoutCondition""#
        );
    }
}
