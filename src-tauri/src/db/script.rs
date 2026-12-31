//! A script, read as each engine reads it: its words, what is quoted, what is a comment,
//! and where a statement ends. What is sent and what is looked at (`risk`) are the same
//! text, read by the same code.

use serde::Serialize;

use super::error::Position;
use super::settings::EngineKind;

/// A statement of a script.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Statement {
    /// What is sent: with no comment around it, and with no `;` at its end.
    pub text: String,
    /// Where it is in the script, in units of UTF-16, as a page counts.
    pub start: usize,
    pub end: usize,
    /// Where it begins, for a person.
    pub at: Position,
    /// How many times it is run: more than one only after `GO 5`.
    pub times: u32,
}

/// What a piece of a statement is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Piece {
    /// A word with no quotes: a keyword, a name, or a variable with its `@`.
    Word,
    /// A name in quotes.
    Quoted,
    /// A text in quotes, whatever they are.
    Text,
    Number,
    Symbol(char),
    /// A comment. The ones MySQL runs (`/*! ... */`) are not told as comments.
    Comment,
    /// A comment of MySQL that is run.
    Executable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Token {
    pub piece: Piece,
    pub start: usize,
    pub end: usize,
}

/// The names between `[` and `]`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Brackets {
    /// They mean something else.
    None,
    /// `]]` is a bracket of the name.
    Doubled,
    /// It ends at the first `]`.
    Plain,
}

/// How an engine reads.
#[derive(Debug, Clone, Copy)]
struct Dialect {
    /// Whether a backslash in a text takes the next letter with it.
    has_backslash: bool,
    /// Whether what is between `"` is a text.
    is_double_text: bool,
    has_backtick: bool,
    brackets: Brackets,
    /// `$tag$ ... $tag$` and `E'\n'`.
    is_postgres: bool,
    has_nested_comments: bool,
    /// `# a comment`, and `--` only with a space after it.
    is_mysql: bool,
    /// `@name`, and `#name` where it is a table.
    has_at: bool,
    has_hash_names: bool,
    /// Which database it is, is not known: what may be read in two ways is told.
    is_unknown: bool,
}

impl Dialect {
    /// Whether a letter may be in a name with no quotes.
    fn is_name(&self, letter: char) -> bool {
        letter.is_alphanumeric()
            || letter == '_'
            // for PostgreSQL all that is not ASCII is a letter, spaces and drawings too
            || (self.is_postgres && !letter.is_ascii())
    }

    fn of(engine: EngineKind) -> Self {
        let plain = Self {
            has_backslash: false,
            is_double_text: false,
            has_backtick: false,
            brackets: Brackets::None,
            is_postgres: false,
            has_nested_comments: false,
            is_mysql: false,
            has_at: false,
            has_hash_names: false,
            is_unknown: false,
        };

        match engine {
            EngineKind::Postgres => Self {
                is_postgres: true,
                has_nested_comments: true,
                ..plain
            },
            EngineKind::SqlServer => Self {
                brackets: Brackets::Doubled,
                has_nested_comments: true,
                has_at: true,
                has_hash_names: true,
                ..plain
            },
            EngineKind::MySql => Self {
                has_backslash: true,
                is_double_text: true,
                has_backtick: true,
                is_mysql: true,
                has_at: true,
                ..plain
            },
            EngineKind::Sqlite => Self {
                has_backtick: true,
                brackets: Brackets::Plain,
                has_at: true,
                ..plain
            },
            // these two have no SQL: they are read apart
            EngineKind::MongoDb | EngineKind::Redis => plain,
            EngineKind::Iris | EngineKind::Odbc | EngineKind::Jdbc => Self {
                is_unknown: true,
                ..plain
            },
        }
    }
}

/// What a text of SQL is made of.
#[derive(Debug, Default)]
pub(super) struct Read {
    pub tokens: Vec<Token>,
    /// Whether another server could read it in another way: a quote or a comment that
    /// ends somewhere else would hide what is after it.
    pub is_ambiguous: bool,
}

