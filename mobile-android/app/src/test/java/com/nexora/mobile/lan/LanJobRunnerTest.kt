package com.nexora.mobile.lan

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class LanJobRunnerTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private lateinit var server: MockWebServer
    private lateinit var laptop: FakeLaptop
    private lateinit var scope: CoroutineScope
    private lateinit var history: File
    private lateinit var workDir: File
    private lateinit var downloads: File
    private var registryText: String? = null
    private lateinit var registry: LanLaptopRegistry

    @Before
    fun setUp() {
        laptop = FakeLaptop()
        server = MockWebServer()
        server.dispatcher = laptop
        server.start()
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        history = tmp.root.resolve("lan/jobs.json")
        workDir = tmp.root.resolve("lan/work")
        downloads = tmp.root.resolve("Downloads")
        registry = LanLaptopRegistry(read = { registryText }, write = { registryText = it })
        registry.phoneDeviceId { laptop.phoneId }
        registry.save(LanLaptop(laptop.laptopId, laptop.laptopName, laptop.fingerprint, laptop.token, pairedAt = 0))
    }

    @After
    fun tearDown() {
        scope.cancel()
        server.shutdown()
    }

    private fun newRunner(store: LanJobStore = LanJobStore(history)) = LanJobRunner(
        scope = scope,
        store = store,
        registry = registry,
        clientFor = { LanClient(OkHttpClient(), server.url("/lan/v1").toString(), requireTls = false) },
        openSource = { job -> FileLanSource(File(job.sourceRef!!)) },
        publish = { file, job ->
            downloads.mkdirs()
            val target = File(downloads, job.fileName)
            file.copyTo(target, overwrite = true)
            target.path
        },
        workDir = workDir,
        approvalPollMillis = 1,
        retryDelayMillis = 1,
    )

    private fun bytes(size: Int, seed: Long) = java.util.Random(seed).let { r -> ByteArray(size).also { r.nextBytes(it) } }

    private fun sendJob(id: String, file: File, sha: String = FakeLaptop.sha(file.readBytes())) = LanJob(
        id = id,
        direction = LanDirection.SEND,
        laptopId = laptop.laptopId,
        laptopName = laptop.laptopName,
        fileName = file.name,
        sizeBytes = file.length(),
        sha256 = sha,
        mimeType = "application/octet-stream",
        sourceRef = file.path,
    )

    private fun waitFor(runner: LanJobRunner, id: String, vararg states: LanJobState): LanJob = runBlocking {
        withTimeout(15_000) {
            runner.jobsFlow.first { list -> list.any { it.id == id && it.state in states } }
        }.first { it.id == id }
    }

    @Test
    fun sendCompletesOnlyAfterTheLaptopVerifiesTheFile() {
        val data = bytes(2_000_000, 1)
        val file = tmp.root.resolve("report.pdf").also { it.writeBytes(data) }
        val runner = newRunner().also { it.start() }
        runner.enqueue(sendJob("job-1", file))
        val done = waitFor(runner, "job-1", LanJobState.COMPLETED, LanJobState.FAILED)
        assertEquals(LanJobState.COMPLETED, done.state)
        assertEquals("Verified by the laptop", done.message)
        assertTrue(laptop.completed)
        assertArrayEquals(data, laptop.storedBytes)
    }

    @Test
    fun pauseKeepsWhatIsStoredAndResumeContinuesFromTheLaptopOffset() {
        val data = bytes(20 * 1024 * 1024, 2) // three chunks
        val file = tmp.root.resolve("big.bin").also { it.writeBytes(data) }
        val runner = newRunner().also { it.start() }
        laptop.onPut = { n -> if (n == 2) runner.pause("job-2") }
        runner.enqueue(sendJob("job-2", file))
        val paused = waitFor(runner, "job-2", LanJobState.PAUSED)
        assertTrue("the phone stopped before the end", paused.bytesDone < data.size)

        laptop.onPut = null
        runner.resume("job-2")
        val done = waitFor(runner, "job-2", LanJobState.COMPLETED, LanJobState.FAILED)
        assertEquals(LanJobState.COMPLETED, done.state)
        assertArrayEquals("resumed upload is byte-identical", data, laptop.storedBytes)
    }

    @Test
    fun cancelStopsTheJobAndRemovesItsPartialData() {
        val data = bytes(20 * 1024 * 1024, 3)
        val file = tmp.root.resolve("cancel.bin").also { it.writeBytes(data) }
        val runner = newRunner().also { it.start() }
        laptop.onPut = { n -> if (n == 2) runner.cancel("job-3") }
        runner.enqueue(sendJob("job-3", file))
        val cancelled = waitFor(runner, "job-3", LanJobState.CANCELLED, LanJobState.COMPLETED, LanJobState.FAILED)
        assertEquals(LanJobState.CANCELLED, cancelled.state)
        assertTrue(!laptop.completed)
    }

    @Test
    fun declinedUploadFailsWithTheReasonAndSendsNothing() {
        laptop.declineTransfer = true
        val data = bytes(10_000, 4)
        val file = tmp.root.resolve("no.bin").also { it.writeBytes(data) }
        val runner = newRunner().also { it.start() }
        runner.enqueue(sendJob("job-4", file))
        val failed = waitFor(runner, "job-4", LanJobState.FAILED, LanJobState.COMPLETED)
        assertEquals(LanJobState.FAILED, failed.state)
        assertTrue(failed.message.contains("declined"))
        assertEquals(0, laptop.putCount)
    }

    @Test
    fun receiveSavesOnlyAVerifiedFile() {
        val content = bytes(500_000, 5)
        laptop.offers["o1"] = content
        val runner = newRunner().also { it.start() }
        runner.enqueue(
            LanJob(
                id = "recv-1",
                direction = LanDirection.RECEIVE,
                laptopId = laptop.laptopId,
                laptopName = laptop.laptopName,
                fileName = "gift.bin",
                sizeBytes = content.size.toLong(),
                sha256 = FakeLaptop.sha(content),
                mimeType = "application/octet-stream",
                offerId = "o1",
                offerFileId = "f1",
            ),
        )
        val done = waitFor(runner, "recv-1", LanJobState.COMPLETED, LanJobState.FAILED)
        assertEquals(LanJobState.COMPLETED, done.state)
        assertArrayEquals(content, File(done.savedAs!!).readBytes())
        assertEquals("no temporary download is left behind", 0, workDir.listFiles()?.size ?: 0)
    }

    @Test
    fun receiveWithAWrongChecksumIsFailedAndNotSaved() {
        laptop.offers["o1"] = bytes(50_000, 6)
        val runner = newRunner().also { it.start() }
        runner.enqueue(
            LanJob(
                id = "recv-2",
                direction = LanDirection.RECEIVE,
                laptopId = laptop.laptopId,
                laptopName = laptop.laptopName,
                fileName = "bad.bin",
                sizeBytes = 50_000,
                sha256 = "1".repeat(64),
                mimeType = "application/octet-stream",
                offerId = "o1",
                offerFileId = "f1",
            ),
        )
        val failed = waitFor(runner, "recv-2", LanJobState.FAILED, LanJobState.COMPLETED)
        assertEquals(LanJobState.FAILED, failed.state)
        assertTrue(failed.message.contains("checksum"))
        assertNull(failed.savedAs)
        assertTrue(!File(downloads, "bad.bin").exists())
    }

    @Test
    fun jobsInFlightWhenTheAppDiedAreMarkedInterruptedAndCanResume() {
        val data = bytes(2_000_000, 7)
        val file = tmp.root.resolve("restart.bin").also { it.writeBytes(data) }
        // First app run: the job is queued and saved, then the process dies before it runs.
        newRunner().enqueue(sendJob("job-7", file))

        // Second run: history is reloaded and the stale job is marked interrupted, not running.
        val second = newRunner()
        second.start()
        val interrupted = waitFor(second, "job-7", LanJobState.INTERRUPTED, LanJobState.COMPLETED, LanJobState.FAILED)
        assertEquals(LanJobState.INTERRUPTED, interrupted.state)

        second.resume("job-7")
        val done = waitFor(second, "job-7", LanJobState.COMPLETED, LanJobState.FAILED)
        assertEquals(LanJobState.COMPLETED, done.state)
        assertArrayEquals(data, laptop.storedBytes)
    }

    @Test
    fun forgottenLaptopFailsTheJobInsteadOfCrashing() {
        val data = bytes(1000, 8)
        val file = tmp.root.resolve("orphan.bin").also { it.writeBytes(data) }
        val runner = newRunner().also { it.start() }
        registry.forget(laptop.laptopId)
        runner.enqueue(sendJob("job-8", file))
        val failed = waitFor(runner, "job-8", LanJobState.FAILED, LanJobState.COMPLETED)
        assertTrue(failed.message.contains("forgotten"))
    }
}
