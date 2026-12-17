//! Loopback tests for the LAN protocol. They run a real TLS server on 127.0.0.1 and a client that
//! pins the server's certificate fingerprint, the same check a phone performs.
use crate::lan::{
    error::LanError,
    identity::{self, Identity},
    pairing::{compute_proof, DeviceRegistry, PairingState, PAIR_TTL},
    server::{self, parse_range, Shared, SharedRef},
    store::{FileSpec, Store, TransferState, MAX_CHUNK_BYTES},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use reqwest::{header, StatusCode};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    net::{SocketAddr, TcpListener},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tempfile::TempDir;

// ---------- test client that pins the certificate fingerprint ----------

#[derive(Debug)]
struct PinVerifier {
    fingerprint: String,
    algs: rustls::crypto::WebPkiSupportedAlgorithms,
}

impl rustls::client::danger::ServerCertVerifier for PinVerifier {
    fn verify_server_cert(
        &self,
        end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        if identity::fingerprint_of_der(end_entity.as_ref()) == self.fingerprint {
            Ok(rustls::client::danger::ServerCertVerified::assertion())
        } else {
            Err(rustls::Error::General("certificate fingerprint mismatch".into()))
        }
    }
    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &rustls::pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.algs)
    }
    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &rustls::pki_types::CertificateDer<'_>,
        dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.algs)
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        self.algs.supported_schemes()
    }
}

fn pinned_client(fingerprint: &str) -> reqwest::Client {
    #[allow(deprecated)]
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let algs = provider.signature_verification_algorithms;
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .expect("protocol versions")
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(PinVerifier { fingerprint: fingerprint.to_string(), algs }))
        .with_no_client_auth();
    reqwest::Client::builder().use_preconfigured_tls(config).build().expect("client")
}

// ---------- fixture ----------

const DESKTOP_ID: &str = "desktop-test-0001";
const PHONE_A: &str = "phone-aaaa-0001";
const PHONE_B: &str = "phone-bbbb-0002";

struct Fixture {
    _dir: TempDir,
    root: PathBuf,
    base: String,
    fingerprint: String,
    shared: SharedRef,
    client: reqwest::Client,
    _handle: axum_server::Handle,
}

fn free_addr() -> SocketAddr {
    TcpListener::bind("127.0.0.1:0").expect("bind").local_addr().expect("addr")
}

async fn start() -> Fixture {
    let dir = tempfile::tempdir().expect("tempdir");
    let root = dir.path().to_path_buf();
    let id: Identity = identity::generate().expect("identity");
    let shared = Arc::new(Shared {
        device_id: DESKTOP_ID.into(),
        device_name: "Test Laptop".into(),
        fingerprint: id.fingerprint.clone(),
        pairing: Mutex::new(PairingState::default()),
        pair_requests: Mutex::new(Default::default()),
        registry: Mutex::new(DeviceRegistry::in_memory()),
        store: Store::new(root.join("inbox"), root.join("partial")),
    });
    let addr = free_addr();
    let handle = server::serve(shared.clone(), &id, addr).await.expect("serve");
    for _ in 0..100 {
        if handle.listening().await.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    Fixture {
        base: format!("https://127.0.0.1:{}/lan/v1", addr.port()),
        fingerprint: id.fingerprint.clone(),
        client: pinned_client(&id.fingerprint),
        shared,
        root,
        _dir: dir,
        _handle: handle,
    }
}

/// Pairs a device through the real endpoint and returns its token.
async fn pair(f: &Fixture, device_id: &str, name: &str) -> String {
    let secret_b64 = f.shared.pairing.lock().unwrap().begin(Instant::now());
    let secret = URL_SAFE_NO_PAD.decode(secret_b64).unwrap();
    let proof = compute_proof(&secret, device_id, &f.fingerprint);
    let resp = f
        .client
        .post(format!("{}/pair", f.base))
        .json(&json!({ "deviceId": device_id, "deviceName": name, "proof": proof }))
        .send()
        .await
        .expect("pair request");
    assert_eq!(resp.status(), StatusCode::ACCEPTED, "a valid proof opens a request, it does not trust yet");
    let body: Value = resp.json().await.unwrap();
    let rid = body["requestId"].as_str().unwrap().to_string();
    // The laptop user confirms on screen; only then does the phone receive its token.
    assert_eq!(crate::lan::server::confirm_pairing(&f.shared, &rid).unwrap(), device_id);
    let polled = f.client.get(format!("{}/pair/{rid}", f.base)).send().await.unwrap();
    assert_eq!(polled.status(), StatusCode::OK);
    let token: Value = polled.json().await.unwrap();
    token["token"].as_str().unwrap().to_string()
}

fn auth(device: &str, token: &str) -> String {
    format!("Device {device}:{token}")
}

fn sha_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn sample(len: usize, seed: u8) -> Vec<u8> {
    (0..len).map(|i| (i as u8).wrapping_mul(31).wrapping_add(seed)).collect()
}

async fn create_transfer(f: &Fixture, device: &str, token: &str, files: Vec<(&str, &[u8])>) -> reqwest::Response {
    let body: Vec<Value> = files
        .iter()
        .map(|(name, bytes)| json!({ "name": name, "size": bytes.len(), "sha256": sha_hex(bytes) }))
        .collect();
    f.client
        .post(format!("{}/transfers", f.base))
        .header(header::AUTHORIZATION, auth(device, token))
        .json(&json!({ "files": body }))
        .send()
        .await
        .expect("create")
}

async fn put_chunk(f: &Fixture, device: &str, token: &str, tid: &str, fid: &str, offset: u64, data: Vec<u8>) -> reqwest::Response {
    f.client
        .put(format!("{}/transfers/{tid}/files/{fid}/chunks?offset={offset}", f.base))
        .header(header::AUTHORIZATION, auth(device, token))
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .body(data)
        .send()
        .await
        .expect("put")
}

async fn offset_of(f: &Fixture, device: &str, token: &str, tid: &str, fid: &str) -> u64 {
    let v: Value = f
        .client
        .get(format!("{}/transfers/{tid}/files/{fid}/offset", f.base))
        .header(header::AUTHORIZATION, auth(device, token))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    v["bytesReceived"].as_u64().unwrap()
}

/// The laptop user accepts a pending transfer (what the desktop UI does).
async fn approve(f: &Fixture, tid: &str) {
    f.shared.store.decide(tid, true).await.expect("accept pending transfer");
}

/// Creates a single-file transfer that the laptop user has accepted, and returns (transferId, fileId).
/// Tests of the approval step itself use `create_pending` instead.
async fn create_one(f: &Fixture, device: &str, token: &str, name: &str, bytes: &[u8]) -> (String, String) {
    let created: Value = create_transfer(f, device, token, vec![(name, bytes)]).await.json().await.unwrap();
    approve(f, created["transferId"].as_str().unwrap()).await;
    (
        created["transferId"].as_str().unwrap().to_string(),
        created["files"][0]["fileId"].as_str().unwrap().to_string(),
    )
}

/// Uploads a whole single-file transfer in `chunk` sized pieces.
async fn upload_all(f: &Fixture, device: &str, token: &str, name: &str, bytes: &[u8], chunk: usize) -> (String, String) {
    let (tid, fid) = create_one(f, device, token, name, bytes).await;
    let mut offset = 0usize;
    while offset < bytes.len() {
        let end = (offset + chunk).min(bytes.len());
        let r = put_chunk(f, device, token, &tid, &fid, offset as u64, bytes[offset..end].to_vec()).await;
        assert!(r.status().is_success(), "chunk at {offset} failed: {}", r.status());
        offset = end;
    }
    (tid, fid)
}

fn inbox(f: &Fixture) -> PathBuf {
    f.root.join("inbox")
}

// ---------- discovery and pairing ----------

#[tokio::test]
async fn info_exposes_only_public_identity() {
    let f = start().await;
    let v: Value = f.client.get(format!("{}/info", f.base)).send().await.unwrap().json().await.unwrap();
    assert_eq!(v["fingerprint"], f.fingerprint);
    assert_eq!(v["protocol"], 1);
    assert!(!v.to_string().contains("token"), "info must not carry credentials");
}

#[tokio::test]
async fn wrong_pinned_fingerprint_is_refused_at_tls() {
    let f = start().await;
    let other = identity::generate().unwrap();
    let client = pinned_client(&other.fingerprint);
    let result = client.get(format!("{}/info", f.base)).send().await;
    assert!(result.is_err(), "a client pinned to a different certificate must not connect");
}

#[tokio::test]
async fn pairing_with_correct_proof_registers_device_without_exposing_hash() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "Raunak's phone").await;
    assert!(token.len() >= 40);
    let stored = f.shared.registry.lock().unwrap().list();
    assert!(stored.iter().any(|d| d.id == PHONE_A && !d.revoked));
    assert!(stored.iter().all(|d| d.token_sha256.is_empty()), "list must not expose token hashes");
}

