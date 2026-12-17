package com.nexora.mobile.devicehub

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class DeviceModelTest {
    private fun device(battery: Int? = null, name: String = "Phone", id: String = "d1") = Device(
        id = id, name = name, category = DeviceCategory.SMARTPHONE, connectionType = ConnectionType.LOCAL_NETWORK,
        connectionState = ConnectionState.CONNECTED, batteryPercent = battery,
    )

    @Test
    fun unknownValuesStayNullInsteadOfGuessed() {
        val d = device()
        assertNull(d.manufacturer)
        assertNull(d.model)
        assertNull(d.batteryPercent)
        assertNull(d.lastConnectedAtMillis)
        assertEquals(emptySet<Capability>(), d.capabilities)
    }

    @Test
    fun batteryOutsidePercentageRangeIsRejected() {
        assertThrows(IllegalArgumentException::class.java) { device(battery = -1) }
        assertThrows(IllegalArgumentException::class.java) { device(battery = 101) }
        assertEquals(100, device(battery = 100).batteryPercent)
    }

    @Test
    fun blankIdOrNameIsRejected() {
        assertThrows(IllegalArgumentException::class.java) { device(id = " ") }
        assertThrows(IllegalArgumentException::class.java) { device(name = "") }
    }

    @Test
    fun knownBatteryReadingRejectsOutOfRangeValues() {
        assertEquals(42, (BatteryReading.Known(42)).percent)
        assertThrows(IllegalArgumentException::class.java) { BatteryReading.Known(120) }
    }
}
