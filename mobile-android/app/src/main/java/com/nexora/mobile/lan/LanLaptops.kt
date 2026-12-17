package com.nexora.mobile.lan

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * A laptop this phone is paired with. [token] is the device credential; it lives only in encrypted storage
 * (see [LanLaptopRegistry]) and is never logged. The fingerprint is the pin for the laptop's certificate.
 */
@Serializable
data class LanLaptop(
    val id: String,
    val name: String,
    val fingerprint: String,
    val token: String,
    val pairedAt: Long,
    /** The last address that worked. Discovery refreshes it whenever the laptop is seen again. */
    val lastAddress: String? = null,
    val port: Int = LanProtocol.DEFAULT_PORT,
) {
    override fun toString(): String = "LanLaptop(id=$id, name=$name, token=***)"
}

/**
 * Paired laptops. Backed by a single string (JSON) that the Android layer stores in EncryptedSharedPreferences.
 * The phone's own device id is kept alongside, because the laptop registers that id when pairing.
 */
class LanLaptopRegistry(
    private val read: () -> String?,
    private val write: (String?) -> Unit,
) {
    private val json = Json { ignoreUnknownKeys = true }

    @Serializable
    private data class Stored(val phoneDeviceId: String, val laptops: List<LanLaptop>)

    private fun stored(): Stored? = read()?.let { runCatching { json.decodeFromString(Stored.serializer(), it) }.getOrNull() }

    /** The phone's device id as sent to laptops. Created once, then kept. */
    fun phoneDeviceId(newId: () -> String): String {
        stored()?.let { return it.phoneDeviceId }
        val id = newId()
        write(json.encodeToString(Stored.serializer(), Stored(id, emptyList())))
        return id
    }

    fun laptops(): List<LanLaptop> = stored()?.laptops.orEmpty()

    fun laptop(id: String): LanLaptop? = laptops().firstOrNull { it.id == id }

    fun save(laptop: LanLaptop) {
        val current = stored() ?: error("phone device id must be created first")
        val others = current.laptops.filter { it.id != laptop.id }
        write(json.encodeToString(Stored.serializer(), Stored(current.phoneDeviceId, others + laptop)))
    }

    fun forget(laptopId: String) {
        val current = stored() ?: return
        write(json.encodeToString(Stored.serializer(), Stored(current.phoneDeviceId, current.laptops.filter { it.id != laptopId })))
    }

    /** The credential this phone presents to [laptop]. The phone id comes from the registry. */
    fun credentialFor(laptop: LanLaptop): LanCredential {
        val phoneId = stored()?.phoneDeviceId ?: error("phone device id is not set")
        return LanCredential(phoneId, laptop.token)
    }
}
