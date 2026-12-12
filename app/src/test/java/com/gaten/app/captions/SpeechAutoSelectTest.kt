package com.gaten.app.captions

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechAutoSelectTest {

    @Test
    fun enhancedFallsBackToStandardAfterRemoval() {
        assertEquals(SpeechMode.STANDARD, SpeechAutoSelect.modeAfterEnhancedRemoval(SpeechMode.ENHANCED))
    }

    @Test
    fun standardStaysStandardAfterRemoval() {
        assertEquals(SpeechMode.STANDARD, SpeechAutoSelect.modeAfterEnhancedRemoval(SpeechMode.STANDARD))
    }

    @Test
    fun requiresStopWhenServiceRunningWithEnhanced() {
        assertTrue(
            SpeechAutoSelect.requiresCaptionStopForEnhancedRemoval(
                serviceRunning = true,
                sessionState = CaptionSessionState.LISTENING,
                activeEngine = SpeechMode.ENHANCED
            )
        )
        assertTrue(
            SpeechAutoSelect.requiresCaptionStopForEnhancedRemoval(
                serviceRunning = true,
                sessionState = CaptionSessionState.PAUSED,
                activeEngine = SpeechMode.ENHANCED
            )
        )
    }

    @Test
    fun requiresStopWhenServiceStartingEvenBeforeEngineActive() {
        assertTrue(
            SpeechAutoSelect.requiresCaptionStopForEnhancedRemoval(
                serviceRunning = true,
                sessionState = CaptionSessionState.STARTING,
                activeEngine = SpeechMode.STANDARD
            )
        )
    }

    @Test
    fun doesNotRequireStopWhenIdleOrRunningStandard() {
        assertFalse(
            SpeechAutoSelect.requiresCaptionStopForEnhancedRemoval(
                serviceRunning = false,
                sessionState = CaptionSessionState.IDLE,
                activeEngine = SpeechMode.ENHANCED
            )
        )
        assertFalse(
            SpeechAutoSelect.requiresCaptionStopForEnhancedRemoval(
                serviceRunning = true,
                sessionState = CaptionSessionState.LISTENING,
                activeEngine = SpeechMode.STANDARD
            )
        )
    }

    @Test
    fun geminiFallsBackToEnhancedWhenInstalledOtherwiseStandardAfterKeyRemoval() {
        assertEquals(
            SpeechMode.ENHANCED,
            SpeechAutoSelect.modeAfterGeminiKeyRemoval(SpeechMode.GEMINI, enhancedInstalled = true)
        )
        assertEquals(
            SpeechMode.STANDARD,
            SpeechAutoSelect.modeAfterGeminiKeyRemoval(SpeechMode.GEMINI, enhancedInstalled = false)
        )
        assertEquals(
            SpeechMode.ENHANCED,
            SpeechAutoSelect.modeAfterGeminiKeyRemoval(SpeechMode.ENHANCED, enhancedInstalled = true)
        )
        assertEquals(
            SpeechMode.STANDARD,
            SpeechAutoSelect.modeAfterGeminiKeyRemoval(SpeechMode.STANDARD, enhancedInstalled = true)
        )
    }

    @Test
    fun requiresStopForGeminiKeyRemovalOnlyWhenGeminiOrStarting() {
        assertTrue(
            SpeechAutoSelect.requiresCaptionStopForGeminiKeyRemoval(
                serviceRunning = true,
                sessionState = CaptionSessionState.LISTENING,
                activeEngine = SpeechMode.GEMINI
            )
        )
        assertTrue(
            SpeechAutoSelect.requiresCaptionStopForGeminiKeyRemoval(
                serviceRunning = true,
                sessionState = CaptionSessionState.STARTING,
                activeEngine = SpeechMode.STANDARD
            )
        )
        assertFalse(
            SpeechAutoSelect.requiresCaptionStopForGeminiKeyRemoval(
                serviceRunning = false,
                sessionState = CaptionSessionState.IDLE,
                activeEngine = SpeechMode.GEMINI
            )
        )
        assertFalse(
            SpeechAutoSelect.requiresCaptionStopForGeminiKeyRemoval(
                serviceRunning = true,
                sessionState = CaptionSessionState.LISTENING,
                activeEngine = SpeechMode.ENHANCED
            )
        )
    }
}
