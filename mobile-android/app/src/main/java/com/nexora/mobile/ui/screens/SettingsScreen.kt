package com.nexora.mobile.ui.screens

import android.content.Intent
import android.provider.Settings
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
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import com.nexora.mobile.BuildConfig
import com.nexora.mobile.notifications.NotificationMirrorQueue
import com.nexora.mobile.ui.components.ScreenHeader
import kotlinx.coroutines.launch

/**
 * Settings: server address, account, and the notification-mirroring STUB (local selection only).
 */
@Composable
fun SettingsScreen(container: AppContainer, onSignedOut: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val store = container.store
    var server by remember { mutableStateOf(store.baseUrl) }
    var serverSaved by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf(store.mirroredPackages) }
    val captured by NotificationMirrorQueue.captured.collectAsState()
    val accessGranted = NotificationMirrorQueue.isAccessGranted(context)

    val apps = remember {
        val pm = context.packageManager
        val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        pm.queryIntentActivities(launcherIntent, 0)
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
            .filter { it.first != context.packageName }
            .distinctBy { it.first }
            .sortedBy { it.second.lowercase() }
    }

    LazyColumn(modifier = Modifier.fillMaxWidth()) {
        item { ScreenHeader("Settings") }

        item {
            SectionCard("Server") {
                OutlinedTextField(
                    value = server,
                    onValueChange = { server = it; serverSaved = false },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("API base URL") },
                    supportingText = { Text(if (serverSaved) "Saved" else "Default: ${BuildConfig.DEFAULT_BASE_URL}") },
                )
                OutlinedButton(
                    onClick = { store.baseUrl = server; serverSaved = true },
                    modifier = Modifier.padding(top = 8.dp),
                ) { Text("Save address") }
            }
        }

        item {
            SectionCard("Account") {
                Text(store.userDisplayName ?: "Signed in", style = MaterialTheme.typography.titleMedium)
                Text(store.userEmail.orEmpty(), style = MaterialTheme.typography.bodySmall)
                OutlinedButton(
                    onClick = { scope.launch { container.auth.logout(); onSignedOut() } },
                    modifier = Modifier.padding(top = 8.dp),
                ) { Text("Sign out") }
            }
        }

        item {
            SectionCard("Notification mirroring (stub)") {
                Text(
                    "Not end-to-end. Notifications from the apps you pick are captured on this phone only, into a " +
                        "temporary in-memory queue. The backend has no mirroring endpoint yet, so nothing is sent to " +
                        "the laptop.",
                    style = MaterialTheme.typography.bodySmall,
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    if (accessGranted) "Notification access: granted" else "Notification access: not granted",
                    style = MaterialTheme.typography.bodyMedium,
                )
                OutlinedButton(
                    onClick = { context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) },
                    modifier = Modifier.padding(top = 4.dp),
                ) { Text("Open notification access settings") }
                Text("Apps to capture (${selected.size} selected)", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 12.dp))
            }
        }

        items(apps, key = { it.first }) { (pkg, label) ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp),
            ) {
                Checkbox(
                    checked = pkg in selected,
                    onCheckedChange = { on ->
                        selected = if (on) selected + pkg else selected - pkg
                        store.mirroredPackages = selected
                    },
                )
                Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(start = 4.dp))
            }
        }

        item {
            SectionCard("Captured on this phone (not sent)") {
                Text("${captured.size} captured in memory (max 50)", style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = { NotificationMirrorQueue.clear() }) { Text("Clear captured") }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge)
            Spacer(Modifier.height(8.dp))
            content()
        }
    }
}