#[tokio::test]
async fn reused_ticket_is_refused() {
    let f = start().await;
    let secret_b64 = f.shared.pairing.lock().unwrap().begin(Instant::now());
    let secret = URL_SAFE_NO_PAD.decode(&secret_b64).unwrap();
    let proof = compute_proof(&secret, PHONE_A, &f.fingerprint);
    let body = json!({ "deviceId": PHONE_A, "deviceName": "A", "proof": proof });
    let first = f.client.post(format!("{}/pair", f.base)).json(&body).send().await.unwrap();
    assert_eq!(first.status(), StatusCode::ACCEPTED);
    let second = f.client.post(format!("{}/pair", f.base)).json(&body).send().await.unwrap();
    assert_eq!(second.status(), StatusCode::GONE);
}

#[tokio::test]
async fn proof_bound_to_another_device_or_certificate_fails() {
    let f = start().await;
    let secret_b64 = f.shared.pairing.lock().unwrap().begin(Instant::now());
    let secret = URL_SAFE_NO_PAD.decode(&secret_b64).unwrap();
    // Proof computed for a different device id (replay under another identity).
    let wrong_device = compute_proof(&secret, PHONE_B, &f.fingerprint);
    let r = f
        .client
        .post(format!("{}/pair", f.base))
        .json(&json!({ "deviceId": PHONE_A, "deviceName": "A", "proof": wrong_device }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    // Proof computed against a different certificate (a man-in-the-middle relaying the QR).
    let other_cert = compute_proof(&secret, PHONE_A, &"0".repeat(64));
    let r = f
        .client
        .post(format!("{}/pair", f.base))
        .json(&json!({ "deviceId": PHONE_A, "deviceName": "A", "proof": other_cert }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn pairing_locks_after_repeated_failures() {
    let f = start().await;
    let _ = f.shared.pairing.lock().unwrap().begin(Instant::now());
    let mut last = StatusCode::OK;
    for _ in 0..6 {
        let r = f
            .client
            .post(format!("{}/pair", f.base))
            .json(&json!({ "deviceId": PHONE_A, "deviceName": "A", "proof": "ab".repeat(32) }))
            .send()
            .await
            .unwrap();
        last = r.status();
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS, "ticket must lock after repeated failures");
}

#[test]
fn expired_ticket_is_refused_by_time() {
    let mut state = PairingState::default();
    let now = Instant::now();
    let secret = URL_SAFE_NO_PAD.decode(state.begin(now)).unwrap();
    let proof = compute_proof(&secret, PHONE_A, "fp");
    let late = now + PAIR_TTL + Duration::from_secs(1);
    assert_eq!(state.redeem(PHONE_A, "fp", &proof, late), Err(LanError::PairingUnavailable));
}

// ---------- authentication ----------

#[tokio::test]
async fn protected_routes_reject_missing_malformed_and_wrong_credentials() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let url = format!("{}/offers", f.base);
    let cases: Vec<Option<String>> = vec![
        None,
        Some("Bearer abc".to_string()),
        Some(format!("Device {PHONE_A}")),
        Some(format!("Device {PHONE_A}:wrong-token")),
        Some(format!("Device {PHONE_B}:{token}")),
        Some(format!("Client {PHONE_A}:{token}")),
    ];
    for header_value in cases {
        let mut req = f.client.get(&url);
        if let Some(v) = &header_value {
            req = req.header(header::AUTHORIZATION, v);
        }
        let status = req.send().await.unwrap().status();
        assert_eq!(status, StatusCode::UNAUTHORIZED, "header {header_value:?} must be refused");
    }
    let ok = f.client.get(&url).header(header::AUTHORIZATION, auth(PHONE_A, &token)).send().await.unwrap();
    assert_eq!(ok.status(), StatusCode::OK);
}

#[tokio::test]
async fn revoked_device_is_refused_immediately() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    f.shared.registry.lock().unwrap().revoke(PHONE_A).unwrap();
    f.shared.store.revoke_device(PHONE_A).await;
    let r = f
        .client
        .get(format!("{}/offers", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
}

// ---------- upload, integrity, resume ----------

#[tokio::test]
async fn upload_in_chunks_produces_exact_file_in_inbox() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(2_500_000, 7);
    let (tid, _fid) = upload_all(&f, PHONE_A, &token, "photo.jpg", &data, 1024 * 1024).await;
    let saved = std::fs::read(inbox(&f).join("photo.jpg")).expect("file in inbox");
    assert_eq!(sha_hex(&saved), sha_hex(&data));
    let t = f.shared.store.get_incoming(PHONE_A, &tid).await.unwrap();
    assert_eq!(t.state, TransferState::Completed);
}

#[tokio::test]
async fn checksum_mismatch_is_rejected_and_nothing_is_saved() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let honest = sample(4096, 1);
    let mut tampered = honest.clone();
    tampered[100] ^= 0xFF;
    // Declare the hash of the honest bytes, then send tampered bytes.
    let (tid, fid) = create_one(&f, PHONE_A, &token, "doc.bin", &honest).await;
    let r = put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, tampered).await;
    assert_eq!(r.status(), StatusCode::UNPROCESSABLE_ENTITY);
    assert!(!inbox(&f).join("doc.bin").exists(), "a failed file must not appear in the inbox");
    assert_eq!(offset_of(&f, PHONE_A, &token, &tid, &fid).await, 0, "the partial file is removed");
}

#[tokio::test]
async fn wrong_offset_returns_conflict_with_stored_count() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(3000, 2);
    let (tid, fid) = create_one(&f, PHONE_A, &token, "f.bin", &data).await;
    assert!(put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, data[..1000].to_vec()).await.status().is_success());
    let r = put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, data[..1000].to_vec()).await;
    assert_eq!(r.status(), StatusCode::CONFLICT);
    let body: Value = r.json().await.unwrap();
    assert_eq!(body["bytesReceived"], 1000);
}

