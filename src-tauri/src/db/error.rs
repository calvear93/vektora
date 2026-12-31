//! What goes wrong with a database, told in plain words.

use serde::{Deserialize, Serialize};

use super::cause::{Cause, Stage};

/// Where something is in a script: both begin at 1, and a column is a character.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Position {
    pub line: u32,
    pub column: u32,
}

impl Position {
    /// Where a character of a text is.
    pub fn of_char(text: &str, index: usize) -> Self {
        let mut position = Self { line: 1, column: 1 };

        for letter in text.chars().take(index) {
            if letter == '\n' {
                position = Self {
                    line: position.line + 1,
                    column: 1,
                };
            } else {
                position.column += 1;
            }
        }

        position
    }

    /// Where a byte of a text is.
    pub fn of_byte(text: &str, index: usize) -> Self {
        let chars = text
            .char_indices()
            .take_while(|(at, _)| *at < index)
            .count();

        Self::of_char(text, chars)
    }

    /// The same place, told from the beginning of the script a statement is in.
    pub fn from(self, start: Position) -> Self {
        Self {
            line: start.line + self.line - 1,
            column: if self.line == 1 {
                start.column + self.column - 1
            } else {
                self.column
            },
        }
    }
}

/// What kind of trouble it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Trouble {
    /// The connection is not well written.
    Settings,
    /// The server could not be reached, or did not let us in.
    Connect,
    /// It was not sent: the connection only reads, or somebody has to say yes first.
    Refused,
    /// The server says no.
    Server,
    /// The session is doing something else.
    Busy,
    Cancelled,
    TimedOut,
    /// The connection is gone: the next statement opens another.
    Lost,
    /// This program does not know how to do it.
    Unsupported,
}

/// What went wrong. Neither the password nor a connection string is in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[error("{message}")]
pub struct DbError {
    pub kind: Trouble,
    pub message: String,
    /// The code of the server, as it writes it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<Position>,
    /// What else the server says of it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    /// Why the connection was not opened, when it is known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cause: Option<Cause>,
    /// The step it stopped at.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stage: Option<Stage>,
}

impl DbError {
    /// An error of some kind, with nothing else known.
    pub fn new(kind: Trouble, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            code: None,
            position: None,
            hint: None,
            cause: None,
            stage: None,
        }
    }

    /// The connection is not well written.
    pub fn settings(message: impl Into<String>) -> Self {
        Self::new(Trouble::Settings, message)
    }

    /// The server could not be reached.
    pub fn connect(message: impl Into<String>) -> Self {
        Self::new(Trouble::Connect, message)
    }

    /// The server says no.
    pub fn server(message: impl Into<String>) -> Self {
        Self::new(Trouble::Server, message)
    }

    /// The connection is gone.
    pub fn lost(message: impl Into<String>) -> Self {
        Self::new(Trouble::Lost, message)
    }

    /// It is not known here how to do it.
    pub fn unsupported(message: impl Into<String>) -> Self {
        Self::new(Trouble::Unsupported, message)
    }

    /// With the code of the server; an empty one is none.
    pub fn with_code(mut self, code: impl ToString) -> Self {
        self.code = Some(code.to_string()).filter(|code| !code.is_empty());

        self
    }

    /// With its place in the text.
    pub fn with_position(mut self, position: Option<Position>) -> Self {
        self.position = position;

        self
    }

    /// With what else is said of it; an empty one is none.
    pub fn with_hint(mut self, hint: Option<String>) -> Self {
        self.hint = hint.filter(|hint| !hint.is_empty());

        self
    }

    /// With why the connection was not opened, and the step that was not taken.
    pub fn with_cause(mut self, cause: Option<Cause>) -> Self {
        self.stage = cause.map(Cause::stage);
        self.cause = cause;

        self
    }

    /// With why it is, by what its engine says, when nobody said it before.
    pub fn explained(self, engine: super::settings::EngineKind) -> Self {
        if self.cause.is_some() {
            return self;
        }

        let cause = Cause::of(engine, &self);

        self.with_cause(cause)
    }

    /// The same, with nothing that must not be told.
    pub fn cleaned(mut self, hidden: &super::settings::Hidden) -> Self {
        self.message = hidden.clean(&self.message);
        self.hint = self.hint.map(|hint| hidden.clean(&hint));

        self
    }

    /// Whether the session it happened on is of no more use.
    pub fn is_fatal(&self) -> bool {
        matches!(self.kind, Trouble::Lost | Trouble::Connect)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_in_a_statement_is_told_from_the_script() {
        let start = Position { line: 4, column: 7 };

        assert_eq!(
            Position::of_char("ñab\ncd", 1).from(start),
            Position { line: 4, column: 8 }
        );
        assert_eq!(
            Position::of_byte("ñab\ncd", 6).from(start),
            Position { line: 5, column: 2 }
        );
    }
}
