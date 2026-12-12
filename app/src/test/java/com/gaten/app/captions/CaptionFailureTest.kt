package com.gaten.app.captions

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CaptionFailureTest {

    private class ForegroundServiceStartNotAllowedException(message: String) : IllegalStateException(message)

    @Test
    fun securityExceptionOnMicrophoneNamesTheMicrophone() {
        val message = CaptionFailure.startMessage(SecurityException("denied"), CaptionAudioSource.MICROPHONE)
        assertTrue(message, message.contains("microphone"))
    }

    @Test
    fun securityExceptionOnDeviceAudioNamesScreenSharing() {
        val message = CaptionFailure.startMessage(SecurityException("denied"), CaptionAudioSource.DEVICE_AUDIO)
        assertTrue(message, message.contains("screen sharing"))
    }

    @Test
    fun backgroundStartDenialIsRecognisedEvenWhenWrapped() {
        val wrapped = RuntimeException("outer", ForegroundServiceStartNotAllowedException("bg"))
        assertEquals(
            CaptionFailure.BACKGROUND_START_MESSAGE,
            CaptionFailure.startMessage(wrapped, CaptionAudioSource.MICROPHONE)
        )
    }

    @Test
    fun unknownFailureStillGivesAReadableMessage() {
        val message = CaptionFailure.startMessage(IllegalArgumentException("x"), CaptionAudioSource.DEVICE_AUDIO)
        assertEquals("Live captions could not start (IllegalArgumentException).", message)
    }
}