#[tokio::test]
async fn resume_after_interruption_completes_the_file() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(5_000_000, 9);
    let (tid, fid) = create_one(&f, PHONE_A, &token, "big.bin", &data).await;

    // First connection sends part of the file, then the network drops.
    let first = 2_000_000usize;
    assert!(put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, data[..first].to_vec()).await.status().is_success());

    // The phone reconnects and asks where to continue from.
    let resume_at = offset_of(&f, PHONE_A, &token, &tid, &fid).await;
    assert_eq!(resume_at, first as u64);

    let mut offset = resume_at as usize;
    while offset < data.len() {
        let end = (offset + 1_048_576).min(data.len());
        assert!(put_chunk(&f, PHONE_A, &token, &tid, &fid, offset as u64, data[offset..end].to_vec()).await.status().is_success());
        offset = end;
    }
    let saved = std::fs::read(inbox(&f).join("big.bin")).unwrap();
    assert_eq!(sha_hex(&saved), sha_hex(&data));
}

#[tokio::test]
async fn resume_survives_a_laptop_restart() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(3_000_000, 3);
    let (tid, fid) = create_one(&f, PHONE_A, &token, "restart.bin", &data).await;
    assert!(put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, data[..1_000_000].to_vec()).await.status().is_success());

    // Simulate a restart: a fresh store reads the manifests and partial files left on disk.
    let restarted = Store::new(inbox(&f), f.root.join("partial"));
    assert_eq!(restarted.load_persisted().await.unwrap(), 1);
    let stored = restarted.offset(PHONE_A, &tid, &fid).await.unwrap();
    assert_eq!(stored, 1_000_000);
    let outcome = restarted.append(PHONE_A, &tid, &fid, stored, &data[1_000_000..]).await.unwrap();
    assert!(outcome.complete);
    assert_eq!(sha_hex(&std::fs::read(inbox(&f).join("restart.bin")).unwrap()), sha_hex(&data));
}

