/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.update

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.gaten.app.PlayInstall
import com.gaten.app.rn.GatenBridgeEmitter
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallException
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallErrorCode
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability

private const val TAG = "InAppUpdates"

enum class UpdatePrompt(val key: String?) {
    NONE(null),
    AVAILABLE("available"),
    READY("ready"),
    RESTARTING("restarting"),
    RESTART_FAILED("restart_failed"),
}

internal class UpdateSession {
    @Volatile
    var prompt = UpdatePrompt.NONE
    var lastCheckAt: Long? = null
    var flowInFlight = false
    var offeredVersionCode: Int? = null
    var downloadedVersionCode: Int? = null
    var restartDismissals = 0
    var restartCompleting = false
    var restartAttempted = false
}

internal var processUpdateSession = UpdateSession()

internal class UpdateCandidate(
    val availability: UpdateAvailabilityState,
    val versionCode: Int,
    val priority: Int,
    val flexibleAllowed: Boolean,
    val immediateAllowed: Boolean,
    val installStatus: UpdateInstallState,
    val startFlow: (type: Int) -> Boolean,
)

internal interface UpdatePlatform {
    fun requestCandidate(onCandidate: (UpdateCandidate) -> Unit)
    fun completeUpdate(onFailure: (Exception) -> Unit)
    fun scheduleRestartTimeout(delayMs: Long, onTimeout: () -> Unit)
    fun cancelRestartTimeout()
    fun openStoreListing()
    fun promptChanged()
    fun warn(message: String, error: Throwable? = null)
}

