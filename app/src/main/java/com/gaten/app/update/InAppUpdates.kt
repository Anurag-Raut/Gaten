/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.update

import android.app.Activity
import android.content.Context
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
import com.gaten.app.GatenAccessibilityService
import com.gaten.app.PlayInstall
import com.gaten.app.captions.CaptionBus
import com.gaten.app.captions.CaptionSessionState
import com.gaten.app.captions.LiveCaptionService
import com.gaten.app.rn.GatenBridgeEmitter
import com.gaten.app.ui.lookup.LookupSheetHost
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
    var foreground = false
    var silentCompleting = false
    @Volatile
    var pendingSilentComplete = false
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
    fun completeUpdate(onSuccess: () -> Unit = {}, onFailure: (Exception) -> Unit)
    fun scheduleRestartTimeout(delayMs: Long, onTimeout: () -> Unit)
    fun cancelRestartTimeout()
    fun openStoreListing()
    fun promptChanged()
    fun warn(message: String, error: Throwable? = null)
    fun log(message: String) = Unit
    fun busyReason(): String? = null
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
        session.foreground = true
        session.silentCompleting = false
        val now = monotonicClock()
        val bypassThrottle = session.flowInFlight || store.flexibleStartedVersionCode != null
        if (!UpdateCheckThrottle.shouldCheck(session.lastCheckAt, now, bypassThrottle)) return
        platform.requestCandidate { candidate ->
            session.lastCheckAt = monotonicClock()
            act(candidate)
        }
    }

    fun onStop(changingConfigurations: Boolean = false) {
        if (changingConfigurations) return
        session.foreground = false
        if (session.prompt == UpdatePrompt.READY || session.pendingSilentComplete) {
            trySilentComplete()
        }
    }

    fun onBusyCleared() {
        if (session.foreground || !session.pendingSilentComplete) return
        trySilentComplete()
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
        platform.log("install status=$status err=$errorCode fg=${session.foreground}")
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
            Activity.RESULT_OK -> {
                platform.log("flow result=ok")
                session.flowInFlight = true
            }
            Activity.RESULT_CANCELED -> {
                platform.log("flow result=canceled")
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
        if (session.silentCompleting && !session.foreground) return
        session.restartCompleting = true
        if (session.prompt == UpdatePrompt.READY) {
            show(UpdatePrompt.RESTARTING)
        }
        if (session.prompt == UpdatePrompt.RESTARTING) {
            scheduleRestartTimeout()
        }
    }

    private fun onDownloaded() {
        session.flowInFlight = false
        if (session.restartCompleting || session.silentCompleting) return
        if (session.restartAttempted) {
            showRestartFailed()
            return
        }
        val version = session.offeredVersionCode ?: store.flexibleStartedVersionCode
        if (version != null && version != session.downloadedVersionCode) {
            session.downloadedVersionCode = version
            session.restartDismissals = 0
        }
        if (!session.foreground) {
            trySilentComplete()
            return
        }
        if (session.restartDismissals < UpdateDecider.MAX_RESTART_DISMISSALS) show(UpdatePrompt.READY)
    }

    private fun onInstallFailed(errorCode: Int) {
        platform.warn("Update install failed with error $errorCode")
        platform.cancelRestartTimeout()
        if (session.silentCompleting) {
            session.silentCompleting = false
            session.pendingSilentComplete = false
            session.flowInFlight = false
        } else if (session.restartCompleting) {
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
        session.silentCompleting = false
        session.pendingSilentComplete = false
        endFlow()
        show(UpdatePrompt.NONE)
    }

    private fun onInstalled() {
        platform.cancelRestartTimeout()
        session.restartCompleting = false
        session.silentCompleting = false
        session.pendingSilentComplete = false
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
        session.silentCompleting = false
        session.pendingSilentComplete = false
        session.restartCompleting = true
        session.restartAttempted = true
        show(UpdatePrompt.RESTARTING)
        scheduleRestartTimeout()
        platform.completeUpdate(onFailure = ::onCompleteUpdateFailed)
    }

    private fun trySilentComplete() {
        if (session.restartCompleting || session.silentCompleting || session.restartAttempted) return
        val reason = platform.busyReason()
        if (reason != null) {
            session.pendingSilentComplete = true
            platform.log("silent complete deferred: $reason active")
            return
        }
        session.pendingSilentComplete = false
        session.silentCompleting = true
        platform.log("silent completeUpdate")
        platform.completeUpdate(
            onSuccess = { platform.log("silent completeUpdate ok") },
            onFailure = ::onSilentCompleteFailed,
        )
    }

    private fun onSilentCompleteFailed(error: Exception) {
        platform.warn("Silent completeUpdate failed", error)
        session.silentCompleting = false
        session.pendingSilentComplete = false
        if (error is InstallException && error.errorCode in UNRECOVERABLE_ERRORS) {
            endFlow()
            show(UpdatePrompt.NONE)
        }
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
        session.pendingSilentComplete = false
        session.restartDismissals = UpdateDecider.MAX_RESTART_DISMISSALS
        show(UpdatePrompt.NONE)
        platform.openStoreListing()
    }

    private fun act(candidate: UpdateCandidate) {
        when (UpdateDecider.decide(inputs(candidate))) {
            UpdateAction.None -> {
                when {
                    candidate.installStatus == UpdateInstallState.BUSY ||
                        candidate.availability == UpdateAvailabilityState.IN_PROGRESS -> {
                        session.flowInFlight = true
                    }
                    candidate.availability == UpdateAvailabilityState.NONE &&
                        candidate.installStatus == UpdateInstallState.IDLE -> {
                        endFlow()
                    }
                }
                if (!session.restartCompleting) show(UpdatePrompt.NONE)
            }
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
                if (!session.foreground) {
                    trySilentComplete()
                } else {
                    show(UpdatePrompt.READY)
                }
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
        session.silentCompleting = false
        session.pendingSilentComplete = false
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
        session.pendingSilentComplete = false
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
        const val RESTART_TIMEOUT_MS = 30_000L

        private val UNRECOVERABLE_ERRORS = setOf(
            InstallErrorCode.ERROR_DOWNLOAD_NOT_PRESENT,
            InstallErrorCode.ERROR_INSTALL_UNAVAILABLE,
            InstallErrorCode.ERROR_API_NOT_AVAILABLE,
            InstallErrorCode.ERROR_PLAY_STORE_NOT_FOUND,
        )
    }
}

private object ProcessAppUpdates {
    private var manager: AppUpdateManager? = null
    private var controller: UpdateController? = null
    private var activeActivity: ComponentActivity? = null
    private var activeLauncher: ActivityResultLauncher<IntentSenderRequest>? = null
    private val handler = Handler(Looper.getMainLooper())
    private var restartTimeout: Runnable? = null

    private val installListener = InstallStateUpdatedListener { state ->
        controller?.onInstallState(state.installStatus(), state.installErrorCode())
    }

    private val platform: UpdatePlatform = object : UpdatePlatform {
        override fun requestCandidate(onCandidate: (UpdateCandidate) -> Unit) {
            quietly {
                manager?.appUpdateInfo
                    ?.addOnSuccessListener { info ->
                        quietly { onCandidate(candidate(info)) }
                    }
                    ?.addOnFailureListener { error ->
                        warn("appUpdateInfo failed", error)
                    }
            }
        }

        override fun completeUpdate(onSuccess: () -> Unit, onFailure: (Exception) -> Unit) {
            try {
                manager?.completeUpdate()
                    ?.addOnSuccessListener { onSuccess() }
                    ?.addOnFailureListener { onFailure(it) }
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
            val activity = activeActivity ?: return
            val id = activity.packageName
            if (!view(activity, "market://details?id=$id")) {
                view(activity, "https://play.google.com/store/apps/details?id=$id")
            }
        }

        override fun promptChanged() {
            GatenBridgeEmitter.emitUpdatePromptChanged()
        }

        override fun warn(message: String, error: Throwable?) {
            Log.w(TAG, message, error)
        }

        override fun log(message: String) {
            Log.w(TAG, message)
        }

        override fun busyReason(): String? = when {
            LiveCaptionService.isRunning() || CaptionBus.state.value.sessionState in ACTIVE_CAPTION_STATES ->
                "captions"
            GatenAccessibilityService.isLookupActive() || LookupSheetHost.currentView() != null ->
                "lookup"
            else -> null
        }
    }

    fun attach(
        activity: ComponentActivity,
        launcher: ActivityResultLauncher<IntentSenderRequest>,
    ): Boolean {
        val resolved = quietly {
            debugAppUpdateManager(activity)
                ?: manager
                ?: if (PlayInstall.isPlayInstall(activity)) {
                    AppUpdateManagerFactory.create(activity.applicationContext)
                } else {
                    null
                }
        } ?: return false

        if (resolved !== manager) {
            quietly { manager?.unregisterListener(installListener) }
            manager = resolved
            controller = UpdateController(
                session = processUpdateSession,
                store = UpdatePreferences(activity.applicationContext),
                platform = platform,
                wallClock = System::currentTimeMillis,
                monotonicClock = SystemClock::elapsedRealtime,
            )
            quietly { resolved.registerListener(installListener) }
        }

        activeActivity = activity
        activeLauncher = launcher
        controller?.attach()
        return true
    }

    fun detach(activity: ComponentActivity) {
        if (activeActivity !== activity) return
        activeActivity = null
        activeLauncher = null
        controller?.detach()
    }

    fun onResume() {
        controller?.onResume()
    }

    fun onStop(changingConfigurations: Boolean) {
        controller?.onStop(changingConfigurations)
    }

    fun onBusyCleared() {
        if (!processUpdateSession.pendingSilentComplete) return
        if (Looper.myLooper() == Looper.getMainLooper()) {
            controller?.onBusyCleared()
        } else {
            handler.post { controller?.onBusyCleared() }
        }
    }

    fun onFlowResult(resultCode: Int) {
        controller?.onFlowResult(resultCode)
    }

    fun accept() {
        controller?.accept()
    }

    fun dismiss() {
        controller?.dismiss()
    }

    val prompt: UpdatePrompt
        get() = controller?.prompt ?: UpdatePrompt.NONE

    fun currentPrompt(context: Context): UpdatePrompt =
        if (isEnabled(context)) processUpdateSession.prompt else UpdatePrompt.NONE

    private fun isEnabled(context: Context): Boolean =
        manager != null || hasDebugAppUpdateManager() || PlayInstall.isPlayInstall(context)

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
            val launcher = activeLauncher
            if (launcher == null) {
                false
            } else {
                quietly {
                    manager?.startUpdateFlowForResult(info, launcher, AppUpdateOptions.newBuilder(type).build())
                } == true
            }
        },
    )

    private fun view(activity: Activity, uri: String): Boolean = quietly {
        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri)))
        true
    } == true

    private inline fun <T> quietly(block: () -> T): T? = try {
        block()
    } catch (_: Exception) {
        null
    }

    private val ACTIVE_CAPTION_STATES = setOf(
        CaptionSessionState.STARTING,
        CaptionSessionState.LISTENING,
        CaptionSessionState.PAUSED,
    )
}

