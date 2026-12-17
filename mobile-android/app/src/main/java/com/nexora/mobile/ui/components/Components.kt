package com.nexora.mobile.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.nexora.mobile.transfer.Direction
import com.nexora.mobile.transfer.JobStatus
import com.nexora.mobile.transfer.TransferJob
import com.nexora.mobile.transfer.TransferService
import java.util.Locale

fun formatBytes(bytes: Long): String {
    if (bytes < 1024) return "$bytes B"
    val units = listOf("KB", "MB", "GB", "TB")
    var value = bytes / 1024.0
    var unit = 0
    while (value >= 1024 && unit < units.lastIndex) {
        value /= 1024
        unit++
    }
    return String.format(Locale.US, "%.1f %s", value, units[unit])
}

/** Short label for a server transfer status, e.g. TRANSFERRING -> "Transferring". */
fun prettyStatus(raw: String): String =
    raw.lowercase(Locale.US).replace('_', ' ').replaceFirstChar { it.uppercase(Locale.US) }

@Composable
fun ScreenHeader(title: String, subtitle: String? = null) {
    Column(modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) {
        Text(title, style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.onBackground)
        if (subtitle != null) {
            Spacer(Modifier.height(4.dp))
            Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
fun ErrorLine(message: String?) {
    if (message.isNullOrBlank()) return
    Text(
        message,
        color = MaterialTheme.colorScheme.error,
        style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.padding(vertical = 4.dp),
    )
}

/** Card showing one local job with progress, speed and pause/resume/cancel controls. */
@Composable
fun JobCard(job: TransferJob, onPause: () -> Unit, onResume: () -> Unit, onCancel: () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(job.title, style = MaterialTheme.typography.titleMedium, maxLines = 1)
            Spacer(Modifier.height(2.dp))
            Text(
                buildString {
                    append(if (job.direction == Direction.UPLOAD) "Sending" else "Receiving")
                    append(" · ")
                    append(statusLabel(job.status))
                    if (job.status == JobStatus.RUNNING && job.bytesPerSecond > 0) {
                        append(" · ")
                        append(TransferService.formatSpeed(job.bytesPerSecond))
                    }
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(8.dp))
            if (job.status == JobStatus.HASHING || job.totalBytes <= 0L) {
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
            } else {
                LinearProgressIndicator(progress = { job.progress }, modifier = Modifier.fillMaxWidth())
            }
            Spacer(Modifier.height(4.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                Text(
                    "${formatBytes(job.doneBytes)} / ${formatBytes(job.totalBytes)}",
                    style = MaterialTheme.typography.bodySmall,
                )
                Row {
                    if (job.isActive) {
                        TextButton(onClick = onPause) { Text("Pause") }
                    }
                    if (job.status == JobStatus.PAUSED || job.status == JobStatus.FAILED) {
                        TextButton(onClick = onResume) { Text("Resume") }
                    }
                    if (job.status != JobStatus.DONE && job.status != JobStatus.CANCELLED) {
                        TextButton(onClick = onCancel) { Text("Cancel") }
                    }
                }
            }
            job.message?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

private fun statusLabel(status: JobStatus): String = when (status) {
    JobStatus.QUEUED -> "Queued"
    JobStatus.HASHING -> "Checking"
    JobStatus.RUNNING -> "In progress"
    JobStatus.PAUSED -> "Paused"
    JobStatus.DONE -> "Done"
    JobStatus.FAILED -> "Failed"
    JobStatus.CANCELLED -> "Cancelled"
}
