/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.kanji

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import com.gaten.app.data.BundledDatabase

/**
 * Read-only access to the bundled kanji breakdown and readings database (`assets/db/kanji.sqlite`).
 */
class KanjiRepository private constructor(private val db: SQLiteDatabase) {

    companion object {
        private const val ASSET_PATH = "db/kanji.sqlite"
        private const val DB_FILE_NAME = "kanji.sqlite"

        private const val LOOKUP_SQL =
            "SELECT meanings, onyomi, kunyomi, components FROM kanji WHERE character = ?"

        suspend fun open(context: Context): KanjiRepository = KanjiRepository(
            BundledDatabase.openReadOnly(context, ASSET_PATH, DB_FILE_NAME)
        )
    }

    fun lookup(character: String): KanjiInfo? {
        if (character.isEmpty()) return null
        db.rawQuery(LOOKUP_SQL, arrayOf(character)).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return KanjiInfo(
                character = character,
                meanings = decodeStringList(cursor.getString(0)),
                onyomi = decodeStringList(cursor.getString(1)),
                kunyomi = decodeStringList(cursor.getString(2)),
                components = decodeComponents(cursor.getString(3))
            )
        }
    }

    fun close() {
        db.close()
    }
}
