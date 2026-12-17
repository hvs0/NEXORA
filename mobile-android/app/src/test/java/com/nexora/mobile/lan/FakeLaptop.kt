package com.nexora.mobile.lan

import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer
import java.security.MessageDigest

/**
 * An in-memory laptop that follows the rules of the Rust server: offsets must match what is stored, the file
 * is verified when its last byte arrives, uploads wait for approval, pairing waits for confirmation, and
 * Range requests serve from the given byte. Failures and decisions are injected by the tests.
 */
class FakeLaptop(
    val laptopId: String = "desktop0123456789",
    val laptopName: String = "Test Laptop",
    val fingerprint: String = "ab".repeat(32),
) : Dispatcher() {
    val token = "test-token-" + "x".repeat(32)
    val phoneId = "phone-aaaa-0001"

    /** Number of PUTs that drop the connection before anything is stored. */
    var dropNextPuts = 0

    /** When true, the offset query under-reports, forcing the phone to send a stale offset and get a 409. */
    var underreportOffset = false

    /** Status polls that answer "awaiting_approval" before the laptop user accepts. 0 = accepted at once. */
    var approvalsAfterPolls = 0

    /** The laptop user declines the transfer. */
    var declineTransfer = false

    /** Pairing polls that answer "awaiting_confirmation" before the laptop user confirms. */
    var pairingPollsBeforeConfirm = 0

    /** The laptop user declines the pairing request. */
    var declinePairing = false

    /** Called on every chunk PUT, before the response. Tests use it to pause or cancel at a chosen point. */
    var onPut: ((putNumber: Int) -> Unit)? = null

    /** Makes the first offset query fail with 500 (a transient laptop error). */
    var failNextOffsetQuery = false

    private var transferSize = 0L
    private var transferSha = ""
    private val stored = Buffer()
    private var statusPolls = 0
    private var pairingPolls = 0
    private var cancelled = false
    var completed = false
        private set

    val offers = mutableMapOf<String, ByteArray>()
    var putCount = 0
        private set
    var pairingRequestsOpened = 0
        private set

    fun preStore(bytes: ByteArray) {
        stored.write(bytes)
    }

    val storedBytes: ByteArray get() = stored.clone().readByteArray()

    private val approved: Boolean get() = !declineTransfer && statusPolls >= approvalsAfterPolls

    override fun dispatch(request: RecordedRequest): MockResponse {
        val path = request.path ?: return MockResponse().setResponseCode(404)
        val route = path.substringBefore('?')
        // Public routes: no credential needed.
        if (request.method == "GET" && route == "/lan/v1/info") {
            return json("""{"protocol":1,"deviceId":"$laptopId","name":"$laptopName","fingerprint":"$fingerprint"}""")
        }
        if (request.method == "POST" && route == "/lan/v1/pair") return openPairing(request)
        if (request.method == "GET" && route == "/lan/v1/pair/r1") return pollPairing()

        if (request.getHeader("Authorization") != "Device $phoneId:$token") {
            return MockResponse().setResponseCode(401).setBody("{\"error\":\"unauthorized\"}")
        }
        return when {
            request.method == "POST" && route == "/lan/v1/transfers" -> create(request)
            request.method == "GET" && route == "/lan/v1/transfers/t1" -> statusOf()
            request.method == "POST" && route == "/lan/v1/transfers/t1/cancel" -> {
                cancelled = true
                json("""{"cancelled":true}""")
            }
            request.method == "GET" && route == "/lan/v1/transfers/t1/files/f1/offset" -> offsetQuery()
            request.method == "PUT" && route == "/lan/v1/transfers/t1/files/f1/chunks" -> put(request, path)
            request.method == "GET" && route == "/lan/v1/offers" -> listOffers()
            request.method == "GET" && route == "/lan/v1/offers/o1/files/f1/content" -> content(request)
            else -> MockResponse().setResponseCode(404)
        }
    }

    private fun openPairing(request: RecordedRequest): MockResponse {
        pairingRequestsOpened++
        return json("""{"requestId":"r1","status":"awaiting_confirmation"}""", 202)
    }

    private fun pollPairing(): MockResponse {
        if (declinePairing) return MockResponse().setResponseCode(403).setBody("""{"error":"pairing_declined"}""")
        if (pairingPolls < pairingPollsBeforeConfirm) {
            pairingPolls++
            return json("""{"status":"awaiting_confirmation"}""", 202)
        }
        return json(
            """{"status":"paired","token":"$token","deviceId":"$laptopId","name":"$laptopName","fingerprint":"$fingerprint"}""",
            200,
        )
    }

    private fun statusOf(): MockResponse {
        val state = when {
            cancelled -> "cancelled"
            declineTransfer -> "declined"
            approved -> "active"
            else -> "awaiting_approval"
        }
        statusPolls++
        return json("""{"transferId":"t1","status":"$state"}""")
    }

    private fun create(request: RecordedRequest): MockResponse {
        val body = request.body.clone().readUtf8()
        transferSize = Regex("\"size\":(\\d+)").find(body)!!.groupValues[1].toLong()
        transferSha = Regex("\"sha256\":\"([0-9a-f]{64})\"").find(body)!!.groupValues[1]
        return json(
            """{"transferId":"t1","status":"awaiting_approval","files":[{"fileId":"f1","index":0,"name":"x","size":$transferSize}]}""",
            202,
        )
    }

    private fun offsetQuery(): MockResponse {
        if (failNextOffsetQuery) {
            failNextOffsetQuery = false
            return MockResponse().setResponseCode(500).setBody("{\"error\":\"storage_error\"}")
        }
        val reported = if (underreportOffset) 0L else stored.size
        return json("""{"bytesReceived":$reported}""")
    }

    private fun put(request: RecordedRequest, path: String): MockResponse {
        putCount++
        onPut?.invoke(putCount)
        if (dropNextPuts > 0) {
            dropNextPuts--
            return MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START)
        }
        if (cancelled) return json("""{"error":"transfer_not_active"}""", 400)
        if (declineTransfer) return json("""{"error":"transfer_declined"}""", 400)
        if (!approved) return json("""{"error":"awaiting_approval"}""", 403)
        val offset = Regex("offset=(\\d+)").find(path)!!.groupValues[1].toLong()
        if (offset != stored.size) {
            return json("""{"error":"offset_mismatch","bytesReceived":${stored.size}}""", 409)
        }
        val bytes = request.body.clone().readByteArray()
        if (stored.size + bytes.size > transferSize) {
            return json("""{"error":"exceeds_declared_size"}""", 400)
        }
        stored.write(bytes)
        if (stored.size == transferSize) {
            val actual = sha(stored.clone().readByteArray())
            if (actual != transferSha) {
                stored.clear()
                return json("""{"error":"checksum_mismatch"}""", 422)
            }
            completed = true
            return json("""{"bytesReceived":${stored.size},"complete":true}""")
        }
        return json("""{"bytesReceived":${stored.size},"complete":false}""")
    }

    private fun listOffers(): MockResponse {
        val files = offers.entries.joinToString(",") { (_, bytes) ->
            """{"offerId":"o1","files":[{"fileId":"f1","name":"gift.bin","size":${bytes.size},"sha256":"${sha(bytes)}"}]}"""
        }
        return json("""{"offers":[$files]}""")
    }

    private fun content(request: RecordedRequest): MockResponse {
        val data = offers["o1"]!!
        val range = request.getHeader("Range") ?: return MockResponse().setResponseCode(200).setBody(Buffer().write(data))
        val start = Regex("bytes=(\\d+)-").find(range)!!.groupValues[1].toInt()
        val slice = data.copyOfRange(start, data.size)
        return MockResponse()
            .setResponseCode(206)
            .setHeader("Content-Range", "bytes $start-${data.size - 1}/${data.size}")
            .setBody(Buffer().write(slice))
    }

    private fun json(body: String, code: Int = 200) = MockResponse().setResponseCode(code).setBody(body)

    companion object {
        fun sha(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    }
}
