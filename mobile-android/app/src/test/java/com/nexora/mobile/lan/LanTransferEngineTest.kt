package com.nexora.mobile.lan

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/**
 * An in-memory laptop that follows the rules of the Rust server: offsets must match what is stored,
 * the file is verified when its last byte arrives, and Range requests serve from the given byte.
 * Failures can be injected to test resume and recovery.
 */
class FakeLaptop : Dispatcher() {
    val token = "test-token-" + "x".repeat(32)
    val deviceId = "phone-aaaa-0001"

    /** Number of PUTs that drop the connection before anything is stored. */
    var dropNextPuts = 0
    /** When true, GET /offset under-reports, forcing the phone to send a stale offset and get a 409. */
    var underreportOffset = false

    private var transferSize = 0L
    private var transferSha = ""
    private val stored = Buffer()
    var completed = false
        private set

    val offers = mutableMapOf<String, ByteArray>()
    var putCount = 0
        private set

    fun preStore(bytes: ByteArray) {
        stored.write(bytes)
    }

    override fun dispatch(request: RecordedRequest): MockResponse {
        if (request.getHeader("Authorization") != "Device $deviceId:$token") {
            return MockResponse().setResponseCode(401).setBody("{\"error\":\"unauthorized\"}")
        }
        val path = request.path ?: return MockResponse().setResponseCode(404)
        val route = path.substringBefore('?')
        return when {
            request.method == "POST" && route == "/lan/v1/transfers" -> create(request)
            request.method == "GET" && route.matches(Regex("/lan/v1/transfers/t1/files/f1/offset")) -> {
                val reported = if (underreportOffset) 0L else stored.size
                json("""{"bytesReceived":$reported}""")
            }
            request.method == "PUT" && route == "/lan/v1/transfers/t1/files/f1/chunks" -> put(request, path)
            request.method == "GET" && route == "/lan/v1/offers" -> listOffers()
            request.method == "GET" && route.matches(Regex("/lan/v1/offers/o1/files/f1/content")) -> content(request)
            else -> MockResponse().setResponseCode(404)
        }
    }

    private fun create(request: RecordedRequest): MockResponse {
        val body = request.body.clone().readUtf8()
        transferSize = Regex("\"size\":(\\d+)").find(body)!!.groupValues[1].toLong()
        transferSha = Regex("\"sha256\":\"([0-9a-f]{64})\"").find(body)!!.groupValues[1]
        return json("""{"transferId":"t1","files":[{"fileId":"f1","index":0,"name":"x","size":$transferSize}]}""", 201)
    }

    private fun put(request: RecordedRequest, path: String): MockResponse {
        putCount++
        if (dropNextPuts > 0) {
            dropNextPuts--
            return MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START)
        }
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
        val range = request.getHeader("Range")
        if (range == null) {
            return MockResponse().setResponseCode(200).setBody(Buffer().write(data))
        }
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

class LanTransferEngineTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private lateinit var server: MockWebServer
    private lateinit var laptop: FakeLaptop
    private lateinit var client: LanClient
    private lateinit var cred: LanCredential

