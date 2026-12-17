package com.nexora.mobile.transfer

/**
 * Pure offset arithmetic for resumable chunked uploads. The server accepts a chunk only at its
 * exact byte count, so the client must always continue from the offset the server reports.
 */
object ChunkPlanner {
    /** Hard cap enforced by the backend (MAX_CHUNK_BYTES). */
    const val MAX_CHUNK_BYTES: Int = 8 * 1024 * 1024

    data class Chunk(val offset: Long, val length: Int) {
        val end: Long get() = offset + length
    }

    /**
     * The next chunk to send starting at [offset] for a file of [totalSize] bytes, or null when
     * the file is complete.
     */
    fun nextChunk(totalSize: Long, offset: Long, maxChunk: Int = MAX_CHUNK_BYTES): Chunk? {
        require(maxChunk in 1..MAX_CHUNK_BYTES) { "maxChunk must be 1..$MAX_CHUNK_BYTES" }
        require(totalSize >= 0) { "totalSize must not be negative" }
        require(offset in 0..totalSize) { "offset $offset outside 0..$totalSize" }
        if (offset == totalSize) return null
        val remaining = totalSize - offset
        val length = if (remaining < maxChunk) remaining.toInt() else maxChunk
        return Chunk(offset, length)
    }

    /**
     * Validates the offset the server reports (from GET .../offset or a chunk response) and returns
     * it as the position to resume from. Rejects offsets the local file cannot satisfy.
     */
    fun resumeOffset(serverBytesReceived: Long, totalSize: Long): Long {
        require(serverBytesReceived in 0..totalSize) {
            "server offset $serverBytesReceived is outside 0..$totalSize"
        }
        return serverBytesReceived
    }

    /** All chunks for a file, in order. Used by tests and for progress planning. */
    fun planAll(totalSize: Long, fromOffset: Long = 0, maxChunk: Int = MAX_CHUNK_BYTES): List<Chunk> {
        val out = ArrayList<Chunk>()
        var offset = fromOffset
        while (true) {
            val chunk = nextChunk(totalSize, offset, maxChunk) ?: break
            out += chunk
            offset = chunk.end
        }
        return out
    }
}
