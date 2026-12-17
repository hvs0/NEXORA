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
