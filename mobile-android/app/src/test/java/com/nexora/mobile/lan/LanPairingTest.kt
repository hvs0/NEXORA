package com.nexora.mobile.lan

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.Base64

class LanPairingTest {
    private lateinit var server: MockWebServer
    private lateinit var laptop: FakeLaptop

    @Before
    fun setUp() {
        laptop = FakeLaptop()
        server = MockWebServer()
        server.dispatcher = laptop
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun payload(fingerprint: String = laptop.fingerprint): LanPairingPayload {
        val secret = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32) { it.toByte() })
        return LanQrPayload.parse(
            """{"v":1,"app":"nexora-lan","id":"${laptop.laptopId}","name":"${laptop.laptopName}","port":47823,""" +
                """"fp":"$fingerprint","secret":"$secret","addrs":["192.168.1.10","192.168.1.11"]}""",
        )
    }

    /** Every address in the code points at the fake laptop, so the test does not depend on the network. */
    private fun clientFor(address: String, port: Int) =
        LanClient(OkHttpClient(), server.url("/lan/v1").toString(), requireTls = false)

    @Test
    fun pairingCompletesOnlyAfterTheLaptopUserConfirms() = runBlocking {
        laptop.pairingPollsBeforeConfirm = 2
        var waits = 0
        val laptopRecord = LanPairing.pair(payload(), laptop.phoneId, "Test Phone", this@LanPairingTest::clientFor, onWaiting = { waits++ }, pollMillis = 1)
        assertEquals(2, waits)
        assertEquals(laptop.laptopId, laptopRecord.id)
        assertEquals(laptop.laptopName, laptopRecord.name)
        assertEquals(laptop.token, laptopRecord.token)
        assertEquals("192.168.1.10", laptopRecord.lastAddress)
    }

    @Test
    fun pairingFailsWhenTheLaptopUserDeclines() {
        laptop.declinePairing = true
        val e = assertThrows(LanPairingFailed::class.java) {
            runBlocking { LanPairing.pair(payload(), laptop.phoneId, "Test Phone", this@LanPairingTest::clientFor, pollMillis = 1) }
        }
        assertTrue(e.message!!.contains("declined"))
    }

    @Test
    fun pairingRefusesALaptopWhoseIdentityDoesNotMatchTheCode() {
        // The code names a different certificate fingerprint than the laptop actually presents.
        val e = assertThrows(LanPairingFailed::class.java) {
            runBlocking { LanPairing.pair(payload(fingerprint = "cd".repeat(32)), laptop.phoneId, "Test Phone", this@LanPairingTest::clientFor, pollMillis = 1) }
        }
        assertTrue(e.message!!.contains("Could not reach"))
        assertEquals("no pairing request is opened for a laptop that fails the identity check", 0, laptop.pairingRequestsOpened)
    }

    @Test
    fun pairingDoesNotHandOverATokenWithoutConfirmation() = runBlocking {
        laptop.pairingPollsBeforeConfirm = 5
        val seen = mutableListOf<LanPairPoll>()
        val client = clientFor("192.168.1.10", 47823)
        val requestId = client.startPairing(payload(), laptop.phoneId, "Test Phone")
        repeat(3) { seen += client.pollPairing(requestId, laptop.phoneId) }
        assertTrue("no token before the laptop confirms", seen.all { it is LanPairPoll.Waiting })
    }
}