#[tokio::test]
async fn oversized_chunk_is_refused_before_it_is_read() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let (tid, fid) = create_one(&f, PHONE_A, &token, "x.bin", &sample(64, 1)).await;
    let huge = vec![0u8; MAX_CHUNK_BYTES as usize + 1];
    let result = f
        .client
        .put(format!("{}/transfers/{tid}/files/{fid}/chunks?offset=0", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .body(huge)
        .send()
        .await;
    // The server refuses from the declared length without reading the body, then closes the
    // connection. A client that is still sending may see either the 413 or a connection abort.
    match result {
        Ok(r) => assert_eq!(r.status(), StatusCode::PAYLOAD_TOO_LARGE),
        Err(e) => assert!(e.is_request() || e.is_body(), "unexpected error: {e}"),
    }
    assert_eq!(offset_of(&f, PHONE_A, &token, &tid, &fid).await, 0, "nothing may be stored");
}

#[tokio::test]
async fn chunk_without_declared_length_is_refused() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(64, 1);
    let (tid, fid) = create_one(&f, PHONE_A, &token, "y.bin", &data).await;
    let stream = futures_util::stream::iter(vec![Ok::<_, std::io::Error>(data.clone())]);
    let r = f
        .client
        .put(format!("{}/transfers/{tid}/files/{fid}/chunks?offset=0", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .body(reqwest::Body::wrap_stream(stream))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::LENGTH_REQUIRED);
}

// ---------- path safety ----------

#[tokio::test]
async fn traversal_names_are_reduced_to_a_leaf_inside_the_inbox() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(16, 5);
    let created: Value = create_transfer(&f, PHONE_A, &token, vec![("../../escape.txt", &data)]).await.json().await.unwrap();
    assert_eq!(created["files"][0]["name"], "escape.txt");
    let tid = created["transferId"].as_str().unwrap().to_string();
    let fid = created["files"][0]["fileId"].as_str().unwrap().to_string();
    approve(&f, &tid).await;
    assert!(put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, data).await.status().is_success());
    assert!(inbox(&f).join("escape.txt").exists());
    // Nothing may be written above the inbox.
    assert!(!f.root.join("escape.txt").exists());
    assert!(!f.root.parent().unwrap().join("escape.txt").exists());
}

#[tokio::test]
async fn unsafe_names_are_refused() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(8, 1);
    for bad in ["", "..", ".", "C:evil.exe", "a\u{0}b.txt"] {
        let r = create_transfer(&f, PHONE_A, &token, vec![(bad, &data)]).await;
        assert_eq!(r.status(), StatusCode::BAD_REQUEST, "name {bad:?} must be refused");
    }
}

