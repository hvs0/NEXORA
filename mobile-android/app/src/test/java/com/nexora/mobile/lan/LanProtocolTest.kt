package com.nexora.mobile.lan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class LanProtocolTest {

    private val fp = "ab".repeat(32)
    private val secretB64 = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32) { it.toByte() })

    private fun payload(
        app: String = "nexora-lan",
        v: String = "1",
        id: String = "desktop0123456789",
        name: String = "Raunak's PC",
        port: String = "47823",
        fp: String = this.fp,
        secret: String = secretB64,
        addrs: String = "[\"192.168.1.10\"]",
    ) = """{"v":$v,"app":"$app","id":"$id","name":"$name","port":$port,"fp":"$fp","secret":"$secret","addrs":$addrs}"""

    @Test
    fun proofMatchesTheRustImplementationVector() {
        // Same vector as the Rust test `proof_matches_reference_vector` (computed independently with Python hmac).
        val secret = ByteArray(32) { it.toByte() }
        assertEquals(
            "7b11f3e96e5e64b1bc5f05d27a172854621bd7815b3eaebd33d209cfe6560c5d",
            LanProof.compute(secret, "phone-aaaa-0001", "ab".repeat(32)),
        )
    }

    @Test
    fun proofChangesWithDeviceOrCertificate() {
        val secret = ByteArray(32) { 1 }
        val base = LanProof.compute(secret, "phone-aaaa-0001", fp)
        assertFalse(base == LanProof.compute(secret, "phone-bbbb-0002", fp))
        assertFalse(base == LanProof.compute(secret, "phone-aaaa-0001", "cd".repeat(32)))
    }

    @Test
    fun validPayloadParses() {
        val p = LanQrPayload.parse(payload())
        assertEquals("desktop0123456789", p.deviceId)
        assertEquals(47823, p.port)
        assertEquals(fp, p.fingerprint)
        assertEquals(32, p.secret.size)
        assertEquals(listOf("192.168.1.10"), p.addresses)
    }

    @Test
    fun payloadFromAnotherAppIsRejected() {
        assertThrows(InvalidLanPayloadException::class.java) { LanQrPayload.parse(payload(app = "nexora")) }
    }

    @Test
    fun stringVersionIsRejected() {
        assertThrows(InvalidLanPayloadException::class.java) { LanQrPayload.parse(payload(v = "\"1\"")) }
    }

    @Test
    fun uppercaseFingerprintIsRejected() {
        assertThrows(InvalidLanPayloadException::class.java) { LanQrPayload.parse(payload(fp = "AB".repeat(32))) }
    }

    @Test
    fun secretOfWrongLengthIsRejected() {
        val short = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(16))
        assertThrows(InvalidLanPayloadException::class.java) { LanQrPayload.parse(payload(secret = short)) }
    }

    @Test
    fun publicAddressInCodeIsRejected() {
        assertThrows(InvalidLanPayloadException::class.java) {
            LanQrPayload.parse(payload(addrs = "[\"8.8.8.8\"]"))
        }
    }

    @Test
    fun portOutOfRangeIsRejected() {
        assertThrows(InvalidLanPayloadException::class.java) { LanQrPayload.parse(payload(port = "70000")) }
    }

    @Test
    fun garbageIsRejected() {
        assertThrows(InvalidLanPayloadException::class.java) { LanQrPayload.parse("not json") }
        assertThrows(InvalidLanPayloadException::class.java) { LanQrPayload.parse("[]") }
    }

    @Test
    fun serverPairingQrIsNotAcceptedAsLanPairing() {
        val serverQr = """{"v":1,"app":"nexora","token":"${"a".repeat(43)}"}"""
        assertThrows(InvalidLanPayloadException::class.java) { LanQrPayload.parse(serverQr) }
    }

    @Test
    fun privateAddressRanges() {
        assertTrue(LanAddress.isPrivateIpv4("10.1.2.3"))
        assertTrue(LanAddress.isPrivateIpv4("172.16.0.1"))
        assertTrue(LanAddress.isPrivateIpv4("172.31.255.254"))
        assertTrue(LanAddress.isPrivateIpv4("192.168.0.100"))
        assertTrue(LanAddress.isPrivateIpv4("169.254.10.10"))
        assertFalse(LanAddress.isPrivateIpv4("172.32.0.1"))
        assertFalse(LanAddress.isPrivateIpv4("8.8.8.8"))
        assertFalse(LanAddress.isPrivateIpv4("example.com"))
        assertFalse(LanAddress.isPrivateIpv4("192.168.1.256"))
    }

    @Test
    fun credentialNeverPrintsItsToken() {
        val cred = LanCredential("phone-aaaa-0001", "super-secret-token")
        assertFalse(cred.toString().contains("super-secret-token"))
        assertEquals("Device phone-aaaa-0001:super-secret-token", cred.authorization())
    }

    @Test
    fun payloadToStringHidesSecret() {
        val p = LanQrPayload.parse(payload())
        assertFalse(p.toString().contains(secretB64))
    }
}
