package com.nexora.mobile.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** JSON settings shared by every request. Unknown server fields are ignored so new backend fields don't break the app. */
val NexoraJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = true
}

// ---- Auth (user JWT) -------------------------------------------------------

@Serializable
data class PublicUser(
    val id: String,
    val email: String,
    val displayName: String,
    val role: String = "USER",
    val emailVerified: Boolean = false,
    val createdAt: String = "",
)

@Serializable
data class AuthSession(
    val accessToken: String,
    val refreshToken: String,
    val accessTokenExpiresIn: Double = 0.0,
    val user: PublicUser,
)

@Serializable
data class LoginRequest(val email: String, val password: String)

@Serializable
data class RegisterRequest(val email: String, val password: String, val displayName: String)

@Serializable
data class RefreshTokenBody(val refreshToken: String)

// ---- Pairing ---------------------------------------------------------------

@Serializable
data class CompletePairingRequest(val token: String, val name: String, val platform: String = "ANDROID")

@Serializable
data class CompletePairingResponse(
    val clientId: String,
    val userId: String,
    /** Format "<clientId>:<secret>", shown once by the server. Store securely. */
    val credential: String,
    val platform: String,
    val name: String,
)

@Serializable
data class PairedClient(
    val id: String,
    val name: String,
    val platform: String,
    val lastSeenAt: String? = null,
    val revokedAt: String? = null,
    val createdAt: String = "",
)

// ---- Transfers (client credential) ----------------------------------------

@Serializable
data class TransferFileInput(
    val name: String,
    val mimeType: String,
    val sizeBytes: Long,
    val sha256: String,
)

@Serializable
data class CreateTransferRequest(
    val receiverClientId: String,
    val files: List<TransferFileInput>,
)

@Serializable
data class TransferFile(
    val id: String,
    val index: Int,
    val name: String,
    val mimeType: String,
    val sizeBytes: String,
    val bytesReceived: String,
    val sha256: String,
    /** PENDING | TRANSFERRING | COMPLETED | FAILED */
    val status: String,
    val completedAt: String? = null,
)

@Serializable
data class TransferSession(
    val id: String,
    /** QUEUED | CONNECTING | TRANSFERRING | VERIFYING | COMPLETED | PAUSED | CANCELLED | FAILED | INTERRUPTED */
    val status: String,
    val senderId: String,
    val receiverId: String,
    val failureReason: String? = null,
    val totalBytes: String = "0",
    val transferredBytes: String = "0",
    val createdAt: String = "",
    val updatedAt: String = "",
    val completedAt: String? = null,
    val files: List<TransferFile> = emptyList(),
)

@Serializable
data class TransferPage(
    val items: List<TransferSession> = emptyList(),
    val total: Int = 0,
    val page: Int = 1,
    val limit: Int = 20,
)

@Serializable
data class OffsetResponse(val bytesReceived: String, val status: String)

@Serializable
data class ChunkResponse(
    val bytesReceived: String,
    val fileStatus: String,
    val session: TransferSession? = null,
)

/** Error body shape from the Nest exception filter. `message` can be a string or an array of strings. */
@Serializable
data class ApiErrorBody(
    val statusCode: Int? = null,
    val message: kotlinx.serialization.json.JsonElement? = null,
    val error: String? = null,
)
