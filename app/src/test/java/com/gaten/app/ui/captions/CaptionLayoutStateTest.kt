package com.gaten.app.ui.captions

import org.junit.Assert.assertEquals
import org.junit.Test

class CaptionLayoutStateTest {

    @Test
    fun interimGrowthAdvancesByWholeLinesAndShrinkDoesNotBounce() {
        val tracker = CaptionLayoutTracker()
        val lineHeight = 50f
        val viewportHeight = 100

        val step1 = tracker.update(
            finalIds = listOf(1L),
            finalLineCounts = mapOf(1L to 1),
            hasInterim = true,
            interimLineCount = 1,
            viewportWidthPx = 600,
            viewportHeightPx = viewportHeight,
            lineHeightPx = lineHeight,
            fontSizeSp = 18
        )
        assertEquals(2, step1.visibleWholeLines)
        assertEquals(1, step1.reservedActiveLines)
        assertEquals(0, step1.targetTopLine)

        val step2 = tracker.update(
            finalIds = listOf(1L),
            finalLineCounts = mapOf(1L to 1),
            hasInterim = true,
            interimLineCount = 2,
            viewportWidthPx = 600,
            viewportHeightPx = viewportHeight,
            lineHeightPx = lineHeight,
            fontSizeSp = 18
        )
        assertEquals(2, step2.reservedActiveLines)
        assertEquals(1, step2.targetTopLine)

        val step3 = tracker.update(
            finalIds = listOf(1L),
            finalLineCounts = mapOf(1L to 1),
            hasInterim = true,
            interimLineCount = 1,
            viewportWidthPx = 600,
            viewportHeightPx = viewportHeight,
            lineHeightPx = lineHeight,
            fontSizeSp = 18
        )
        assertEquals(2, step3.reservedActiveLines)
        assertEquals(3, step3.totalVisualLines)
        assertEquals(1, step3.targetTopLine)
    }

    @Test
    fun finalizingShorterLineAbsorbsReservedActiveSpaceWithoutBounce() {
        val tracker = CaptionLayoutTracker()

        tracker.update(
            finalIds = listOf(1L),
            finalLineCounts = mapOf(1L to 2),
            hasInterim = true,
            interimLineCount = 2,
            viewportWidthPx = 600,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )

        val unmeasured = tracker.update(
            finalIds = listOf(1L, 2L),
            finalLineCounts = mapOf(1L to 2),
            hasInterim = false,
            interimLineCount = 0,
            viewportWidthPx = 600,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )
        assertEquals(2, unmeasured.reservedActiveLines)
        assertEquals(2, unmeasured.targetTopLine)

        val measured = tracker.update(
            finalIds = listOf(1L, 2L),
            finalLineCounts = mapOf(1L to 2, 2L to 1),
            hasInterim = false,
            interimLineCount = 0,
            viewportWidthPx = 600,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )
        assertEquals(3, measured.finalVisualLines)
        assertEquals(1, measured.reservedActiveLines)
        assertEquals(4, measured.totalVisualLines)
        assertEquals(2, measured.targetTopLine)
    }

    @Test
    fun finalizingLongerLineThanReservedAdvancesByWholeLines() {
        val tracker = CaptionLayoutTracker()

        tracker.update(
            finalIds = listOf(1L),
            finalLineCounts = mapOf(1L to 1),
            hasInterim = true,
            interimLineCount = 1,
            viewportWidthPx = 600,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )

        val finalized = tracker.update(
            finalIds = listOf(1L, 2L),
            finalLineCounts = mapOf(1L to 1, 2L to 3),
            hasInterim = false,
            interimLineCount = 0,
            viewportWidthPx = 600,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )
        assertEquals(4, finalized.finalVisualLines)
        assertEquals(0, finalized.reservedActiveLines)
        assertEquals(2, finalized.targetTopLine)
    }

    @Test
    fun widthOrFontSizeChangeResetsReservedActiveLinesToCurrentInterim() {
        val tracker = CaptionLayoutTracker()

        tracker.update(
            finalIds = listOf(1L),
            finalLineCounts = mapOf(1L to 1),
            hasInterim = true,
            interimLineCount = 3,
            viewportWidthPx = 400,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )

        val resized = tracker.update(
            finalIds = listOf(1L),
            finalLineCounts = mapOf(1L to 1),
            hasInterim = true,
            interimLineCount = 1,
            viewportWidthPx = 700,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )
        assertEquals(1, resized.reservedActiveLines)
        assertEquals(2, resized.totalVisualLines)
        assertEquals(0, resized.targetTopLine)
    }

    @Test
    fun trimmingOldestFinalizedLineAdjustsScrollTargetCleanly() {
        val tracker = CaptionLayoutTracker()

        val beforeTrim = tracker.update(
            finalIds = listOf(1L, 2L, 3L),
            finalLineCounts = mapOf(1L to 1, 2L to 1, 3L to 1),
            hasInterim = true,
            interimLineCount = 2,
            viewportWidthPx = 600,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )
        assertEquals(3, beforeTrim.targetTopLine)

        val afterTrim = tracker.update(
            finalIds = listOf(2L, 3L, 4L),
            finalLineCounts = mapOf(2L to 1, 3L to 1, 4L to 1),
            hasInterim = false,
            interimLineCount = 0,
            viewportWidthPx = 600,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )
        assertEquals(3, afterTrim.finalVisualLines)
        assertEquals(1, afterTrim.reservedActiveLines)
        assertEquals(2, afterTrim.targetTopLine)
    }

    @Test
    fun emptySessionResetsTrackerState() {
        val tracker = CaptionLayoutTracker()

        tracker.update(
            finalIds = listOf(1L),
            finalLineCounts = mapOf(1L to 2),
            hasInterim = true,
            interimLineCount = 2,
            viewportWidthPx = 600,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )

        val cleared = tracker.update(
            finalIds = emptyList(),
            finalLineCounts = emptyMap(),
            hasInterim = false,
            interimLineCount = 0,
            viewportWidthPx = 600,
            viewportHeightPx = 100,
            lineHeightPx = 50f,
            fontSizeSp = 18
        )
        assertEquals(0, cleared.finalVisualLines)
        assertEquals(0, cleared.reservedActiveLines)
        assertEquals(0, cleared.targetTopLine)
    }

    @Test
    fun wholeLineScrollAndBottomSlackMatchNonIntegerViewportHeights() {
        val visible = computeVisibleWholeLines(viewportHeightPx = 120, lineHeightPx = 50f)
        assertEquals(2, visible)
        assertEquals(20f, computeBottomSlackPx(120, visible, 50f), 0.01f)
        assertEquals(100, computeWholeLineScrollPx(targetTopLine = 2, lineHeightPx = 50f, maxScrollPx = 150))
        assertEquals(0, computeWholeLineScrollPx(targetTopLine = 0, lineHeightPx = 50f, maxScrollPx = 150))
    }
}
