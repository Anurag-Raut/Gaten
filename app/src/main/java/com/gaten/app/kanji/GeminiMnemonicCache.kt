/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.kanji

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

/**
 * Local SQLite cache for Gemini-generated kanji mnemonics so each generated kanji loads offline
 * without calling Gemini again.
 */
class GeminiMnemonicCache(context: Context) :
    SQLiteOpenHelper(context.applicationContext, DB_NAME, null, DB_VERSION) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE mnemonics (
                character    TEXT PRIMARY KEY,
                payload      TEXT NOT NULL,
                generated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS mnemonics")
        onCreate(db)
    }

    fun get(character: String): GeneratedKanjiMnemonic? {
        if (character.isEmpty()) return null
        readableDatabase.rawQuery(
            "SELECT payload FROM mnemonics WHERE character = ?",
            arrayOf(character)
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return decodeCachedMnemonic(cursor.getString(0))
        }
    }

    fun put(mnemonic: GeneratedKanjiMnemonic) {
        val values = ContentValues().apply {
            put("character", mnemonic.character)
            put("payload", mnemonic.toCacheJson())
            put("generated_at", mnemonic.generatedAtMs)
        }
        writableDatabase.insertWithOnConflict(
            "mnemonics",
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun count(): Int {
        readableDatabase.rawQuery("SELECT COUNT(*) FROM mnemonics", null).use { cursor ->
            return if (cursor.moveToFirst()) cursor.getInt(0) else 0
        }
    }

    fun clear() {
        writableDatabase.delete("mnemonics", null, null)
    }

    private companion object {
        const val DB_NAME = "gemini_kanji_mnemonics.sqlite"
        const val DB_VERSION = 1
    }
}
