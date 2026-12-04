/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.anki

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

class AnkiHeldRatingsTest {

    @get:Rule
    val folder = TemporaryFolder()

    private class MemoryStorage : HeldRatingStorage {
        var text: String? = null
        var failing = false

        override fun read(): String? = text

        override fun write(text: String) {
            if (failing) throw IOException("disk full")
            this.text = text
        }
    }

    private val now = 1_000_000L
    private val newCard = QueuedCard(type = 0, dueEpochSeconds = 5)
    private val reviewCard = QueuedCard(type = 2, dueEpochSeconds = 5)

    private fun HeldRatings.rate(
        noteId: Long,
        ease: Int = 3,
        deckId: Long = 1,
        schedule: QueuedCard = newCard
    ) = push(
        deckId = deckId,
        noteId = noteId,
        ord = 0,
        ease = ease,
        timeTakenMs = noteId * 100,
        buttonLabels = listOf("1m", "6m", "10m", "4d"),
        mediaFiles = listOf("a.mp3"),
        schedule = schedule
    )

    @Test
    fun heldRatingsAreSentOldestFirstWithTheirOwnEaseAndTime() {
        val held = HeldRatings(MemoryStorage())
        held.rate(1, ease = 1)
        held.rate(2, ease = 4)
        held.rate(3, ease = 2)
        val sent = mutableListOf<Triple<Long, Int, Long>>()

        flushHeld(held) {
            sent += Triple(it.noteId, it.ease, it.timeTakenMs)
            SendOutcome.SENT
        }

        assertEquals(listOf(Triple(1L, 1, 100L), Triple(2L, 4, 200L), Triple(3L, 2, 300L)), sent)
        assertTrue(held.isEmpty)
        assertEquals(3L, held.flushedThrough)
    }

    @Test
    fun aRefusedSendKeepsThatRatingAndEveryLaterOneForRetry() {
        val storage = MemoryStorage()
        val held = HeldRatings(storage)
        (1L..3L).forEach { held.rate(it) }

        assertThrows(IllegalStateException::class.java) {
            flushHeld(held) {
                check(it.noteId != 2L) { "provider down" }
                SendOutcome.SENT
            }
        }

        assertEquals(listOf(2L, 3L), held.entries.map { it.noteId })
        assertEquals(listOf(2L, 3L), HeldRatings(storage).entries.map { it.noteId })
        assertEquals(1L, held.flushedThrough)

        val retried = mutableListOf<Long>()
        flushHeld(held) { retried += it.noteId; SendOutcome.SENT }
        assertEquals(listOf(2L, 3L), retried)
    }

    @Test
    fun aRatingWhoseCardIsNoLongerQueuedOrFoundIsDroppedAndTheRestAreSent() {
        val held = HeldRatings(MemoryStorage())
        (1L..3L).forEach { held.rate(it) }
        val asked = mutableListOf<Long>()

        flushHeld(held) {
            asked += it.noteId
            when (it.noteId) {
                1L -> SendOutcome.NOT_QUEUED
                2L -> SendOutcome.NOT_FOUND
                else -> SendOutcome.SENT
            }
        }

        assertEquals(listOf(1L, 2L, 3L), asked)
        assertTrue(held.isEmpty)
    }

    @Test
    fun flushingDownToACountSendsOnlyTheOldest() {
        val held = HeldRatings(MemoryStorage())
        (1L..(MAX_HELD + 1L)).forEach { held.rate(it) }
        val sent = mutableListOf<Long>()

        flushHeld(held, keep = MAX_HELD) { sent += it.noteId; SendOutcome.SENT }

        assertEquals(listOf(1L), sent)
        assertEquals(MAX_HELD, held.size)
    }

    /**
     * [nextToRate] over a queue of notes `1..count` read [SCHEDULE_LIMIT] deep. A send takes its card
     * off the queue, and Again puts it back at the end.
     */
    private class Session(val held: HeldRatings, count: Long) {
        val queue = (1L..count).toMutableList()
        val sent = mutableListOf<Long>()
        var failing = false

