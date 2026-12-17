package com.nexora.mobile.lan

/** Wording and small calculations for the LAN screens. Pure, so the rules are unit tested. */
object LanText {

    fun stateLabel(job: LanJob): String = when (job.state) {
        LanJobState.QUEUED -> "Queued"
        LanJobState.WAITING_APPROVAL -> "Waiting for the laptop to accept"
        LanJobState.ACTIVE -> if (job.direction == LanDirection.SEND) "Sending" else "Receiving"
        LanJobState.PAUSED -> "Paused"
        LanJobState.INTERRUPTED -> "Interrupted"
        LanJobState.COMPLETED -> "Done and verified"
        LanJobState.FAILED -> "Failed"
        LanJobState.CANCELLED -> "Cancelled"
    }

    /** Percentage of the file that has moved, 0 to 100. Zero-byte files count as done only when completed. */
    fun percent(job: LanJob): Int {
        if (job.state == LanJobState.COMPLETED) return 100
        if (job.sizeBytes <= 0) return 0
        return ((job.bytesDone * 100) / job.sizeBytes).toInt().coerceIn(0, 100)
    }

    /** "2.5 MB of 10 MB" style text for a job's progress. */
    fun bytesLine(job: LanJob): String = "${human(job.bytesDone)} of ${human(job.sizeBytes)}"

    /** Estimated time left at the current speed, or null when there is no usable speed yet. */
    fun remainingSeconds(remainingBytes: Long, bytesPerSecond: Long): Long? {
        if (remainingBytes <= 0L) return 0L
        if (bytesPerSecond <= 0L) return null
        return (remainingBytes + bytesPerSecond - 1) / bytesPerSecond
    }

    fun remainingText(job: LanJob, bytesPerSecond: Long): String? {
        if (job.state != LanJobState.ACTIVE) return null
        val seconds = remainingSeconds(job.sizeBytes - job.bytesDone, bytesPerSecond) ?: return "Estimating time left…"
        return when {
            seconds < 60 -> "About $seconds s left"
            seconds < 3600 -> "About ${seconds / 60} min left"
            else -> "About ${seconds / 3600} h ${(seconds % 3600) / 60} min left"
        }
    }

    fun speedText(bytesPerSecond: Long): String = when {
        bytesPerSecond >= 1_000_000 -> String.format("%.1f MB/s", bytesPerSecond / 1_000_000.0)
        bytesPerSecond >= 1_000 -> String.format("%.0f KB/s", bytesPerSecond / 1_000.0)
        else -> "$bytesPerSecond B/s"
    }

    fun human(bytes: Long): String {
        val units = listOf("B", "KB", "MB", "GB", "TB")
        var value = bytes.toDouble().coerceAtLeast(0.0)
        var i = 0
        while (value >= 1024 && i < units.lastIndex) {
            value /= 1024
            i++
        }
        return if (i == 0) "${value.toLong()} B" else String.format("%.1f %s", value, units[i])
    }

    /** Short fingerprint, in groups of four, for comparing the laptop's certificate with the screen. */
    fun shortFingerprint(fingerprint: String): String =
        fingerprint.take(16).uppercase().chunked(4).joinToString(" ")

    /** Whether a job can be paused right now. */
    fun canPause(job: LanJob): Boolean =
        job.state == LanJobState.ACTIVE || job.state == LanJobState.QUEUED || job.state == LanJobState.WAITING_APPROVAL

    /** Whether a job can be cancelled right now. */
    fun canCancel(job: LanJob): Boolean = !job.state.isFinished
}
