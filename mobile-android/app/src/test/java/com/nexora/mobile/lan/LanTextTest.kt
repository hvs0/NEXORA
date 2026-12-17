package com.nexora.mobile.lan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LanTextTest {
    private fun job(state: LanJobState, done: Long, size: Long, dir: LanDirection = LanDirection.SEND) = LanJob(
        id = "j", direction = dir, laptopId = "desktop0123456789", laptopName = "PC", fileName = "a.bin",
        sizeBytes = size, sha256 = "a".repeat(64), mimeType = "application/octet-stream", bytesDone = done, state = state,
    )

    @Test
    fun completedIsOneHundredPercentOnlyWhenTheStateSaysSo() {
        assertEquals(100, LanText.percent(job(LanJobState.COMPLETED, 0, 10)))
        assertEquals(50, LanText.percent(job(LanJobState.ACTIVE, 5, 10)))
        assertEquals(0, LanText.percent(job(LanJobState.ACTIVE, 0, 0)))
    }

    @Test
    fun labelsSayWhatIsReallyHappening() {
        assertEquals("Sending", LanText.stateLabel(job(LanJobState.ACTIVE, 1, 10)))
        assertEquals("Receiving", LanText.stateLabel(job(LanJobState.ACTIVE, 1, 10, LanDirection.RECEIVE)))
        assertEquals("Done and verified", LanText.stateLabel(job(LanJobState.COMPLETED, 10, 10)))
        assertEquals("Waiting for the laptop to accept", LanText.stateLabel(job(LanJobState.WAITING_APPROVAL, 0, 10)))
    }

    @Test
    fun remainingTimeNeedsASpeedAndRoundsUp() {
        assertEquals(0L, LanText.remainingSeconds(0, 100))
        assertNull(LanText.remainingSeconds(100, 0))
        assertEquals(10L, LanText.remainingSeconds(1000, 100))
        assertEquals(11L, LanText.remainingSeconds(1001, 100))
    }

    @Test
    fun remainingTextOnlyForActiveJobs() {
        assertNull(LanText.remainingText(job(LanJobState.PAUSED, 1, 10), 5))
        assertEquals("Estimating time left…", LanText.remainingText(job(LanJobState.ACTIVE, 1, 10), 0))
        assertEquals("About 2 min left", LanText.remainingText(job(LanJobState.ACTIVE, 0, 120 * 1000), 1000))
    }

    @Test
    fun speedAndSizesAreReadable() {
        assertEquals("512 B/s", LanText.speedText(512))
        assertEquals("250 KB/s", LanText.speedText(250_000))
        assertEquals("2.5 MB/s", LanText.speedText(2_500_000))
        assertEquals("1.5 KB", LanText.human(1536))
    }

    @Test
    fun pauseAndCancelFollowTheState() {
        assertEquals(true, LanText.canPause(job(LanJobState.ACTIVE, 1, 10)))
        assertEquals(false, LanText.canPause(job(LanJobState.PAUSED, 1, 10)))
        assertEquals(false, LanText.canCancel(job(LanJobState.COMPLETED, 10, 10)))
        assertEquals(true, LanText.canCancel(job(LanJobState.INTERRUPTED, 1, 10)))
    }

    @Test
    fun fingerprintIsGroupedForReading() {
        assertEquals("ABCD EF01 2345 6789", LanText.shortFingerprint("abcdef0123456789" + "f".repeat(48)))
    }
}
