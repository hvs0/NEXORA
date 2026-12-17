package com.nexora.mobile.ui.screens

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.nexora.mobile.AppContainer
import com.nexora.mobile.lan.InvalidLanPayloadException
import com.nexora.mobile.lan.LanAndroid
import com.nexora.mobile.lan.LanDeviceCandidate
import com.nexora.mobile.lan.LanDirection
import com.nexora.mobile.lan.LanDiscovery
import com.nexora.mobile.lan.LanJob
import com.nexora.mobile.lan.LanJobState
import com.nexora.mobile.lan.LanLaptop
import com.nexora.mobile.lan.LanOffer
import com.nexora.mobile.lan.LanPairing
import com.nexora.mobile.lan.LanPairingPayload
import com.nexora.mobile.lan.LanPairingFailed
import com.nexora.mobile.lan.LanQrPayload
import com.nexora.mobile.lan.LanText
import com.nexora.mobile.lan.LanTransferService
import com.nexora.mobile.ui.components.ErrorLine
import com.nexora.mobile.ui.components.ScreenHeader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.UUID

/**
 * Local network transfers: pair a laptop by QR code, see which paired laptops are reachable right now, send files
 * to a laptop, download files it offers, and follow every job with its real progress.
 *
 * Nothing is shown as online unless the laptop was seen on this network with the same certificate fingerprint it
 * was paired with. A different fingerprint is shown as a warning and is never used.
 */