#[tokio::test]
async fn invalid_declared_hash_is_refused() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let r = f
        .client
        .post(format!("{}/transfers", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .json(&json!({ "files": [{ "name": "a.bin", "size": 1, "sha256": "not-a-hash" }] }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn partial_file_manifest_never_contains_the_device_token() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(100, 1);
    let (tid, _fid) = create_one(&f, PHONE_A, &token, "m.bin", &data).await;
    let manifest = std::fs::read_to_string(f.root.join("partial").join(&tid).join("manifest.json")).unwrap();
    assert!(!manifest.contains(&token), "the device token must never be written to disk");
}

// ---------- offers (laptop to phone) ----------

fn write_source(root: &Path, name: &str, bytes: &[u8]) -> PathBuf {
    let p = root.join("sources").join(name);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(&p, bytes).unwrap();
    p
}

#[tokio::test]
async fn offer_full_and_ranged_download_match_source() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(300_000, 4);
    let src = write_source(&f.root, "report.pdf", &data);
    let offer = f.shared.store.create_offer(PHONE_A, vec![src]).await.unwrap();
    let fid = offer.files[0].id.clone();
    let oid = offer.id.clone();

    // The phone lists its offers and sees metadata, never a path.
    let listed: Value = f
        .client
        .get(format!("{}/offers", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(listed["offers"][0]["files"][0]["sha256"], sha_hex(&data));
    assert!(!listed.to_string().contains("sources"), "paths must not be exposed");

    let url = format!("{}/offers/{oid}/files/{fid}/content", f.base);
    let full = f.client.get(&url).header(header::AUTHORIZATION, auth(PHONE_A, &token)).send().await.unwrap();
    assert_eq!(full.status(), StatusCode::OK);
    assert_eq!(sha_hex(&full.bytes().await.unwrap()), sha_hex(&data));

    // Resume: the phone already has 100_000 bytes and asks for the rest.
    let part = f
        .client
        .get(&url)
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .header(header::RANGE, "bytes=100000-")
        .send()
        .await
        .unwrap();
    assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(part.headers()[header::CONTENT_RANGE], format!("bytes 100000-299999/{}", data.len()));
    assert_eq!(part.bytes().await.unwrap().as_ref(), &data[100_000..]);
}

#[tokio::test]
async fn out_of_range_request_is_refused() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let src = write_source(&f.root, "small.bin", &sample(100, 2));
    let offer = f.shared.store.create_offer(PHONE_A, vec![src]).await.unwrap();
    let r = f
        .client
        .get(format!("{}/offers/{}/files/{}/content", f.base, offer.id, offer.files[0].id))
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .header(header::RANGE, "bytes=500-")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), StatusCode::RANGE_NOT_SATISFIABLE);
}

#[tokio::test]
async fn offers_cannot_be_read_by_another_device() {
    let f = start().await;
    let token_a = pair(&f, PHONE_A, "A").await;
    let token_b = pair(&f, PHONE_B, "B").await;
    let src = write_source(&f.root, "private.bin", &sample(64, 6));
    let offer = f.shared.store.create_offer(PHONE_A, vec![src]).await.unwrap();
    let url = format!("{}/offers/{}/files/{}/content", f.base, offer.id, offer.files[0].id);
    let denied = f.client.get(&url).header(header::AUTHORIZATION, auth(PHONE_B, &token_b)).send().await.unwrap();
    assert_eq!(denied.status(), StatusCode::NOT_FOUND);
    // Device A still can, which shows the refusal was about ownership.
    let ok = f.client.get(&url).header(header::AUTHORIZATION, auth(PHONE_A, &token_a)).send().await.unwrap();
    assert_eq!(ok.status(), StatusCode::OK);
}

#[tokio::test]
async fn directories_cannot_be_offered() {
    let f = start().await;
    let dir_path = f.root.join("sources");
    std::fs::create_dir_all(&dir_path).unwrap();
    let err = f.shared.store.create_offer(PHONE_A, vec![dir_path]).await.unwrap_err();
    assert_eq!(err, LanError::BadRequest("file_not_offerable"));
}

// ---------- isolation between transfers and devices ----------

#[tokio::test]
async fn one_device_cannot_touch_another_devices_transfer() {
    let f = start().await;
    let token_a = pair(&f, PHONE_A, "A").await;
    let token_b = pair(&f, PHONE_B, "B").await;
    let data = sample(1000, 8);
    let (tid, fid) = create_one(&f, PHONE_A, &token_a, "a.bin", &data).await;

    // B may not read the offset, write a chunk, or cancel A's transfer. Each is a 404.
    let offset_b = f
        .client
        .get(format!("{}/transfers/{tid}/files/{fid}/offset", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_B, &token_b))
        .send()
        .await
        .unwrap();
    assert_eq!(offset_b.status(), StatusCode::NOT_FOUND);
    let chunk_b = put_chunk(&f, PHONE_B, &token_b, &tid, &fid, 0, data.clone()).await;
    assert_eq!(chunk_b.status(), StatusCode::NOT_FOUND);
    let cancel_b = f
        .client
        .post(format!("{}/transfers/{tid}/cancel", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_B, &token_b))
        .send()
        .await
        .unwrap();
    assert_eq!(cancel_b.status(), StatusCode::NOT_FOUND);
    // A's transfer is unaffected.
    assert_eq!(offset_of(&f, PHONE_A, &token_a, &tid, &fid).await, 0);
    assert!(put_chunk(&f, PHONE_A, &token_a, &tid, &fid, 0, data).await.status().is_success());
}

#[tokio::test]
async fn cancelled_transfer_stops_accepting_chunks_and_removes_partial_data() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "A").await;
    let data = sample(5000, 3);
    let (tid, fid) = create_one(&f, PHONE_A, &token, "c.bin", &data).await;
    assert!(put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, data[..2000].to_vec()).await.status().is_success());
    let cancel = f
        .client
        .post(format!("{}/transfers/{tid}/cancel", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .send()
        .await
        .unwrap();
    assert_eq!(cancel.status(), StatusCode::OK);
    let after = put_chunk(&f, PHONE_A, &token, &tid, &fid, 2000, data[2000..].to_vec()).await;
    assert_eq!(after.status(), StatusCode::BAD_REQUEST);
    assert!(!inbox(&f).join("c.bin").exists());
    // The partial bytes are gone; only the small manifest remains, so the cancel shows in history.
    assert!(!f.root.join("partial").join(&tid).join("0.part").exists(), "partial bytes are removed on cancel");
}

// ---------- pure helpers ----------

#[test]
fn range_parsing_accepts_only_single_bounded_ranges() {
    assert_eq!(parse_range("bytes=0-99", 1000).unwrap(), (0, 99));
    assert_eq!(parse_range("bytes=500-", 1000).unwrap(), (500, 999));
    assert_eq!(parse_range("bytes=900-5000", 1000).unwrap(), (900, 999));
    assert_eq!(parse_range("bytes=1000-", 1000), Err(LanError::RangeNotSatisfiable));
    assert!(parse_range("bytes=-500", 1000).is_err(), "suffix ranges are refused");
    assert!(parse_range("bytes=0-1,5-9", 1000).is_err(), "multiple ranges are refused");
    assert!(parse_range("items=0-1", 1000).is_err());
    assert!(parse_range("bytes=9-3", 1000).is_err());
}

// ---------- discovery record, QR payload and persistence ----------

#[test]
fn discovery_record_carries_version_and_pinned_fingerprint() {
    let fp = "ab".repeat(32);
    let info = crate::lan::discovery::build_service(
        "desktop0123456789",
        "Raunak's laptop",
        47823,
        &fp,
        "192.168.1.10".parse().unwrap(),
    )
    .unwrap();
    assert_eq!(info.get_property_val_str("v"), Some("1"));
    assert_eq!(info.get_property_val_str("fp"), Some(fp.as_str()));
    assert_eq!(info.get_property_val_str("id"), Some("desktop0123456789"));
    assert_eq!(info.get_port(), 47823);
    assert!(info.get_fullname().contains("NEXORA-"), "instance name identifies the service");
}

#[test]
fn discovery_rejects_a_device_id_too_short_to_name_an_instance() {
    let err = crate::lan::discovery::build_service("abc", "x", 1, &"a".repeat(64), "10.0.0.2".parse().unwrap());
    assert!(err.is_err());
}

#[test]
fn fingerprint_from_pem_matches_generated_identity() {
    let id = identity::generate().unwrap();
    assert_eq!(identity::fingerprint_of_pem(&id.cert_pem).unwrap(), id.fingerprint);
}

#[test]
fn qr_payload_contains_pairing_material_but_no_device_token() {
    let id = identity::generate().unwrap();
    let addrs: Vec<std::net::IpAddr> = vec!["192.168.1.10".parse().unwrap()];
    let payload = crate::lan::runtime::pairing_payload(DESKTOP_ID, "Test PC", &id.fingerprint, "c2VjcmV0", &addrs, 47823);
    assert_eq!(payload["app"], "nexora-lan");
    assert_eq!(payload["fp"], id.fingerprint);
    assert_eq!(payload["port"], 47823);
    assert_eq!(payload["addrs"], json!(["192.168.1.10"]));
    assert!(payload.get("token").is_none(), "the QR code must never carry a device token");
}

#[tokio::test]
async fn laptop_service_refuses_to_open_pairing_while_not_listening() {
    let dir = tempfile::tempdir().unwrap();
    let id = identity::generate().unwrap();
    let svc = crate::lan::runtime::LanService::open_for_test(dir.path(), id, free_port()).unwrap();
    let err = svc.begin_pairing().await.unwrap_err();
    assert_eq!(err, LanError::NotListening);
}

fn free_port() -> u16 {
    free_addr().port()
}

#[tokio::test]
async fn paired_devices_and_device_id_survive_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let id = identity::generate().unwrap();
    let first = crate::lan::runtime::LanService::open(dir.path(), dir.path().join("inbox"), "Test PC", id.clone()).unwrap();
    let device_id = first.status().await.device_id;

    // Pair a phone through the registry the service owns.
    let token = {
        let mut reg = first.devices_for_test();
        reg.register(PHONE_A, "Phone A").unwrap()
    };
    drop(first);

    let second = crate::lan::runtime::LanService::open(dir.path(), dir.path().join("inbox"), "Test PC", id).unwrap();
    assert_eq!(second.status().await.device_id, device_id, "the laptop keeps its id across restarts");
    let devices = second.devices().unwrap();
    assert!(devices.iter().any(|d| d.id == PHONE_A && !d.revoked));
    assert!(second.devices_for_test().authenticate(PHONE_A, &token), "the paired token still works after restart");
    let stored = std::fs::read_to_string(dir.path().join("lan").join("devices.json")).unwrap();
    assert!(!stored.contains(&token), "the device token must not be stored in plain text");
}