struct Reader<'a> {
    text: &'a str,
    at: usize,
    dialect: Dialect,
    is_ambiguous: bool,
}

impl<'a> Reader<'a> {
    fn rest(&self) -> &'a str {
        &self.text[self.at..]
    }

    fn peek(&self) -> Option<char> {
        self.rest().chars().next()
    }

    /// The letter after the next one.
    fn second(&self) -> Option<char> {
        self.rest().chars().nth(1)
    }

    fn bump(&mut self) -> Option<char> {
        let letter = self.peek()?;

        self.at += letter.len_utf8();

        Some(letter)
    }

    fn skip_while(&mut self, is_one: impl Fn(char) -> bool) {
        while self.peek().is_some_and(&is_one) {
            self.bump();
        }
    }

    /// Reads to the end of what is quoted, from after its first quote.
    fn quoted(&mut self, close: char, is_doubled: bool, has_backslash: bool) {
        while let Some(letter) = self.bump() {
            if letter == '\\' {
                if has_backslash {
                    self.bump();
                } else if self.dialect.is_unknown && self.peek() == Some(close) {
                    self.is_ambiguous = true;
                }
            } else if letter == close {
                if is_doubled && self.peek() == Some(close) {
                    self.bump();
                } else {
                    return;
                }
            }
        }
        // one that does not end was read in the wrong way
        self.is_ambiguous |= self.dialect.is_unknown;
    }

    /// Reads to the end of a comment of a line.
    fn line_comment(&mut self) {
        if self.dialect.is_postgres {
            self.skip_while(|letter| !matches!(letter, '\n' | '\r'));

            return;
        }

        while let Some(letter) = self.peek().filter(|letter| *letter != '\n') {
            self.bump();
            // whether a line ends here as well depends on the server
            self.is_ambiguous |= letter == '\r'
                && self.peek().is_some_and(|next| next != '\n')
                && (self.dialect.is_unknown || self.dialect.has_hash_names);
        }
    }

    /// Goes to the quote a text of PostgreSQL goes on in: `'a'` and, in another line, `'b'`
    /// are one text, and the second is read as the first.
    fn goes_on(&mut self) -> bool {
        let start = self.at;
        let mut has_line = false;

        loop {
            match self.peek() {
                Some('\n' | '\r') => {
                    has_line = true;
                    self.bump();
                }
                Some(' ' | '\t' | '\x0b' | '\x0c') => {
                    self.bump();
                }
                Some('-') if self.second() == Some('-') => self.line_comment(),
                Some('\'') if has_line => {
                    self.bump();

                    return true;
                }
                _ => {
                    self.at = start;

                    return false;
                }
            }
        }
    }

    fn block_comment(&mut self) {
        let mut depth = 1;

        self.at += 2;
        while let Some(letter) = self.peek() {
            if letter == '*' && self.second() == Some('/') {
                self.at += 2;
                depth -= 1;
                if depth == 0 {
                    return;
                }
            } else if letter == '/' && self.second() == Some('*') {
                self.at += 2;
                if self.dialect.has_nested_comments {
                    depth += 1;
                }
                self.is_ambiguous |= self.dialect.is_unknown;
            } else {
                self.bump();
            }
        }
    }

    /// The tag of a text between dollars that begins here: `$$` or `$tag$`.
    fn dollar_tag(&self) -> Option<&'a str> {
        let rest = self.rest();
        let end = rest[1..].find('$')? + 1;
        let tag = &rest[1..end];
        let is_tag = !tag.starts_with(|c: char| c.is_ascii_digit())
            && tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || !c.is_ascii());

        is_tag.then(|| &rest[..=end])
    }

    fn number(&mut self) {
        let is_hex = self.peek() == Some('0') && matches!(self.second(), Some('x' | 'X'));

        if is_hex {
            self.at += 2;
            self.skip_while(|c| c.is_ascii_hexdigit());

            return;
        }

        self.skip_while(|c| c.is_ascii_digit());
        if self.peek() == Some('.') {
            self.bump();
            self.skip_while(|c| c.is_ascii_digit());
        }
        if matches!(self.peek(), Some('e' | 'E')) {
            let mut after = self.rest()[1..].chars();
            let next = after.next();
            let is_exponent = match next {
                Some('+' | '-') => after.next().is_some_and(|c| c.is_ascii_digit()),
                Some(c) => c.is_ascii_digit(),
                None => false,
            };

            if is_exponent {
                self.at += 2;
                self.skip_while(|c| c.is_ascii_digit());
            } else if self.dialect.has_hash_names || self.dialect.is_unknown {
                // SQL Server reads `1e` as a number, and a word may come right after it
                self.bump();
            }
        }
    }

    fn token(&mut self) -> Option<Token> {
        let dialect = self.dialect;

        self.skip_while(|c| c.is_whitespace() && !(dialect.is_postgres && !c.is_ascii()));

        let start = self.at;
        let letter = self.peek()?;
        let second = self.second();
        let is_name = |c: char| dialect.is_name(c);
        let piece = match letter {
            '-' if second == Some('-') => {
                let has_space = self.rest()[2..]
                    .chars()
                    .next()
                    .is_none_or(|c| c.is_whitespace() || c.is_control());

                if dialect.is_mysql && !has_space {
                    self.bump();

                    Piece::Symbol('-')
                } else {
                    self.is_ambiguous |= dialect.is_unknown && !has_space;
                    self.line_comment();

                    Piece::Comment
                }
            }
            '#' if dialect.is_mysql => {
                self.line_comment();

                Piece::Comment
            }
            '/' if second == Some('*') => {
                let inside = &self.rest()[2..];
                let is_run = (dialect.is_mysql || dialect.is_unknown)
                    && (inside.starts_with('!')
                        || inside.starts_with("M!")
                        || inside.starts_with("m!"));

                self.block_comment();

                if is_run {
                    Piece::Executable
                } else {
                    Piece::Comment
                }
            }
            '\'' => {
                self.bump();
                self.quoted('\'', true, dialect.has_backslash);

                Piece::Text
            }
            '"' => {
                self.bump();
                self.quoted('"', true, dialect.is_double_text && dialect.has_backslash);

                if dialect.is_double_text {
                    Piece::Text
                } else {
                    Piece::Quoted
                }
            }
            '`' if dialect.has_backtick => {
                self.bump();
                self.quoted('`', true, false);

                Piece::Quoted
            }
            '[' if dialect.brackets != Brackets::None => {
                self.bump();
                self.quoted(']', dialect.brackets == Brackets::Doubled, false);

                Piece::Quoted
            }
            '$' if dialect.is_postgres => match self.dollar_tag() {
                Some(tag) => {
                    self.at += tag.len();
                    self.at = self.rest().find(tag).map_or(self.text.len(), |end| {
                        self.at + end + tag.len()
                    });

                    Piece::Text
                }
                None => {
                    self.bump();

                    Piece::Symbol('$')
                }
            },
            '@' if dialect.has_at && second.is_some_and(|c| is_name(c) || c == '@') => {
                self.skip_while(|c| c == '@');
                self.skip_while(|c| is_name(c) || c == '$');

                Piece::Word
            }
            '#' if dialect.has_hash_names && second.is_some_and(|c| is_name(c) || c == '#') => {
                self.skip_while(|c| c == '#');
                self.skip_while(|c| is_name(c) || matches!(c, '$' | '@' | '#'));

                Piece::Word
            }
            c if c.is_ascii_digit() => {
                self.number();

                Piece::Number
            }
            '.' if second.is_some_and(|c| c.is_ascii_digit()) => {
                self.number();

                Piece::Number
            }
            c if is_name(c) => {
                self.skip_while(|c| {
                    is_name(c) || c == '$' || (dialect.has_hash_names && matches!(c, '@' | '#'))
                });

                let word = &self.text[start..self.at];
                let is_escaped = dialect.is_postgres && word.eq_ignore_ascii_case("e");

                if is_escaped && self.peek() == Some('\'') {
                    self.bump();
                    self.quoted('\'', true, true);
                    while self.goes_on() {
                        self.quoted('\'', true, true);
                    }

                    Piece::Text
                } else {
                    // `q'[it's]'` is a text of Oracle
                    self.is_ambiguous |= dialect.is_unknown
                        && matches!(word, "q" | "Q" | "nq" | "NQ" | "Nq" | "nQ" | "e" | "E")
                        && self.peek() == Some('\'');

                    Piece::Word
                }
            }
            c => {
                self.is_ambiguous |= dialect.is_unknown
                    && (matches!(c, '`' | '#' | '[')
                        || (c == '$' && self.dollar_tag().is_some())
                        || (c == '/' && second == Some('/')));
                self.bump();

                Piece::Symbol(c)
            }
        };

        Some(Token {
            piece,
            start,
            end: self.at,
        })
    }
}

