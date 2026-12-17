package com.nexora.mobile.lan

import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import java.io.IOException

/** Real TLS handshakes against a local server with a self-signed certificate, the same shape the laptop uses. */
class PinnedTlsTest {
    private lateinit var server: MockWebServer
    private lateinit var serverCert: HeldCertificate

    @Before
    fun setUp() {
        serverCert = HeldCertificate.Builder().commonName("nexora-desktop.local").addSubjectAlternativeName("localhost").build()
        val handshake = HandshakeCertificates.Builder().heldCertificate(serverCert).build()
        server = MockWebServer()
        server.useHttps(handshake.sslSocketFactory(), false)
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun fingerprintOf(cert: HeldCertificate) = PinnedTls.sha256Hex(cert.certificate.encoded)

    @Test
    fun connectsWhenThePinnedFingerprintMatches() {
        server.enqueue(MockResponse().setBody("{\"ok\":true}"))
        val client = PinnedTls.client(fingerprintOf(serverCert))
        client.newCall(Request.Builder().url(server.url("/lan/v1/info")).build()).execute().use { resp ->
            assertEquals(200, resp.code)
        }
    }

    @Test
    fun refusesAServerWhoseCertificateDoesNotMatchThePin() {
        server.enqueue(MockResponse().setBody("{}"))
        val otherCert = HeldCertificate.Builder().commonName("impostor").build()
        val client = PinnedTls.client(fingerprintOf(otherCert))
        assertThrows(IOException::class.java) {
            client.newCall(Request.Builder().url(server.url("/lan/v1/info")).build()).execute()
        }
    }

    @Test
    fun trustManagerRejectsAChainWithNoCertificate() {
        val tm = PinnedTls.trustManager("ab".repeat(32))
        assertThrows(java.security.cert.CertificateException::class.java) {
            tm.checkServerTrusted(emptyArray(), "RSA")
        }
    }

    @Test
    fun trustManagerRefusesToVerifyClientCertificates() {
        val tm = PinnedTls.trustManager("ab".repeat(32))
        assertThrows(java.security.cert.CertificateException::class.java) {
            tm.checkClientTrusted(emptyArray(), "RSA")
        }
    }

    @Test
    fun rejectsPinsThatAreNotSha256Hex() {
        assertThrows(IllegalArgumentException::class.java) { PinnedTls.trustManager("not-a-fingerprint") }
    }
}
