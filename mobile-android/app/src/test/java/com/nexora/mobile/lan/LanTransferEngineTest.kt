package com.nexora.mobile.lan

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockWebServer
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
        cred = LanCredential(laptop.phoneId, laptop.token)
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun engine(approvalTimeout: Long = 300_000L) = LanTransferEngine(
        client, cred, maxFailures = 5, retryDelayMillis = 1L, approvalPollMillis = 1L, approvalTimeoutMillis = approvalTimeout,
    )

    private fun randomBytes(size: Int, seed: Long): ByteArray = java.util.Random(seed).let { r ->
        ByteArray(size).also { r.nextBytes(it) }
    }

    private fun writeFile(name: String, bytes: ByteArray): File = tmp.root.resolve(name).also { it.writeBytes(bytes) }

    @Test
    fun uploadDeliversExactBytesAcrossChunks() = runBlocking {
        val data = randomBytes(20 * 1024 * 1024, 1) // three chunks of at most 8 MiB
        engine().upload(writeFile("photo.jpg", data), "photo.jpg", FakeLaptop.sha(data))
        assertTrue(laptop.completed)
        assertEquals(3, laptop.putCount)
    }

    @Test
    fun uploadWaitsForApprovalBeforeAnyBytesAreSent() = runBlocking {
        laptop.approvalsAfterPolls = 3
        val data = randomBytes(50_000, 2)
        val waits = mutableListOf<Int>()
        val transfer = engine().createUpload("wait.bin", data.size.toLong(), FakeLaptop.sha(data))
        engine().awaitApproval(transfer.transferId) { waits += 1 }
        assertEquals(0, laptop.putCount)
        assertEquals("the phone waited through three undecided answers", 3, waits.size)
        FileLanSource(writeFile("wait.bin", data)).use { engine().uploadFrom(transfer.transferId, transfer.fileIds.single(), it) }
        assertTrue(laptop.completed)
    }

    @Test
    fun uploadIsRefusedWhenTheLaptopDeclines() {
        laptop.declineTransfer = true
        val data = randomBytes(1000, 3)
        val e = assertThrows(LanTransferDeclined::class.java) {
            runBlocking { engine().upload(writeFile("no.bin", data), "no.bin", FakeLaptop.sha(data)) }
        }
        assertTrue(e.message!!.contains("declined"))
        assertFalse(laptop.completed)
        assertEquals(0, laptop.storedBytes.size)
    }

    @Test
    fun approvalWindowEndsWithoutAnAnswer() {
        laptop.approvalsAfterPolls = 1_000_000
        val transfer = runBlocking { engine(approvalTimeout = 5).createUpload("slow.bin", 10, "0".repeat(64)) }
        assertThrows(LanTransferDeclined::class.java) {
            runBlocking { engine(approvalTimeout = 5).awaitApproval(transfer.transferId) }
        }
    }

    @Test
    fun uploadResumesAfterDroppedConnections() = runBlocking {
        val data = randomBytes(3_000_000, 4)
        laptop.dropNextPuts = 2
        engine().upload(writeFile("doc.bin", data), "doc.bin", FakeLaptop.sha(data))
        assertTrue(laptop.completed)
    }

    @Test
    fun uploadRecoversWhenTheLaptopReportsAHigherOffset() = runBlocking {
        val data = randomBytes(2_000_000, 5)
        // The laptop already holds the first 1 MB from an earlier session, but reports 0 to the first query.
        laptop.preStore(data.copyOfRange(0, 1_000_000))
        laptop.underreportOffset = true
        engine().upload(writeFile("resume.bin", data), "resume.bin", FakeLaptop.sha(data))
        assertTrue(laptop.completed)
    }

    @Test
    fun resumingAnUploadUsesTheSameTransferAfterAnInterruption() = runBlocking {
        val data = randomBytes(2_500_000, 6)
        val file = writeFile("again.bin", data)
        val transfer = engine().createUpload("again.bin", data.size.toLong(), FakeLaptop.sha(data))
        engine().awaitApproval(transfer.transferId)
        // First attempt: the laptop stores part of the file and the connection then fails for good.
        laptop.preStore(data.copyOfRange(0, 1_000_000))
        FileLanSource(file).use { engine().uploadFrom(transfer.transferId, transfer.fileIds.single(), it) }
        assertTrue(laptop.completed)
        assertArrayEquals(data, laptop.storedBytes)
    }

    @Test
    fun uploadWithWrongDeclaredChecksumIsDiscardedByLaptop() {
        val data = randomBytes(10_000, 7)
        val e = assertThrows(LanChecksumMismatch::class.java) {
            runBlocking { engine().upload(writeFile("bad.bin", data), "bad.bin", "0".repeat(64)) }
        }
        assertTrue(e.message!!.contains("checksum"))
        assertFalse(laptop.completed)
    }

    @Test
    fun uploadWithRevokedCredentialStopsAtOnce() {
        val data = randomBytes(1000, 8)
        val revoked = LanCredential(laptop.phoneId, "not-the-token")
        val e = assertThrows(LanHttpException::class.java) {
            runBlocking {
                LanTransferEngine(client, revoked, maxFailures = 5, retryDelayMillis = 1L, approvalPollMillis = 1L)
                    .upload(writeFile("x.bin", data), "x.bin", FakeLaptop.sha(data))
            }
        }
        assertEquals(401, e.status)
    }

    @Test
    fun downloadResumesFromThePartialFileWithARangeRequest() = runBlocking {
        val content = randomBytes(1_000_000, 9)
        laptop.offers["o1"] = content
        val offer = LanOfferFile("f1", "gift.bin", content.size.toLong(), FakeLaptop.sha(content))
        val dest = tmp.root.resolve("gift.bin")
        File(tmp.root, "gift.bin.part").writeBytes(content.copyOfRange(0, 300_000))

        val saved = engine().download("o1", offer, dest)
        assertArrayEquals(content, saved.readBytes())
        assertFalse(File(tmp.root, "gift.bin.part").exists())
    }

    @Test
    fun corruptDownloadIsDiscardedAndNeverPublished() {
        val content = randomBytes(40_000, 10)
        laptop.offers["o1"] = content
        val offer = LanOfferFile("f1", "bad.bin", content.size.toLong(), "1".repeat(64))
        val dest = tmp.root.resolve("bad.bin")
        val e = assertThrows(LanChecksumMismatch::class.java) {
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
        laptop.offers["o1"] = randomBytes(10, 11)
        val offers = client.listOffers(cred)
        assertEquals(1, offers.size)
        assertEquals("gift.bin", offers[0].files[0].name)
        assertEquals(64, offers[0].files[0].sha256.length)
    }

    @Test
    fun descriptorSourceReadsTheSameBytesAsTheFile() {
        val data = randomBytes(100_000, 12)
        val file = writeFile("src.bin", data)
        FileLanSource(file).use { src ->
            assertEquals(data.size.toLong(), src.size)
            assertArrayEquals(data.copyOfRange(10, 5010), src.readAt(10, 5000))
        }
        assertEquals(FakeLaptop.sha(data), LanTransferEngine.sha256Of(FileLanSource(file)))
    }

    @Test
    fun transientLaptopErrorOnTheOffsetQueryIsRetried() = runBlocking {
        val data = randomBytes(1_000, 13)
        laptop.failNextOffsetQuery = true
        FileLanSource(writeFile("t.bin", data)).use { src ->
            val transfer = engine().createUpload("t.bin", data.size.toLong(), FakeLaptop.sha(data))
            engine().awaitApproval(transfer.transferId)
            engine().uploadFrom(transfer.transferId, transfer.fileIds.single(), src)
        }
        assertTrue(laptop.completed)
    }
}
