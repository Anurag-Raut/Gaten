package com.gaten.app.anki

import android.content.Context
import java.io.File
import java.time.Instant
import java.util.UUID

object AnkiMediaCache {

    private const val SHARE_DIR = "anki_media_share"
    private const val CACHE_DIR = "anki_media_cache"
    private const val MAX_CACHE_BYTES = 80L * 1024L * 1024L

    fun writeShareTempFile(context: Context, bytes: ByteArray, prefix: String = "gaten_card"): File {
        val dir = File(context.cacheDir, SHARE_DIR).apply { mkdirs() }
        val safePrefix = prefix
            .filter { it.isLetterOrDigit() || it == '_' || it == '-' }
            .ifEmpty { "gaten_card" }
        val file = File.createTempFile("${safePrefix}_", ".jpg", dir)
        file.writeBytes(bytes)
        return file
    }

    fun saveCached(context: Context, filename: String, bytes: ByteArray): File {
        val dir = File(context.filesDir, CACHE_DIR).apply { mkdirs() }
        val safeName = safeFilenameOrNull(filename) ?: "gaten_${UUID.randomUUID()}.jpg"
        val target = File(dir, safeName)
        target.writeBytes(bytes)
        target.setLastModified(Instant.now().toEpochMilli())
        pruneIfNeeded(dir, target)
        return target
    }

    fun cachedFile(context: Context, filename: String): File? {
        val safeName = safeFilenameOrNull(filename) ?: return null
        val file = File(File(context.filesDir, CACHE_DIR), safeName)
        return file.takeIf { it.isFile }
    }

    fun hasAllCached(context: Context, filenames: List<String>): Boolean =
        filenames.all { cachedFile(context, it) != null }

    fun deleteShareTempFile(file: File) {
        runCatching {
            if (file.exists()) {
                file.delete()
            }
        }
    }

    private fun safeFilenameOrNull(filename: String): String? {
        if (filename.isBlank()) return null
        val name = File(filename).name
        if (name.isBlank() || name == "." || name == "..") return null
        return name
    }

    private fun pruneIfNeeded(dir: File, keep: File) {
        val files = dir.listFiles()?.filter { it.isFile } ?: return
        var total = files.sumOf { it.length() }
        if (total <= MAX_CACHE_BYTES) return
        val candidates = files
            .filter { it.absolutePath != keep.absolutePath }
            .sortedBy { it.lastModified() }
        for (file in candidates) {
            if (total <= MAX_CACHE_BYTES) break
            val size = file.length()
            if (file.delete()) {
                total -= size
            }
        }
    }
}