class InAppUpdates(private val activity: ComponentActivity) : DefaultLifecycleObserver {
    private val launcher: ActivityResultLauncher<IntentSenderRequest> = activity.registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult(),
    ) { result -> ProcessAppUpdates.onFlowResult(result.resultCode) }

    private val enabled: Boolean = ProcessAppUpdates.attach(activity, launcher)

    init {
        if (enabled) {
            activity.lifecycle.addObserver(this)
        }
    }

    val prompt: UpdatePrompt
        get() = if (enabled) ProcessAppUpdates.prompt else UpdatePrompt.NONE

    override fun onResume(owner: LifecycleOwner) {
        ProcessAppUpdates.onResume()
    }

    override fun onStop(owner: LifecycleOwner) {
        ProcessAppUpdates.onStop(activity.isChangingConfigurations)
    }

    override fun onDestroy(owner: LifecycleOwner) {
        ProcessAppUpdates.detach(activity)
    }

    fun accept() {
        if (enabled) ProcessAppUpdates.accept()
    }

    fun dismiss() {
        if (enabled) ProcessAppUpdates.dismiss()
    }

    companion object {
        fun currentPrompt(context: Context): UpdatePrompt = ProcessAppUpdates.currentPrompt(context)

        fun onBusyCleared() {
            ProcessAppUpdates.onBusyCleared()
        }
    }
}