/// Cross-language vector: the Android client (LanProtocolTest.proofMatchesTheRustImplementationVector) checks the same value.
/// Computed independently with Python `hmac` over the same message format.
#[test]
fn proof_matches_reference_vector() {
    let secret: Vec<u8> = (0u8..32).collect();
    assert_eq!(
        compute_proof(&secret, "phone-aaaa-0001", &"ab".repeat(32)),
        "7b11f3e96e5e64b1bc5f05d27a172854621bd7815b3eaebd33d209cfe6560c5d"
    );
}

// ---------- approval, pairing confirmation, peer and interface checks (Phase 4 and 5) ----------

use crate::lan::store::{Store as LanStore, APPROVAL_TTL_SECS};
use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{Request as HttpRequest, StatusCode as HttpStatus},
};
use tower::ServiceExt;

async fn create_pending(f: &Fixture, device: &str, token: &str, name: &str, bytes: &[u8]) -> (String, String) {
    let resp = create_transfer(f, device, token, vec![(name, bytes)]).await;
    assert_eq!(resp.status(), StatusCode::ACCEPTED);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "awaiting_approval");
    (body["transferId"].as_str().unwrap().to_string(), body["files"][0]["fileId"].as_str().unwrap().to_string())
}

#[tokio::test]
async fn upload_is_refused_until_the_laptop_user_approves() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "Phone A").await;
    let bytes = sample(5_000, 11);
    let (tid, fid) = create_pending(&f, PHONE_A, &token, "approved.bin", &bytes).await;

    let refused = put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, bytes.clone()).await;
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);
    assert_eq!(refused.json::<Value>().await.unwrap()["error"], "awaiting_approval");
    assert_eq!(offset_of(&f, PHONE_A, &token, &tid, &fid).await, 0, "nothing is stored before approval");

    let status: Value = f
        .client
        .get(format!("{}/transfers/{tid}", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(status["status"], "awaiting_approval");

    approve(&f, &tid).await;
    let ok = put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, bytes.clone()).await;
    assert!(ok.status().is_success());
    assert_eq!(std::fs::read(inbox(&f).join("approved.bin")).unwrap(), bytes);
}

#[tokio::test]
async fn declined_transfer_accepts_no_bytes_and_keeps_nothing() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "Phone A").await;
    let bytes = sample(2_000, 12);
    let (tid, fid) = create_pending(&f, PHONE_A, &token, "nope.bin", &bytes).await;

    assert!(f.shared.store.decide(&tid, false).await.is_ok());
    let resp = put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, bytes.clone()).await;
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
    assert_eq!(resp.json::<Value>().await.unwrap()["error"], "transfer_declined");
    assert!(!inbox(&f).join("nope.bin").exists());

    let status: Value = f
        .client
        .get(format!("{}/transfers/{tid}", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(status["status"], "declined");
}

#[tokio::test]
async fn unanswered_transfer_request_expires_and_is_declined() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "Phone A").await;
    let bytes = sample(1_000, 13);
    let (tid, fid) = create_pending(&f, PHONE_A, &token, "late.bin", &bytes).await;

    f.shared.store.backdate_for_test(&tid, APPROVAL_TTL_SECS + 1).await;
    let resp = put_chunk(&f, PHONE_A, &token, &tid, &fid, 0, bytes).await;
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST, "an expired request can no longer be approved");
    assert_eq!(resp.json::<Value>().await.unwrap()["error"], "transfer_declined");
}

#[tokio::test]
async fn pairing_waits_for_confirmation_and_can_be_declined() {
    let f = start().await;
    let secret_b64 = f.shared.pairing.lock().unwrap().begin(Instant::now());
    let secret = URL_SAFE_NO_PAD.decode(secret_b64).unwrap();
    let proof = compute_proof(&secret, PHONE_A, &f.fingerprint);
    let resp = f
        .client
        .post(format!("{}/pair", f.base))
        .json(&json!({ "deviceId": PHONE_A, "deviceName": "Phone A", "proof": proof }))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);
    let rid = resp.json::<Value>().await.unwrap()["requestId"].as_str().unwrap().to_string();

    let waiting = f.client.get(format!("{}/pair/{rid}", f.base)).send().await.unwrap();
    assert_eq!(waiting.status(), StatusCode::ACCEPTED);
    assert_eq!(waiting.json::<Value>().await.unwrap()["status"], "awaiting_confirmation");
    assert!(f.shared.registry.lock().unwrap().list().is_empty(), "a valid proof alone must not register a device");

    crate::lan::server::decline_pairing(&f.shared, &rid).unwrap();
    let declined = f.client.get(format!("{}/pair/{rid}", f.base)).send().await.unwrap();
    assert_eq!(declined.status(), StatusCode::FORBIDDEN);
    assert_eq!(declined.json::<Value>().await.unwrap()["error"], "pairing_declined");
    assert!(f.shared.registry.lock().unwrap().list().is_empty());
}

