/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.rn

import android.content.Context
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.gaten.app.captions.GeminiApiKeyStore
import com.gaten.app.kanji.GeminiMnemonicCache
import com.gaten.app.kanji.GeminiMnemonicGenerator
import com.gaten.app.kanji.GeminiMnemonicResult
import com.gaten.app.kanji.GeneratedKanjiMnemonic
import com.gaten.app.kanji.KanjiComponent
import com.gaten.app.kanji.KanjiInfo
import com.gaten.app.kanji.KanjiRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Offline kanji breakdowns (KanjiVG + KANJIDIC2) and on-demand Gemini-generated mnemonics for the
 * React Native screens.
 */
class GatenKanjiModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private val scope = bridgeScope()

    override fun getName(): String = NAME

    override fun invalidate() {
        scope.cancel()
    }

    @ReactMethod
    fun lookupInfo(character: String, promise: Promise) {
        scope.launch {
            try {
                val info = KanjiStore.repository(reactApplicationContext).lookup(character)
                promise.resolve(
                    Arguments.createMap().apply {
                        if (info == null) {
                            putString("status", "notAvailable")
                        } else {
                            putString("status", "available")
                            putMap("info", info.toJsMap())
                        }
                    }
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                promise.reject(CODE_LOOKUP, e.message ?: "Could not read kanji breakdown data", e)
            }
        }
    }

    @ReactMethod
    fun getCachedMnemonic(character: String, promise: Promise) {
        scope.launch {
            try {
                val cached = withContext(Dispatchers.IO) {
                    KanjiStore.cache(reactApplicationContext).get(character)
                }
                promise.resolve(
                    Arguments.createMap().apply {
                        if (cached == null) {
                            putString("status", "notCached")
                        } else {
                            putString("status", "available")
                            putMap("mnemonic", cached.toJsMap())
                        }
                    }
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                promise.reject(CODE_CACHE, e.message ?: "Could not read saved mnemonic", e)
            }
        }
    }

    @ReactMethod
    fun generateMnemonic(character: String, refresh: Boolean, promise: Promise) {
        scope.launch {
            try {
                val context = reactApplicationContext
                val cache = KanjiStore.cache(context)
                if (!refresh) {
                    val cached = withContext(Dispatchers.IO) { cache.get(character) }
                    if (cached != null) {
                        promise.resolve(
                            Arguments.createMap().apply {
                                putString("status", "available")
                                putMap("mnemonic", cached.toJsMap())
                            }
                        )
                        return@launch
                    }
                }
                val info = try {
                    KanjiStore.repository(context).lookup(character)
                } catch (_: Exception) {
                    null
                }
                val generator = GeminiMnemonicGenerator(GeminiApiKeyStore(context))
                val result = withContext(Dispatchers.IO) { generator.generate(character, info) }
                when (result) {
                    is GeminiMnemonicResult.Available -> {
                        withContext(Dispatchers.IO) { cache.put(result.mnemonic) }
                        promise.resolve(
                            Arguments.createMap().apply {
                                putString("status", "available")
                                putMap("mnemonic", result.mnemonic.toJsMap())
                            }
                        )
                    }
                    GeminiMnemonicResult.NeedsKey -> {
                        promise.resolve(
                            Arguments.createMap().apply { putString("status", "needsKey") }
                        )
                    }
                    GeminiMnemonicResult.InvalidKey -> {
                        promise.resolve(
                            Arguments.createMap().apply { putString("status", "invalidKey") }
                        )
                    }
                    is GeminiMnemonicResult.Failure -> {
                        promise.reject(result.code, result.message)
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                promise.reject(
                    GeminiMnemonicGenerator.CODE_SERVER,
                    e.message ?: "Could not generate a mnemonic right now.",
                    e
                )
            }
        }
    }

    @ReactMethod
    fun getGeminiMnemonicStatus(promise: Promise) {
        scope.launch {
            try {
                val context = reactApplicationContext
                val hasKey = GeminiApiKeyStore(context).hasKey()
                val cachedCount = withContext(Dispatchers.IO) { KanjiStore.cache(context).count() }
                promise.resolve(
                    Arguments.createMap().apply {
                        putBoolean("hasGeminiKey", hasKey)
                        putInt("cachedCount", cachedCount)
                    }
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                promise.reject(CODE_CACHE, e.message ?: "Could not read Gemini mnemonic status", e)
            }
        }
    }

    @ReactMethod
    fun clearCachedMnemonics(promise: Promise) {
        scope.launch {
            try {
                val context = reactApplicationContext
                withContext(Dispatchers.IO) { KanjiStore.cache(context).clear() }
                promise.resolve(
                    Arguments.createMap().apply {
                        putBoolean("hasGeminiKey", GeminiApiKeyStore(context).hasKey())
                        putInt("cachedCount", 0)
                    }
                )
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                promise.reject(CODE_CACHE, e.message ?: "Could not clear saved mnemonics", e)
            }
        }
    }

    private fun KanjiInfo.toJsMap(): WritableMap = Arguments.createMap().apply {
        putString("character", character)
        putArray("meanings", stringArray(meanings))
        putArray("onyomi", stringArray(onyomi))
        putArray("kunyomi", stringArray(kunyomi))
        putArray("components", componentArray(components))
    }

    private fun GeneratedKanjiMnemonic.toJsMap(): WritableMap = Arguments.createMap().apply {
        putString("character", character)
        putString("primaryMeaning", primaryMeaning)
        putArray("meanings", stringArray(meanings))
        putString("meaningMnemonic", meaningMnemonic)
        putString("primaryReading", primaryReading)
        putString("readingType", readingType)
        putArray("onyomi", stringArray(onyomi))
        putArray("kunyomi", stringArray(kunyomi))
        putString("readingMnemonic", readingMnemonic)
        putArray("components", componentArray(components))
        putString("model", model)
        putDouble("generatedAtMs", generatedAtMs.toDouble())
    }

    private fun stringArray(values: List<String>) = Arguments.createArray().apply {
        values.forEach { pushString(it) }
    }

    private fun componentArray(components: List<KanjiComponent>) = Arguments.createArray().apply {
        components.forEach { component ->
            pushMap(
                Arguments.createMap().apply {
                    putString("glyph", component.glyph)
                    putString("name", component.name)
                }
            )
        }
    }

    companion object {
        const val NAME = "GatenKanji"
        private const val CODE_LOOKUP = "E_KANJI_LOOKUP"
        private const val CODE_CACHE = "E_KANJI_CACHE"
    }
}

private object KanjiStore {
    private val repoMutex = Mutex()
    private var repository: KanjiRepository? = null
    private var cacheInstance: GeminiMnemonicCache? = null

    suspend fun repository(context: Context): KanjiRepository {
        repository?.let { return it }
        return repoMutex.withLock {
            repository ?: KanjiRepository.open(context.applicationContext).also { repository = it }
        }
    }

    @Synchronized
    fun cache(context: Context): GeminiMnemonicCache =
        cacheInstance ?: GeminiMnemonicCache(context.applicationContext).also { cacheInstance = it }
}
