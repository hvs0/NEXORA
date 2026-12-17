//! Lifecycle of the LAN service inside the desktop app: identity, registry, listener and advertisement.
use crate::lan::{
    discovery::{self, Advertisement},
    error::{LanError, LanResult},
    identity::Identity,
    pairing::{DeviceRecord, DeviceRegistry, PairingState, PAIR_TTL},
    server::{self, Shared, SharedRef},
    store::{Offer, Store},
};
use axum_server::Handle;
use serde::Serialize;
use serde_json::json;
use std::{
    net::{IpAddr, SocketAddr},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Instant,
};

/// Fixed port so an already-paired phone can reconnect after a restart. Windows Firewall prompts on first use.
pub const DEFAULT_PORT: u16 = 47823;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LanStatus {
    pub running: bool,
    pub port: u16,
    pub device_id: String,
    pub name: String,
    pub fingerprint: String,
    pub inbox: String,
    /// False if mDNS could not start. Pairing and transfer still work with the address in the QR code.
    pub advertised: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PairingQr {
    /// JSON text to encode in the QR code. Contains the one-time secret; do not log it.
    pub payload: String,
    pub expires_in_seconds: u64,
}

struct Running {
    handle: Handle,
    advertisement: Option<Advertisement>,
    advertised: bool,
    port: u16,
}

pub struct LanService {
    shared: SharedRef,
    identity: Identity,
    running: Mutex<Option<Running>>,
}

fn load_or_create_device_id(lan_dir: &Path) -> LanResult<String> {
    let path = lan_dir.join("device-id.txt");
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let id = existing.trim().to_string();
        if id.len() >= 8 {
            return Ok(id);
        }
    }
    std::fs::create_dir_all(lan_dir).map_err(|_| LanError::Storage)?;
    let id = hex::encode(crate::lan::pairing::random_bytes::<16>());
    std::fs::write(&path, &id).map_err(|_| LanError::Storage)?;
    Ok(id)
}

impl LanService {
    /// Loads the device id and registry from `data_dir/lan`. Does not open a network port.
    pub fn open(data_dir: &Path, inbox: PathBuf, device_name: &str, identity: Identity) -> LanResult<Self> {
        let lan_dir = data_dir.join("lan");
        let device_id = load_or_create_device_id(&lan_dir)?;
        let registry = DeviceRegistry::load(&lan_dir.join("devices.json"))?;
        let shared = Arc::new(Shared {
            device_id,
            device_name: device_name.chars().take(64).collect(),
            fingerprint: identity.fingerprint.clone(),
            pairing: Mutex::new(PairingState::default()),
            registry: Mutex::new(registry),
            store: Store::new(inbox, lan_dir.join("partial")),
        });
        Ok(Self { shared, identity, running: Mutex::new(None) })
    }

    pub async fn start(&self) -> LanResult<LanStatus> {
        if self.running.lock().map_err(|_| LanError::Storage)?.is_some() {
            return Ok(self.status());
        }
        self.shared.store.load_persisted().await?;
        let addr = SocketAddr::from(([0, 0, 0, 0], DEFAULT_PORT));
        let handle = server::serve(self.shared.clone(), &self.identity, addr).await?;

        // Advertise on the primary LAN address. A failure here leaves the server running without discovery.
        let (advertisement, advertised) = match local_ip_address::local_ip() {
            Ok(ip) => match discovery::build_service(
                &self.shared.device_id,
                &self.shared.device_name,
                DEFAULT_PORT,
                &self.shared.fingerprint,
                ip,
            )
            .and_then(Advertisement::start)
            {
                Ok(ad) => (Some(ad), true),
                Err(_) => (None, false),
            },
            Err(_) => (None, false),
        };
        *self.running.lock().map_err(|_| LanError::Storage)? = Some(Running {
            handle,
            advertisement,
            advertised,
            port: DEFAULT_PORT,
        });
        Ok(self.status())
    }

    pub fn stop(&self) -> LanResult<()> {
        if let Some(running) = self.running.lock().map_err(|_| LanError::Storage)?.take() {
            drop(running.advertisement);
            server::shutdown(&running.handle);
        }
        Ok(())
    }

    pub fn status(&self) -> LanStatus {
        let (running, advertised, port) = match self.running.lock() {
            Ok(guard) => match guard.as_ref() {
                Some(r) => (true, r.advertised, r.port),
                None => (false, false, DEFAULT_PORT),
            },
            Err(_) => (false, false, DEFAULT_PORT),
        };
        LanStatus {
            running,
            port,
            device_id: self.shared.device_id.clone(),
            name: self.shared.device_name.clone(),
            fingerprint: self.shared.fingerprint.clone(),
            inbox: self.shared.store.inbox().display().to_string(),
            advertised,
        }
    }

    /// Starts a single-use pairing ticket and returns the QR payload. Addresses are the laptop's LAN IPs.
    pub fn begin_pairing(&self, addresses: &[IpAddr]) -> LanResult<PairingQr> {
        let secret = self.shared.pairing.lock().map_err(|_| LanError::Storage)?.begin(Instant::now());
        let payload = json!({
            "v": 1,
            "app": "nexora-lan",
            "id": self.shared.device_id,
            "name": self.shared.device_name,
            "port": DEFAULT_PORT,
            "fp": self.shared.fingerprint,
            "secret": secret,
            "addrs": addresses.iter().map(|a| a.to_string()).collect::<Vec<_>>(),
        });
        Ok(PairingQr { payload: payload.to_string(), expires_in_seconds: PAIR_TTL.as_secs() })
    }

    pub fn devices(&self) -> LanResult<Vec<DeviceRecord>> {
        Ok(self.shared.registry.lock().map_err(|_| LanError::Storage)?.list())
    }

    /// Revokes a device: its token stops working at once and its active transfers are cancelled.
    pub async fn revoke(&self, device_id: &str) -> LanResult<bool> {
        let found = self.shared.registry.lock().map_err(|_| LanError::Storage)?.revoke(device_id)?;
        self.shared.store.revoke_device(device_id).await;
        Ok(found)
    }

    pub async fn offer(&self, device_id: &str, paths: Vec<PathBuf>) -> LanResult<Offer> {
        self.shared.store.create_offer(device_id, paths).await
    }

    pub async fn cancel_offer(&self, device_id: &str, offer_id: &str) -> LanResult<()> {
        self.shared.store.cancel_offer(device_id, offer_id).await
    }

    /// Test-only access to the registry, so persistence can be checked without a network listener.
    #[cfg(test)]
    pub fn devices_for_test(&self) -> std::sync::MutexGuard<'_, DeviceRegistry> {
        self.shared.registry.lock().unwrap()
    }

    pub fn identity_fingerprint(&self) -> &str {
        &self.identity.fingerprint
    }
}

/// Primary LAN address for the QR code and mDNS record, if the machine has one.
pub fn primary_lan_addresses() -> Vec<IpAddr> {
    local_ip_address::local_ip().map(|ip| vec![ip]).unwrap_or_default()
}
