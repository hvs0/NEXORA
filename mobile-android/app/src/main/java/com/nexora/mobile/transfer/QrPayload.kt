package com.nexora.mobile.transfer

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

class InvalidPairingPayloadException(message: String) : IllegalArgumentException(message)

/**
 * Parses the QR payload shown by the Windows app: {"v":1,"app":"nexora","token":"..."}.
 * Anything else (wrong version, wrong app, malformed token, non-JSON) is rejected.
 */
object QrPayload {
    private val TOKEN_PATTERN = Regex("^[A-Za-z0-9_-]{32,128}$")
    private val json = Json

    /** Returns the one-time pairing token from [raw]. Throws [InvalidPairingPayloadException]. */
    fun parseToken(raw: String): String {
        val parsed = try {
            json.parseToJsonElement(raw.trim())
        } catch (e: Exception) {
            throw InvalidPairingPayloadException("QR code is not NEXORA pairing data")
        }
        val root = parsed as? JsonObject
            ?: throw InvalidPairingPayloadException("QR code is not NEXORA pairing data")

        // A JSON number is required; a string "1" must not pass.
        val version = (root["v"] as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
        if (version != 1) throw InvalidPairingPayloadException("Unsupported pairing QR version")

        val app = (root["app"] as? JsonPrimitive)?.contentOrNull
        if (app != "nexora") throw InvalidPairingPayloadException("QR code is not from NEXORA")

        val token = (root["token"] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            ?: throw InvalidPairingPayloadException("Pairing token missing")
        if (!TOKEN_PATTERN.matches(token)) {
            throw InvalidPairingPayloadException("Pairing token has an invalid format")
        }
        return token
    }
}
