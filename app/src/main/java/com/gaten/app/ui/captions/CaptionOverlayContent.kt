package com.gaten.app.ui.captions

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.MicNone
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.gaten.app.captions.CaptionOutline
import com.gaten.app.captions.CaptionSessionState
import com.gaten.app.captions.CaptionStyleConfig
import com.gaten.app.captions.CaptionUiState
import com.gaten.app.ui.theme.Typography

internal const val CaptionLineHeightFactor = 1.38f
internal const val CaptionVerticalPaddingDp = 8
internal const val CaptionHorizontalPaddingDp = 14
internal const val CaptionMaxHeightDp = 480

private const val InterimAlpha = 0.68f
private const val StatusAlpha = 0.6f
internal const val LockPillFadeDurationMs = 250

internal enum class CaptionGesture { MOVE, RESIZE_LEFT, RESIZE_RIGHT, RESIZE_CORNER }

internal fun captionLineHeightSp(fontSizeSp: Int): Float = fontSizeSp * CaptionLineHeightFactor

internal fun captionAutoHeightDp(style: CaptionStyleConfig): Float =
    style.maxLines * captionLineHeightSp(style.fontSizeSp) + CaptionVerticalPaddingDp * 2f

private val CaptionFont: FontFamily = Typography.displaySmall.fontFamily ?: FontFamily.Default

@Composable
internal fun FixedFontScale(content: @Composable () -> Unit) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalDensity provides Density(density.density, fontScale = 1f)) {
        content()
    }
}

@Composable
internal fun CaptionBoxContent(
    uiState: CaptionUiState,
    style: CaptionStyleConfig,
    onGestureStart: (CaptionGesture) -> Unit,
    onGestureMove: () -> Unit,
    onGestureEnd: () -> Unit,
    onTapWord: (String, Int) -> Unit
) {
    FixedFontScale {
        val locked = style.boxLocked
        val paused = uiState.sessionState == CaptionSessionState.PAUSED
        val shape = RoundedCornerShape(12.dp)
        val accent = MaterialTheme.colorScheme.primary
        val boxBackground = Color(style.boxColor).copy(alpha = style.boxOpacity)
        val currentStart by rememberUpdatedState(onGestureStart)
        val currentMove by rememberUpdatedState(onGestureMove)
        val currentEnd by rememberUpdatedState(onGestureEnd)

        var frame = Modifier
            .fillMaxSize()
            .clip(shape)
        frame = if (locked && style.boxOpacity <= 0f) frame else frame.background(boxBackground, shape)
        if (!locked) {
            frame = frame
                .border(BorderStroke(1.dp, accent.copy(alpha = 0.55f)), shape)
                .pointerInput(Unit) {
                    detectDragGestures(
                        onDragStart = { currentStart(CaptionGesture.MOVE) },
                        onDragEnd = { currentEnd() },
                        onDragCancel = { currentEnd() },
                        onDrag = { change, _ ->
                            change.consume()
                            currentMove()
                        }
                    )
                }
        }

        Box(modifier = frame) {
            CaptionLines(
                uiState = uiState,
                style = style,
                tapEnabled = !locked || paused,
                scrollEnabled = !locked || paused,
                onTapWord = onTapWord,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(
                        horizontal = CaptionHorizontalPaddingDp.dp,
                        vertical = CaptionVerticalPaddingDp.dp
                    )
            )
            if (!locked) {
                EdgeHandle(
                    modifier = Modifier.align(Alignment.CenterStart),
                    color = accent,
                    gesture = CaptionGesture.RESIZE_LEFT,
                    onGestureStart = currentStart,
                    onGestureMove = currentMove,
                    onGestureEnd = currentEnd
                )
                EdgeHandle(
                    modifier = Modifier.align(Alignment.CenterEnd),
                    color = accent,
                    gesture = CaptionGesture.RESIZE_RIGHT,
                    onGestureStart = currentStart,
                    onGestureMove = currentMove,
                    onGestureEnd = currentEnd
                )
                CornerHandle(
                    modifier = Modifier.align(Alignment.BottomEnd),
                    color = accent,
                    onGestureStart = currentStart,
                    onGestureMove = currentMove,
                    onGestureEnd = currentEnd
                )
            }
        }
    }
}

