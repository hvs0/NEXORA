package com.nexora.mobile.devicehub

/** What kind of thing a device is. Drives which adapters are asked about it. */
enum class DeviceCategory { SMARTPHONE, LAPTOP, TWS_EARBUDS, HEADPHONES, SMARTWATCH, FITNESS_BAND, OTHER }

/** How the device is reached. A device can be known over several transports; this is the one in use. */
enum class ConnectionType { BLUETOOTH_CLASSIC, BLUETOOTH_LE, LOCAL_NETWORK, UNKNOWN }

enum class ConnectionState { DISCONNECTED, CONNECTING, CONNECTED, DISCONNECTING, UNAVAILABLE }

/** A feature a device or an adapter may offer. Each one has a row in the compatibility registry. */
enum class Capability(val label: String) {
    LAN_FILE_TRANSFER("File transfer over the local network"),
    BATTERY_LEVEL("Battery level"),
    GATT_BATTERY_SERVICE("Battery via standard GATT Battery Service"),
    AUDIO_PLAYBACK_CONTROL("Play, pause, next and previous"),
    VOLUME_CONTROL("Volume control"),
    NOW_PLAYING("Now playing information"),
    NOISE_CANCELLATION("Noise cancellation control"),
    TRANSPARENCY_MODE("Transparency mode"),
    EQUALIZER("Equalizer"),
    TOUCH_GESTURES("Touch gesture configuration"),
    SPATIAL_AUDIO("Spatial audio"),
    STEPS("Steps"),
    HEART_RATE("Heart rate"),
    SLEEP("Sleep"),
    ACTIVITY("Activity"),
    NOTIFICATIONS("Notifications"),
}

/**
 * A device as the hub knows it. Every optional value is null or empty when it is not known. Nothing is filled in
 * with a guess: a battery is present only when a reading was actually obtained.
 */
data class Device(
    val id: String,
    val name: String,
    val category: DeviceCategory,
    val connectionType: ConnectionType,
    val connectionState: ConnectionState,
    val manufacturer: String? = null,
    val model: String? = null,
    val batteryPercent: Int? = null,
    val capabilities: Set<Capability> = emptySet(),
    val lastConnectedAtMillis: Long? = null,
) {
    init {
        require(id.isNotBlank()) { "device id is required" }
        require(name.isNotBlank()) { "device name is required" }
        batteryPercent?.let { require(it in 0..100) { "battery must be 0..100, was $it" } }
    }
}

/** Result of asking an adapter for a battery level. "Not exposed" is a normal answer, not an error. */
sealed interface BatteryReading {
    data class Known(val percent: Int) : BatteryReading {
        init {
            require(percent in 0..100) { "battery must be 0..100, was $percent" }
        }
    }

    data class NotExposed(val reason: String) : BatteryReading
}
