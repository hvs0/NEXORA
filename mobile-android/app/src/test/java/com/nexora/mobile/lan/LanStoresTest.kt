package com.nexora.mobile.lan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LanStoresTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun job(id: String, state: LanJobState, updated: Long) = LanJob(
        id = id, direction = LanDirection.SEND, laptopId = "desktop0123456789", laptopName = "PC",
        fileName = "$id.bin", sizeBytes = 10, sha256 = "a".repeat(64), mimeType = "application/octet-stream",
        state = state, updatedAt = updated,
    )

    @Test
    fun jobHistorySurvivesARoundTrip() {
        val store = LanJobStore(tmp.root.resolve("jobs.json"))
        store.save(listOf(job("a", LanJobState.COMPLETED, 2), job("b", LanJobState.PAUSED, 1)))
        val loaded = LanJobStore(tmp.root.resolve("jobs.json")).load()
        assertEquals(setOf("a", "b"), loaded.map { it.id }.toSet())
        assertEquals(LanJobState.PAUSED, loaded.first { it.id == "b" }.state)
    }

    @Test
    fun finishedHistoryIsCappedButActiveJobsAreNeverDropped() {
        val store = LanJobStore(tmp.root.resolve("jobs.json"), maxFinished = 2)
        val jobs = (1..5).map { job("done$it", LanJobState.COMPLETED, it.toLong()) } +
            job("active", LanJobState.PAUSED, 0)
        store.save(jobs)
        val ids = LanJobStore(tmp.root.resolve("jobs.json")).load().map { it.id }.toSet()
        assertTrue("the paused job is kept", "active" in ids)
        assertEquals("only the two newest finished jobs remain", setOf("done5", "done4", "active"), ids)
    }

    @Test
    fun corruptHistoryIsSetAsideAndTheAppStartsEmpty() {
        val file = tmp.root.resolve("jobs.json")
        file.writeText("{not json")
        assertTrue(LanJobStore(file).load().isEmpty())
        assertTrue(tmp.root.resolve("jobs.json.corrupt").exists())
    }

    @Test
    fun onlyInFlightWorkIsMarkedInterrupted() {
        val marked = markInterrupted(
            listOf(
                job("q", LanJobState.QUEUED, 1),
                job("w", LanJobState.WAITING_APPROVAL, 1),
                job("a", LanJobState.ACTIVE, 1),
                job("p", LanJobState.PAUSED, 1),
                job("c", LanJobState.COMPLETED, 1),
            ),
            now = 9,
        ).associate { it.id to it.state }
        assertEquals(LanJobState.INTERRUPTED, marked["q"])
        assertEquals(LanJobState.INTERRUPTED, marked["w"])
        assertEquals(LanJobState.INTERRUPTED, marked["a"])
        assertEquals(LanJobState.PAUSED, marked["p"])
        assertEquals(LanJobState.COMPLETED, marked["c"])
    }

    @Test
    fun phoneIdIsStableAndForgettingALaptopKeepsTheOthers() {
        var text: String? = null
        val registry = LanLaptopRegistry(read = { text }, write = { text = it })
        val id = registry.phoneDeviceId { "phone-abc-0001" }
        assertEquals("phone-abc-0001", registry.phoneDeviceId { "different" })
        assertEquals(id, registry.phoneDeviceId { "unused" })

        registry.save(LanLaptop("laptop-one-0001", "One", "a".repeat(64), "tok1", pairedAt = 1))
        registry.save(LanLaptop("laptop-two-0002", "Two", "b".repeat(64), "tok2", pairedAt = 2))
        assertEquals(2, registry.laptops().size)
        registry.forget("laptop-one-0001")
        assertNull(registry.laptop("laptop-one-0001"))
        assertEquals("tok2", registry.laptop("laptop-two-0002")!!.token)
    }

    @Test
    fun credentialPresentedToALaptopCarriesThePhoneIdAndNeverPrintsTheToken() {
        var text: String? = null
        val registry = LanLaptopRegistry(read = { text }, write = { text = it })
        registry.phoneDeviceId { "phone-abc-0001" }
        val laptop = LanLaptop("laptop-one-0001", "One", "a".repeat(64), "secret-token-value", pairedAt = 1)
        registry.save(laptop)
        val cred = registry.credentialFor(laptop)
        assertEquals("Device phone-abc-0001:secret-token-value", cred.authorization())
        assertFalse(laptop.toString().contains("secret-token-value"))
    }
}
