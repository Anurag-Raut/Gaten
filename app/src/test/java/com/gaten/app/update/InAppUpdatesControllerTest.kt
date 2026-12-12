package com.gaten.app.update

import android.app.Activity
import com.google.android.play.core.install.InstallException
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallErrorCode
import com.google.android.play.core.install.model.InstallStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class InAppUpdatesControllerTest {
    private var wallNow = 1_000_000_000L
    private var monotonicNow = 5_000L

    private val session = UpdateSession()
    private val store = FakeStore()
    private val platform = FakePlatform()
    private val controller = newController()

    private fun newController(platform: UpdatePlatform = this.platform) = UpdateController(
        session = session,
        store = store,
        platform = platform,
        wallClock = { wallNow },
        monotonicClock = { monotonicNow },
    )

    private fun candidate(
        availability: UpdateAvailabilityState = UpdateAvailabilityState.AVAILABLE,
        installStatus: UpdateInstallState = UpdateInstallState.IDLE,
        versionCode: Int = 42,
        priority: Int = 0,
        flowStarts: Boolean = true,
    ) = UpdateCandidate(
        availability = availability,
        versionCode = versionCode,
        priority = priority,
        flexibleAllowed = true,
        immediateAllowed = true,
        installStatus = installStatus,
        startFlow = { type ->
            platform.startedFlows += type
            flowStarts
        },
    )

    private fun downloaded(versionCode: Int = 42) = candidate(
        availability = UpdateAvailabilityState.IN_PROGRESS,
        installStatus = UpdateInstallState.DOWNLOADED,
        versionCode = versionCode,
    )

    private fun resumeWith(candidate: UpdateCandidate) {
        platform.candidate = candidate
        monotonicNow += UpdateCheckThrottle.MIN_INTERVAL_MS
        controller.onResume()
    }

    private fun broadcast(status: Int, errorCode: Int = InstallErrorCode.NO_ERROR) =
        controller.onInstallState(status, errorCode)

    private fun offerAndAccept() {
        resumeWith(candidate())
        assertEquals(UpdatePrompt.AVAILABLE, controller.prompt)
        controller.accept()
    }

    private fun downloadAndTapRestart() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdatePrompt.READY, controller.prompt)
        controller.accept()
    }

    @Test
    fun `prompt keys match the bridge contract`() {
        assertEquals(
            listOf(null, "available", "ready", "restarting", "restart_failed"),
            UpdatePrompt.entries.map { it.key },
        )
    }

    @Test
    fun `accepting an offer starts a flexible flow and remembers when`() {
        offerAndAccept()
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        assertEquals(listOf(AppUpdateType.FLEXIBLE), platform.startedFlows)
        assertEquals(42, store.flexibleStartedVersionCode)
        assertEquals(wallNow, store.flexibleStartedAt)
        assertTrue(session.flowInFlight)
    }

    @Test
    fun `resuming right after accepting does not bring the offer back`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        controller.onResume()
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        assertTrue(session.flowInFlight)
        assertEquals(42, store.flexibleStartedVersionCode)
    }

    @Test
    fun `a new process does not bring back an offer that is still queued`() {
        offerAndAccept()
        val fresh = UpdateSession()
        val relaunched = UpdateController(fresh, store, platform, { wallNow }, { monotonicNow })
        relaunched.onResume()
        assertEquals(UpdatePrompt.NONE, relaunched.prompt)
    }

    @Test
    fun `an offer that returns after the quiet window can be accepted again`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        wallNow += UpdateDecider.FLEXIBLE_IN_FLIGHT_QUIET_MS
        resumeWith(candidate())
        assertEquals(UpdatePrompt.AVAILABLE, controller.prompt)
        controller.accept()
        assertEquals(2, platform.startedFlows.size)
    }

    @Test
    fun `a flow that cannot start is forgotten`() {
        resumeWith(candidate(flowStarts = false))
        controller.accept()
        assertFalse(session.flowInFlight)
        assertNull(store.flexibleStartedVersionCode)
    }

    @Test
    fun `an immediate flow leaves no flexible start behind`() {
        store.recordFlexibleStart(41, wallNow)
        resumeWith(candidate(priority = 5))
        assertEquals(listOf(AppUpdateType.IMMEDIATE), platform.startedFlows)
        assertNull(store.flexibleStartedVersionCode)
    }

    @Test
    fun `cancelling play's dialog records a dismissal and ends the flow`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_CANCELED)
        assertEquals(42, store.dismissedVersionCode)
        assertEquals(wallNow, store.dismissedAt)
        assertFalse(session.flowInFlight)
        assertNull(store.flexibleStartedVersionCode)
    }

    @Test
    fun `a failed flow result ends the flow without a dismissal`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_FIRST_USER)
        assertNull(store.dismissedVersionCode)
        assertFalse(session.flowInFlight)
        assertNull(store.flexibleStartedVersionCode)
        assertEquals(1, platform.warnings.size)
    }

    @Test
    fun `dismissing the offer records it`() {
        resumeWith(candidate())
        controller.dismiss()
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        assertEquals(42, store.dismissedVersionCode)
    }

    @Test
    fun `download progress hides the offer`() {
        listOf(InstallStatus.PENDING, InstallStatus.DOWNLOADING).forEach { status ->
            session.prompt = UpdatePrompt.AVAILABLE
            session.flowInFlight = false
            broadcast(status)
            assertEquals(UpdatePrompt.NONE, controller.prompt)
            assertTrue(session.flowInFlight)
        }
    }

    @Test
    fun `a repeated downloaded broadcast does not reset restart dismissals`() {
        offerAndAccept()
        broadcast(InstallStatus.DOWNLOADED)
        controller.dismiss()
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(1, session.restartDismissals)
        assertEquals(UpdatePrompt.READY, controller.prompt)
        controller.dismiss()
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdateDecider.MAX_RESTART_DISMISSALS, session.restartDismissals)
        assertEquals(UpdatePrompt.NONE, controller.prompt)
    }

    @Test
    fun `a downloaded broadcast after a resume found the download does not reset dismissals`() {
        store.recordFlexibleStart(42, wallNow)
        resumeWith(downloaded())
        controller.dismiss()
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(1, session.restartDismissals)
    }

    @Test
    fun `a newly downloaded version resets restart dismissals`() {
        offerAndAccept()
        broadcast(InstallStatus.DOWNLOADED)
        controller.dismiss()
        controller.dismiss()
        session.offeredVersionCode = 43
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(0, session.restartDismissals)
        assertEquals(43, session.downloadedVersionCode)
        assertEquals(UpdatePrompt.READY, controller.prompt)
    }

    @Test
    fun `tapping restart shows restarting and completes the update once`() {
        downloadAndTapRestart()
        assertEquals(UpdatePrompt.RESTARTING, controller.prompt)
        assertEquals(UpdateController.RESTART_TIMEOUT_MS, platform.timeoutDelay)
        controller.accept()
        controller.dismiss()
        assertEquals(1, platform.completeCalls)
        assertEquals(UpdatePrompt.RESTARTING, controller.prompt)
    }

    @Test
    fun `broadcasts and resumes leave a running restart alone`() {
        downloadAndTapRestart()
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdatePrompt.RESTARTING, controller.prompt)
        resumeWith(downloaded())
        assertEquals(UpdatePrompt.RESTARTING, controller.prompt)
        broadcast(InstallStatus.INSTALLING)
        assertEquals(UpdatePrompt.RESTARTING, controller.prompt)
    }

    @Test
    fun `installing turns the ready banner into restarting`() {
        offerAndAccept()
        broadcast(InstallStatus.DOWNLOADED)
        broadcast(InstallStatus.INSTALLING)
        assertEquals(UpdatePrompt.RESTARTING, controller.prompt)
        assertTrue(session.restartCompleting)
    }

    @Test
    fun `a failed completeUpdate shows the fallback instead of ready again`() {
        downloadAndTapRestart()
        platform.failCompleteUpdate(InstallException(InstallErrorCode.ERROR_INSTALL_NOT_ALLOWED))
        assertEquals(UpdatePrompt.RESTART_FAILED, controller.prompt)
        assertFalse(session.restartCompleting)
        assertNull(platform.timeout)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdatePrompt.RESTART_FAILED, controller.prompt)
        resumeWith(downloaded())
        assertEquals(UpdatePrompt.RESTART_FAILED, controller.prompt)
    }

    @Test
    fun `an unknown completeUpdate failure shows the fallback`() {
        downloadAndTapRestart()
        platform.failCompleteUpdate(IllegalStateException())
        assertEquals(UpdatePrompt.RESTART_FAILED, controller.prompt)
    }

    @Test
    fun `a terminal completeUpdate failure clears the banner`() {
        listOf(
            InstallErrorCode.ERROR_DOWNLOAD_NOT_PRESENT,
            InstallErrorCode.ERROR_INSTALL_UNAVAILABLE,
            InstallErrorCode.ERROR_API_NOT_AVAILABLE,
            InstallErrorCode.ERROR_PLAY_STORE_NOT_FOUND,
        ).forEach { code ->
            session.prompt = UpdatePrompt.READY
            session.restartCompleting = false
            store.recordFlexibleStart(42, wallNow)
            controller.accept()
            platform.failCompleteUpdate(InstallException(code))
            assertEquals(UpdatePrompt.NONE, controller.prompt)
            assertFalse(session.restartCompleting)
            assertNull(store.flexibleStartedVersionCode)
            assertNull(platform.timeout)
        }
    }

    @Test
    fun `a restart that never happens times out into the fallback`() {
        downloadAndTapRestart()
        platform.fireTimeout()
        assertEquals(UpdatePrompt.RESTART_FAILED, controller.prompt)
        assertFalse(session.restartCompleting)
        resumeWith(downloaded())
        assertEquals(UpdatePrompt.RESTART_FAILED, controller.prompt)
    }

    @Test
    fun `a recreated activity takes over the restart timeout`() {
        downloadAndTapRestart()
        controller.detach()
        assertNull(platform.timeout)
        val next = FakePlatform()
        val recreated = newController(next)
        recreated.attach()
        next.fireTimeout()
        assertEquals(UpdatePrompt.RESTART_FAILED, recreated.prompt)
    }

    @Test
    fun `attaching with no restart running schedules nothing`() {
        controller.attach()
        assertNull(platform.timeout)
    }

    @Test
    fun `an install failure during a restart shows the fallback`() {
        downloadAndTapRestart()
        broadcast(InstallStatus.FAILED, InstallErrorCode.ERROR_INTERNAL_ERROR)
        assertEquals(UpdatePrompt.RESTART_FAILED, controller.prompt)
        assertFalse(session.restartCompleting)
        assertTrue(session.restartAttempted)
        assertFalse(session.flowInFlight)
        assertNull(platform.timeout)
        assertEquals(1, platform.warnings.size)
    }

    @Test
    fun `an install failure during the download just ends the flow`() {
        offerAndAccept()
        broadcast(InstallStatus.DOWNLOADING)
        broadcast(InstallStatus.FAILED, InstallErrorCode.ERROR_INTERNAL_ERROR)
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        assertFalse(session.flowInFlight)
        assertFalse(session.restartAttempted)
        assertNull(store.flexibleStartedVersionCode)
    }

    @Test
    fun `a cancelled install clears the restart`() {
        downloadAndTapRestart()
        broadcast(InstallStatus.CANCELED)
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        assertFalse(session.restartCompleting)
        assertNull(platform.timeout)
        assertNull(store.flexibleStartedVersionCode)
    }

    @Test
    fun `a finished install resets the session`() {
        downloadAndTapRestart()
        broadcast(InstallStatus.INSTALLED)
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        assertFalse(session.restartCompleting)
        assertFalse(session.restartAttempted)
        assertEquals(0, session.restartDismissals)
        assertNull(session.downloadedVersionCode)
        assertNull(platform.timeout)
        assertNull(store.flexibleStartedVersionCode)
    }

    @Test
    fun `the fallback button opens the store and stays gone`() {
        downloadAndTapRestart()
        platform.fireTimeout()
        controller.accept()
        assertEquals(1, platform.storeOpens)
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        broadcast(InstallStatus.DOWNLOADED)
        resumeWith(downloaded())
        assertEquals(UpdatePrompt.NONE, controller.prompt)
    }

    @Test
    fun `dismissing the fallback keeps it gone`() {
        downloadAndTapRestart()
        platform.fireTimeout()
        controller.dismiss()
        assertEquals(0, platform.storeOpens)
        broadcast(InstallStatus.DOWNLOADED)
        resumeWith(downloaded())
        assertEquals(UpdatePrompt.NONE, controller.prompt)
    }

    @Test
    fun `starting a new update forgets the earlier restart attempt`() {
        downloadAndTapRestart()
        platform.fireTimeout()
        resumeWith(candidate(versionCode = 43))
        controller.accept()
        assertFalse(session.restartAttempted)
        assertEquals(0, session.restartDismissals)
        assertNull(session.downloadedVersionCode)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdatePrompt.READY, controller.prompt)
    }

    @Test
    fun `listeners hear each prompt change once`() {
        resumeWith(candidate())
        resumeWith(candidate())
        assertEquals(1, platform.promptChanges)
    }

    @Test
    fun `downloaded while backgrounded completes silently without showing a banner`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        val changesBefore = platform.promptChanges
        controller.onStop(changingConfigurations = false)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        assertEquals(changesBefore, platform.promptChanges)
        assertEquals(1, platform.completeCalls)
        assertNull(platform.timeout)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(1, platform.completeCalls)
    }

    @Test
    fun `a failed silent complete leaves the update ready on next foreground resume`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        controller.onStop(changingConfigurations = false)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(1, platform.completeCalls)
        platform.failCompleteUpdate(InstallException(InstallErrorCode.ERROR_INSTALL_NOT_ALLOWED))
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        assertFalse(session.restartAttempted)
        platform.candidate = downloaded()
        controller.onResume()
        assertEquals(UpdatePrompt.READY, controller.prompt)
    }

    @Test
    fun `stopping while ready completes silently unless changing configurations`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdatePrompt.READY, controller.prompt)
        controller.onStop(changingConfigurations = true)
        assertEquals(0, platform.completeCalls)
        assertEquals(UpdatePrompt.READY, controller.prompt)
        assertNull(platform.timeout)
        controller.onStop(changingConfigurations = false)
        assertEquals(1, platform.completeCalls)
        assertEquals(UpdatePrompt.READY, controller.prompt)
        assertNull(platform.timeout)
    }

    @Test
    fun `silent complete is deferred while captions are running and runs on the next stop`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdatePrompt.READY, controller.prompt)
        platform.captionsRunning = true
        controller.onStop(changingConfigurations = false)
        assertEquals(0, platform.completeCalls)
        platform.captionsRunning = false
        controller.onResume()
        controller.onStop(changingConfigurations = false)
        assertEquals(1, platform.completeCalls)
        assertNull(platform.timeout)
    }

    @Test
    fun `downloaded while backgrounded with captions running completes on the next stop after captions end`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        platform.captionsRunning = true
        controller.onStop(changingConfigurations = false)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(0, platform.completeCalls)
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        platform.captionsRunning = false
        controller.onStop(changingConfigurations = false)
        assertEquals(1, platform.completeCalls)
        assertNull(platform.timeout)
    }

    @Test
    fun `downloaded while backgrounded with lookup open defers and completes when lookup closes`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        platform.lookupOpen = true
        controller.onStop(changingConfigurations = false)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(0, platform.completeCalls)
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        assertTrue(session.pendingSilentComplete)
        assertTrue(platform.logs.any { it.contains("lookup") })
        platform.lookupOpen = false
        controller.onBusyCleared()
        assertEquals(1, platform.completeCalls)
        assertFalse(session.pendingSilentComplete)
        assertNull(platform.timeout)
    }

    @Test
    fun `stopping while ready with lookup open defers and retries when lookup closes in background`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdatePrompt.READY, controller.prompt)
        platform.lookupOpen = true
        controller.onStop(changingConfigurations = false)
        assertEquals(0, platform.completeCalls)
        assertTrue(session.pendingSilentComplete)
        platform.lookupOpen = false
        controller.onBusyCleared()
        assertEquals(1, platform.completeCalls)
        assertFalse(session.pendingSilentComplete)
        assertNull(platform.timeout)
    }

    @Test
    fun `busy cleared while foreground does not silently complete and leaves ready shown`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(UpdatePrompt.READY, controller.prompt)
        platform.lookupOpen = true
        controller.onStop(changingConfigurations = false)
        assertEquals(0, platform.completeCalls)
        assertTrue(session.pendingSilentComplete)
        platform.candidate = downloaded()
        controller.onResume()
        assertEquals(UpdatePrompt.READY, controller.prompt)
        platform.lookupOpen = false
        controller.onBusyCleared()
        assertEquals(0, platform.completeCalls)
        assertEquals(UpdatePrompt.READY, controller.prompt)
    }

    @Test
    fun `busy cleared stays deferred while another busy reason remains active`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        platform.captionsRunning = true
        platform.lookupOpen = true
        controller.onStop(changingConfigurations = false)
        broadcast(InstallStatus.DOWNLOADED)
        assertEquals(0, platform.completeCalls)
        assertTrue(session.pendingSilentComplete)
        platform.lookupOpen = false
        controller.onBusyCleared()
        assertEquals(0, platform.completeCalls)
        assertTrue(session.pendingSilentComplete)
        platform.captionsRunning = false
        controller.onBusyCleared()
        assertEquals(1, platform.completeCalls)
        assertFalse(session.pendingSilentComplete)
        assertNull(platform.timeout)
    }

    @Test
    fun `a new process resuming during a download keeps checking without advancing the clock`() {
        val fresh = UpdateSession()
        val emptyStore = FakeStore()
        val relaunched = UpdateController(fresh, emptyStore, platform, { wallNow }, { monotonicNow })
        platform.candidate = candidate(
            availability = UpdateAvailabilityState.IN_PROGRESS,
            installStatus = UpdateInstallState.BUSY,
        )
        relaunched.onResume()
        assertTrue(fresh.flowInFlight)
        assertEquals(UpdatePrompt.NONE, relaunched.prompt)
        platform.candidate = downloaded()
        relaunched.onResume()
        assertEquals(UpdatePrompt.READY, relaunched.prompt)
        assertEquals(2, platform.candidateRequests)
    }

    @Test
    fun `a persisted flexible start bypasses the resume throttle`() {
        store.recordFlexibleStart(42, wallNow)
        platform.candidate = candidate(
            availability = UpdateAvailabilityState.AVAILABLE,
            installStatus = UpdateInstallState.IDLE,
        )
        controller.onResume()
        assertEquals(1, platform.candidateRequests)
        assertEquals(UpdatePrompt.NONE, controller.prompt)
        platform.candidate = downloaded()
        controller.onResume()
        assertEquals(2, platform.candidateRequests)
        assertEquals(UpdatePrompt.READY, controller.prompt)
    }

    @Test
    fun `none availability with idle install clears in-flight state and persisted start`() {
        offerAndAccept()
        controller.onFlowResult(Activity.RESULT_OK)
        assertTrue(session.flowInFlight)
        assertEquals(42, store.flexibleStartedVersionCode)
        platform.candidate = candidate(
            availability = UpdateAvailabilityState.NONE,
            installStatus = UpdateInstallState.IDLE,
        )
        controller.onResume()
        assertFalse(session.flowInFlight)
        assertNull(store.flexibleStartedVersionCode)
        val requestsAfterClear = platform.candidateRequests
        controller.onResume()
        assertEquals(requestsAfterClear, platform.candidateRequests)
    }

    @Test
    fun `appUpdateInfo failure does not consume the throttle window`() {
        platform.candidate = null
        controller.onResume()
        assertEquals(1, platform.candidateRequests)
        assertNull(session.lastCheckAt)
        platform.candidate = candidate()
        controller.onResume()
        assertEquals(2, platform.candidateRequests)
        assertEquals(UpdatePrompt.AVAILABLE, controller.prompt)
    }

    @Test
    fun `installing extends the restart timeout`() {
        assertEquals(30_000L, UpdateController.RESTART_TIMEOUT_MS)
        downloadAndTapRestart()
        assertEquals(1, platform.timeoutSchedules)
        assertEquals(UpdateController.RESTART_TIMEOUT_MS, platform.timeoutDelay)
        broadcast(InstallStatus.INSTALLING)
        assertEquals(2, platform.timeoutSchedules)
        assertEquals(UpdateController.RESTART_TIMEOUT_MS, platform.timeoutDelay)
        assertEquals(UpdatePrompt.RESTARTING, controller.prompt)
    }

    private class FakeStore : UpdateStore {
        override var dismissedVersionCode: Int? = null
        override var dismissedAt = 0L
        override var flexibleStartedVersionCode: Int? = null
        override var flexibleStartedAt = 0L

        override fun recordDismissal(versionCode: Int, at: Long) {
            dismissedVersionCode = versionCode
            dismissedAt = at
        }

        override fun recordFlexibleStart(versionCode: Int, at: Long) {
            flexibleStartedVersionCode = versionCode
            flexibleStartedAt = at
        }

        override fun clearFlexibleStart() {
            flexibleStartedVersionCode = null
            flexibleStartedAt = 0L
        }
    }

    private class FakePlatform : UpdatePlatform {
        var candidate: UpdateCandidate? = null
        var candidateRequests = 0
        var timeout: (() -> Unit)? = null
        var timeoutDelay = 0L
        var timeoutSchedules = 0
        var completeCalls = 0
        var storeOpens = 0
        var promptChanges = 0
        var captionsRunning = false
        var lookupOpen = false
        val startedFlows = mutableListOf<Int>()
        val warnings = mutableListOf<String>()
        val logs = mutableListOf<String>()
        private var onCompleteFailure: ((Exception) -> Unit)? = null

        override fun requestCandidate(onCandidate: (UpdateCandidate) -> Unit) {
            candidateRequests++
            candidate?.let(onCandidate)
        }

        override fun completeUpdate(onSuccess: () -> Unit, onFailure: (Exception) -> Unit) {
            completeCalls++
            onCompleteFailure = onFailure
        }

        override fun scheduleRestartTimeout(delayMs: Long, onTimeout: () -> Unit) {
            timeoutSchedules++
            timeoutDelay = delayMs
            timeout = onTimeout
        }

        override fun cancelRestartTimeout() {
            timeout = null
        }

        override fun openStoreListing() {
            storeOpens++
        }

        override fun promptChanged() {
            promptChanges++
        }

        override fun warn(message: String, error: Throwable?) {
            warnings += message
        }

        override fun log(message: String) {
            logs += message
        }

        override fun busyReason(): String? = when {
            captionsRunning -> "captions"
            lookupOpen -> "lookup"
            else -> null
        }

        fun failCompleteUpdate(error: Exception) {
            checkNotNull(onCompleteFailure)(error)
        }

        fun fireTimeout() {
            checkNotNull(timeout).also { timeout = null }()
        }
    }
}
