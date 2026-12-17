package com.nexora.mobile.data

import android.os.Build
import com.nexora.mobile.transfer.QrPayload
import kotlinx.serialization.serializer

class AuthRepository(private val api: ApiClient, private val store: SecureStore) {

    suspend fun login(email: String, password: String) {
        val session: AuthSession = api.postJson("/auth/login", Auth.NONE, LoginRequest(email, password))
        store.saveSession(session)
    }

    suspend fun register(email: String, password: String, displayName: String) {
        val session: AuthSession = api.postJson(
            "/auth/register", Auth.NONE, RegisterRequest(email, password, displayName),
        )
        store.saveSession(session)
    }

    /** Revokes the refresh-token family on the server (best effort), then clears local tokens. */
    suspend fun logout() {
        val refresh = store.refreshToken
        if (refresh != null) {
            try {
                api.execute(
                    "POST", "/auth/logout", Auth.NONE,
                    ApiClient.jsonBody(serializer<RefreshTokenBody>(), RefreshTokenBody(refresh)),
                ) { Unit }
            } catch (e: Exception) {
                // Offline logout still clears the device; the refresh token expires server-side.
            }
        }
        store.clearUserSession()
    }

    /** Paired clients of the signed-in user (used to pick a laptop to send to). */
    suspend fun listClients(): List<PairedClient> = api.getJson("/clients", Auth.USER)
}

class PairingRepository(private val api: ApiClient, private val store: SecureStore) {

    /**
     * Redeems the one-time token from the Windows app's QR code and stores the returned device credential.
     * Throws [com.nexora.mobile.transfer.InvalidPairingPayloadException] for a QR code that is not NEXORA's.
     */
    suspend fun completePairing(qrPayload: String) {
        val token = QrPayload.parseToken(qrPayload)
        val response: CompletePairingResponse = api.postJson(
            "/pairing/complete", Auth.NONE,
            CompletePairingRequest(token = token, name = deviceName(), platform = "ANDROID"),
        )
        store.savePairing(response)
    }

    fun deviceName(): String {
        val raw = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        val cleaned = raw.filter { !it.isISOControl() }.take(80).trim()
        return cleaned.ifEmpty { "Android phone" }
    }
}

class TransferRepository(private val api: ApiClient) {

    suspend fun create(receiverClientId: String, files: List<TransferFileInput>): TransferSession =
        api.postJson("/transfers", Auth.CLIENT, CreateTransferRequest(receiverClientId, files))

    suspend fun get(sessionId: String): TransferSession =
        api.getJson("/transfers/$sessionId", Auth.CLIENT)

    suspend fun connect(sessionId: String): TransferSession =
        api.postEmptyJson("/transfers/$sessionId/connect", Auth.CLIENT)

    suspend fun pause(sessionId: String): TransferSession =
        api.postEmptyJson("/transfers/$sessionId/pause", Auth.CLIENT)

    suspend fun resume(sessionId: String): TransferSession =
        api.postEmptyJson("/transfers/$sessionId/resume", Auth.CLIENT)

    suspend fun cancel(sessionId: String): TransferSession =
        api.postEmptyJson("/transfers/$sessionId/cancel", Auth.CLIENT)

    suspend fun offset(sessionId: String, fileId: String): OffsetResponse =
        api.getJson("/transfers/$sessionId/files/$fileId/offset", Auth.CLIENT)

    suspend fun putChunk(sessionId: String, fileId: String, offset: Long, bytes: ByteArray): ChunkResponse {
        val text = api.putBinary("/transfers/$sessionId/files/$fileId/chunks?offset=$offset", Auth.CLIENT, bytes)
        return NexoraJson.decodeFromString(serializer<ChunkResponse>(), text)
    }

    /** Sessions this phone sent or received, newest first on the server. */
    suspend fun list(page: Int = 1, limit: Int = 100): TransferPage =
        api.getJson("/transfers?page=$page&limit=$limit", Auth.CLIENT)

    suspend fun downloadFile(
        sessionId: String,
        fileId: String,
        resumeFrom: Long,
        consume: (java.io.InputStream, Long) -> Unit,
    ) = api.streamGet("/transfers/$sessionId/files/$fileId/content", Auth.CLIENT, resumeFrom, consume)
}