internal class UpdateController(
    private val session: UpdateSession,
    private val store: UpdateStore,
    private val platform: UpdatePlatform,
    private val wallClock: () -> Long,
    private val monotonicClock: () -> Long,
) {
    val prompt: UpdatePrompt
        get() = session.prompt

    fun attach() {
        if (session.restartCompleting) scheduleRestartTimeout()
    }

    fun detach() {
        platform.cancelRestartTimeout()
    }

    fun onResume() {
        val now = monotonicClock()
        if (!UpdateCheckThrottle.shouldCheck(session.lastCheckAt, now, session.flowInFlight)) return
        session.lastCheckAt = now
        platform.requestCandidate(::act)
    }

    fun accept() {
        when (session.prompt) {
            UpdatePrompt.AVAILABLE -> acceptOffer()
            UpdatePrompt.READY -> restart()
            UpdatePrompt.RESTART_FAILED -> leaveForStore()
            UpdatePrompt.RESTARTING, UpdatePrompt.NONE -> Unit
        }
    }

    fun dismiss() {
        when (session.prompt) {
            UpdatePrompt.AVAILABLE -> recordOfferDismissal()
            UpdatePrompt.READY -> session.restartDismissals++
            UpdatePrompt.RESTART_FAILED -> session.restartDismissals = UpdateDecider.MAX_RESTART_DISMISSALS
            UpdatePrompt.RESTARTING, UpdatePrompt.NONE -> return
        }
        show(UpdatePrompt.NONE)
    }

    fun onInstallState(status: Int, errorCode: Int) {
        when (status) {
            InstallStatus.PENDING, InstallStatus.DOWNLOADING -> onDownloading()
            InstallStatus.INSTALLING -> onInstalling()
            InstallStatus.DOWNLOADED -> onDownloaded()
            InstallStatus.FAILED -> onInstallFailed(errorCode)
            InstallStatus.CANCELED -> onInstallCanceled()
            InstallStatus.INSTALLED -> onInstalled()
        }
    }

    fun onFlowResult(resultCode: Int) {
        when (resultCode) {
            Activity.RESULT_OK -> session.flowInFlight = true
            Activity.RESULT_CANCELED -> {
                recordOfferDismissal()
                endFlow()
            }
            else -> {
                platform.warn("Update flow failed with result $resultCode")
                endFlow()
            }
        }
    }

    private fun onDownloading() {
        session.flowInFlight = true
        if (session.prompt == UpdatePrompt.AVAILABLE) show(UpdatePrompt.NONE)
    }

    private fun onInstalling() {
        session.restartCompleting = true
        if (session.prompt == UpdatePrompt.READY) {
            show(UpdatePrompt.RESTARTING)
            scheduleRestartTimeout()
        }
    }

    private fun onDownloaded() {
        session.flowInFlight = false
        if (session.restartCompleting) return
        if (session.restartAttempted) {
            showRestartFailed()
            return
        }
        val version = session.offeredVersionCode ?: store.flexibleStartedVersionCode
        if (version != null && version != session.downloadedVersionCode) {
            session.downloadedVersionCode = version
            session.restartDismissals = 0
        }
        if (session.restartDismissals < UpdateDecider.MAX_RESTART_DISMISSALS) show(UpdatePrompt.READY)
    }

    private fun onInstallFailed(errorCode: Int) {
        platform.warn("Update install failed with error $errorCode")
        platform.cancelRestartTimeout()
        if (session.restartCompleting) {
            session.restartCompleting = false
            session.restartAttempted = true
            session.flowInFlight = false
            showRestartFailed()
        } else if (session.prompt == UpdatePrompt.RESTART_FAILED) {
            session.flowInFlight = false
        } else {
            endFlow()
            show(UpdatePrompt.NONE)
        }
    }

    private fun onInstallCanceled() {
        platform.cancelRestartTimeout()
        session.restartCompleting = false
        endFlow()
        show(UpdatePrompt.NONE)
    }

    private fun onInstalled() {
        platform.cancelRestartTimeout()
        session.restartCompleting = false
        session.restartAttempted = false
        session.restartDismissals = 0
        session.downloadedVersionCode = null
        endFlow()
        show(UpdatePrompt.NONE)
    }

    private fun acceptOffer() {
        if (session.flowInFlight) return
        show(UpdatePrompt.NONE)
        platform.requestCandidate { candidate ->
            if (candidate.availability == UpdateAvailabilityState.AVAILABLE && candidate.flexibleAllowed) {
                start(candidate, AppUpdateType.FLEXIBLE)
            }
        }
    }

    private fun restart() {
        if (session.restartCompleting) return
        session.restartCompleting = true
        session.restartAttempted = true
        show(UpdatePrompt.RESTARTING)
        scheduleRestartTimeout()
        platform.completeUpdate(::onCompleteUpdateFailed)
    }

    private fun scheduleRestartTimeout() {
        platform.scheduleRestartTimeout(RESTART_TIMEOUT_MS) {
            if (session.restartCompleting) {
                platform.warn("completeUpdate did not restart the app")
                session.restartCompleting = false
                showRestartFailed()
            }
        }
    }

    private fun onCompleteUpdateFailed(error: Exception) {
        platform.cancelRestartTimeout()
        platform.warn("completeUpdate failed", error)
        session.restartCompleting = false
        if (error is InstallException && error.errorCode in UNRECOVERABLE_ERRORS) {
            endFlow()
            show(UpdatePrompt.NONE)
        } else {
            showRestartFailed()
        }
    }

    private fun leaveForStore() {
        session.restartDismissals = UpdateDecider.MAX_RESTART_DISMISSALS
        show(UpdatePrompt.NONE)
        platform.openStoreListing()
    }

    private fun act(candidate: UpdateCandidate) {
        when (UpdateDecider.decide(inputs(candidate))) {
            UpdateAction.None -> if (!session.restartCompleting) show(UpdatePrompt.NONE)
            UpdateAction.PromptFlexible -> {
                session.flowInFlight = false
                session.offeredVersionCode = candidate.versionCode
                show(UpdatePrompt.AVAILABLE)
            }
            UpdateAction.StartImmediate, UpdateAction.ResumeImmediate -> {
                show(UpdatePrompt.NONE)
                start(candidate, AppUpdateType.IMMEDIATE)
            }
            UpdateAction.PromptRestart -> {
                session.flowInFlight = false
                session.downloadedVersionCode = candidate.versionCode
                show(UpdatePrompt.READY)
            }
            UpdateAction.PromptRestartFallback -> {
                session.flowInFlight = false
                show(UpdatePrompt.RESTART_FAILED)
            }
        }
    }

    private fun inputs(candidate: UpdateCandidate) = UpdateInputs(
        isPlayInstall = true,
        availability = candidate.availability,
        availableVersionCode = candidate.versionCode,
        priority = candidate.priority,
        flexibleAllowed = candidate.flexibleAllowed,
        immediateAllowed = candidate.immediateAllowed,
        installStatus = candidate.installStatus,
        lastDismissedVersionCode = store.dismissedVersionCode,
        lastDismissedAt = store.dismissedAt,
        now = wallClock(),
        flexibleStartedVersionCode = store.flexibleStartedVersionCode,
        restartDismissals = session.restartDismissals,
        flexibleStartedAt = store.flexibleStartedAt,
        restartCompleting = session.restartCompleting,
        restartAttempted = session.restartAttempted,
    )

    private fun start(candidate: UpdateCandidate, type: Int) {
        platform.cancelRestartTimeout()
        session.offeredVersionCode = candidate.versionCode
        session.downloadedVersionCode = null
        session.restartDismissals = 0
        session.restartCompleting = false
        session.restartAttempted = false
        if (type == AppUpdateType.FLEXIBLE) {
            store.recordFlexibleStart(candidate.versionCode, wallClock())
        } else {
            store.clearFlexibleStart()
        }
        session.flowInFlight = true
        if (!candidate.startFlow(type)) endFlow()
    }

    private fun recordOfferDismissal() {
        session.offeredVersionCode?.let { store.recordDismissal(it, wallClock()) }
    }

    private fun endFlow() {
        session.flowInFlight = false
        store.clearFlexibleStart()
    }

    private fun showRestartFailed() {
        show(
            if (session.restartDismissals < UpdateDecider.MAX_RESTART_DISMISSALS) {
                UpdatePrompt.RESTART_FAILED
            } else {
                UpdatePrompt.NONE
            },
        )
    }

    private fun show(prompt: UpdatePrompt) {
        if (session.prompt == prompt) return
        session.prompt = prompt
        platform.promptChanged()
    }

    companion object {
        const val RESTART_TIMEOUT_MS = 6_000L

        private val UNRECOVERABLE_ERRORS = setOf(
            InstallErrorCode.ERROR_DOWNLOAD_NOT_PRESENT,
            InstallErrorCode.ERROR_INSTALL_UNAVAILABLE,
            InstallErrorCode.ERROR_API_NOT_AVAILABLE,
            InstallErrorCode.ERROR_PLAY_STORE_NOT_FOUND,
        )
    }
}

