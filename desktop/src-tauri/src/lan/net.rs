//! Which network addresses the LAN server listens on, and which peers it will serve.
//!
//! The server never binds to `0.0.0.0`. It binds one listener per address the operating system reports
//! on this machine, and only for addresses that are reachable only from the local network: loopback,
//! RFC 1918 private ranges, and IPv4 link-local. Public, carrier-grade NAT (100.64/10), multicast,
//! broadcast and unspecified addresses are never bound.
//!
//! The classification uses the standard reserved ranges. It does not assume any particular subnet:
//! whatever addresses the machine actually has are inspected at runtime, and the monitor re-checks them
//! so an interface that appears, disappears or changes address is picked up.
//!
//! As a second layer, every request is checked against its peer address. A connection that reaches a
//! local listener from a public address is refused, so a misrouted public packet cannot be served.
use std::{
    collections::BTreeSet,
    io,
    net::{IpAddr, Ipv4Addr},
};

/// Why an address was or was not accepted for listening or peering.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Loopback,
    Private,
    LinkLocal,
    /// Routable on the internet, carrier-grade NAT, multicast, broadcast, unspecified, documentation, or IPv6.
    NotLocal,
}

pub fn classify(ip: IpAddr) -> Scope {
    match ip {
        IpAddr::V4(v4) => classify_v4(v4),
        // The protocol listens on IPv4 only, so IPv6 addresses are never bound or accepted.
        IpAddr::V6(_) => Scope::NotLocal,
    }
}

fn classify_v4(ip: Ipv4Addr) -> Scope {
    let o = ip.octets();
    if ip.is_unspecified() || ip.is_broadcast() || ip.is_multicast() || ip.is_documentation() {
        return Scope::NotLocal;
    }
    if o[0] == 127 {
        return Scope::Loopback;
    }
    if o[0] == 10 || (o[0] == 172 && (16..=31).contains(&o[1])) || (o[0] == 192 && o[1] == 168) {
        return Scope::Private;
    }
    if o[0] == 169 && o[1] == 254 {
        return Scope::LinkLocal;
    }
    // 100.64.0.0/10 (carrier-grade NAT) is shared provider space, not the user's own network.
    Scope::NotLocal
}

/// True when a peer or listener address may be served: loopback, private or link-local.
pub fn is_local(ip: IpAddr) -> bool {
    !matches!(classify(ip), Scope::NotLocal)
}

/// The set of addresses to listen on, given every address the machine reports.
/// Loopback is always included so the desktop app and local tools can reach the server.
pub fn desired_listen_addresses(reported: &[IpAddr]) -> BTreeSet<IpAddr> {
    let mut out: BTreeSet<IpAddr> = reported.iter().copied().filter(|ip| is_local(*ip)).collect();
    out.insert(IpAddr::V4(Ipv4Addr::LOCALHOST));
    out
}

/// Addresses to start and stop listening on so that the current set matches the desired set.
pub fn plan(current: &BTreeSet<IpAddr>, desired: &BTreeSet<IpAddr>) -> (Vec<IpAddr>, Vec<IpAddr>) {
    let to_add = desired.difference(current).copied().collect();
    let to_remove = current.difference(desired).copied().collect();
    (to_add, to_remove)
}

/// Lists the machine's current addresses from the operating system.
pub fn reported_addresses() -> io::Result<Vec<IpAddr>> {
    Ok(if_addrs::get_if_addrs()?.into_iter().map(|i| i.ip()).collect())
}

