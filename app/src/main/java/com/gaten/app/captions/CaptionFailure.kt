package com.gaten.app.captions

/**
 * Turns a failure while starting live captions into a sentence the user can act on. The service
 * shows it through [CaptionBus] instead of letting the exception take the app down.
 */
internal object CaptionFailure {
    const val OVERLAY_MESSAGE = "Gaten could not show the caption box. Turn captions off and on again."
    const val BACKGROUND_START_MESSAGE =
        "Android would not let Gaten start captions from the background. Open Gaten and try again."

    fun startMessage(error: Throwable, source: CaptionAudioSource): String = when {
        isBackgroundStartDenied(error) -> BACKGROUND_START_MESSAGE
        error is SecurityException && source == CaptionAudioSource.MICROPHONE ->
            "Android blocked microphone access for live captions. Allow the microphone for Gaten and try again."
        error is SecurityException ->
            "Android blocked device audio capture. Start captions again and accept the screen sharing prompt."
        else -> "Live captions could not start (${error.javaClass.simpleName})."
    }

    // ForegroundServiceStartNotAllowedException needs API 31 to be referenced by type, so it is
    // recognised by name; it is raised when the app is not allowed to enter the foreground.
    private fun isBackgroundStartDenied(error: Throwable): Boolean =
        generateSequence(error) { it.cause }.any {
            it.javaClass.simpleName == "ForegroundServiceStartNotAllowedException"
        }
}
