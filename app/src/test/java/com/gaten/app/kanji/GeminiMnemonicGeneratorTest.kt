/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.kanji

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GeminiMnemonicGeneratorTest {

    private val cicadaInfo = KanjiInfo(
        character = "蝉",
        meanings = listOf("cicada"),
        onyomi = listOf("セン", "ゼン"),
        kunyomi = listOf("せみ"),
        components = listOf(
            KanjiComponent("虫", "insect"),
            KanjiComponent("単", "simple")
        )
    )

    @Test
    fun `prompt includes grounded meanings, readings, and components`() {
        val prompt = GeminiMnemonicGenerator.buildPromptText("蝉", cicadaInfo)
        assertTrue(prompt.contains("蝉"))
        assertTrue(prompt.contains("Meanings: cicada"))
        assertTrue(prompt.contains("On'yomi: セン, ゼン"))
        assertTrue(prompt.contains("Kun'yomi: せみ"))
        assertTrue(prompt.contains("虫 (insect)"))
        assertTrue(prompt.contains("単 (simple)"))
    }

    @Test
    fun `sanitizeMnemonicMarkup keeps allowed highlight tags and strips unknown ones`() {
        val raw = "A <b>very</b> <radical>simple</radical> <kanji>cicada</kanji> says <script>bad</script><reading>semi</reading>."
        val sanitized = sanitizeMnemonicMarkup(raw)
        assertEquals(
            "A very <radical>simple</radical> <kanji>cicada</kanji> says bad<reading>semi</reading>.",
            sanitized
        )
    }

    @Test
    fun `parseGenerateResponse merges grounded info and ignores thought parts`() {
        val responseJson = """
            {
              "candidates": [
                {
                  "content": {
                    "parts": [
                      {"thought": true, "text": "thinking..."},
                      {
                        "text": "{\"primaryMeaning\":\"cicada\",\"meaningMnemonic\":\"A <radical>simple</radical> <radical>insect</radical> is a <kanji>cicada</kanji>.\",\"primaryReading\":\"せみ\",\"readingType\":\"kunyomi\",\"readingMnemonic\":\"The <kanji>cicada</kanji> rides a <reading>semi</reading>-truck.\",\"componentNames\":[{\"glyph\":\"虫\",\"name\":\"bug\"},{\"glyph\":\"単\",\"name\":\"simple\"}]}"
                      }
                    ]
                  }
                }
              ]
            }
        """.trimIndent()

        val parsed = GeminiMnemonicGenerator.parseGenerateResponse("蝉", cicadaInfo, responseJson, nowMs = 1234L)
        assertNotNull(parsed)
        parsed!!
        assertEquals("蝉", parsed.character)
        assertEquals("cicada", parsed.primaryMeaning)
        assertEquals(listOf("cicada"), parsed.meanings)
        assertEquals("せみ", parsed.primaryReading)
        assertEquals("kunyomi", parsed.readingType)
        assertEquals(listOf("セン", "ゼン"), parsed.onyomi)
        assertEquals(listOf("せみ"), parsed.kunyomi)
        // Grounded KanjiVG component names stay authoritative when non-empty.
        assertEquals("insect", parsed.components[0].name)
        assertEquals("simple", parsed.components[1].name)
        assertEquals(1234L, parsed.generatedAtMs)

        // Round-trip through cache JSON.
        val decoded = decodeCachedMnemonic(parsed.toCacheJson())
        assertEquals(parsed, decoded)
    }

    @Test
    fun `parseGenerateResponse rejects malformed or empty payloads`() {
        assertNull(GeminiMnemonicGenerator.parseGenerateResponse("蝉", cicadaInfo, "not json"))
        assertNull(GeminiMnemonicGenerator.parseGenerateResponse("蝉", cicadaInfo, "{\"candidates\":[]}"))
    }

    @Test
    fun `mapHttpError classifies auth, quota, and server errors`() {
        assertEquals(
            GeminiMnemonicResult.InvalidKey,
            GeminiMnemonicGenerator.mapHttpError(400, "{\"error\":{\"message\":\"API key not valid.\"}}")
        )
        assertEquals(
            GeminiMnemonicResult.InvalidKey,
            GeminiMnemonicGenerator.mapHttpError(401, "")
        )
        val quota = GeminiMnemonicGenerator.mapHttpError(429, "") as GeminiMnemonicResult.Failure
        assertEquals(GeminiMnemonicGenerator.CODE_QUOTA, quota.code)
        val server = GeminiMnemonicGenerator.mapHttpError(503, "") as GeminiMnemonicResult.Failure
        assertEquals(GeminiMnemonicGenerator.CODE_SERVER, server.code)
    }
}