    @Before
    fun setUp() {
        laptop = FakeLaptop()
        server = MockWebServer()
        server.dispatcher = laptop
        server.start()
        client = LanClient(OkHttpClient(), server.url("/lan/v1").toString(), requireTls = false)
        cred = LanCredential(laptop.deviceId, laptop.token)
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun engine() = LanTransferEngine(client, cred, maxFailures = 5, retryDelayMillis = 1L)

    private fun randomBytes(size: Int, seed: Long): ByteArray = java.util.Random(seed).let { r ->
        ByteArray(size).also { r.nextBytes(it) }
    }

    private fun writeFile(name: String, bytes: ByteArray): File =
        tmp.root.resolve(name).also { it.writeBytes(bytes) }

    @Test
    fun uploadDeliversExactBytesAcrossChunks() = runBlocking {
        val data = randomBytes(20 * 1024 * 1024, 1) // three chunks of at most 8 MiB
        val file = writeFile("photo.jpg", data)
        engine().upload(file, "photo.jpg", FakeLaptop.sha(data))
        assertTrue(laptop.completed)
        assertEquals(3, laptop.putCount)
    }

    @Test
    fun uploadResumesAfterDroppedConnections() = runBlocking {
        val data = randomBytes(3_000_000, 2)
        laptop.dropNextPuts = 2
        engine().upload(writeFile("doc.bin", data), "doc.bin", FakeLaptop.sha(data))
        assertTrue(laptop.completed)
    }

    @Test
    fun uploadRecoversWhenTheLaptopReportsAHigherOffset() = runBlocking {
        val data = randomBytes(2_000_000, 3)
        // The laptop already holds the first 1 MB from an earlier session, but reports 0 to the first query.
        laptop.preStore(data.copyOfRange(0, 1_000_000))
        laptop.underreportOffset = true
        engine().upload(writeFile("resume.bin", data), "resume.bin", FakeLaptop.sha(data))
        assertTrue(laptop.completed)
    }

    @Test
    fun uploadWithWrongDeclaredChecksumIsDiscardedByLaptop() {
        val data = randomBytes(10_000, 4)
        val wrongSha = "0".repeat(64)
        val e = assertThrows(IOException::class.java) {
            runBlocking { engine().upload(writeFile("bad.bin", data), "bad.bin", wrongSha) }
        }
        assertTrue(e.message!!.contains("checksum"))
        assertFalse(laptop.completed)
    }

    @Test
    fun uploadWithRevokedCredentialStopsAtOnce() {
        val data = randomBytes(1000, 5)
        val revoked = LanCredential(laptop.deviceId, "not-the-token")
        val e = assertThrows(LanHttpException::class.java) {
            runBlocking {
                LanTransferEngine(client, revoked, maxFailures = 5, retryDelayMillis = 1L)
                    .upload(writeFile("x.bin", data), "x.bin", FakeLaptop.sha(data))
            }
        }
        assertEquals(401, e.status)
    }

    @Test
    fun downloadResumesFromThePartialFileWithARangeRequest() = runBlocking {
        val content = randomBytes(1_000_000, 6)
        laptop.offers["o1"] = content
        val offer = LanOfferFile("f1", "gift.bin", content.size.toLong(), FakeLaptop.sha(content))
        val dest = tmp.root.resolve("gift.bin")
        // A previous attempt left the first 300 KB on disk.
        File(tmp.root, "gift.bin.part").writeBytes(content.copyOfRange(0, 300_000))

        val saved = engine().download("o1", offer, dest)
        assertArrayEquals(content, saved.readBytes())
        assertFalse(File(tmp.root, "gift.bin.part").exists())
    }

    @Test
    fun downloadFromScratchMatchesSource() = runBlocking {
        val content = randomBytes(50_000, 7)
        laptop.offers["o1"] = content
        val offer = LanOfferFile("f1", "small.bin", content.size.toLong(), FakeLaptop.sha(content))
        val saved = engine().download("o1", offer, tmp.root.resolve("small.bin"))
        assertArrayEquals(content, saved.readBytes())
    }

    @Test
    fun corruptDownloadIsDiscardedAndNeverPublished() {
        val content = randomBytes(40_000, 8)
        laptop.offers["o1"] = content
        val offer = LanOfferFile("f1", "bad.bin", content.size.toLong(), "1".repeat(64))
        val dest = tmp.root.resolve("bad.bin")
        val e = assertThrows(IOException::class.java) {
            runBlocking { engine().download("o1", offer, dest) }
        }
        assertTrue(e.message!!.contains("checksum"))
        assertFalse(dest.exists())
        assertFalse(File(tmp.root, "bad.bin.part").exists())
    }

    @Test
    fun claimUniqueNeverOverwritesAnExistingFile() {
        val first = tmp.root.resolve("notes.txt").also { it.writeText("keep me") }
        val claimed = LanTransferEngine.claimUnique(first)
        assertEquals("notes (1).txt", claimed.name)
        assertEquals("keep me", first.readText())
    }

    @Test
    fun listOffersParsesMetadataOnly() = runBlocking {
        laptop.offers["o1"] = randomBytes(10, 9)
        val offers = client.listOffers(cred)
        assertEquals(1, offers.size)
        assertEquals("gift.bin", offers[0].files[0].name)
        assertEquals(64, offers[0].files[0].sha256.length)
    }
}
