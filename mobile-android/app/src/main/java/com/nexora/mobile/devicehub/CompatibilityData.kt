package com.nexora.mobile.devicehub

/**
 * Recorded compatibility, as of Phase 1. It states only what the code does today. Anything not implemented
 * yet is UNSUPPORTED with the phase that will address it, so no screen can show it as working.
 *
 * Wildcard manufacturer "*" means the row applies to every manufacturer on that platform.
 */
object CompatibilityData {
    val phase1: CompatibilityRegistry = CompatibilityRegistry(
        listOf(
            CompatibilityEntry(
                manufacturer = "*", model = null, platform = "Android", capability = Capability.LAN_FILE_TRANSFER,
                status = FeatureStatus.SUPPORTED, testStatus = TestStatus.UNIT_TESTED,
                protocolOrSdk = "NEXORA LAN protocol v1 over HTTPS with pinned certificate fingerprint",
                requiredPermissions = listOf("android.permission.INTERNET"),
                notes = "Covered by JVM tests against an in-memory laptop. Not tested between a physical phone and laptop.",
            ),
            CompatibilityEntry(
                manufacturer = "*", model = null, platform = "Windows", capability = Capability.LAN_FILE_TRANSFER,
                status = FeatureStatus.SUPPORTED, testStatus = TestStatus.UNIT_TESTED,
                protocolOrSdk = "NEXORA LAN protocol v1 over HTTPS (Rust, axum and rustls)",
                notes = "Covered by cargo tests on loopback. Not tested between a physical phone and laptop.",
            ),
            CompatibilityEntry(
                manufacturer = "*", model = null, platform = "Android", capability = Capability.BATTERY_LEVEL,
                status = FeatureStatus.UNSUPPORTED, testStatus = TestStatus.NOT_TESTED, protocolOrSdk = null,
                notes = "Not implemented. Planned for Phase 2 (Bluetooth), read only where the platform exposes it.",
            ),
            CompatibilityEntry(
                manufacturer = "*", model = null, platform = "Android", capability = Capability.GATT_BATTERY_SERVICE,
                status = FeatureStatus.UNSUPPORTED, testStatus = TestStatus.NOT_TESTED, protocolOrSdk = null,
                notes = "Not implemented. Planned for Phase 2. Only devices that expose the standard Battery Service (0x180F) can work.",
            ),
            CompatibilityEntry(
                manufacturer = "*", model = null, platform = "Android", capability = Capability.AUDIO_PLAYBACK_CONTROL,
                status = FeatureStatus.UNSUPPORTED, testStatus = TestStatus.NOT_TESTED, protocolOrSdk = null,
                notes = "Not implemented. Planned for Phase 3 (media session and AVRCP state).",
            ),
            CompatibilityEntry(
                manufacturer = "*", model = null, platform = "Android", capability = Capability.HEART_RATE,
                status = FeatureStatus.UNSUPPORTED, testStatus = TestStatus.NOT_TESTED, protocolOrSdk = null,
                notes = "Not implemented. Planned for Phase 4 through Health Connect, with explicit user permission.",
            ),
            CompatibilityEntry(
                manufacturer = "*", model = null, platform = "Windows", capability = Capability.AUDIO_PLAYBACK_CONTROL,
                status = FeatureStatus.UNSUPPORTED, testStatus = TestStatus.NOT_TESTED, protocolOrSdk = null,
                notes = "Not implemented. Planned for Phase 6 (GlobalSystemMediaTransportControls).",
            ),
            CompatibilityEntry(
                manufacturer = "Apple", model = "AirPods", platform = "Android", capability = Capability.BATTERY_LEVEL,
                status = FeatureStatus.UNSUPPORTED, testStatus = TestStatus.NOT_TESTED, protocolOrSdk = null,
                notes = "No public Android API is used for AirPods battery or controls. Not implemented, and not planned: " +
                    "Apple's integration is iOS and macOS only.",
            ),
            CompatibilityEntry(
                manufacturer = "Apple", model = "Apple Watch", platform = "Android", capability = Capability.HEART_RATE,
                status = FeatureStatus.UNSUPPORTED, testStatus = TestStatus.NOT_TESTED, protocolOrSdk = null,
                notes = "Apple Watch pairs only with an iPhone. There is no Android integration to build on.",
            ),
        ),
    )
}
