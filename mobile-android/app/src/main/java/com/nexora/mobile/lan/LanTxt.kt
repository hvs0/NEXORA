package com.nexora.mobile.lan

/** A laptop found on the local network. Being found does not make it trusted; pairing does. */
data class LanDeviceCandidate(
    val deviceId: String,
    val name: String,
    val fingerprint: String,
    val host: String,
    val port: Int,
)

/** Validates an mDNS TXT record for `_nexora-lan._tcp`. Pure, so it can be unit tested. */
object LanTxt {

    fun parse(attributes: Map<String, ByteArray?>, host: String?, port: Int): LanDeviceCandidate? {
        fun value(key: String): String? = attributes[key]?.toString(Charsets.UTF_8)

        if (value("v") != LanProtocol.VERSION.toString()) return null
        val id = value("id")?.takeIf { LanProtocol.DEVICE_ID.matches(it) } ?: return null
        val fp = value("fp")?.takeIf { LanProtocol.FINGERPRINT.matches(it) } ?: return null
        val name = value("name")?.trim()?.take(64)?.takeIf { it.isNotEmpty() } ?: return null
        val address = host?.takeIf { LanAddress.isPrivateIpv4(it) } ?: return null
        if (port !in 1..65535) return null
        return LanDeviceCandidate(id, name, fp, address, port)
    }
}
