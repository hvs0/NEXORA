package com.nexora.mobile.lan

import okhttp3.OkHttpClient
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

/**
 * Trusts exactly one server certificate: the one whose SHA-256 matches the fingerprint in the pairing QR.
 *
 * There is no certificate authority on a local network. Trust therefore comes from the pin alone.
 * Hostname verification is disabled because the laptop is addressed by IP and its certificate is not
 * issued for a name; the pin on the exact certificate replaces that check. The TLS handshake still
 * proves the server holds the matching private key, because JSSE verifies the handshake signature.
 */
object PinnedTls {

    fun trustManager(expectedFingerprint: String): X509TrustManager {
        require(LanProtocol.FINGERPRINT.matches(expectedFingerprint)) { "fingerprint must be 64 lower-case hex" }
        return object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                throw CertificateException("client certificates are not used")
            }

            override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                val leaf = chain?.firstOrNull() ?: throw CertificateException("server sent no certificate")
                if (sha256Hex(leaf.encoded) != expectedFingerprint) {
                    throw CertificateException("laptop certificate does not match the paired fingerprint")
                }
            }

            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        }
    }

    /** An HTTP client that connects only to a laptop presenting [expectedFingerprint]. */
    fun client(expectedFingerprint: String, builder: OkHttpClient.Builder = OkHttpClient.Builder()): OkHttpClient {
        val tm = trustManager(expectedFingerprint)
        val context = SSLContext.getInstance("TLS")
        context.init(null, arrayOf(tm), SecureRandom())
        return builder
            .sslSocketFactory(context.socketFactory, tm)
            .hostnameVerifier { _, _ -> true } // see class comment: the pin replaces name checks
            .build()
    }

    fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}
