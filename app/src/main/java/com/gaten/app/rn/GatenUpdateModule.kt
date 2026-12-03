/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.rn

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import com.gaten.app.MainActivity
import com.gaten.app.update.InAppUpdates

/**
 * The in-app update banner's side of [InAppUpdates]. JS reads the prompt on mount and again on every
 * [GatenBridgeEmitter.UPDATE_PROMPT_CHANGED], and reports which of the banner's two controls was used.
 */
class GatenUpdateModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    init {
        GatenBridgeEmitter.attach(reactContext)
    }

    override fun getName(): String = NAME

    /** "available", "ready", or null for no banner. */
    @ReactMethod
    fun getPrompt(promise: Promise) {
        onUpdates(
            missing = { promise.resolve(null) },
            run = { promise.resolve(it.prompt.key) },
        )
    }

    @ReactMethod
    fun accept() {
        onUpdates { it.accept() }
    }

    @ReactMethod
    fun dismiss() {
        onUpdates { it.dismiss() }
    }

    private fun onUpdates(missing: () -> Unit = {}, run: (InAppUpdates) -> Unit) {
        UiThreadUtil.runOnUiThread {
            val updates = (reactApplicationContext.currentActivity as? MainActivity)?.inAppUpdates
            if (updates == null) missing() else run(updates)
        }
    }

    companion object {
        const val NAME = "GatenUpdate"
    }
}
