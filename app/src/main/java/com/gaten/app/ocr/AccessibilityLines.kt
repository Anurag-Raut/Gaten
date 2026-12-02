/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.ocr

/**
 * One text node of the accessibility tree, as far as the index cares: the exact string the app
 * exposed, where it sits on the display, and — when the node could provide them — one rectangle per
 * UTF-16 character of [text] (null for a character that is off screen).
 *
 * [bounds] and [charRects] are display pixels, which is the capture's coordinate space: the
 * screenshot is the whole display from its origin, so no transform is needed ([ViewMapping] then
 * carries both OCR and accessibility boxes to the window the same way).
 */
data class A11yTextNode(
    val text: String,
    val bounds: Box,
    val charRects: List<Box?>? = null
)

/**
 * The pure core of the accessibility text path: turns nodes into [ScreenLine]s and merges them with
 * the OCR index. No Android here, so the line splitting, the overlap rule and the Japanese filter
 * are unit-tested on the JVM; [AccessibilityText] is the thin Android layer that feeds it.
 *
 * Every line made here is tagged [LineSource.ACCESSIBILITY]: its text is the app's own string and
 * nothing downstream may re-read, repair or replace it.
 */
object AccessibilityLines {

    /** Fraction of an OCR line's box that accessibility text must cover for the OCR line to go. */
    const val COVERED_FRACTION = 0.5

    /** A box counts as one line of text when it is no taller than this many character cells. */
    private const val LINE_SHAPE_SLACK = 1.6

    /** What a node's box looks like when there are no per-character rectangles to go by. */
    enum class Shape { HORIZONTAL_LINE, VERTICAL_LINE, BLOCK }

    /**
     * The shape of a [length]-character text in [bounds]: a single row, a single column (tategaki),
     * or a block of several lines. A character cell is estimated as the box's short side, so a box
     * that holds the whole text in one row or one column is a line, and anything fatter is a block
     * that wrapped.
     */
    fun shapeOf(bounds: Box, length: Int): Shape {
        if (length <= 0 || bounds.width <= 0 || bounds.height <= 0) return Shape.BLOCK
        if (bounds.height <= LINE_SHAPE_SLACK * bounds.width / length) return Shape.HORIZONTAL_LINE
        if (length > 1 && bounds.width <= LINE_SHAPE_SLACK * bounds.height / length) return Shape.VERTICAL_LINE
        return Shape.BLOCK
    }

    /**
     * The Japanese lines [node] holds, with exact character boxes when [A11yTextNode.charRects]
     * lines up with its text, and the node's own box otherwise.
     *
     * With rectangles, the text is split into visual lines by where the characters actually sit
     * ([splitByRects]); without them, it is split on newlines, each piece gets an even share of the
     * node's box and [refine] — when given — may improve a line that looks like a single row or
     * column (the app tightens it onto its ink). A block that wrapped without telling us where
     * keeps its whole box: a tap on it still selects exactly the app's text.
     *
     * Lines with no Japanese in them are dropped, by the same rule as OCR lines
     * ([JapaneseText.isJapaneseLine]).
     */
    fun linesFor(node: A11yTextNode, refine: ((ScreenLine) -> ScreenLine)? = null): List<ScreenLine> {
        val rects = node.charRects
        val lines = if (rects != null && rects.size == node.text.length) {
            splitByRects(node.text, rects)
        } else {
            splitWithoutRects(node, refine)
        }
        return lines.filter { JapaneseText.isJapaneseLine(it.text) }
    }

    /** All usable nodes' lines, de-duplicated (two windows can expose the same node twice). */
    fun linesFor(nodes: List<A11yTextNode>, refine: ((ScreenLine) -> ScreenLine)? = null): List<ScreenLine> {
        val seen = HashSet<Pair<String, Box>>()
        return nodes.flatMap { linesFor(it, refine) }.filter { seen.add(it.text to it.bounds) }
    }

