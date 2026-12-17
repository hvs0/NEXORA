package com.nexora.mobile.lan

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** Constants and rules of the offline LAN protocol. See docs/LAN_PROTOCOL.md. */
object LanProtocol {
    const val VERSION = 1
    const val DEFAULT_PORT = 47823
    const val APP = "nexora-lan"
    const val SERVICE_TYPE = "_nexora-lan._tcp."
    const val CHUNK_BYTES = 8 * 1024 * 1024
    const val MAX_FILE_BYTES = 4L * 1024 * 1024 * 1024
    const val MAX_FILES = 100

    val DEVICE_ID = Regex("^[A-Za-z0-9-]{8,64}$")
    val FINGERPRINT = Regex("^[0-9a-f]{64}$")
    val SHA256 = Regex("^[0-9a-f]{64}$")
}

class InvalidLanPayloadException(message: String) : IllegalArgumentException(message)

/** What a pairing QR code contains, after validation. */
class LanPairingPayload(
    val deviceId: String,
    val name: String,
    val port: Int,
    val fingerprint: String,
    /** The one-time secret. Never log it. */
    val secret: ByteArray,
    val addresses: List<String>,
) {
    override fun toString(): String = "LanPairingPayload(deviceId=$deviceId, port=$port, secret=***)"
}

object LanQrPayload {
    private val json = Json

    /** Parses and validates the laptop's QR text. Rejects anything that does not match the protocol exactly. */
    fun parse(raw: String): LanPairingPayload {
        val root = try {
            json.parseToJsonElement(raw.trim()) as? JsonObject
        } catch (e: Exception) {
            null
        } ?: throw InvalidLanPayloadException("QR code is not NEXORA LAN pairing data")

        val version = (root["v"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
        if (version != LanProtocol.VERSION) throw InvalidLanPayloadException("Unsupported pairing version")
        if (stringOf(root, "app") != LanProtocol.APP) throw InvalidLanPayloadException("QR code is not from NEXORA LAN")

        val id = stringOf(root, "id") ?: throw InvalidLanPayloadException("Laptop id missing")
        if (!LanProtocol.DEVICE_ID.matches(id)) throw InvalidLanPayloadException("Laptop id is invalid")

        val name = stringOf(root, "name")?.trim() ?: ""
        if (name.isEmpty() || name.length > 64) throw InvalidLanPayloadException("Laptop name is invalid")

        val port = (root["port"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
        if (port == null || port !in 1..65535) throw InvalidLanPayloadException("Port is invalid")

        val fingerprint = stringOf(root, "fp") ?: throw InvalidLanPayloadException("Fingerprint missing")
        if (!LanProtocol.FINGERPRINT.matches(fingerprint)) throw InvalidLanPayloadException("Fingerprint is invalid")

        val secretText = stringOf(root, "secret") ?: throw InvalidLanPayloadException("Pairing secret missing")
        val secret = try {
            Base64.getUrlDecoder().decode(secretText)
        } catch (e: IllegalArgumentException) {
            throw InvalidLanPayloadException("Pairing secret is invalid")
        }
        if (secret.size != 32) throw InvalidLanPayloadException("Pairing secret is invalid")

        val addrs = (root["addrs"] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull }
            ?: emptyList()
        if (addrs.isEmpty() || addrs.size > 8) throw InvalidLanPayloadException("No usable laptop address")
        if (!addrs.all(LanAddress::isPrivateIpv4)) {
            // The phone only talks to the local network. A public address in the code is refused outright.
            throw InvalidLanPayloadException("Laptop address is not on the local network")
        }
        return LanPairingPayload(id, name, port, fingerprint, secret, addrs)
    }

    private fun stringOf(obj: JsonObject, key: String): String? =
        (obj[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
}

/** Local IPv4 address checks. Literals only: no DNS is performed. */
object LanAddress {
    private val IPV4 = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")

    fun isPrivateIpv4(address: String): Boolean {
        val m = IPV4.matchEntire(address) ?: return false
        val o = m.groupValues.drop(1).map { it.toIntOrNull() ?: return false }
        if (o.any { it !in 0..255 }) return false
        return when {
            o[0] == 10 -> true
            o[0] == 172 && o[1] in 16..31 -> true
            o[0] == 192 && o[1] == 168 -> true
            o[0] == 169 && o[1] == 254 -> true
            else -> false
        }
    }
}

/** HMAC proof of the pairing secret, bound to this phone and this laptop certificate. */
object LanProof {
    fun compute(secret: ByteArray, deviceId: String, fingerprint: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret, "HmacSHA256"))
        val message = "nexora-lan-pair-v1|$deviceId|$fingerprint".toByteArray(Charsets.UTF_8)
        return mac.doFinal(message).joinToString("") { "%02x".format(it) }
    }
}

/** A device credential. Its toString hides the token so it cannot reach a log by accident. */
class LanCredential(val deviceId: String, val token: String) {
    fun authorization(): String = "Device $deviceId:$token"
    override fun toString(): String = "LanCredential(deviceId=$deviceId, token=***)"
}
