package com.nexora.mobile.transfer

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.IOException

/** Reads display name, size and MIME type for a document-picker URI. */
object LocalFiles {
    private val MIME_PATTERN = Regex("^[a-zA-Z0-9.+-]+/[a-zA-Z0-9.+*-]+$")

    fun describe(context: Context, uri: Uri): LocalFile {
        var name: String? = null
        var size = -1L
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
            ?.use { cursor ->
                if (cursor.moveToFirst()) {
                    name = cursor.getString(0)
                    if (!cursor.isNull(1)) size = cursor.getLong(1)
                }
            }
        if (size < 0) {
            size = context.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize } ?: -1L
        }
        if (size < 0) throw IOException("Cannot read the size of ${name ?: "a file"}")

        val mime = context.contentResolver.getType(uri)
            ?.takeIf { it.length <= 127 && MIME_PATTERN.matches(it) }
            ?: "application/octet-stream"

        return LocalFile(
            uriString = uri.toString(),
            name = (name ?: uri.lastPathSegment ?: "file").take(255),
            mimeType = mime,
            sizeBytes = size,
        )
    }
}