/// Reads a text of SQL as an engine does.
pub(super) fn read(engine: EngineKind, text: &str) -> Read {
    let mut reader = Reader {
        text,
        at: 0,
        dialect: Dialect::of(engine),
        is_ambiguous: false,
    };
    let mut tokens = Vec::new();

    while let Some(token) = reader.token() {
        tokens.push(token);
    }

    Read {
        tokens,
        is_ambiguous: reader.is_ambiguous,
    }
}

/// Tells where the statements are as they are found, in one pass over the script.
struct Places<'a> {
    script: &'a str,
    byte: usize,
    units: usize,
    at: Position,
}

impl<'a> Places<'a> {
    fn new(script: &'a str) -> Self {
        Self {
            script,
            byte: 0,
            units: 0,
            at: Position { line: 1, column: 1 },
        }
    }

    fn go(&mut self, byte: usize) {
        for letter in self.script[self.byte..byte].chars() {
            self.units += letter.len_utf16();
            if letter == '\n' {
                self.at.line += 1;
                self.at.column = 1;
            } else {
                self.at.column += 1;
            }
        }
        self.byte = byte;
    }

    fn statement(&mut self, start: usize, end: usize, times: u32) -> Statement {
        self.go(start);

        let (at, from) = (self.at, self.units);

        self.go(end);

        Statement {
            text: self.script[start..end].to_string(),
            start: from,
            end: self.units,
            at,
            times,
        }
    }
}

