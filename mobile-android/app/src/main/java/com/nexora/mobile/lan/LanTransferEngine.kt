package com.nexora.mobile.lan

import kotlinx.coroutines.delay
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.security.MessageDigest

/**
 * Resumable transfers over the LAN protocol.
 *
 * Uploads start from the offset the laptop reports, send 8 MiB chunks, and on an offset conflict jump to
 * the offset the laptop returned. Network failures back off and retry. Downloads resume from the length of
 * the partial file, and a file is renamed into place only after its SHA-256 matches the offer.
 */
class LanTransferEngine(
    private val client: LanClient,
    private val cred: LanCredential,
    private val maxFailures: Int = 8,
    private val retryDelayMillis: Long = 1_000L,
) {

    /** Uploads [file]. Returns once the laptop has stored and verified it. */
    suspend fun upload(file: File, name: String, sha256: String, onProgress: (Long, Long) -> Unit = { _, _ -> }) {
        val size = file.length()
        require(size in 1..LanProtocol.MAX_FILE_BYTES) { "file size out of range" }
        val transfer = client.createTransfer(cred, listOf(LanFileSpec(name, size, sha256)))
        val fileId = transfer.fileIds.single()

        RandomAccessFile(file, "r").use { raf ->
            var offset = client.offset(cred, transfer.transferId, fileId)
            var failures = 0
            var complete = false
            while (!complete) {
                if (offset >= size) throw IOException("laptop has every byte but did not confirm the file")
                val end = minOf(size, offset + LanProtocol.CHUNK_BYTES)
                val bytes = ByteArray((end - offset).toInt())
                raf.seek(offset)
                raf.readFully(bytes)
                try {
                    val result = client.putChunk(cred, transfer.transferId, fileId, offset, bytes)
                    offset = result.bytesReceived
                    complete = result.complete
                    failures = 0
                    onProgress(offset, size)
                } catch (e: LanHttpException) {
                    when {
                        e.status == 409 && e.bytesReceived != null -> {
                            // The laptop is ahead or behind us. Its count is authoritative.
                            offset = e.bytesReceived
                            failures = 0
                        }
                        e.status == 422 -> throw IOException("checksum mismatch: the laptop discarded the file", e)
                        e.status == 401 || e.status == 404 || e.status == 400 -> throw e
                        else -> failures = backOff(failures)
                    }
                } catch (e: IOException) {
                    failures = backOff(failures)
                }
            }
        }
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
        val part = File(dest.parentFile, dest.name + ".part")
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
            throw IOException("checksum mismatch: downloaded file discarded")
        }
        // claimUnique created an empty placeholder, so a rename would fail on Windows. Copy over it instead.
        val target = claimUnique(dest)
        part.copyTo(target, overwrite = true)
        part.delete()
        return target
    }

    private suspend fun backOff(failures: Int): Int {
        val next = failures + 1
        if (next > maxFailures) throw IOException("giving up after $maxFailures attempts; transfer can be resumed later")
        delay(retryDelayMillis * next)
        return next
    }

    companion object {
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