#[tokio::test]
async fn pairing_token_is_handed_over_once_and_unknown_requests_are_gone() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "Phone A").await;
    assert!(f.shared.registry.lock().unwrap().authenticate(PHONE_A, &token));

    // The request is spent: the token has already left the server.
    let unknown = f.client.get(format!("{}/pair/{}", f.base, "00".repeat(16))).send().await.unwrap();
    assert_eq!(unknown.status(), StatusCode::GONE);
}

#[tokio::test]
async fn a_pending_pairing_request_is_visible_to_the_laptop_with_no_secret() {
    let f = start().await;
    let secret_b64 = f.shared.pairing.lock().unwrap().begin(Instant::now());
    let secret = URL_SAFE_NO_PAD.decode(secret_b64.clone()).unwrap();
    let proof = compute_proof(&secret, PHONE_B, &f.fingerprint);
    let resp = f
        .client
        .post(format!("{}/pair", f.base))
        .json(&json!({ "deviceId": PHONE_B, "deviceName": "Phone B", "proof": proof }))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::ACCEPTED);
    let pending = f.shared.pair_requests.lock().unwrap().pending(Instant::now());
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].device_name, "Phone B");
    let as_json = serde_json::to_string(&pending).unwrap();
    assert!(!as_json.contains(&secret_b64), "the UI list never contains the pairing secret");
}

#[tokio::test]
async fn peer_outside_the_local_network_is_refused_and_unknown_peers_fail_closed() {
    let f = start().await;
    let router = server::router(f.shared.clone());
    let request = |peer: Option<SocketAddr>| {
        let mut req = HttpRequest::builder().uri("/lan/v1/info").body(Body::empty()).unwrap();
        if let Some(addr) = peer {
            req.extensions_mut().insert(ConnectInfo(addr));
        }
        req
    };

    let public = router.clone().oneshot(request(Some("8.8.8.8:5000".parse().unwrap()))).await.unwrap();
    assert_eq!(public.status(), HttpStatus::FORBIDDEN);
    let body = axum::body::to_bytes(public.into_body(), 4096).await.unwrap();
    assert!(String::from_utf8_lossy(&body).contains("peer_not_local"));

    let lan = router.clone().oneshot(request(Some("192.168.1.20:5000".parse().unwrap()))).await.unwrap();
    assert_eq!(lan.status(), HttpStatus::OK, "a private-network peer is served");

    let loopback = router.clone().oneshot(request(Some("127.0.0.1:5000".parse().unwrap()))).await.unwrap();
    assert_eq!(loopback.status(), HttpStatus::OK, "loopback is served for local tools");

    let unknown = router.oneshot(request(None)).await.unwrap();
    assert_eq!(unknown.status(), HttpStatus::FORBIDDEN, "no known peer address means refused");
}

#[tokio::test]
async fn large_file_uploads_in_many_chunks_and_downloads_back_intact() {
    let f = start().await;
    let token = pair(&f, PHONE_A, "Phone A").await;
    // 40 MiB plus a few bytes: six chunks, the last one short.
    let bytes = sample(40 * 1024 * 1024 + 123, 21);
    upload_all(&f, PHONE_A, &token, "large.bin", &bytes, 8 * 1024 * 1024).await;
    let saved = std::fs::read(inbox(&f).join("large.bin")).unwrap();
    assert_eq!(sha_hex(&saved), sha_hex(&bytes), "the saved file matches byte for byte");

    // Laptop -> phone: offer the saved file and download a range from the middle.
    let offer = f.shared.store.create_offer(PHONE_A, vec![inbox(&f).join("large.bin")]).await.unwrap();
    let url = format!("{}/offers/{}/files/{}/content", f.base, offer.id, offer.files[0].id);
    let start_at = 12_345_678u64;
    let part = f
        .client
        .get(&url)
        .header(header::AUTHORIZATION, auth(PHONE_A, &token))
        .header(header::RANGE, format!("bytes={start_at}-"))
        .send()
        .await
        .unwrap();
    assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(part.bytes().await.unwrap().as_ref(), &bytes[start_at as usize..]);
}

