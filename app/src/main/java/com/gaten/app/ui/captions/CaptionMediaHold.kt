package com.gaten.app.ui.captions

import com.gaten.app.captions.CaptionSessionState

/**
 * Who in the caption overlay currently wants the background media paused.
 *
 * Two things pause it: the caption session being paused (toolbar button, notification action, or a
 * lookup pausing it) and a word lookup being open. Either can start first and either can end first,
 * so the media is paused when the first owner arrives and resumed when the last one leaves. The one
 * exception is a lookup opened while captions were already paused: closing it plays back what that
 * lookup itself stopped, which is a video the user had restarted in the meantime.
 * The resume itself goes through [com.gaten.app.media.MediaPauser], which plays back only what it
 * paused, so media the user had paused themselves is never started.
 *
 * Main thread only. The actions are the platform seam, so the rules are testable.
 */
internal class CaptionMediaHold(
    private val pause: () -> Unit,
    private val resume: () -> Unit,
    private val resumeLatest: () -> Unit,
    private val discard: () -> Unit
) {
    enum class Owner { SESSION, LOOKUP }

    private val owners = mutableSetOf<Owner>()

    /** True while the open lookup started over captions that were already paused. */
    private var lookupOverPausedCaptions = false

    val isHeld: Boolean get() = owners.isNotEmpty()

    /**
     * Adds [owner]. Pauses on every new owner, not only the first: the media pauser pauses whatever
     * is playing now even while it already holds a pause, so a video the user started while captions
     * were paused is stopped when a lookup opens over it.
     */
    fun acquire(owner: Owner) {
        if (!owners.add(owner)) return
        if (owner == Owner.LOOKUP) lookupOverPausedCaptions = Owner.SESSION in owners
        pause()
    }

    /**
     * Removes [owner]; the last owner out resumes what was paused, or, with [resume] false (an
     * automatic dismissal), forgets it and leaves the media paused. A lookup closed over captions
     * that were paused before it resumes only what the lookup paused.
     */
    fun release(owner: Owner, resume: Boolean = true) {
        if (!owners.remove(owner)) return
        if (owners.isEmpty()) {
            if (resume) this.resume() else discard()
        } else if (resume && owner == Owner.LOOKUP && lookupOverPausedCaptions) {
            resumeLatest()
        }
    }

    /** Ends every hold without playing anything back (the session stopped, the service went away). */
    fun drop() {
        owners.clear()
        discard()
    }
}

internal enum class CaptionMediaAction { ACQUIRE_SESSION, RELEASE_SESSION, DROP, NONE }

/** What a caption session state change means for the session's media hold. */
internal fun captionMediaActionFor(
    previous: CaptionSessionState,
    next: CaptionSessionState
): CaptionMediaAction = when {
    previous == next -> CaptionMediaAction.NONE
    next == CaptionSessionState.PAUSED -> CaptionMediaAction.ACQUIRE_SESSION
    next == CaptionSessionState.IDLE || next == CaptionSessionState.ERROR -> CaptionMediaAction.DROP
    previous == CaptionSessionState.PAUSED -> CaptionMediaAction.RELEASE_SESSION
    else -> CaptionMediaAction.NONE
}
