package com.nexora.mobile.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.nexora.mobile.AppContainer
import com.nexora.mobile.data.ApiException
import com.nexora.mobile.transfer.InvalidPairingPayloadException
import com.nexora.mobile.ui.components.ErrorLine
import com.nexora.mobile.ui.components.ScreenHeader
import kotlinx.coroutines.launch
import java.io.IOException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Pairing: scan the QR code shown by the Windows app. The payload is {"v":1,"app":"nexora","token":"..."};
 * the phone redeems the one-time token and stores the returned credential in encrypted storage.
 */
@Composable
fun PairScreen(container: AppContainer) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var cameraGranted by remember {
        mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
    }
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        cameraGranted = granted
    }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var paired by remember { mutableStateOf(container.store.isPaired) }
    var scanning by remember { mutableStateOf(false) }

    Column(modifier = Modifier.padding(bottom = 16.dp)) {
        ScreenHeader("Pair", "On your laptop open NEXORA, show the pairing QR code, then scan it here.")

        Column(modifier = Modifier.padding(horizontal = 20.dp)) {
            if (paired && !scanning) {
                Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text("This phone is paired", style = MaterialTheme.typography.titleMedium)
                        Text(
                            "Name: ${container.store.clientName ?: "Android phone"}",
                            style = MaterialTheme.typography.bodySmall,
                        )
                        Spacer(Modifier.height(8.dp))
                        OutlinedButton(onClick = { scanning = true; message = null }, modifier = Modifier.fillMaxWidth()) {
                            Text("Pair again")
                        }
                        OutlinedButton(
                            onClick = {
                                container.store.clearPairing()
                                paired = false
                                message = "Pairing was removed from this phone. Revoke the phone on the laptop as well."
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("Forget pairing on this phone") }
                    }
                }
            } else if (!cameraGranted) {
                Text("Camera access is needed to read the QR code.", style = MaterialTheme.typography.bodyMedium)
                Spacer(Modifier.height(8.dp))
                Button(onClick = { permissionLauncher.launch(Manifest.permission.CAMERA) }, modifier = Modifier.fillMaxWidth()) {
                    Text("Allow camera")
                }
            } else {
                QrScanner(
                    enabled = !busy,
                    onCode = { raw ->
                        busy = true
                        message = null
                        scope.launch {
                            try {
                                container.pairing.completePairing(raw)
                                paired = true
                                scanning = false
                                message = "Paired. You can now send files to this laptop."
                            } catch (e: InvalidPairingPayloadException) {
                                message = e.message
                            } catch (e: ApiException) {
                                message = e.message
                            } catch (e: IOException) {
                                message = "Cannot reach the server to complete pairing."
                            } finally {
                                busy = false
                            }
                        }
                    },
                )
                Spacer(Modifier.height(8.dp))
                Text(if (busy) "Pairing…" else "Point the camera at the QR code.", style = MaterialTheme.typography.bodySmall)
                if (paired) {
                    OutlinedButton(onClick = { scanning = false }, modifier = Modifier.fillMaxWidth()) { Text("Cancel") }
                }
            }
            ErrorLine(message)
        }
    }
}

/**
 * Camera preview with ML Kit QR detection. Reports the first readable value on each frame; the caller
 * decides what to do with it. [enabled] = false pauses analysis while a request is in flight.
 */
@Composable
internal fun QrScanner(enabled: Boolean, onCode: (String) -> Unit) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val currentOnCode by rememberUpdatedState(onCode)
    val currentEnabled by rememberUpdatedState(enabled)
    val scanner = remember {
        BarcodeScanning.getClient(
            BarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build(),
        )
    }
    val analysisExecutor: ExecutorService = remember { Executors.newSingleThreadExecutor() }
    DisposableEffect(Unit) {
        onDispose {
            scanner.close()
            analysisExecutor.shutdown()
        }
    }

    AndroidView(
        modifier = Modifier
            .fillMaxWidth()
            .height(320.dp),
        factory = { ctx ->
            PreviewView(ctx).also { previewView ->
                val providerFuture = ProcessCameraProvider.getInstance(ctx)
                providerFuture.addListener({
                    val provider = providerFuture.get()
                    val preview = Preview.Builder().build().also {
                        it.surfaceProvider = previewView.surfaceProvider
                    }
                    val analysis = ImageAnalysis.Builder()
                        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                        .build()
                    analysis.setAnalyzer(analysisExecutor) { imageProxy ->
                        val mediaImage = imageProxy.image
                        if (mediaImage == null || !currentEnabled) {
                            imageProxy.close()
                            return@setAnalyzer
                        }
                        val input = InputImage.fromMediaImage(mediaImage, imageProxy.imageInfo.rotationDegrees)
                        scanner.process(input)
                            .addOnSuccessListener { codes ->
                                codes.firstNotNullOfOrNull { it.rawValue }?.let { currentOnCode(it) }
                            }
                            .addOnCompleteListener { imageProxy.close() }
                    }
                    provider.unbindAll()
                    provider.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
                }, ContextCompat.getMainExecutor(ctx))
            }
        },
    )
}
