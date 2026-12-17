//! The laptop's TLS identity. The phone trusts exactly one certificate: the one whose SHA-256
//! fingerprint was shown in the pairing QR code. No certificate authority is involved.
use crate::lan::error::{LanError, LanResult};
use sha2::{Digest, Sha256};

#[derive(Clone)]
pub struct Identity {
    pub cert_pem: String,
    pub key_pem: String,
    /// Lower-case hex SHA-256 of the DER-encoded certificate.
    pub fingerprint: String,
}

pub fn fingerprint_of_der(der: &[u8]) -> String {
    hex::encode(Sha256::digest(der))
}

/// Creates a fresh self-signed certificate for the local service.
pub fn generate() -> LanResult<Identity> {
    let certified = rcgen::generate_simple_self_signed(vec!["nexora-desktop.local".to_string()])
        .map_err(|_| LanError::Storage)?;
    let fingerprint = fingerprint_of_der(certified.cert.der().as_ref());
    Ok(Identity {
        cert_pem: certified.cert.pem(),
        key_pem: certified.key_pair.serialize_pem(),
        fingerprint,
    })
}

/// Recomputes the fingerprint from a PEM certificate, so a stored identity can be checked before use.
pub fn fingerprint_of_pem(cert_pem: &str) -> LanResult<String> {
    let mut reader = std::io::BufReader::new(cert_pem.as_bytes());
    let der = rustls_pemfile::certs(&mut reader)
        .next()
        .ok_or(LanError::Storage)?
        .map_err(|_| LanError::Storage)?;
    Ok(fingerprint_of_der(der.as_ref()))
}
