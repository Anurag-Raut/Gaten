/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.kanji

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

data class KanjiComponent(
    val glyph: String,
    val name: String
)

data class KanjiInfo(
    val character: String,
    val meanings: List<String>,
    val onyomi: List<String>,
    val kunyomi: List<String>,
    val components: List<KanjiComponent>
)

data class GeneratedKanjiMnemonic(
    val character: String,
    val primaryMeaning: String,
    val meanings: List<String>,
    val meaningMnemonic: String,
    val primaryReading: String,
    val readingType: String,
    val onyomi: List<String>,
    val kunyomi: List<String>,
    val readingMnemonic: String,
    val components: List<KanjiComponent>,
    val model: String,
    val generatedAtMs: Long
)

private val ALLOWED_TAG_NAMES = setOf("radical", "kanji", "vocabulary", "reading", "ja")
private val ANY_TAG = Regex("<(/?)([a-zA-Z][a-zA-Z0-9_-]*)(?:\\s[^>]*)?>")

/**
 * Keeps only the inline highlight tags the React Native mnemonic renderer understands and removes
 * any other tag wrappers so raw markup never appears in prose.
 */
internal fun sanitizeMnemonicMarkup(text: String): String {
    val cleaned = ANY_TAG.replace(text.trim()) { match ->
        val slash = match.groupValues[1]
        val name = match.groupValues[2].lowercase()
        if (name in ALLOWED_TAG_NAMES) "<$slash$name>" else ""
    }
    return cleaned.replace(Regex("\\s+"), " ").trim()
}

internal fun decodeStringList(json: String): List<String> {
    if (json.isEmpty()) return emptyList()
    val array = try {
        JSONArray(json)
    } catch (_: JSONException) {
        return emptyList()
    }
    val out = ArrayList<String>(array.length())
    for (i in 0 until array.length()) {
        val value = array.optString(i).trim()
        if (value.isNotEmpty()) out.add(value)
    }
    return out
}

internal fun decodeComponents(json: String): List<KanjiComponent> {
    if (json.isEmpty()) return emptyList()
    val array = try {
        JSONArray(json)
    } catch (_: JSONException) {
        return emptyList()
    }
    val out = ArrayList<KanjiComponent>(array.length())
    for (i in 0 until array.length()) {
        val item = array.optJSONObject(i) ?: continue
        val glyph = item.optString("glyph").trim()
        if (glyph.isEmpty()) continue
        out.add(KanjiComponent(glyph = glyph, name = item.optString("name").trim()))
    }
    return out
}

internal fun GeneratedKanjiMnemonic.toCacheJson(): String = JSONObject().apply {
    put("character", character)
    put("primaryMeaning", primaryMeaning)
    put("meanings", JSONArray(meanings))
    put("meaningMnemonic", meaningMnemonic)
    put("primaryReading", primaryReading)
    put("readingType", readingType)
    put("onyomi", JSONArray(onyomi))
    put("kunyomi", JSONArray(kunyomi))
    put("readingMnemonic", readingMnemonic)
    put(
        "components",
        JSONArray().apply {
            components.forEach { component ->
                put(JSONObject().put("glyph", component.glyph).put("name", component.name))
            }
        }
    )
    put("model", model)
    put("generatedAtMs", generatedAtMs)
}.toString()

internal fun decodeCachedMnemonic(json: String): GeneratedKanjiMnemonic? {
    val root = try {
        JSONObject(json)
    } catch (_: JSONException) {
        return null
    }
    val character = root.optString("character").trim()
    val primaryMeaning = root.optString("primaryMeaning").trim()
    val meaningMnemonic = root.optString("meaningMnemonic").trim()
    if (character.isEmpty() || primaryMeaning.isEmpty() || meaningMnemonic.isEmpty()) {
        return null
    }
    val meanings = decodeJsonStringArray(root.optJSONArray("meanings"))
    val onyomi = decodeJsonStringArray(root.optJSONArray("onyomi"))
    val kunyomi = decodeJsonStringArray(root.optJSONArray("kunyomi"))
    val components = decodeJsonComponents(root.optJSONArray("components"))
    return GeneratedKanjiMnemonic(
        character = character,
        primaryMeaning = primaryMeaning,
        meanings = if (meanings.isEmpty()) listOf(primaryMeaning) else meanings,
        meaningMnemonic = meaningMnemonic,
        primaryReading = root.optString("primaryReading").trim(),
        readingType = root.optString("readingType").trim(),
        onyomi = onyomi,
        kunyomi = kunyomi,
        readingMnemonic = root.optString("readingMnemonic").trim(),
        components = components,
        model = root.optString("model").trim(),
        generatedAtMs = root.optLong("generatedAtMs", 0L)
    )
}

internal fun decodeJsonStringArray(array: JSONArray?): List<String> {
    if (array == null) return emptyList()
    val out = ArrayList<String>(array.length())
    for (i in 0 until array.length()) {
        val value = array.optString(i).trim()
        if (value.isNotEmpty()) out.add(value)
    }
    return out
}

internal fun decodeJsonComponents(array: JSONArray?): List<KanjiComponent> {
    if (array == null) return emptyList()
    val out = ArrayList<KanjiComponent>(array.length())
    for (i in 0 until array.length()) {
        val obj = array.optJSONObject(i) ?: continue
        val glyph = obj.optString("glyph").trim()
        if (glyph.isEmpty()) continue
        out.add(KanjiComponent(glyph = glyph, name = obj.optString("name").trim()))
    }
    return out
}