@Composable
private fun CaptionLines(
    uiState: CaptionUiState,
    style: CaptionStyleConfig,
    tapEnabled: Boolean,
    scrollEnabled: Boolean,
    onTapWord: (String, Int) -> Unit,
    modifier: Modifier
) {
    val scrollState = rememberScrollState()
    val autoPin = uiState.sessionState != CaptionSessionState.PAUSED
    LaunchedEffect(autoPin) {
        if (autoPin) {
            snapshotFlow { scrollState.maxValue }.collect { scrollState.scrollTo(it) }
        }
    }
    val paused = uiState.sessionState == CaptionSessionState.PAUSED
    Column(
        modifier = modifier.verticalScroll(scrollState, enabled = scrollEnabled && paused),
        verticalArrangement = Arrangement.Bottom
    ) {
        val empty = uiState.lines.isEmpty() && uiState.interimText.isBlank()
        if (empty) {
            val status = when (uiState.sessionState) {
                CaptionSessionState.STARTING -> "Starting captions…"
                CaptionSessionState.PAUSED -> "Captions paused"
                CaptionSessionState.ERROR -> uiState.errorMessage ?: "Captions stopped"
                else -> "Listening…"
            }
            CaptionText(text = status, style = style, alphaFactor = StatusAlpha, tapEnabled = false, onTap = {})
        }
        uiState.lines.forEach { line ->
            CaptionText(
                text = line.text,
                style = style,
                alphaFactor = 1f,
                tapEnabled = tapEnabled,
                onTap = { offset -> onTapWord(line.text, offset) }
            )
        }
        if (uiState.interimText.isNotBlank()) {
            val interim = uiState.interimText
            CaptionText(
                text = interim,
                style = style,
                alphaFactor = InterimAlpha,
                tapEnabled = tapEnabled,
                onTap = { offset -> onTapWord(interim, offset) }
            )
        }
    }
}

@Composable
private fun CaptionText(
    text: String,
    style: CaptionStyleConfig,
    alphaFactor: Float,
    tapEnabled: Boolean,
    onTap: (Int) -> Unit
) {
    val opacity = style.textOpacity * alphaFactor
    val shadow = if (style.textShadow) {
        Shadow(color = Color.Black.copy(alpha = 0.85f * opacity), offset = Offset(0f, 2f), blurRadius = 6f)
    } else {
        null
    }
    val outlined = style.textOutline != CaptionOutline.NONE
    val base = TextStyle(
        fontFamily = CaptionFont,
        fontWeight = FontWeight.Medium,
        fontSize = style.fontSizeSp.sp,
        lineHeight = captionLineHeightSp(style.fontSizeSp).sp
    )
    val fill = base.copy(
        color = Color(style.textColor).copy(alpha = opacity),
        shadow = if (outlined) null else shadow
    )
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val currentOnTap by rememberUpdatedState(onTap)
    Box(modifier = Modifier.fillMaxWidth()) {
        if (outlined) {
            val strokeWidth = if (style.textOutline == CaptionOutline.THICK) 8f else 4f
            Text(
                text = text,
                style = base.copy(
                    color = Color.Black.copy(alpha = opacity),
                    shadow = shadow,
                    drawStyle = Stroke(width = strokeWidth, join = StrokeJoin.Round)
                )
            )
        }
        Text(
            text = text,
            style = fill,
            onTextLayout = { layout = it },
            modifier = if (tapEnabled) {
                Modifier.pointerInput(text) {
                    detectTapGestures { position ->
                        val result = layout ?: return@detectTapGestures
                        val offset = result.getOffsetForPosition(position)
                        currentOnTap(offset.coerceIn(0, (text.length - 1).coerceAtLeast(0)))
                    }
                }
            } else {
                Modifier
            }
        )
    }
}

@Composable
private fun EdgeHandle(
    modifier: Modifier,
    color: Color,
    gesture: CaptionGesture,
    onGestureStart: (CaptionGesture) -> Unit,
    onGestureMove: () -> Unit,
    onGestureEnd: () -> Unit
) {
    Box(
        modifier = modifier
            .width(18.dp)
            .fillMaxHeight()
            .pointerInput(gesture) {
                detectDragGestures(
                    onDragStart = { onGestureStart(gesture) },
                    onDragEnd = { onGestureEnd() },
                    onDragCancel = { onGestureEnd() },
                    onDrag = { change, _ ->
                        change.consume()
                        onGestureMove()
                    }
                )
            },
        contentAlignment = Alignment.Center
    ) {
        Box(
            modifier = Modifier
                .width(4.dp)
                .height(22.dp)
                .background(color.copy(alpha = 0.85f), RoundedCornerShape(2.dp))
        )
    }
}