        fun next(): Long? = nextToRate(
            held,
            send = { keep ->
                flushHeld(held, keep) {
                    check(!failing) { "provider down" }
                    sent += it.noteId
                    queue.remove(it.noteId)
                    if (it.ease == 1) queue.add(it.noteId)
                    SendOutcome.SENT
                }
            },
            read = { keys -> queue.take(SCHEDULE_LIMIT).firstOrNull { CardKey(it, 0) !in keys } }
        )
    }

    @Test
    fun anExhaustedBatchSendsAllButTheNewestAndReadsPastIt() {
        val session = Session(HeldRatings(MemoryStorage()), count = 20)
        repeat(SCHEDULE_LIMIT) { session.held.rate(session.next()!!) }
        assertEquals(emptyList<Long>(), session.sent)

        assertEquals(9L, session.next())

        assertEquals((1L..7L).toList(), session.sent)
        assertEquals(listOf(8L), session.held.entries.map { it.noteId })
    }

    @Test
    fun theEndOfTheDeckKeepsTheNewestRatingHeld() {
        val session = Session(HeldRatings(MemoryStorage()), count = 3)
        repeat(3) { session.held.rate(session.next()!!, schedule = reviewCard) }

        assertNull(session.next())
        assertNull("asking again sends nothing more", session.next())

        assertEquals(listOf(1L, 2L), session.sent)
        assertEquals(listOf(3L), session.held.entries.map { it.noteId })
    }

    @Test
    fun anAgainAtTheEndOfTheDeckIsSentSoItsCardComesBack() {
        val session = Session(HeldRatings(MemoryStorage()), count = 2)
        session.held.rate(session.next()!!, schedule = reviewCard)
        session.held.rate(session.next()!!, ease = 1, schedule = reviewCard)

        assertEquals(2L, session.next())

        assertEquals(listOf(1L, 2L), session.sent)
        assertTrue("nothing is left to undo", session.held.isEmpty)
    }

    @Test
    fun theOnlyCardLeftKeepsComingBackWhileItIsRatedAgain() {
        val session = Session(HeldRatings(MemoryStorage()), count = 1)

        repeat(3) {
            assertEquals(1L, session.next())
            session.held.rate(1, ease = 1, schedule = reviewCard)
        }
        assertEquals(1L, session.next())
        assertEquals(listOf(1L, 1L, 1L), session.sent)
    }

    @Test
    fun aSameDayStepAtTheEndOfTheDeckIsSentEvenWhenItsCardIsNotDueYet() {
        val session = Session(HeldRatings(MemoryStorage()), count = 1)
        session.held.rate(session.next()!!, ease = 3, schedule = newCard)

        assertNull(session.next())

        assertEquals(listOf(1L), session.sent)
        assertTrue(session.held.isEmpty)
    }

    @Test
    fun anAgainMidSessionStaysHeldAndUndoable() {
        val session = Session(HeldRatings(MemoryStorage()), count = 3)
        session.held.rate(session.next()!!, ease = 1)

        assertEquals(2L, session.next())
        assertEquals(emptyList<Long>(), session.sent)
        assertEquals(1, session.held.size)
    }

    @Test
    fun aNewestRatingThatCannotBeSentAtTheEndStaysHeld() {
        val session = Session(HeldRatings(MemoryStorage()), count = 1)
        session.held.rate(session.next()!!, ease = 1)
        session.failing = true

        assertThrows(IllegalStateException::class.java) { session.next() }
        assertEquals(1, session.held.size)
    }

    @Test
    fun againAndShortOfEasyOnASameDayCardCanBringACardBackToday() {
        fun back(ease: Int, type: Int?, buttons: Int = 4) = bringsCardBackToday(
            HeldRating(1, 1, 5, 0, ease, 0, List(buttons) { "" }, emptyList(), QueuedCard(type, 0))
        )

        listOf(0, 1, 2, 3, null).forEach { assertTrue("Again, type $it", back(1, it)) }
        listOf(0, 1, 3).forEach { type ->
            assertTrue("Hard, type $type", back(2, type))
            assertTrue("Good, type $type", back(3, type))
            assertFalse("Easy, type $type", back(4, type))
        }
        listOf(2, 3, 4).forEach { assertFalse("review card, ease $it", back(it, 2)) }
        assertFalse("an unreadable card", back(3, null))
        assertFalse("Easy of three", back(3, 1, buttons = 3))
        assertTrue("Good of two", back(2, 1, buttons = 2))
    }

