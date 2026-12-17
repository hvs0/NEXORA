package com.nexora.mobile.devicehub

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Errors the hub itself raises, before any adapter is asked. */
sealed class DeviceHubError(message: String) : Exception(message) {
    class NoAdapterForCategory(val category: DeviceCategory) :
        DeviceHubError("No adapter is registered for ${category.name.lowercase()} devices")

    class UnknownAdapter(val adapterId: String) : DeviceHubError("No adapter with id $adapterId")
}

/**
 * Central place for every device NEXORA knows. Holds adapters, asks them for devices, and keeps the last
 * observed state of each device. It never fabricates a device: a device appears only when an adapter reported it.
 */
class DeviceHub(private val adapters: List<DeviceAdapter>) {
    private val lock = Mutex()
    /** Keyed by adapter and device id, so two adapters may use the same device id without colliding. */
    private val known = LinkedHashMap<Pair<String, String>, Device>()

    init {
        val ids = adapters.map { it.adapterId }
        require(ids.size == ids.toSet().size) { "adapter ids must be unique: $ids" }
        require(adapters.all { it.categories.isNotEmpty() }) { "every adapter must declare at least one category" }
    }

    /** Snapshot of devices seen so far, in the order they were first seen. */
    suspend fun devices(): List<Device> = lock.withLock { known.values.toList() }

    fun adapterIds(): List<String> = adapters.map { it.adapterId }

    /**
     * Asks every adapter to discover devices. One adapter failing does not stop the others. Each outcome is
     * returned as it was reported, so the screen can show exactly what is unavailable and why.
     */
    suspend fun discoverAll(): Map<String, AdapterResult> {
        val results = LinkedHashMap<String, AdapterResult>()
        for (adapter in adapters) {
            val result = safely(adapter) { adapter.discover() }
            if (result is AdapterResult.Devices) record(adapter.adapterId, result.devices)
            results[adapter.adapterId] = result
        }
        return results
    }

    /** Connects a device through the adapter that handles its category. */
    suspend fun connect(adapterId: String, deviceId: String): AdapterResult {
        val adapter = adapterById(adapterId)
        val result = safely(adapter) { adapter.connect(deviceId) }
        if (result is AdapterResult.Connected) record(adapterId, listOf(result.device))
        return result
    }

    suspend fun disconnect(adapterId: String, deviceId: String): AdapterResult {
        val adapter = adapterById(adapterId)
        val result = safely(adapter) { adapter.disconnect(deviceId) }
        if (result is AdapterResult.Disconnected) {
            lock.withLock {
                val key = adapterId to deviceId
                known[key]?.let { known[key] = it.copy(connectionState = ConnectionState.DISCONNECTED) }
            }
        }
        return result
    }

    /** Reads the battery through the adapter that reported the device. */
    suspend fun battery(adapterId: String, deviceId: String): BatteryReading {
        val adapter = adapterById(adapterId)
        return try {
            adapter.battery(deviceId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            BatteryReading.NotExposed("battery read failed: ${e.message ?: e::class.simpleName}")
        }
    }

    private fun adapterById(adapterId: String): DeviceAdapter =
        adapters.firstOrNull { it.adapterId == adapterId } ?: throw DeviceHubError.UnknownAdapter(adapterId)

    /** Runs an adapter call and turns an unexpected exception into an honest FAILED result. */
    private suspend fun safely(adapter: DeviceAdapter, block: suspend () -> AdapterResult): AdapterResult =
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AdapterResult.Unavailable(UnavailableReason.FAILED, "${adapter.adapterId}: ${e.message ?: e::class.simpleName}")
        }

    private suspend fun record(adapterId: String, devices: List<Device>) = lock.withLock {
        for (device in devices) known[adapterId to device.id] = device
    }
}