@Composable
fun NearbyScreen(container: AppContainer) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val registry = container.lanRegistry
    val runner = container.lanRunner
    val jobs by runner.jobsFlow.collectAsState()
    val speeds by runner.speedsFlow.collectAsState()

    var laptops by remember { mutableStateOf(registry.laptops()) }
    val seen = remember { mutableStateMapOf<String, LanDeviceCandidate>() }
    var discoveryRound by remember { mutableIntStateOf(0) }
    DisposableEffect(discoveryRound) {
        seen.clear()
        val discovery = LanDiscovery(
            context,
            onFound = { candidate -> seen[candidate.deviceId] = candidate },
            onLost = { discoveryRound++ }, // the service went away: start a fresh browse
        )
        discovery.start()
        onDispose { discovery.stop() }
    }

    // Keep each paired laptop's address current while it is on this network, so transfers reach it.
    LaunchedEffect(seen.values.toList()) {
        for (laptop in registry.laptops()) {
            val found = seen[laptop.id] ?: continue
            if (found.fingerprint == laptop.fingerprint && (found.host != laptop.lastAddress || found.port != laptop.port)) {
                registry.save(laptop.copy(lastAddress = found.host, port = found.port))
            }
        }
        laptops = registry.laptops()
    }

    var message by remember { mutableStateOf<String?>(null) }
    var scanning by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf<LanPairingPayload?>(null) }
    var typedCode by remember { mutableStateOf("") }
    var pairWaiting by remember { mutableStateOf(false) }
    var sendTo by remember { mutableStateOf<String?>(null) }
    val offers = remember { mutableStateMapOf<String, List<LanOffer>>() }
    var loadingOffersFor by remember { mutableStateOf<String?>(null) }

    val cameraGranted = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED
    var hasCamera by remember { mutableStateOf(cameraGranted) }
    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { hasCamera = it }
    val notificationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }

    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        val laptopId = sendTo
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        val laptop = laptopId?.let { registry.laptop(it) }
        if (laptop == null) {
            message = "Choose a laptop to send to first."
            return@rememberLauncherForActivityResult
        }
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    for (uri in uris) {
                        val picked = LanAndroid.describe(context, uri)
                        val sha = LanAndroid.sha256(context, Uri.parse(picked.uri), picked.sizeBytes)
                        runner.enqueue(
                            LanJob(
                                id = UUID.randomUUID().toString(),
                                direction = LanDirection.SEND,
                                laptopId = laptop.id,
                                laptopName = laptop.name,
                                fileName = picked.name,
                                sizeBytes = picked.sizeBytes,
                                sha256 = sha,
                                mimeType = picked.mimeType,
                                sourceRef = picked.uri,
                            ),
                        )
                    }
                }
                message = "Queued ${uris.size} file(s) for ${laptop.name}."
                startService(context, notificationLauncher::launch)
            } catch (e: IOException) {
                message = e.message ?: "Could not read the file."
            }
        }
    }

    Column(modifier = Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
        ScreenHeader("Nearby", "Laptops on this Wi-Fi that you paired with NEXORA. Files stay on your local network.")
        Column(modifier = Modifier.padding(horizontal = 20.dp)) {
            BatteryCard()
            Spacer(Modifier.height(12.dp))

            SectionTitle("Paired laptops")
            if (laptops.isEmpty()) {
                Text("No laptop paired yet. Open NEXORA on the laptop, show the pairing code, then pair below.", style = MaterialTheme.typography.bodyMedium)
            }
            laptops.forEach { laptop ->
                val found = seen[laptop.id]
                val status = when {
                    found == null -> "Not found on this network"
                    found.fingerprint != laptop.fingerprint -> "Warning: this laptop presents a different certificate. Pair it again before sending."
                    else -> "Online at ${found.host}"
                }
                Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        Text(laptop.name, style = MaterialTheme.typography.titleMedium)
                        Text(status, style = MaterialTheme.typography.bodySmall)
                        Text("Fingerprint ${LanText.shortFingerprint(laptop.fingerprint)}", style = MaterialTheme.typography.bodySmall)
                        Spacer(Modifier.height(8.dp))
                        val reachable = found != null && found.fingerprint == laptop.fingerprint
                        Row {
                            OutlinedButton(
                                enabled = reachable,
                                onClick = { sendTo = laptop.id; pickFiles.launch(arrayOf("*/*")) },
                            ) { Text("Send files") }
                            OutlinedButton(
                                enabled = reachable && loadingOffersFor == null,
                                onClick = {
                                    loadingOffersFor = laptop.id
                                    scope.launch {
                                        try {
                                            val list = withContext(Dispatchers.IO) {
                                                LanAndroid.clientFor(laptop).listOffers(registry.credentialFor(laptop))
                                            }
                                            offers[laptop.id] = list
                                            message = if (list.isEmpty()) "${laptop.name} has nothing to share right now." else null
                                        } catch (e: IOException) {
                                            message = "Could not reach ${laptop.name}. ${e.message.orEmpty()}".trim()
                                        } finally {
                                            loadingOffersFor = null
                                        }
                                    }
                                },
                            ) { Text("Files from laptop") }
                        }
                        offers[laptop.id]?.forEach { offer ->
                            offer.files.forEach { file ->
                                Row(modifier = Modifier.fillMaxWidth().padding(top = 6.dp)) {
                                    Text("${file.name} · ${LanText.human(file.size)}", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(end = 8.dp))
                                    OutlinedButton(onClick = {
                                        startService(context, notificationLauncher::launch)
                                        runner.enqueue(
                                            LanJob(
                                                id = UUID.randomUUID().toString(),
                                                direction = LanDirection.RECEIVE,
                                                laptopId = laptop.id,
                                                laptopName = laptop.name,
                                                fileName = file.name,
                                                sizeBytes = file.size,
                                                sha256 = file.sha256,
                                                mimeType = "application/octet-stream",
                                                offerId = offer.offerId,
                                                offerFileId = file.fileId,
                                            ),
                                        )
                                    }) { Text("Download") }
                                }
                            }
                        }
                        OutlinedButton(
                            onClick = {
                                registry.forget(laptop.id)
                                laptops = registry.laptops()
                                offers.remove(laptop.id)
                                message = "${laptop.name} was removed from this phone. Remove it on the laptop too."
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("Forget this laptop") }
                    }
                }
                Spacer(Modifier.height(8.dp))
            }

            SectionTitle("Pair a laptop")
            when {
                pending != null -> {
                    val payload = pending!!
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Text("Pair with ${payload.name}?", style = MaterialTheme.typography.titleMedium)
                            Text("Check this fingerprint matches the one on the laptop screen:", style = MaterialTheme.typography.bodySmall)
                            Text(LanText.shortFingerprint(payload.fingerprint), style = MaterialTheme.typography.titleSmall)
                            Spacer(Modifier.height(10.dp))
                            if (pairWaiting) {
                                Text("Waiting for you to confirm on the laptop…", style = MaterialTheme.typography.bodyMedium)
                                LinearProgressIndicator(modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                            } else {
                                Button(onClick = {
                                    pairWaiting = true
                                    message = null
                                    scope.launch {
                                        try {
                                            val laptop = LanPairing.pair(
                                                payload = payload,
                                                phoneDeviceId = registry.phoneDeviceId { LanAndroid.newPhoneDeviceId() },
                                                phoneName = android.os.Build.MODEL ?: "Android phone",
                                                clientFor = { address, port -> LanAndroid.clientAt(payload.fingerprint, address, port) },
                                                onWaiting = { },
                                            )
                                            registry.save(laptop)
                                            laptops = registry.laptops()
                                            pending = null
                                            message = "Paired with ${laptop.name}."
                                        } catch (e: LanPairingFailed) {
                                            message = e.message
                                        } catch (e: IOException) {
                                            message = "Could not reach the laptop. Check both devices are on the same Wi-Fi and try again."
                                        } finally {
                                            pairWaiting = false
                                        }
                                    }
                                }, modifier = Modifier.fillMaxWidth()) { Text("Confirm pairing") }
                                OutlinedButton(onClick = { pending = null }, modifier = Modifier.fillMaxWidth()) { Text("Cancel") }
                            }
                        }
                    }
                }
                scanning && hasCamera -> {
                    QrScanner(enabled = pending == null) { raw ->
                        if (!scanning) return@QrScanner
                        scanning = false
                        try {
                            pending = LanQrPayload.parse(raw)
                            message = null
                        } catch (e: InvalidLanPayloadException) {
                            message = e.message
                        }
                    }
                    OutlinedButton(onClick = { scanning = false }, modifier = Modifier.fillMaxWidth()) { Text("Cancel scan") }
                }
                !hasCamera -> {
                    Text("Camera access is needed to read the laptop's pairing code.", style = MaterialTheme.typography.bodyMedium)
                    Button(onClick = { cameraLauncher.launch(Manifest.permission.CAMERA) }, modifier = Modifier.fillMaxWidth()) { Text("Allow camera") }
                }
                else -> {
                    Button(onClick = { scanning = true; message = null }, modifier = Modifier.fillMaxWidth()) { Text("Scan pairing code") }
                    Text("Can't scan? Paste the code text shown on the laptop.", style = MaterialTheme.typography.bodySmall)
                    OutlinedTextField(
                        value = typedCode,
                        onValueChange = { typedCode = it },
                        modifier = Modifier.fillMaxWidth(),
                        minLines = 2,
                        label = { Text("Pairing code text") },
                    )
                    OutlinedButton(
                        onClick = {
                            try {
                                pending = LanQrPayload.parse(typedCode)
                                typedCode = ""
                                message = null
                            } catch (e: InvalidLanPayloadException) {
                                message = e.message
                            }
                        },
                        enabled = typedCode.isNotBlank(),
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text("Use typed code") }
                }
            }

            SectionTitle("Transfers")
            if (jobs.isEmpty()) {
                Text("No transfers yet.", style = MaterialTheme.typography.bodyMedium)
            }
            jobs.sortedByDescending { it.updatedAt }.forEach { job ->
                JobCard(job, speeds[job.id] ?: 0L, onPause = { runner.pause(job.id) }, onResume = {
                    startService(context, notificationLauncher::launch)
                    runner.resume(job.id)
                }, onCancel = { runner.cancel(job.id) })
                Spacer(Modifier.height(8.dp))
            }

            ErrorLine(message)
        }
    }
}

