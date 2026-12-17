package com.nexora.mobile.notifications

import android.app.Notification
import android.content.Context
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import com.nexora.mobile.NexoraApplication
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * STUB. Captures posted notifications from user-selected apps and keeps them in a bounded, in-memory
 * queue on this device.
 *
 * NOT implemented: sending anything to the backend. The backend has no notification-mirroring endpoint
 * yet. Nothing here is persisted or uploaded. End-to-end mirroring is not working and is not tested.
 */
class NotificationMirrorService : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return
        val selected = (application as NexoraApplication).container.store.mirroredPackages
        if (pkg !in selected) return

        val extras = sbn.notification.extras
        val title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.take(MAX_TEXT)
        val text = extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.take(MAX_TEXT)
        NotificationMirrorQueue.offer(
            CapturedNotification(
                packageName = pkg,
                title = title,
                text = text,
                postedAt = sbn.postTime,
            ),
        )
    }

    companion object {
        private const val MAX_TEXT = 200
    }
}

data class CapturedNotification(
    val packageName: String,
    val title: String?,
    val text: String?,
    val postedAt: Long,
)

/** Bounded in-memory queue for captured notifications. Cleared when the process dies. */
object NotificationMirrorQueue {
    private const val CAPACITY = 50
    private val items = ArrayDeque<CapturedNotification>()
    private val state = MutableStateFlow<List<CapturedNotification>>(emptyList())
    val captured: StateFlow<List<CapturedNotification>> = state.asStateFlow()

    @Synchronized
    fun offer(item: CapturedNotification) {
        items.addFirst(item)
        while (items.size > CAPACITY) items.removeLast()
        state.value = items.toList()
    }

    @Synchronized
    fun clear() {
        items.clear()
        state.value = emptyList()
    }

    /** True when the user has granted notification access to this app. */
    fun isAccessGranted(context: Context): Boolean =
        androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(context)
            .contains(context.packageName)
}
