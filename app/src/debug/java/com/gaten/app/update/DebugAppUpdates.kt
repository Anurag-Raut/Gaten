/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.update

import android.app.Activity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.appupdate.testing.FakeAppUpdateManager
import com.google.android.play.core.install.model.AppUpdateType

/**
 * Debug builds only: Play cannot offer an update to a locally built APK, so this extra swaps in
 * Play's own [FakeAppUpdateManager] to put the prompts on screen.
 *
 * `adb shell am start -S -n com.gaten/com.gaten.app.MainActivity --es gaten.debug.fake_update flexible`
 *
 * `flexible` offers an update and, once "Update" is tapped, accepts and downloads it at once, which
 * brings up "Update ready". `immediate` publishes it at priority 5; the fake draws no Play screen,
 * so that one is only visible to a debugger.
 */
private const val EXTRA_FAKE_UPDATE = "gaten.debug.fake_update"

private var fake: AppUpdateManager? = null

internal fun debugAppUpdateManager(activity: Activity): AppUpdateManager? {
    fake?.let { return it }
    val mode = activity.intent?.getStringExtra(EXTRA_FAKE_UPDATE) ?: return null
    val play = FakeAppUpdateManager(activity.applicationContext)
    val immediate = mode == "immediate"
    play.setUpdateAvailable(Int.MAX_VALUE, if (immediate) AppUpdateType.IMMEDIATE else AppUpdateType.FLEXIBLE)
    play.setUpdatePriority(if (immediate) 5 else 1)
    return object : AppUpdateManager by play {
        override fun startUpdateFlowForResult(
            info: AppUpdateInfo,
            launcher: ActivityResultLauncher<IntentSenderRequest>,
            options: AppUpdateOptions,
        ): Boolean {
            val started = play.startUpdateFlowForResult(info, launcher, options)
            if (started && options.appUpdateType() == AppUpdateType.FLEXIBLE) {
                play.userAcceptsUpdate()
                play.downloadStarts()
                play.downloadCompletes()
            }
            return started
        }
    }.also { fake = it }
}
