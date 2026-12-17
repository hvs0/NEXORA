package com.nexora.mobile.lan

import kotlinx.coroutines.delay
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest

/** The laptop user declined the transfer, or it expired without an answer. */
class LanTransferDeclined(message: String) : IOException(message)

/** A file did not match its SHA-256. The bytes are discarded and the job cannot succeed as it stands. */
class LanChecksumMismatch(message: String) : IOException(message)

/** The transfer was cancelled on the laptop. */
class LanTransferCancelled(message: String) : IOException(message)

/**
 * Resumable transfers over the LAN protocol.
 *
 * Uploads wait for the laptop user to approve, then send 8 MiB chunks from the offset the laptop reports.
 * A transfer is complete only when the laptop has stored every byte and verified its SHA-256; the phone
 * never treats a sent chunk as success on its own. Downloads resume from the length of the partial file,
 * and a file is published only after its SHA-256 matches the offer.
 */
class LanTransferEngine(
    private val client: LanClient,
    private val cred: LanCredential,
    private val maxFailures: Int = 8,
    private val retryDelayMillis: Long = 1_000L,
    private val approvalPollMillis: Long = 2_000L,
    private val approvalTimeoutMillis: Long = 300_000L,
) {

    /** Step 1 of an upload: records the request on the laptop. Nothing is accepted until it is approved. */
    suspend fun createUpload(name: String, size: Long, sha256: String): LanTransfer {
        require(size in 1..LanProtocol.MAX_FILE_BYTES) { "file size out of range" }
        return client.createTransfer(cred, listOf(LanFileSpec(name, size, sha256)))
    }

    /**
     * Step 2: waits until the laptop user accepts. Throws [LanTransferDeclined] or [LanTransferCancelled]
     * when the laptop says no, and [IOException] if no answer arrives within the approval window.
     */
    suspend fun awaitApproval(transferId: String, onWaiting: () -> Unit = {}) {
        var waited = 0L
        while (true) {
            val status = try {
                client.transferStatus(cred, transferId)
            } catch (e: LanHttpException) {
                if (e.status == 404) throw LanTransferCancelled("the laptop no longer knows this transfer")
                throw e
            } catch (e: IOException) {
                null // network blip: keep waiting, the approval window still applies
            }
            when (status) {
                LanTransferStatus.ACTIVE, LanTransferStatus.COMPLETED -> return
                LanTransferStatus.DECLINED -> throw LanTransferDeclined("the laptop declined this transfer")
                LanTransferStatus.CANCELLED -> throw LanTransferCancelled("the transfer was cancelled on the laptop")
                LanTransferStatus.UNKNOWN -> throw IOException("unexpected status from the laptop")
                LanTransferStatus.AWAITING_APPROVAL, null -> onWaiting()
            }
            if (waited >= approvalTimeoutMillis) throw LanTransferDeclined("no answer from the laptop; the request expired")
            delay(approvalPollMillis)
            waited += approvalPollMillis
        }
    }

    /**
     * Step 3: sends from the laptop's offset to the end. Returns when the laptop reports the file stored and
     * verified. Interrupted sends throw; the caller can call this again with the same ids to resume.
     */
    suspend fun uploadFrom(
        transferId: String,
        fileId: String,
        source: LanSource,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
    ) {
        val size = source.size
        var offset = retrying { client.offset(cred, transferId, fileId) }
        onProgress(offset, size)
        var failures = 0
        // The laptop reports the full length only after it verified and saved the file.
        if (offset >= size) return
        while (true) {
            val end = minOf(size, offset + LanProtocol.CHUNK_BYTES)
            val bytes = source.readAt(offset, (end - offset).toInt())
            try {
                val result = client.putChunk(cred, transferId, fileId, offset, bytes)
                offset = result.bytesReceived
                failures = 0
                onProgress(offset, size)
                if (result.complete) return
            } catch (e: LanHttpException) {
                when {
                    e.status == 409 && e.bytesReceived != null -> {
                        // The laptop's count is authoritative: resume from there.
                        offset = e.bytesReceived
                        failures = 0
                    }
                    e.code == "checksum_mismatch" -> throw LanChecksumMismatch("The laptop found a checksum mismatch and discarded the file.")
                    e.code == "awaiting_approval" -> throw LanTransferDeclined("the laptop has not approved this transfer")
                    e.code == "transfer_declined" -> throw LanTransferDeclined("the laptop declined this transfer")
                    e.status == 401 || e.status == 404 || e.status == 400 -> throw e
                    else -> failures = backOff(failures)
                }
            } catch (e: IOException) {
                failures = backOff(failures)
            }
            if (offset >= size) {
                // Every byte is on the laptop but the last reply was lost; ask it for the verified state.
                val now = retrying { client.offset(cred, transferId, fileId) }
                if (now >= size) return
                offset = now
            }
        }
    }

    /** Convenience: create, wait for approval, upload. Used by tests and simple callers. */
    suspend fun upload(file: File, name: String, sha256: String, onProgress: (Long, Long) -> Unit = { _, _ -> }) {
        val transfer = createUpload(name, file.length(), sha256)
        awaitApproval(transfer.transferId)
        FileLanSource(file).use { uploadFrom(transfer.transferId, transfer.fileIds.single(), it, onProgress) }
    }

    /**
     * Downloads one offered file into [dest]. Resumes from a partial file if one exists. Returns the final file.
     * The file only appears under [dest] after its SHA-256 matches [offer].
     */
    suspend fun download(
        offerId: String,
        offer: LanOfferFile,
        dest: File,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
    ): File {
        val part = partFile(dest)
        var failures = 0
        while (true) {
            var have = if (part.exists()) part.length() else 0L
            if (have > offer.size) {
                part.delete()
                have = 0L
            }
            if (have == offer.size) break
            try {
                FileOutputStream(part, true).use { out -> client.download(cred, offerId, offer.fileId, have, out) }
                failures = 0
                onProgress(part.length(), offer.size)
            } catch (e: LanHttpException) {
                when (e.status) {
                    401, 404 -> throw e
                    416 -> part.delete() // our partial is longer than the file: start again
                    else -> failures = backOff(failures)
                }
            } catch (e: IOException) {
                failures = backOff(failures)
            }
        }

        if (sha256Of(part) != offer.sha256) {
            part.delete()
            throw LanChecksumMismatch("The download did not match its checksum and was discarded.")
        }
        // claimUnique created an empty placeholder, so a rename would fail on Windows. Copy over it instead.
        val target = claimUnique(dest)
        part.copyTo(target, overwrite = true)
        part.delete()
        return target
    }

    /** Retries a read that fails transiently (network error or laptop 5xx). Other refusals are final. */
    private suspend fun <T> retrying(block: suspend () -> T): T {
        var failures = 0
        while (true) {
            try {
                return block()
            } catch (e: LanHttpException) {
                if (e.status !in 500..599) throw e
                failures = backOff(failures)
            } catch (e: IOException) {
                failures = backOff(failures)
            }
        }
    }

    private suspend fun backOff(failures: Int): Int {
        val next = failures + 1
        if (next > maxFailures) throw IOException("giving up after $maxFailures attempts; transfer can be resumed later")
        delay(retryDelayMillis * next)
        return next
    }

    companion object {
        /** Where a download is kept until its checksum matches. */
        fun partFile(dest: File): File = File(dest.parentFile, dest.name + ".part")

        /** Streaming SHA-256 of a file, lower-case hex. */
        fun sha256Of(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buffer = ByteArray(1024 * 1024)
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    digest.update(buffer, 0, n)
                }
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }

        /** SHA-256 of a [LanSource], read in pieces. Used before an upload starts. */
        fun sha256Of(source: LanSource): String {
            val digest = MessageDigest.getInstance("SHA-256")
            var offset = 0L
            while (offset < source.size) {
                val n = minOf(1024L * 1024L, source.size - offset).toInt()
                digest.update(source.readAt(offset, n))
                offset += n
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }

        /** Picks a name no existing file uses: `name.ext`, `name (1).ext`, … Creates the file to claim it. */
        fun claimUnique(dest: File): File {
            var candidate = dest
            var n = 0
            while (!candidate.createNewFile()) {
                n++
                val stem = dest.nameWithoutExtension
                val ext = dest.extension
                candidate = File(dest.parentFile, if (ext.isEmpty()) "$stem ($n)" else "$stem ($n).$ext")
            }
            return candidate
        }
    }
}
