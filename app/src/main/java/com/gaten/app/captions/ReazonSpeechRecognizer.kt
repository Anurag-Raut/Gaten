package com.gaten.app.captions

import android.content.Context
import android.util.Log
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicInteger

class ReazonSpeechRecognizer(context: Context) : CaptionRecognizer {
    override val mode: SpeechMode = SpeechMode.ENHANCED
    override val usesExternalPcm: Boolean = true

    private val appContext = context.applicationContext
    private val lock = Any()
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "gaten-reazon-inference").apply { isDaemon = true }
    }
    private val backlog = AtomicInteger(0)

    private var vad: Vad? = null
    private var recognizer: OfflineRecognizer? = null
    private var released = false

    @Volatile private var running = false
    @Volatile private var paused = false

    private var onInterim: (String) -> Unit = {}
    private var onFinal: (String) -> Unit = {}
    private var onError: (String) -> Unit = {}

    private val window = FloatArray(WINDOW_SIZE)
    private var windowFill = 0
    private val preRoll = FloatRing(PRE_ROLL_SAMPLES)
    private val utterance = FloatAccumulator()
    private var inSpeech = false
    private var samplesSinceInterim = 0

    override fun start(onInterim: (String) -> Unit, onFinal: (String) -> Unit, onError: (String) -> Unit) {
        this.onInterim = onInterim
        this.onFinal = onFinal
        this.onError = onError
        running = true
        paused = false
        submit { loadModels() }
    }

    override fun acceptPcm16k(samples: FloatArray) {
        if (!running || paused || samples.isEmpty()) return
        val copy = samples.copyOf()
        backlog.incrementAndGet()
        val accepted = submit {
            try {
                processSamples(copy)
            } finally {
                backlog.decrementAndGet()
            }
        }
        if (!accepted) backlog.decrementAndGet()
    }

    override fun pause() {
        paused = true
        submit { clearPending() }
    }

    override fun resume() {
        paused = false
    }

    override fun stop() {
        running = false
        submit { clearPending() }
    }

    override fun release() {
        running = false
        paused = false
        synchronized(lock) {
            released = true
            runCatching { vad?.release() }
            runCatching { recognizer?.release() }
            vad = null
            recognizer = null
            resetBuffers()
        }
        executor.shutdownNow()
    }

    private fun submit(task: () -> Unit): Boolean {
        return try {
            executor.execute {
                try {
                    task()
                } catch (t: Throwable) {
                    // An uncaught throw on this worker thread would take the whole app down; the
                    // service falls back to standard recognition when told about the error.
                    Log.e(TAG, "Enhanced recognition task failed", t)
                    reportError("Enhanced speech recognition stopped unexpectedly")
                }
            }
            true
        } catch (_: RejectedExecutionException) {
            false
        }
    }

    private fun loadModels() {
        synchronized(lock) {
            if (released || recognizer != null) return
            val encoder = SpeechModel.encoderFile(appContext)
            val decoder = SpeechModel.decoderFile(appContext)
            val joiner = SpeechModel.joinerFile(appContext)
            val tokens = SpeechModel.tokensFile(appContext)
            val vadModel = SpeechModel.vadFile(appContext)
            if (encoder == null || decoder == null || joiner == null || tokens == null || vadModel == null) {
                reportError("Enhanced speech model files are missing")
                return
            }
            try {
                val vadConfig = VadModelConfig(
                    sileroVadModelConfig = SileroVadModelConfig(
                        model = vadModel.absolutePath,
                        threshold = 0.5f,
                        minSilenceDuration = 0.45f,
                        minSpeechDuration = 0.2f,
                        windowSize = WINDOW_SIZE,
                        maxSpeechDuration = 10.0f,
                    ),
                    sampleRate = SAMPLE_RATE,
                    numThreads = 1,
                    provider = "cpu",
                )
                val recognizerConfig = OfflineRecognizerConfig(
                    featConfig = FeatureConfig(sampleRate = SAMPLE_RATE, featureDim = 80),
                    modelConfig = OfflineModelConfig(
                        transducer = OfflineTransducerModelConfig(
                            encoder = encoder.absolutePath,
                            decoder = decoder.absolutePath,
                            joiner = joiner.absolutePath,
                        ),
                        tokens = tokens.absolutePath,
                        numThreads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4),
                        provider = "cpu",
                        modelType = "transducer",
                    ),
                    decodingMethod = "greedy_search",
                )
                val loadedVad = Vad(assetManager = null, config = vadConfig)
                val loadedRecognizer = try {
                    OfflineRecognizer(assetManager = null, config = recognizerConfig)
                } catch (t: Throwable) {
                    runCatching { loadedVad.release() }
                    throw t
                }
                vad = loadedVad
                recognizer = loadedRecognizer
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to load enhanced speech model", t)
                reportError("Could not load the enhanced speech model")
            }
        }
    }

    private fun processSamples(samples: FloatArray) {
        synchronized(lock) {
            if (released || !running || paused) return
            val activeVad = vad ?: return
            var offset = 0
            while (offset < samples.size) {
                val count = minOf(WINDOW_SIZE - windowFill, samples.size - offset)
                System.arraycopy(samples, offset, window, windowFill, count)
                windowFill += count
                offset += count
                if (windowFill == WINDOW_SIZE) {
                    windowFill = 0
                    feedWindow(activeVad, window.copyOf())
                }
            }
        }
    }

    private fun feedWindow(activeVad: Vad, chunk: FloatArray) {
        activeVad.acceptWaveform(chunk)
        if (activeVad.isSpeechDetected()) {
            if (!inSpeech) {
                inSpeech = true
                utterance.clear()
                utterance.append(preRoll.snapshot())
                samplesSinceInterim = 0
            }
            utterance.append(chunk)
            samplesSinceInterim += chunk.size
            if (samplesSinceInterim >= INTERIM_INTERVAL_SAMPLES &&
                utterance.size >= MIN_INTERIM_SAMPLES &&
                backlog.get() <= MAX_BACKLOG_FOR_INTERIM
            ) {
                samplesSinceInterim = 0
                val text = decode(utterance.toArray())
                if (!text.isNullOrEmpty() && running && !paused) deliver { onInterim(text) }
            }
        }
        preRoll.write(chunk)
        drainSegments(activeVad)
    }

    private fun drainSegments(activeVad: Vad) {
        while (!activeVad.empty()) {
            val segment = activeVad.front()
            activeVad.pop()
            utterance.clear()
            inSpeech = false
            samplesSinceInterim = 0
            val text = decode(segment.samples)
            if (!text.isNullOrEmpty() && running && !paused) deliver { onFinal(text) }
        }
    }

    private fun decode(samples: FloatArray): String? {
        val activeRecognizer = recognizer ?: return null
        if (samples.isEmpty()) return null
        return try {
            val stream = activeRecognizer.createStream()
            try {
                stream.acceptWaveform(samples, SAMPLE_RATE)
                activeRecognizer.decode(stream)
                activeRecognizer.getResult(stream).text.trim()
            } finally {
                stream.release()
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Decode failed", t)
            null
        }
    }

    private fun clearPending() {
        synchronized(lock) {
            if (released) return
            runCatching { vad?.reset() }
            resetBuffers()
        }
    }

    private fun resetBuffers() {
        windowFill = 0
        preRoll.clear()
        utterance.clear()
        inSpeech = false
        samplesSinceInterim = 0
    }

    private fun reportError(message: String) {
        deliver { onError(message) }
    }

    private inline fun deliver(block: () -> Unit) {
        try {
            block()
        } catch (t: Throwable) {
            Log.w(TAG, "Caption callback failed", t)
        }
    }

    private class FloatRing(capacity: Int) {
        private val data = FloatArray(capacity)
        private var start = 0
        private var size = 0

        fun write(samples: FloatArray) {
            for (sample in samples) {
                if (size < data.size) {
                    data[(start + size) % data.size] = sample
                    size++
                } else {
                    data[start] = sample
                    start = (start + 1) % data.size
                }
            }
        }

        fun snapshot(): FloatArray {
            val out = FloatArray(size)
            for (i in 0 until size) {
                out[i] = data[(start + i) % data.size]
            }
            return out
        }

        fun clear() {
            start = 0
            size = 0
        }
    }

    private class FloatAccumulator {
        private var data = FloatArray(SAMPLE_RATE * 4)
        var size = 0
            private set

        fun append(samples: FloatArray) {
            if (samples.isEmpty()) return
            val required = size + samples.size
            if (required > data.size) {
                var capacity = data.size
                while (capacity < required) capacity *= 2
                data = data.copyOf(capacity)
            }
            System.arraycopy(samples, 0, data, size, samples.size)
            size = required
        }

        fun toArray(): FloatArray = data.copyOf(size)

        fun clear() {
            size = 0
        }
    }

    private companion object {
        const val TAG = "ReazonSpeech"
        const val SAMPLE_RATE = 16000
        const val WINDOW_SIZE = 512
        const val PRE_ROLL_SAMPLES = SAMPLE_RATE * 256 / 1000
        const val INTERIM_INTERVAL_SAMPLES = SAMPLE_RATE * 900 / 1000
        const val MIN_INTERIM_SAMPLES = SAMPLE_RATE * 600 / 1000
        const val MAX_BACKLOG_FOR_INTERIM = 2
    }
}
