package com.nexora.mobile.transfer

import android.content.Context
import android.net.Uri
import com.nexora.mobile.data.ApiException
import com.nexora.mobile.data.SecureStore
import com.nexora.mobile.data.TransferFileInput
import com.nexora.mobile.data.TransferRepository
import com.nexora.mobile.data.TransferSession
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.currentCoroutineContext
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Runs uploads (create session, then resumable chunk PUTs) and downloads (ranged GET, verify, save).
 * Jobs are launched on an app-scoped dispatcher; [TransferService] keeps the process foreground while
 * any job is active. All state changes are published to [TransferHub].
 */
class TransferEngine(
    private val context: Context,
    private val repo: TransferRepository,
    private val store: SecureStore,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val jobs = ConcurrentHashMap<String, Job>()
    private val uploads = ConcurrentHashMap<String, UploadPlan>()
    private val downloads = ConcurrentHashMap<String, DownloadRequest>()

    private class UploadPlan(
        val localId: String,
        val receiverId: String,
        val files: List<LocalFile>,
    ) {
        @Volatile var sessionId: String? = null
        @Volatile var hashes: List<String>? = null
    }

    // ---- Uploads -------------------------------------------------------------

    /** Starts sending [files] to the paired laptop [receiverId]. Returns the local job id. */
    fun startUpload(receiverId: String, files: List<LocalFile>): String {
        require(files.isNotEmpty()) { "Pick at least one file" }
        require(files.size <= MAX_FILES) { "A transfer can contain at most $MAX_FILES files" }
        files.firstOrNull { it.sizeBytes < 1 }?.let { throw IllegalArgumentException("${it.name} is empty and cannot be sent") }

        val localId = UUID.randomUUID().toString()
        val plan = UploadPlan(localId, receiverId, files)
        uploads[localId] = plan
        TransferHub.put(
            TransferJob(
                id = localId,
                direction = Direction.UPLOAD,
                title = titleFor(files),
                status = JobStatus.QUEUED,
                doneBytes = 0,
                totalBytes = files.sumOf { it.sizeBytes },
            ),
        )
        launchUpload(plan)
        return localId
    }

    private fun launchUpload(plan: UploadPlan) {
        val previous = jobs[plan.localId]
        val job = scope.launch(start = CoroutineStart.LAZY) {
            previous?.join() // never run two uploaders for one session at once
            runUpload(plan)
        }
        jobs[plan.localId] = job
        job.invokeOnCompletion { jobs.remove(plan.localId, job) }
        job.start()
    }

    private suspend fun runUpload(plan: UploadPlan) {
        val id = plan.localId
        try {
            TransferHub.update(id) { it.copy(status = JobStatus.HASHING, message = "Computing checksums") }
            val hashes = plan.hashes ?: plan.files.map { file ->
                currentCoroutineContext().ensureActive()
                hashUri(file)
            }.also { plan.hashes = it }

            val session = resolveSession(plan, hashes)
            if (session.status == "COMPLETED") {
                markDone(id)
                return
            }
            if (session.status !in setOf("CONNECTING", "TRANSFERRING")) {
                throw IOException("Transfer is ${session.status.lowercase()}")
            }

            TransferHub.update(id) { it.copy(status = JobStatus.RUNNING, message = null) }
            val sid = session.id
            val remoteFiles = session.files.sortedBy { it.index }
            val sizes = plan.files.map { it.sizeBytes }
            val offsets = LongArray(plan.files.size)
            val meter = SpeedMeter()
            val total = sizes.sum()

            fun publish() {
                val done = offsets.sum()
                TransferHub.update(id) { it.copy(doneBytes = done, totalBytes = total, bytesPerSecond = meter.sample(done)) }
            }

            for ((i, file) in plan.files.withIndex()) {
                val remote = remoteFiles.getOrNull(i) ?: throw IOException("Server session is missing ${file.name}")
                if (remote.status == "COMPLETED") {
                    offsets[i] = file.sizeBytes
                    publish()
                    continue
                }
                val pfd = context.contentResolver.openFileDescriptor(Uri.parse(file.uriString), "r")
                    ?: throw IOException("Cannot open ${file.name}")
                pfd.use { descriptor ->
                    val channel: FileChannel = FileInputStream(descriptor.fileDescriptor).channel
                    var offset = ChunkPlanner.resumeOffset(
                        repo.offset(sid, remote.id).bytesReceived.toLong(),
                        file.sizeBytes,
                    )
                    offsets[i] = offset
                    publish()
                    channel.position(offset)
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val chunk = ChunkPlanner.nextChunk(file.sizeBytes, offset) ?: break
                        val bytes = readFully(channel, chunk.length)
                        offset = sendChunk(sid, remote.id, chunk, bytes, file.sizeBytes)
                        offsets[i] = offset
                        publish()
                        channel.position(offset)
                    }
                }
            }

            val finished = repo.get(sid)
            if (finished.status == "COMPLETED") markDone(id)
            else throw IOException(finished.failureReason ?: "Transfer ended as ${finished.status.lowercase()}")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            fail(id, friendlyMessage(e))
        }
    }

    /** Creates the server session on first run, otherwise reloads it and brings it back to CONNECTING. */
    private suspend fun resolveSession(plan: UploadPlan, hashes: List<String>): TransferSession {
        val existingId = plan.sessionId
        var session = if (existingId != null) {
            repo.get(existingId)
        } else {
            repo.create(
                plan.receiverId,
                plan.files.mapIndexed { i, f ->
                    TransferFileInput(
                        name = f.name.take(255),
                        mimeType = f.mimeType,
                        sizeBytes = f.sizeBytes,
                        sha256 = hashes[i],
                    )
                },
            ).also { plan.sessionId = it.id }
        }
        if (session.status == "PAUSED" || session.status == "INTERRUPTED") {
            session = repo.resume(session.id)
        }
        if (session.status == "QUEUED") {
            session = repo.connect(session.id)
        }
        return session
    }

    private suspend fun sendChunk(
        sessionId: String,
        fileId: String,
        chunk: ChunkPlanner.Chunk,
        bytes: ByteArray,
        totalSize: Long,
    ): Long {
        var attempt = 0
        while (true) {
            try {
                val response = repo.putChunk(sessionId, fileId, chunk.offset, bytes)
                return ChunkPlanner.resumeOffset(response.bytesReceived.toLong(), totalSize)
            } catch (e: ApiException) {
                val retryable = e.code == 409 || e.code == 408 || e.code == 429 || e.code in 500..599
                if (!retryable || ++attempt > MAX_RETRIES) throw e
            } catch (e: IOException) {
                if (++attempt > MAX_RETRIES) throw e
            }
            delay(backoffMillis(attempt))
            // Ask the server where it stopped. The chunk may have landed; if not, resend it.
            val serverOffset = ChunkPlanner.resumeOffset(repo.offset(sessionId, fileId).bytesReceived.toLong(), totalSize)
            if (serverOffset != chunk.offset) return serverOffset
        }
    }

    fun pause(localId: String) {
        val plan = uploads[localId]
        if (plan != null) {
            val job = jobs[localId] ?: return
            if (!job.isActive) return
            TransferHub.update(localId) { it.copy(status = JobStatus.PAUSED, bytesPerSecond = 0, message = "Paused") }
            job.cancel()
            val sessionId = plan.sessionId
            if (sessionId != null) scope.launch { runCatching { repo.pause(sessionId) } }
            return
        }
        // Downloads: cancel the job but keep the partial file so the next run resumes with a Range request.
        if (downloads.containsKey(localId)) {
            if (jobs[localId]?.isActive != true) return
            TransferHub.update(localId) { it.copy(status = JobStatus.PAUSED, bytesPerSecond = 0, message = "Paused") }
            jobs[localId]?.cancel()
        }
    }

    fun resume(localId: String) {
        val plan = uploads[localId]
        if (plan != null) {
            if (jobs[localId]?.isActive == true) return
            TransferHub.update(localId) { it.copy(status = JobStatus.QUEUED, message = null) }
            launchUpload(plan)
            return
        }
        val request = downloads[localId] ?: return
        if (jobs[localId]?.isActive == true) return
        launchDownload(localId, request)
    }

    fun cancel(localId: String) {
        jobs[localId]?.cancel()
        val plan = uploads.remove(localId)
        val sessionId = plan?.sessionId
        if (sessionId != null) scope.launch { runCatching { repo.cancel(sessionId) } }
        downloads.remove(localId)?.let { partialFile(it.fileId).delete() }
        TransferHub.update(localId) { it.copy(status = JobStatus.CANCELLED, bytesPerSecond = 0, message = "Cancelled") }
    }

    // ---- Downloads -----------------------------------------------------------

    /** Downloads one COMPLETED file of a session into app storage, verifies it, then saves it to Downloads. */
    fun startDownload(request: DownloadRequest): String {
        val localId = "dl-${request.fileId}"
        if (jobs[localId]?.isActive == true) return localId
        downloads[localId] = request
        TransferHub.put(
            TransferJob(
                id = localId,
                direction = Direction.DOWNLOAD,
                title = request.name,
                status = JobStatus.QUEUED,
                doneBytes = partialFile(request.fileId).takeIf { it.exists() }?.length()?.coerceAtMost(request.sizeBytes) ?: 0L,
                totalBytes = request.sizeBytes,
            ),
        )
        launchDownload(localId, request)
        return localId
    }

    private fun launchDownload(localId: String, request: DownloadRequest) {
        val job = scope.launch(start = CoroutineStart.LAZY) { runDownload(localId, request) }
        jobs[localId] = job
        job.invokeOnCompletion { jobs.remove(localId, job) }
        job.start()
    }

    private suspend fun runDownload(localId: String, request: DownloadRequest) {
        val partial = partialFile(request.fileId)
        try {
            TransferHub.update(localId) { it.copy(status = JobStatus.RUNNING, message = null) }
            val meter = SpeedMeter()
            var attempt = 0
            while (true) {
                try {
                    var have = if (partial.exists()) partial.length() else 0L
                    if (have > request.sizeBytes) {
                        partial.delete()
                        have = 0L
                    }
                    if (have < request.sizeBytes) {
                        repo.downloadFile(request.sessionId, request.fileId, have) { input, startAt ->
                            FileOutputStream(partial, startAt > 0).use { out ->
                                val buffer = ByteArray(BUFFER_BYTES)
                                var pos = startAt
                                while (true) {
                                    val n = input.read(buffer)
                                    if (n < 0) break
                                    out.write(buffer, 0, n)
                                    pos += n
                                    TransferHub.update(localId) {
                                        it.copy(doneBytes = pos, totalBytes = request.sizeBytes, bytesPerSecond = meter.sample(pos))
                                    }
                                }
                            }
                        }
                    }
                    break
                } catch (e: CancellationException) {
                    throw e
                } catch (e: ApiException) {
                    if (e.code == 416) break // range already satisfied: the file is complete locally
                    if (e.code in 400..499 || ++attempt > MAX_RETRIES) throw e
                    delay(backoffMillis(attempt))
                } catch (e: IOException) {
                    if (++attempt > MAX_RETRIES) throw e
                    delay(backoffMillis(attempt))
                }
            }

            if (!partial.exists() || partial.length() != request.sizeBytes) {
                throw IOException("Download is incomplete; resume it to finish")
            }
            val actual = sha256Of(partial)
            if (!actual.equals(request.sha256, ignoreCase = true)) {
                partial.delete()
                fail(localId, "Checksum mismatch. The file was discarded.")
                downloads.remove(localId)
                return
            }
            val location = DownloadsSaver.save(context, request.name, request.mimeType, partial)
            partial.delete()
            downloads.remove(localId)
            TransferHub.update(localId) {
                it.copy(status = JobStatus.DONE, doneBytes = request.sizeBytes, bytesPerSecond = 0, message = "Saved to $location")
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            fail(localId, friendlyMessage(e))
        }
    }

    // ---- helpers -------------------------------------------------------------

    private fun partialFile(fileId: String): File =
        File(File(context.filesDir, "partial").apply { mkdirs() }, "$fileId.part")

    private fun hashUri(file: LocalFile): String {
        val stream = context.contentResolver.openInputStream(Uri.parse(file.uriString))
            ?: throw IOException("Cannot read ${file.name}")
        return stream.use { Sha256.ofStream(it) }
    }

    private fun sha256Of(file: File): String = file.inputStream().use { Sha256.ofStream(it) }

    private fun markDone(id: String) {
        TransferHub.update(id) { job ->
            job.copy(status = JobStatus.DONE, doneBytes = job.totalBytes, bytesPerSecond = 0, message = "Sent")
        }
        uploads.remove(id)
    }

    private fun fail(id: String, message: String) {
        TransferHub.update(id) { it.copy(status = JobStatus.FAILED, bytesPerSecond = 0, message = message) }
    }

    private fun friendlyMessage(e: Exception): String = when (e) {
        is ApiException -> if (e.code == 401) "Sign in again to continue" else e.message ?: "Request failed"
        is IOException -> "Network or file error: ${e.message ?: "unknown"}"
        else -> e.message ?: "Unexpected error"
    }

    private fun titleFor(files: List<LocalFile>): String =
        if (files.size == 1) files[0].name else "${files.size} files"

    companion object {
        const val MAX_FILES = 500
        const val MAX_RETRIES = 4
        private const val BUFFER_BYTES = 64 * 1024

        /** Reads exactly [length] bytes from the current channel position. */
        fun readFully(channel: FileChannel, length: Int): ByteArray {
            val bytes = ByteArray(length)
            val buffer = ByteBuffer.wrap(bytes)
            while (buffer.hasRemaining()) {
                if (channel.read(buffer) < 0) throw IOException("File ended before the expected size")
            }
            return bytes
        }

        fun backoffMillis(attempt: Int): Long = (attempt * 2_000L).coerceAtMost(15_000L)
    }
}
