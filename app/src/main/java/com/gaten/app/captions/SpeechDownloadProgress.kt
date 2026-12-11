package com.gaten.app.captions

import java.io.IOException

internal object SpeechDownloadFailure {
    const val OFFLINE = "DOWNLOAD_OFFLINE"
    const val NO_SPACE = "DOWNLOAD_NO_SPACE"
    const val VERIFY_FAILED = "DOWNLOAD_VERIFY_FAILED"
    const val GENERIC = "SPEECH_DOWNLOAD_FAILED"

    private const val MAX_CAUSE_DEPTH = 8

    fun code(error: Throwable): String = when {
        isOutOfSpace(error) -> NO_SPACE
        error is SpeechModel.DownloadException -> GENERIC
        error is IOException -> OFFLINE
        else -> GENERIC
    }

    fun isOutOfSpace(error: Throwable?): Boolean {
        var current = error
        var depth = 0
        while (current != null && depth < MAX_CAUSE_DEPTH) {
            val message = current.message
            if (message != null &&
                (message.contains("ENOSPC", ignoreCase = true) ||
                    message.contains("No space left", ignoreCase = true))
            ) {
                return true
            }
            current = current.cause
            depth += 1
        }
        return false
    }
}

internal class SpeechDownloadProgressThrottle(
    private val intervalMs: Long,
    private val nowMs: () -> Long,
    private val emit: (phase: String, bytesDone: Long, bytesTotal: Long) -> Unit
) {
    private var lastEmittedAt = UNSET
    private var lastBytes = 0L
    private var verifyingEmitted = false
    private var stopped = false

    fun onBytes(bytesDone: Long, bytesTotal: Long) {
        if (stopped) return
        val done = maxOf(bytesDone, lastBytes)
        if (bytesTotal > 0 && done >= bytesTotal) {
            if (!verifyingEmitted) {
                verifyingEmitted = true
                lastBytes = bytesTotal
                emit(VERIFYING, bytesTotal, bytesTotal)
            }
            return
        }
        val now = nowMs()
        if (lastEmittedAt == UNSET || now - lastEmittedAt >= intervalMs) {
            lastEmittedAt = now
            lastBytes = done
            emit(DOWNLOADING, done, bytesTotal)
        }
    }

    fun stop() {
        stopped = true
    }

    companion object {
        const val DOWNLOADING = "downloading"
        const val VERIFYING = "verifying"

        private const val UNSET = Long.MIN_VALUE
    }
}
