//! REST calls to the NEXORA backend. Runs in Rust so the webview avoids CORS and never holds the client secret.
use crate::error::{AppError, AppResult};
use crate::secrets;
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE};
use reqwest::Method;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiResponse {
    pub status: u16,
    pub body: Value,
}

/// Which credential to attach. `User` takes a bearer token from the caller; `Client` is read from the keychain.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthKind {
    None,
    User,
    Client,
}

impl AuthKind {
    pub fn parse(s: &str) -> AppResult<Self> {
        match s {
            "none" => Ok(AuthKind::None),
            "user" => Ok(AuthKind::User),
            "client" => Ok(AuthKind::Client),
            _ => Err(AppError::msg("Unknown auth kind")),
        }
    }
}

/// Joins a base URL and a relative API path. The path must start with `/` and may not contain `..`.
pub fn join_url(base: &str, path: &str) -> AppResult<String> {
    if !path.starts_with('/') || path.contains("..") || path.contains("://") || path.contains('\\') {
        return Err(AppError::msg("Invalid API path"));
    }
    Ok(format!("{}{}", base.trim_end_matches('/'), path))
}

pub fn authorization_value(kind: AuthKind, user_token: Option<&str>) -> AppResult<Option<String>> {
    match kind {
        AuthKind::None => Ok(None),
        AuthKind::User => {
            let t = user_token.filter(|t| !t.is_empty()).ok_or_else(|| AppError::msg("Not signed in"))?;
            Ok(Some(format!("Bearer {t}")))
        }
        AuthKind::Client => {
            let c = secrets::load_client_credential()?.ok_or_else(|| AppError::msg("This PC is not paired yet"))?;
            Ok(Some(format!("Client {c}")))
        }
    }
}

pub fn client_authorization() -> AppResult<String> {
    authorization_value(AuthKind::Client, None)?.ok_or_else(|| AppError::msg("This PC is not paired yet"))
}

pub async fn send_json(
    http: &reqwest::Client,
    base: &str,
    method: &str,
    path: &str,
    authorization: Option<String>,
    body: Option<Value>,
) -> AppResult<ApiResponse> {
    let m = Method::from_bytes(method.as_bytes()).map_err(|_| AppError::msg("Unsupported HTTP method"))?;
    let mut req = http.request(m, join_url(base, path)?);
    if let Some(a) = authorization {
        req = req.header(AUTHORIZATION, a);
    }
    if let Some(b) = body {
        req = req.header(CONTENT_TYPE, "application/json").json(&b);
    }
    let resp = req.send().await?;
    let status = resp.status().as_u16();
    let text = resp.text().await?;
    let body = if text.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&text).unwrap_or(Value::String(text))
    };
    Ok(ApiResponse { status, body })
}

/// Maps a non-2xx backend response to a readable message (the backend's `message` field when present).
pub fn ensure_ok(resp: &ApiResponse) -> AppResult<()> {
    if (200..300).contains(&resp.status) {
        return Ok(());
    }
    let msg = match &resp.body {
        Value::Object(o) => match o.get("message") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Array(a)) => a.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>().join("; "),
            _ => format!("Request failed with status {}", resp.status),
        },
        _ => format!("Request failed with status {}", resp.status),
    };
    Err(AppError::msg(msg))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn join_url_rejects_traversal_and_absolute_urls() {
        assert_eq!(join_url("http://h/api/v1/", "/transfers").unwrap(), "http://h/api/v1/transfers");
        assert!(join_url("http://h", "transfers").is_err());
        assert!(join_url("http://h", "/../secret").is_err());
        assert!(join_url("http://h", "//evil.example.com/x").is_ok());
        assert!(join_url("http://h", "/a://b").is_err());
    }

    #[test]
    fn auth_kind_parses() {
        assert_eq!(AuthKind::parse("user").unwrap(), AuthKind::User);
        assert!(AuthKind::parse("admin").is_err());
    }

    #[test]
    fn user_auth_needs_token() {
        assert!(authorization_value(AuthKind::User, None).is_err());
        assert_eq!(authorization_value(AuthKind::User, Some("abc")).unwrap().as_deref(), Some("Bearer abc"));
        assert_eq!(authorization_value(AuthKind::None, None).unwrap(), None);
    }

    #[test]
    fn ensure_ok_surfaces_backend_message() {
        let r = ApiResponse { status: 400, body: serde_json::json!({ "message": "Invalid or expired pairing token" }) };
        assert_eq!(ensure_ok(&r).unwrap_err().to_string(), "Invalid or expired pairing token");
        let ok = ApiResponse { status: 200, body: Value::Null };
        assert!(ensure_ok(&ok).is_ok());
    }
}
