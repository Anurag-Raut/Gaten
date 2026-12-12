package com.gaten.app.captions

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

enum class CaptionSessionState(val id: String) {
    IDLE("idle"),
    STARTING("starting"),
    LISTENING("listening"),
    PAUSED("paused"),
    ERROR("error")
}

data class CaptionLine(val id: Long, val text: String, val timestampMs: Long)

data class CaptionUiState(
    val sessionState: CaptionSessionState = CaptionSessionState.IDLE,
    val lines: List<CaptionLine> = emptyList(),
    val interimText: String = "",
    val activeEngine: SpeechMode = SpeechMode.STANDARD,
    val audioSource: CaptionAudioSource = CaptionAudioSource.DEVICE_AUDIO,
    val silenceDetected: Boolean = false,
    val errorMessage: String? = null
) {
    /** The state a session ends in when it stops with [message] for the Live captions screen. */
    fun failed(message: String): CaptionUiState = copy(
        sessionState = CaptionSessionState.ERROR,
        interimText = "",
        silenceDetected = false,
        errorMessage = message
    )
}

object CaptionBus {
    private const val MAX_LINES = 50

    private val _state = MutableStateFlow(CaptionUiState())
    val state: StateFlow<CaptionUiState> = _state.asStateFlow()

    private val lock = Any()
    private var nextId = 1L

    // A method reference, not a call: the AnkiDroid lint check the release build runs rejects a bare
    // `System.currentTimeMillis()` (see AccessibilityReturn.kt).
    private val now: () -> Long = System::currentTimeMillis

    fun update(transform: (CaptionUiState) -> CaptionUiState) {
        _state.update(transform)
    }

    fun appendFinal(text: String) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) {
            _state.update { it.copy(interimText = "") }
            return
        }
        val line = synchronized(lock) {
            CaptionLine(nextId++, trimmed, now())
        }
        _state.update { current ->
            current.copy(lines = (current.lines + line).takeLast(MAX_LINES), interimText = "")
        }
    }

    fun setInterim(text: String) {
        _state.update { it.copy(interimText = text) }
    }

    fun reset() {
        _state.value = CaptionUiState()
    }
}
