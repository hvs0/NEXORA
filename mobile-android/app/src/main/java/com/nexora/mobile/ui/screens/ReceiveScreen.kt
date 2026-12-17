package com.nexora.mobile.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.nexora.mobile.AppContainer
import com.nexora.mobile.data.ApiException
import com.nexora.mobile.data.TransferFile
import com.nexora.mobile.data.TransferSession
import com.nexora.mobile.transfer.Direction
import com.nexora.mobile.transfer.DownloadRequest
import com.nexora.mobile.transfer.TransferHub
import com.nexora.mobile.transfer.TransferService
import com.nexora.mobile.ui.components.ErrorLine
import com.nexora.mobile.ui.components.JobCard
import com.nexora.mobile.ui.components.ScreenHeader
import com.nexora.mobile.ui.components.formatBytes
import kotlinx.coroutines.launch
import java.io.IOException

/** Lists COMPLETED files sent to this phone and downloads them (Range-resumable, SHA-256 verified). */
@Composable
fun ReceiveScreen(container: AppContainer) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var sessions by remember { mutableStateOf<List<TransferSession>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val jobs by TransferHub.jobs.collectAsState()
    val myId = container.store.clientId

    fun reload() {
        loading = true
        scope.launch {
            try {
                sessions = container.transfers.list().items
                error = null
            } catch (e: ApiException) {
                error = e.message
            } catch (e: IOException) {
                error = "Cannot reach the server."
            } finally {
                loading = false
            }
        }
    }

    LaunchedEffect(Unit) { reload() }

    // Only files addressed to this phone that the server has verified.
    val receivable: List<Pair<TransferSession, TransferFile>> = sessions
        .filter { it.receiverId == myId }
        .flatMap { session -> session.files.filter { it.status == "COMPLETED" }.map { session to it } }

    val downloads = jobs.values.filter { it.direction == Direction.DOWNLOAD }.sortedByDescending { it.id }

    LazyColumn(modifier = Modifier.fillMaxWidth()) {
        item {
            ScreenHeader("Receive", "Files your laptop sent to this phone. Downloads go to your Downloads/NEXORA folder.")
        }
        item {
            Row(modifier = Modifier.padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = { reload() }, enabled = !loading) { Text(if (loading) "Loading…" else "Refresh") }
            }
            ErrorLine(error)
            Spacer(Modifier.height(8.dp))
        }
        if (downloads.isNotEmpty()) {
            item { Text("Downloads", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) }
            items(downloads, key = { it.id }) { job ->
                JobCard(
                    job = job,
                    onPause = { TransferService.control(context, TransferService.ACTION_PAUSE, job.id) },
                    onResume = { TransferService.control(context, TransferService.ACTION_RESUME, job.id) },
                    onCancel = { TransferService.control(context, TransferService.ACTION_CANCEL, job.id) },
                )
            }
        }
        item { Text("Available", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) }
        if (receivable.isEmpty() && !loading) {
            item {
                Text(
                    "Nothing to download yet.",
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.padding(horizontal = 20.dp),
                )
            }
        }
        items(receivable, key = { it.second.id }) { (session, file) ->
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.padding(end = 8.dp)) {
                        Text(file.name, style = MaterialTheme.typography.titleMedium, maxLines = 1)
                        Text(
                            "${formatBytes(file.sizeBytes.toLongOrZero())} · ${file.mimeType}",
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    TextButton(onClick = {
                        try {
                            TransferService.startDownload(
                                context,
                                DownloadRequest(
                                    sessionId = session.id,
                                    fileId = file.id,
                                    name = file.name,
                                    mimeType = file.mimeType,
                                    sizeBytes = file.sizeBytes.toLongOrZero(),
                                    sha256 = file.sha256,
                                ),
                            )
                        } catch (e: Exception) {
                            error = e.message ?: "Could not start the download"
                        }
                    }) { Text("Download") }
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

private fun String.toLongOrZero(): Long = toLongOrNull() ?: 0L
