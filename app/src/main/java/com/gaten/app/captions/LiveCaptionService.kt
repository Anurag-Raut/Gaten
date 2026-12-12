package com.gaten.app.captions

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import com.gaten.app.R
import com.gaten.app.update.InAppUpdates
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

class LiveCaptionService : Service() {

    private val mainHandler = Handler(Looper.getMainLooper())

    private var projection: MediaProjection? = null
    private var captureThread: CaptureThread? = null
    @Volatile private var recognizer: CaptionRecognizer? = null
    @Volatile private var paused = false
    private var audioSource = CaptionAudioSource.DEVICE_AUDIO
    private var generation = 0
    private var foregroundStarted = false

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            mainHandler.post { handleProjectionStopped() }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        _running.value = true
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            dispatch(intent)
        } catch (t: Throwable) {
            Log.e(TAG, "Live captions command failed", t)
            failAndStop(CaptionFailure.startMessage(t, audioSource))
        }
        return START_NOT_STICKY
    }

    private fun dispatch(intent: Intent?) {
        when (intent?.action) {
            ACTION_START_PROJECTION -> {
                val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0)
                val data = IntentCompat.getParcelableExtra(intent, EXTRA_RESULT_DATA, Intent::class.java)
                if (data == null) {
                    failAndStop("Screen capture permission was not granted")
                } else {
                    startSession(CaptionAudioSource.DEVICE_AUDIO, resultCode, data)
                }
            }
            ACTION_START_MICROPHONE -> startSession(CaptionAudioSource.MICROPHONE, 0, null)
            ACTION_SWITCH_MICROPHONE -> startSession(CaptionAudioSource.MICROPHONE, 0, null)
            ACTION_PAUSE -> pauseSession()
            ACTION_RESUME -> resumeSession()
            ACTION_STOP -> {
                val reason = intent.getStringExtra(EXTRA_ERROR_MESSAGE)
                shutdown(if (reason == null) CaptionSessionState.IDLE else CaptionSessionState.ERROR, reason)
            }
            else -> if (!foregroundStarted) shutdown(CaptionSessionState.IDLE, null)
        }
    }

    override fun onDestroy() {
        tearDownSession()
        _running.value = false
        super.onDestroy()
        InAppUpdates.onBusyCleared()
    }

    private fun startSession(source: CaptionAudioSource, resultCode: Int, data: Intent?) {
        tearDownSession()
        audioSource = source
        paused = false
        generation++
        // Enter the foreground before anything else: startForegroundService() gives the service a
        // few seconds to do it, and the state update below drives the overlay windows
        // synchronously on this thread.
        val type = if (source == CaptionAudioSource.DEVICE_AUDIO) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        } else {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }
        try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(), type)
            foregroundStarted = true
        } catch (t: Throwable) {
            Log.e(TAG, "Could not enter the foreground", t)
            failAndStop(CaptionFailure.startMessage(t, source))
            return
        }
        CaptionBus.update {
            it.copy(
                sessionState = CaptionSessionState.STARTING,
                audioSource = source,
                interimText = "",
                silenceDetected = false,
                errorMessage = null
            )
        }
        val stateAfterStart = CaptionBus.state.value
        if (stateAfterStart.sessionState == CaptionSessionState.ERROR) {
            shutdown(CaptionSessionState.ERROR, stateAfterStart.errorMessage)
            return
        }
        if (source == CaptionAudioSource.DEVICE_AUDIO) {
            val manager = getSystemService(MediaProjectionManager::class.java)
            val created = try {
                if (data == null) null else manager?.getMediaProjection(resultCode, data)
            } catch (t: Throwable) {
                Log.e(TAG, "Could not obtain media projection", t)
                null
            }
            if (created == null) {
                failAndStop("Device audio capture is unavailable")
                return
            }
            created.registerCallback(projectionCallback, mainHandler)
            projection = created
        }
        val engine = createRecognizer(source)
        installRecognizer(engine)
        CaptionBus.update {
            it.copy(sessionState = CaptionSessionState.LISTENING, activeEngine = engine.mode)
        }
        refreshNotification()
        if (needsCapture(engine)) startCapture()
    }

    private fun createRecognizer(source: CaptionAudioSource): CaptionRecognizer {
        if (SpeechPreference.mode(this) == SpeechMode.ENHANCED && SpeechModel.isInstalled(this)) {
            try {
                return ReazonSpeechRecognizer(this)
            } catch (t: Throwable) {
                Log.w(TAG, "Enhanced recognizer unavailable", t)
            }
        }
        return SystemSpeechRecognizer(this, source)
    }

    private fun installRecognizer(engine: CaptionRecognizer) {
        val token = generation
        recognizer = engine
        engine.start(
            onInterim = { text ->
                if (token == generation && recognizer === engine && !paused) CaptionBus.setInterim(text)
            },
            onFinal = { text ->
                if (token == generation && recognizer === engine && !paused) CaptionBus.appendFinal(text)
            },
            onError = { message ->
                mainHandler.post {
                    if (token == generation && recognizer === engine) handleRecognizerError(engine, message)
                }
            }
        )
    }

    private fun handleRecognizerError(engine: CaptionRecognizer, message: String) {
        if (engine.mode == SpeechMode.ENHANCED) {
            Log.w(TAG, "Falling back to standard recognition: $message")
            recognizer = null
            runCatching { engine.release() }
            val fallback = SystemSpeechRecognizer(this, audioSource)
            installRecognizer(fallback)
            if (paused) fallback.pause()
            CaptionBus.update { it.copy(activeEngine = fallback.mode) }
            if (needsCapture(fallback)) {
                if (captureThread == null) startCapture()
            } else {
                stopCapture()
            }
            return
        }
        shutdown(CaptionSessionState.ERROR, message)
    }

    private fun needsCapture(engine: CaptionRecognizer): Boolean =
        engine.usesExternalPcm || audioSource == CaptionAudioSource.DEVICE_AUDIO

    private fun startCapture() {
        stopCapture()
        val thread = CaptureThread(audioSource, projection, generation)
        captureThread = thread
        thread.start()
    }

    private fun stopCapture() {
        val thread = captureThread ?: return
        captureThread = null
        thread.halt()
        if (Thread.currentThread() !== thread) {
            runCatching { thread.join(CAPTURE_JOIN_TIMEOUT_MS) }
        }
    }

    private fun pauseSession() {
        if (recognizer == null || paused) return
        paused = true
        recognizer?.pause()
        CaptionBus.update { it.copy(sessionState = CaptionSessionState.PAUSED, interimText = "") }
        refreshNotification()
    }

    private fun resumeSession() {
        if (recognizer == null || !paused) return
        paused = false
        recognizer?.resume()
        CaptionBus.update { it.copy(sessionState = CaptionSessionState.LISTENING) }
        refreshNotification()
    }

    private fun handleProjectionStopped() {
        if (projection == null) return
        shutdown(CaptionSessionState.IDLE, null)
    }

    private fun handleCaptureFailure(token: Int, message: String) {
        if (token != generation) return
        shutdown(CaptionSessionState.ERROR, message)
    }

    private fun handleSilenceChanged(token: Int, silent: Boolean) {
        if (token != generation) return
        CaptionBus.update { it.copy(silenceDetected = silent) }
        refreshNotification()
    }

    private fun tearDownSession() {
        generation++
        stopCapture()
        val engine = recognizer
        recognizer = null
        if (engine != null) {
            runCatching { engine.stop() }
            runCatching { engine.release() }
        }
        val current = projection
        projection = null
        if (current != null) {
            runCatching { current.unregisterCallback(projectionCallback) }
            runCatching { current.stop() }
        }
        paused = false
    }

    private fun shutdown(state: CaptionSessionState, message: String?) {
        tearDownSession()
        CaptionBus.update {
            it.copy(
                sessionState = state,
                interimText = "",
                silenceDetected = false,
                errorMessage = message
            )
        }
        if (foregroundStarted) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            foregroundStarted = false
        }
        stopSelf()
    }

    private fun failAndStop(message: String) {
        shutdown(CaptionSessionState.ERROR, message)
    }

    private fun createChannel() {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Live captions",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Shows while Gaten is captioning Japanese speech"
            setSound(null, null)
            enableVibration(false)
            enableLights(false)
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun refreshNotification() {
        if (!foregroundStarted) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        runCatching { manager.notify(NOTIFICATION_ID, buildNotification()) }
    }

    private fun buildNotification(): Notification {
        val state = CaptionBus.state.value
        val sourceLabel = if (audioSource == CaptionAudioSource.DEVICE_AUDIO) "device audio" else "microphone"
        val text = when {
            paused -> "Paused"
            state.silenceDetected && audioSource == CaptionAudioSource.DEVICE_AUDIO ->
                "This app blocks audio capture. Switch to the microphone."
            else -> "Captioning $sourceLabel"
        }
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle("Live captions")
            .setContentText(text)
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
            builder.setContentIntent(
                PendingIntent.getActivity(this, REQUEST_CONTENT, launch, PENDING_FLAGS)
            )
        }
        if (paused) {
            builder.addAction(0, "Resume", servicePendingIntent(ACTION_RESUME, REQUEST_RESUME))
        } else {
            builder.addAction(0, "Pause", servicePendingIntent(ACTION_PAUSE, REQUEST_PAUSE))
        }
        if (state.silenceDetected && audioSource == CaptionAudioSource.DEVICE_AUDIO) {
            builder.addAction(
                0,
                "Use Mic",
                PendingIntent.getActivity(
                    this,
                    REQUEST_MICROPHONE,
                    CaptionProjectionActivity.microphoneIntent(this),
                    PENDING_FLAGS
                )
            )
        }
        builder.addAction(0, "Stop", servicePendingIntent(ACTION_STOP, REQUEST_STOP))
        return builder.build()
    }

    private fun servicePendingIntent(action: String, requestCode: Int): PendingIntent =
        PendingIntent.getService(
            this,
            requestCode,
            Intent(this, LiveCaptionService::class.java).setAction(action),
            PENDING_FLAGS
        )

    private inner class CaptureThread(
        private val source: CaptionAudioSource,
        private val activeProjection: MediaProjection?,
        private val token: Int
    ) : Thread("gaten-caption-capture") {

        @Volatile private var active = true
        @Volatile private var record: AudioRecord? = null

        fun halt() {
            active = false
            record?.let { current -> runCatching { current.stop() } }
        }

        override fun run() {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
            val opened = openRecord()
            if (opened == null) {
                if (active) mainHandler.post { handleCaptureFailure(token, "Could not open the audio source") }
                return
            }
            val (audioRecord, sampleRate) = opened
            record = audioRecord
            try {
                if (!active) return
                audioRecord.startRecording()
                if (audioRecord.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                    if (active) mainHandler.post { handleCaptureFailure(token, "Audio capture could not start") }
                    return
                }
                loop(audioRecord, sampleRate)
            } catch (t: Throwable) {
                Log.e(TAG, "Audio capture failed", t)
                if (active) mainHandler.post { handleCaptureFailure(token, "Audio capture stopped unexpectedly") }
            } finally {
                record = null
                runCatching { audioRecord.stop() }
                runCatching { audioRecord.release() }
            }
        }

        private fun loop(audioRecord: AudioRecord, sampleRate: Int) {
            val audioManager = getSystemService(AudioManager::class.java)
            val downsampler = LinearDownsampler(sampleRate, TARGET_SAMPLE_RATE)
            val filter = HighPassFilter(HIGH_PASS_CUTOFF_HZ, TARGET_SAMPLE_RATE)
            val buffer = ShortArray(sampleRate / READS_PER_SECOND)
            var zeroSince = 0L
            var silent = false
            while (active) {
                val count = audioRecord.read(buffer, 0, buffer.size, AudioRecord.READ_BLOCKING)
                if (!active) break
                if (count < 0) {
                    if (count == AudioRecord.ERROR_DEAD_OBJECT || count == AudioRecord.ERROR_INVALID_OPERATION) {
                        mainHandler.post { handleCaptureFailure(token, "Audio capture was interrupted") }
                        break
                    }
                    continue
                }
                if (count == 0) continue
                if (source == CaptionAudioSource.DEVICE_AUDIO) {
                    val peak = peakAmplitude(buffer, count)
                    if (peak > 0) {
                        zeroSince = 0L
                        if (silent) {
                            silent = false
                            mainHandler.post { handleSilenceChanged(token, false) }
                        }
                    } else if (paused || audioManager?.isMusicActive != true) {
                        zeroSince = 0L
                    } else {
                        val now = SystemClock.elapsedRealtime()
                        if (zeroSince == 0L) zeroSince = now
                        if (!silent && now - zeroSince >= SILENCE_THRESHOLD_MS) {
                            silent = true
                            mainHandler.post { handleSilenceChanged(token, true) }
                        }
                    }
                }
                if (paused) continue
                val engine = recognizer ?: continue
                if (!engine.usesExternalPcm) continue
                val samples = filter.process(downsampler.process(buffer, count))
                if (samples.isNotEmpty()) engine.acceptPcm16k(samples)
            }
        }

        @SuppressLint("MissingPermission")
        private fun openRecord(): Pair<AudioRecord, Int>? {
            if (ContextCompat.checkSelfPermission(this@LiveCaptionService, android.Manifest.permission.RECORD_AUDIO) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                return null
            }
            return if (source == CaptionAudioSource.DEVICE_AUDIO) {
                val captureProjection = activeProjection ?: return null
                val config = try {
                    AudioPlaybackCaptureConfiguration.Builder(captureProjection)
                        .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                        .addMatchingUsage(AudioAttributes.USAGE_GAME)
                        .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                        .build()
                } catch (t: Throwable) {
                    Log.e(TAG, "Playback capture configuration failed", t)
                    return null
                }
                PLAYBACK_SAMPLE_RATES.firstNotNullOfOrNull { rate ->
                    if (!active) return null
                    buildRecord(rate) { builder -> builder.setAudioPlaybackCaptureConfig(config) }
                        ?.let { it to rate }
                }
            } else {
                buildRecord(TARGET_SAMPLE_RATE) { builder ->
                    builder.setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
                }?.let { it to TARGET_SAMPLE_RATE }
            }
        }

        @SuppressLint("MissingPermission")
        private inline fun buildRecord(
            sampleRate: Int,
            configure: (AudioRecord.Builder) -> AudioRecord.Builder
        ): AudioRecord? {
            val minBuffer = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            )
            if (minBuffer <= 0) return null
            val format = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(sampleRate)
                .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                .build()
            val bufferBytes = maxOf(minBuffer * 2, sampleRate * 2 / 5)
            val created = try {
                configure(AudioRecord.Builder())
                    .setAudioFormat(format)
                    .setBufferSizeInBytes(bufferBytes)
                    .build()
            } catch (t: Throwable) {
                Log.w(TAG, "AudioRecord at $sampleRate Hz failed", t)
                return null
            }
            if (created.state != AudioRecord.STATE_INITIALIZED) {
                runCatching { created.release() }
                return null
            }
            return created
        }
    }

    companion object {
        private const val TAG = "LiveCaptionService"
        private const val CHANNEL_ID = "gaten_live_captions"
        private const val NOTIFICATION_ID = 0x6A70

        private const val ACTION_START_PROJECTION = "com.gaten.app.captions.action.START_PROJECTION"
        private const val ACTION_START_MICROPHONE = "com.gaten.app.captions.action.START_MICROPHONE"
        private const val ACTION_SWITCH_MICROPHONE = "com.gaten.app.captions.action.SWITCH_MICROPHONE"
        private const val ACTION_PAUSE = "com.gaten.app.captions.action.PAUSE"
        private const val ACTION_RESUME = "com.gaten.app.captions.action.RESUME"
        private const val ACTION_STOP = "com.gaten.app.captions.action.STOP"
        private const val EXTRA_RESULT_CODE = "com.gaten.app.captions.extra.RESULT_CODE"
        private const val EXTRA_ERROR_MESSAGE = "com.gaten.app.captions.extra.ERROR_MESSAGE"
        private const val EXTRA_RESULT_DATA = "com.gaten.app.captions.extra.RESULT_DATA"

        private const val REQUEST_CONTENT = 1
        private const val REQUEST_PAUSE = 2
        private const val REQUEST_RESUME = 3
        private const val REQUEST_MICROPHONE = 4
        private const val REQUEST_STOP = 5
        private const val PENDING_FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

        private const val TARGET_SAMPLE_RATE = 16000
        private const val HIGH_PASS_CUTOFF_HZ = 80f
        private const val READS_PER_SECOND = 20
        private const val SILENCE_THRESHOLD_MS = 3500L
        private const val CAPTURE_JOIN_TIMEOUT_MS = 500L
        private const val STOP_AWAIT_TIMEOUT_MS = 5_000L
        private val PLAYBACK_SAMPLE_RATES = intArrayOf(16000, 48000, 44100).toList()

        private val _running = MutableStateFlow(false)

        fun isRunning(): Boolean = _running.value

        suspend fun stopAndAwaitRelease(context: Context, timeoutMs: Long = STOP_AWAIT_TIMEOUT_MS): Boolean {
            if (!_running.value) return true
            stop(context)
            return withTimeoutOrNull(timeoutMs) {
                _running.first { !it }
                true
            } ?: !_running.value
        }

        fun startMediaProjection(context: Context, resultCode: Int, data: Intent) {
            val intent = Intent(context, LiveCaptionService::class.java)
                .setAction(ACTION_START_PROJECTION)
                .putExtra(EXTRA_RESULT_CODE, resultCode)
                .putExtra(EXTRA_RESULT_DATA, data)
            ContextCompat.startForegroundService(context, intent)
        }

        fun startMicrophone(context: Context) {
            val intent = Intent(context, LiveCaptionService::class.java)
                .setAction(ACTION_START_MICROPHONE)
            ContextCompat.startForegroundService(context, intent)
        }

        fun switchToMicrophone(context: Context) {
            val intent = Intent(context, LiveCaptionService::class.java)
                .setAction(ACTION_SWITCH_MICROPHONE)
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            if (!_running.value) {
                CaptionBus.update {
                    it.copy(
                        sessionState = CaptionSessionState.IDLE,
                        interimText = "",
                        silenceDetected = false,
                        errorMessage = null
                    )
                }
                InAppUpdates.onBusyCleared()
                return
            }
            send(context, ACTION_STOP)
        }

        /** Ends the session and leaves [message] where the Live captions screen shows it. */
        fun stopWithError(context: Context, message: String) {
            if (!_running.value) {
                publishError(message)
                return
            }
            val intent = Intent(context, LiveCaptionService::class.java)
                .setAction(ACTION_STOP)
                .putExtra(EXTRA_ERROR_MESSAGE, message)
            runCatching { context.startService(intent) }
                .onFailure {
                    Log.w(TAG, "Could not deliver the stop request", it)
                    publishError(message)
                }
        }

        private fun publishError(message: String) {
            CaptionBus.update { it.failed(message) }
            InAppUpdates.onBusyCleared()
        }

        fun pause(context: Context) {
            if (_running.value) send(context, ACTION_PAUSE)
        }

        fun resume(context: Context) {
            if (_running.value) send(context, ACTION_RESUME)
        }

        private fun send(context: Context, action: String) {
            val intent = Intent(context, LiveCaptionService::class.java).setAction(action)
            runCatching { context.startService(intent) }
                .onFailure { Log.w(TAG, "Could not deliver $action", it) }
        }
    }
}
