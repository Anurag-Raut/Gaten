package com.gaten.app.captions

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.IOException

class CaptionStateTest {

    @Before
    fun resetBus() {
        CaptionBus.reset()
    }

    @Test
    fun sessionStatesHaveExpectedBridgeIds() {
        assertEquals("idle", CaptionSessionState.IDLE.id)
        assertEquals("starting", CaptionSessionState.STARTING.id)
        assertEquals("listening", CaptionSessionState.LISTENING.id)
        assertEquals("paused", CaptionSessionState.PAUSED.id)
        assertEquals("error", CaptionSessionState.ERROR.id)
    }

    @Test
    fun failedKeepsLinesButClearsLiveFieldsAndShowsTheMessage() {
        CaptionBus.appendFinal("こんにちは")
        CaptionBus.setInterim("途中")
        CaptionBus.update { it.copy(silenceDetected = true) }

        CaptionBus.update { it.failed(CaptionFailure.OVERLAY_MESSAGE) }

        val state = CaptionBus.state.value
        assertEquals(CaptionSessionState.ERROR, state.sessionState)
        assertEquals("", state.interimText)
        assertFalse(state.silenceDetected)
        assertEquals(CaptionFailure.OVERLAY_MESSAGE, state.errorMessage)
        assertEquals(1, state.lines.size)
    }

    @Test
    fun appendFinalTrimsClearsInterimAndAssignsIncreasingIds() {
        CaptionBus.setInterim("途中の文字")
        assertEquals("途中の文字", CaptionBus.state.value.interimText)

        CaptionBus.appendFinal("  こんにちは  ")
        val state1 = CaptionBus.state.value
        assertEquals("", state1.interimText)
        assertEquals(1, state1.lines.size)
        assertEquals("こんにちは", state1.lines[0].text)

        CaptionBus.setInterim("次の文")
        CaptionBus.appendFinal("   ")
        val state2 = CaptionBus.state.value
        assertEquals("", state2.interimText)
        assertEquals(1, state2.lines.size)

        CaptionBus.appendFinal("こんばんは")
        val state3 = CaptionBus.state.value
        assertEquals(2, state3.lines.size)
        assertTrue(state3.lines[1].id > state3.lines[0].id)
    }

    @Test
    fun appendFinalCapsHistoryAtFiftyLines() {
        for (i in 1..60) {
            CaptionBus.appendFinal("行$i")
        }
        val lines = CaptionBus.state.value.lines
        assertEquals(50, lines.size)
        assertEquals("行11", lines.first().text)
        assertEquals("行60", lines.last().text)
    }

    @Test
    fun updateAndResetStateTransitions() {
        CaptionBus.update {
            it.copy(
                sessionState = CaptionSessionState.LISTENING,
                activeEngine = SpeechMode.ENHANCED,
                audioSource = CaptionAudioSource.MICROPHONE,
                silenceDetected = true,
                errorMessage = "test error"
            )
        }
        val updated = CaptionBus.state.value
        assertEquals(CaptionSessionState.LISTENING, updated.sessionState)
        assertEquals(SpeechMode.ENHANCED, updated.activeEngine)
        assertEquals(CaptionAudioSource.MICROPHONE, updated.audioSource)
        assertTrue(updated.silenceDetected)
        assertEquals("test error", updated.errorMessage)

        CaptionBus.reset()
        val reset = CaptionBus.state.value
        assertEquals(CaptionSessionState.IDLE, reset.sessionState)
        assertEquals(SpeechMode.STANDARD, reset.activeEngine)
        assertEquals(CaptionAudioSource.DEVICE_AUDIO, reset.audioSource)
        assertFalse(reset.silenceDetected)
        assertNull(reset.errorMessage)
        assertTrue(reset.lines.isEmpty())
    }

    @Test
    fun speechAutoSelectAndFailureClassification() {
        assertTrue(
            SpeechAutoSelect.shouldSelectEnhanced(
                downloadCompleted = true,
                downloadWindowOpen = true,
                manualChoiceSinceDownloadBegan = false,
                currentMode = SpeechMode.STANDARD
            )
        )
        assertFalse(
            SpeechAutoSelect.shouldSelectEnhanced(
                downloadCompleted = true,
                downloadWindowOpen = true,
                manualChoiceSinceDownloadBegan = true,
                currentMode = SpeechMode.STANDARD
            )
        )
        assertFalse(
            SpeechAutoSelect.shouldSelectEnhanced(
                downloadCompleted = true,
                downloadWindowOpen = true,
                manualChoiceSinceDownloadBegan = false,
                currentMode = SpeechMode.ENHANCED
            )
        )

        assertEquals(
            SpeechDownloadFailure.NO_SPACE,
            SpeechDownloadFailure.code(IOException("ENOSPC (No space left on device)"))
        )
        assertEquals(
            SpeechDownloadFailure.OFFLINE,
            SpeechDownloadFailure.code(IOException("network down"))
        )
        assertEquals(
            SpeechDownloadFailure.GENERIC,
            SpeechDownloadFailure.code(SpeechModel.DownloadException("not from play"))
        )
    }
}
