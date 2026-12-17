package com.nexora.mobile.transfer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.nexora.mobile.MainActivity
import com.nexora.mobile.NexoraApplication
import com.nexora.mobile.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

/**
 * Foreground service (dataSync) that keeps uploads and downloads alive while the app is in the background.
 * It stops itself once no job is active.
 */
class TransferService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var observing = false

    override fun onCreate() {
        super.onCreate()
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, getString(R.string.transfer_channel_name), NotificationManager.IMPORTANCE_LOW)
                    .apply { description = getString(R.string.transfer_channel_desc) },
            )
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Must call startForeground promptly after startForegroundService(), even for control actions.
        promoteToForeground(buildNotification())

        val engine = (application as NexoraApplication).container.engine
        val id = intent?.getStringExtra(EXTRA_JOB_ID)
        when (intent?.action) {
            ACTION_UPLOAD -> {
                val receiver = intent.getStringExtra(EXTRA_RECEIVER_ID)
                val uris = intent.getStringArrayListExtra(EXTRA_URIS).orEmpty()
                if (receiver != null && uris.isNotEmpty()) {
                    try {
                        val files = uris.map { LocalFiles.describe(this, Uri.parse(it)) }
                        engine.startUpload(receiver, files)
                    } catch (e: Exception) {
                        TransferHub.put(
                            TransferJob(
                                id = "error-${System.currentTimeMillis()}",
                                direction = Direction.UPLOAD,
                                title = "Upload",
                                status = JobStatus.FAILED,
                                doneBytes = 0,
                                totalBytes = 0,
                                message = e.message ?: "Could not read the selected files",
                            ),
                        )
                    }
                }
            }
            ACTION_PAUSE -> id?.let { engine.pause(it) }
            ACTION_RESUME -> id?.let { engine.resume(it) }
            ACTION_CANCEL -> id?.let { engine.cancel(it) }
            ACTION_DOWNLOAD -> {
                val request = DownloadRequest(
                    sessionId = intent.getStringExtra(EXTRA_SESSION_ID).orEmpty(),
                    fileId = intent.getStringExtra(EXTRA_FILE_ID).orEmpty(),
                    name = intent.getStringExtra(EXTRA_NAME).orEmpty(),
                    mimeType = intent.getStringExtra(EXTRA_MIME).orEmpty(),
                    sizeBytes = intent.getLongExtra(EXTRA_SIZE, -1L),
                    sha256 = intent.getStringExtra(EXTRA_SHA256).orEmpty(),
                )
                if (request.sessionId.isNotEmpty() && request.fileId.isNotEmpty() && request.sizeBytes > 0) {
                    engine.startDownload(request)
                }
            }
        }

        if (!observing) {
            observing = true
            scope.launch {
                TransferHub.jobs
                    .map { jobs -> jobs.values.filter { it.isActive } }
                    .distinctUntilChanged()
                    .collect { active ->
                        if (active.isEmpty()) {
                            stopForegroundCompat()
                            stopSelf()
                        } else {
                            getSystemService(NotificationManager::class.java)
                                .notify(NOTIFICATION_ID, buildNotification(active))
                        }
                    }
            }
        }
        return START_NOT_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun promoteToForeground(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun stopForegroundCompat() {
        stopForeground(STOP_FOREGROUND_REMOVE)
    }

    private fun buildNotification(active: List<TransferJob> = TransferHub.jobs.value.values.filter { it.isActive }): Notification {
        val openApp = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val done = active.sumOf { it.doneBytes }
        val total = active.sumOf { it.totalBytes }
        val percent = if (total > 0) ((done * 100) / total).toInt() else 0
        val speed = active.sumOf { it.bytesPerSecond }
        val title = when {
            active.isEmpty() -> "NEXORA"
            active.all { it.direction == Direction.DOWNLOAD } -> "Receiving ${active.size} file(s)"
            else -> "Sending ${active.size} transfer(s)"
        }
        val text = if (active.isEmpty()) "Idle" else "$percent% · ${formatSpeed(speed)}"
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(openApp)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setProgress(100, percent, total <= 0L)
            .build()
    }

    companion object {
        const val CHANNEL_ID = "nexora_transfers"
        const val NOTIFICATION_ID = 4101

        const val ACTION_UPLOAD = "com.nexora.mobile.action.UPLOAD"
        const val ACTION_PAUSE = "com.nexora.mobile.action.PAUSE"
        const val ACTION_RESUME = "com.nexora.mobile.action.RESUME"
        const val ACTION_CANCEL = "com.nexora.mobile.action.CANCEL"
        const val ACTION_DOWNLOAD = "com.nexora.mobile.action.DOWNLOAD"

        const val EXTRA_RECEIVER_ID = "receiver_id"
        const val EXTRA_URIS = "uris"
        const val EXTRA_JOB_ID = "job_id"
        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_FILE_ID = "file_id"
        const val EXTRA_NAME = "name"
        const val EXTRA_MIME = "mime"
        const val EXTRA_SIZE = "size"
        const val EXTRA_SHA256 = "sha256"

        fun startUpload(context: Context, receiverId: String, uris: List<Uri>) {
            val intent = Intent(context, TransferService::class.java)
                .setAction(ACTION_UPLOAD)
                .putExtra(EXTRA_RECEIVER_ID, receiverId)
                .putStringArrayListExtra(EXTRA_URIS, ArrayList(uris.map { it.toString() }))
            context.startForegroundService(intent)
        }

        fun control(context: Context, action: String, jobId: String) {
            val intent = Intent(context, TransferService::class.java)
                .setAction(action)
                .putExtra(EXTRA_JOB_ID, jobId)
            context.startForegroundService(intent)
        }

        fun startDownload(context: Context, request: DownloadRequest) {
            val intent = Intent(context, TransferService::class.java)
                .setAction(ACTION_DOWNLOAD)
                .putExtra(EXTRA_SESSION_ID, request.sessionId)
                .putExtra(EXTRA_FILE_ID, request.fileId)
                .putExtra(EXTRA_NAME, request.name)
                .putExtra(EXTRA_MIME, request.mimeType)
                .putExtra(EXTRA_SIZE, request.sizeBytes)
                .putExtra(EXTRA_SHA256, request.sha256)
            context.startForegroundService(intent)
        }

        fun formatSpeed(bytesPerSecond: Long): String = when {
            bytesPerSecond >= 1_000_000 -> String.format("%.1f MB/s", bytesPerSecond / 1_000_000.0)
            bytesPerSecond >= 1_000 -> String.format("%.0f KB/s", bytesPerSecond / 1_000.0)
            else -> "$bytesPerSecond B/s"
        }
    }
}
