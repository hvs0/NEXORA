//! Loopback tests for the LAN protocol. They run a real TLS server on 127.0.0.1 and a client that
//! pins the server's certificate fingerprint, the same check a phone performs.
use crate::lan::{
    error::LanError,
    identity::{self, Identity},
    pairing::{compute_proof, DeviceRegistry, PairingState, PAIR_TTL},
    server::{self, parse_range, Shared, SharedRef},
    store::{Store, TransferState, MAX_CHUNK_BYTES},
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
    assert_eq!(resp.status(), StatusCode::CREATED, "pairing should succeed");
    let body: Value = resp.json().await.unwrap();
    body["token"].as_str().unwrap().to_string()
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

/// Creates a single-file transfer and returns (transferId, fileId).
async fn create_one(f: &Fixture, device: &str, token: &str, name: &str, bytes: &[u8]) -> (String, String) {
    let created: Value = create_transfer(f, device, token, vec![(name, bytes)]).await.json().await.unwrap();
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
    assert_eq!(first.status(), StatusCode::CREATED);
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
    assert!(!f.root.join("partial").join(&tid).exists(), "partial data is removed on cancel");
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

#[tokio::test]
async fn qr_payload_contains_pairing_material_but_no_device_token() {
    let dir = tempfile::tempdir().unwrap();
    let id = identity::generate().unwrap();
    let svc = crate::lan::runtime::LanService::open(dir.path(), dir.path().join("inbox"), "Test PC", id.clone()).unwrap();
    let qr = svc.begin_pairing(&["192.168.1.10".parse().unwrap()]).unwrap();
    let v: Value = serde_json::from_str(&qr.payload).unwrap();
    assert_eq!(v["app"], "nexora-lan");
    assert_eq!(v["fp"], id.fingerprint);
    assert_eq!(v["port"], 47823);
    assert!(v["secret"].as_str().unwrap().len() >= 40);
    assert_eq!(qr.expires_in_seconds, 120);
}

#[tokio::test]
async fn paired_devices_and_device_id_survive_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let id = identity::generate().unwrap();
    let first = crate::lan::runtime::LanService::open(dir.path(), dir.path().join("inbox"), "Test PC", id.clone()).unwrap();
    let device_id = first.status().device_id;

    // Pair a phone through the registry the service owns.
    let token = {
        let mut reg = first.devices_for_test();
        reg.register(PHONE_A, "Phone A").unwrap()
    };
    drop(first);

    let second = crate::lan::runtime::LanService::open(dir.path(), dir.path().join("inbox"), "Test PC", id).unwrap();
    assert_eq!(second.status().device_id, device_id, "the laptop keeps its id across restarts");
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
