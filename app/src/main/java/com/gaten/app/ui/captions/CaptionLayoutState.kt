package com.gaten.app.ui.captions

import kotlin.math.floor
import kotlin.math.roundToInt

internal data class CaptionLayoutSnapshot(
    val finalVisualLines: Int = 0,
    val interimVisualLines: Int = 0,
    val reservedActiveLines: Int = 0,
    val visibleWholeLines: Int = 1,
    val targetTopLine: Int = 0
) {
    val activeVisualLines: Int
        get() = maxOf(interimVisualLines, reservedActiveLines)

    val totalVisualLines: Int
        get() = finalVisualLines + activeVisualLines
}

internal class CaptionLayoutTracker {
    private var reservedActiveLines: Int = 0
    private var layoutKey: LayoutKey? = null
    private val measuredFinalLines = LinkedHashMap<Long, Int>()
    private val accountedFinalIds = HashSet<Long>()

    private data class LayoutKey(
        val widthPx: Int,
        val fontSizeSp: Int
    )

    fun reset() {
        reservedActiveLines = 0
        measuredFinalLines.clear()
        accountedFinalIds.clear()
    }

    /** Keep space for the longest interim revision until newly finalized lines take its place.
     * Use IDs because the history drops the oldest line when it reaches its limit. */
    fun update(
        finalIds: List<Long>,
        finalLineCounts: Map<Long, Int>,
        hasInterim: Boolean,
        interimLineCount: Int,
        viewportWidthPx: Int,
        viewportHeightPx: Int,
        lineHeightPx: Float,
        fontSizeSp: Int
    ): CaptionLayoutSnapshot {
        val visibleWholeLines = computeVisibleWholeLines(viewportHeightPx, lineHeightPx)
        val clampedInterim = if (hasInterim) interimLineCount.coerceAtLeast(0) else 0

        if (finalIds.isEmpty() && !hasInterim) {
            reset()
            return CaptionLayoutSnapshot(visibleWholeLines = visibleWholeLines)
        }

        val currentKey = if (viewportWidthPx > 0) LayoutKey(viewportWidthPx, fontSizeSp) else null
        if (currentKey != null && layoutKey != null && layoutKey != currentKey) {
            reservedActiveLines = clampedInterim
            measuredFinalLines.clear()
            accountedFinalIds.clear()
            accountedFinalIds.addAll(finalIds)
        }
        if (currentKey != null) {
            layoutKey = currentKey
        }

        val activeIdSet = finalIds.toHashSet()
        measuredFinalLines.keys.retainAll(activeIdSet)
        accountedFinalIds.retainAll(activeIdSet)

        var addedMeasuredFinalLines = 0
        for (id in finalIds) {
            val count = finalLineCounts[id]?.coerceAtLeast(1) ?: continue
            measuredFinalLines[id] = count
            if (accountedFinalIds.add(id)) {
                addedMeasuredFinalLines += count
            }
        }

        val absorbedReserved = (reservedActiveLines - addedMeasuredFinalLines).coerceAtLeast(0)
        reservedActiveLines = maxOf(absorbedReserved, clampedInterim)

        val finalVisualLines = finalIds.sumOf { id -> measuredFinalLines[id] ?: 0 }
        val activeVisualLines = maxOf(clampedInterim, reservedActiveLines)
        val totalVisualLines = finalVisualLines + activeVisualLines
        val targetTopLine = (totalVisualLines - visibleWholeLines).coerceAtLeast(0)

        return CaptionLayoutSnapshot(
            finalVisualLines = finalVisualLines,
            interimVisualLines = clampedInterim,
            reservedActiveLines = reservedActiveLines,
            visibleWholeLines = visibleWholeLines,
            targetTopLine = targetTopLine
        )
    }
}

internal fun computeVisibleWholeLines(viewportHeightPx: Int, lineHeightPx: Float): Int {
    if (viewportHeightPx <= 0 || lineHeightPx <= 0f) return 1
    return floor((viewportHeightPx + 0.5f) / lineHeightPx).toInt().coerceAtLeast(1)
}

internal fun computeWholeLineScrollPx(
    targetTopLine: Int,
    lineHeightPx: Float,
    maxScrollPx: Int
): Int {
    if (targetTopLine <= 0 || lineHeightPx <= 0f || maxScrollPx <= 0) return 0
    return (targetTopLine * lineHeightPx).roundToInt().coerceIn(0, maxScrollPx)
}

internal fun computeBottomSlackPx(
    viewportHeightPx: Int,
    visibleWholeLines: Int,
    lineHeightPx: Float
): Float {
    if (viewportHeightPx <= 0 || lineHeightPx <= 0f) return 0f
    return (viewportHeightPx - visibleWholeLines * lineHeightPx).coerceAtLeast(0f)
}
