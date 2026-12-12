/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.update

import android.app.Activity
import android.os.Handler
import android.os.Looper
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.appupdate.testing.FakeAppUpdateManager
import com.google.android.play.core.install.InstallException
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallErrorCode

private const val EXTRA_FAKE_UPDATE = "gaten.debug.fake_update"

private const val DOWNLOAD_START_DELAY_MS = 500L
private const val DOWNLOAD_COMPLETE_DELAY_MS = 2_500L
private const val BACKGROUND_DOWNLOAD_COMPLETE_DELAY_MS = 6_000L
private const val INSTALL_DELAY_MS = 1_500L

private enum class FakeUpdateMode(val extra: String) {
    FLEXIBLE("flexible"),
    FLEXIBLE_BACKGROUND("flexible_background"),
    RESTART_FAIL("restart_fail"),
    RESTART_HANG("restart_hang"),
    IMMEDIATE("immediate"),
}

private var fake: AppUpdateManager? = null
private var fakeMode: FakeUpdateMode? = null

internal fun hasDebugAppUpdateManager(): Boolean = fake != null

internal fun debugAppUpdateManager(activity: Activity): AppUpdateManager? {
    val extra = activity.intent?.getStringExtra(EXTRA_FAKE_UPDATE) ?: return fake
    val mode = FakeUpdateMode.entries.firstOrNull { it.extra == extra } ?: return fake
    if (mode == fakeMode) return fake
    if (fakeMode != null) processUpdateSession = UpdateSession()
    fakeMode = mode
    return createFake(activity, mode).also { fake = it }
}

private fun createFake(activity: Activity, mode: FakeUpdateMode): AppUpdateManager {
    val play = FakeAppUpdateManager(activity.applicationContext)
    val handler = Handler(Looper.getMainLooper())
    val immediate = mode == FakeUpdateMode.IMMEDIATE
    val type = if (immediate) AppUpdateType.IMMEDIATE else AppUpdateType.FLEXIBLE
    play.setUpdateAvailable(Int.MAX_VALUE - mode.ordinal, type)
    play.setUpdatePriority(if (immediate) 5 else 1)
    if (mode == FakeUpdateMode.RESTART_FAIL || mode == FakeUpdateMode.RESTART_HANG) {
        play.startUpdateFlowForResult(
            play.appUpdateInfo.result,
            activity,
            AppUpdateOptions.defaultOptions(type),
            0,
        )
        play.userAcceptsUpdate()
        play.downloadStarts()
        play.downloadCompletes()
    }
    return object : AppUpdateManager by play {
        override fun startUpdateFlowForResult(
            info: AppUpdateInfo,
            launcher: ActivityResultLauncher<IntentSenderRequest>,
            options: AppUpdateOptions,
        ): Boolean {
            val started = play.startUpdateFlowForResult(info, launcher, options)
            if (started && options.appUpdateType() == AppUpdateType.FLEXIBLE) {
                handler.post {
                    play.userAcceptsUpdate()
                    handler.postDelayed({ play.downloadStarts() }, DOWNLOAD_START_DELAY_MS)
                    val completeDelay = when (mode) {
                        FakeUpdateMode.FLEXIBLE -> DOWNLOAD_COMPLETE_DELAY_MS
                        FakeUpdateMode.FLEXIBLE_BACKGROUND -> BACKGROUND_DOWNLOAD_COMPLETE_DELAY_MS
                        else -> null
                    }
                    if (completeDelay != null) {
                        handler.postDelayed({ play.downloadCompletes() }, completeDelay)
                    }
                }
            }
            return started
        }

        override fun completeUpdate(): Task<Void> = when (mode) {
            FakeUpdateMode.RESTART_FAIL ->
                Tasks.forException(InstallException(InstallErrorCode.ERROR_INSTALL_NOT_ALLOWED))
            FakeUpdateMode.RESTART_HANG -> Tasks.forResult<Void>(null)
            else -> play.completeUpdate().also {
                handler.postDelayed({ play.installCompletes() }, INSTALL_DELAY_MS)
            }
        }
    }
}
