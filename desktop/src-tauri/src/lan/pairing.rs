//! Offline pairing and device registry.
//!
//! A pairing ticket is a random 256-bit secret, shown once in the QR code, valid for `PAIR_TTL`
//! and for one successful redemption. The phone proves it knows the secret with an HMAC bound to
//! its own device id and to the laptop's certificate fingerprint. A man-in-the-middle presenting a
//! different certificate therefore cannot reuse a proof. Failed attempts lock the ticket.
//!
//! Device tokens are random 256-bit values. Only their SHA-256 is stored.
use crate::lan::error::{LanError, LanResult};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hmac::{Hmac, Mac};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use subtle::ConstantTimeEq;

pub const PAIR_TTL: Duration = Duration::from_secs(120);
pub const MAX_PAIR_FAILURES: u32 = 5;

type HmacSha256 = Hmac<Sha256>;

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    rand::rngs::OsRng.fill_bytes(&mut out);
    out
}

/// A URL-safe random token of 32 bytes (43 characters).
pub fn random_token() -> String {
    URL_SAFE_NO_PAD.encode(random_bytes::<32>())
}

/// The message the phone must authenticate: binds the proof to this device and this certificate.
fn proof_message(device_id: &str, fingerprint: &str) -> Vec<u8> {
    format!("nexora-lan-pair-v1|{device_id}|{fingerprint}").into_bytes()
}

pub fn compute_proof(secret: &[u8], device_id: &str, fingerprint: &str) -> String {
    let mut mac = HmacSha256::new_from_slice(secret).expect("HMAC accepts any key length");
    mac.update(&proof_message(device_id, fingerprint));
    hex::encode(mac.finalize().into_bytes())
}

fn verify_proof(secret: &[u8], device_id: &str, fingerprint: &str, provided_hex: &str) -> bool {
    let expected = compute_proof(secret, device_id, fingerprint);
    expected.as_bytes().ct_eq(provided_hex.trim().to_ascii_lowercase().as_bytes()).into()
}

pub fn token_hash(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

#[derive(Default)]
pub struct PairingState {
    ticket: Option<Ticket>,
}

struct Ticket {
    secret: [u8; 32],
    expires: Instant,
    failures: u32,
    used: bool,
}

impl PairingState {
    /// Creates a new ticket, replacing any previous one. Returns the secret, base64url encoded.
    pub fn begin(&mut self, now: Instant) -> String {
        let secret = random_bytes::<32>();
        self.ticket = Some(Ticket { secret, expires: now + PAIR_TTL, failures: 0, used: false });
        URL_SAFE_NO_PAD.encode(secret)
    }

    /// Checks a redemption attempt. On success the ticket is consumed and the device may be registered.
    pub fn redeem(&mut self, device_id: &str, fingerprint: &str, proof_hex: &str, now: Instant) -> LanResult<()> {
        let ticket = self.ticket.as_mut().ok_or(LanError::PairingUnavailable)?;
        if ticket.used || now >= ticket.expires {
            return Err(LanError::PairingUnavailable);
        }
        if ticket.failures >= MAX_PAIR_FAILURES {
            return Err(LanError::PairingLocked);
        }
        if !verify_proof(&ticket.secret, device_id, fingerprint, proof_hex) {
            ticket.failures += 1;
            if ticket.failures >= MAX_PAIR_FAILURES {
                // Invalidate the secret so it cannot be guessed further.
                ticket.secret = [0u8; 32];
                return Err(LanError::PairingLocked);
            }
            return Err(LanError::Unauthorized);
        }
        ticket.used = true;
        Ok(())
    }
}

/// A paired phone or other device.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceRecord {
    pub id: String,
    pub name: String,
    pub token_sha256: String,
    pub paired_at: u64,
    pub revoked: bool,
}

/// The laptop's list of paired devices, persisted as JSON.
pub struct DeviceRegistry {
    path: Option<PathBuf>,
    devices: Vec<DeviceRecord>,
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

impl DeviceRegistry {
    #[cfg(test)]
    pub fn in_memory() -> Self {
        Self { path: None, devices: Vec::new() }
    }

    pub fn load(path: &Path) -> LanResult<Self> {
        let devices = match std::fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| LanError::Storage)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(_) => return Err(LanError::Storage),
        };
        Ok(Self { path: Some(path.to_path_buf()), devices })
    }

    fn save(&self) -> LanResult<()> {
        if let Some(path) = &self.path {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(|_| LanError::Storage)?;
            }
            let json = serde_json::to_vec_pretty(&self.devices).map_err(|_| LanError::Storage)?;
            std::fs::write(path, json).map_err(|_| LanError::Storage)?;
        }
        Ok(())
    }

    /// Registers a device and returns its new token. The token is returned once and never stored.
    pub fn register(&mut self, id: &str, name: &str) -> LanResult<String> {
        let token = random_token();
        self.devices.retain(|d| d.id != id);
        self.devices.push(DeviceRecord {
            id: id.to_string(),
            name: name.to_string(),
            token_sha256: token_hash(&token),
            paired_at: now_secs(),
            revoked: false,
        });
        self.save()?;
        Ok(token)
    }

    /// True only if the device exists, is not revoked, and the token matches.
    pub fn authenticate(&self, id: &str, token: &str) -> bool {
        let presented = token_hash(token);
        self.devices
            .iter()
            .find(|d| d.id == id && !d.revoked)
            .map(|d| d.token_sha256.as_bytes().ct_eq(presented.as_bytes()).into())
            .unwrap_or(false)
    }

    pub fn revoke(&mut self, id: &str) -> LanResult<bool> {
        let mut found = false;
        for d in self.devices.iter_mut().filter(|d| d.id == id) {
            d.revoked = true;
            found = true;
        }
        if found {
            self.save()?;
        }
        Ok(found)
    }

    /// Public view: never includes token material.
    pub fn list(&self) -> Vec<DeviceRecord> {
        self.devices.iter().map(|d| DeviceRecord { token_sha256: String::new(), ..d.clone() }).collect()
    }
}