    private fun splitWithoutRects(node: A11yTextNode, refine: ((ScreenLine) -> ScreenLine)?): List<ScreenLine> {
        val pieces = node.text.split('\n').map { it.trim('\r', ' ', '\t', '　') }.filter { it.isNotEmpty() }
        if (pieces.isEmpty()) return emptyList()
        val bounds = node.bounds
        if (bounds.width <= 0 || bounds.height <= 0) return emptyList()
        return pieces.mapIndexed { index, text ->
            // Several lines share the node's box top to bottom; one line keeps all of it.
            val box = if (pieces.size == 1) bounds else Box(
                bounds.left,
                bounds.top + bounds.height * index / pieces.size,
                bounds.right,
                bounds.top + bounds.height * (index + 1) / pieces.size
            )
            val shape = shapeOf(box, text.length)
            val vertical = shape == Shape.VERTICAL_LINE
            val line = ScreenLine(
                text, box, vertical, interpolateCharBoxes(text, box, vertical),
                source = LineSource.ACCESSIBILITY
            )
            if (refine != null && shape != Shape.BLOCK) refine(line) else line
        }
    }

    /**
     * Splits [text] into visual lines using one rectangle per character.
     *
     * A newline ends a line and is not part of any. A null or empty rectangle is a character that
     * is off screen: it ends the line too, except for whitespace and invisible formatting marks,
     * which stay in place with a zero-width box so the text is never altered mid-line. A character
     * starts a new line when it does not sit on the current one — measured across the line's axis,
     * which is found from its first two characters (a row if they are side by side, a column if they
     * are one above the other) — or when it jumps back behind its predecessor along the axis, which
     * is how a wrap looks when line boxes overlap. Leading and trailing whitespace is trimmed off
     * each line, boxes with it, so `charBoxes.size == text.length` always holds.
     */
    fun splitByRects(text: String, rects: List<Box?>): List<ScreenLine> {
        require(rects.size == text.length) { "one rectangle per character" }
        val out = ArrayList<ScreenLine>()
        val chars = StringBuilder()
        val boxes = ArrayList<Box>()
        var vertical: Boolean? = null
        var union: Box? = null

        fun flush() {
            if (chars.isNotEmpty()) {
                var from = 0
                var to = chars.length
                while (from < to && chars[from].isWhitespace()) from++
                while (to > from && chars[to - 1].isWhitespace()) to--
                if (from < to) {
                    val kept = boxes.subList(from, to).toList()
                    val bounds = Box(
                        kept.minOf { it.left }, kept.minOf { it.top },
                        kept.maxOf { it.right }, kept.maxOf { it.bottom }
                    )
                    if (bounds.width > 0 && bounds.height > 0) {
                        out.add(
                            ScreenLine(
                                chars.substring(from, to), bounds, vertical == true, kept,
                                source = LineSource.ACCESSIBILITY
                            )
                        )
                    }
                }
            }
            chars.setLength(0)
            boxes.clear()
            vertical = null
            union = null
        }

        for (index in text.indices) {
            val char = text[index]
            if (char == '\n' || char == '\r') {
                flush()
                continue
            }
            val rect = rects[index]
            if (rect == null || rect.width <= 0 || rect.height <= 0) {
                if (chars.isNotEmpty() && (char.isWhitespace() || Character.getType(char) == Character.FORMAT.toInt())) {
                    val edge = boxes.last()
                    val x = if (vertical == true) edge.left else edge.right
                    val y = if (vertical == true) edge.bottom else edge.top
                    boxes.add(Box(x, y, x, y))
                    chars.append(char)
                } else if (!(chars.isEmpty() && char.isWhitespace())) {
                    flush()
                }
                continue
            }
            val current = union
            if (current != null) {
                val previous = boxes.last { it.width > 0 && it.height > 0 }
                if (!continuesLine(current, previous, rect, vertical)) {
                    flush()
                } else if (vertical == null) {
                    vertical = orientationOf(current, rect)
                }
            }
            chars.append(char)
            boxes.add(rect)
            union = union?.let { u ->
                Box(minOf(u.left, rect.left), minOf(u.top, rect.top), maxOf(u.right, rect.right), maxOf(u.bottom, rect.bottom))
            } ?: rect
        }
        flush()
        return out
    }

