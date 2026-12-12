package com.gaten.app.captions

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CaptionFailureTest {

    private class ForegroundServiceStartNotAllowedException(message: String) : IllegalStateException(message)

    @Test
    fun securityExceptionNamesScreenSharing() {
        val message = CaptionFailure.startMessage(SecurityException("denied"))
        assertTrue(message, message.contains("screen sharing"))
    }

    @Test
    fun backgroundStartDenialIsRecognisedEvenWhenWrapped() {
        val wrapped = RuntimeException("outer", ForegroundServiceStartNotAllowedException("bg"))
        assertEquals(
            CaptionFailure.BACKGROUND_START_MESSAGE,
            CaptionFailure.startMessage(wrapped)
        )
    }

    @Test
    fun unknownFailureStillGivesAReadableMessage() {
        val message = CaptionFailure.startMessage(IllegalArgumentException("x"))
        assertEquals("Live captions could not start (IllegalArgumentException).", message)
    }
}