// ---------- pairing confirmation ----------
//
// A valid proof does not trust the phone by itself. It opens a request that the laptop user must
// confirm (or decline) on screen. The device token is created at confirmation and handed to the phone
// once, when the phone polls with the request id. The request id is 128 random bits that only the
// proof-holder receives.

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingPairing {
    pub request_id: String,
    pub device_id: String,
    pub device_name: String,
    pub requested_at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum PairOutcome {
    Awaiting,
    /// Confirmed. The token is present until the phone collects it.
    Confirmed(Option<String>),
    Declined,
}

#[derive(Clone, Debug)]
struct PairRequest {
    device_id: String,
    device_name: String,
    opened: Instant,
    requested_at: u64,
    outcome: PairOutcome,
}

/// What a phone sees when it polls its pairing request.
#[derive(Debug, PartialEq, Eq)]
pub enum PairPoll {
    Awaiting,
    Paired { token: String },
    Declined,
    /// Unknown, expired, or the token was already collected.
    Gone,
}

#[derive(Default)]
pub struct PairRequests {
    items: HashMap<String, PairRequest>,
}

fn request_expired(r: &PairRequest, now: Instant) -> bool {
    now.duration_since(r.opened) >= PAIR_TTL
}

impl PairRequests {
    /// Opens a request after a valid proof. Returns the id the phone will poll with.
    pub fn open(&mut self, device_id: &str, device_name: &str, now: Instant) -> String {
        // Expired requests are dropped so the map cannot grow without bound.
        self.items.retain(|_, r| !request_expired(r, now));
        let id = hex::encode(random_bytes::<16>());
        self.items.insert(
            id.clone(),
            PairRequest {
                device_id: device_id.to_string(),
                device_name: device_name.to_string(),
                opened: now,
                requested_at: now_secs(),
                outcome: PairOutcome::Awaiting,
            },
        );
        id
    }

    pub fn pending(&self, now: Instant) -> Vec<PendingPairing> {
        let mut out: Vec<PendingPairing> = self
            .items
            .iter()
            .filter(|(_, r)| r.outcome == PairOutcome::Awaiting && !request_expired(r, now))
            .map(|(id, r)| PendingPairing {
                request_id: id.clone(),
                device_id: r.device_id.clone(),
                device_name: r.device_name.clone(),
                requested_at: r.requested_at,
            })
            .collect();
        out.sort_by_key(|p| p.requested_at);
        out
    }

    /// Moves an awaiting request to confirming and returns the device it is for.
    /// Only one caller can claim a request, so a double click cannot register the device twice.
    pub fn claim_for_confirm(&mut self, id: &str, now: Instant) -> LanResult<(String, String)> {
        let r = self.items.get_mut(id).ok_or(LanError::NotFound)?;
        if request_expired(r, now) || r.outcome != PairOutcome::Awaiting {
            return Err(LanError::PairingUnavailable);
        }
        r.outcome = PairOutcome::Confirmed(None);
        Ok((r.device_id.clone(), r.device_name.clone()))
    }

    pub fn set_token(&mut self, id: &str, token: String) {
        if let Some(r) = self.items.get_mut(id) {
            r.outcome = PairOutcome::Confirmed(Some(token));
        }
    }

    pub fn decline(&mut self, id: &str, now: Instant) -> LanResult<()> {
        let r = self.items.get_mut(id).ok_or(LanError::NotFound)?;
        if request_expired(r, now) || r.outcome != PairOutcome::Awaiting {
            return Err(LanError::PairingUnavailable);
        }
        r.outcome = PairOutcome::Declined;
        Ok(())
    }

    /// Reports the request state to the phone. The token leaves the server on the first successful poll.
    pub fn poll(&mut self, id: &str, now: Instant) -> PairPoll {
        let Some(r) = self.items.get_mut(id) else { return PairPoll::Gone };
        let expired = request_expired(r, now);
        match &mut r.outcome {
            PairOutcome::Awaiting if expired => PairPoll::Gone,
            PairOutcome::Awaiting => PairPoll::Awaiting,
            PairOutcome::Declined => PairPoll::Declined,
            PairOutcome::Confirmed(token) => match token.take() {
                Some(t) => PairPoll::Paired { token: t },
                None => PairPoll::Gone,
            },
        }
    }
}