#[tokio::test]
async fn two_phones_transfer_at_the_same_time_and_cannot_see_each_other() {
    let f = start().await;
    let token_a = pair(&f, PHONE_A, "Phone A").await;
    let token_b = pair(&f, PHONE_B, "Phone B").await;
    let a = sample(3_000_000, 31);
    let b = sample(2_500_000, 32);
    let (tid_a, fid_a) = create_pending(&f, PHONE_A, &token_a, "from-a.bin", &a).await;
    let (tid_b, fid_b) = create_pending(&f, PHONE_B, &token_b, "from-b.bin", &b).await;
    approve(&f, &tid_a).await;
    approve(&f, &tid_b).await;

    // Interleave chunks from both phones.
    for i in 0..3u64 {
        let lo = (i * 1_000_000) as usize;
        let hi = ((i + 1) * 1_000_000) as usize;
        let r = put_chunk(&f, PHONE_A, &token_a, &tid_a, &fid_a, lo as u64, a[lo..hi].to_vec()).await;
        assert!(r.status().is_success());
        if hi <= b.len() {
            let r = put_chunk(&f, PHONE_B, &token_b, &tid_b, &fid_b, lo as u64, b[lo..hi].to_vec()).await;
            assert!(r.status().is_success());
        }
    }
    // Phone A's file (3,000,000 bytes) was completed by its third chunk. Phone B still needs its tail.
    let r = put_chunk(&f, PHONE_B, &token_b, &tid_b, &fid_b, 2_000_000, b[2_000_000..].to_vec()).await;
    assert!(r.status().is_success());
    assert_eq!(std::fs::read(inbox(&f).join("from-a.bin")).unwrap(), a);
    assert_eq!(std::fs::read(inbox(&f).join("from-b.bin")).unwrap(), b);

    // Phone B cannot reach phone A's transfer.
    let peek = f
        .client
        .get(format!("{}/transfers/{tid_a}", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_B, &token_b))
        .send()
        .await
        .unwrap();
    assert_eq!(peek.status(), StatusCode::NOT_FOUND);

    // An offer for phone A is not listed for phone B.
    let src = write_source(&f.root, "for-a.txt", b"private");
    f.shared.store.create_offer(PHONE_A, vec![src]).await.unwrap();
    let listed_b: Value = f
        .client
        .get(format!("{}/offers", f.base))
        .header(header::AUTHORIZATION, auth(PHONE_B, &token_b))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(listed_b["offers"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn pending_requests_do_not_survive_a_restart_but_finished_ones_stay_in_history() {
    let dir = tempfile::tempdir().unwrap();
    let inbox = dir.path().join("inbox");
    let partial = dir.path().join("partial");
    let (pending_id, done_id) = {
        let store = LanStore::new(inbox.clone(), partial.clone());
        let pending = store
            .create_incoming(PHONE_A, vec![FileSpec { name: "p.bin".into(), size: 3, sha256: sha_hex(b"abc") }])
            .await
            .unwrap();
        let done = store
            .create_incoming(PHONE_A, vec![FileSpec { name: "d.bin".into(), size: 3, sha256: sha_hex(b"abc") }])
            .await
            .unwrap();
        store.decide(&done.id, true).await.unwrap();
        store.append(PHONE_A, &done.id, &done.files[0].id, 0, b"abc").await.unwrap();
        (pending.id, done.id)
    };

    // Restart: a fresh store reads the same folders.
    let store = LanStore::new(inbox, partial);
    store.load_persisted().await.unwrap();
    let snapshot = store.incoming_snapshot().await;
    let state_of = |id: &str| snapshot.iter().find(|t| t.id == id).map(|t| t.state);
    assert_eq!(state_of(&pending_id), Some(TransferState::Declined), "nobody can answer a request from before the restart");
    assert_eq!(state_of(&done_id), Some(TransferState::Completed), "finished transfers stay in history");
}

#[tokio::test]
async fn bind_conflict_is_reported_and_clears_once_the_port_is_free() {
    let dir = tempfile::tempdir().unwrap();
    let id = identity::generate().unwrap();
    let port = free_port();
    // Another program holds the port.
    let blocker = TcpListener::bind(("127.0.0.1", port)).unwrap();

    let svc = crate::lan::runtime::LanService::open_for_test(dir.path(), id, port).unwrap();
    svc.reconcile_for_test(&["127.0.0.1".parse().unwrap()]).await;
    let errors = svc.bind_errors_for_test().await;
    assert_eq!(errors.len(), 1, "the failure is visible, not silent");
    assert_eq!(errors[0].1, "port_in_use");
    assert!(svc.listening_for_test().await.is_empty());

    drop(blocker);
    svc.reconcile_for_test(&["127.0.0.1".parse().unwrap()]).await;
    assert!(svc.bind_errors_for_test().await.is_empty(), "the next pass retries and recovers");
    assert_eq!(svc.listening_for_test().await, vec!["127.0.0.1".parse::<std::net::IpAddr>().unwrap()]);
}

#[tokio::test]
async fn server_listens_only_on_local_addresses_and_follows_interface_changes() {
    let dir = tempfile::tempdir().unwrap();
    let id = identity::generate().unwrap();
    let port = free_port();
    let svc = crate::lan::runtime::LanService::open_for_test(dir.path(), id, port).unwrap();

    // Public address on the list: never bound, never even attempted.
    svc.reconcile_for_test(&["8.8.8.8".parse().unwrap(), "100.64.1.1".parse().unwrap()]).await;
    assert_eq!(svc.listening_for_test().await, vec!["127.0.0.1".parse::<std::net::IpAddr>().unwrap()]);
    assert!(svc.bind_errors_for_test().await.is_empty());

    // A private address that this machine does not have: attempted, refused by the OS, reported.
    let absent: std::net::IpAddr = "10.255.254.253".parse().unwrap();
    svc.reconcile_for_test(&["127.0.0.1".parse().unwrap(), absent]).await;
    let errors = svc.bind_errors_for_test().await;
    assert_eq!(errors.len(), 1);
    assert_eq!(errors[0].0, absent);

    // The adapter disappears from the list: the error goes away with it.
    svc.reconcile_for_test(&["127.0.0.1".parse().unwrap()]).await;
    assert!(svc.bind_errors_for_test().await.is_empty());
}

#[tokio::test]
async fn private_lan_address_is_served_when_this_machine_has_one() {
    // Uses a real private address of this machine if it has one. Without one the test says so and stops.
    let reported = crate::lan::net::reported_addresses().unwrap_or_default();
    let Some(lan_ip) = reported.into_iter().find(|ip| !ip.is_loopback() && crate::lan::net::is_local(*ip)) else {
        eprintln!("private_lan_address_is_served: no private address on this machine; nothing to verify");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let id = identity::generate().unwrap();
    let port = free_port();
    let fingerprint = id.fingerprint.clone();
    let svc = crate::lan::runtime::LanService::open_for_test(dir.path(), id, port).unwrap();
    svc.reconcile_for_test(&[lan_ip]).await;
    assert!(svc.listening_for_test().await.contains(&lan_ip), "the LAN address is bound");

    let client = pinned_client(&fingerprint);
    let resp = client.get(format!("https://{lan_ip}:{port}/lan/v1/info")).send().await.expect("LAN request");
    assert_eq!(resp.status(), StatusCode::OK);
}
