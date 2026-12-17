//! Lifecycle of the LAN service inside the desktop app: identity, registry, listeners, advertisement,
//! interface monitoring, and the decisions the laptop user makes (pairing and incoming transfers).
//!
//! The server listens on one address per local interface (see `net`), never on `0.0.0.0`. A monitor
//! re-reads the machine's addresses every few seconds, so an adapter that appears, disappears or changes
//! address is followed without a restart.
use crate::lan::{
    discovery::{self, Advertisement},
    error::{LanError, LanResult},
    identity::Identity,
    net,
    pairing::{DeviceRecord, DeviceRegistry, PairingState, PendingPairing, PAIR_TTL},
    server::{self, Shared, SharedRef},
    store::{IncomingSnapshot, Offer, OfferSnapshot, TransferState},
};
use axum_server::Handle;
use serde::Serialize;
use serde_json::json;
use std::{
    collections::{BTreeMap, BTreeSet},
    net::{IpAddr, SocketAddr},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::{sync::Mutex as AsyncMutex, task::JoinHandle};

/// Fixed port so an already-paired phone can reconnect after a restart.
pub const DEFAULT_PORT: u16 = 47823;

/// How often the monitor re-reads the machine's network addresses.
const MONITOR_INTERVAL: Duration = Duration::from_secs(10);

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BindError {
    pub address: String,
    /// Stable reason code, for example `port_in_use` or `blocked_by_permission_or_firewall`.
    pub reason: String,
}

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
    /// Addresses the server is listening on right now.
    pub listening: Vec<String>,
    /// Addresses that could not be bound, with the reason. The UI shows these instead of failing silently.
    pub bind_errors: Vec<BindError>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PairingQr {
    /// JSON text to encode in the QR code. Contains the one-time secret; do not log it.
    pub payload: String,
    pub expires_in_seconds: u64,
    /// The laptop addresses placed in the code. Only local addresses the server is listening on.
    pub addresses: Vec<String>,
}

#[derive(Default)]
struct Listeners {
    handles: BTreeMap<IpAddr, Handle>,
    errors: BTreeMap<IpAddr, &'static str>,
    advertisement: Option<Advertisement>,
    advertised_on: Option<IpAddr>,
}

struct Core {
    shared: SharedRef,
    identity: Identity,
    port: u16,
    listeners: AsyncMutex<Listeners>,
    running: AtomicBool,
    monitor: Mutex<Option<JoinHandle<()>>>,
}

pub struct LanService {
    core: Arc<Core>,
}

#[cfg(test)]
impl LanService {
    /// Test-only: same service on a chosen port, so tests never touch the real port 47823.
    pub fn open_for_test(data_dir: &Path, identity: Identity, port: u16) -> LanResult<Self> {
        Self::open_on_port(data_dir, data_dir.join("inbox"), "Test PC", identity, port)
    }

    pub async fn reconcile_for_test(&self, reported: &[IpAddr]) {
        reconcile_with(&self.core, reported).await;
    }

    pub async fn listening_for_test(&self) -> Vec<IpAddr> {
        self.core.listeners.lock().await.handles.keys().copied().collect()
    }

    pub async fn bind_errors_for_test(&self) -> Vec<(IpAddr, &'static str)> {
        self.core.listeners.lock().await.errors.iter().map(|(ip, r)| (*ip, *r)).collect()
    }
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
        Self::open_on_port(data_dir, inbox, device_name, identity, DEFAULT_PORT)
    }

    fn open_on_port(data_dir: &Path, inbox: PathBuf, device_name: &str, identity: Identity, port: u16) -> LanResult<Self> {
        let lan_dir = data_dir.join("lan");
        let device_id = load_or_create_device_id(&lan_dir)?;
        let registry = DeviceRegistry::load(&lan_dir.join("devices.json"))?;
        let shared = Arc::new(Shared {
            device_id,
            device_name: device_name.chars().take(64).collect(),
            fingerprint: identity.fingerprint.clone(),
            pairing: Mutex::new(PairingState::default()),
            pair_requests: Mutex::new(Default::default()),
            registry: Mutex::new(registry),
            store: crate::lan::store::Store::new(inbox, lan_dir.join("partial")),
        });
        Ok(Self {
            core: Arc::new(Core {
                shared,
                identity,
                port,
                listeners: AsyncMutex::new(Listeners::default()),
                running: AtomicBool::new(false),
                monitor: Mutex::new(None),
            }),
        })
    }

    /// Starts listening on every local address and begins watching for network changes.
    /// Returns the status even when some addresses failed, so the reason is visible.
    pub async fn start(&self) -> LanResult<LanStatus> {
        if self.core.running.swap(true, Ordering::SeqCst) {
            return Ok(self.status().await);
        }
        self.core.shared.store.load_persisted().await?;
        reconcile(&self.core).await;

        let core = self.core.clone();
        let task = tokio::spawn(async move {
            loop {
                tokio::time::sleep(MONITOR_INTERVAL).await;
                if !core.running.load(Ordering::SeqCst) {
                    break;
                }
                reconcile(&core).await;
            }
        });
        *self.core.monitor.lock().map_err(|_| LanError::Storage)? = Some(task);
        Ok(self.status().await)
    }

    pub async fn stop(&self) -> LanResult<()> {
        self.core.running.store(false, Ordering::SeqCst);
        if let Some(task) = self.core.monitor.lock().map_err(|_| LanError::Storage)?.take() {
            task.abort();
        }
        let mut l = self.core.listeners.lock().await;
        for (_, handle) in std::mem::take(&mut l.handles) {
            server::shutdown(&handle);
        }
        l.advertisement = None;
        l.advertised_on = None;
        l.errors.clear();
        Ok(())
    }

    pub async fn status(&self) -> LanStatus {
        let l = self.core.listeners.lock().await;
        let shared = &self.core.shared;
        LanStatus {
            running: !l.handles.is_empty(),
            port: self.core.port,
            device_id: shared.device_id.clone(),
            name: shared.device_name.clone(),
            fingerprint: shared.fingerprint.clone(),
            inbox: shared.store.inbox().display().to_string(),
            advertised: l.advertisement.is_some(),
            listening: l.handles.keys().map(|ip| ip.to_string()).collect(),
            bind_errors: l
                .errors
                .iter()
                .map(|(ip, reason)| BindError { address: ip.to_string(), reason: reason.to_string() })
                .collect(),
        }
    }

    /// Starts a single-use pairing ticket. The QR code lists only local addresses we are listening on.
    pub async fn begin_pairing(&self) -> LanResult<PairingQr> {
        let addresses: Vec<IpAddr> = {
            let l = self.core.listeners.lock().await;
            if l.handles.is_empty() {
                return Err(LanError::NotListening);
            }
            let lan: Vec<IpAddr> = l.handles.keys().copied().filter(|ip| !ip.is_loopback()).collect();
            if lan.is_empty() {
                return Err(LanError::NoLanAddress);
            }
            lan
        };
        let shared = &self.core.shared;
        let secret = shared.pairing.lock().map_err(|_| LanError::Storage)?.begin(Instant::now());
        let payload =
            pairing_payload(&shared.device_id, &shared.device_name, &shared.fingerprint, &secret, &addresses, self.core.port);
        Ok(PairingQr {
            payload: payload.to_string(),
            expires_in_seconds: PAIR_TTL.as_secs(),
            addresses: addresses.iter().map(|a| a.to_string()).collect(),
        })
    }

    /// Phones that proved the pairing secret and wait for the laptop user to confirm them.
    pub fn pending_pairings(&self) -> LanResult<Vec<PendingPairing>> {
        Ok(self.core.shared.pair_requests.lock().map_err(|_| LanError::Storage)?.pending(Instant::now()))
    }

    /// The laptop user confirms a pairing. Only now is the device trusted and given its token.
    pub fn confirm_pairing(&self, request_id: &str) -> LanResult<String> {
        server::confirm_pairing(&self.core.shared, request_id)
    }

    pub fn decline_pairing(&self, request_id: &str) -> LanResult<()> {
        server::decline_pairing(&self.core.shared, request_id)
    }

    pub fn devices(&self) -> LanResult<Vec<DeviceRecord>> {
        Ok(self.core.shared.registry.lock().map_err(|_| LanError::Storage)?.list())
    }

    /// Revokes a device: its token stops working at once and its active transfers are cancelled.
    pub async fn revoke(&self, device_id: &str) -> LanResult<bool> {
        let found = self.core.shared.registry.lock().map_err(|_| LanError::Storage)?.revoke(device_id)?;
        self.core.shared.store.revoke_device(device_id).await;
        Ok(found)
    }

    /// Incoming transfers for the UI: pending approval, active, and finished, with byte counts.
    pub async fn transfers(&self) -> Vec<IncomingSnapshot> {
        self.core.shared.store.incoming_snapshot().await
    }

    /// The laptop user accepts or declines a pending transfer.
    pub async fn decide_transfer(&self, transfer_id: &str, accept: bool) -> LanResult<TransferState> {
        self.core.shared.store.decide(transfer_id, accept).await
    }

    /// The laptop user cancels a transfer that is pending or in progress.
    pub async fn cancel_transfer(&self, transfer_id: &str) -> LanResult<()> {
        self.core.shared.store.cancel_local(transfer_id).await
    }

    pub async fn offer(&self, device_id: &str, paths: Vec<PathBuf>) -> LanResult<Offer> {
        self.core.shared.store.create_offer(device_id, paths).await
    }

    pub async fn offers(&self) -> Vec<OfferSnapshot> {
        self.core.shared.store.offers_snapshot().await
    }

    pub async fn cancel_offer(&self, offer_id: &str) -> LanResult<()> {
        self.core.shared.store.cancel_offer_local(offer_id).await
    }

    /// Test-only access to the registry, so persistence can be checked without a network listener.
    #[cfg(test)]
    pub fn devices_for_test(&self) -> std::sync::MutexGuard<'_, DeviceRegistry> {
        self.core.shared.registry.lock().unwrap()
    }

    pub fn identity_fingerprint(&self) -> &str {
        &self.core.identity.fingerprint
    }
}

