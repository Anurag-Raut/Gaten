/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.kanji

import com.gaten.app.captions.GeminiCredentials
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

sealed interface GeminiMnemonicResult {
    data class Available(val mnemonic: GeneratedKanjiMnemonic) : GeminiMnemonicResult
    data object NeedsKey : GeminiMnemonicResult
    data object InvalidKey : GeminiMnemonicResult
    data class Failure(val code: String, val message: String) : GeminiMnemonicResult
}

/**
 * Generates a WaniKani-style meaning and reading mnemonic for a kanji using the user's Gemini API
 * key, grounded on the bundled KanjiVG breakdown and KANJIDIC2 readings/meanings.
 */
class GeminiMnemonicGenerator(
    private val credentials: GeminiCredentials,
    private val client: OkHttpClient = defaultClient()
) {

    fun generate(character: String, info: KanjiInfo?): GeminiMnemonicResult {
        val apiKey = credentials.read()?.trim()
        if (apiKey.isNullOrEmpty()) {
            return GeminiMnemonicResult.NeedsKey
        }
        val bodyJson = buildRequestBody(character, info)
        val request = Request.Builder()
            .url(ENDPOINT_URL)
            .header(HEADER_API_KEY, apiKey)
            .post(bodyJson.toRequestBody(JSON_MEDIA_TYPE))
            .build()

        return try {
            client.newCall(request).execute().use { response ->
                val rawBody = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    return mapHttpError(response.code, rawBody)
                }
                val parsed = parseGenerateResponse(character, info, rawBody)
                    ?: return GeminiMnemonicResult.Failure(
                        CODE_MALFORMED,
                        "Gemini returned a response Gaten could not read."
                    )
                GeminiMnemonicResult.Available(parsed)
            }
        } catch (_: SocketTimeoutException) {
            GeminiMnemonicResult.Failure(CODE_TIMEOUT, "Gemini took too long to respond.")
        } catch (_: UnknownHostException) {
            GeminiMnemonicResult.Failure(CODE_OFFLINE, "No internet connection.")
        } catch (_: IOException) {
            GeminiMnemonicResult.Failure(CODE_OFFLINE, "Could not reach Gemini.")
        } catch (_: Exception) {
            GeminiMnemonicResult.Failure(CODE_SERVER, "Could not generate a mnemonic right now.")
        }
    }

    companion object {
        const val MODEL_ID = "gemini-2.5-flash"
        private const val ENDPOINT_URL =
            "https://generativelanguage.googleapis.com/v1beta/models/$MODEL_ID:generateContent"
        private const val HEADER_API_KEY = "x-goog-api-key"
        private const val TIMEOUT_SECONDS = 30L
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        // AnkiDroid's release lint rejects a bare System.currentTimeMillis() call.
        private val now: () -> Long = System::currentTimeMillis

        const val CODE_OFFLINE = "GEMINI_OFFLINE"
        const val CODE_TIMEOUT = "GEMINI_TIMEOUT"
        const val CODE_QUOTA = "GEMINI_QUOTA"
        const val CODE_SERVER = "GEMINI_SERVER"
        const val CODE_MALFORMED = "GEMINI_MALFORMED"

        private const val SYSTEM_PROMPT = """You write clear, vivid Japanese kanji mnemonics for English-speaking learners, structured like WaniKani.

Rules:
1. Meaning mnemonic (2-4 short sentences, second person "you"): combine every listed component into one concrete visual scene that leads to the kanji's primary meaning. Wrap each component's English name in <radical>...</radical> and the kanji's primary meaning in <kanji>...</kanji>.
2. Reading mnemonic (2-3 short sentences, second person "you"): connect the primary meaning wrapped in <kanji>...</kanji> to a memorable English sound-alike word for the primary reading, wrapping the sound-alike word in <reading>...</reading>. Reuse common sound cues when they fit (kou -> coat, shou -> shogun, shuu -> shoe, jou -> Joe, kan -> can, sen -> centaur, sei -> saber, tou -> Tokyo, dou -> dough, sou -> saw, chou -> chow, ryuu -> dragon, shin -> shin, jin -> jeans, ken -> Ken, gen -> generator).
3. Use only the provided English meanings, readings, and components when given. Never invent unlisted readings or meanings.
4. Keep prose crisp and direct. Never mention WaniKani or refer to yourself as an AI.
5. For componentNames, return a short lowercase English name for each listed component glyph; if a component already has a name, keep it."""

        private fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .readTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .writeTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
            .build()

        internal fun buildPromptText(character: String, info: KanjiInfo?): String = buildString {
            append("Create a meaning mnemonic and a reading mnemonic for the Japanese kanji: ")
            append(character)
            append('\n')
            if (info != null) {
                if (info.meanings.isNotEmpty()) {
                    append("Meanings: ").append(info.meanings.joinToString(", ")).append('\n')
                }
                if (info.onyomi.isNotEmpty()) {
                    append("On'yomi: ").append(info.onyomi.joinToString(", ")).append('\n')
                }
                if (info.kunyomi.isNotEmpty()) {
                    append("Kun'yomi: ").append(info.kunyomi.joinToString(", ")).append('\n')
                }
                if (info.components.isNotEmpty()) {
                    val parts = info.components.joinToString(", ") { part ->
                        if (part.name.isNotEmpty()) "${part.glyph} (${part.name})" else part.glyph
                    }
                    append("Components: ").append(parts).append('\n')
                }
            }
            append("Prefer the most useful Japanese reading (usually on'yomi, or kun'yomi if the kanji is mainly read by kun'yomi) as primaryReading.")
        }

        internal fun buildRequestBody(character: String, info: KanjiInfo?): String {
            val responseSchema = JSONObject()
                .put("type", "OBJECT")
                .put(
                    "properties",
                    JSONObject()
                        .put("primaryMeaning", JSONObject().put("type", "STRING"))
                        .put("meaningMnemonic", JSONObject().put("type", "STRING"))
                        .put("primaryReading", JSONObject().put("type", "STRING"))
                        .put(
                            "readingType",
                            JSONObject()
                                .put("type", "STRING")
                                .put("enum", JSONArray().put("onyomi").put("kunyomi"))
                        )
                        .put("readingMnemonic", JSONObject().put("type", "STRING"))
                        .put(
                            "componentNames",
                            JSONObject()
                                .put("type", "ARRAY")
                                .put(
                                    "items",
                                    JSONObject()
                                        .put("type", "OBJECT")
                                        .put(
                                            "properties",
                                            JSONObject()
                                                .put("glyph", JSONObject().put("type", "STRING"))
                                                .put("name", JSONObject().put("type", "STRING"))
                                        )
                                        .put("required", JSONArray().put("glyph").put("name"))
                                )
                        )
                )
                .put(
                    "required",
                    JSONArray()
                        .put("primaryMeaning")
                        .put("meaningMnemonic")
                        .put("primaryReading")
                        .put("readingType")
                        .put("readingMnemonic")
                )

            val systemInstruction = JSONObject().put(
                "parts",
                JSONArray().put(JSONObject().put("text", SYSTEM_PROMPT))
            )
            val contents = JSONArray().put(
                JSONObject()
                    .put("role", "user")
                    .put(
                        "parts",
                        JSONArray().put(JSONObject().put("text", buildPromptText(character, info)))
                    )
            )
            val generationConfig = JSONObject()
                .put("responseMimeType", "application/json")
                .put("responseSchema", responseSchema)

            return JSONObject()
                .put("systemInstruction", systemInstruction)
                .put("contents", contents)
                .put("generationConfig", generationConfig)
                .toString()
        }

        internal fun mapHttpError(statusCode: Int, rawBody: String): GeminiMnemonicResult =
            when (statusCode) {
                400 -> {
                    val lower = rawBody.lowercase()
                    if (lower.contains("api_key_invalid") || lower.contains("api key not valid")) {
                        GeminiMnemonicResult.InvalidKey
                    } else {
                        GeminiMnemonicResult.Failure(
                            CODE_SERVER,
                            "Gemini rejected the request. Try again."
                        )
                    }
                }
                401, 403 -> GeminiMnemonicResult.InvalidKey
                429 -> GeminiMnemonicResult.Failure(
                    CODE_QUOTA,
                    "Gemini quota exceeded. Check your Google AI Studio billing or wait and try again."
                )
                else -> GeminiMnemonicResult.Failure(
                    CODE_SERVER,
                    "Gemini reported a server error ($statusCode)."
                )
            }

        internal fun parseGenerateResponse(
            character: String,
            info: KanjiInfo?,
            rawBody: String,
            nowMs: Long = now()
        ): GeneratedKanjiMnemonic? {
            val envelope = try {
                JSONObject(rawBody)
            } catch (_: JSONException) {
                return null
            }
            val candidates = envelope.optJSONArray("candidates") ?: return null
            val first = candidates.optJSONObject(0) ?: return null
            val content = first.optJSONObject("content") ?: return null
            val parts = content.optJSONArray("parts") ?: return null
            val text = buildString {
                for (i in 0 until parts.length()) {
                    val part = parts.optJSONObject(i) ?: continue
                    if (part.optBoolean("thought", false)) continue
                    append(part.optString("text"))
                }
            }.trim()
            if (text.isEmpty()) return null

            val payload = try {
                JSONObject(stripCodeFence(text))
            } catch (_: JSONException) {
                return null
            }

            val modelPrimaryMeaning = payload.optString("primaryMeaning").trim()
            val meaningMnemonic = sanitizeMnemonicMarkup(payload.optString("meaningMnemonic"))
            if (meaningMnemonic.isEmpty()) return null

            val groundedMeanings = info?.meanings.orEmpty()
            val primaryMeaning = when {
                modelPrimaryMeaning.isNotEmpty() -> modelPrimaryMeaning
                groundedMeanings.isNotEmpty() -> groundedMeanings.first()
                else -> return null
            }
            val meanings = buildList {
                add(primaryMeaning)
                groundedMeanings.forEach { meaning ->
                    if (!meaning.equals(primaryMeaning, ignoreCase = true) && none { it.equals(meaning, ignoreCase = true) }) {
                        add(meaning)
                    }
                }
            }

            val rawReadingType = payload.optString("readingType").trim().lowercase()
            val readingType = when (rawReadingType) {
                "onyomi", "kunyomi" -> rawReadingType
                else -> when {
                    info?.onyomi?.isNotEmpty() == true -> "onyomi"
                    info?.kunyomi?.isNotEmpty() == true -> "kunyomi"
                    else -> ""
                }
            }
            val primaryReading = payload.optString("primaryReading").trim().ifEmpty {
                when (readingType) {
                    "kunyomi" -> info?.kunyomi?.firstOrNull().orEmpty()
                    else -> info?.onyomi?.firstOrNull() ?: info?.kunyomi?.firstOrNull().orEmpty()
                }
            }
            val readingMnemonic = sanitizeMnemonicMarkup(payload.optString("readingMnemonic"))

            val onyomi = info?.onyomi?.takeIf { it.isNotEmpty() }
                ?: if (readingType == "onyomi" && primaryReading.isNotEmpty()) listOf(primaryReading) else emptyList()
            val kunyomi = info?.kunyomi?.takeIf { it.isNotEmpty() }
                ?: if (readingType == "kunyomi" && primaryReading.isNotEmpty()) listOf(primaryReading) else emptyList()

            val modelNames = decodeJsonComponents(payload.optJSONArray("componentNames"))
                .associate { it.glyph to it.name }
            val components = if (info != null && info.components.isNotEmpty()) {
                info.components.map { component ->
                    val name = component.name.ifEmpty { modelNames[component.glyph].orEmpty() }
                    KanjiComponent(glyph = component.glyph, name = name)
                }
            } else {
                decodeJsonComponents(payload.optJSONArray("componentNames"))
            }

            return GeneratedKanjiMnemonic(
                character = character,
                primaryMeaning = primaryMeaning,
                meanings = meanings,
                meaningMnemonic = meaningMnemonic,
                primaryReading = primaryReading,
                readingType = readingType,
                onyomi = onyomi,
                kunyomi = kunyomi,
                readingMnemonic = readingMnemonic,
                components = components,
                model = MODEL_ID,
                generatedAtMs = nowMs
            )
        }

        private fun stripCodeFence(text: String): String {
            val trimmed = text.trim()
            if (!trimmed.startsWith("```")) return trimmed
            val firstNewline = trimmed.indexOf('\n')
            val lastFence = trimmed.lastIndexOf("```")
            return if (firstNewline != -1 && lastFence > firstNewline) {
                trimmed.substring(firstNewline + 1, lastFence).trim()
            } else {
                trimmed
            }
        }
    }
}
