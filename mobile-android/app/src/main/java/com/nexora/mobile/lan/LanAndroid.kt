package com.nexora.mobile.lan

import android.content.Context
import android.net.Uri
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.nexora.mobile.transfer.DownloadsSaver
import com.nexora.mobile.transfer.LocalFiles
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.util.UUID

/**
 * Android-only wiring for the LAN feature: where state lives, how laptops are reached, and how files are read
 * and published. The protocol logic itself is in the rest of this package and is unit tested on the JVM.
 */
object LanAndroid {
    private const val PREFS_FILE = "nexora_lan_prefs"
    private const val KEY_REGISTRY = "lan_registry"

    /** Paired laptops and the phone's device id. Encrypted at rest with a Keystore key. */
    fun registry(context: Context): LanLaptopRegistry {
        val prefs = EncryptedSharedPreferences.create(
            context.applicationContext,
            PREFS_FILE,
            MasterKey.Builder(context.applicationContext).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
        return LanLaptopRegistry(
            read = { prefs.getString(KEY_REGISTRY, null) },
            write = { value -> prefs.edit().apply { if (value == null) remove(KEY_REGISTRY) else putString(KEY_REGISTRY, value) }.apply() },
        )
    }

    fun newPhoneDeviceId(): String = "phone-" + UUID.randomUUID().toString().replace("-", "").take(16)

    /** Pinned client for a paired laptop, at its last known address. Fails clearly when no address is known yet. */
    fun clientFor(laptop: LanLaptop): LanClient {
        val address = laptop.lastAddress ?: throw IOException("Laptop not found on this network yet. Open Nearby to look again.")
        return clientAt(laptop.fingerprint, address, laptop.port)
    }

    fun clientAt(fingerprint: String, address: String, port: Int): LanClient =
        LanClient(PinnedTls.client(fingerprint), "https://$address:$port/lan/v1")

    /** Opens the bytes of an upload through the content resolver. The caller closes the source. */
    fun openSource(context: Context, job: LanJob): LanSource {
        val uri = Uri.parse(job.sourceRef ?: throw IOException("No file for this job"))
        val pfd = context.contentResolver.openFileDescriptor(uri, "r")
            ?: throw IOException("The file is no longer available. Choose it again.")
        val input = FileInputStream(pfd.fileDescriptor)
        val closer = AutoCloseable {
            input.close()
            pfd.close()
        }
        return DescriptorLanSource.fromInput(input, job.sizeBytes, closer)
    }

    /** SHA-256 of a picked document, read once before the job is queued. Call from a background thread. */
    fun sha256(context: Context, uri: Uri, size: Long): String {
        val pfd = context.contentResolver.openFileDescriptor(uri, "r")
            ?: throw IOException("The file is no longer available. Choose it again.")
        return pfd.use { descriptor ->
            FileInputStream(descriptor.fileDescriptor).channel.use { channel ->
                val source = DescriptorLanSource(channel, AutoCloseable {}, size)
                LanTransferEngine.sha256Of(source)
            }
        }
    }

    /** Moves a verified download into Downloads/NEXORA and returns the location shown to the user. */
    fun publish(context: Context, file: File, job: LanJob): String =
        DownloadsSaver.save(context, job.fileName, job.mimeType, file)

    /** Describes a picked document: name, size and type. Keeps read access across restarts when the provider allows it. */
    fun describe(context: Context, uri: Uri): LanPickedFile {
        val info = LocalFiles.describe(context, uri)
        try {
            context.contentResolver.takePersistableUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
            // Some providers do not allow it. The file can still be sent now; a later resume may need it picked again.
        }
        return LanPickedFile(uri.toString(), info.name, info.mimeType, info.sizeBytes)
    }
}

data class LanPickedFile(val uri: String, val name: String, val mimeType: String, val sizeBytes: Long)