/// The JSON placed in the pairing QR code. Contains the one-time secret, so it must not be logged.
pub fn pairing_payload(
    device_id: &str,
    name: &str,
    fingerprint: &str,
    secret: &str,
    addresses: &[IpAddr],
    port: u16,
) -> serde_json::Value {
    json!({
        "v": 1,
        "app": "nexora-lan",
        "id": device_id,
        "name": name,
        "port": port,
        "fp": fingerprint,
        "secret": secret,
        "addrs": addresses.iter().map(|a| a.to_string()).collect::<Vec<_>>(),
    })
}

/// Brings the set of listeners in line with the machine's current addresses.
async fn reconcile(core: &Arc<Core>) {
    let Ok(reported) = net::reported_addresses() else {
        // If the OS cannot list addresses, keep what is running rather than tearing everything down.
        return;
    };
    reconcile_with(core, &reported).await;
}

/// Reconciles against an explicit address list. Addresses that failed earlier are retried on every pass,
/// so a port freed up or a firewall change takes effect without a restart.
async fn reconcile_with(core: &Arc<Core>, reported: &[IpAddr]) {
    let desired = net::desired_listen_addresses(reported);
    let mut l = core.listeners.lock().await;
    let current: BTreeSet<IpAddr> = l.handles.keys().copied().collect();
    let (to_add, to_remove) = net::plan(&current, &desired);

    for ip in to_remove {
        if let Some(handle) = l.handles.remove(&ip) {
            server::shutdown(&handle);
        }
        l.errors.remove(&ip);
    }
    l.errors.retain(|ip, _| desired.contains(ip));

    for ip in to_add {
        match server::serve(core.shared.clone(), &core.identity, SocketAddr::new(ip, core.port)).await {
            Ok(handle) => {
                l.handles.insert(ip, handle);
                l.errors.remove(&ip);
            }
            Err(e) => {
                l.errors.insert(ip, net::bind_failure_reason(&e));
            }
        }
    }

    // Advertise on the lowest LAN address we are actually listening on; re-advertise if that changes.
    let want = l.handles.keys().copied().find(|ip| !ip.is_loopback());
    if want != l.advertised_on {
        l.advertisement = None;
        l.advertised_on = None;
        if let Some(ip) = want {
            let started = discovery::build_service(
                &core.shared.device_id,
                &core.shared.device_name,
                core.port,
                &core.shared.fingerprint,
                ip,
            )
            .and_then(Advertisement::start);
            if let Ok(ad) = started {
                l.advertisement = Some(ad);
                l.advertised_on = Some(ip);
            }
        }
    }
}