@Composable
private fun JobCard(job: LanJob, bytesPerSecond: Long, onPause: () -> Unit, onResume: () -> Unit, onCancel: () -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(job.fileName, style = MaterialTheme.typography.titleSmall)
            Text(
                "${if (job.direction == LanDirection.SEND) "To" else "From"} ${job.laptopName} · ${LanText.stateLabel(job)}",
                style = MaterialTheme.typography.bodySmall,
            )
            if (job.state != LanJobState.QUEUED) {
                LinearProgressIndicator(
                    progress = { LanText.percent(job) / 100f },
                    modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                )
                Text(LanText.bytesLine(job), style = MaterialTheme.typography.bodySmall)
            }
            if (job.state == LanJobState.ACTIVE) {
                Text(LanText.speedText(bytesPerSecond), style = MaterialTheme.typography.bodySmall)
                LanText.remainingText(job, bytesPerSecond)?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            }
            if (job.state == LanJobState.COMPLETED && job.savedAs != null) {
                Text("Saved to ${job.savedAs}", style = MaterialTheme.typography.bodySmall)
            }
            if (job.state == LanJobState.FAILED || job.state == LanJobState.INTERRUPTED) {
                Text(job.message, style = MaterialTheme.typography.bodySmall)
            }
            Row(modifier = Modifier.padding(top = 6.dp)) {
                if (LanText.canPause(job)) OutlinedButton(onClick = onPause) { Text("Pause") }
                if (job.state == LanJobState.PAUSED || job.state == LanJobState.INTERRUPTED) {
                    Button(onClick = onResume) { Text("Resume") }
                }
                if (LanText.canCancel(job)) OutlinedButton(onClick = onCancel) { Text("Cancel") }
            }
        }
    }
}

@Composable
private fun BatteryCard() {
    val context = LocalContext.current
    val power = context.getSystemService(PowerManager::class.java)
    val exempt = power.isIgnoringBatteryOptimizations(context.packageName)
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(
                if (exempt) "Battery: unrestricted, long transfers can continue in the background."
                else "Battery: optimization may pause long transfers when the screen is off.",
                style = MaterialTheme.typography.bodySmall,
            )
            if (!exempt) {
                OutlinedButton(onClick = {
                    context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }, modifier = Modifier.fillMaxWidth()) { Text("Open battery settings") }
            }
        }
    }
}

@Composable
private fun SectionTitle(text: String) {
    Spacer(Modifier.height(12.dp))
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(bottom = 6.dp))
}

/** Starts the transfer service. On Android 13+ asks for notification permission first, but the transfer runs either way. */
private fun startService(context: android.content.Context, requestNotifications: (String) -> Unit) {
    if (Build.VERSION.SDK_INT >= 33 &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
    ) {
        requestNotifications(Manifest.permission.POST_NOTIFICATIONS)
    }
    LanTransferService.start(context)
}
