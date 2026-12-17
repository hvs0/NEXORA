package com.nexora.mobile.transfer

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayInputStream

class Sha256Test {

    @Test
    fun emptyInputMatchesKnownVector() {
        assertEquals(
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            Sha256.ofStream(ByteArrayInputStream(ByteArray(0))),
        )
    }

    @Test
    fun abcMatchesKnownVector() {
        assertEquals(
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            Sha256.ofStream(ByteArrayInputStream("abc".toByteArray())),
        )
    }

    @Test
    fun streamingHashMatchesOneShotAcrossBufferBoundaries() {
        // 200 000 bytes spans several 64 KiB read buffers, so the streaming loop is exercised.
        val data = ByteArray(200_000) { (it * 31 + 7).toByte() }
        assertEquals(Sha256.ofBytes(data), Sha256.ofStream(ByteArrayInputStream(data)))
    }

    @Test
    fun outputIsLowercaseHexOf64Chars() {
        val hash = Sha256.ofBytes(byteArrayOf(0xFF.toByte(), 0x00, 0x10))
        assertEquals(64, hash.length)
        assertEquals(hash.lowercase(), hash)
    }
}
