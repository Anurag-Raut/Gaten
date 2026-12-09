/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.update

import android.app.Activity
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.gaten.app.PlayInstall
import com.gaten.app.rn.GatenBridgeEmitter
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability

/** The banner the RN shell should be showing; [key] is how the bridge names it. */
enum class UpdatePrompt(val key: String?) {
    NONE(null),
    AVAILABLE("available"),
    READY("ready"),
}

/**
 * What outlives one Activity: a recreation must neither forget the banner on screen nor count as a
 * fresh launch for the throttle. Touched on the main thread only, apart from the bridge reading
 * [prompt].
 */
private object UpdateSession {
    @Volatile
    var prompt = UpdatePrompt.NONE
    var lastCheckAt: Long? = null
    var flowInFlight = false
    var offeredVersionCode: Int? = null
    var restartDismissals = 0
}

/**
 * Play's in-app updates for one Activity: asks on resume, lets [UpdateDecider] choose, and runs the
 * flexible or immediate flow. Construct it in `onCreate`.
 *
 * An install Play did not make gets no manager at all, so nothing is asked, shown or logged. On a
 * Play install every call is guarded and failures are dropped: an update offer is never worth a
 * crash, and the next check tries again.
 */
class InAppUpdates(private val activity: ComponentActivity) : DefaultLifecycleObserver {
    private val preferences = UpdatePreferences(activity)

    /** Wall clock for the dismissal window, which has to survive a reboot. */
    private val wallClock: () -> Long = System::currentTimeMillis

    private val manager: AppUpdateManager? = quietly {
        debugAppUpdateManager(activity)
            ?: if (PlayInstall.isPlayInstall(activity)) {
                AppUpdateManagerFactory.create(activity.applicationContext)
            } else {
                null
            }
    }