/// The statements of a script, in order. A comment alone is not one.
pub fn split(engine: EngineKind, script: &str) -> Vec<Statement> {
    match engine {
        EngineKind::SqlServer => batches(script),
        EngineKind::Redis => lines(script),
        EngineKind::MongoDb => expressions(script),
        _ => statements(engine, script),
    }
}

/// How deep a statement is in the blocks of its body, where a `;` does not end it.
#[derive(Default)]
struct Body {
    /// The words it begins with, as far as they say what it is.
    head: Vec<String>,
    has_body: bool,
    depth: usize,
    was_end: bool,
}

impl Body {
    /// Looks at the next word of the statement; nothing for what is not a word.
    fn look(&mut self, engine: EngineKind, word: Option<&str>) {
        let Some(word) = word else {
            self.was_end = false;

            return;
        };
        let word = word.to_ascii_uppercase();
        let was_end = std::mem::take(&mut self.was_end);

        if self.head.len() < 24 && !self.has_body {
            let is_made = self
                .head
                .first()
                .is_some_and(|first| first == "CREATE" || first == "ALTER");
            let kinds: &[&str] = match engine {
                EngineKind::Sqlite => &["TRIGGER"],
                EngineKind::Postgres => &["FUNCTION", "PROCEDURE"],
                _ => &["FUNCTION", "PROCEDURE", "TRIGGER", "EVENT", "PACKAGE"],
            };

            self.has_body = is_made && kinds.contains(&word.as_str());
            self.head.push(word);

            return;
        }
        if !self.has_body {
            return;
        }

        match word.as_str() {
            // `END IF` and its like end what did not count
            "IF" | "LOOP" | "WHILE" | "REPEAT" | "FOR" if was_end => self.depth += 1,
            "CASE" if was_end => {}
            // a body of PostgreSQL is a text, but for `BEGIN ATOMIC`
            "BEGIN" => self.depth += 1,
            "CASE" if self.depth > 0 => self.depth += 1,
            "END" => {
                self.depth = self.depth.saturating_sub(1);
                self.was_end = true;
            }
            _ => {}
        }
    }
}

