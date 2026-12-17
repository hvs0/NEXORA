package com.nexora.mobile

import android.app.Application
import com.nexora.mobile.data.ApiClient
import com.nexora.mobile.data.AuthRepository
import com.nexora.mobile.data.PairingRepository
import com.nexora.mobile.data.SecureStore
import com.nexora.mobile.data.TransferRepository
import com.nexora.mobile.lan.LanAndroid
import com.nexora.mobile.lan.LanJobRunner
import com.nexora.mobile.lan.LanLaptopRegistry
import com.nexora.mobile.lan.LanJobStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import java.io.File
import com.nexora.mobile.transfer.TransferEngine

class NexoraApplication : Application() {
    val container: AppContainer by lazy { AppContainer(this) }
}

/** Manual dependency container. Small enough that a DI framework is not worth it yet. */
class AppContainer(app: Application) {
    val store = SecureStore(app)
    val api = ApiClient(store)
    val auth = AuthRepository(api, store)
    val pairing = PairingRepository(api, store)
    val transfers = TransferRepository(api)
    val engine = TransferEngine(app, transfers, store)

    /** LAN transfers to paired laptops. Started on first use; its job history is reloaded from disk then. */
    val lanRegistry: LanLaptopRegistry by lazy { LanAndroid.registry(app) }

    val lanRunner: LanJobRunner by lazy {
        val registry = lanRegistry
        LanJobRunner(
            scope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
            store = LanJobStore(File(app.filesDir, "lan/jobs.json")),
            registry = registry,
            clientFor = { laptop -> LanAndroid.clientFor(laptop) },
            openSource = { job -> LanAndroid.openSource(app, job) },
            publish = { file, job -> LanAndroid.publish(app, file, job) },
            workDir = File(app.cacheDir, "lan/work"),
        ).also { it.start() }
    }
}