/// Result of asking Windows Firewall whether the NEXORA LAN rule exists. Reading rules does not need
/// administrator rights. Creating the rule does, so the app only tells the user how.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FirewallStatus {
    /// False when the check itself could not run.
    pub checked: bool,
    pub rule_found: bool,
    pub detail: String,
}

pub const FIREWALL_RULE_NAME: &str = "NEXORA LAN";

/// Interprets the output of `netsh advfirewall firewall show rule name=...`.
pub fn parse_firewall_output(success: bool, output: &str) -> FirewallStatus {
    if !success {
        return FirewallStatus { checked: false, rule_found: false, detail: "Could not read the firewall rules.".into() };
    }
    if output.contains("No rules match") {
        return FirewallStatus { checked: true, rule_found: false, detail: "No NEXORA LAN rule exists.".into() };
    }
    if output.contains("Rule Name") {
        return FirewallStatus { checked: true, rule_found: true, detail: "NEXORA LAN rule is present.".into() };
    }
    FirewallStatus { checked: false, rule_found: false, detail: "Unexpected firewall output.".into() }
}

pub fn firewall_status() -> FirewallStatus {
    let output = std::process::Command::new("netsh")
        .args(["advfirewall", "firewall", "show", "rule"])
        .arg(format!("name={FIREWALL_RULE_NAME}"))
        .output();
    match output {
        Ok(o) => parse_firewall_output(o.status.success(), &String::from_utf8_lossy(&o.stdout)),
        Err(_) => parse_firewall_output(false, ""),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn firewall_output_is_read_without_guessing() {
        let present = parse_firewall_output(true, "\r\nRule Name:  NEXORA LAN\r\nEnabled: Yes\r\n");
        assert!(present.checked && present.rule_found);
        let absent = parse_firewall_output(true, "\r\nNo rules match the specified criteria.\r\n");
        assert!(absent.checked && !absent.rule_found);
        let failed = parse_firewall_output(false, "");
        assert!(!failed.checked && !failed.rule_found);
        let odd = parse_firewall_output(true, "something else");
        assert!(!odd.checked);
    }
}