@Composable
private fun CornerHandle(
    modifier: Modifier,
    color: Color,
    onGestureStart: (CaptionGesture) -> Unit,
    onGestureMove: () -> Unit,
    onGestureEnd: () -> Unit
) {
    Box(
        modifier = modifier
            .size(22.dp)
            .pointerInput(Unit) {
                detectDragGestures(
                    onDragStart = { onGestureStart(CaptionGesture.RESIZE_CORNER) },
                    onDragEnd = { onGestureEnd() },
                    onDragCancel = { onGestureEnd() },
                    onDrag = { change, _ ->
                        change.consume()
                        onGestureMove()
                    }
                )
            },
        contentAlignment = Alignment.BottomEnd
    ) {
        Box(
            modifier = Modifier
                .padding(4.dp)
                .size(9.dp)
                .border(
                    BorderStroke(2.dp, color.copy(alpha = 0.9f)),
                    RoundedCornerShape(topStart = 0.dp, topEnd = 0.dp, bottomEnd = 3.dp, bottomStart = 0.dp)
                )
        )
    }
}

@Composable
internal fun CaptionHandleContent(
    uiState: CaptionUiState,
    style: CaptionStyleConfig,
    lockPillVisible: Boolean,
    onUnlock: () -> Unit,
    onRevealLockPill: () -> Unit,
    onPauseResume: () -> Unit,
    onLock: () -> Unit,
    onCustomize: () -> Unit,
    onClose: () -> Unit,
    onSwitchToMic: () -> Unit
) {
    FixedFontScale {
        Column(
            horizontalAlignment = Alignment.End,
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            if (uiState.silenceDetected) {
                CaptionSilencePill(onClick = onSwitchToMic)
            }
            if (style.boxLocked) {
                if (style.showLockPill) {
                    LockPill(
                        visible = lockPillVisible,
                        onUnlock = onUnlock,
                        onReveal = onRevealLockPill
                    )
                }
            } else {
                CaptionToolbar(
                    paused = uiState.sessionState == CaptionSessionState.PAUSED,
                    onPauseResume = onPauseResume,
                    onLock = onLock,
                    onCustomize = onCustomize,
                    onClose = onClose
                )
            }
        }
    }
}

@Composable
internal fun CaptionSilencePill(onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        color = colors.surface,
        contentColor = colors.onSurface,
        shape = RoundedCornerShape(50),
        border = BorderStroke(1.dp, colors.outlineVariant),
        modifier = Modifier.clip(RoundedCornerShape(50)).clickable(onClick = onClick)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Icon(
                imageVector = Icons.Rounded.MicNone,
                contentDescription = null,
                tint = colors.primary,
                modifier = Modifier.size(16.dp)
            )
            Text(
                text = "No audio detected — Switch to Mic",
                style = MaterialTheme.typography.labelMedium.copy(fontFamily = CaptionFont)
            )
        }
    }
}

@Composable
private fun LockPill(
    visible: Boolean,
    onUnlock: () -> Unit,
    onReveal: () -> Unit
) {
    val alpha by animateFloatAsState(
        targetValue = if (visible) 1f else 0f,
        animationSpec = tween(durationMillis = LockPillFadeDurationMs),
        label = "lockPillAlpha"
    )
    val colors = MaterialTheme.colorScheme
    Box(
        modifier = Modifier
            .alpha(alpha)
            .size(32.dp)
            .clip(CircleShape)
            .background(colors.surface.copy(alpha = 0.72f), CircleShape)
            .border(BorderStroke(1.dp, colors.outlineVariant.copy(alpha = 0.8f)), CircleShape)
            .clickable(onClick = if (visible) onUnlock else onReveal),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = Icons.Rounded.Lock,
            contentDescription = "Unlock captions",
            tint = colors.onSurface,
            modifier = Modifier.size(16.dp)
        )
    }
}

@Composable
private fun CaptionToolbar(
    paused: Boolean,
    onPauseResume: () -> Unit,
    onLock: () -> Unit,
    onCustomize: () -> Unit,
    onClose: () -> Unit
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        color = colors.surface,
        contentColor = colors.onSurface,
        shape = RoundedCornerShape(13.dp),
        border = BorderStroke(1.dp, colors.outlineVariant)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 4.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            ToolbarButton(
                icon = if (paused) Icons.Rounded.PlayArrow else Icons.Rounded.Pause,
                label = if (paused) "Resume captions" else "Pause captions",
                onClick = onPauseResume
            )
            ToolbarButton(icon = Icons.Rounded.Lock, label = "Lock captions", onClick = onLock)
            ToolbarButton(icon = Icons.Rounded.Tune, label = "Customize captions", onClick = onCustomize)
            ToolbarButton(icon = Icons.Rounded.Close, label = "Close captions", onClick = onClose)
        }
    }
}

@Composable
private fun ToolbarButton(icon: ImageVector, label: String, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(36.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(imageVector = icon, contentDescription = label, modifier = Modifier.size(20.dp))
    }
}
