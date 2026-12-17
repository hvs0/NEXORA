mod api;
mod error;
mod files;
mod lan;
mod secrets;
mod settings;
mod transfers;

use api::{authorization_value, ensure_ok, send_json, ApiResponse, AuthKind};
use error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use settings::Settings;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};
use transfers::UploadOutcome;
use lan::{
    identity,
    pairing::{DeviceRecord, PendingPairing},
    runtime::{LanService, LanStatus, PairingQr},
    store::{IncomingSnapshot, Offer, OfferSnapshot, TransferState},
};

pub struct AppState {
    settings_path: PathBuf,
    settings: Mutex<Settings>,
    http: reqwest::Client,
}

impl AppState {
    fn base_url(&self) -> String {
        self.settings.lock().map(|s| s.api_base_url.clone()).unwrap_or_default()
    }
    fn background_mode(&self) -> bool {
        self.settings.lock().map(|s| s.background_mode).unwrap_or(false)
    }
}

// ---------- LAN (offline) transfer ----------

pub struct LanState(pub LanService);

fn lan_err(e: lan::error::LanError) -> AppError {
    AppError::msg(format!("LAN transfer error: {e:?}"))
}

/// Loads the laptop's TLS identity from Credential Manager, or creates one on first run.
fn load_or_create_lan_identity() -> AppResult<identity::Identity> {
    if let Some((cert_pem, key_pem)) = secrets::load_lan_identity()? {
        let fingerprint = identity::fingerprint_of_pem(&cert_pem).map_err(lan_err)?;
        return Ok(identity::Identity { cert_pem, key_pem, fingerprint });
    }
    let created = identity::generate().map_err(lan_err)?;
    secrets::store_lan_identity(&created.cert_pem, &created.key_pem)?;
    Ok(created)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OfferFileView {
    file_id: String,
    name: String,
    size: u64,
    sha256: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OfferView {
    offer_id: String,
    device_id: String,
    files: Vec<OfferFileView>,
}

impl From<Offer> for OfferView {
    fn from(o: Offer) -> Self {
        OfferView {
            offer_id: o.id,
            device_id: o.device_id,
            files: o
                .files
                .into_iter()
                .map(|f| OfferFileView { file_id: f.id, name: f.name, size: f.size, sha256: f.sha256 })
                .collect(),
        }
    }
}

#[tauri::command]
async fn lan_status(lan: tauri::State<'_, LanState>) -> AppResult<LanStatus> {
    Ok(lan.0.status().await)
}

#[tauri::command]
async fn lan_start(lan: tauri::State<'_, LanState>) -> AppResult<LanStatus> {
    lan.0.start().await.map_err(lan_err)
}

#[tauri::command]
async fn lan_stop(lan: tauri::State<'_, LanState>) -> AppResult<LanStatus> {
    lan.0.stop().await.map_err(lan_err)?;
    Ok(lan.0.status().await)
}

#[tauri::command]
async fn lan_begin_pairing(lan: tauri::State<'_, LanState>) -> AppResult<PairingQr> {
    lan.0.begin_pairing().await.map_err(lan_err)
}

/// Phones waiting for the laptop user to confirm a pairing.
#[tauri::command]
fn lan_pending_pairings(lan: tauri::State<'_, LanState>) -> AppResult<Vec<PendingPairing>> {
    lan.0.pending_pairings().map_err(lan_err)
}

#[tauri::command]
fn lan_confirm_pairing(lan: tauri::State<'_, LanState>, request_id: String) -> AppResult<String> {
    lan.0.confirm_pairing(&request_id).map_err(lan_err)
}

#[tauri::command]
fn lan_decline_pairing(lan: tauri::State<'_, LanState>, request_id: String) -> AppResult<()> {
    lan.0.decline_pairing(&request_id).map_err(lan_err)
}

/// Incoming transfers: awaiting approval, in progress, and finished.
#[tauri::command]
async fn lan_transfers(lan: tauri::State<'_, LanState>) -> AppResult<Vec<IncomingSnapshot>> {
    Ok(lan.0.transfers().await)
}

#[tauri::command]
async fn lan_decide_transfer(lan: tauri::State<'_, LanState>, transfer_id: String, accept: bool) -> AppResult<TransferState> {
    lan.0.decide_transfer(&transfer_id, accept).await.map_err(lan_err)
}

#[tauri::command]
async fn lan_cancel_transfer(lan: tauri::State<'_, LanState>, transfer_id: String) -> AppResult<()> {
    lan.0.cancel_transfer(&transfer_id).await.map_err(lan_err)
}

/// Whether the Windows Firewall rule for the LAN server exists. Read-only; creating it needs administrator rights.
#[tauri::command]
async fn lan_firewall_status() -> lan::runtime::FirewallStatus {
    tauri::async_runtime::spawn_blocking(lan::runtime::firewall_status).await.unwrap_or_else(|_| lan::runtime::parse_firewall_output(false, ""))
}

#[tauri::command]
async fn lan_offers(lan: tauri::State<'_, LanState>) -> AppResult<Vec<OfferSnapshot>> {
    Ok(lan.0.offers().await)
}

#[tauri::command]
fn lan_devices(lan: tauri::State<'_, LanState>) -> AppResult<Vec<DeviceRecord>> {
    lan.0.devices().map_err(lan_err)
}

#[tauri::command]
async fn lan_revoke_device(lan: tauri::State<'_, LanState>, device_id: String) -> AppResult<bool> {
    lan.0.revoke(&device_id).await.map_err(lan_err)
}

/// Offers files from this laptop to one paired device. Paths come from the desktop file picker.
#[tauri::command]
async fn lan_offer_files(lan: tauri::State<'_, LanState>, device_id: String, paths: Vec<String>) -> AppResult<OfferView> {
    let paths: Vec<std::path::PathBuf> = paths.into_iter().map(std::path::PathBuf::from).collect();
    if paths.iter().any(|p| !p.is_absolute()) {
        return Err(AppError::msg("Offered files must be chosen with the file picker"));
    }
    lan.0.offer(&device_id, paths).await.map(OfferView::from).map_err(lan_err)
}

#[tauri::command]
async fn lan_cancel_offer(lan: tauri::State<'_, LanState>, offer_id: String) -> AppResult<()> {
    lan.0.cancel_offer(&offer_id).await.map_err(lan_err)
}

// ---------- settings ----------

#[tauri::command]
fn get_settings(state: tauri::State<'_, AppState>) -> AppResult<Settings> {
    Ok(state.settings.lock().map_err(|_| AppError::msg("Settings unavailable"))?.clone())
}

#[tauri::command]
fn save_settings(state: tauri::State<'_, AppState>, api_base_url: String, background_mode: bool) -> AppResult<Settings> {
    let next = Settings { api_base_url: Settings::validate_base_url(&api_base_url)?, background_mode };
    next.save(&state.settings_path)?;
    *state.settings.lock().map_err(|_| AppError::msg("Settings unavailable"))? = next.clone();
    Ok(next)
}

// ---------- secrets ----------

#[tauri::command]
fn session_store_refresh(token: String) -> AppResult<()> {
    if token.len() < 16 || token.len() > 2048 {
        return Err(AppError::msg("Invalid session token"));
    }
    secrets::store_refresh_token(&token)
}

#[tauri::command]
fn session_load_refresh() -> AppResult<Option<String>> {
    secrets::load_refresh_token()
}

#[tauri::command]
fn session_clear_refresh() -> AppResult<()> {
    secrets::clear_refresh_token()
}

/// Returns this PC's client id (the non-secret part of the credential), or None if not paired.
/// The secret itself never reaches the webview.
#[tauri::command]
fn client_identity() -> AppResult<Option<String>> {
    Ok(secrets::load_client_credential()?.and_then(|c| c.split_once(':').map(|(id, _)| id.to_string())))
}

#[tauri::command]
fn client_clear_credential() -> AppResult<()> {
    secrets::clear_client_credential()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompleteBody {
    client_id: String,
    credential: String,
}

/// Redeems a one-time pairing token for this PC (platform WINDOWS) and stores the returned credential in the keychain.
#[tauri::command]
async fn client_register_this_pc(state: tauri::State<'_, AppState>, token: String, name: String) -> AppResult<Value> {
    let name = name.trim().to_string();
    if name.is_empty() || name.len() > 80 {
        return Err(AppError::msg("PC name must be 1-80 characters"));
    }
    let body = json!({ "token": token, "name": name, "platform": "WINDOWS" });
    let resp = send_json(&state.http, &state.base_url(), "POST", "/pairing/complete", None, Some(body)).await?;
    ensure_ok(&resp)?;
    let parsed: CompleteBody = serde_json::from_value(resp.body.clone()).map_err(|_| AppError::msg("Unexpected pairing response"))?;
    if !valid_credential(&parsed.credential) {
        return Err(AppError::msg("Unexpected pairing response"));
    }
    secrets::store_client_credential(&parsed.credential)?;
    Ok(json!({ "clientId": parsed.client_id }))
}

/// Expected shape `<uuid>:<secret>`; the secret is 20-128 url-safe characters.
fn valid_credential(c: &str) -> bool {
    match c.split_once(':') {
        Some((id, secret)) => {
            id.len() == 36
                && id.chars().all(|ch| ch.is_ascii_hexdigit() || ch == '-')
                && (20..=128).contains(&secret.len())
                && secret.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
        }
        None => false,
    }
}

// ---------- REST ----------

#[tauri::command]
async fn api_call(
    state: tauri::State<'_, AppState>,
    method: String,
    path: String,
    auth: String,
    user_token: Option<String>,
    body: Option<Value>,
) -> AppResult<ApiResponse> {
    let kind = AuthKind::parse(&auth)?;
    let authz = authorization_value(kind, user_token.as_deref())?;
    send_json(&state.http, &state.base_url(), &method, &path, authz, body).await
}

// ---------- files & transfers ----------

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FileDigest {
    sha256: String,
    size: u64,
}

/// Streams the file once to compute its SHA-256 and size. Used before creating a transfer session.
#[tauri::command]
async fn hash_file(path: String) -> AppResult<FileDigest> {
    let p = Path::new(&path);
    if !p.is_file() {
        return Err(AppError::msg("Not a file"));
    }
    let size = tokio::fs::metadata(p).await?.len();
    if size == 0 {
        return Err(AppError::msg("Empty files cannot be sent"));
    }
    let sha256 = files::sha256_file(p).await?;
    Ok(FileDigest { sha256, size })
}

#[tauri::command]
async fn upload_file(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    transfer_id: String,
    file_id: String,
    path: String,
    size: u64,
) -> AppResult<UploadOutcome> {
    let base = state.base_url();
    transfers::upload_file(&app, &state.http, &base, &transfer_id, &file_id, Path::new(&path), size).await
}

#[tauri::command]
async fn download_file(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    transfer_id: String,
    file_id: String,
    name: String,
    size: u64,
    sha256: String,
    dest_dir: String,
) -> AppResult<String> {
    let base = state.base_url();
    let out = transfers::download_file(&app, &state.http, &base, &transfer_id, &file_id, &name, size, &sha256, Path::new(&dest_dir)).await?;
    Ok(out.to_string_lossy().into_owned())
}

// ---------- window / tray ----------

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItemBuilder::with_id("show", "Show NEXORA").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
    let menu = MenuBuilder::new(app).items(&[&show, &quit]).build()?;
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("NEXORA")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--minimized"])))
        .setup(|app| {
            let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
            let settings_path = dir.join("settings.json");
            let settings = Settings::load(&settings_path);
            let http = reqwest::Client::builder()
                .user_agent("NEXORA-Desktop")
                .timeout(std::time::Duration::from_secs(60))
                .build()
                .map_err(|e| e.to_string())?;
            let lan_identity = load_or_create_lan_identity().map_err(|e| e.to_string())?;
            let inbox = app.path().download_dir().map_err(|e| e.to_string())?.join("NEXORA");
            let device_name = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "NEXORA laptop".to_string());
            let lan = LanService::open(&dir, inbox, &device_name, lan_identity).map_err(|e| format!("{e:?}"))?;
            app.manage(LanState(lan));
            app.manage(AppState { settings_path, settings: Mutex::new(settings), http });
            setup_tray(app.handle())?;
            if std::env::args().any(|a| a == "--minimized") {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let bg = window.app_handle().state::<AppState>().background_mode();
                if bg {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            session_store_refresh,
            session_load_refresh,
            session_clear_refresh,
            client_identity,
            client_clear_credential,
            client_register_this_pc,
            api_call,
            hash_file,
            upload_file,
            download_file,
            lan_status,
            lan_start,
            lan_stop,
            lan_begin_pairing,
            lan_devices,
            lan_revoke_device,
            lan_offer_files,
            lan_cancel_offer,
            lan_pending_pairings,
            lan_confirm_pairing,
            lan_decline_pairing,
            lan_transfers,
            lan_decide_transfer,
            lan_cancel_transfer,
            lan_offers,
            lan_firewall_status,
        ])
        .build(tauri::generate_context!())
        .expect("error while building NEXORA desktop");

    // Closing the window with background mode on hides it (see on_window_event); the tray "Quit" item exits.
    app.run(|_, _| {});
}
