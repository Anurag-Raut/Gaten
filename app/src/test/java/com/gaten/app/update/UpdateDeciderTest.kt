/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateDeciderTest {
    private val day = 24L * 60 * 60 * 1000
    private val now = 1_000 * day

    private val offer = UpdateInputs(
        isPlayInstall = true,
        availability = UpdateAvailabilityState.AVAILABLE,
        availableVersionCode = 42,
        priority = 0,
        flexibleAllowed = true,
        immediateAllowed = true,
        installStatus = UpdateInstallState.IDLE,
        lastDismissedVersionCode = null,
        lastDismissedAt = 0L,
        now = now,
    )

    private fun assertAction(expected: UpdateAction, inputs: UpdateInputs) =
        assertEquals(expected, UpdateDecider.decide(inputs))

    @Test
    fun `an install Play did not make is never offered anything`() {
        assertAction(UpdateAction.None, offer.copy(isPlayInstall = false, priority = 5))
        assertAction(UpdateAction.None, offer.copy(isPlayInstall = false, installStatus = UpdateInstallState.DOWNLOADED))
        assertAction(UpdateAction.None, offer.copy(isPlayInstall = false, availability = UpdateAvailabilityState.IN_PROGRESS))
    }

    @Test
    fun `no update means no action`() {
        assertAction(UpdateAction.None, offer.copy(availability = UpdateAvailabilityState.NONE))
    }

    @Test
    fun `low priority takes the flexible prompt`() {
        assertAction(UpdateAction.PromptFlexible, offer.copy(priority = 3))
    }

    @Test
    fun `high priority takes the immediate flow when allowed`() {
        assertAction(UpdateAction.StartImmediate, offer.copy(priority = 4))
        assertAction(UpdateAction.StartImmediate, offer.copy(priority = 5, flexibleAllowed = false))
    }

    @Test
    fun `high priority without immediate falls back to flexible`() {
        assertAction(UpdateAction.PromptFlexible, offer.copy(priority = 5, immediateAllowed = false))
    }

    @Test
    fun `nothing is offered when the fitting flow is not allowed`() {
        assertAction(UpdateAction.None, offer.copy(flexibleAllowed = false))
        assertAction(UpdateAction.None, offer.copy(priority = 5, flexibleAllowed = false, immediateAllowed = false))
    }

    @Test
    fun `a dismissed version stays quiet for three days, whatever its priority`() {
        val dismissed = offer.copy(lastDismissedVersionCode = 42, lastDismissedAt = now - 3 * day + 1)
        assertAction(UpdateAction.None, dismissed)
        assertAction(UpdateAction.None, dismissed.copy(priority = 5))
        assertAction(UpdateAction.None, dismissed.copy(lastDismissedAt = now))
    }

    @Test
    fun `a dismissed version is offered again after three days`() {
        assertAction(
            UpdateAction.PromptFlexible,
            offer.copy(lastDismissedVersionCode = 42, lastDismissedAt = now - 3 * day),
        )
    }

    @Test
    fun `a newer version is offered straight after a dismissal`() {
        assertAction(
            UpdateAction.PromptFlexible,
            offer.copy(availableVersionCode = 43, lastDismissedVersionCode = 42, lastDismissedAt = now),
        )
    }

    @Test
    fun `a clock set back does not silence a dismissed version`() {
        assertAction(
            UpdateAction.PromptFlexible,
            offer.copy(lastDismissedVersionCode = 42, lastDismissedAt = now + 30 * day),
        )
    }

    @Test
    fun `a downloaded update asks for a restart, even for a dismissed version`() {
        val downloaded = offer.copy(
            installStatus = UpdateInstallState.DOWNLOADED,
            availability = UpdateAvailabilityState.IN_PROGRESS,
            lastDismissedVersionCode = 42,
            lastDismissedAt = now,
        )
        assertAction(UpdateAction.PromptRestart, downloaded)
        assertAction(UpdateAction.PromptRestart, downloaded.copy(restartDismissals = 1))
        assertAction(UpdateAction.None, downloaded.copy(restartDismissals = 2))
    }

    @Test
    fun `an interrupted immediate update is resumed`() {
        val inProgress = offer.copy(availability = UpdateAvailabilityState.IN_PROGRESS)
        assertAction(UpdateAction.ResumeImmediate, inProgress)
        assertAction(UpdateAction.ResumeImmediate, inProgress.copy(installStatus = UpdateInstallState.BUSY))
        assertAction(UpdateAction.None, inProgress.copy(immediateAllowed = false))
    }

    @Test
    fun `a running flexible download is left in the background`() {
        val downloading = offer.copy(
            availability = UpdateAvailabilityState.IN_PROGRESS,
            installStatus = UpdateInstallState.BUSY,
            flexibleStartedVersionCode = 42,
        )
        assertAction(UpdateAction.None, downloading)
        assertAction(UpdateAction.None, downloading.copy(availability = UpdateAvailabilityState.AVAILABLE))
    }

    @Test
    fun `an accepted flexible update is not offered again while play still reports it idle`() {
        val queued = offer.copy(flexibleStartedVersionCode = 42, flexibleStartedAt = now)
        assertAction(UpdateAction.None, queued)
        assertAction(UpdateAction.None, queued.copy(priority = 5))
        assertAction(
            UpdateAction.None,
            queued.copy(flexibleStartedAt = now - UpdateDecider.FLEXIBLE_IN_FLIGHT_QUIET_MS + 1),
        )
    }

    @Test
    fun `an accepted flexible update is offered again after six hours`() {
        assertEquals(6L * 60 * 60 * 1000, UpdateDecider.FLEXIBLE_IN_FLIGHT_QUIET_MS)
        assertAction(
            UpdateAction.PromptFlexible,
            offer.copy(
                flexibleStartedVersionCode = 42,
                flexibleStartedAt = now - UpdateDecider.FLEXIBLE_IN_FLIGHT_QUIET_MS,
            ),
        )
    }

    @Test
    fun `a newer version is offered even though an older one was just accepted`() {
        assertAction(
            UpdateAction.PromptFlexible,
            offer.copy(availableVersionCode = 43, flexibleStartedVersionCode = 42, flexibleStartedAt = now),
        )
    }

    @Test
    fun `a clock set back does not silence an accepted update`() {
        assertAction(
            UpdateAction.PromptFlexible,
            offer.copy(flexibleStartedVersionCode = 42, flexibleStartedAt = now + day),
        )
    }

    @Test
    fun `an idle flexible update reported in progress is not turned into an immediate one`() {
        val inProgress = offer.copy(
            availability = UpdateAvailabilityState.IN_PROGRESS,
            installStatus = UpdateInstallState.IDLE,
            flexibleStartedVersionCode = 42,
        )
        assertAction(UpdateAction.None, inProgress)
        assertAction(UpdateAction.None, inProgress.copy(flexibleStartedAt = now - day))
        assertAction(UpdateAction.ResumeImmediate, inProgress.copy(availableVersionCode = 43))
    }

    @Test
    fun `nothing is decided while a restart is completing`() {
        val completing = offer.copy(restartCompleting = true)
        assertAction(UpdateAction.None, completing)
        assertAction(UpdateAction.None, completing.copy(priority = 5))
        assertAction(UpdateAction.None, completing.copy(installStatus = UpdateInstallState.DOWNLOADED))
        assertAction(
            UpdateAction.None,
            completing.copy(installStatus = UpdateInstallState.DOWNLOADED, restartAttempted = true),
        )
        assertAction(UpdateAction.None, completing.copy(availability = UpdateAvailabilityState.IN_PROGRESS))
    }

    @Test
    fun `a download still waiting after a restart attempt gets the fallback`() {
        val attempted = offer.copy(installStatus = UpdateInstallState.DOWNLOADED, restartAttempted = true)
        assertAction(UpdateAction.PromptRestartFallback, attempted)
        assertAction(UpdateAction.PromptRestartFallback, attempted.copy(restartDismissals = 1))
    }

    @Test
    fun `the restart dismissal cap silences the fallback too`() {
        val capped = offer.copy(
            installStatus = UpdateInstallState.DOWNLOADED,
            restartDismissals = UpdateDecider.MAX_RESTART_DISMISSALS,
        )
        assertAction(UpdateAction.None, capped)
        assertAction(UpdateAction.None, capped.copy(restartAttempted = true))
        assertAction(UpdateAction.None, capped.copy(restartDismissals = 5, restartAttempted = true))
    }

    @Test
    fun `a restart attempt alone does not stop a fresh offer`() {
        assertAction(UpdateAction.PromptFlexible, offer.copy(restartAttempted = true))
    }

    @Test
    fun `rapid resumes are throttled unless a flow is in flight`() {
        val interval = UpdateCheckThrottle.MIN_INTERVAL_MS
        assertTrue(UpdateCheckThrottle.shouldCheck(null, 5L, flowInFlight = false))
        assertFalse(UpdateCheckThrottle.shouldCheck(5L, 5L + interval - 1, flowInFlight = false))
        assertTrue(UpdateCheckThrottle.shouldCheck(5L, 5L + interval, flowInFlight = false))
        assertTrue(UpdateCheckThrottle.shouldCheck(5L, 6L, flowInFlight = true))
    }
}