class InAppUpdates(private val activity: ComponentActivity) : DefaultLifecycleObserver {
    private val manager: AppUpdateManager? = quietly {
        debugAppUpdateManager(activity)
            ?: if (PlayInstall.isPlayInstall(activity)) {
                AppUpdateManagerFactory.create(activity.applicationContext)
            } else {
                null
            }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var restartTimeout: Runnable? = null

    private val platform: UpdatePlatform = object : UpdatePlatform {
        override fun requestCandidate(onCandidate: (UpdateCandidate) -> Unit) {
            quietly {
                manager?.appUpdateInfo?.addOnSuccessListener { info ->
                    if (!activity.isDestroyed) quietly { onCandidate(candidate(info)) }
                }?.addOnFailureListener {}
            }
        }

        override fun completeUpdate(onFailure: (Exception) -> Unit) {
            try {
                manager?.completeUpdate()?.addOnFailureListener { onFailure(it) }
            } catch (e: Exception) {
                onFailure(e)
            }
        }

        override fun scheduleRestartTimeout(delayMs: Long, onTimeout: () -> Unit) {
            cancelRestartTimeout()
            restartTimeout = Runnable(onTimeout).also { handler.postDelayed(it, delayMs) }
        }

        override fun cancelRestartTimeout() {
            restartTimeout?.let(handler::removeCallbacks)
            restartTimeout = null
        }

        override fun openStoreListing() {
            val id = activity.packageName
            if (!view("market://details?id=$id")) {
                view("https://play.google.com/store/apps/details?id=$id")
            }
        }

        override fun promptChanged() {
            GatenBridgeEmitter.emitUpdatePromptChanged()
        }

        override fun warn(message: String, error: Throwable?) {
            Log.w(TAG, message, error)
        }
    }

    private val controller: UpdateController = UpdateController(
        session = processUpdateSession,
        store = UpdatePreferences(activity),
        platform = platform,
        wallClock = System::currentTimeMillis,
        monotonicClock = SystemClock::elapsedRealtime,
    )

    private val launcher: ActivityResultLauncher<IntentSenderRequest> = activity.registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult(),
    ) { result -> controller.onFlowResult(result.resultCode) }

    private val installListener = InstallStateUpdatedListener { state ->
        controller.onInstallState(state.installStatus(), state.installErrorCode())
    }

    init {
        if (manager != null) {
            quietly { manager.registerListener(installListener) }
            activity.lifecycle.addObserver(this)
            controller.attach()
        }
    }

    val prompt: UpdatePrompt
        get() = if (manager == null) UpdatePrompt.NONE else controller.prompt

    override fun onResume(owner: LifecycleOwner) {
        controller.onResume()
    }

    override fun onDestroy(owner: LifecycleOwner) {
        quietly { manager?.unregisterListener(installListener) }
        controller.detach()
    }

    fun accept() {
        if (manager != null) controller.accept()
    }

    fun dismiss() {
        if (manager != null) controller.dismiss()
    }

    private fun candidate(info: AppUpdateInfo) = UpdateCandidate(
        availability = when (info.updateAvailability()) {
            UpdateAvailability.UPDATE_AVAILABLE -> UpdateAvailabilityState.AVAILABLE
            UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS -> UpdateAvailabilityState.IN_PROGRESS
            else -> UpdateAvailabilityState.NONE
        },
        versionCode = info.availableVersionCode(),
        priority = info.updatePriority(),
        flexibleAllowed = info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE),
        immediateAllowed = info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE),
        installStatus = when (info.installStatus()) {
            InstallStatus.DOWNLOADED -> UpdateInstallState.DOWNLOADED
            InstallStatus.PENDING, InstallStatus.DOWNLOADING, InstallStatus.INSTALLING -> UpdateInstallState.BUSY
            else -> UpdateInstallState.IDLE
        },
        startFlow = { type ->
            quietly {
                manager?.startUpdateFlowForResult(info, launcher, AppUpdateOptions.newBuilder(type).build())
            } == true
        },
    )

    private fun view(uri: String): Boolean = quietly {
        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri)))
        true
    } == true

    private inline fun <T> quietly(block: () -> T): T? = try {
        block()
    } catch (_: Exception) {
        null
    }
}
