package com.nexora.mobile.lan

import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.channels.FileChannel

/** Random-access read of the bytes to send. Works for plain files and for content-URI descriptors. */
interface LanSource : AutoCloseable {
    val size: Long

    /** Reads up to [length] bytes starting at [offset]. Returns fewer bytes only at end of file. */
    fun readAt(offset: Long, length: Int): ByteArray
}

class FileLanSource(file: File) : LanSource {
    private val raf = RandomAccessFile(file, "r")
    override val size: Long = raf.length()

    override fun readAt(offset: Long, length: Int): ByteArray {
        val bytes = ByteArray(length)
        raf.seek(offset)
        raf.readFully(bytes)
        return bytes
    }

    override fun close() = raf.close()
}

/** Reads from a descriptor opened by ContentResolver (for SAF document URIs). Positional reads need no seek state. */
class DescriptorLanSource(
    private val channel: FileChannel,
    private val closer: AutoCloseable,
    override val size: Long,
) : LanSource {
    override fun readAt(offset: Long, length: Int): ByteArray {
        val buffer = ByteBuffer.allocate(length)
        var position = offset
        while (buffer.hasRemaining()) {
            val n = channel.read(buffer, position)
            if (n < 0) break
            position += n
        }
        if (buffer.position() == 0 && length > 0) throw IOException("source ended before the declared size")
        return buffer.array().copyOf(buffer.position())
    }

    override fun close() = closer.close()

    companion object {
        /** Wraps a read-only input descriptor. The caller keeps no other reference. */
        fun fromInput(input: FileInputStream, size: Long, closer: AutoCloseable): DescriptorLanSource =
            DescriptorLanSource(input.channel, closer, size)
    }
}
