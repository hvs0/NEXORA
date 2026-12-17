package com.nexora.mobile.transfer

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class Direction { UPLOAD, DOWNLOAD }

enum class JobStatus { QUEUED, HASHING, RUNNING, PAUSED, DONE, FAILED, CANCELLED }

/** UI-facing snapshot of one local transfer job (one upload batch or one file download). */
data class TransferJob(
    val id: String,
    val direction: Direction,
    val title: String,
    val status: JobStatus,
    val doneBytes: Long,
    val totalBytes: Long,
    val bytesPerSecond: Long = 0,
    val message: String? = null,
) {
    val progress: Float
        get() = if (totalBytes <= 0L) 0f else (doneBytes.toFloat() / totalBytes.toFloat()).coerceIn(0f, 1f)

    val isActive: Boolean
        get() = status == JobStatus.QUEUED || status == JobStatus.HASHING || status == JobStatus.RUNNING
}

/** Process-wide job table read by the UI and the foreground service notification. */
object TransferHub {
    private val state = MutableStateFlow<Map<String, TransferJob>>(emptyMap())
    val jobs: StateFlow<Map<String, TransferJob>> = state.asStateFlow()

    fun put(job: TransferJob) {
        state.value = state.value + (job.id to job)
    }

    fun update(id: String, transform: (TransferJob) -> TransferJob) {
        val current = state.value[id] ?: return
        state.value = state.value + (id to transform(current))
    }

    fun remove(id: String) {
        state.value = state.value - id
    }

    fun activeCount(): Int = state.value.values.count { it.isActive }
}

/** One file picked in the document picker, with metadata read from the content provider. */
data class LocalFile(
    val uriString: String,
    val name: String,
    val mimeType: String,
    val sizeBytes: Long,
)

/** A received file to fetch from a COMPLETED session. */
data class DownloadRequest(
    val sessionId: String,
    val fileId: String,
    val name: String,
    val mimeType: String,
    val sizeBytes: Long,
    val sha256: String,
)

/** Tracks bytes-per-second over a sliding window of at least 500 ms. */
class SpeedMeter(private val clock: () -> Long = System::currentTimeMillis) {
    private var lastAt = clock()
    private var lastBytes = 0L
    private var speed = 0L

    fun sample(totalBytes: Long): Long {
        val now = clock()
        val elapsed = now - lastAt
        if (elapsed >= 500) {
            speed = ((totalBytes - lastBytes) * 1000L) / elapsed
            lastAt = now
            lastBytes = totalBytes
        }
        return speed
    }
}
