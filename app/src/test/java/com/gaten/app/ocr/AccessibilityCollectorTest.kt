/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.ocr

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AccessibilityCollectorTest {

    private class Clock(var now: Long = 0)

    /** A fake node whose every call can advance the clock, the way a slow IPC would. */
    private class Fake(
        override val text: String? = null,
        override val bounds: Box = Box(0, 0, 400, 60),
        override val packageName: String? = "com.example",
        override val isVisible: Boolean = true,
        override val isSensitive: Boolean = false,
        override val hasCharacterLocations: Boolean = false,
        val children: List<Fake> = emptyList(),
        val clock: Clock? = null,
        val rectCostMs: Long = 0,
        val rects: ((Int, Int) -> List<Box?>?)? = null
    ) : A11yNodeView {
        var released = false
        var rectCalls = 0
        override val childCount: Int get() = children.size
        override fun child(index: Int): A11yNodeView = children[index]
        override fun characterRects(start: Int, length: Int): List<Box?>? {
            rectCalls++
            clock?.let { it.now += rectCostMs }
            return rects?.invoke(start, length)
        }
        override fun release() { released = true }
    }

    private fun make(
        clock: Clock = Clock(),
        traversal: Long = 100,
        rect: Long = 80,
        maxChars: Int = 2000,
        maxNodes: Int = 4000
    ) = AccessibilityCollector("com.gaten", 1080, 2400, { clock.now }, traversal, rect, maxChars, maxNodes)

    @Test
    fun keepsVisibleJapaneseTextInTreeOrder() {
        val tree = Fake(children = listOf(Fake(text = "一つ目"), Fake(children = listOf(Fake(text = "二つ目"))), Fake(text = "三つ目")))
        val result = make().collect(listOf(tree))!!
        assertEquals(listOf("一つ目", "二つ目", "三つ目"), result.nodes.map { it.text })
    }

    @Test
    fun skipsBlankHiddenPasswordNonJapaneseAndOffScreenNodes() {
        val tree = Fake(children = listOf(
            Fake(text = "   "),
            Fake(text = "隠れた文字", isVisible = false),
            Fake(text = "パスワード", isSensitive = true),
            Fake(text = "English only"),
            Fake(text = "画面の外", bounds = Box(5000, 5000, 5100, 5060)),
            Fake(text = "見える文字")
        ))
        assertEquals(listOf("見える文字"), make().collect(listOf(tree))!!.nodes.map { it.text })
    }

    @Test
    fun anInvisibleParentHidesItsSubtree() {
        val tree = Fake(children = listOf(Fake(isVisible = false, children = listOf(Fake(text = "奥の文字")))))
        assertNull(make().collect(listOf(tree)))
    }

    @Test
    fun gatensOwnWindowsAndNodesAreNeverRead() {
        val own = Fake(packageName = "com.gaten", children = listOf(Fake(text = "自分の文字", packageName = "com.gaten")))
        val ownLater = Fake(packageName = "com.example", children = listOf(Fake(text = "自分", packageName = "com.gaten.debug")))
        val other = Fake(text = "他のアプリ")
        val result = make().collect(listOf(own, ownLater, other))!!
        assertEquals(listOf("他のアプリ"), result.nodes.map { it.text })
    }

    @Test
    fun textUnderAnOpaqueWindowAboveItIsDropped() {
        val dialog = Fake(text = "ダイアログ", bounds = Box(100, 100, 500, 160))
        val page = Fake(children = listOf(
            Fake(text = "裏のページ", bounds = Box(100, 100, 500, 160)),
            Fake(text = "別の場所", bounds = Box(100, 800, 500, 860))
        ))
        val result = make().collect(listOf(dialog, page)) { index ->
            if (index == 1) listOf(Box(0, 0, 1080, 400)) else emptyList()
        }!!
        assertEquals(listOf("ダイアログ", "別の場所"), result.nodes.map { it.text })
    }

    @Test
    fun characterRectanglesAreAttachedWhenTheNodeCanGiveThemAndTheyAreClipped() {
        val rects = listOf(Box(-20, 0, 20, 60), Box(20, 0, 60, 60), null)
        val node = Fake(text = "犬猫の", hasCharacterLocations = true, rects = { s, l -> assertEquals(0, s); assertEquals(3, l); rects })
        val result = make().collect(listOf(node))!!
        assertEquals(listOf(Box(0, 0, 20, 60), Box(20, 0, 60, 60), null), result.nodes.single().charRects)
        assertEquals(1, result.withCharRects)
    }

    @Test
    fun aWrongSizedOrMissingRectangleAnswerFallsBackToTheNodeBox() {
        val bad = Fake(text = "犬猫", hasCharacterLocations = true, rects = { _, _ -> listOf(Box(0, 0, 10, 10)) })
        val none = Fake(text = "猫犬", hasCharacterLocations = true, rects = { _, _ -> null })
        val result = make().collect(listOf(Fake(children = listOf(bad, none))))!!
        assertTrue(result.nodes.all { it.charRects == null })
        assertEquals(0, result.withCharRects)
    }

    @Test
    fun aTextLongerThanTheCapIsNotAskedForRectangles() {
        val long = "犬".repeat(11)
        val node = Fake(text = long, hasCharacterLocations = true, rects = { _, _ -> error("must not be asked") })
        val result = make(maxChars = 10).collect(listOf(node))!!
        assertEquals(long, result.nodes.single().text)
        assertNull(result.nodes.single().charRects)
    }

    @Test
    fun theRectangleBudgetStopsAskingAndKeepsTheTextExact() {
        val clock = Clock()
        val nodes = List(5) {
            Fake(text = "犬猫の", hasCharacterLocations = true, clock = clock, rectCostMs = 40,
                rects = { _, l -> List(l) { Box(0, 0, 10, 10) } })
        }
        val result = make(clock, rect = 80).collect(listOf(Fake(children = nodes)))!!
        assertTrue(result.rectsTruncated)
        assertEquals(5, result.nodes.size)
        assertEquals(3, result.nodes.count { it.charRects != null })
        assertEquals(2, nodes.count { it.rectCalls == 0 })
    }

    @Test
    fun runningOutOfTraversalBudgetDiscardsTheWholePass() {
        val clock = Clock()
        val tree = object : A11yNodeView by Fake(text = "犬猫", children = emptyList()) {
            override val childCount = 3
            override fun child(index: Int): A11yNodeView {
                clock.now += 60 // each child costs more than the budget allows for three
                return Fake(text = "犬猫")
            }
        }
        assertNull(make(clock, traversal = 100).collect(listOf(tree)))
    }

    @Test
    fun aHugeTreeIsCutOffAtTheNodeLimitAndFallsBack() {
        val tree = Fake(children = List(20) { Fake(text = "犬猫") })
        assertNull(make(maxNodes = 10).collect(listOf(tree)))
    }

    @Test
    fun anExceptionMeansNoAccessibilityTextAndEveryNodeIsStillReleased() {
        val broken = object : A11yNodeView by Fake(text = "犬猫") {
            override val childCount: Int get() = throw IllegalStateException("node gone")
        }
        assertNull(make().collect(listOf(broken)))
    }

    @Test
    fun everyNodeHandedOutIsReleasedOnce() {
        val leaf = Fake(text = "犬猫")
        val tree = Fake(children = listOf(leaf))
        make().collect(listOf(tree))
        assertTrue(leaf.released)
        assertTrue(tree.released)
    }

    @Test
    fun anEmptyTreeIsNullSoTheCallerUsesOcr() {
        assertNull(make().collect(listOf(Fake())))
        assertNull(make().collect(emptyList()))
    }
}
