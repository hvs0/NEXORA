package com.nexora.mobile.lan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LanTxtTest {
    private val fp = "ab".repeat(32)

    private fun attrs(v: String? = "1", id: String? = "desktop0123456789", name: String? = "Raunak PC", fp: String? = this.fp) =
        buildMap<String, ByteArray?> {
            v?.let { put("v", it.toByteArray()) }
            id?.let { put("id", it.toByteArray()) }
            name?.let { put("name", it.toByteArray()) }
            fp?.let { put("fp", it.toByteArray()) }
        }

    @Test
    fun validRecordBecomesACandidate() {
        val c = LanTxt.parse(attrs(), "192.168.1.20", 47823)
        assertEquals(LanDeviceCandidate("desktop0123456789", "Raunak PC", fp, "192.168.1.20", 47823), c)
    }

    @Test
    fun wrongProtocolVersionIsIgnored() {
        assertNull(LanTxt.parse(attrs(v = "2"), "192.168.1.20", 47823))
    }

    @Test
    fun missingFingerprintIsIgnored() {
        assertNull(LanTxt.parse(attrs(fp = null), "192.168.1.20", 47823))
    }

    @Test
    fun publicHostIsIgnored() {
        assertNull(LanTxt.parse(attrs(), "203.0.113.7", 47823))
    }

    @Test
    fun unresolvedHostIsIgnored() {
        assertNull(LanTxt.parse(attrs(), null, 47823))
    }

    @Test
    fun badPortIsIgnored() {
        assertNull(LanTxt.parse(attrs(), "192.168.1.20", 0))
    }

    @Test
    fun blankNameIsIgnored() {
        assertNull(LanTxt.parse(attrs(name = "   "), "192.168.1.20", 47823))
    }
}