/// Turns a bind failure into a stable reason the UI can show.
/// Permission errors on Windows usually mean a firewall or security product blocked the port.
pub fn bind_failure_reason(error: &io::Error) -> &'static str {
    match error.kind() {
        io::ErrorKind::AddrInUse => "port_in_use",
        io::ErrorKind::PermissionDenied => "blocked_by_permission_or_firewall",
        io::ErrorKind::AddrNotAvailable => "address_unavailable",
        _ => "bind_failed",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv6Addr;

    fn v4(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn classifies_private_and_loopback_as_local() {
        assert_eq!(classify(v4("127.0.0.1")), Scope::Loopback);
        assert_eq!(classify(v4("10.0.0.5")), Scope::Private);
        assert_eq!(classify(v4("172.16.0.1")), Scope::Private);
        assert_eq!(classify(v4("172.31.255.254")), Scope::Private);
        assert_eq!(classify(v4("192.168.1.20")), Scope::Private);
        assert_eq!(classify(v4("169.254.10.10")), Scope::LinkLocal);
        assert!(is_local(v4("192.168.1.20")));
        assert!(is_local(v4("127.0.0.1")));
    }

    #[test]
    fn rejects_public_and_reserved_addresses() {
        assert_eq!(classify(v4("8.8.8.8")), Scope::NotLocal);
        assert_eq!(classify(v4("203.0.113.7")), Scope::NotLocal); // documentation range, treated as public
        assert_eq!(classify(v4("172.32.0.1")), Scope::NotLocal); // just outside 172.16/12
        assert_eq!(classify(v4("100.64.0.1")), Scope::NotLocal); // carrier-grade NAT
        assert_eq!(classify(v4("0.0.0.0")), Scope::NotLocal);
        assert_eq!(classify(v4("255.255.255.255")), Scope::NotLocal);
        assert_eq!(classify(v4("224.0.0.251")), Scope::NotLocal); // mDNS multicast
        assert!(!is_local(v4("1.1.1.1")));
    }

    #[test]
    fn ipv6_is_never_bound_or_accepted() {
        assert_eq!(classify(IpAddr::V6(Ipv6Addr::LOCALHOST)), Scope::NotLocal);
        assert_eq!(classify(v4("fe80::1")), Scope::NotLocal);
    }

    #[test]
    fn desired_set_keeps_only_local_addresses_plus_loopback() {
        let reported = [v4("8.8.8.8"), v4("192.168.1.20"), v4("100.64.0.9"), v4("10.1.1.1")];
        let desired = desired_listen_addresses(&reported);
        let expected: BTreeSet<IpAddr> = [v4("127.0.0.1"), v4("192.168.1.20"), v4("10.1.1.1")].into_iter().collect();
        assert_eq!(desired, expected);
    }

    #[test]
    fn desired_set_without_any_lan_address_still_has_loopback() {
        let desired = desired_listen_addresses(&[v4("8.8.8.8")]);
        assert_eq!(desired.len(), 1);
        assert!(desired.contains(&v4("127.0.0.1")));
    }

    #[test]
    fn plan_adds_new_and_removes_vanished_addresses() {
        // Interface change: the Wi-Fi address changed and a second adapter appeared.
        let current: BTreeSet<IpAddr> = [v4("127.0.0.1"), v4("192.168.1.20")].into_iter().collect();
        let desired: BTreeSet<IpAddr> = [v4("127.0.0.1"), v4("192.168.0.42"), v4("10.8.0.2")].into_iter().collect();
        let (add, remove) = plan(&current, &desired);
        assert_eq!(add, vec![v4("10.8.0.2"), v4("192.168.0.42")]);
        assert_eq!(remove, vec![v4("192.168.1.20")]);
    }

    #[test]
    fn plan_is_empty_when_nothing_changed() {
        let set: BTreeSet<IpAddr> = [v4("127.0.0.1"), v4("192.168.1.20")].into_iter().collect();
        let (add, remove) = plan(&set, &set);
        assert!(add.is_empty() && remove.is_empty());
    }

    #[test]
    fn bind_errors_map_to_actionable_reasons() {
        assert_eq!(bind_failure_reason(&io::Error::from(io::ErrorKind::AddrInUse)), "port_in_use");
        assert_eq!(
            bind_failure_reason(&io::Error::from(io::ErrorKind::PermissionDenied)),
            "blocked_by_permission_or_firewall"
        );
        assert_eq!(bind_failure_reason(&io::Error::from(io::ErrorKind::AddrNotAvailable)), "address_unavailable");
        assert_eq!(bind_failure_reason(&io::Error::from(io::ErrorKind::Other)), "bind_failed");
    }
}
