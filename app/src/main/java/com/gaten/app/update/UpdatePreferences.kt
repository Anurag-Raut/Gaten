/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.update

import android.content.Context

/**
 * What the in-app update rules remember across launches, in the app's settings file: which version
 * the reader turned down and when, and which one they accepted a flexible download of.
 */
internal class UpdatePreferences(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    val dismissedVersionCode: Int?
        get() = if (prefs.contains(KEY_DISMISSED_VERSION)) prefs.getInt(KEY_DISMISSED_VERSION, 0) else null

    val dismissedAt: Long
        get() = prefs.getLong(KEY_DISMISSED_AT, 0L)

    var flexibleStartedVersionCode: Int?
        get() = if (prefs.contains(KEY_FLEXIBLE_VERSION)) prefs.getInt(KEY_FLEXIBLE_VERSION, 0) else null
        set(value) {
            val editor = prefs.edit()
            if (value == null) editor.remove(KEY_FLEXIBLE_VERSION) else editor.putInt(KEY_FLEXIBLE_VERSION, value)
            editor.apply()
        }

    fun recordDismissal(versionCode: Int, at: Long) {
        prefs.edit().putInt(KEY_DISMISSED_VERSION, versionCode).putLong(KEY_DISMISSED_AT, at).apply()
    }

    private companion object {
        const val PREFS_NAME = "gaten_settings"
        const val KEY_DISMISSED_VERSION = "update_dismissed_version"
        const val KEY_DISMISSED_AT = "update_dismissed_at"
        const val KEY_FLEXIBLE_VERSION = "update_flexible_version"
    }
}
