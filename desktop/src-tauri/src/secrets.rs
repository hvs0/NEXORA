//! Secrets live in Windows Credential Manager via the keyring crate.
//! The webview never reads the client credential; it only asks whether one exists.
use crate::error::{AppError, AppResult};
use keyring::Entry;

const SERVICE: &str = "app.nexora.desktop";
const USER_REFRESH: &str = "user-refresh-token";
const CLIENT_CREDENTIAL: &str = "client-credential";
const LAN_CERT: &str = "lan-tls-cert";
const LAN_KEY: &str = "lan-tls-key";

fn entry(name: &str) -> AppResult<Entry> {
    Entry::new(SERVICE, name).map_err(|e| AppError::Keychain(e.to_string()))
}

fn read(name: &str) -> AppResult<Option<String>> {
    match entry(name)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Keychain(e.to_string())),
    }
}

fn write(name: &str, value: &str) -> AppResult<()> {
    entry(name)?.set_password(value).map_err(|e| AppError::Keychain(e.to_string()))
}

fn delete(name: &str) -> AppResult<()> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Keychain(e.to_string())),
    }
}

pub fn store_refresh_token(token: &str) -> AppResult<()> {
    write(USER_REFRESH, token)
}
pub fn load_refresh_token() -> AppResult<Option<String>> {
    read(USER_REFRESH)
}
pub fn clear_refresh_token() -> AppResult<()> {
    delete(USER_REFRESH)
}

/// Client credential in the form `<clientId>:<secret>`.
pub fn store_client_credential(credential: &str) -> AppResult<()> {
    write(CLIENT_CREDENTIAL, credential)
}
pub fn load_client_credential() -> AppResult<Option<String>> {
    read(CLIENT_CREDENTIAL)
}
pub fn clear_client_credential() -> AppResult<()> {
    delete(CLIENT_CREDENTIAL)
}

/// The LAN server's certificate and private key. Both are PEM text. The key never leaves Credential Manager.
pub fn load_lan_identity() -> AppResult<Option<(String, String)>> {
    match (read(LAN_CERT)?, read(LAN_KEY)?) {
        (Some(cert), Some(key)) => Ok(Some((cert, key))),
        _ => Ok(None),
    }
}

pub fn store_lan_identity(cert_pem: &str, key_pem: &str) -> AppResult<()> {
    write(LAN_CERT, cert_pem)?;
    write(LAN_KEY, key_pem)
}
