package com.nexora.mobile.lan

import kotlinx.coroutines.delay
import java.io.IOException

/** A pairing that could not complete. The message is shown to the user as it is. */
class LanPairingFailed(message: String) : IOException(message)

/**
 * Two-step pairing with a laptop, from the QR payload.
 *
 * 1. Connect to one of the QR addresses over TLS pinned to the QR fingerprint, and check the laptop identity
 *    (`/info`) against the QR id and fingerprint.
 * 2. Send the HMAC proof. The laptop replies with a request id; its user must confirm on screen.
 * 3. Poll until confirmed. The token is returned once and stored encrypted by the caller.
 */
object LanPairing {

    suspend fun pair(
        payload: LanPairingPayload,
        phoneDeviceId: String,
        phoneName: String,
        clientFor: (address: String, port: Int) -> LanClient,
        onWaiting: () -> Unit = {},
        pollMillis: Long = 2_000L,
        timeoutMillis: Long = 120_000L,
    ): LanLaptop {
        val fingerprint = payload.fingerprint
        var chosen: Pair<String, LanClient>? = null
        var lastError: Exception? = null
        for (address in payload.addresses) {
            val client = clientFor(address, payload.port)
            try {
                val info = client.info()
                if (info.deviceId != payload.deviceId || info.fingerprint != fingerprint) {
                    lastError = LanPairingFailed("The laptop at $address is not the one in this code.")
                    continue
                }
                chosen = address to client
                break
            } catch (e: IOException) {
                lastError = e
            }
        }
        val (address, client) = chosen ?: throw LanPairingFailed(
            "Could not reach the laptop on this network. Check that both devices are on the same Wi-Fi. (${lastError?.message ?: "no answer"})",
        )

        val requestId = try {
            client.startPairing(payload, phoneDeviceId, phoneName)
        } catch (e: LanHttpException) {
            throw LanPairingFailed(
                when (e.code) {
                    "pairing_unavailable" -> "This pairing code has expired or was already used. Show a new code on the laptop."
                    "pairing_locked" -> "Too many wrong attempts. Show a new code on the laptop."
                    else -> "The laptop refused pairing (${e.code})."
                },
            )
        }

        var waited = 0L
        while (true) {
            val poll = try {
                client.pollPairing(requestId, phoneDeviceId)
            } catch (e: LanHttpException) {
                throw LanPairingFailed(
                    if (e.code == "pairing_unavailable") "The laptop did not confirm in time. Try again."
                    else "The laptop refused pairing (${e.code}).",
                )
            }
            when (poll) {
                is LanPairPoll.Declined -> throw LanPairingFailed("The laptop user declined this phone.")
                is LanPairPoll.Paired -> {
                    if (poll.fingerprint != fingerprint) {
                        throw LanPairingFailed("The laptop certificate changed during pairing. Pairing was stopped.")
                    }
                    return LanLaptop(
                        id = payload.deviceId,
                        name = poll.laptopName,
                        fingerprint = fingerprint,
                        token = poll.credential.token,
                        pairedAt = System.currentTimeMillis() / 1000,
                        lastAddress = address,
                        port = payload.port,
                    )
                }
                is LanPairPoll.Waiting -> {
                    onWaiting()
                    if (waited >= timeoutMillis) throw LanPairingFailed("The laptop did not confirm in time. Try again.")
                    delay(pollMillis)
                    waited += pollMillis
                }
            }
        }
    }
}
