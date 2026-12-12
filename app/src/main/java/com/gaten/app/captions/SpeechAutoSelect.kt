package com.gaten.app.captions

internal object SpeechAutoSelect {
    fun shouldSelectEnhanced(
        downloadCompleted: Boolean,
        downloadWindowOpen: Boolean,
        manualChoiceSinceDownloadBegan: Boolean,
        currentMode: SpeechMode
    ): Boolean = downloadCompleted &&
        downloadWindowOpen &&
        !manualChoiceSinceDownloadBegan &&
        currentMode != SpeechMode.ENHANCED

    fun modeAfterEnhancedRemoval(currentMode: SpeechMode): SpeechMode =
        if (currentMode == SpeechMode.ENHANCED) SpeechMode.STANDARD else currentMode

    fun modeAfterGeminiKeyRemoval(currentMode: SpeechMode, enhancedInstalled: Boolean): SpeechMode =
        if (currentMode == SpeechMode.GEMINI) {
            if (enhancedInstalled) SpeechMode.ENHANCED else SpeechMode.STANDARD
        } else {
            currentMode
        }

    fun resolveEffectiveMode(
        preferredMode: SpeechMode,
        enhancedInstalled: Boolean,
        hasGeminiKey: Boolean
    ): SpeechMode {
        val adjusted = if (preferredMode == SpeechMode.GEMINI && !hasGeminiKey) {
            modeAfterGeminiKeyRemoval(preferredMode, enhancedInstalled)
        } else {
            preferredMode
        }
        return when {
            adjusted == SpeechMode.GEMINI && hasGeminiKey -> SpeechMode.GEMINI
            adjusted == SpeechMode.ENHANCED && enhancedInstalled -> SpeechMode.ENHANCED
            else -> SpeechMode.STANDARD
        }
    }

    fun requiresCaptionStopForEnhancedRemoval(
        serviceRunning: Boolean,
        sessionState: CaptionSessionState,
        activeEngine: SpeechMode
    ): Boolean = serviceRunning &&
        (activeEngine == SpeechMode.ENHANCED || sessionState == CaptionSessionState.STARTING)

    fun requiresCaptionStopForGeminiKeyRemoval(
        serviceRunning: Boolean,
        sessionState: CaptionSessionState,
        activeEngine: SpeechMode
    ): Boolean = serviceRunning &&
        (activeEngine == SpeechMode.GEMINI || sessionState == CaptionSessionState.STARTING)
}
