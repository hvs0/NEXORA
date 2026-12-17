package com.nexora.mobile.transfer

import java.io.InputStream
import java.security.MessageDigest

/** Streaming SHA-256 helpers. Lowercase hex output, matching the backend's expectations. */
object Sha256 {
    private const val BUFFER_BYTES = 64 * 1024

    /** Hashes the whole stream without loading it into memory. Does not close [input]. */
    fun ofStream(input: InputStream): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(BUFFER_BYTES)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            digest.update(buffer, 0, read)
        }
        return digest.digest().toHex()
    }

    fun ofBytes(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).toHex()

    private fun ByteArray.toHex(): String {
        val sb = StringBuilder(size * 2)
        for (b in this) {
            val v = b.toInt() and 0xff
            sb.append(HEX[v ushr 4]).append(HEX[v and 0x0f])
        }
        return sb.toString()
    }

    private const val HEX = "0123456789abcdef"
}
