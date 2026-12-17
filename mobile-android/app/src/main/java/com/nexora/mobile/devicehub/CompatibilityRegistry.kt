package com.nexora.mobile.devicehub

/**
 * Whether a feature works, as far as the code is concerned.
 * - SUPPORTED: implemented and backed by a documented protocol or SDK.
 * - PARTIAL: implemented for some models or some states only; the entry must say which.
 * - UNSUPPORTED: not implemented, or not available from the platform. Never shown as working.
 */
enum class FeatureStatus { SUPPORTED, PARTIAL, UNSUPPORTED }

/**
 * How far the feature has been checked. Ordered from least to most evidence.
 * Only PHYSICALLY_TESTED means it ran on real hardware.
 */
enum class TestStatus { NOT_TESTED, UNIT_TESTED, EMULATOR_TESTED, PHYSICALLY_TESTED }

/** One row: what a device model (or a platform in general) supports, and the evidence behind it. */
data class CompatibilityEntry(
    val manufacturer: String,
    val model: String?,
    val platform: String,
    val capability: Capability,
    val status: FeatureStatus,
    val testStatus: TestStatus,
    val protocolOrSdk: String?,
    val requiredPermissions: List<String> = emptyList(),
    val evidence: String? = null,
    val notes: String = "",
) {
    init {
        require(manufacturer.isNotBlank()) { "manufacturer is required" }
        require(platform.isNotBlank()) { "platform is required" }
        if (status != FeatureStatus.UNSUPPORTED) {
            require(!protocolOrSdk.isNullOrBlank()) { "$capability for $manufacturer: a supported or partial feature must name its protocol or SDK" }
        }
        if (status == FeatureStatus.SUPPORTED) {
            require(testStatus != TestStatus.NOT_TESTED) {
                "$capability for $manufacturer: a feature cannot be SUPPORTED without some test evidence"
            }
        }
        if (testStatus == TestStatus.PHYSICALLY_TESTED) {
            require(!evidence.isNullOrBlank()) { "$capability for $manufacturer: physical testing needs a recorded evidence reference" }
        }
    }

    /** True only when the feature may be shown to the user as working. */
    fun claimsWorking(): Boolean = status == FeatureStatus.SUPPORTED && testStatus != TestStatus.NOT_TESTED
}

/**
 * The compatibility registry. Lookups fall back to UNSUPPORTED when nothing is recorded, so an unknown
 * device or feature is never reported as working.
 */
class CompatibilityRegistry(entries: List<CompatibilityEntry>) {
    private val entries: List<CompatibilityEntry> = entries.toList()

    init {
        val duplicates = this.entries
            .groupBy { Triple(it.manufacturer.lowercase(), it.model?.lowercase(), it.platform.lowercase() + "|" + it.capability) }
            .filterValues { it.size > 1 }
            .keys
        require(duplicates.isEmpty()) { "duplicate compatibility rows: $duplicates" }
    }

    fun all(): List<CompatibilityEntry> = entries

    /** The most specific row for a capability: model-specific rows win over manufacturer-wide rows. */
    fun lookup(manufacturer: String?, model: String?, platform: String, capability: Capability): CompatibilityEntry? {
        val sameManufacturer = entries.filter {
            it.capability == capability && it.platform.equals(platform, ignoreCase = true) &&
                manufacturer != null && it.manufacturer.equals(manufacturer, ignoreCase = true)
        }
        return sameManufacturer.firstOrNull { it.model != null && it.model.equals(model, ignoreCase = true) }
            ?: sameManufacturer.firstOrNull { it.model == null }
            ?: entries.firstOrNull { it.capability == capability && it.platform.equals(platform, ignoreCase = true) && it.manufacturer == "*" }
    }

    /** Status to show for a capability. Anything not recorded is UNSUPPORTED. */
    fun statusFor(manufacturer: String?, model: String?, platform: String, capability: Capability): FeatureStatus =
        lookup(manufacturer, model, platform, capability)?.status ?: FeatureStatus.UNSUPPORTED

    /** Capabilities that may be shown as working for this device. Never includes an unsupported one. */
    fun workingCapabilities(manufacturer: String?, model: String?, platform: String): Set<Capability> =
        Capability.entries.filter { lookup(manufacturer, model, platform, it)?.claimsWorking() == true }.toSet()
}
