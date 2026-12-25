/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.wanikani

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The pure choice of teaching words behind a kanji's kun'yomi mnemonics. */
class WaniKaniKunyomiTest {

    private fun subjects(vararg resources: String): List<WaniKaniSubject> =
        decodeSubjectCollection(WaniKaniJson.collection(*resources))!!.map { it.subject }

    @Test
    fun `lowest level then lowest id wins among teaching words for a kunyomi`() {
        val words = subjects(
            WaniKaniJson.vocabulary(
                id = 30, character = "生", reading = "なま", level = 1,
                readingMnemonic = "higher id"
            ),
            WaniKaniJson.vocabulary(
                id = 20, character = "生", reading = "なま", level = 1,
                readingMnemonic = "lower id"
            ),
            WaniKaniJson.vocabulary(
                id = 5, character = "生", reading = "なま", level = 2,
                readingMnemonic = "higher level"
            )
        )

        val entries = selectKunyomiMnemonics("生", listOf("なま"), "onyomi", words, maxLevel = 3)

        assertEquals(1, entries.size)
        assertEquals(WaniKaniKunyomiMnemonic("なま", "生", "なま", "lower id"), entries.single())
    }

    @Test
    fun `only vocabulary within the grant with an okurigana reading and a mnemonic is chosen`() {
        val words = subjects(
            WaniKaniJson.vocabulary(
                id = 1, character = "生きる", reading = "いきる", level = 1,
                readingMnemonic = ""
            ),
            WaniKaniJson.vocabulary(
                id = 2, character = "生きる", reading = "いきる", level = 2,
                readingMnemonic = "over level"
            ),
            WaniKaniJson.vocabulary(
                id = 3, character = "生ける", reading = "なける", level = 1,
                readingMnemonic = "wrong reading"
            ),
            WaniKaniJson.vocabulary(
                id = 4, character = "生A", reading = "いA", level = 1,
                readingMnemonic = "not hiragana"
            ),
            WaniKaniJson.kanaVocabulary(id = 5, character = "いきる", meaning = "To live", level = 1),
            WaniKaniJson.vocabulary(
                id = 6, character = "生きる", reading = "いきる", level = 1,
                readingMnemonic = "chosen"
            )
        )

        val entries = selectKunyomiMnemonics("生", listOf("い"), "onyomi", words, maxLevel = 1)

        assertEquals(
            listOf(WaniKaniKunyomiMnemonic("い", "生きる", "いきる", "chosen")),
            entries
        )
    }

    @Test
    fun `a kunyomi the kanji mnemonic already teaches is skipped`() {
        val words = subjects(
            WaniKaniJson.vocabulary(
                id = 1, character = "生", reading = "なま", level = 1,
                readingMnemonic = "nama"
            ),
            WaniKaniJson.vocabulary(
                id = 2, character = "生きる", reading = "いきる", level = 1,
                readingMnemonic = "ikiru"
            )
        )

        val all = selectKunyomiMnemonics("生", listOf("なま", "い"), "onyomi", words, maxLevel = 3)
        assertEquals(listOf("なま", "い"), all.map { it.kunyomi })

        val skipped = selectKunyomiMnemonics("生", listOf("なま", "い"), "kunyomi", words, maxLevel = 3)
        assertEquals(listOf("い"), skipped.map { it.kunyomi })
        assertEquals("ikiru", skipped.single().mnemonic)
    }

    @Test
    fun `leading or trailing punctuation on a kunyomi is ignored`() {
        val words = subjects(
            WaniKaniJson.vocabulary(
                id = 1, character = "生きる", reading = "いきる", level = 1,
                readingMnemonic = "ikiru"
            )
        )

        val entries = selectKunyomiMnemonics("生", listOf("-い."), "onyomi", words, maxLevel = 3)

        assertEquals(1, entries.size)
        assertEquals("い", entries.single().kunyomi)
        assertTrue(entries.single().reading == "いきる")
    }
}
