//! mDNS advertisement of the laptop on the local network (`_nexora-lan._tcp`).
//!
//! The TXT record carries the protocol version, a device id, a display name and the certificate
//! fingerprint. Discovery only tells a phone where a device is. It does not make the device trusted:
//! a phone trusts a laptop only after pairing with the fingerprint from the QR code.
use crate::lan::error::{LanError, LanResult};
use mdns_sd::{ServiceDaemon, ServiceInfo};
use std::{collections::HashMap, net::IpAddr};

pub const SERVICE_TYPE: &str = "_nexora-lan._tcp.local.";

/// Builds the service record. Pure, so the TXT contents can be tested without a network.
pub fn build_service(device_id: &str, name: &str, port: u16, fingerprint: &str, ip: IpAddr) -> LanResult<ServiceInfo> {
    let short: String = device_id.chars().filter(|c| c.is_ascii_alphanumeric()).take(12).collect();
    if short.len() < 8 {
        return Err(LanError::BadRequest("invalid_device_id"));
    }
    let instance = format!("NEXORA-{short}");
    let host = format!("{short}.local.");
    let mut props: HashMap<String, String> = HashMap::new();
    props.insert("v".into(), "1".into());
    props.insert("id".into(), device_id.into());
    props.insert("name".into(), name.chars().take(64).collect());
    props.insert("fp".into(), fingerprint.into());
    ServiceInfo::new(SERVICE_TYPE, &instance, &host, ip, port, props).map_err(|_| LanError::Storage)
}

/// Keeps the advertisement alive while held. Dropping it unregisters the service.
pub struct Advertisement {
    daemon: ServiceDaemon,
    fullname: String,
}

impl Advertisement {
    pub fn start(info: ServiceInfo) -> LanResult<Self> {
        let daemon = ServiceDaemon::new().map_err(|_| LanError::Storage)?;
        let fullname = info.get_fullname().to_string();
        daemon.register(info).map_err(|_| LanError::Storage)?;
        Ok(Self { daemon, fullname })
    }

}

impl Drop for Advertisement {
    fn drop(&mut self) {
        let _ = self.daemon.unregister(&self.fullname);
        let _ = self.daemon.shutdown();
    }
}
