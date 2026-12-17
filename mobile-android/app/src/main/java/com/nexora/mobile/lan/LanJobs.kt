package com.nexora.mobile.lan

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException

/** Which way a job moves bytes, from this phone's point of view. */
@Serializable
enum class LanDirection { SEND, RECEIVE }

/**
 * Lifecycle of one file moved over the LAN.
 * - QUEUED: waiting for the worker.
 * - WAITING_APPROVAL: the laptop has the request; its user has not answered yet.
 * - ACTIVE: bytes are moving.
 * - PAUSED: the user paused it. INTERRUPTED: the app stopped while it was running (a crash, a reboot, or the
 *   system ending the service). Both resume from what the laptop or this phone already holds.
 * - COMPLETED is set only after the laptop has verified the upload, or this phone has verified the download.
 */
@Serializable
enum class LanJobState { QUEUED, WAITING_APPROVAL, ACTIVE, PAUSED, INTERRUPTED, COMPLETED, FAILED, CANCELLED;

    val isFinished: Boolean get() = this == COMPLETED || this == FAILED || this == CANCELLED
    val isResumable: Boolean get() = this == PAUSED || this == INTERRUPTED || this == FAILED
}

/** One file to send or receive. Holds no secrets: the device token lives in [LanLaptopRegistry]. */
@Serializable
data class LanJob(
    val id: String,
    val direction: LanDirection,
    val laptopId: String,
    val laptopName: String,
    val fileName: String,
    val sizeBytes: Long,
    val sha256: String,
    val mimeType: String,
    /** SEND: the content URI or file path that holds the bytes. */
    val sourceRef: String? = null,
    /** SEND: the laptop's transfer id and file id, kept so a resume reuses the same request. */
    val transferId: String? = null,
    val fileId: String? = null,
    /** RECEIVE: the laptop's offer and file id. */
    val offerId: String? = null,
    val offerFileId: String? = null,
    val bytesDone: Long = 0L,
    val state: LanJobState = LanJobState.QUEUED,
    val message: String = "",
    val updatedAt: Long = 0L,
    /** RECEIVE: where the verified file was saved, for display. */
    val savedAs: String? = null,
)

/**
 * Job history on disk. Written atomically (temp file, then rename) so a crash mid-write cannot corrupt the
 * list. Finished jobs are capped so the file stays small.
 */
class LanJobStore(private val file: File, private val maxFinished: Int = 200) {
    private val json = Json { ignoreUnknownKeys = true; prettyPrint = false }

    @Synchronized
    fun load(): List<LanJob> {
        if (!file.exists()) return emptyList()
        return try {
            json.decodeFromString(ListSerializer(LanJob.serializer()), file.readText())
        } catch (e: Exception) {
            // A corrupt file must not stop the app. Keep it aside for inspection and start empty.
            val broken = File(file.parentFile, file.name + ".corrupt")
            file.renameTo(broken)
            emptyList()
        }
    }

    @Synchronized
    fun save(jobs: List<LanJob>) {
        val kept = jobs.sortedByDescending { it.updatedAt }.let { sorted ->
            val active = sorted.filter { !it.state.isFinished }
            val finished = sorted.filter { it.state.isFinished }.take(maxFinished)
            (active + finished)
        }
        file.parentFile?.mkdirs()
        val temp = File(file.parentFile, file.name + ".tmp")
        temp.writeText(json.encodeToString(ListSerializer(LanJob.serializer()), kept))
        if (!temp.renameTo(file)) {
            // Windows refuses to rename over an existing file; Android does not, but keep both paths working.
            file.delete()
            if (!temp.renameTo(file)) throw IOException("could not save LAN job history")
        }
    }
}

/** Marks work that was running when the process died. Nothing is running at startup, so none of it can be active. */
fun markInterrupted(jobs: List<LanJob>, now: Long): List<LanJob> = jobs.map {
    when (it.state) {
        LanJobState.ACTIVE, LanJobState.WAITING_APPROVAL, LanJobState.QUEUED ->
            it.copy(state = LanJobState.INTERRUPTED, message = "Interrupted. Resume to continue.", updatedAt = now)
        else -> it
    }
}
