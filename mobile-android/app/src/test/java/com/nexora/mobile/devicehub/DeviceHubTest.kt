package com.nexora.mobile.devicehub

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test

/** A test double that behaves like a real adapter contract requires: it reports only what it is told to. */
private class FakeAdapter(
    override val adapterId: String,
    override val categories: Set<DeviceCategory> = setOf(DeviceCategory.SMARTPHONE),
    var discoverResult: AdapterResult = AdapterResult.Devices(emptyList()),
    var throwOnDiscover: Boolean = false,
    var batteryResult: BatteryReading = BatteryReading.NotExposed("not exposed in test"),
) : DeviceAdapter {
    var connectCalls = 0

    override suspend fun discover(): AdapterResult {
        if (throwOnDiscover) throw IllegalStateException("radio exploded")
        return discoverResult
    }

    override suspend fun connect(deviceId: String): AdapterResult {
        connectCalls++
        return AdapterResult.Unavailable(UnavailableReason.DEVICE_NOT_FOUND, "no $deviceId")
    }

    override suspend fun disconnect(deviceId: String): AdapterResult = AdapterResult.Disconnected(deviceId)

    override suspend fun battery(deviceId: String): BatteryReading = batteryResult
}

private fun phone(id: String, state: ConnectionState = ConnectionState.CONNECTED) = Device(
    id = id, name = "Phone $id", category = DeviceCategory.SMARTPHONE,
    connectionType = ConnectionType.LOCAL_NETWORK, connectionState = state,
)

class DeviceHubTest {

    @Test
    fun adapterIdsMustBeUnique() {
        assertThrows(IllegalArgumentException::class.java) {
            DeviceHub(listOf(FakeAdapter("a"), FakeAdapter("a")))
        }
    }

    @Test
    fun adapterMustDeclareACategory() {
        assertThrows(IllegalArgumentException::class.java) {
            DeviceHub(listOf(FakeAdapter("a", categories = emptySet())))
        }
    }

    @Test
    fun emptyHubReportsNoDevicesAndInventsNone() = runBlocking {
        val hub = DeviceHub(emptyList())
        assertEquals(emptyList<Device>(), hub.devices())
        assertEquals(emptyMap<String, AdapterResult>(), hub.discoverAll())
    }

    @Test
    fun discoveredDevicesAreRecordedOnlyWhenReported() = runBlocking {
        val adapter = FakeAdapter("bt", discoverResult = AdapterResult.Devices(listOf(phone("p1"))))
        val hub = DeviceHub(listOf(adapter))
        assertEquals(emptyList<Device>(), hub.devices())
        hub.discoverAll()
        assertEquals(listOf("p1"), hub.devices().map { it.id })
    }

    @Test
    fun oneAdapterFailingDoesNotStopTheOthers() = runBlocking {
        val broken = FakeAdapter("broken", throwOnDiscover = true)
        val fine = FakeAdapter("fine", discoverResult = AdapterResult.Devices(listOf(phone("p2"))))
        val results = DeviceHub(listOf(broken, fine)).discoverAll()

        val brokenResult = results.getValue("broken") as AdapterResult.Unavailable
        assertEquals(UnavailableReason.FAILED, brokenResult.reason)
        assertTrue(brokenResult.detail.contains("radio exploded"))
        assertEquals(listOf("p2"), (results.getValue("fine") as AdapterResult.Devices).devices.map { it.id })
    }

    @Test
    fun unavailableReasonIsPassedThroughUnchanged() = runBlocking {
        val denied = FakeAdapter(
            "bt",
            discoverResult = AdapterResult.Unavailable(UnavailableReason.PERMISSION_MISSING, "BLUETOOTH_SCAN not granted"),
        )
        val result = DeviceHub(listOf(denied)).discoverAll().getValue("bt")
        assertEquals(UnavailableReason.PERMISSION_MISSING, (result as AdapterResult.Unavailable).reason)
    }

    @Test
    fun sameDeviceIdFromTwoAdaptersDoesNotCollide() = runBlocking {
        val a = FakeAdapter("a", discoverResult = AdapterResult.Devices(listOf(phone("same"))))
        val b = FakeAdapter("b", discoverResult = AdapterResult.Devices(listOf(phone("same").copy(name = "Other"))))
        val hub = DeviceHub(listOf(a, b))
        hub.discoverAll()
        assertEquals(2, hub.devices().size)
    }

    @Test
    fun connectionToUnknownAdapterIsAnError() {
        val hub = DeviceHub(listOf(FakeAdapter("a")))
        assertThrows(DeviceHubError.UnknownAdapter::class.java) {
            runBlocking { hub.connect("nope", "d") }
        }
    }

    @Test
    fun unavailableConnectDoesNotRecordADevice() = runBlocking {
        val hub = DeviceHub(listOf(FakeAdapter("a")))
        val result = hub.connect("a", "ghost")
        assertTrue(result is AdapterResult.Unavailable)
        assertEquals(emptyList<Device>(), hub.devices())
    }

    @Test
    fun disconnectMarksKnownDeviceDisconnected() = runBlocking {
        val adapter = FakeAdapter("a", discoverResult = AdapterResult.Devices(listOf(phone("p1"))))
        val hub = DeviceHub(listOf(adapter))
        hub.discoverAll()
        hub.disconnect("a", "p1")
        assertEquals(ConnectionState.DISCONNECTED, hub.devices().single().connectionState)
    }

    @Test
    fun batteryPassesThroughAndNeverInventsALevel() = runBlocking {
        val hidden = FakeAdapter("a")
        val hub = DeviceHub(listOf(hidden))
        assertTrue(hub.battery("a", "p1") is BatteryReading.NotExposed)

        val reporting = FakeAdapter("b", batteryResult = BatteryReading.Known(77))
        assertEquals(77, (DeviceHub(listOf(reporting)).battery("b", "p1") as BatteryReading.Known).percent)
    }

    @Test
    fun batteryExceptionBecomesNotExposedWithReason() = runBlocking {
        val throwing = object : DeviceAdapter {
            override val adapterId = "t"
            override val categories = setOf(DeviceCategory.OTHER)
            override suspend fun discover() = AdapterResult.Devices(emptyList())
            override suspend fun connect(deviceId: String) = AdapterResult.Devices(emptyList())
            override suspend fun disconnect(deviceId: String) = AdapterResult.Devices(emptyList())
            override suspend fun battery(deviceId: String): BatteryReading = throw IllegalStateException("gatt 133")
        }
        val reading = DeviceHub(listOf(throwing)).battery("t", "x") as BatteryReading.NotExposed
        assertTrue(reading.reason.contains("gatt 133"))
    }

    @Test
    fun categoriesAreExposedForRouting() {
        val hub = DeviceHub(listOf(FakeAdapter("watch", categories = setOf(DeviceCategory.SMARTWATCH))))
        assertEquals(listOf("watch"), hub.adapterIds())
    }
}
