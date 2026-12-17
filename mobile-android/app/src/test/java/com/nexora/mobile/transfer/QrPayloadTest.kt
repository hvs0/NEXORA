package com.nexora.mobile.transfer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class QrPayloadTest {

    private val token = "abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-" // 44 chars, valid alphabet

    @Test
    fun parsesValidPayload() {
        assertEquals(token, QrPayload.parseToken("""{"v":1,"app":"nexora","token":"$token"}"""))
    }

    @Test
    fun toleratesSurroundingWhitespace() {
        assertEquals(token, QrPayload.parseToken("  {\"v\":1,\"app\":\"nexora\",\"token\":\"$token\"}\n"))
    }

    @Test
    fun ignoresUnknownExtraFields() {
        assertEquals(token, QrPayload.parseToken("""{"v":1,"app":"nexora","token":"$token","extra":true}"""))
    }

    @Test
    fun rejectsOtherVersion() {
        assertThrows(InvalidPairingPayloadException::class.java) {
            QrPayload.parseToken("""{"v":2,"app":"nexora","token":"$token"}""")
        }
    }

    @Test
    fun rejectsVersionThatIsAString() {
        assertThrows(InvalidPairingPayloadException::class.java) {
            QrPayload.parseToken("""{"v":"1","app":"nexora","token":"$token"}""")
        }
    }

    @Test
    fun rejectsMissingVersion() {
        assertThrows(InvalidPairingPayloadException::class.java) {
            QrPayload.parseToken("""{"app":"nexora","token":"$token"}""")
        }
    }

    @Test
    fun rejectsOtherApp() {
        assertThrows(InvalidPairingPayloadException::class.java) {
            QrPayload.parseToken("""{"v":1,"app":"other","token":"$token"}""")
        }
    }

    @Test
    fun rejectsTokenWithBadCharacters() {
        assertThrows(InvalidPairingPayloadException::class.java) {
            QrPayload.parseToken("""{"v":1,"app":"nexora","token":"has spaces and symbols !!!!!!!!!!"}""")
        }
    }

    @Test
    fun rejectsTooShortToken() {
        assertThrows(InvalidPairingPayloadException::class.java) {
            QrPayload.parseToken("""{"v":1,"app":"nexora","token":"short"}""")
        }
    }

    @Test
    fun rejectsNonStringToken() {
        assertThrows(InvalidPairingPayloadException::class.java) {
            QrPayload.parseToken("""{"v":1,"app":"nexora","token":12345}""")
        }
    }

    @Test
    fun rejectsPlainTextAndUrls() {
        assertThrows(InvalidPairingPayloadException::class.java) { QrPayload.parseToken("https://example.com/pair?t=$token") }
        assertThrows(InvalidPairingPayloadException::class.java) { QrPayload.parseToken(token) }
    }

    @Test
    fun rejectsJsonArray() {
        assertThrows(InvalidPairingPayloadException::class.java) { QrPayload.parseToken("[1,2,3]") }
    }

    @Test
    fun rejectsEmptyString() {
        assertThrows(InvalidPairingPayloadException::class.java) { QrPayload.parseToken("") }
    }
}