fn statements(engine: EngineKind, script: &str) -> Vec<Statement> {
    let mut places = Places::new(script);
    let mut found = Vec::new();
    let mut open: Option<(usize, usize)> = None;
    let mut body = Body::default();

    for token in read(engine, script).tokens {
        match token.piece {
            Piece::Comment => {}
            Piece::Symbol(';') if body.depth == 0 => {
                if let Some((start, end)) = open.take() {
                    found.push(places.statement(start, end, 1));
                }
                body = Body::default();
            }
            piece => {
                let start = open.map_or(token.start, |(start, _)| start);

                open = Some((start, token.end));
                body.look(
                    engine,
                    (piece == Piece::Word).then(|| &script[token.start..token.end]),
                );
            }
        }
    }
    if let Some((start, end)) = open {
        found.push(places.statement(start, end, 1));
    }

    found
}

/// The batches of SQL Server: what is between lines that only say `GO`. A batch goes
/// whole, as what it declares is gone with it.
fn batches(script: &str) -> Vec<Statement> {
    let mut places = Places::new(script);
    let mut found = Vec::new();
    let mut open: Option<(usize, usize)> = None;
    let mut skip_to = 0;

    for token in read(EngineKind::SqlServer, script).tokens {
        if token.start < skip_to {
            continue;
        }

        let word = &script[token.start..token.end];
        let line_end = script[token.end..]
            .find('\n')
            .map_or(script.len(), |end| token.end + end);
        let is_first = script[..token.start]
            .rsplit('\n')
            .next()
            .is_some_and(|before| before.trim().is_empty());
        let rest = script[token.end..line_end].trim();
        let rest = rest.split("--").next().unwrap_or_default().trim();
        let times = if rest.is_empty() {
            Some(1)
        } else {
            rest.parse::<u32>().ok()
        };

        if token.piece == Piece::Word && word.eq_ignore_ascii_case("go") && is_first {
            if let Some(times) = times {
                if let Some((start, end)) = open.take() {
                    if times > 0 {
                        found.push(places.statement(start, end, times));
                    }
                }
                skip_to = line_end;

                continue;
            }
        }
        if token.piece != Piece::Comment {
            let start = open.map_or(token.start, |(start, _)| start);

            open = Some((start, token.end));
        }
    }
    if let Some((start, end)) = open {
        found.push(places.statement(start, end, 1));
    }

    found
}

/// The commands of Redis: one in each line. A line that begins with `#` is a comment.
fn lines(script: &str) -> Vec<Statement> {
    let mut places = Places::new(script);
    let mut found = Vec::new();
    let mut from = 0;

    for line in script.split_inclusive('\n') {
        let text = line.trim();

        if !text.is_empty() && !text.starts_with('#') {
            let start = from + (line.len() - line.trim_start().len());

            found.push(places.statement(start, start + text.len(), 1));
        }
        from += line.len();
    }

    found
}