    @Test
    fun moreThanEightHeldSendsAllButTheNewestEvenWithACardToShow() {
        val held = HeldRatings(MemoryStorage())
        (1L..(MAX_HELD + 1L)).forEach { held.rate(it) }
        val kept = mutableListOf<Int>()

        val next = nextToRate(held, send = { keep -> kept += keep; flushHeld(held, keep) { SendOutcome.SENT } }) { 99L }

        assertEquals(99L, next)
        assertEquals(listOf(1), kept)
        assertEquals(listOf(MAX_HELD + 1L), held.entries.map { it.noteId })
    }

    @Test
    fun aCardFarDownTheQueueStillAwaitsItsRating() {
        val queued = (100L until 160L).map { CardKey(it, 0) } + CardKey(5, 0)

        assertTrue(awaitsRating(rating(), queued.take(SEND_CHECK_LIMIT), now) { newCard })
        assertTrue(queued.size > SCHEDULE_LIMIT)
    }

    @Test
    fun theSendCheckReadsTheScheduleDeeperThanTheNextCard() {
        assertEquals("limit=8, deckID=?", scheduleSelection(SCHEDULE_LIMIT))
        assertEquals("limit=100, deckID=?", scheduleSelection(SEND_CHECK_LIMIT))
    }

    @Test
    fun undoTakesTheNewestRatingBackOneAtATime() {
        val storage = MemoryStorage()
        val held = HeldRatings(storage)
        held.rate(1)
        held.rate(2)

        assertEquals(2L, held.popNewest()?.noteId)
        assertEquals(listOf(1L), HeldRatings(storage).entries.map { it.noteId })
        assertEquals(1L, held.popNewest()?.noteId)
        assertNull(held.popNewest())
    }

    @Test
    fun aCardIsNeverHeldTwice() {
        val held = HeldRatings(MemoryStorage())
        assertNotNull(held.rate(1))

        assertNull(held.rate(1, ease = 1))
        assertEquals(1, held.size)
    }

    @Test
    fun aRatingThatCannotBeWrittenDownIsNotTaken() {
        val storage = MemoryStorage()
        val held = HeldRatings(storage)
        storage.failing = true

        assertThrows(IOException::class.java) { held.rate(1) }
        assertTrue(held.isEmpty)
    }

    @Test
    fun anUndoThatCannotBeWrittenDownKeepsTheRating() {
        val storage = MemoryStorage()
        val held = HeldRatings(storage)
        held.rate(1)
        storage.failing = true

        assertThrows(IOException::class.java) { held.popNewest() }
        assertEquals(1, held.size)
    }

    @Test
    fun ratingsSurviveTheProcessInTheirOrderWithEverythingNeededToSendThem() {
        val file = File(folder.root, "held.json")
        val first = HeldRatings(FileHeldRatingStorage(file))
        first.rate(1, ease = 1, deckId = 7, schedule = QueuedCard(type = 1, dueEpochSeconds = 999))
        first.rate(2, schedule = QueuedCard(type = null, dueEpochSeconds = null))

        val restored = HeldRatings(FileHeldRatingStorage(file))

        assertEquals(first.entries, restored.entries)
        assertFalse(File(file.path + ".tmp").exists())
    }

    @Test
    fun numbersAreNotReusedAfterARestart() {
        val storage = MemoryStorage()
        val held = HeldRatings(storage)
        held.rate(1)
        flushHeld(held) { SendOutcome.SENT }

        val restored = HeldRatings(storage)

        assertEquals(1L, restored.flushedThrough)
        assertEquals(2L, restored.rate(2)?.seq)
    }

