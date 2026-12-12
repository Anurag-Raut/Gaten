package com.gaten.app.captions

import android.app.Activity
import android.content.Context
import java.io.File

object SpeechModel {
    enum class Engine(
        val id: String,
        val displayName: String,
        val revision: String,
        val approximateDownloadBytes: Long
    ) {
        ENHANCED("enhanced", "Enhanced", "reazonspeech-k2-v2-int8-silero-v5", 162_685_301L)
    }

    internal data class PackFile(val name: String, val size: Long)

    const val ENCODER_FILE = "encoder-epoch-99-avg-1.int8.onnx"
    const val DECODER_FILE = "decoder-epoch-99-avg-1.int8.onnx"
    const val JOINER_FILE = "joiner-epoch-99-avg-1.int8.onnx"
    const val TOKENS_FILE = "tokens.txt"
    const val VAD_FILE = "silero_vad_v5.onnx"

    internal val files: List<PackFile> = listOf(
        PackFile(ENCODER_FILE, 154_670_139L),
        PackFile(DECODER_FILE, 2_959_337L),
        PackFile(JOINER_FILE, 2_696_970L),
        PackFile(TOKENS_FILE, 45_754L),
        PackFile(VAD_FILE, 2_313_101L)
    )

    fun dir(context: Context): File? = SpeechPack.completeDir(context, files)

    fun encoderFile(context: Context): File? = dir(context)?.let { File(it, ENCODER_FILE) }

    fun decoderFile(context: Context): File? = dir(context)?.let { File(it, DECODER_FILE) }

    fun joinerFile(context: Context): File? = dir(context)?.let { File(it, JOINER_FILE) }

    fun tokensFile(context: Context): File? = dir(context)?.let { File(it, TOKENS_FILE) }

    fun vadFile(context: Context): File? = dir(context)?.let { File(it, VAD_FILE) }

    fun isInstalled(context: Context): Boolean = dir(context) != null

    suspend fun download(context: Context, engine: Engine, activity: Activity? = null) {
        if (SpeechPack.ensureInstalled(context, files, activity)) return
        throw DownloadException(
            "Gaten was not installed by Google Play, so ${engine.displayName} speech recognition cannot be downloaded here."
        )
    }

    suspend fun remove(context: Context) {
        val previousMode = SpeechPreference.fallbackToStandardAfterRemoval(context)
        try {
            val busState = CaptionBus.state.value
            if (SpeechAutoSelect.requiresCaptionStopForEnhancedRemoval(
                    serviceRunning = LiveCaptionService.isRunning(),
                    sessionState = busState.sessionState,
                    activeEngine = busState.activeEngine
                )
            ) {
                val stopped = LiveCaptionService.stopAndAwaitRelease(context)
                if (!stopped) {
                    throw RemoveException("Could not stop live captions before deleting the speech model.")
                }
            }
            SpeechPack.remove(context)
        } catch (e: Throwable) {
            if (previousMode != SpeechPreference.mode(context) && isInstalled(context)) {
                SpeechPreference.restoreMode(context, previousMode)
            }
            throw e
        }
    }

    class DownloadException(message: String, cause: Throwable? = null) : Exception(message, cause)

    class RemoveException(message: String, cause: Throwable? = null) : Exception(message, cause)
}