/// The expressions of MongoDB: each ends at a `;`, or at the end of a line where nothing
/// is open and the next one does not go on with a `.`.
fn expressions(script: &str) -> Vec<Statement> {
    let mut places = Places::new(script);
    let mut found = Vec::new();
    let mut open: Option<(usize, usize)> = None;
    let mut depth = 0usize;
    let mut last = ' ';
    let mut reader = Reader {
        text: script,
        at: 0,
        dialect: Dialect::of(EngineKind::MongoDb),
        is_ambiguous: false,
    };

    while let Some(letter) = reader.peek() {
        let start = reader.at;
        let second = reader.second();
        let mut is_over = false;
        let mut is_blank = false;

        match letter {
            '/' if second == Some('/') => {
                reader.line_comment();
                is_blank = true;
            }
            '/' if second == Some('*') => {
                reader.block_comment();
                is_blank = true;
            }
            '"' | '\'' | '`' => {
                reader.bump();
                reader.quoted(letter, false, true);
            }
            // a pattern, where a value may be
            '/' if matches!(last, '(' | ',' | ':' | '[' | ' ') => {
                reader.bump();

                let mut is_class = false;

                while let Some(c) = reader.bump() {
                    match c {
                        '\\' => {
                            reader.bump();
                        }
                        '[' => is_class = true,
                        ']' => is_class = false,
                        '/' if !is_class => break,
                        '\n' => break,
                        _ => {}
                    }
                }
            }
            ';' if depth == 0 => {
                reader.bump();
                is_over = true;
            }
            '\n' if depth == 0 => {
                reader.bump();
                is_over = !goes_on(reader.rest());
                is_blank = true;
            }
            c => {
                reader.bump();
                match c {
                    '(' | '[' | '{' => depth += 1,
                    ')' | ']' | '}' => depth = depth.saturating_sub(1),
                    _ => {}
                }
                is_blank = c.is_whitespace();
            }
        }

        if is_over {
            if let Some((start, end)) = open.take() {
                found.push(places.statement(start, end, 1));
            }
            last = ' ';
        } else if !is_blank {
            open = Some((open.map_or(start, |(start, _)| start), reader.at));
            last = letter;
        }
    }
    if let Some((start, end)) = open {
        found.push(places.statement(start, end, 1));
    }

    found
}

