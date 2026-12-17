package com.nexora.mobile.transfer

import com.nexora.mobile.transfer.ChunkPlanner.Chunk
import com.nexora.mobile.transfer.ChunkPlanner.MAX_CHUNK_BYTES
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class ChunkPlannerTest {

    private val eightMiB = 8L * 1024 * 1024

    @Test
    fun maxChunkIsEightMebibytes() {
        assertEquals(8 * 1024 * 1024, MAX_CHUNK_BYTES)
    }

    @Test
    fun emptyFileHasNoChunks() {
        assertNull(ChunkPlanner.nextChunk(totalSize = 0, offset = 0))
        assertEquals(emptyList<Chunk>(), ChunkPlanner.planAll(0))
    }

    @Test
    fun smallFileIsOneChunk() {
        assertEquals(Chunk(0, 1), ChunkPlanner.nextChunk(totalSize = 1, offset = 0))
    }

    @Test
    fun exactMultipleOfMaxProducesFullChunksOnly() {
        val chunks = ChunkPlanner.planAll(eightMiB * 3)
        assertEquals(3, chunks.size)
        assertEquals(listOf(0L, eightMiB, eightMiB * 2), chunks.map { it.offset })
        assertEquals(listOf(MAX_CHUNK_BYTES, MAX_CHUNK_BYTES, MAX_CHUNK_BYTES), chunks.map { it.length })
    }

    @Test
    fun trailingRemainderIsSmallerLastChunk() {
        val chunks = ChunkPlanner.planAll(eightMiB + 5)
        assertEquals(listOf(Chunk(0, MAX_CHUNK_BYTES), Chunk(eightMiB, 5)), chunks)
    }

    @Test
    fun chunksCoverWholeFileWithoutGapsOrOverlap() {
        val total = 25_000_123L
        val chunks = ChunkPlanner.planAll(total)
        var expectedOffset = 0L
        for (c in chunks) {
            assertEquals(expectedOffset, c.offset)
            assertEquals(true, c.length in 1..MAX_CHUNK_BYTES)
            expectedOffset = c.end
        }
        assertEquals(total, expectedOffset)
    }

    @Test
    fun resumeFromServerOffsetSkipsAlreadyReceivedBytes() {
        // Server says 10 MiB received of a 20 MiB file: remaining chunks start at 10 MiB.
        val resume = ChunkPlanner.resumeOffset(serverBytesReceived = 10L * 1024 * 1024, totalSize = 20L * 1024 * 1024)
        val chunks = ChunkPlanner.planAll(totalSize = 20L * 1024 * 1024, fromOffset = resume)
        assertEquals(listOf(10L * 1024 * 1024, 18L * 1024 * 1024), chunks.map { it.offset })
        assertEquals(10L * 1024 * 1024, chunks.sumOf { it.length.toLong() })
    }

    @Test
    fun resumeAtEndMeansNothingLeftToSend() {
        val total = 4096L
        assertNull(ChunkPlanner.nextChunk(total, ChunkPlanner.resumeOffset(total, total)))
    }

    @Test
    fun serverOffsetBeyondFileIsRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            ChunkPlanner.resumeOffset(serverBytesReceived = 101, totalSize = 100)
        }
    }

    @Test
    fun negativeOffsetIsRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            ChunkPlanner.resumeOffset(serverBytesReceived = -1, totalSize = 100)
        }
    }

    @Test
    fun chunkLargerThanBackendCapIsRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            ChunkPlanner.nextChunk(totalSize = 100, offset = 0, maxChunk = MAX_CHUNK_BYTES + 1)
        }
    }

    @Test
    fun offsetPastEndIsRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            ChunkPlanner.nextChunk(totalSize = 10, offset = 11)
        }
    }
}
