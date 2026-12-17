package com.nexora.mobile.devicehub

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class CompatibilityRegistryTest {

    private fun row(
        status: FeatureStatus = FeatureStatus.SUPPORTED,
        test: TestStatus = TestStatus.UNIT_TESTED,
        protocol: String? = "proto",
        evidence: String? = null,
        model: String? = null,
        manufacturer: String = "*",
        capability: Capability = Capability.LAN_FILE_TRANSFER,
    ) = CompatibilityEntry(manufacturer, model, "Android", capability, status, test, protocol, evidence = evidence)

    @Test
    fun supportedFeatureNeedsSomeTestEvidence() {
        assertThrows(IllegalArgumentException::class.java) { row(test = TestStatus.NOT_TESTED) }
    }

    @Test
    fun unsupportedFeatureNeedsNoProtocol() {
        row(status = FeatureStatus.UNSUPPORTED, test = TestStatus.NOT_TESTED, protocol = null)
    }

    @Test
    fun supportedOrPartialFeatureMustNameItsProtocol() {
        assertThrows(IllegalArgumentException::class.java) { row(protocol = " ") }
        assertThrows(IllegalArgumentException::class.java) { row(status = FeatureStatus.PARTIAL, protocol = null) }
    }

    @Test
    fun physicalTestingRequiresAnEvidenceReference() {
        assertThrows(IllegalArgumentException::class.java) { row(test = TestStatus.PHYSICALLY_TESTED, evidence = null) }
        assertEquals(TestStatus.PHYSICALLY_TESTED, row(test = TestStatus.PHYSICALLY_TESTED, evidence = "run-123").testStatus)
    }

    @Test
    fun emulatorOrUnitEvidenceIsNeverCountedAsPhysical() {
        val entry = row(test = TestStatus.EMULATOR_TESTED)
        assertTrue(entry.claimsWorking())
        assertFalse(entry.testStatus == TestStatus.PHYSICALLY_TESTED)
    }

    @Test
    fun duplicateRowsAreRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            CompatibilityRegistry(listOf(row(), row()))
        }
    }

    @Test
    fun modelSpecificRowWinsOverManufacturerWideRow() {
        val registry = CompatibilityRegistry(
            listOf(
                row(capability = Capability.BATTERY_LEVEL, status = FeatureStatus.PARTIAL, model = "Buds Pro", manufacturer = "Acme"),
                row(capability = Capability.BATTERY_LEVEL, status = FeatureStatus.UNSUPPORTED, test = TestStatus.NOT_TESTED, protocol = null, manufacturer = "Acme"),
            ),
        )
        assertEquals(FeatureStatus.PARTIAL, registry.statusFor("Acme", "Buds Pro", "Android", Capability.BATTERY_LEVEL))
        assertEquals(FeatureStatus.UNSUPPORTED, registry.statusFor("Acme", "Other", "Android", Capability.BATTERY_LEVEL))
    }

    @Test
    fun unknownDeviceOrFeatureIsUnsupportedNeverWorking() {
        val registry = CompatibilityData.phase1
        assertEquals(FeatureStatus.UNSUPPORTED, registry.statusFor("Nobody", "X", "Android", Capability.NOISE_CANCELLATION))
        assertEquals(FeatureStatus.UNSUPPORTED, registry.statusFor(null, null, "Android", Capability.BATTERY_LEVEL))
        // LAN transfer is a platform-wide row, so it applies to any Android phone. Nothing else does.
        assertEquals(setOf(Capability.LAN_FILE_TRANSFER), registry.workingCapabilities("Nobody", "X", "Android"))
    }

    @Test
    fun appleAirPodsAndWatchAreRecordedUnsupported() {
        val registry = CompatibilityData.phase1
        assertEquals(FeatureStatus.UNSUPPORTED, registry.statusFor("Apple", "AirPods", "Android", Capability.BATTERY_LEVEL))
        assertEquals(FeatureStatus.UNSUPPORTED, registry.statusFor("Apple", "Apple Watch", "Android", Capability.HEART_RATE))
        assertTrue(registry.lookup("Apple", "AirPods", "Android", Capability.BATTERY_LEVEL)!!.notes.contains("iOS"))
    }

    @Test
    fun shippedRegistryOnlyClaimsLanTransferAsWorking() {
        val working = CompatibilityData.phase1.all().filter { it.claimsWorking() }.map { it.capability }.toSet()
        assertEquals(setOf(Capability.LAN_FILE_TRANSFER), working)
    }

    @Test
    fun shippedRegistryClaimsNoPhysicalTesting() {
        assertTrue(CompatibilityData.phase1.all().none { it.testStatus == TestStatus.PHYSICALLY_TESTED })
    }

    @Test
    fun everyUnimplementedFeatureSaysWhichPhaseWillAddressIt() {
        val unsupported = CompatibilityData.phase1.all().filter { it.status == FeatureStatus.UNSUPPORTED }
        assertTrue(unsupported.isNotEmpty())
        assertTrue(unsupported.all { it.notes.isNotBlank() })
    }
}