    @Test
    fun aDamagedFileHoldsNothingRatherThanFailing() {
        val storage = MemoryStorage().apply { text = "{not json" }

        assertTrue(HeldRatings(storage).isEmpty)
    }

    @Test
    fun ratingsFromAnotherDeckAreNoticed() {
        val held = HeldRatings(MemoryStorage())
        assertFalse(held.holdsOtherDeck(1))
        held.rate(1, deckId = 1)

        assertFalse(held.holdsOtherDeck(1))
        assertTrue(held.holdsOtherDeck(2))
    }

    @Test
    fun theNextCardIsTheFirstDueOneNotAlreadyHeld() {
        val queued = listOf(CardKey(1, 0), CardKey(2, 0), CardKey(3, 0), CardKey(4, 0))
        val asked = mutableListOf<CardKey>()

        val next = firstUnheldDue(queued, setOf(CardKey(1, 0)), now) {
            asked += it
            if (it.noteId == 2L) QueuedCard(type = 1, dueEpochSeconds = now + 600) else newCard
        }

        assertEquals(2 to newCard, next)
        assertEquals("held cards and cards past the answer are not read", listOf(CardKey(2, 0), CardKey(3, 0)), asked)
    }

    @Test
    fun aSiblingOfAHeldCardIsADifferentCard() {
        val next = firstUnheldDue(listOf(CardKey(1, 0), CardKey(1, 1)), setOf(CardKey(1, 0)), now) { newCard }

        assertEquals(1, next?.first)
    }

    @Test
    fun thereIsNoNextCardWhenEveryDueOneIsHeld() {
        val queued = listOf(CardKey(1, 0), CardKey(2, 0))

        assertNull(firstUnheldDue(queued, setOf(CardKey(1, 0)), now) {
            QueuedCard(type = 1, dueEpochSeconds = now + 600)
        })
        assertNull(firstUnheldDue(emptyList(), emptySet(), now) { newCard })
    }

    private fun rating(schedule: QueuedCard = newCard) =
        HeldRatings(MemoryStorage()).rate(5, schedule = schedule)!!

    @Test
    fun aCardStillAmongTheDueRowsAwaitsItsRatingEvenWhenNotFirst() {
        val queued = listOf(CardKey(1, 0), CardKey(2, 0), CardKey(5, 0))

        assertTrue(awaitsRating(rating(), queued, now) { newCard })
    }

    @Test
    fun aCardThatLeftTheQueueDoesNotAwaitItsRating() {
        assertFalse(awaitsRating(rating(), listOf(CardKey(1, 0), CardKey(5, 1)), now) { newCard })
        assertFalse(awaitsRating(rating(), emptyList(), now) { newCard })
    }

    @Test
    fun aQueuedCardThatIsNotDueDoesNotAwaitItsRating() {
        val later = QueuedCard(type = 1, dueEpochSeconds = now + 600)

        assertFalse(awaitsRating(rating(later), listOf(CardKey(5, 0)), now) { later })
    }

    @Test
    fun aCardRescheduledSinceItWasServedIsNotRatedAgain() {
        val served = QueuedCard(type = 1, dueEpochSeconds = now - 100)
        // Answered Again elsewhere, or by a send whose reply was lost: due once more, but moved.
        val moved = QueuedCard(type = 1, dueEpochSeconds = now + 30)

        assertFalse(awaitsRating(rating(served), listOf(CardKey(5, 0)), now) { moved })
        assertFalse(awaitsRating(rating(newCard), listOf(CardKey(5, 0)), now) { served })
    }

    @Test
    fun aCardWhoseScheduleCannotBeReadIsJudgedByTheQueueAlone() {
        val unreadable = QueuedCard(type = null, dueEpochSeconds = null)

        assertTrue(awaitsRating(rating(unreadable), listOf(CardKey(5, 0)), now) { newCard })
        assertTrue(awaitsRating(rating(newCard), listOf(CardKey(5, 0)), now) { unreadable })
    }
}
