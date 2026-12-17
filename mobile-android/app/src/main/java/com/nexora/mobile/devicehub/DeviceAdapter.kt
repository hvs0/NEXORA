package com.nexora.mobile.devicehub

/**
 * One integration with one transport or one manufacturer. Adapters are plugged into [DeviceHub]; the hub itself
 * knows nothing about Bluetooth, Wear OS or any brand.
 *
 * Contract: an adapter reports what it actually observed. It returns [AdapterResult.Unavailable] when it cannot
 * work (for example a missing permission or Bluetooth turned off), and never invents devices, states or readings.
 */
interface DeviceAdapter {
    /** Stable id, unique within a hub. For example "android.bluetooth.classic". */
    val adapterId: String

    /** Categories this adapter can produce. The hub will not route other categories to it. */
    val categories: Set<DeviceCategory>

    suspend fun discover(): AdapterResult

    suspend fun connect(deviceId: String): AdapterResult

    suspend fun disconnect(deviceId: String): AdapterResult

    suspend fun battery(deviceId: String): BatteryReading
}

/** Outcome of an adapter call. */
sealed interface AdapterResult {
    data class Devices(val devices: List<Device>) : AdapterResult

    data class Connected(val device: Device) : AdapterResult

    data class Disconnected(val deviceId: String) : AdapterResult

    data class Unavailable(val reason: UnavailableReason, val detail: String) : AdapterResult
}

/** Why an adapter cannot work right now. Each reason tells the user what to change. */
enum class UnavailableReason {
    PERMISSION_MISSING,
    BLUETOOTH_OFF,
    NOT_SUPPORTED_BY_PLATFORM,
    NOT_IMPLEMENTED,
    DEVICE_NOT_FOUND,
    FAILED,
}