    /** Row or column, from how [next] sits against what the line holds so far; row when unclear. */
    private fun orientationOf(line: Box, next: Box): Boolean? = when {
        overlapFraction(line.top, line.bottom, next.top, next.bottom) >= 0.5 -> false
        overlapFraction(line.left, line.right, next.left, next.right) >= 0.5 -> true
        else -> null
    }

    private fun continuesLine(line: Box, previous: Box, next: Box, vertical: Boolean?): Boolean {
        val asRow = overlapFraction(line.top, line.bottom, next.top, next.bottom) >= 0.5 &&
            next.centreX >= previous.left
        val asColumn = overlapFraction(line.left, line.right, next.left, next.right) >= 0.5 &&
            next.centreY >= previous.top
        return when (vertical) {
            false -> asRow
            true -> asColumn
            null -> asRow || asColumn
        }
    }

    /** Overlap of two spans over the shorter one, 0 when they do not touch. */
    private fun overlapFraction(aLow: Int, aHigh: Int, bLow: Int, bHigh: Int): Double {
        val shorter = minOf(aHigh - aLow, bHigh - bLow)
        if (shorter <= 0) return 0.0
        val overlap = minOf(aHigh, bHigh) - maxOf(aLow, bLow)
        return if (overlap <= 0) 0.0 else overlap.toDouble() / shorter
    }

    /** [box] clipped to a [width]x[height] display, or null when nothing of it is on screen. */
    fun clip(box: Box, width: Int, height: Int): Box? {
        val clipped = Box(
            box.left.coerceIn(0, width), box.top.coerceIn(0, height),
            box.right.coerceIn(0, width), box.bottom.coerceIn(0, height)
        )
        return clipped.takeIf { it.width > 0 && it.height > 0 }
    }

    /** True when more than [COVERED_FRACTION] of [box] lies under the [covers]. */
    fun isCovered(box: Box, covers: List<Box>): Boolean {
        val area = box.width.toLong() * box.height
        if (area <= 0) return false
        var covered = 0L
        for (cover in covers) {
            val w = minOf(box.right, cover.right) - maxOf(box.left, cover.left)
            val h = minOf(box.bottom, cover.bottom) - maxOf(box.top, cover.top)
            if (w > 0 && h > 0) covered += w.toLong() * h
        }
        return covered > area * COVERED_FRACTION
    }

    /**
     * The screen index from the accessibility lines [a11y] and the OCR index [ocr].
     *
     * An OCR line whose box is more than [COVERED_FRACTION] covered by accessibility text is dropped:
     * the app's own string for that text wins over a reading of its pixels. The accessibility lines
     * come first, in tree order, then what is left of OCR in the order it had. With no accessibility
     * lines the OCR index comes back as it was — same object, so that path is exactly today's. With no
     * OCR index (the recogniser failed) the accessibility lines alone are the index; null only when
     * there is nothing at all.
     */
    fun merge(ocr: ScreenText?, a11y: List<ScreenLine>, width: Int, height: Int): ScreenText? {
        if (a11y.isEmpty()) return ocr
        if (ocr == null) return ScreenText(a11y, width, height)
        val covers = a11y.map { it.bounds }
        val remaining = ocr.lines.filterNot { isCovered(it.bounds, covers) }
        return ScreenText(a11y + remaining, ocr.width, ocr.height)
    }

    /** True when [bounds] lies mostly under a window drawn above it, so its text is not what the user sees. */
    fun isOccluded(bounds: Box, occluders: List<Box>): Boolean = isCovered(bounds, occluders)
}
