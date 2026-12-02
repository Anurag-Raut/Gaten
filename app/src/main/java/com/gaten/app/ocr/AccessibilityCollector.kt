/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.ocr

/**
 * A node of the accessibility tree seen through the few questions the collector asks of it.
 *
 * [AccessibilityText] adapts `AccessibilityNodeInfo` to this; the unit tests use plain fakes, so the
 * traversal, the filters, the limits and the budget are all exercised on the JVM.
 */
interface A11yNodeView {
    val packageName: String?

    /** The node's own `text` — not its content description, not its hint — or null. */
    val text: String?

    /** The node's box in display pixels. */
    val bounds: Box

    /** Whether the node is visible to the user inside its own window. */
    val isVisible: Boolean

    /** A password field, or a field currently showing its hint instead of text: never read. */
    val isSensitive: Boolean

    /** Whether the node can report one rectangle per character. */
    val hasCharacterLocations: Boolean

    val childCount: Int
    fun child(index: Int): A11yNodeView?

    /** Rectangles of characters `start until start + length`, or null when the node cannot say. */
    fun characterRects(start: Int, length: Int): List<Box?>?

    /** Called once the collector is done with the node (recycling on old platforms). */
    fun release() {}
}

/** What one accessibility pass found, and what it cost. */
data class A11yCollection(
    val nodes: List<A11yTextNode>,
    val visited: Int,
    val withCharRects: Int,
    val elapsedMs: Long,
    /** True when the character-rectangle phase ran out of budget and later nodes use their node box. */
    val rectsTruncated: Boolean
)

/**
 * Walks accessibility trees for the text the screen shows, within a time budget.
 *
 * Phase one is the traversal: every node with non-blank [A11yNodeView.text] that is visible, not
 * sensitive, not Gaten's own, not mostly under a window above it ([A11yNodeView.bounds] against
 * [occluders]), on the display and holding Japanese is kept. It has [traversalBudgetMs]; running out
 * discards the whole pass (null), because a half-walked tree says nothing about what is missing and
 * the caller falls back to OCR exactly as if there were no accessibility text at all.
 *
 * Phase two asks the kept nodes that can for per-character rectangles, [maxCharsPerNode] characters
 * at most each, within [rectBudgetMs]. A node the budget does not reach, or whose answer is missing or
 * malformed, keeps its box and gets the fallback geometry — the text is exact either way.
 *
 * Time comes from [clock] (milliseconds, monotonic), so the budget logic is deterministic in tests.
 */
class AccessibilityCollector(
    private val ownPackage: String,
    private val width: Int,
    private val height: Int,
    private val clock: () -> Long,
    private val traversalBudgetMs: Long = TRAVERSAL_BUDGET_MS,
    private val rectBudgetMs: Long = RECT_BUDGET_MS,
    private val maxCharsPerNode: Int = MAX_CHARS_PER_NODE,
    private val maxNodes: Int = MAX_NODES,
    /** Told why a pass gave nothing back, for the log. */
    private val report: (String) -> Unit = {}
) {

    private class Candidate(val view: A11yNodeView, val text: String, val bounds: Box)

    /**
     * Collects from [roots] (the top window's first). [occludersFor] gives, for the root at an
     * index, the boxes of windows drawn above it. Returns null when nothing usable came back, the
     * pass overran its traversal budget, or anything threw — all of which mean "use OCR".
     */
    fun collect(
        roots: List<A11yNodeView>,
        occludersFor: (Int) -> List<Box> = { emptyList() }
    ): A11yCollection? {
        val started = clock()
        val candidates = ArrayList<Candidate>()
        // Every node handed out is released once, whatever way the pass ends.
        val handedOut = ArrayList<A11yNodeView>()
        var visited = 0
        var overBudget = false
        try {
            for ((rootIndex, root) in roots.withIndex()) {
                if (isOwn(root.packageName)) continue
                val occluders = occludersFor(rootIndex)
                val stack = ArrayList<A11yNodeView>()
                stack.add(root)
                handedOut.add(root)
                while (stack.isNotEmpty()) {
                    if (clock() - started > traversalBudgetMs || visited >= maxNodes) {
                        overBudget = true
                        break
                    }
                    val node = stack.removeAt(stack.size - 1)
                    visited++
                    if (!node.isVisible || isOwn(node.packageName)) continue
                    take(node, occluders)?.let { candidates.add(it) }
                    // Children pushed in reverse so they pop in tree order.
                    for (i in node.childCount - 1 downTo 0) {
                        node.child(i)?.let {
                            handedOut.add(it)
                            stack.add(it)
                        }
                    }
                }
                if (overBudget) break
            }
            if (overBudget) {
                report("traversal stopped after $visited nodes in ${clock() - started} ms (budget ${traversalBudgetMs} ms, cap $maxNodes)")
                return null
            }
            val nodes = ArrayList<A11yTextNode>(candidates.size)
            var withRects = 0
            var rectsTruncated = false
            val rectDeadline = clock() + rectBudgetMs
            for (candidate in candidates) {
                var rects: List<Box?>? = null
                val view = candidate.view
                val text = candidate.text
                if (view.hasCharacterLocations && text.length <= maxCharsPerNode) {
                    if (clock() > rectDeadline) {
                        rectsTruncated = true
                    } else {
                        rects = view.characterRects(0, text.length)
                            ?.takeIf { it.size == text.length }
                            ?.map { rect -> rect?.let { AccessibilityLines.clip(it, width, height) } }
                        if (rects != null) withRects++
                    }
                }
                nodes.add(A11yTextNode(text, candidate.bounds, rects))
            }
            if (nodes.isEmpty()) {
                report("no visible Japanese text among $visited nodes")
                return null
            }
            return A11yCollection(nodes, visited, withRects, clock() - started, rectsTruncated)
        } catch (e: Exception) {
            report("traversal threw ${e.javaClass.simpleName} after $visited nodes")
            return null
        } finally {
            handedOut.forEach { runCatching { it.release() } }
        }
    }

    /** Gaten's own package, or one of its sub-packages (a debug build's suffix, say). */
    private fun isOwn(packageName: String?): Boolean =
        packageName != null && (packageName == ownPackage || packageName.startsWith("$ownPackage."))

    /** The node as a candidate, or null when it is not text worth indexing. */
    private fun take(node: A11yNodeView, occluders: List<Box>): Candidate? {
        val text = node.text ?: return null
        if (text.isBlank() || node.isSensitive) return null
        if (!JapaneseText.isJapaneseLine(text)) return null
        val bounds = AccessibilityLines.clip(node.bounds, width, height) ?: return null
        if (AccessibilityLines.isOccluded(bounds, occluders)) return null
        return Candidate(node, text, bounds)
    }

    companion object {
        /** Characters per node asked for rectangles; longer texts use the node's box. */
        const val MAX_CHARS_PER_NODE = 2_000

        /** Nodes looked at per pass: a tree this large is not a screen of text. */
        const val MAX_NODES = 4_000

        /**
         * Time to walk the trees before the pass gives up and OCR takes over. Every node is a binder
         * call into the app (about 2 ms each for a Chrome page, ~200 nodes); the pass runs beside the
         * screenshot and OCR, which take longer than this, so the budget costs no wait.
         */
        const val TRAVERSAL_BUDGET_MS = 600L

        /** Time to spend asking nodes for character rectangles. */
        const val RECT_BUDGET_MS = 200L
    }
}