    private val launcher = activity.registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult(),
    ) { result -> onFlowResult(result.resultCode) }

    private val installListener = InstallStateUpdatedListener { state ->
        when (state.installStatus()) {
            InstallStatus.DOWNLOADED -> {
                UpdateSession.flowInFlight = false
                UpdateSession.restartDismissals = 0
                show(UpdatePrompt.READY)
            }
            InstallStatus.FAILED, InstallStatus.CANCELED, InstallStatus.INSTALLED -> {
                endFlow()
                show(UpdatePrompt.NONE)
            }
            else -> Unit
        }
    }

    init {
        if (manager != null) {
            quietly { manager.registerListener(installListener) }
            activity.lifecycle.addObserver(this)
        }
    }

    val prompt: UpdatePrompt
        get() = if (manager == null) UpdatePrompt.NONE else UpdateSession.prompt

    override fun onResume(owner: LifecycleOwner) {
        val now = SystemClock.elapsedRealtime()
        if (!UpdateCheckThrottle.shouldCheck(UpdateSession.lastCheckAt, now, UpdateSession.flowInFlight)) return
        UpdateSession.lastCheckAt = now
        withUpdateInfo(::act)
    }

    override fun onDestroy(owner: LifecycleOwner) {
        quietly { manager?.unregisterListener(installListener) }
    }

    /** The banner's button: start the flexible download, or restart into the downloaded update. */
    fun accept() {
        when (prompt) {
            UpdatePrompt.AVAILABLE -> {
                show(UpdatePrompt.NONE)
                // Asked again because an AppUpdateInfo is good for one flow and this one may be old.
                withUpdateInfo { info ->
                    if (info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE &&
                        info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE)
                    ) {
                        start(info, AppUpdateType.FLEXIBLE)
                    }
                }
            }
            UpdatePrompt.READY -> {
                show(UpdatePrompt.NONE)
                quietly {
                    manager?.completeUpdate()?.addOnFailureListener { show(UpdatePrompt.READY) }
                }
            }
            UpdatePrompt.NONE -> Unit
        }
    }

    /** The banner's close button. */
    fun dismiss() {
        when (prompt) {
            UpdatePrompt.AVAILABLE -> UpdateSession.offeredVersionCode?.let {
                preferences.recordDismissal(it, wallClock())
            }
            UpdatePrompt.READY -> UpdateSession.restartDismissals++
            UpdatePrompt.NONE -> return
        }
        show(UpdatePrompt.NONE)
    }

    private fun act(info: AppUpdateInfo) {
        val action = UpdateDecider.decide(inputs(info))
        when (action) {
            UpdateAction.None -> show(UpdatePrompt.NONE)
            UpdateAction.PromptFlexible -> {
                UpdateSession.offeredVersionCode = info.availableVersionCode()
                show(UpdatePrompt.AVAILABLE)
            }
            UpdateAction.StartImmediate, UpdateAction.ResumeImmediate -> {
                show(UpdatePrompt.NONE)
                start(info, AppUpdateType.IMMEDIATE)
            }
            UpdateAction.PromptRestart -> {
                UpdateSession.flowInFlight = false
                show(UpdatePrompt.READY)
            }
        }
    }

    private fun inputs(info: AppUpdateInfo) = UpdateInputs(
        // There is a manager only on a Play install (or behind the debug fake).
        isPlayInstall = manager != null,
        availability = when (info.updateAvailability()) {
            UpdateAvailability.UPDATE_AVAILABLE -> UpdateAvailabilityState.AVAILABLE
            UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS -> UpdateAvailabilityState.IN_PROGRESS
            else -> UpdateAvailabilityState.NONE
        },
        availableVersionCode = info.availableVersionCode(),
        priority = info.updatePriority(),
        flexibleAllowed = info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE),
        immediateAllowed = info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE),
        installStatus = when (info.installStatus()) {
            InstallStatus.DOWNLOADED -> UpdateInstallState.DOWNLOADED
            InstallStatus.PENDING, InstallStatus.DOWNLOADING, InstallStatus.INSTALLING -> UpdateInstallState.BUSY
            else -> UpdateInstallState.IDLE
        },
        lastDismissedVersionCode = preferences.dismissedVersionCode,
        lastDismissedAt = preferences.dismissedAt,
        now = wallClock(),
        flexibleStartedVersionCode = preferences.flexibleStartedVersionCode,
        restartDismissals = UpdateSession.restartDismissals,
    )

    private fun start(info: AppUpdateInfo, type: Int) {
        UpdateSession.offeredVersionCode = info.availableVersionCode()
        preferences.flexibleStartedVersionCode =
            info.availableVersionCode().takeIf { type == AppUpdateType.FLEXIBLE }
        UpdateSession.flowInFlight = true
        val started = quietly {
            manager?.startUpdateFlowForResult(info, launcher, AppUpdateOptions.newBuilder(type).build())
        }
        if (started != true) endFlow()
    }

    private fun onFlowResult(resultCode: Int) {
        // OK means Play has taken over; the install listener and the next resume follow it from here.
        if (resultCode == Activity.RESULT_OK) return
        if (resultCode == Activity.RESULT_CANCELED) {
            UpdateSession.offeredVersionCode?.let { preferences.recordDismissal(it, wallClock()) }
        }
        endFlow()
    }

    private fun endFlow() {
        UpdateSession.flowInFlight = false
        preferences.flexibleStartedVersionCode = null
    }

    private fun withUpdateInfo(block: (AppUpdateInfo) -> Unit) {
        quietly {
            manager?.appUpdateInfo?.addOnSuccessListener { info ->
                if (!activity.isDestroyed) quietly { block(info) }
            }?.addOnFailureListener {
                // No Play Store, no account, offline: there is simply no offer this time.
            }
        }
    }

    private fun show(prompt: UpdatePrompt) {
        if (UpdateSession.prompt == prompt) return
        UpdateSession.prompt = prompt
        GatenBridgeEmitter.emitUpdatePromptChanged()
    }

    private inline fun <T> quietly(block: () -> T): T? = try {
        block()
    } catch (_: Exception) {
        null
    }
}
