package com.nexora.mobile.lan

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo

/**
 * Finds NEXORA laptops advertising `_nexora-lan._tcp` on the local network.
 *
 * Results are candidates only. [LanTxt] rejects records with a bad version, id, fingerprint or non-private
 * address. Resolution uses `resolveService`, which Android deprecates from API 34 but still supports; one
 * resolve runs at a time because older platforms reject concurrent resolves.
 */
class LanDiscovery(
    context: Context,
    private val onFound: (LanDeviceCandidate) -> Unit,
    private val onLost: (String) -> Unit,
) {
    private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val pending = ArrayDeque<NsdServiceInfo>()
    private var resolving = false
    private var running = false

    private val resolver = object : NsdManager.ResolveListener {
        override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
            resolving = false
            resolveNext()
        }

        @Suppress("DEPRECATION")
        override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
            val host = serviceInfo.host?.hostAddress
            val candidate = LanTxt.parse(serviceInfo.attributes, host, serviceInfo.port)
            if (candidate != null) onFound(candidate)
            resolving = false
            resolveNext()
        }
    }

    private val listener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(serviceType: String) {}
        override fun onDiscoveryStopped(serviceType: String) {}
        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
            running = false
        }
        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}

        override fun onServiceFound(serviceInfo: NsdServiceInfo) {
            if (serviceInfo.serviceType.startsWith(LanProtocol.SERVICE_TYPE)) {
                synchronized(pending) {
                    pending.addLast(serviceInfo)
                }
                resolveNext()
            }
        }

        override fun onServiceLost(serviceInfo: NsdServiceInfo) {
            onLost(serviceInfo.serviceName)
        }
    }

    fun start() {
        if (running) return
        running = true
        nsd.discoverServices(LanProtocol.SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
    }

    fun stop() {
        if (!running) return
        running = false
        runCatching { nsd.stopServiceDiscovery(listener) }
        synchronized(pending) { pending.clear() }
    }

    @Suppress("DEPRECATION")
    private fun resolveNext() {
        val next = synchronized(pending) {
            if (resolving || pending.isEmpty()) return
            resolving = true
            pending.removeFirst()
        }
        runCatching { nsd.resolveService(next, resolver) }.onFailure {
            resolving = false
        }
    }
}
