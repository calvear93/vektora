//! What a command says when it cannot do what it was asked: a code the interface has words
//! for, in the language of the person, what those words need, and the detail as it was told
//! here or by the program that failed.

use std::collections::BTreeMap;
use std::fmt;

use serde::{Deserialize, Serialize};

/// The code of what has no words of its own yet: its detail is what is shown.
pub const OTHER: &str = "other";

/// Every code a command may answer with. The interface has a text for each, in each of its
/// languages, and a test of it fails when one is missing.
pub const CODES: &[&str] = &[
    OTHER,
    "files.changed_outside",
    "config.broken",
    "git.auth",
    "git.cancelled",
    "git.diverged",
    "git.local_changes",
    "git.network",
    "git.no_answer",
    "git.no_upstream",
    "git.push_rejected",
    "agents.needs_terminal",
    "agents.no_account",
    "agents.no_answer",
    "agents.no_claude",
    "agents.no_folder",
    "agents.no_harness",
    "agents.no_place",
    "agents.no_resume",
    "agents.no_strategy",
    "agents.no_tool",
    "agents.not_installed",
    "browser.many",
    "browser.none",
    "browser.not_cleared",
    "cancelled",
    "files.bad_name",
    "windows.no_menu",
    "files.busy",
    "files.exists",
    "files.into_itself",
    "files.is_folder",
    "files.missing",
    "files.network",
    "files.no_folder",
    "files.no_open",
    "files.no_show",
    "files.not_file",
    "files.not_folder",
    "files.not_image",
    "git.asking_off",
    "git.conflict_first",
    "git.conflict_long",
    "git.keeps_secrets",
    "git.no_conflict",
    "git.no_repository",
    "git.nothing_staged",
    "git.worktree_main",
    "git.worktree_no_place",
    "git.worktree_not_one",
    "history.gone",
    "history.no_clear",
    "history.no_read",
    "http.no_login",
    "http.no_read",
    "http.no_run",
    "http.untrusted",
    "links.kind",
    "links.no_open",
    "pages.no_folder",
    "pages.not_page",
    "runs.missing",
    "runs.no_session",
    "runs.not_ended",
    "secrets.bad_host",
    "secrets.file_broken",
    "secrets.file_no_read",
    "secrets.file_no_write",
    "secrets.missing",
    "secrets.needs_value",
    "secrets.no_forget",
    "secrets.no_host",
    "secrets.no_keep",
    "secrets.no_read",
    "secrets.no_store",
    "secrets.no_value",
    "secrets.short",
    "secrets.too_long",
    "session.too_large",
    "regex.long",
    "regex.none",
    "spelling.no_project",
    "spelling.not_written",
    "tasks.missing",
    "tasks.no_prompt",
    "tasks.running",
    "themes.bad_colors",
    "themes.bad_kind",
    "themes.bad_name",
    "themes.file_name",
    "themes.missing",
    "tools.changed",
    "tools.missing",
    "windows.closed",
    "certs.bad_key",
    "certs.bad_mark",
    "certs.bad_passphrase",
    "certs.needs_passphrase",
    "certs.no_key",
    "certs.none",
    "certs.not_file",
    "claude.bad_server_name",
    "claude.bad_shape",
    "claude.bad_value",
    "claude.changed",
    "claude.key_locked",
    "claude.managed_servers",
    "claude.no_change",
    "claude.no_clean_change",
    "claude.no_home",
    "claude.not_object",
    "claude.not_settings",
    "claude.too_large",
    "cookies.bad_name",
    "cookies.bad_path",
    "cookies.bad_value",
    "cookies.too_long",
    "digest.not_asked",
    "digest.not_text",
    "digest.unknown",
    "files.too_large",
    "http.bad_host",
    "oauth.bad_address",
    "oauth.bad_grant",
    "oauth.bad_settings",
    "oauth.bad_token",
    "oauth.denied",
    "oauth.has_user",
    "oauth.late",
    "oauth.late_login",
    "oauth.no_client",
    "oauth.no_host",
    "oauth.no_keep",
    "oauth.no_secret",
    "oauth.no_token",
    "oauth.not_https",
    "oauth.only_client_secret",
    "oauth.refused",
    "oauth.secret_written",
    "proto.no_service",
    "proto.not_proto",
    "proto.too_many",
    "proto.unsaved",
    "proxy.auth",
    "proxy.bad_address",
    "proxy.bad_scheme",
    "proxy.no_user",
    "proxy.refused",
    "proxy.socks4",
    "proxy.too_long",
    "proxy.too_much",
    "files.no_read",
    "http.bad_address",
    "http.bad_address_of",
    "http.bad_address_secrets",
    "http.bad_secret_name",
    "http.file_too_large",
    "http.needs_host",
    "http.no_answer",
    "http.no_host",
    "http.no_request",
    "http.no_such_request",
    "http.no_variable",
    "http.not_json",
    "http.not_live",
    "http.redirect_bad",
    "http.redirect_loop",
    "http.redirect_not_site",
    "http.redirect_secret_address",
    "http.redirect_secret_body",
    "http.request_gone",
    "http.script_failed",
    "http.secret_header_name",
    "http.secret_moves",
    "http.token_needs_file",
    "http.unfilled",
    "http.unfilled_kept",
    "grpc.bad_metadata_name",
    "grpc.bad_metadata_value",
    "grpc.header_refused",
    "grpc.no_subscriptions",
    "grpc.not_grpc",
    "grpc.not_json",
    "grpc.one_message",
    "grpc.sending_ended",
    "live.bad_address",
    "live.lost",
    "live.not_base64",
    "live.not_text",
    "live.refused",
    "live.server_closed",
    "live.server_full_stop",
    "live.too_large",
    "mqtt.bad_address",
    "mqtt.bad_filter",
    "mqtt.bad_qos",
    "mqtt.bad_topic",
    "mqtt.closed_early",
    "mqtt.no_topic",
    "mqtt.not_mqtt",
    "mqtt.password_no_user",
    "mqtt.qos_range",
    "mqtt.refused",
    "mqtt.session_no_id",
    "mqtt.too_many_waiting",
    "mqtt.will_no_topic",
    "proto.no_read",
    "socketio.bad_namespace",
    "socketio.bad_path",
    "socketio.no_subscriptions",
    "socketio.not_json",
    "socketio.not_socketio",
    "sse.no_read",
    "sse.only_listens",
    "sse.only_listens_body",
    "ws.header_owned",
    "ws.no_subscriptions",
    "home.not_folder",
    "home.inside",
    "home.not_written",
    "home.none",
    "home.words",
    "home.words_short",
    "home.no_sealed",
    "home.sealed_broken",
    "home.not_sealed",
    "load.users",
    "load.seconds",
    "collection.empty",
    "collection.no_folder",
    "collection.request_gone",
    "data.bad_column",
    "data.no_rows",
    "data.not_json",
    "data.not_list",
    "data.open_quote",
    "data.row_not_object",
    "data.too_many_rows",
    "data.twice",
    "data.unnamed_column",
    "runs.too_many",
];

