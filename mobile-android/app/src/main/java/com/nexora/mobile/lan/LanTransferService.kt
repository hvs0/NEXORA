package com.nexora.mobile.lan

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.nexora.mobile.MainActivity
import com.nexora.mobile.NexoraApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * Keeps LAN transfers alive while the app is in the background. It runs as a dataSync foreground service with a
 * visible notification, and stops as soon as no job is queued or running.
 *
 * The notification reports only what is true: "Sending" or "Receiving" with the real byte count and speed, and
 * "Verified" only after the laptop or this phone has checked the file.
 */
class LanTransferService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var observing = false

    override fun onCreate() {
        super.onCreate()
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Local network transfers", NotificationManager.IMPORTANCE_LOW)
                    .apply { description = "Progress of files sent to or received from a laptop on this Wi-Fi" },
            )
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Must be promoted promptly after startForegroundService(), even if there is nothing to do.
        promote(buildNotification(null, 0L))
        val runner = runner()
        if (!observing) {
            observing = true
            scope.launch {
                combine(runner.jobsFlow, runner.speedsFlow) { jobs, speeds -> jobs to speeds }
                    .map { (jobs, speeds) -> jobs.firstOrNull { it.state == LanJobState.ACTIVE } to speeds }
                    .distinctUntilChanged()
                    .collect { (active, speed) ->
                        if (!runner.hasWork()) {
                            stopForeground(STOP_FOREGROUND_REMOVE)
                            stopSelf()
                        } else {
                            getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, buildNotification(active, speed[active?.id] ?: 0L))
                        }
                    }
            }
        }
        return START_NOT_STICKY
    }

    /** Android 15+ limits how long a dataSync service may run in one day. Pause the work and stop cleanly. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        runner().pauseAll()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun runner(): LanJobRunner = (application as NexoraApplication).container.lanRunner

    private fun promote(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun buildNotification(active: LanJob?, speed: Long): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val title: String
        val text: String
        val percent: Int
        if (active == null) {
            title = "NEXORA local transfer"
            text = "Waiting for the laptop"
            percent = 0
        } else {
            val verb = if (active.direction == LanDirection.SEND) "Sending" else "Receiving"
            val pct = if (active.sizeBytes > 0) ((active.bytesDone * 100) / active.sizeBytes).toInt().coerceIn(0, 100) else 0
            title = "$verb ${active.fileName}"
            text = "$pct% · ${formatSpeed(speed)}"
            percent = pct
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setProgress(100, percent, active == null)
            .build()
    }

    companion object {
        const val CHANNEL_ID = "nexora_lan_transfers"
        const val NOTIFICATION_ID = 4102

        /** Starts the service so the notification and background permission cover the work. Call from the foreground only. */
        fun start(context: Context) {
            context.startForegroundService(Intent(context, LanTransferService::class.java))
        }

        fun formatSpeed(bytesPerSecond: Long): String = when {
            bytesPerSecond >= 1_000_000 -> String.format("%.1f MB/s", bytesPerSecond / 1_000_000.0)
            bytesPerSecond >= 1_000 -> String.format("%.0f KB/s", bytesPerSecond / 1_000.0)
            else -> "$bytesPerSecond B/s"
        }
    }
}
