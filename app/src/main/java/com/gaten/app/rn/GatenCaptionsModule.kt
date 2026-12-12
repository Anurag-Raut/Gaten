package com.gaten.app.rn

import android.app.Activity
import android.app.StatusBarManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.speech.ModelDownloadListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.gaten.app.CaptionTileService
import com.gaten.app.R
import com.gaten.app.captions.CaptionBoxLayout
import com.gaten.app.captions.CaptionBus
import com.gaten.app.captions.CaptionOutline
import com.gaten.app.captions.CaptionPreferences
import com.gaten.app.captions.CaptionProjectionActivity
import com.gaten.app.captions.CaptionSessionState
import com.gaten.app.captions.CaptionStyleConfig
import com.gaten.app.captions.GeminiApiKeyStore
import com.gaten.app.captions.GeminiApiKeyValidator
import com.gaten.app.captions.GeminiKeyValidationResult
import com.gaten.app.captions.LiveCaptionService
import com.gaten.app.captions.SpeechAutoSelect
import com.gaten.app.captions.SpeechDownloadFailure
import com.gaten.app.captions.SpeechDownloadProgressThrottle
import com.gaten.app.captions.SpeechMode
import com.gaten.app.captions.SpeechModel
import com.gaten.app.captions.SpeechPack
import com.gaten.app.captions.SpeechPackState
import com.gaten.app.captions.SpeechPreference
import com.gaten.app.captions.SpeechRecognizerPolicy
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

class GatenCaptionsModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private data class CaptionStateSnapshot(
        val sessionState: CaptionSessionState,
        val activeEngine: SpeechMode,
        val silenceDetected: Boolean,
        val errorMessage: String?
    )

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val downloading = ConcurrentHashMap.newKeySet<String>()
    private val deleting = AtomicBoolean(false)
    private var progressThrottle: SpeechDownloadProgressThrottle? = null
    private var downloadRecognizer: SpeechRecognizer? = null

    init {
        GatenBridgeEmitter.attach(reactContext)
        scope.launch { observePack() }
        scope.launch { observeCaptionState() }
    }

    override fun getName(): String = NAME

    @ReactMethod
    fun getCaptionSettings(promise: Promise) {
        scope.launch {
            try {
                promise.resolve(settings(reactApplicationContext))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                promise.reject(CODE_STATUS_FAILED, e.message ?: "Could not read caption settings.", e)
            }
        }
    }

    @ReactMethod
    fun updateCaptionStyle(patch: ReadableMap, promise: Promise) {
        scope.launch {
            try {
                CaptionPreferences.update(reactApplicationContext) { current ->
                    applyStylePatch(current, patch)
                }
                promise.resolve(settings(reactApplicationContext))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                promise.reject(CODE_SAVE_FAILED, e.message ?: "Could not update caption style.", e)
            }
        }
    }

    @ReactMethod
    fun setSpeechMode(modeId: String, promise: Promise) {
        val mode = SpeechMode.entries.firstOrNull { it.id == modeId }
        if (mode == null) {
            promise.reject(CODE_INVALID_MODE, "Unknown speech recognition mode: $modeId")
            return
        }
        scope.launch {
            try {
                val context = reactApplicationContext
                if (mode == SpeechMode.GEMINI && !GeminiApiKeyStore(context).hasKey()) {
                    promise.reject(CODE_GEMINI_KEY_MISSING, "Add a Gemini API key first.")
                    return@launch
                }
                SpeechPreference.setMode(context, mode)
                promise.resolve(settings(context))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                promise.reject(CODE_SAVE_FAILED, e.message ?: "Could not save speech recognition mode.", e)
            }
        }
    }

    @ReactMethod
    fun setGeminiApiKey(apiKey: String, promise: Promise) {
        scope.launch {
            try {
                val context = reactApplicationContext
                val trimmed = apiKey.trim()
                when (val result = GeminiApiKeyValidator.validate(trimmed)) {
                    is GeminiKeyValidationResult.Invalid -> {
                        promise.reject(result.code, result.message)
                        return@launch
                    }
                    GeminiKeyValidationResult.Valid -> Unit
                }
                if (!GeminiApiKeyStore(context).save(trimmed)) {
                    promise.reject(CODE_SAVE_FAILED, "Could not save the Gemini API key on this device.")
                    return@launch
                }
                promise.resolve(settings(context))
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                promise.reject(CODE_SAVE_FAILED, "Could not save the Gemini API key.")
            }
        }
    }

    @ReactMethod
    fun clearGeminiApiKey(promise: Promise) {
        scope.launch {
            try {
                val context = reactApplicationContext
                val busState = CaptionBus.state.value
                val shouldStop = SpeechAutoSelect.requiresCaptionStopForGeminiKeyRemoval(
                    serviceRunning = LiveCaptionService.isRunning(),
                    sessionState = busState.sessionState,
                    activeEngine = busState.activeEngine
                )
                GeminiApiKeyStore(context).clear()
                SpeechPreference.fallbackAfterGeminiKeyRemoval(
                    context = context,
                    enhancedInstalled = SpeechModel.isInstalled(context)
                )
                if (shouldStop) {
                    LiveCaptionService.stopAndAwaitRelease(context)
                }
                promise.resolve(settings(context))
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                promise.reject(CODE_SAVE_FAILED, "Could not remove the Gemini API key.")
            }
        }
    }

    @ReactMethod
    fun downloadSpeechEngine(engineId: String, promise: Promise) {
        if (engineId == SpeechMode.STANDARD.id) {
            promise.reject(CODE_ALREADY_BUNDLED, "Standard speech recognition is built in; there is nothing to download.")
            return
        }
        val engine = SpeechModel.Engine.entries.firstOrNull { it.id == engineId }
        if (engine == null) {
            promise.reject(CODE_INVALID_ENGINE, "Unknown speech engine: $engineId")
            return
        }
        val context = reactApplicationContext
        if (!downloading.add(engine.id)) {
            promise.reject(CODE_DOWNLOAD_IN_PROGRESS, "That speech model is already downloading.")
            return
        }
        scope.launch {
            try {
                SpeechPreference.beginDownloadWindow(context)
                download(context, engine, reactApplicationContext.currentActivity)
                downloading.remove(engine.id)
                promise.resolve(settings(context))
            } catch (e: CancellationException) {
                promise.reject(CODE_DOWNLOAD_CANCELLED, "The speech model download was cancelled.")
                throw e
            } catch (e: Exception) {
                promise.reject(
                    SpeechDownloadFailure.code(e),
                    e.message ?: "The speech model could not be downloaded.",
                    e
                )
            } finally {
                downloading.remove(engine.id)
            }
        }
    }

    @ReactMethod
    fun deleteSpeechPack(promise: Promise) {
        if (downloading.isNotEmpty() || SpeechPack.isTransferring) {
            promise.reject(CODE_DOWNLOAD_IN_PROGRESS, "Wait for the speech model download to finish before deleting it.")
            return
        }
        if (!deleting.compareAndSet(false, true)) {
            promise.reject(CODE_DELETE_IN_PROGRESS, "The speech model is already being deleted.")
            return
        }
        val context = reactApplicationContext
        scope.launch {
            try {
                SpeechModel.remove(context)
                promise.resolve(settings(context))
            } catch (e: CancellationException) {
                promise.reject(CODE_DELETE_FAILED, "Deleting the speech model was cancelled.")
                throw e
            } catch (e: Exception) {
                promise.reject(
                    CODE_DELETE_FAILED,
                    e.message ?: "The speech model could not be deleted.",
                    e
                )
            } finally {
                deleting.set(false)
            }
        }
    }

    @ReactMethod
    fun startCaptions(promise: Promise) {
        try {
            CaptionProjectionActivity.launchStart(reactApplicationContext)
            promise.resolve(null)
        } catch (e: Exception) {
            promise.reject(CODE_SESSION_FAILED, e.message ?: "Could not start live captions.", e)
        }
    }

    @ReactMethod
    fun stopCaptions(promise: Promise) {
        try {
            LiveCaptionService.stop(reactApplicationContext)
            promise.resolve(null)
        } catch (e: Exception) {
            promise.reject(CODE_SESSION_FAILED, e.message ?: "Could not stop live captions.", e)
        }
    }

    @ReactMethod
    fun toggleCaptions(promise: Promise) {
        try {
            if (LiveCaptionService.isRunning()) {
                LiveCaptionService.stop(reactApplicationContext)
            } else {
                CaptionProjectionActivity.launchStart(reactApplicationContext)
            }
            promise.resolve(null)
        } catch (e: Exception) {
            promise.reject(CODE_SESSION_FAILED, e.message ?: "Could not toggle live captions.", e)
        }
    }

    @ReactMethod
    fun resetCaptionLayout(promise: Promise) {
        scope.launch {
            try {
                CaptionPreferences.resetLayouts(reactApplicationContext)
                promise.resolve(settings(reactApplicationContext))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                promise.reject(CODE_SAVE_FAILED, e.message ?: "Could not reset caption layout.", e)
            }
        }
    }

    @ReactMethod
    fun requestAddCaptionTile(promise: Promise) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            promise.resolve("unsupported")
            return
        }
        try {
            val context = reactApplicationContext
            val statusBar = context.getSystemService(StatusBarManager::class.java)
            if (statusBar == null) {
                promise.resolve("unsupported")
                return
            }
            statusBar.requestAddTileService(
                ComponentName(context, CaptionTileService::class.java),
                context.getString(R.string.caption_tile_label),
                Icon.createWithResource(context, R.drawable.ic_qs_lookup),
                context.mainExecutor
            ) { result ->
                when (result) {
                    StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED -> {
                        CaptionTileService.setTileAdded(context, true)
                        promise.resolve("added")
                    }
                    StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED -> {
                        CaptionTileService.setTileAdded(context, true)
                        promise.resolve("already_added")
                    }
                    else -> promise.resolve("declined")
                }
            }
        } catch (e: Exception) {
            promise.reject(CODE_ADD_TILE, "Could not ask the system to add the captions tile.", e)
        }
    }

    /**
     * Asks Android to download the on-device Japanese speech pack (API 33+ shows the system's own
     * prompt). Resolves "prompted" when that was requested, else opens the system speech settings.
     */
    @ReactMethod
    fun requestJapaneseSpeechDownload(promise: Promise) {
        UiThreadUtil.runOnUiThread {
            val context = reactApplicationContext
            val prompted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && try {
                if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) {
                    false
                } else {
                    releaseDownloadRecognizer()
                    val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
                    downloadRecognizer = recognizer
                    triggerDownload(context, recognizer)
                    true
                }
            } catch (e: Exception) {
                Log.w(TAG, "triggerModelDownload failed", e)
                releaseDownloadRecognizer()
                false
            }
            if (prompted) {
                promise.resolve("prompted")
                return@runOnUiThread
            }
            val screens = listOf("android.settings.VOICE_INPUT_SETTINGS", Settings.ACTION_LOCALE_SETTINGS)
            for (action in screens) {
                try {
                    context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    promise.resolve("settings")
                    return@runOnUiThread
                } catch (e: Exception) {
                    Log.w(TAG, "Could not open $action", e)
                }
            }
            promise.reject(CODE_SESSION_FAILED, "Could not open speech settings.")
        }
    }

    private fun triggerDownload(context: Context, recognizer: SpeechRecognizer) {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ja-JP")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            recognizer.triggerModelDownload(
                intent,
                context.mainExecutor,
                object : ModelDownloadListener {
                    override fun onProgress(completedPercent: Int) {}

                    override fun onSuccess() = releaseDownloadRecognizer(recognizer)

                    override fun onScheduled() = releaseDownloadRecognizer(recognizer)

                    override fun onError(error: Int) = releaseDownloadRecognizer(recognizer)
                }
            )
        } else {
            recognizer.triggerModelDownload(intent)
            // API 33 has no completion callback; the system prompt owns the download from here.
            Handler(Looper.getMainLooper()).postDelayed(
                { releaseDownloadRecognizer(recognizer) },
                DOWNLOAD_RECOGNIZER_TTL_MS
            )
        }
    }

    /** Destroys the download recognizer; with [only] set, just when it is still that instance. */
    private fun releaseDownloadRecognizer(only: SpeechRecognizer? = null) {
        val current = downloadRecognizer
        if (only != null && current !== only) return
        downloadRecognizer = null
        if (current != null) runCatching { current.destroy() }
    }

    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Double) {}

    override fun invalidate() {
        UiThreadUtil.runOnUiThread {
            releaseDownloadRecognizer()
        }
        scope.cancel()
        super.invalidate()
    }

    private suspend fun observeCaptionState() {
        CaptionBus.state
            .map { state ->
                CaptionStateSnapshot(
                    sessionState = state.sessionState,
                    activeEngine = state.activeEngine,
                    silenceDetected = state.silenceDetected,
                    errorMessage = state.errorMessage
                )
            }
            .distinctUntilChanged()
            .collect { snapshot ->
                val payload = Arguments.createMap().apply {
                    putString("sessionState", snapshot.sessionState.id)
                    putString("activeEngine", snapshot.activeEngine.id)
                    putBoolean("silenceDetected", snapshot.silenceDetected)
                    if (snapshot.errorMessage != null) {
                        putString("errorMessage", snapshot.errorMessage)
                    } else {
                        putNull("errorMessage")
                    }
                    putBoolean(
                        "speechPackMissing",
                        SpeechRecognizerPolicy.isPackMissingMessage(snapshot.errorMessage)
                    )
                }
                emitEvent(EVENT_CAPTION_STATE_CHANGED, payload)
            }
    }

    private suspend fun observePack() {
        val context = reactApplicationContext
        SpeechPack.refreshNow(context)
        SpeechPack.state.collect { state -> onPackState(context, state) }
    }

    private fun onPackState(context: Context, state: SpeechPackState) {
        when {
            state.isActivelyTransferring -> {
                SpeechPreference.beginDownloadWindow(context)
                reportProgress(state)
            }
            state.isCompleted -> {
                reportComplete(state)
                applyAutoSelect(context)
            }
            else -> stopProgress()
        }
    }

    private fun reportProgress(state: SpeechPackState) {
        val total = packTotal(state)
        val done = state.bytesDownloaded.coerceIn(0L, total)
        throttle().onBytes(done, total)
    }

    private fun reportComplete(state: SpeechPackState) {
        val total = packTotal(state)
        val done = maxOf(state.bytesDownloaded, total)
        throttle().onBytes(done, total)
        stopProgress()
    }

    private fun packTotal(state: SpeechPackState): Long =
        state.totalBytesToDownload.takeIf { it > 0 }
            ?: SpeechModel.Engine.ENHANCED.approximateDownloadBytes

    private fun throttle(): SpeechDownloadProgressThrottle =
        progressThrottle ?: SpeechDownloadProgressThrottle(
            intervalMs = PROGRESS_INTERVAL_MS,
            nowMs = { SystemClock.uptimeMillis() },
            emit = { _, bytesDone, bytesTotal -> emitProgress(bytesDone, bytesTotal) }
        ).also { progressThrottle = it }

    private fun stopProgress() {
        progressThrottle?.stop()
        progressThrottle = null
    }

    private fun applyAutoSelect(context: Context) {
        if (!SpeechPreference.isDownloadWindowOpen(context)) return
        val select = SpeechAutoSelect.shouldSelectEnhanced(
            downloadCompleted = true,
            downloadWindowOpen = true,
            manualChoiceSinceDownloadBegan = SpeechPreference.manualChoiceSinceDownloadBegan(context),
            currentMode = SpeechPreference.mode(context)
        )
        if (select) SpeechPreference.selectEnhancedAutomatically(context)
        SpeechPreference.closeDownloadWindow(context)
    }

    private fun emitProgress(bytesDone: Long, bytesTotal: Long) {
        val payload = Arguments.createMap().apply {
            putString("engine", SpeechModel.Engine.ENHANCED.id)
            putDouble("bytes", bytesDone.toDouble())
            putDouble("total", bytesTotal.toDouble())
        }
        emitEvent(EVENT_SPEECH_DOWNLOAD_PROGRESS, payload)
    }

    private fun emitEvent(name: String, payload: WritableMap) {
        try {
            if (!reactApplicationContext.hasActiveReactInstance()) return
            reactApplicationContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(name, payload)
        } catch (e: Exception) {
            Log.w(TAG, "Could not deliver $name; JS not ready", e)
        }
    }

    private suspend fun settings(context: Context): WritableMap {
        SpeechPack.refreshNow(context)
        val style = CaptionPreferences.read(context)
        val busState = CaptionBus.state.value
        val packState = SpeechPack.state.value
        val speechMode = SpeechPreference.mode(context)
        val installed = SpeechModel.isInstalled(context)
        val hasGeminiKey = GeminiApiKeyStore(context).hasKey()
        val isDownloading = downloading.isNotEmpty() || SpeechPack.isTransferring
        val running = LiveCaptionService.isRunning()
        val activeEngine = if (running) {
            busState.activeEngine
        } else {
            SpeechAutoSelect.resolveEffectiveMode(
                preferredMode = speechMode,
                enhancedInstalled = installed,
                hasGeminiKey = hasGeminiKey
            )
        }
        val totalBytes = if (isDownloading) {
            packTotal(packState)
        } else {
            packState.totalBytesToDownload
        }

        return Arguments.createMap().apply {
            putString("speechMode", speechMode.id)
            putString("activeEngine", activeEngine.id)
            putString("sessionState", busState.sessionState.id)
            putBoolean("silenceDetected", busState.silenceDetected)
            if (busState.errorMessage != null) {
                putString("errorMessage", busState.errorMessage)
            } else {
                putNull("errorMessage")
            }
            putBoolean(
                "speechPackMissing",
                SpeechRecognizerPolicy.isPackMissingMessage(busState.errorMessage)
            )
            putBoolean("speechPackInstalled", installed)
            putBoolean("speechPackDownloading", isDownloading)
            putDouble("speechPackDownloadBytes", packState.bytesDownloaded.toDouble())
            putDouble("speechPackTotalBytes", totalBytes.toDouble())
            putDouble(
                "speechPackApproxBytes",
                SpeechModel.Engine.ENHANCED.approximateDownloadBytes.toDouble()
            )
            putBoolean("canDownloadSpeechPack", SpeechPack.isPlayInstall(context))
            putBoolean("hasGeminiKey", hasGeminiKey)
            putBoolean("accessibilityEnabled", CaptionTileService.isAccessibilityServiceEnabled(context))
            putBoolean("tileAdded", CaptionTileService.isTileAdded(context))
            putMap("style", serializeStyle(style))
        }
    }

    private fun serializeStyle(style: CaptionStyleConfig): WritableMap =
        Arguments.createMap().apply {
            putInt("maxLines", style.maxLines)
            putInt("fontSizeSp", style.fontSizeSp)
            putString("textColor", formatHexColor(style.textColor))
            putDouble("textOpacity", style.textOpacity.toDouble())
            putString("boxColor", formatHexColor(style.boxColor))
            putDouble("boxOpacity", style.boxOpacity.toDouble())
            putString("textOutline", style.textOutline.id)
            putBoolean("textShadow", style.textShadow)
            putBoolean("boxLocked", style.boxLocked)
            putBoolean("showLockPill", style.showLockPill)
            putMap("portraitLayout", serializeLayout(style.portraitLayout))
            putMap("landscapeLayout", serializeLayout(style.landscapeLayout))
        }

    private fun serializeLayout(layout: CaptionBoxLayout): WritableMap =
        Arguments.createMap().apply {
            putDouble("xRatio", layout.xRatio.toDouble())
            putDouble("yRatio", layout.yRatio.toDouble())
            putDouble("widthRatio", layout.widthRatio.toDouble())
            putInt("heightDp", layout.heightDp)
        }

    private fun applyStylePatch(current: CaptionStyleConfig, patch: ReadableMap): CaptionStyleConfig =
        current.copy(
            maxLines = if (patch.hasKey("maxLines") && !patch.isNull("maxLines")) {
                patch.getInt("maxLines")
            } else {
                current.maxLines
            },
            fontSizeSp = if (patch.hasKey("fontSizeSp") && !patch.isNull("fontSizeSp")) {
                patch.getInt("fontSizeSp")
            } else {
                current.fontSizeSp
            },
            textColor = if (patch.hasKey("textColor") && !patch.isNull("textColor")) {
                parseHexColor(patch.getString("textColor"), current.textColor)
            } else {
                current.textColor
            },
            textOpacity = if (patch.hasKey("textOpacity") && !patch.isNull("textOpacity")) {
                patch.getDouble("textOpacity").toFloat()
            } else {
                current.textOpacity
            },
            boxColor = if (patch.hasKey("boxColor") && !patch.isNull("boxColor")) {
                parseHexColor(patch.getString("boxColor"), current.boxColor)
            } else {
                current.boxColor
            },
            boxOpacity = if (patch.hasKey("boxOpacity") && !patch.isNull("boxOpacity")) {
                patch.getDouble("boxOpacity").toFloat()
            } else {
                current.boxOpacity
            },
            textOutline = if (patch.hasKey("textOutline") && !patch.isNull("textOutline")) {
                CaptionOutline.fromId(patch.getString("textOutline"))
            } else {
                current.textOutline
            },
            textShadow = if (patch.hasKey("textShadow") && !patch.isNull("textShadow")) {
                patch.getBoolean("textShadow")
            } else {
                current.textShadow
            },
            boxLocked = if (patch.hasKey("boxLocked") && !patch.isNull("boxLocked")) {
                patch.getBoolean("boxLocked")
            } else {
                current.boxLocked
            },
            showLockPill = if (patch.hasKey("showLockPill") && !patch.isNull("showLockPill")) {
                patch.getBoolean("showLockPill")
            } else {
                current.showLockPill
            },
            portraitLayout = if (patch.hasKey("portraitLayout") && !patch.isNull("portraitLayout")) {
                patch.getMap("portraitLayout")?.let { mergeLayout(current.portraitLayout, it) }
                    ?: current.portraitLayout
            } else {
                current.portraitLayout
            },
            landscapeLayout = if (patch.hasKey("landscapeLayout") && !patch.isNull("landscapeLayout")) {
                patch.getMap("landscapeLayout")?.let { mergeLayout(current.landscapeLayout, it) }
                    ?: current.landscapeLayout
            } else {
                current.landscapeLayout
            }
        )

    private fun mergeLayout(current: CaptionBoxLayout, patch: ReadableMap): CaptionBoxLayout =
        CaptionBoxLayout(
            xRatio = if (patch.hasKey("xRatio") && !patch.isNull("xRatio")) {
                patch.getDouble("xRatio").toFloat()
            } else {
                current.xRatio
            },
            yRatio = if (patch.hasKey("yRatio") && !patch.isNull("yRatio")) {
                patch.getDouble("yRatio").toFloat()
            } else {
                current.yRatio
            },
            widthRatio = if (patch.hasKey("widthRatio") && !patch.isNull("widthRatio")) {
                patch.getDouble("widthRatio").toFloat()
            } else {
                current.widthRatio
            },
            heightDp = if (patch.hasKey("heightDp") && !patch.isNull("heightDp")) {
                patch.getInt("heightDp")
            } else {
                current.heightDp
            }
        )

    private fun formatHexColor(color: Int): String =
        String.format(Locale.US, "#%06X", color and 0xFFFFFF)

    private fun parseHexColor(value: String?, fallback: Int): Int {
        val hex = value?.trim()?.removePrefix("#") ?: return fallback
        if (hex.length != 6) return fallback
        val rgb = hex.toIntOrNull(16) ?: return fallback
        return 0xFF000000.toInt() or rgb
    }

    private suspend fun download(context: Context, engine: SpeechModel.Engine, activity: Activity?) {
        SpeechModel.download(context, engine, activity)
    }

    companion object {
        const val NAME = "GatenCaptions"

        private const val TAG = "GatenCaptions"
        private const val PROGRESS_INTERVAL_MS = 200L
        private const val DOWNLOAD_RECOGNIZER_TTL_MS = 15_000L
        private const val EVENT_SPEECH_DOWNLOAD_PROGRESS = "GatenSpeechDownloadProgress"
        private const val EVENT_CAPTION_STATE_CHANGED = "GatenCaptionStateChanged"

        private const val CODE_STATUS_FAILED = "CAPTION_STATUS_FAILED"
        private const val CODE_SAVE_FAILED = "CAPTION_SAVE_FAILED"
        private const val CODE_INVALID_MODE = "INVALID_SPEECH_MODE"
        private const val CODE_INVALID_ENGINE = "INVALID_SPEECH_ENGINE"
        private const val CODE_ALREADY_BUNDLED = "ENGINE_ALREADY_BUNDLED"
        private const val CODE_DOWNLOAD_IN_PROGRESS = "DOWNLOAD_IN_PROGRESS"
        private const val CODE_DOWNLOAD_CANCELLED = "DOWNLOAD_CANCELLED"
        private const val CODE_DELETE_IN_PROGRESS = "DELETE_IN_PROGRESS"
        private const val CODE_DELETE_FAILED = "SPEECH_DELETE_FAILED"
        private const val CODE_SESSION_FAILED = "CAPTION_SESSION_FAILED"
        private const val CODE_ADD_TILE = "E_CAPTION_ADD_TILE"
        private const val CODE_GEMINI_KEY_MISSING = "GEMINI_KEY_MISSING"
    }
}