/// What went wrong with a command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    /// Which trouble it is: stable, and by area (`git.push_rejected`).
    pub code: &'static str,
    /// What its text is written with.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub args: BTreeMap<&'static str, String>,
    /// The words of this program, or of the one that failed: in English, as they came.
    pub detail: String,
}

impl AppError {
    /// A trouble the interface has words for.
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        debug_assert!(CODES.contains(&code), "{code} is not among the codes");

        Self {
            code,
            args: BTreeMap::new(),
            detail: detail.into(),
        }
    }

    /// The same, with something its text needs.
    #[must_use]
    pub fn with(mut self, name: &'static str, value: impl Into<String>) -> Self {
        self.args.insert(name, value.into());

        self
    }
}

impl AppError {
    /// The same with its words passed through what takes the secrets out of a text: the
    /// detail, and what its text is written with.
    #[must_use]
    pub fn cleaned(mut self, clean: impl Fn(&str) -> String) -> Self {
        self.detail = clean(&self.detail);
        for value in self.args.values_mut() {
            *value = clean(value);
        }

        self
    }
}

/// A trouble as it is kept in a file, to be read again: the same as `AppError`, with a
/// code that is read as it was written.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Problem {
    pub code: String,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub args: BTreeMap<String, String>,
    pub detail: String,
}

impl Problem {
    /// What is kept of an error; nothing of one with no code, whose words are all it has.
    pub fn of(error: &AppError) -> Option<Self> {
        (error.code != OTHER).then(|| Self {
            code: error.code.to_string(),
            args: error
                .args
                .iter()
                .map(|(name, value)| ((*name).to_string(), value.clone()))
                .collect(),
            detail: error.detail.clone(),
        })
    }

    /// Passes its words through what takes the secrets out of a text.
    pub fn clean(&mut self, clean: impl Fn(&str) -> String) {
        self.detail = clean(&self.detail);
        for value in self.args.values_mut() {
            *value = clean(value);
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.detail)
    }
}

impl std::error::Error for AppError {}

impl From<String> for AppError {
    fn from(detail: String) -> Self {
        Self::new(OTHER, detail)
    }
}

// where a text is all that is asked for (the command line, the tools of an agent)
impl From<AppError> for String {
    fn from(error: AppError) -> Self {
        error.detail
    }
}

impl From<&str> for AppError {
    fn from(detail: &str) -> Self {
        Self::new(OTHER, detail)
    }
}

/// What a command gives.
pub type CommandResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_cleaned_has_no_secret_in_its_words_nor_in_what_its_text_takes() {
        let error = AppError::new("live.refused", "the server did not let it in: s3cret-token")
            .with("name", "wss://host/?key=s3cret-token")
            .cleaned(|text| text.replace("s3cret-token", "[secret:KEY]"));
        let told = serde_json::to_string(&error).unwrap();

        assert!(!told.contains("s3cret-token"), "{told}");
        assert_eq!(error.args["name"], "wss://host/?key=[secret:KEY]");
    }

    #[test]
    fn what_has_no_code_keeps_its_words() {
        let error = AppError::from("no such file".to_string());

        assert_eq!(error.code, OTHER);
        assert_eq!(error.to_string(), "no such file");
        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({ "code": "other", "detail": "no such file" })
        );
    }

    #[test]
    fn a_code_goes_with_what_its_text_needs() {
        let error = AppError::new("files.changed_outside", "it changed").with("path", "a.txt");

        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({
                "code": "files.changed_outside",
                "args": { "path": "a.txt" },
                "detail": "it changed"
            })
        );
    }

    #[test]
    fn no_code_is_said_twice() {
        let mut codes = CODES.to_vec();

        codes.sort_unstable();
        codes.dedup();
        assert_eq!(codes.len(), CODES.len());
    }
}
