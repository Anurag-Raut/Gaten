package com.gaten.app.captions

/** Which Android recognizer the Standard engine is talking to. */
internal enum class RecognizerKind {
    /** `createOnDeviceSpeechRecognizer`: offline, needs the Japanese language pack installed. */
    ON_DEVICE,

    /** `createSpeechRecognizer`: the system default service. */
    DEFAULT,
}

/** What the engine should do after the recognizer reports an error. */
internal sealed interface SpeechErrorAction {
    /** Transient: restart listening, counting it as a failure only when [countFailure]. */
    data class Retry(val delayMs: Long, val countFailure: Boolean, val recreate: Boolean = false) : SpeechErrorAction

    /** Stop the session and show [message]. */
    data class Fatal(val message: String) : SpeechErrorAction
}

/** Pure error-code decisions for [SystemSpeechRecognizer]; no Android types so it runs on the JVM. */
internal object SpeechRecognizerPolicy {
    // Values of the matching SpeechRecognizer.ERROR_* constants (12 and 13 need API 31).
    const val ERROR_CLIENT = 5
    const val ERROR_SPEECH_TIMEOUT = 6
    const val ERROR_NO_MATCH = 7
    const val ERROR_RECOGNIZER_BUSY = 8
    const val ERROR_INSUFFICIENT_PERMISSIONS = 9
    const val ERROR_LANGUAGE_NOT_SUPPORTED = 12
    const val ERROR_LANGUAGE_UNAVAILABLE = 13

    const val NO_MATCH_BACKOFF_MS = 150L
    const val BUSY_BACKOFF_MS = 300L
    const val ERROR_BACKOFF_MS = 500L

    const val MSG_NOT_AVAILABLE = "Japanese speech recognition is not available on this device"

    /** The Live captions screen shows its "Download Japanese speech" action for exactly this message. */
    const val MSG_PACK_MISSING = "Japanese offline speech isn't downloaded"
    const val MSG_PERMISSION = "Microphone permission is required for speech recognition"

    fun isLanguageError(code: Int): Boolean =
        code == ERROR_LANGUAGE_NOT_SUPPORTED || code == ERROR_LANGUAGE_UNAVAILABLE

    fun isPackMissingMessage(message: String?): Boolean = message == MSG_PACK_MISSING

    fun onError(code: Int, kind: RecognizerKind): SpeechErrorAction = when {
        code == ERROR_NO_MATCH || code == ERROR_SPEECH_TIMEOUT ->
            SpeechErrorAction.Retry(NO_MATCH_BACKOFF_MS, countFailure = false)
        code == ERROR_INSUFFICIENT_PERMISSIONS -> SpeechErrorAction.Fatal(MSG_PERMISSION)
        isLanguageError(code) -> SpeechErrorAction.Fatal(
            // On-device refusing ja-JP means the pack is missing and can be fetched; the default
            // service refusing it (Moto-style, no on-device service) is a dead end.
            if (kind == RecognizerKind.ON_DEVICE) MSG_PACK_MISSING else MSG_NOT_AVAILABLE
        )
        code == ERROR_RECOGNIZER_BUSY -> SpeechErrorAction.Retry(BUSY_BACKOFF_MS, countFailure = true, recreate = true)
        code == ERROR_CLIENT -> SpeechErrorAction.Retry(NO_MATCH_BACKOFF_MS, countFailure = true)
        else -> SpeechErrorAction.Retry(ERROR_BACKOFF_MS, countFailure = true)
    }
}
