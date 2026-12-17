package com.nexora.mobile.transfer

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.io.IOException

/** Copies a verified file into the public Downloads folder under NEXORA/. */
object DownloadsSaver {
    private const val SUBFOLDER = "NEXORA"

    /** Returns a human-readable location of the saved file. */
    fun save(context: Context, displayName: String, mimeType: String, source: File): String {
        val name = sanitizeName(displayName)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            saveWithMediaStore(context, name, mimeType, source)
        } else {
            saveLegacy(name, source)
        }
    }

    private fun saveWithMediaStore(context: Context, name: String, mimeType: String, source: File): String {
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, mimeType)
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/$SUBFOLDER")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IOException("Could not create the file in Downloads")
        try {
            val out = resolver.openOutputStream(uri) ?: throw IOException("Could not open the Downloads file for writing")
            out.use { stream -> source.inputStream().use { it.copyTo(stream) } }
            val done = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
            resolver.update(uri, done, null, null)
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
        return "Downloads/$SUBFOLDER/$name"
    }

    @Suppress("DEPRECATION")
    private fun saveLegacy(name: String, source: File): String {
        val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), SUBFOLDER)
        if (!dir.exists() && !dir.mkdirs()) throw IOException("Could not create ${dir.path}")
        val dest = uniqueFile(dir, name)
        source.copyTo(dest, overwrite = false)
        return dest.path
    }

    private fun uniqueFile(dir: File, name: String): File {
        var candidate = File(dir, name)
        var counter = 1
        val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
        while (candidate.exists()) {
            candidate = File(dir, "${name.substring(0, dot)} ($counter)${name.substring(dot)}")
            counter++
        }
        return candidate
    }

    /** Removes path separators and control characters from a file name supplied by the other device. */
    fun sanitizeName(raw: String): String {
        val cleaned = raw.map { c -> if (c == '/' || c == '\\' || c.isISOControl()) '_' else c }
            .joinToString("")
            .trim()
            .trimStart('.')
            .take(200)
        return cleaned.ifEmpty { "received-file" }
    }
}
