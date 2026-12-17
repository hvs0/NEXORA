package com.nexora.mobile

import android.app.Application
import com.nexora.mobile.data.ApiClient
import com.nexora.mobile.data.AuthRepository
import com.nexora.mobile.data.PairingRepository
import com.nexora.mobile.data.SecureStore
import com.nexora.mobile.data.TransferRepository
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
}
