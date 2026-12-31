//! What the page asks of the requests besides making them: the cookies there are, the
//! tokens somebody logs in for, and who is trusted on the way. No value of a token, of a
//! password or of a passphrase comes back; that of a cookie does, for who edits them.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{Emitter, State, WebviewWindow};

use crate::config::{CertificateConfig, HttpConfig, ProxyConfig};
use crate::http_auth::oauth::{self, Asking, TokenInfo};
use crate::http_cookies::{Cookie, CookieKey, Jar};
use crate::http_net::{proxy, trust};
use crate::AppState;

use crate::error::CommandResult;

/// Told to the window that logs in with a device: the code to write at the server.
pub const DEVICE_EVENT: &str = "oauth://device";

/// Follows the settings of the requests when they change. The store of the system may take
/// its time: nobody waits for it.
pub(crate) fn follow_settings(state: &AppState, before: HttpConfig, now: &HttpConfig) {
    if before == *now {
        return;
    }

    let (session, vault, now) = (state.http.clone(), state.vault.clone(), now.clone());

    std::thread::spawn(move || {
        if let Err(error) = session.lock().follow(&before, &now, &vault) {
            eprintln!("vektora: {error}");
        }
    });
}

/// Works on the cookies of an environment, and keeps them when the settings say so. Gives
/// the ones there are.
fn cookies(
    state: &AppState,
    environment: &str,
    change: impl FnOnce(&Jar) -> CommandResult<()>,
) -> CommandResult<Vec<Cookie>> {
    let mut session = state.http.lock();
    let jar = session.jar(&state.vault, environment);

    change(&jar)?;
    session.keep_jar(&state.vault, environment)?;

    Ok(jar.list())
}

/// The cookies of an environment, with their values.
#[tauri::command(async)]
pub fn cookies_list(state: State<'_, AppState>, environment: String) -> CommandResult<Vec<Cookie>> {
    cookies(&state, &environment, |_| Ok(()))
}

/// Writes a cookie, in the place of another when it was one. Gives the ones there are.
#[tauri::command(async)]
pub fn cookie_save(
    state: State<'_, AppState>,
    environment: String,
    cookie: Cookie,
    before: Option<CookieKey>,
) -> CommandResult<Vec<Cookie>> {
    cookies(&state, &environment, |jar| jar.save(cookie, before.as_ref()))
}

/// Takes a cookie away. Gives the ones that are left.
#[tauri::command(async)]
pub fn cookie_remove(
    state: State<'_, AppState>,
    environment: String,
    cookie: CookieKey,
) -> CommandResult<Vec<Cookie>> {
    cookies(&state, &environment, |jar| {
        jar.remove(&cookie);

        Ok(())
    })
}

/// Takes away every cookie of an environment, or those of a domain. Gives the ones that
/// are left.
#[tauri::command(async)]
pub fn cookies_clear(
    state: State<'_, AppState>,
    environment: String,
    domain: Option<String>,
) -> CommandResult<Vec<Cookie>> {
    cookies(&state, &environment, |jar| {
        jar.clear(domain.as_deref());

        Ok(())
    })
}

/// The tokens of OAuth 2 an environment may use, and how each is.
#[tauri::command(async)]
pub fn oauth_list(state: State<'_, AppState>, environment: String) -> Vec<TokenInfo> {
    let http = state.config.lock().http.clone();

    oauth::list(&http, &environment, &state.vault)
}

/// Gets a token with the person: in the browser, with a code to write at the server
/// (`DEVICE_EVENT`), or with the secret of the client. Ends when there is one.
#[tauri::command]
pub async fn oauth_login(
    window: WebviewWindow,
    state: State<'_, AppState>,
    environment: String,
    name: String,
) -> CommandResult<TokenInfo> {
    let http = state.config.lock().http.clone();
    let language = state.language.lock().clone();
    let (vault, session) = (state.vault.clone(), state.http.clone());
    let key = (environment.clone(), name.clone());
    let is_cancelled = Arc::new(AtomicBool::new(false));

    // the one that was being waited for is not any more
    if let Some(before) = state
        .oauth_logins
        .lock()
        .insert(key.clone(), is_cancelled.clone())
    {
        before.store(true, Ordering::Relaxed);
    }

    let mark = is_cancelled.clone();
    let done = tauri::async_runtime::spawn_blocking(move || {
        let networks = session.lock().networks();
        let around = oauth::Around {
            network: networks.get(&http.network, &vault),
            vault,
        };

        oauth::login(
            &oauth::Profile::of(&http, &environment, &name)?,
            &around,
            &Asking {
                open: &|url| {
                    crate::commands::open_external(url.into()).map_err(|error| error.detail)
                },
                tell: &|code| {
                    let _ = window.emit_to(window.label(), DEVICE_EVENT, code);
                },
                language: &language,
                is_cancelled: &mark,
                patience: Asking::PATIENCE,
            },
        )
    })
    .await
    .map_err(|_| crate::error::AppError::new("http.no_login", "it was not possible to log in"));

    {
        let mut logins = state.oauth_logins.lock();

        if logins
            .get(&key)
            .is_some_and(|held| Arc::ptr_eq(held, &is_cancelled))
        {
            logins.remove(&key);
        }
    }

    done?.map_err(Into::into)
}

/// Stops waiting for somebody to log in.
#[tauri::command]
pub fn oauth_cancel(state: State<'_, AppState>, environment: String, name: String) {
    if let Some(mark) = state.oauth_logins.lock().get(&(environment, name)) {
        mark.store(true, Ordering::Relaxed);
    }
}

/// Forgets a token.
#[tauri::command(async)]
pub fn oauth_forget(
    state: State<'_, AppState>,
    environment: String,
    name: String,
) -> CommandResult<()> {
    oauth::forget(&state.vault, &environment, &name).map_err(Into::into)
}

/// The certificates of a file of authorities, and which of them are trusted.
#[tauri::command(async)]
pub fn network_authorities(
    state: State<'_, AppState>,
    file: String,
) -> CommandResult<Vec<trust::CertificateInfo>> {
    trust::authorities_of(&file, &state.vault).map_err(Into::into)
}

/// Trusts authorities by their fingerprints, or no longer does.
#[tauri::command(async)]
pub fn network_accept(
    state: State<'_, AppState>,
    fingerprints: Vec<String>,
    is_accepted: bool,
) -> CommandResult<()> {
    trust::accept(&state.vault, &fingerprints, is_accepted)}

/// Whose a certificate that says who asks is; an error when it cannot be used.
#[tauri::command(async)]
pub fn network_certificate(
    state: State<'_, AppState>,
    certificate: CertificateConfig,
) -> CommandResult<trust::CertificateInfo> {
    trust::check(&state.vault, &certificate)}

/// Keeps the passphrase of a certificate; an empty one is forgotten.
#[tauri::command(async)]
pub fn network_passphrase(
    state: State<'_, AppState>,
    certificate: CertificateConfig,
    passphrase: String,
) -> CommandResult<()> {
    trust::keep_passphrase(&state.vault, &certificate, &passphrase)}

/// Keeps the password of the proxy of the settings; an empty one is forgotten.
#[tauri::command(async)]
pub fn network_proxy_password(
    state: State<'_, AppState>,
    proxy: ProxyConfig,
    password: String,
) -> CommandResult<()> {
    proxy::keep_password(&state.vault, &proxy, &password)}

/// Whether there is a password for the proxy of the settings.
#[tauri::command(async)]
pub fn network_has_proxy_password(state: State<'_, AppState>, proxy: ProxyConfig) -> bool {
    proxy::has_password(&state.vault, &proxy)
}
