package com.nexora.mobile.lan

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.io.OutputStream

/** Checked field reads. A malformed or empty laptop response is an IOException, which the engine retries. */
private fun JsonObject.str(key: String): String =
    (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw IOException("laptop response missing $key")

private fun JsonObject.lng(key: String): Long =
    (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull ?: throw IOException("laptop response missing $key")

private fun JsonObject.bool(key: String): Boolean =
    (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: throw IOException("laptop response missing $key")

private fun JsonObject.arr(key: String) =
    (this[key] as? JsonArray) ?: throw IOException("laptop response missing $key")

/** A protocol-level refusal. [bytesReceived] is set on offset conflicts so the caller can resume. */
class LanHttpException(
    val status: Int,
    val code: String,
    val bytesReceived: Long? = null,
) : IOException("LAN request refused ($status $code)")

data class LanFileSpec(val name: String, val size: Long, val sha256: String)

data class LanTransfer(val transferId: String, val fileIds: List<String>)

data class LanOfferFile(val fileId: String, val name: String, val size: Long, val sha256: String)

data class LanOffer(val offerId: String, val files: List<LanOfferFile>)

data class LanChunkResult(val bytesReceived: Long, val complete: Boolean)

/** The laptop's own description, from the unauthenticated `/info` route. */
data class LanInfo(val deviceId: String, val name: String, val fingerprint: String)

/** Server-side state of one of this phone's transfers. */
enum class LanTransferStatus { AWAITING_APPROVAL, ACTIVE, COMPLETED, CANCELLED, DECLINED, UNKNOWN }

/** Result of polling a pairing request. The token appears only in [Paired], and only once. */
sealed interface LanPairPoll {
    data object Waiting : LanPairPoll
    data object Declined : LanPairPoll
    class Paired(val credential: LanCredential, val laptopName: String, val fingerprint: String) : LanPairPoll
}

/**
 * HTTP client for one paired laptop. [baseUrl] is `https://<ip>:<port>/lan/v1`.
 * Production uses an [OkHttpClient] from [PinnedTls.client]. Loopback tests may pass a plain client
 * and set [requireTls] to false.
 */
class LanClient(
    private val http: OkHttpClient,
    baseUrl: String,
    /** Production always requires TLS. Only loopback tests turn this off. */
    requireTls: Boolean = true,
) {
    private val base = baseUrl.trimEnd('/')
    private val json = Json { ignoreUnknownKeys = true }

    init {
        if (requireTls) {
            require(base.toHttpUrl().scheme == "https") { "LAN transfers must use HTTPS" }
        }
    }

    /** Reads the laptop's identity. Used to check that the pinned laptop is reachable at this address. */
    suspend fun info(): LanInfo {
        val root = call("GET", "/info", null)
        return LanInfo(root.str("deviceId"), root.str("name"), root.str("fingerprint"))
    }

    /**
     * Step one of pairing: sends the proof. The laptop answers with a request id; the laptop user must
     * confirm before a token exists. Poll [pollPairing] with that id.
     */
    suspend fun startPairing(payload: LanPairingPayload, deviceId: String, deviceName: String): String {
        val proof = LanProof.compute(payload.secret, deviceId, payload.fingerprint)
        val body = buildJsonObject {
            put("deviceId", deviceId)
            put("deviceName", deviceName)
            put("proof", proof)
        }
        return call("POST", "/pair", body.toString().toJsonBody()).str("requestId")
    }

    /** Step two of pairing. Waiting until the laptop user decides; the token is handed over once. */
    suspend fun pollPairing(requestId: String, deviceId: String): LanPairPoll {
        val root = try {
            call("GET", "/pair/$requestId", null)
        } catch (e: LanHttpException) {
            if (e.code == "pairing_declined") return LanPairPoll.Declined
            throw e
        }
        if (root["status"]?.jsonPrimitive?.contentOrNull != "paired") return LanPairPoll.Waiting
        return LanPairPoll.Paired(
            credential = LanCredential(deviceId, root.str("token")),
            laptopName = root.str("name"),
            fingerprint = root.str("fingerprint"),
        )
    }

    suspend fun createTransfer(cred: LanCredential, files: List<LanFileSpec>): LanTransfer {
        require(files.isNotEmpty() && files.size <= LanProtocol.MAX_FILES) { "invalid file count" }
        val body = buildJsonObject {
            putJsonArray("files") {
                files.forEach { f ->
                    addJsonObject {
                        put("name", f.name)
                        put("size", f.size)
                        put("sha256", f.sha256)
                    }
                }
            }
        }
        val root = call("POST", "/transfers", body.toString().toJsonBody(), cred)
        val tid = root.str("transferId")
        val ids = root.arr("files").map { it.jsonObject.str("fileId") }
        return LanTransfer(tid, ids)
    }

    /** Whether the laptop user has accepted this transfer yet. */
    suspend fun transferStatus(cred: LanCredential, transferId: String): LanTransferStatus {
        val root = call("GET", "/transfers/$transferId", null, cred)
        return when (root.str("status")) {
            "awaiting_approval" -> LanTransferStatus.AWAITING_APPROVAL
            "active" -> LanTransferStatus.ACTIVE
            "completed" -> LanTransferStatus.COMPLETED
            "cancelled" -> LanTransferStatus.CANCELLED
            "declined" -> LanTransferStatus.DECLINED
            else -> LanTransferStatus.UNKNOWN
        }
    }

    suspend fun offset(cred: LanCredential, transferId: String, fileId: String): Long {
        val root = call("GET", "/transfers/$transferId/files/$fileId/offset", null, cred)
        return root.lng("bytesReceived")
    }

    /** Sends one chunk at [offset]. Throws [LanHttpException] with status 409 and [LanHttpException.bytesReceived] on a mismatch. */
    suspend fun putChunk(cred: LanCredential, transferId: String, fileId: String, offset: Long, bytes: ByteArray): LanChunkResult {
        require(bytes.size in 1..LanProtocol.CHUNK_BYTES) { "chunk size out of range" }
        val body = bytes.toRequestBody("application/octet-stream".toMediaType())
        val root = call("PUT", "/transfers/$transferId/files/$fileId/chunks?offset=$offset", body, cred)
        return LanChunkResult(
            bytesReceived = root.lng("bytesReceived"),
            complete = root.bool("complete"),
        )
    }

    suspend fun cancelTransfer(cred: LanCredential, transferId: String) {
        call("POST", "/transfers/$transferId/cancel", "{}".toJsonBody(), cred)
    }

    suspend fun listOffers(cred: LanCredential): List<LanOffer> {
        val root = call("GET", "/offers", null, cred)
        return root.arr("offers").map { o ->
            val obj = o.jsonObject
            LanOffer(
                offerId = obj.str("offerId"),
                files = obj.arr("files").map { f ->
                    val fo = f.jsonObject
                    LanOfferFile(
                        fileId = fo.str("fileId"),
                        name = fo.str("name"),
                        size = fo.lng("size"),
                        sha256 = fo.str("sha256"),
                    )
                },
            )
        }
    }

    /**
     * Streams a file from [start] to the end into [sink]. A start above zero must be answered with 206;
     * a plain 200 would mean the laptop ignored the range, so the caller would append the wrong bytes.
     */
    suspend fun download(cred: LanCredential, offerId: String, fileId: String, start: Long, sink: OutputStream) {
        val url = "$base/offers/$offerId/files/$fileId/content"
        val builder = Request.Builder().url(url).header("Authorization", cred.authorization())
        if (start > 0) builder.header("Range", "bytes=$start-")
        withContext(Dispatchers.IO) {
            http.newCall(builder.build()).execute().use { resp ->
                if (!resp.isSuccessful) throw refusal(resp.code, resp.body?.string())
                if (start > 0 && resp.code != 206) throw IOException("laptop ignored the range request")
                val source = resp.body ?: throw IOException("empty response")
                source.byteStream().use { input -> input.copyTo(sink, 64 * 1024) }
            }
        }
    }

    private suspend fun call(method: String, path: String, body: RequestBody?, cred: LanCredential? = null): JsonObject {
        val builder = Request.Builder().url("$base$path").method(method, body ?: if (method == "GET") null else "{}".toJsonBody())
        cred?.let { builder.header("Authorization", it.authorization()) }
        return withContext(Dispatchers.IO) {
            http.newCall(builder.build()).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) throw refusal(resp.code, text)
                if (text.isEmpty()) JsonObject(emptyMap()) else json.parseToJsonElement(text).jsonObject
            }
        }
    }

    private fun refusal(status: Int, text: String?): LanHttpException {
        val obj = runCatching { text?.let { json.parseToJsonElement(it).jsonObject } }.getOrNull()
        val code = (obj?.get("error") as? JsonPrimitive)?.content ?: "http_$status"
        val received = (obj?.get("bytesReceived") as? JsonPrimitive)?.long
        return LanHttpException(status, code, received)
    }

    private fun String.toJsonBody(): RequestBody = toRequestBody("application/json".toMediaType())
}
