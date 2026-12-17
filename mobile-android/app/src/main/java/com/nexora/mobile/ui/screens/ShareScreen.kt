package com.nexora.mobile.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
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
import com.nexora.mobile.data.PairedClient
import com.nexora.mobile.transfer.Direction
import com.nexora.mobile.transfer.TransferHub
import com.nexora.mobile.transfer.TransferService
import com.nexora.mobile.ui.components.ErrorLine
import com.nexora.mobile.ui.components.JobCard
import com.nexora.mobile.ui.components.ScreenHeader
import kotlinx.coroutines.launch
import java.io.IOException

private val PICKABLE_MIME_TYPES = arrayOf("image/*", "video/*", "application/*", "text/*")

/** Pick files (SAF), choose a paired laptop, send. Progress comes from the foreground service's jobs. */
@Composable
fun ShareScreen(container: AppContainer) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var laptops by remember { mutableStateOf<List<PairedClient>>(emptyList()) }
    var selectedId by remember { mutableStateOf<String?>(null) }
    var picked by remember { mutableStateOf<List<Uri>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    val jobs by TransferHub.jobs.collectAsState()

    fun reloadLaptops() {
        scope.launch {
            try {
                laptops = container.auth.listClients().filter { it.platform == "WINDOWS" && it.revokedAt == null }
                error = null
            } catch (e: ApiException) {
                error = e.message
            } catch (e: IOException) {
                error = "Cannot reach the server to load your laptops."
            }
        }
    }

    LaunchedEffect(Unit) { reloadLaptops() }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        picked = uris
        uris.forEach { uri ->
            try {
                // Keep read access for the background service after this screen goes away.
                context.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (e: SecurityException) {
                // Some providers do not support persistable grants; the transfer may still work while the app is open.
            }
        }
    }

    val uploads = jobs.values.filter { it.direction == Direction.UPLOAD }.sortedByDescending { it.id }

    LazyColumn(modifier = Modifier.fillMaxWidth()) {
        item { ScreenHeader("Share", "Send photos, videos and documents to a paired laptop.") }

        item {
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.padding(horizontal = 20.dp)) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("1. Choose files", style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(
                        onClick = { picker.launch(PICKABLE_MIME_TYPES) },
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text(if (picked.isEmpty()) "Choose files" else "Change selection") }
                    Text(
                        if (picked.isEmpty()) "No files selected" else "${picked.size} file(s) selected",
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                }
            }
            Spacer(Modifier.height(12.dp))
        }

        item {
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.padding(horizontal = 20.dp)) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("2. Choose a laptop", style = MaterialTheme.typography.titleMedium)
                    if (laptops.isEmpty()) {
                        Text(
                            "No paired laptops found. Pair from the Pair tab, or check the Windows app.",
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(top = 6.dp),
                        )
                    }
                    laptops.forEach { laptop ->
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                            RadioButton(selected = selectedId == laptop.id, onClick = { selectedId = laptop.id })
                            Text(laptop.name, style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                    OutlinedButton(onClick = { reloadLaptops() }, modifier = Modifier.padding(top = 4.dp)) { Text("Refresh laptops") }
                }
            }
            Spacer(Modifier.height(12.dp))
        }

        item {
            Column(modifier = Modifier.padding(horizontal = 20.dp)) {
                if (!container.store.isPaired) {
                    Text(
                        "This phone is not paired yet. Sending needs pairing from the Pair tab.",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                ErrorLine(error)
                Button(
                    enabled = selectedId != null && picked.isNotEmpty() && container.store.isPaired,
                    onClick = {
                        val receiver = selectedId ?: return@Button
                        try {
                            TransferService.startUpload(context, receiver, picked)
                            picked = emptyList()
                            error = null
                        } catch (e: Exception) {
                            error = e.message ?: "Could not start the transfer"
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("3. Send") }
            }
            Spacer(Modifier.height(16.dp))
        }

        if (uploads.isNotEmpty()) {
            item {
                Text(
                    "Sending",
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                )
            }
        }
        items(uploads, key = { it.id }) { job ->
            JobCard(
                job = job,
                onPause = { TransferService.control(context, TransferService.ACTION_PAUSE, job.id) },
                onResume = { TransferService.control(context, TransferService.ACTION_RESUME, job.id) },
                onCancel = { TransferService.control(context, TransferService.ACTION_CANCEL, job.id) },
            )
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}
