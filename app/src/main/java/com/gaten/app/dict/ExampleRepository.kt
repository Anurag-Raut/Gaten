/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.dict

import android.content.Context
import com.gaten.app.data.BlockPack
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

/** One example sentence: the Japanese line and its English translation, both from the corpus. */
data class SentenceExample(
    val japanese: String,
    val english: String
)

/**
 * Read-only access to the Tanaka Corpus bundled uncompressed as `assets/db/examples.pack` and read
 * directly from the APK through [BlockPack] (no copy to `filesDir`).
 */
class ExampleRepository internal constructor(private val pack: BlockPack) {

    companion object {
        private const val ASSET_PATH = "db/examples.pack"
        internal const val SCHEMA_VERSION = 2
        private const val LEGACY_DB_FILE_NAME = "examples.sqlite"
        private const val LEGACY_TEMP_FILE_NAME = "examples.sqlite.tmp"

        /** Opens the bundled corpus directly from the APK and cleans up any legacy SQLite copy. */
        suspend fun open(context: Context): ExampleRepository = withContext(Dispatchers.IO) {
            deleteLegacyCopy(context.filesDir)
            ExampleRepository(BlockPack.openAsset(context, ASSET_PATH, SCHEMA_VERSION))
        }

        private fun deleteLegacyCopy(filesDir: File) {
            runCatching { File(filesDir, LEGACY_DB_FILE_NAME).delete() }
            runCatching { File(filesDir, LEGACY_TEMP_FILE_NAME).delete() }
        }

        internal fun termKey(term: String): ByteArray {
            val termBytes = term.toByteArray(Charsets.UTF_8)
            val key = ByteArray(1 + termBytes.size)
            key[0] = 1
            System.arraycopy(termBytes, 0, key, 1, termBytes.size)
            return key
        }

        internal fun sentenceKey(rank: Int): ByteArray = byteArrayOf(
            0,
            (rank ushr 24).toByte(),
            (rank ushr 16).toByte(),
            (rank ushr 8).toByte(),
            rank.toByte()
        )

        internal fun decodeDeltaVarints(bytes: ByteArray, limit: Int): IntArray {
            if (bytes.isEmpty() || limit <= 0) return IntArray(0)
            val ranks = ArrayList<Int>(minOf(limit, bytes.size))
            var pos = 0
            var prev = 0
            while (pos < bytes.size && ranks.size < limit) {
                var value = 0L
                var shift = 0
                while (true) {
                    if (pos >= bytes.size || shift >= 35) {
                        throw IOException("Malformed varint in examples postings")
                    }
                    val b = bytes[pos++].toInt() and 0xFF
                    value = value or ((b and 0x7F).toLong() shl shift)
                    if ((b and 0x80) == 0) break
                    shift += 7
                }
                val rankLong = if (ranks.isEmpty()) value else (prev.toLong() and 0xFFFFFFFFL) + value
                if (rankLong > 0xFFFFFFFFL) {
                    throw IOException("Rank overflow in examples postings")
                }
                prev = rankLong.toInt()
                ranks.add(prev)
            }
            return ranks.toIntArray()
        }

        internal fun decodeSentence(bytes: ByteArray): SentenceExample {
            if (bytes.size < 2) {
                throw IOException("Malformed sentence record in examples.pack")
            }
            val jpLen = BlockPack.readUInt16LE(bytes, 0)
            if (2 + jpLen > bytes.size) {
                throw IOException("Truncated sentence record in examples.pack")
            }
            val japanese = String(bytes, 2, jpLen, Charsets.UTF_8)
            val english = String(bytes, 2 + jpLen, bytes.size - 2 - jpLen, Charsets.UTF_8)
            return SentenceExample(japanese, english)
        }
    }

    /**
     * Up to [limit] sentences containing [term], shortest first. [term] is the card's dictionary
     * form (its expression, or its reading when the expression has no example); the corpus indexes
     * both, so either answers. An empty result is not an error — a rare word may simply have no
     * sentence in the corpus.
     */
    fun lookup(term: String, limit: Int = 3): List<SentenceExample> {
        if (term.isEmpty() || limit <= 0) return emptyList()
        val postings = pack.get(termKey(term)) ?: return emptyList()
        val ranks = decodeDeltaVarints(postings, limit)
        val examples = ArrayList<SentenceExample>(ranks.size)
        for (rank in ranks) {
            val raw = pack.get(sentenceKey(rank)) ?: continue
            examples.add(decodeSentence(raw))
        }
        return examples
    }

    /** Releases the underlying [BlockPack]. */
    fun close() {
        pack.close()
    }
}
