package com.gaten.app.captions

import com.gaten.app.captions.SpeechRecognizerPolicy as P
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechRecognizerPolicyTest {

    @Test
    fun missingPackOnDeviceIsASpecificFatalState() {
        for (code in listOf(12, 13)) {
            assertEquals(SpeechErrorAction.Fatal(P.MSG_PACK_MISSING), P.onError(code, RecognizerKind.ON_DEVICE))
        }
    }

    @Test
    fun languageErrorFromDefaultServiceKeepsNotAvailableMessage() {
        // Moto-style: no on-device recognizer, default service refuses ja-JP.
        for (code in listOf(12, 13)) {
            assertEquals(SpeechErrorAction.Fatal(P.MSG_NOT_AVAILABLE), P.onError(code, RecognizerKind.DEFAULT))
        }
    }

    @Test
    fun packMissingMessageIsRecognisedAndDistinct() {
        assertTrue(P.isPackMissingMessage(P.MSG_PACK_MISSING))
        assertFalse(P.isPackMissingMessage(P.MSG_NOT_AVAILABLE))
        assertFalse(P.isPackMissingMessage(null))
    }

    @Test
    fun onDeviceLanguageErrorProducesTheMessageThePackFlagKeysOn() {
        for (code in listOf(12, 13)) {
            val action = P.onError(code, RecognizerKind.ON_DEVICE) as SpeechErrorAction.Fatal
            assertTrue(P.isPackMissingMessage(action.message))
            val other = P.onError(code, RecognizerKind.DEFAULT) as SpeechErrorAction.Fatal
            assertFalse(P.isPackMissingMessage(other.message))
        }
    }

    @Test
    fun noMatchAndTimeoutRetryWithoutCountingFailure() {
        for (code in listOf(6, 7)) {
            assertEquals(
                SpeechErrorAction.Retry(P.NO_MATCH_BACKOFF_MS, false),
                P.onError(code, RecognizerKind.ON_DEVICE),
            )
        }
    }

    @Test
    fun permissionIsFatal() {
        assertEquals(SpeechErrorAction.Fatal(P.MSG_PERMISSION), P.onError(9, RecognizerKind.DEFAULT))
    }

    @Test
    fun busyRecreatesAndCountsFailure() {
        assertEquals(SpeechErrorAction.Retry(P.BUSY_BACKOFF_MS, true, true), P.onError(8, RecognizerKind.DEFAULT))
    }

    @Test
    fun clientAndUnknownErrorsRetryAndCount() {
        assertEquals(SpeechErrorAction.Retry(P.NO_MATCH_BACKOFF_MS, true), P.onError(5, RecognizerKind.DEFAULT))
        assertEquals(SpeechErrorAction.Retry(P.ERROR_BACKOFF_MS, true), P.onError(3, RecognizerKind.ON_DEVICE))
    }
}
