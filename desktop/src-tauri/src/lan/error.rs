//! Errors returned by the LAN protocol. Bodies carry a stable code and never echo tokens or paths.
use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LanError {
    /// Missing, malformed or wrong device credential.
    Unauthorized,
    /// Unknown id, or an id that belongs to another device. The two are deliberately indistinguishable.
    NotFound,
    BadRequest(&'static str),
    /// The chunk offset does not equal the bytes already stored. Carries the stored count so the sender can resume.
    OffsetMismatch { bytes_received: u64 },
    ChunkTooLarge,
    LengthRequired,
    RangeNotSatisfiable,
    ChecksumMismatch,
    /// Pairing ticket is expired, already used, or was locked after too many failures.
    PairingUnavailable,
    PairingLocked,
    /// Storage problem. The detail is logged by kind only and never returned.
    Storage,
    /// The laptop user has not yet approved this transfer. The phone should wait and ask again.
    AwaitingApproval,
    /// The laptop user declined this pairing request.
    PairingDeclined,
    /// The connection came from an address that is not on the local network.
    PeerNotLocal,
    /// The server is not listening on any local address (for example, no network adapter).
    NotListening,
    /// No usable local address is available to put in a QR code.
    NoLanAddress,
}

impl LanError {
    fn parts(&self) -> (StatusCode, &'static str) {
        match self {
            LanError::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized"),
            LanError::NotFound => (StatusCode::NOT_FOUND, "not_found"),
            LanError::BadRequest(code) => (StatusCode::BAD_REQUEST, code),
            LanError::OffsetMismatch { .. } => (StatusCode::CONFLICT, "offset_mismatch"),
            LanError::ChunkTooLarge => (StatusCode::PAYLOAD_TOO_LARGE, "chunk_too_large"),
            LanError::LengthRequired => (StatusCode::LENGTH_REQUIRED, "length_required"),
            LanError::RangeNotSatisfiable => (StatusCode::RANGE_NOT_SATISFIABLE, "range_not_satisfiable"),
            LanError::ChecksumMismatch => (StatusCode::UNPROCESSABLE_ENTITY, "checksum_mismatch"),
            LanError::PairingUnavailable => (StatusCode::GONE, "pairing_unavailable"),
            LanError::PairingLocked => (StatusCode::TOO_MANY_REQUESTS, "pairing_locked"),
            LanError::Storage => (StatusCode::INTERNAL_SERVER_ERROR, "storage_error"),
            LanError::AwaitingApproval => (StatusCode::FORBIDDEN, "awaiting_approval"),
            LanError::PairingDeclined => (StatusCode::FORBIDDEN, "pairing_declined"),
            LanError::PeerNotLocal => (StatusCode::FORBIDDEN, "peer_not_local"),
            LanError::NotListening => (StatusCode::SERVICE_UNAVAILABLE, "not_listening"),
            LanError::NoLanAddress => (StatusCode::SERVICE_UNAVAILABLE, "no_lan_address"),
        }
    }
}

impl IntoResponse for LanError {
    fn into_response(self) -> Response {
        let (status, code) = self.parts();
        let mut body = json!({ "error": code });
        if let LanError::OffsetMismatch { bytes_received } = self {
            body["bytesReceived"] = json!(bytes_received);
        }
        (status, Json(body)).into_response()
    }
}

pub type LanResult<T> = Result<T, LanError>;
