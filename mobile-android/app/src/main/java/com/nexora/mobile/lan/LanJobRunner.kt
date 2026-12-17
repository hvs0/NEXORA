package com.nexora.mobile.lan

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

/** A job that cannot run at all, for example because its laptop was forgotten. */
class LanJobFailed(message: String) : Exception(message)

/**
 * Runs LAN jobs one at a time, in the order they were queued.
 *
 * Every state change is saved before it is shown, so the list survives a crash. Pausing and cancelling a job
 * cancel the coroutine that is moving its bytes. A pause keeps everything the laptop or this phone already
 * holds, so resuming continues from there. COMPLETED is written only after the far side has verified the file.
 */
class LanJobRunner(
    private val scope: CoroutineScope,
    private val store: LanJobStore,
    private val registry: LanLaptopRegistry,
    /** Builds a pinned client for a laptop, using its last working address. */
    private val clientFor: (LanLaptop) -> LanClient,
    /** Opens the bytes for an upload. Closed by the runner. */
    private val openSource: (LanJob) -> LanSource,
    /** Moves a verified download into the user's Downloads folder and returns where it went. */
    private val publish: (File, LanJob) -> String,
    private val workDir: File,
    private val now: () -> Long = System::currentTimeMillis,
    private val approvalPollMillis: Long = 2_000L,
    private val retryDelayMillis: Long = 1_000L,
) {
    private val lock = Any()
    private val jobs = LinkedHashMap<String, LanJob>()
    private val queue = Channel<String>(Channel.UNLIMITED)
    private var running: Pair<String, Job>? = null
    private val cancelRequested = HashSet<String>()
    private val speedSamples = HashMap<String, Pair<Long, Long>>()

    private val _jobs = MutableStateFlow<List<LanJob>>(emptyList())
    val jobsFlow: StateFlow<List<LanJob>> = _jobs.asStateFlow()

    private val _speeds = MutableStateFlow<Map<String, Long>>(emptyMap())
    /** Smoothed bytes per second for each active job. */
    val speedsFlow: StateFlow<Map<String, Long>> = _speeds.asStateFlow()

    /** Loads history and marks work from a previous run as interrupted. Call once at startup. */
    fun start() {
        synchronized(lock) {
            val loaded = markInterrupted(store.load(), now())
            jobs.clear()
            loaded.forEach { jobs[it.id] = it }
            persistLocked()
        }
        scope.launch { workerLoop() }
    }

    /** Adds a new job and queues it. */
    fun enqueue(job: LanJob) {
        synchronized(lock) {
            jobs[job.id] = job.copy(state = LanJobState.QUEUED, updatedAt = now())
            persistLocked()
        }
        queue.trySend(job.id)
    }

    /** Requeues a paused, interrupted or failed job. It continues from the stored offset. */
    fun resume(jobId: String) {
        val ok = synchronized(lock) {
            val job = jobs[jobId] ?: return
            if (!job.state.isResumable) return
            jobs[jobId] = job.copy(state = LanJobState.QUEUED, message = "", updatedAt = now())
            persistLocked()
            true
        }
        if (ok) queue.trySend(jobId)
    }

    /** Pauses a queued or running job. Running work stops at once; nothing already stored is discarded. */
    fun pause(jobId: String) {
        synchronized(lock) {
            val job = jobs[jobId] ?: return
            if (job.state.isFinished) return
            val active = running?.takeIf { it.first == jobId }
            if (active != null) {
                active.second.cancel()
            } else {
                jobs[jobId] = job.copy(state = LanJobState.PAUSED, updatedAt = now())
                persistLocked()
            }
        }
    }

    /** Pauses every queued or running job. Used when Android ends the foreground service early. */
    fun pauseAll() {
        val ids = synchronized(lock) {
            jobs.values.filter { !it.state.isFinished && it.state != LanJobState.PAUSED }.map { it.id }
        }
        ids.forEach { pause(it) }
    }

    /** Cancels a job. Partial data on this phone is removed and the laptop is told to drop its partial bytes. */
    fun cancel(jobId: String) {
        synchronized(lock) {
            val job = jobs[jobId] ?: return
            if (job.state.isFinished) return
            val active = running?.takeIf { it.first == jobId }
            if (active != null) {
                cancelRequested.add(jobId)
                active.second.cancel()
            } else {
                jobs[jobId] = job.copy(state = LanJobState.CANCELLED, message = "Cancelled", updatedAt = now())
                persistLocked()
            }
        }
        scope.launch { removePartial(jobId) }
    }

    /** True while a job is queued or running. The foreground service stays up while this is true. */
    fun hasWork(): Boolean = synchronized(lock) {
        running != null || jobs.values.any { it.state == LanJobState.QUEUED }
    }

    private suspend fun workerLoop() {
        for (jobId in queue) {
            val candidate = synchronized(lock) { jobs[jobId] }
            if (candidate == null || candidate.state != LanJobState.QUEUED) continue
            val child = scope.launch { execute(jobId) }
            synchronized(lock) { running = jobId to child }
            child.join()
            synchronized(lock) { running = null }
        }
    }

    private suspend fun execute(jobId: String) {
        val job = synchronized(lock) { jobs[jobId] } ?: return
        try {
            when (job.direction) {
                LanDirection.SEND -> sendJob(job)
                LanDirection.RECEIVE -> receiveJob(job)
            }
        } catch (e: CancellationException) {
            withContext(NonCancellable) {
                if (synchronized(lock) { cancelRequested.remove(jobId) }) {
                    setState(jobId) { it.copy(state = LanJobState.CANCELLED, message = "Cancelled") }
                    removePartial(jobId)
                } else {
                    setState(jobId) { it.copy(state = LanJobState.PAUSED, message = "Paused") }
                }
            }
            throw e
        } catch (e: LanTransferDeclined) {
            setState(jobId) { it.copy(state = LanJobState.FAILED, message = e.message ?: "Declined") }
        } catch (e: LanChecksumMismatch) {
            setState(jobId) { it.copy(state = LanJobState.FAILED, message = e.message ?: "Checksum mismatch") }
        } catch (e: LanTransferCancelled) {
            setState(jobId) { it.copy(state = LanJobState.CANCELLED, message = e.message ?: "Cancelled on the laptop") }
        } catch (e: LanJobFailed) {
            setState(jobId) { it.copy(state = LanJobState.FAILED, message = e.message ?: "Failed") }
        } catch (e: IOException) {
            // Retries ran out. The job can be resumed once the laptop is reachable again.
            setState(jobId) {
                it.copy(state = LanJobState.INTERRUPTED, message = "Connection lost. Resume when the laptop is reachable.")
            }
        } catch (e: Exception) {
            setState(jobId) { it.copy(state = LanJobState.FAILED, message = "Unexpected error. The file was not saved.") }
        }
    }

    private suspend fun sendJob(job: LanJob) {
        val laptop = registry.laptop(job.laptopId) ?: throw LanJobFailed("This laptop was forgotten. Pair it again to continue.")
        val engine = LanTransferEngine(clientFor(laptop), registry.credentialFor(laptop), retryDelayMillis = retryDelayMillis, approvalPollMillis = approvalPollMillis)

        var transferId = job.transferId
        var fileId = job.fileId
        if (transferId == null || fileId == null) {
            val created = engine.createUpload(job.fileName, job.sizeBytes, job.sha256)
            transferId = created.transferId
            fileId = created.fileIds.single()
            setState(job.id) { it.copy(transferId = transferId, fileId = fileId, state = LanJobState.WAITING_APPROVAL, message = "Waiting for the laptop to accept") }
        } else {
            setState(job.id) { it.copy(state = LanJobState.WAITING_APPROVAL, message = "Waiting for the laptop to accept") }
        }

        engine.awaitApproval(transferId) {}
        setState(job.id) { it.copy(state = LanJobState.ACTIVE, message = "Sending") }

        val source = openSource(job)
        source.use { src ->
            engine.uploadFrom(transferId, fileId, src) { done, _ ->
                setState(job.id, progress = done) { it.copy(bytesDone = done, state = LanJobState.ACTIVE) }
            }
        }
        setState(job.id) { it.copy(state = LanJobState.COMPLETED, bytesDone = job.sizeBytes, message = "Verified by the laptop") }
    }

    private suspend fun receiveJob(job: LanJob) {
        val laptop = registry.laptop(job.laptopId) ?: throw LanJobFailed("This laptop was forgotten. Pair it again to continue.")
        val offerId = job.offerId ?: throw LanJobFailed("This file is no longer offered.")
        val offerFileId = job.offerFileId ?: throw LanJobFailed("This file is no longer offered.")
        val engine = LanTransferEngine(clientFor(laptop), registry.credentialFor(laptop), retryDelayMillis = retryDelayMillis, approvalPollMillis = approvalPollMillis)

        setState(job.id) { it.copy(state = LanJobState.ACTIVE, message = "Receiving") }
        workDir.mkdirs()
        val dest = File(workDir, "${job.id}-${safeName(job.fileName)}")
        val offer = LanOfferFile(offerFileId, job.fileName, job.sizeBytes, job.sha256)
        engine.download(offerId, offer, dest) { done, _ ->
            setState(job.id, progress = done) { it.copy(bytesDone = done) }
        }
        // Only a file whose SHA-256 matched reaches this point.
        val savedAs = try {
            publish(dest, job)
        } finally {
            dest.delete()
        }
        setState(job.id) { it.copy(state = LanJobState.COMPLETED, bytesDone = job.sizeBytes, savedAs = savedAs, message = "Verified and saved") }
    }

    private fun safeName(raw: String): String =
        raw.map { if (it == '/' || it == '\\' || it.isISOControl()) '_' else it }.joinToString("").take(120).ifEmpty { "file" }

    private fun setState(jobId: String, progress: Long? = null, transform: (LanJob) -> LanJob) {
        synchronized(lock) {
            val old = jobs[jobId] ?: return
            val updated = transform(old).copy(updatedAt = now())
            jobs[jobId] = updated
            if (progress != null) sampleSpeed(jobId, progress)
            persistLocked()
        }
    }

    private fun sampleSpeed(jobId: String, bytes: Long) {
        val t = now()
        val previous = speedSamples[jobId]
        speedSamples[jobId] = t to bytes
        if (previous != null && t > previous.first) {
            val instant = (bytes - previous.second) * 1000L / (t - previous.first)
            val smoothed = (_speeds.value[jobId] ?: instant).let { (it * 3 + instant) / 4 }
            _speeds.value = _speeds.value + (jobId to maxOf(0L, smoothed))
        }
    }

    private fun persistLocked() {
        val snapshot = jobs.values.toList()
        store.save(snapshot)
        _jobs.value = snapshot.sortedByDescending { it.updatedAt }
        // Drop speeds of jobs that are no longer running.
        val active = snapshot.filter { it.state == LanJobState.ACTIVE }.map { it.id }.toSet()
        _speeds.value = _speeds.value.filterKeys { it in active }
    }

    private fun removePartial(jobId: String) {
        workDir.listFiles()?.filter { it.name.startsWith("$jobId-") }?.forEach { it.delete() }
    }
}
