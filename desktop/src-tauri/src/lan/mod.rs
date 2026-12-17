//! Local (offline) transfer between an Android phone and this laptop over the local network.
//!
//! Nothing in this module talks to the NEXORA backend. See docs/LOCAL_OFFLINE_MODE.md for the design
//! and docs/LAN_PROTOCOL.md for the wire format.
pub mod discovery;
pub mod error;
pub mod identity;
pub mod net;
pub mod pairing;
pub mod runtime;
pub mod server;
pub mod store;

#[cfg(test)]
mod tests;