/// Whether what comes goes on with the expression before it.
fn goes_on(rest: &str) -> bool {
    let mut rest = rest.trim_start();

    while rest.starts_with("//") {
        rest = rest
            .split_once('\n')
            .map_or("", |(_, after)| after.trim_start());
    }

    rest.starts_with('.')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(engine: EngineKind, script: &str) -> Vec<String> {
        split(engine, script)
            .into_iter()
            .map(|statement| statement.text)
            .collect()
    }

    #[test]
    fn a_quote_or_a_comment_does_not_end_a_statement() {
        for engine in [
            EngineKind::Postgres,
            EngineKind::MySql,
            EngineKind::Sqlite,
            EngineKind::Iris,
            EngineKind::Odbc,
            EngineKind::Jdbc,
        ] {
            assert_eq!(
                texts(
                    engine,
                    "-- first; not one\nSELECT ';', 'it''s; so' /* ; */ FROM \"a;b\";\n\n;;  \
                     SELECT 2 -- last;\n; /* only this; */ -- and this"
                ),
                [
                    "SELECT ';', 'it''s; so' /* ; */ FROM \"a;b\"",
                    "SELECT 2"
                ],
                "{engine:?}"
            );
        }
    }

    #[test]
    fn postgres_has_dollars_and_escapes_and_nested_comments() {
        let one = |script: &str| assert_eq!(texts(EngineKind::Postgres, script), [script]);

        one("DO $$ BEGIN DELETE FROM a; DELETE FROM b; END $$");
        one("DO $x1$ a; $$ b; $x2$ c; $x1$");
        one("SELECT E'it\\'s; one'");
        one("SELECT e'\\\\' , ';'");
        one("/* a /* b; */ c; */ SELECT 1 /* x */ + 1".trim_start_matches("/* a /* b; */ c; */ "));
        // with no `E` a backslash is only one more letter
        assert_eq!(
            texts(EngineKind::Postgres, "SELECT 'a\\'; DROP TABLE b --'"),
            ["SELECT 'a\\'", "DROP TABLE b"]
        );
        // what goes with a number or a name is not a tag
        assert_eq!(
            texts(EngineKind::Postgres, "SELECT $1; SELECT a$b$; SELECT 2; SELECT $b$;$b$"),
            ["SELECT $1", "SELECT a$b$", "SELECT 2", "SELECT $b$;$b$"]
        );
        assert_eq!(
            texts(EngineKind::Postgres, "/* a /* b; */ c; */ SELECT 1; SELECT 2"),
            ["SELECT 1", "SELECT 2"]
        );
        one("CREATE FUNCTION f() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; SELECT CASE WHEN true THEN 1 END; END");
    }

    #[test]
    fn mysql_has_backslashes_backticks_and_its_own_comments() {
        assert_eq!(
            texts(EngineKind::MySql, "SELECT 'a\\'; b', \"c\\\"; d\", `e;``f`; SELECT 2 # x; y\n; SELECT 3"),
            ["SELECT 'a\\'; b', \"c\\\"; d\", `e;``f`", "SELECT 2", "SELECT 3"]
        );
        // two minus signs with nothing after them are not a comment
        assert_eq!(
            texts(EngineKind::MySql, "SELECT 1 --1; DROP TABLE a"),
            ["SELECT 1 --1", "DROP TABLE a"]
        );
        // a comment ends at its first end
        assert_eq!(
            texts(EngineKind::MySql, "/* a /* b */ SELECT 1; SELECT 2"),
            ["SELECT 1", "SELECT 2"]
        );
        // and one that is run is not a comment
        assert_eq!(
            texts(EngineKind::MySql, "/*!50000 DROP TABLE a */; SELECT 1"),
            ["/*!50000 DROP TABLE a */", "SELECT 1"]
        );
    }

    #[test]
    fn a_body_goes_with_what_it_is_of() {
        let trigger = "CREATE TEMP TRIGGER t AFTER INSERT ON a BEGIN \
                       UPDATE b SET n = CASE WHEN n > 1 THEN 0 ELSE 1 END; DELETE FROM c; END";

        assert_eq!(
            texts(EngineKind::Sqlite, &format!("{trigger}; SELECT 1")),
            [trigger, "SELECT 1"]
        );

        let procedure = "CREATE DEFINER=`a`@`b` PROCEDURE p(IN x INT) BEGIN DECLARE i INT; \
                         IF x > 1 THEN SET i = 1; END IF; WHILE i < 3 DO SET i = i + 1; END WHILE; \
                         CASE x WHEN 1 THEN SELECT 1; END CASE; BEGIN SELECT 2; END; END";

        assert_eq!(
            texts(EngineKind::MySql, &format!("{procedure};\nSELECT 1;")),
            [procedure, "SELECT 1"]
        );
        // a transaction is not a body
        assert_eq!(
            texts(EngineKind::Postgres, "BEGIN; SELECT 1; END; SELECT 2").len(),
            4
        );
    }

    #[test]
    fn sql_server_is_sent_in_batches() {
        let script = "DECLARE @go int = 1;\nSELECT @go; SELECT 'x\nGO\n';\n  go  -- next\n\
                      SELECT [a]]\nGO\n];\r\nGO 3\r\nGO\n/* \nGO\n*/ SELECT 2 AS go\nGOTO x";
        let found = split(EngineKind::SqlServer, script);

        assert_eq!(
            found
                .iter()
                .map(|one| (one.text.as_str(), one.times, one.at.line))
                .collect::<Vec<_>>(),
            [
                ("DECLARE @go int = 1;\nSELECT @go; SELECT 'x\nGO\n';", 1, 1),
                ("SELECT [a]]\nGO\n];", 3, 6),
                ("SELECT 2 AS go\nGOTO x", 1, 13),
            ]
        );
    }

    #[test]
    fn a_statement_says_where_it_is() {
        let script = "SELECT '😀ñ';\n  SELECT 2;";
        let found = split(EngineKind::Sqlite, script);
        let units: Vec<u16> = script.encode_utf16().collect();

        assert_eq!(found[1].at, Position { line: 2, column: 3 });
        for one in &found {
            assert_eq!(
                String::from_utf16(&units[one.start..one.end]).unwrap(),
                one.text
            );
        }
    }

    #[test]
    fn what_is_never_closed_goes_to_the_end() {
        for script in ["SELECT 'a; b", "SELECT \"a; b", "SELECT 1 + `a; b", "SELECT 1 /*!a; b"] {
            assert_eq!(texts(EngineKind::MySql, script), [script]);
        }
        assert_eq!(texts(EngineKind::Postgres, "SELECT $a$ x; $b$"), ["SELECT $a$ x; $b$"]);
        assert_eq!(texts(EngineKind::SqlServer, "SELECT [a; b"), ["SELECT [a; b"]);
        assert_eq!(texts(EngineKind::Postgres, "SELECT 1 /* a; b"), ["SELECT 1"]);
        for engine in [EngineKind::MongoDb, EngineKind::Redis, EngineKind::Odbc] {
            assert!(split(engine, " \n\t ").is_empty());
        }
    }

    #[test]
    fn redis_has_a_command_in_each_line() {
        assert_eq!(
            texts(EngineKind::Redis, "GET a\r\n\n  # no\n  SET b \"x # y\"  \nPING"),
            ["GET a", "SET b \"x # y\"", "PING"]
        );
    }

    #[test]
    fn mongo_has_an_expression_until_nothing_is_open() {
        assert_eq!(
            texts(
                EngineKind::MongoDb,
                "// a; b\ndb.a.find({\n  x: /;[/]\\/)/i, y: ';\\'' // z\n})\n  // more\n  .limit(1)\n\
                 use b\n{ ping: 1 }; show dbs"
            ),
            [
                "db.a.find({\n  x: /;[/]\\/)/i, y: ';\\'' // z\n})\n  // more\n  .limit(1)",
                "use b",
                "{ ping: 1 }",
                "show dbs"
            ]
        );
    }

    #[test]
    fn a_word_right_after_a_number_is_a_word() {
        let words = |engine, text: &str| {
            read(engine, text)
                .tokens
                .iter()
                .filter(|token| token.piece == Piece::Word)
                .map(|token| text[token.start..token.end].to_string())
                .collect::<Vec<_>>()
        };

        for text in ["1DELETE", "1.DELETE", "1.5e3DELETE", "1eDELETE", "$DELETE"] {
            assert_eq!(words(EngineKind::SqlServer, text), ["DELETE"], "{text}");
        }
        assert_eq!(words(EngineKind::SqlServer, "@DELETE #DROP a#b"), ["@DELETE", "#DROP", "a#b"]);
    }

    #[test]
    fn what_may_be_read_in_two_ways_is_told() {
        for text in [
            "SELECT 'a\\' x'",
            "SELECT 1 /* a /* b */ c */",
            "SELECT 1 --1",
            "SELECT 1 # x",
            "SELECT `a`",
            "SELECT [a'b]",
            "SELECT $$x$$",
            "SELECT q'[it's]'",
            "SELECT 1 // x",
        ] {
            assert!(read(EngineKind::Odbc, text).is_ambiguous, "{text}");
            assert!(!read(EngineKind::Sqlite, text).is_ambiguous, "{text}");
        }
        assert!(!read(EngineKind::Odbc, "SELECT 'a', \"b\" -- c\n/* d */").is_ambiguous);
    }
}
