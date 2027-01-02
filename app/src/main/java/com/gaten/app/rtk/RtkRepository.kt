/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.rtk

import android.content.Context
import com.gaten.app.data.BlockPack
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

/**
 * Read-only access to the Remembering the Kanji reference bundled uncompressed as
 * `assets/db/rtk.pack` and read directly from the APK through [BlockPack] (no copy to `filesDir`).
 */
class RtkRepository internal constructor(private val pack: BlockPack) {

    companion object {
        private const val ASSET_PATH = "db/rtk.pack"
        internal const val SCHEMA_VERSION = 2
        private const val LEGACY_DB_FILE_NAME = "rtk.sqlite"
        private const val LEGACY_TEMP_FILE_NAME = "rtk.sqlite.tmp"

        /** Opens `assets/db/rtk.pack` directly from the APK and cleans up any legacy SQLite copy. */
        suspend fun open(context: Context): RtkRepository = withContext(Dispatchers.IO) {
            deleteLegacyCopy(context.filesDir)
            RtkRepository(BlockPack.openAsset(context, ASSET_PATH, SCHEMA_VERSION))
        }

        private fun deleteLegacyCopy(filesDir: File) {
            runCatching { File(filesDir, LEGACY_DB_FILE_NAME).delete() }
            runCatching { File(filesDir, LEGACY_TEMP_FILE_NAME).delete() }
        }

        internal fun decodeRow(character: String, bytes: ByteArray): RtkEntry {
            var pos = 0
            fun nextString(): String {
                if (pos + 4 > bytes.size) {
                    throw IOException("Truncated RTK record length for $character")
                }
                val lenLong = BlockPack.readUInt32LE(bytes, pos)
                pos += 4
                if (lenLong > (bytes.size - pos).toLong()) {
                    throw IOException("Truncated RTK record string for $character")
                }
                val len = lenLong.toInt()
                val text = String(bytes, pos, len, Charsets.UTF_8)
                pos += len
                return text
            }
            val keyword = nextString()
            val story = nextString()
            val primitive = nextString()
            val mnemonicsJson = nextString()
            if (pos != bytes.size) {
                throw IOException("Trailing bytes in RTK record for $character")
            }
            return rtkEntry(
                character = character,
                keyword = keyword,
                story = story,
                primitive = primitive,
                mnemonicsJson = mnemonicsJson
            )
        }
    }

    /** The entry for [character], or null when the dataset does not carry that kanji. */
    fun lookup(character: String): RtkEntry? {
        if (character.isEmpty()) return null
        val raw = pack.get(character.toByteArray(Charsets.UTF_8)) ?: return null
        return decodeRow(character, raw)
    }

    /** Releases the underlying [BlockPack]. */
    fun close() {
        pack.close()
    }
}
