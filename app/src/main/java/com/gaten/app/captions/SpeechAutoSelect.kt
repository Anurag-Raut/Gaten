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
}
