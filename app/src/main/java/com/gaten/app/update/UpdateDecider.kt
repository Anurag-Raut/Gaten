/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.update

/*
 * The in-app update rules, with no Android or Play types in them so a JVM test can drive every
 * branch. [InAppUpdates] translates Play's answer into [UpdateInputs] and carries out the action.
 */

/** What Play says about a newer version. */
enum class UpdateAvailabilityState {
    NONE,
    AVAILABLE,

    /** An update this app asked for has started and not finished. */
    IN_PROGRESS,
}

/** Where a download or install stands. */
enum class UpdateInstallState {
    IDLE,

    /** Pending, downloading or installing: Play is working and there is nothing to ask. */
    BUSY,

    /** A flexible download is on the device, waiting for a restart. */
    DOWNLOADED,
}

data class UpdateInputs(
    val isPlayInstall: Boolean,
    val availability: UpdateAvailabilityState,
    val availableVersionCode: Int,
    /** The release's in-app update priority, 0 to 5. */
    val priority: Int,
    val flexibleAllowed: Boolean,
    val immediateAllowed: Boolean,
    val installStatus: UpdateInstallState,
    /** The version the reader last turned down, or null if they never have. */
    val lastDismissedVersionCode: Int?,
    val lastDismissedAt: Long,
    val now: Long,
    /** The version the reader accepted a flexible download of, or null. */
    val flexibleStartedVersionCode: Int? = null,
    /** How often "Update ready" has been dismissed since the process started. */
    val restartDismissals: Int = 0,
    val flexibleStartedAt: Long = 0L,
    val restartCompleting: Boolean = false,
    val restartAttempted: Boolean = false,
)

enum class UpdateAction {
    None,
    PromptFlexible,
    StartImmediate,
    ResumeImmediate,
    PromptRestart,
    PromptRestartFallback,
}

object UpdateDecider {
    /** A release published with this priority or higher takes the full-screen immediate flow. */
    const val IMMEDIATE_PRIORITY = 4

    /** How long a version the reader turned down stays quiet. */
    const val DISMISSAL_QUIET_MS = 3L * 24 * 60 * 60 * 1000

    /** "Update ready" is offered once more after a first dismissal, then not again this process. */
    const val MAX_RESTART_DISMISSALS = 2

    const val FLEXIBLE_IN_FLIGHT_QUIET_MS = 6L * 60 * 60 * 1000

    fun decide(inputs: UpdateInputs): UpdateAction = with(inputs) {
        when {
            !isPlayInstall -> UpdateAction.None
            restartCompleting -> UpdateAction.None
            installStatus == UpdateInstallState.DOWNLOADED -> when {
                restartDismissals >= MAX_RESTART_DISMISSALS -> UpdateAction.None
                restartAttempted -> UpdateAction.PromptRestartFallback
                else -> UpdateAction.PromptRestart
            }
            availability == UpdateAvailabilityState.IN_PROGRESS -> when {
                flexibleStartedVersionCode == availableVersionCode -> UpdateAction.None
                immediateAllowed -> UpdateAction.ResumeImmediate
                else -> UpdateAction.None
            }
            availability != UpdateAvailabilityState.AVAILABLE -> UpdateAction.None
            installStatus == UpdateInstallState.BUSY -> UpdateAction.None
            flexibleRecentlyStarted(inputs) -> UpdateAction.None
            recentlyDismissed(inputs) -> UpdateAction.None
            priority >= IMMEDIATE_PRIORITY && immediateAllowed -> UpdateAction.StartImmediate
            flexibleAllowed -> UpdateAction.PromptFlexible
            else -> UpdateAction.None
        }
    }

    private fun flexibleRecentlyStarted(inputs: UpdateInputs): Boolean =
        inputs.flexibleStartedVersionCode == inputs.availableVersionCode &&
            inputs.now - inputs.flexibleStartedAt in 0 until FLEXIBLE_IN_FLIGHT_QUIET_MS

    private fun recentlyDismissed(inputs: UpdateInputs): Boolean =
        inputs.lastDismissedVersionCode == inputs.availableVersionCode &&
            // A negative age means the clock was set back; ask again rather than stay quiet
            // for however far it moved.
            inputs.now - inputs.lastDismissedAt in 0 until DISMISSAL_QUIET_MS
}

/** Keeps a quick succession of resumes from asking Play each time. */
object UpdateCheckThrottle {
    const val MIN_INTERVAL_MS = 10L * 60 * 1000

    /**
     * [lastCheckAt] and [now] are from a monotonic clock; null means this process has not checked.
     * [flowInFlight] lifts the limit, because a started update must be picked up on the next resume.
     */
    fun shouldCheck(lastCheckAt: Long?, now: Long, flowInFlight: Boolean): Boolean =
        flowInFlight || lastCheckAt == null || now - lastCheckAt >= MIN_INTERVAL_MS
}
