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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.nexora.mobile.AppContainer
import com.nexora.mobile.data.ApiException
import com.nexora.mobile.data.TransferSession
import com.nexora.mobile.ui.components.ErrorLine
import com.nexora.mobile.ui.components.ScreenHeader
import com.nexora.mobile.ui.components.formatBytes
import com.nexora.mobile.ui.components.prettyStatus
import kotlinx.coroutines.launch
import java.io.IOException

/** Sessions this phone sent or received, from GET /transfers. */
@Composable
fun HistoryScreen(container: AppContainer) {
    val scope = rememberCoroutineScope()
    var sessions by remember { mutableStateOf<List<TransferSession>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val myId = container.store.clientId

    fun reload() {
        loading = true
        scope.launch {
            try {
                sessions = container.transfers.list(limit = 100).items.sortedByDescending { it.createdAt }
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

    LazyColumn(modifier = Modifier.fillMaxWidth()) {
        item { ScreenHeader("History", "Transfers this phone sent or received.") }
        item {
            Column(modifier = Modifier.padding(horizontal = 20.dp)) {
                OutlinedButton(onClick = { reload() }, enabled = !loading) { Text(if (loading) "Loading…" else "Refresh") }
                ErrorLine(error)
                Spacer(Modifier.height(8.dp))
            }
        }
        if (sessions.isEmpty() && !loading && error == null) {
            item { Text("No transfers yet.", modifier = Modifier.padding(horizontal = 20.dp)) }
        }
        items(sessions, key = { it.id }) { session ->
            val outgoing = session.senderId == myId
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp),
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row {
                        Text(
                            if (outgoing) "Sent" else "Received",
                            style = MaterialTheme.typography.titleMedium,
                            modifier = Modifier.fillMaxWidth(0.6f),
                        )
                        Text(prettyStatus(session.status), style = MaterialTheme.typography.labelLarge)
                    }
                    Text(
                        "${session.files.size} file(s) · ${formatBytes(session.transferredBytes.toLongOrZero())} of ${formatBytes(session.totalBytes.toLongOrZero())}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                    Text(session.createdAt.take(19).replace('T', ' '), style = MaterialTheme.typography.bodySmall)
                    session.files.forEach { file ->
                        Text(
                            "· ${file.name} (${prettyStatus(file.status)})",
                            style = MaterialTheme.typography.bodySmall,
                            maxLines = 1,
                        )
                    }
                    session.failureReason?.let {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        }
        item { Spacer(Modifier.height(24.dp)) }
    }
}

private fun String.toLongOrZero(): Long = toLongOrNull() ?: 0L
