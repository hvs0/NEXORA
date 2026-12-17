//! HTTPS server for local transfers. Every route except `/info` and `/pair` needs a device credential
//! in the form `Authorization: Device <deviceId>:<token>`. Tokens are never logged or echoed.
use crate::lan::{
    error::{LanError, LanResult},
    identity::Identity,
    pairing::{DeviceRegistry, PairingState},
    store::{FileSpec, Store, MAX_CHUNK_BYTES},
};
use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::Response,
    routing::{get, post, put},
    Json, Router,
};
use axum_server::{tls_rustls::RustlsConfig, Handle};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::io::{AsyncSeekExt, AsyncReadExt};
use tokio_util::io::ReaderStream;

pub const PROTOCOL_VERSION: u32 = 1;
const BASE: &str = "/lan/v1";

/// Everything the handlers share. Locks are std mutexes held only for short, non-async sections.
pub struct Shared {
    pub device_id: String,
    pub device_name: String,
    pub fingerprint: String,
    pub pairing: Mutex<PairingState>,
    pub registry: Mutex<DeviceRegistry>,
    pub store: Store,
}

pub type SharedRef = Arc<Shared>;

fn valid_id(s: &str) -> bool {
    (8..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// Returns the authenticated device id, or Unauthorized. Does not reveal which part was wrong.
fn authenticate(headers: &HeaderMap, shared: &Shared) -> LanResult<String> {
    let raw = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .ok_or(LanError::Unauthorized)?;
    let rest = raw.strip_prefix("Device ").ok_or(LanError::Unauthorized)?;
    let (id, token) = rest.split_once(':').ok_or(LanError::Unauthorized)?;
    if !valid_id(id) || token.is_empty() || token.len() > 128 {
        return Err(LanError::Unauthorized);
    }
    let registry = shared.registry.lock().map_err(|_| LanError::Storage)?;
    if registry.authenticate(id, token) {
        Ok(id.to_string())
    } else {
        Err(LanError::Unauthorized)
    }
}

pub fn router(shared: SharedRef) -> Router {
    Router::new()
        .route(&format!("{BASE}/info"), get(info))
        .route(&format!("{BASE}/pair"), post(pair))
        .route(&format!("{BASE}/transfers"), post(create_transfer))
        .route(&format!("{BASE}/transfers/:tid/files/:fid/offset"), get(get_offset))
        .route(&format!("{BASE}/transfers/:tid/files/:fid/chunks"), put(put_chunk))
        .route(&format!("{BASE}/transfers/:tid/cancel"), post(cancel_transfer))
        .route(&format!("{BASE}/offers"), get(list_offers))
        .route(&format!("{BASE}/offers/:oid/files/:fid/content"), get(offer_content))
        .route(&format!("{BASE}/offers/:oid/cancel"), post(cancel_offer))
        .with_state(shared)
}

async fn info(State(s): State<SharedRef>) -> Json<Value> {
    Json(json!({
        "protocol": PROTOCOL_VERSION,
        "deviceId": s.device_id,
        "name": s.device_name,
        "fingerprint": s.fingerprint,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairBody {
    device_id: String,
    device_name: String,
    proof: String,
}

async fn pair(State(s): State<SharedRef>, Json(body): Json<PairBody>) -> LanResult<(StatusCode, Json<Value>)> {
    if !valid_id(&body.device_id) {
        return Err(LanError::BadRequest("invalid_device_id"));
    }
    let name = body.device_name.trim();
    if name.is_empty() || name.chars().count() > 64 {
        return Err(LanError::BadRequest("invalid_device_name"));
    }
    if body.proof.len() != 64 || !body.proof.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(LanError::BadRequest("invalid_proof"));
    }
    {
        let mut pairing = s.pairing.lock().map_err(|_| LanError::Storage)?;
        pairing.redeem(&body.device_id, &s.fingerprint, &body.proof, Instant::now())?;
    }
    let token = s
        .registry
        .lock()
        .map_err(|_| LanError::Storage)?
        .register(&body.device_id, name)?;
    // The token is returned once, over the pinned TLS connection, and is not stored in plain text.
    Ok((
        StatusCode::CREATED,
        Json(json!({ "token": token, "deviceId": s.device_id, "name": s.device_name, "fingerprint": s.fingerprint })),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileInput {
    name: String,
    size: u64,
    sha256: String,
}

#[derive(Deserialize)]
struct CreateBody {
    files: Vec<FileInput>,
}

async fn create_transfer(
    State(s): State<SharedRef>,
    headers: HeaderMap,
    Json(body): Json<CreateBody>,
) -> LanResult<(StatusCode, Json<Value>)> {
    let device = authenticate(&headers, &s)?;
    let specs = body
        .files
        .into_iter()
        .map(|f| FileSpec { name: f.name, size: f.size, sha256: f.sha256 })
        .collect();
    let t = s.store.create_incoming(&device, specs).await?;
    let files: Vec<Value> = t
        .files
        .iter()
        .map(|f| json!({ "fileId": f.id, "index": f.index, "name": f.name, "size": f.size }))
        .collect();
    Ok((StatusCode::CREATED, Json(json!({ "transferId": t.id, "files": files }))))
}

async fn get_offset(
    State(s): State<SharedRef>,
    headers: HeaderMap,
    Path((tid, fid)): Path<(String, String)>,
) -> LanResult<Json<Value>> {
    let device = authenticate(&headers, &s)?;
    let bytes = s.store.offset(&device, &tid, &fid).await?;
    Ok(Json(json!({ "bytesReceived": bytes })))
}

#[derive(Deserialize)]
struct OffsetQuery {
    offset: u64,
}

async fn put_chunk(
    State(s): State<SharedRef>,
    headers: HeaderMap,
    Path((tid, fid)): Path<(String, String)>,
    Query(q): Query<OffsetQuery>,
    body: Body,
) -> LanResult<Json<Value>> {
    let device = authenticate(&headers, &s)?;
    // Require a declared length so an oversized body is refused before it is read.
    let declared = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok())
        .ok_or(LanError::LengthRequired)?;
    if declared > MAX_CHUNK_BYTES {
        return Err(LanError::ChunkTooLarge);
    }
    let bytes = axum::body::to_bytes(body, MAX_CHUNK_BYTES as usize)
        .await
        .map_err(|_| LanError::ChunkTooLarge)?;
    let outcome = s.store.append(&device, &tid, &fid, q.offset, &bytes).await?;
    Ok(Json(json!({ "bytesReceived": outcome.bytes_received, "complete": outcome.complete })))
}

async fn cancel_transfer(
    State(s): State<SharedRef>,
    headers: HeaderMap,
    Path(tid): Path<String>,
) -> LanResult<Json<Value>> {
    let device = authenticate(&headers, &s)?;
    s.store.cancel_incoming(&device, &tid).await?;
    Ok(Json(json!({ "cancelled": true })))
}

async fn list_offers(State(s): State<SharedRef>, headers: HeaderMap) -> LanResult<Json<Value>> {
    let device = authenticate(&headers, &s)?;
    let offers: Vec<Value> = s
        .store
        .list_offers(&device)
        .await
        .into_iter()
        .map(|o| {
            let files: Vec<Value> = o
                .files
                .iter()
                .map(|f| json!({ "fileId": f.id, "name": f.name, "size": f.size, "sha256": f.sha256 }))
                .collect();
            json!({ "offerId": o.id, "files": files })
        })
        .collect();
    Ok(Json(json!({ "offers": offers })))
}

async fn cancel_offer(
    State(s): State<SharedRef>,
    headers: HeaderMap,
    Path(oid): Path<String>,
) -> LanResult<Json<Value>> {
    let device = authenticate(&headers, &s)?;
    s.store.cancel_offer(&device, &oid).await?;
    Ok(Json(json!({ "cancelled": true })))
}

/// Parses one `bytes=start-end` or `bytes=start-` range. Suffix and multiple ranges are refused.
pub fn parse_range(value: &str, size: u64) -> LanResult<(u64, u64)> {
    let spec = value.strip_prefix("bytes=").ok_or(LanError::BadRequest("invalid_range"))?;
    if spec.contains(',') {
        return Err(LanError::BadRequest("multiple_ranges_unsupported"));
    }
    let (a, b) = spec.split_once('-').ok_or(LanError::BadRequest("invalid_range"))?;
    if a.is_empty() {
        return Err(LanError::BadRequest("suffix_ranges_unsupported"));
    }
    let start: u64 = a.parse().map_err(|_| LanError::BadRequest("invalid_range"))?;
    if size == 0 || start >= size {
        return Err(LanError::RangeNotSatisfiable);
    }
    let end: u64 = if b.is_empty() {
        size - 1
    } else {
        b.parse().map_err(|_| LanError::BadRequest("invalid_range"))?
    };
    if end < start {
        return Err(LanError::BadRequest("invalid_range"));
    }
    Ok((start, end.min(size - 1)))
}

async fn offer_content(
    State(s): State<SharedRef>,
    headers: HeaderMap,
    Path((oid, fid)): Path<(String, String)>,
) -> LanResult<Response> {
    let device = authenticate(&headers, &s)?;
    let file = s.store.offer_file(&device, &oid, &fid).await?;

    let mut handle = tokio::fs::File::open(&file.path).await.map_err(|_| LanError::Storage)?;
    let meta = handle.metadata().await.map_err(|_| LanError::Storage)?;
    // The file must still be the one that was offered; the phone also verifies SHA-256 end to end.
    if !meta.is_file() || meta.len() != file.size {
        return Err(LanError::Storage);
    }
    let size = file.size;

    let (status, start, end) = match headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        None => (StatusCode::OK, 0, size.saturating_sub(1)),
        Some(r) => {
            let (a, b) = parse_range(r, size)?;
            (StatusCode::PARTIAL_CONTENT, a, b)
        }
    };
    let length = if size == 0 { 0 } else { end - start + 1 };
    if length > 0 {
        handle.seek(std::io::SeekFrom::Start(start)).await.map_err(|_| LanError::Storage)?;
    }
    let reader = handle.take(length);
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONTENT_LENGTH, length)
        .header(header::ACCEPT_RANGES, "bytes");
    if status == StatusCode::PARTIAL_CONTENT {
        builder = builder.header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}"));
    }
    builder
        .body(Body::from_stream(ReaderStream::new(reader)))
        .map_err(|_| LanError::Storage)
}

/// Binds the HTTPS listener and returns a handle with the bound address and shutdown control.
// The provider call is deprecated only for post-quantum key exchange, which this protocol does not use.
#[allow(deprecated)]
pub async fn serve(shared: SharedRef, identity: &Identity, addr: SocketAddr) -> LanResult<Handle> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let config = RustlsConfig::from_pem(identity.cert_pem.clone().into_bytes(), identity.key_pem.clone().into_bytes())
        .await
        .map_err(|_| LanError::Storage)?;
    let handle = Handle::new();
    let server_handle = handle.clone();
    tokio::spawn(async move {
        let _ = axum_server::bind_rustls(addr, config)
            .handle(server_handle)
            .serve(router(shared).into_make_service())
            .await;
    });
    Ok(handle)
}

pub fn shutdown(handle: &Handle) {
    handle.graceful_shutdown(Some(Duration::from_secs(2)));
}

