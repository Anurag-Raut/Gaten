package com.gaten.app.captions

import android.content.Context

enum class SpeechMode(
    val id: String,
    val bundled: Boolean = false,
    val recommended: Boolean = false
) {
    STANDARD("standard", bundled = true),
    ENHANCED("enhanced", recommended = true),
    GEMINI("gemini");

    fun speechEngine(): SpeechModel.Engine? = when (this) {
        STANDARD -> null
        ENHANCED -> SpeechModel.Engine.ENHANCED
        GEMINI -> null
    }

    companion object {
        val DEFAULT = STANDARD

        fun fromId(id: String?): SpeechMode =
            entries.firstOrNull { it.id == id } ?: DEFAULT
    }
}

object SpeechPreference {
    private const val PREFS = "speech_recognition"
    private const val KEY_MODE = "speech_mode"
    private const val KEY_DOWNLOAD_WINDOW = "download_auto_select_window"
    private const val KEY_MANUAL_IN_WINDOW = "manual_mode_in_download_window"

    private val lock = Any()

    fun mode(context: Context): SpeechMode =
        SpeechMode.fromId(prefs(context).getString(KEY_MODE, null))

    fun setMode(context: Context, mode: SpeechMode) = synchronized(lock) {
        val prefs = prefs(context)
        val editor = prefs.edit().putString(KEY_MODE, mode.id)
        if (prefs.getBoolean(KEY_DOWNLOAD_WINDOW, false)) {
            editor.putBoolean(KEY_MANUAL_IN_WINDOW, true)
        }
        editor.apply()
    }

    fun beginDownloadWindow(context: Context) = synchronized(lock) {
        val prefs = prefs(context)
        if (prefs.getBoolean(KEY_DOWNLOAD_WINDOW, false)) return
        prefs.edit()
            .putBoolean(KEY_DOWNLOAD_WINDOW, true)
            .putBoolean(KEY_MANUAL_IN_WINDOW, false)
            .apply()
    }

    fun isDownloadWindowOpen(context: Context): Boolean =
        prefs(context).getBoolean(KEY_DOWNLOAD_WINDOW, false)

    fun manualChoiceSinceDownloadBegan(context: Context): Boolean =
        prefs(context).getBoolean(KEY_MANUAL_IN_WINDOW, false)

    fun closeDownloadWindow(context: Context) = synchronized(lock) {
        prefs(context).edit()
            .putBoolean(KEY_DOWNLOAD_WINDOW, false)
            .putBoolean(KEY_MANUAL_IN_WINDOW, false)
            .apply()
    }

    fun selectEnhancedAutomatically(context: Context) = synchronized(lock) {
        prefs(context).edit().putString(KEY_MODE, SpeechMode.ENHANCED.id).apply()
    }

    fun fallbackToStandardAfterRemoval(context: Context): SpeechMode = synchronized(lock) {
        val prefs = prefs(context)
        val previous = SpeechMode.fromId(prefs.getString(KEY_MODE, null))
        val next = SpeechAutoSelect.modeAfterEnhancedRemoval(previous)
        prefs.edit()
            .putString(KEY_MODE, next.id)
            .putBoolean(KEY_DOWNLOAD_WINDOW, false)
            .putBoolean(KEY_MANUAL_IN_WINDOW, false)
            .apply()
        previous
    }

    fun fallbackAfterGeminiKeyRemoval(context: Context, enhancedInstalled: Boolean): SpeechMode =
        synchronized(lock) {
            val prefs = prefs(context)
            val previous = SpeechMode.fromId(prefs.getString(KEY_MODE, null))
            val next = SpeechAutoSelect.modeAfterGeminiKeyRemoval(previous, enhancedInstalled)
            if (next != previous) {
                prefs.edit().putString(KEY_MODE, next.id).apply()
            }
            next
        }

    fun restoreMode(context: Context, mode: SpeechMode) = synchronized(lock) {
        prefs(context).edit().putString(KEY_MODE, mode.id).apply()
    }

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
