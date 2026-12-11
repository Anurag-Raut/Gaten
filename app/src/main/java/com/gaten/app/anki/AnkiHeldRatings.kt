/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.anki

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * Ratings the reader has given that AnkiDroid has not been told about yet.
 *
 * AnkiDroid's provider can answer a card but can neither undo nor reschedule one, so the only rating
 * that can be taken back is one that was never sent. Gaten therefore holds the latest ratings here,
 * on disk, and sends them oldest first later; undo discards the newest.
 *
 * Nothing in this file touches Android, so all of it is unit tested.
 */

/** How many ratings stay held, and so how many the reader can step back through. */
internal const val MAX_HELD = 8

/** How many ratings stay held when the session has to send mid-way, so one can still be undone. */
private const val KEPT_FOR_UNDO = 1

/** Anki's first button. */
private const val AGAIN_EASE = 1

/** What names a card to AnkiDroid's provider. */
internal data class CardKey(val noteId: Long, val ord: Int)

/**
 * One rating waiting to be sent.
 *
 * [seq] only ever grows, across process restarts too, so a screen can tell which of its ratings have
 * left the buffer. [buttonLabels] and [mediaFiles] are what the queue read said about the card, kept
 * to show it again on undo. [schedule] is the card's type and due value when it was served: a card
 * whose values have moved since has been scheduled by someone, and must not be rated a second time.
 */
internal data class HeldRating(
    val seq: Long,
    val deckId: Long,
    val noteId: Long,
    val ord: Int,
    val ease: Int,
    val timeTakenMs: Long,
    val buttonLabels: List<String>,
    val mediaFiles: List<String>,
    val schedule: QueuedCard
) {
    val key: CardKey get() = CardKey(noteId, ord)
}

/** Where the buffer is kept between processes. */
internal interface HeldRatingStorage {
    /** The text last written, or null when there is none. */
    fun read(): String?

    /** Replaces the text; throws rather than leaving it half written. */
    fun write(text: String)
}

/** The buffer's file, replaced whole by renaming a synced temporary file over it. */
internal class FileHeldRatingStorage(private val file: File) : HeldRatingStorage {
    override fun read(): String? = if (file.exists()) file.readText() else null

    override fun write(text: String) {
        val temporary = File(file.path + ".tmp")
        FileOutputStream(temporary).use { out ->
            out.write(text.toByteArray())
            out.fd.sync()
        }
        if (!temporary.renameTo(file)) throw IOException("Could not replace ${file.name}")
    }
}

/**
 * The held ratings, oldest first, written through to [storage] on every change.
 *
 * Not synchronized: [AnkiReview] serialises every call.
 */
internal class HeldRatings(private val storage: HeldRatingStorage) {

    private val held = ArrayList<HeldRating>()
    private var lastSeq = 0L

    init {
        decode(storage.read())
    }

    val size: Int get() = held.size
    val isEmpty: Boolean get() = held.isEmpty()
    val oldest: HeldRating? get() = held.firstOrNull()
    val newest: HeldRating? get() = held.lastOrNull()
    val entries: List<HeldRating> get() = held.toList()

    /** Every rating up to and including this [HeldRating.seq] has left the buffer. */
    val flushedThrough: Long get() = held.firstOrNull()?.let { it.seq - 1 } ?: lastSeq

    /** Whether any held rating was given in a deck other than [deckId]. */
    fun holdsOtherDeck(deckId: Long): Boolean = held.any { it.deckId != deckId }

    fun keys(): Set<CardKey> = held.mapTo(HashSet()) { it.key }

    /**
     * Holds one rating and returns it, or null when that card is already held: a card is never
     * waiting to be sent twice. Throws, holding nothing, when it cannot be written down.
     */
    fun push(
        deckId: Long,
        noteId: Long,
        ord: Int,
        ease: Int,
        timeTakenMs: Long,
        buttonLabels: List<String>,
        mediaFiles: List<String>,
        schedule: QueuedCard
    ): HeldRating? {
        if (held.any { it.noteId == noteId && it.ord == ord }) return null
        val rating = HeldRating(
            seq = lastSeq + 1,
            deckId = deckId,
            noteId = noteId,
            ord = ord,
            ease = ease,
            timeTakenMs = timeTakenMs,
            buttonLabels = buttonLabels,
            mediaFiles = mediaFiles,
            schedule = schedule
        )
        storage.write(encode(held + rating, rating.seq))
        held += rating
        lastSeq = rating.seq
        return rating
    }

    /**
     * Takes the newest rating back, or null when there is none. Throws, keeping it, when that cannot
     * be written down: an undone rating must not come back after a restart and be sent.
     */
    fun popNewest(): HeldRating? {
        val newest = held.lastOrNull() ?: return null
        storage.write(encode(held.dropLast(1), lastSeq))
        held.removeAt(held.lastIndex)
        return newest
    }

    /**
     * Forgets the oldest rating, which has been dealt with. It leaves memory even when the write
     * fails, so this process never sends it again.
     */
    fun removeOldest() {
        if (held.isEmpty()) return
        held.removeAt(0)
        storage.write(encode(held, lastSeq))
    }

    /**
     * Forgets every rating of [noteId]'s cards, for a note that has been deleted. They leave memory
     * even when the write fails, as in [removeOldest].
     */
    fun removeNote(noteId: Long) {
        if (!held.removeAll { it.noteId == noteId }) return
        storage.write(encode(held, lastSeq))
    }

    private fun encode(ratings: List<HeldRating>, seq: Long): String = JSONObject()
        .put("lastSeq", seq)
        .put(
            "ratings",
            JSONArray().apply {
                ratings.forEach { rating ->
                    put(
                        JSONObject()
                            .put("seq", rating.seq)
                            .put("deckId", rating.deckId)
                            .put("noteId", rating.noteId)
                            .put("ord", rating.ord)
                            .put("ease", rating.ease)
                            .put("timeTakenMs", rating.timeTakenMs)
                            .put("buttonLabels", JSONArray(rating.buttonLabels))
                            .put("mediaFiles", JSONArray(rating.mediaFiles))
                            .put("type", rating.schedule.type)
                            .put("due", rating.schedule.dueEpochSeconds)
                    )
                }
            }
        )
        .toString()

    private fun decode(text: String?) {
        if (text.isNullOrBlank()) return
        try {
            val root = JSONObject(text)
            val ratings = root.getJSONArray("ratings")
            for (index in 0 until ratings.length()) {
                val json = ratings.getJSONObject(index)
                held += HeldRating(
                    seq = json.getLong("seq"),
                    deckId = json.getLong("deckId"),
                    noteId = json.getLong("noteId"),
                    ord = json.getInt("ord"),
                    ease = json.getInt("ease"),
                    timeTakenMs = json.getLong("timeTakenMs"),
                    buttonLabels = jsonStrings(json.optJSONArray("buttonLabels")?.toString()),
                    mediaFiles = jsonStrings(json.optJSONArray("mediaFiles")?.toString()),
                    schedule = QueuedCard(
                        type = if (json.has("type")) json.getInt("type") else null,
                        dueEpochSeconds = if (json.has("due")) json.getLong("due") else null
                    )
                )
            }
            lastSeq = maxOf(root.getLong("lastSeq"), held.maxOfOrNull { it.seq } ?: 0L)
        } catch (e: JSONException) {
            // Writes are atomic, so this is a damaged file: what did parse is still sent.
            lastSeq = held.maxOfOrNull { it.seq } ?: 0L
        }
    }
}

/** What became of one held rating when it was its turn to be sent. */
internal enum class SendOutcome {
    /** AnkiDroid acknowledged it. */
    SENT,

    /** AnkiDroid knows no such card. */
    NOT_FOUND,

    /** The card is no longer waiting for this rating, so nothing was sent. */
    NOT_QUEUED
}

/**
 * Sends held ratings oldest first until [keep] remain. Every outcome is final and drops the rating.
 * [send] throwing stops the flush with that rating and every later one still held, in order, for the
 * next attempt.
 */
internal fun flushHeld(
    held: HeldRatings,
    keep: Int = 0,
    send: (HeldRating) -> SendOutcome
) {
    while (held.size > keep) {
        val rating = held.oldest ?: return
        send(rating)
        held.removeOldest()
    }
}

/**
 * Whether sending [rating] is expected to bring its card straight back: only Again does, whatever the
 * card. Hard or Good on a learning step may make it due later today, but not at once, so those stay
 * undoable.
 */
internal fun bringsCardBackToday(rating: HeldRating): Boolean = rating.ease == AGAIN_EASE

/**
 * The next card to rate, as [read] finds one among the cards not in [HeldRatings.keys].
 *
 * Ratings are sent, all but the newest, when more than [MAX_HELD] have piled up and when [read] finds
 * nothing, after which it reads again. The newest is still held then, so it can still be undone, and
 * its card is still skipped. When that read finds nothing either, no card is due: a newest rating of
 * Again ([bringsCardBackToday]) is sent too, giving up its undo so the card can come back as
 * AnkiDroid would serve it. Only after all that is [read] asked to learn ahead, so a card due now
 * always comes before one served early. Null means the deck has nothing else to rate. [send] sends
 * the oldest ratings until its argument remain.
 */
internal fun <T> nextToRate(
    held: HeldRatings,
    send: (keep: Int) -> Unit,
    read: (held: Set<CardKey>, learnAhead: Boolean) -> T?
): T? {
    if (held.size > MAX_HELD) send(KEPT_FOR_UNDO)
    read(held.keys(), false)?.let { return it }
    if (held.size > KEPT_FOR_UNDO) {
        send(KEPT_FOR_UNDO)
        read(held.keys(), false)?.let { return it }
    }
    if (held.newest?.let(::bringsCardBackToday) == true) {
        send(0)
        read(held.keys(), false)?.let { return it }
    }
    return read(held.keys(), true)
}

/**
 * The unheld card of [queued] to rate, with its schedule, or null when there is none: the first one
 * due now, or, with [learnAhead], the earliest one the learn-ahead limit reaches.
 */
internal fun nextUnheld(
    queued: List<CardKey>,
    held: Set<CardKey>,
    nowSeconds: Long,
    learnAhead: Boolean,
    schedule: (CardKey) -> QueuedCard
): Pair<Int, QueuedCard>? {
    if (!learnAhead) return firstUnheldDue(queued, held, nowSeconds, schedule)
    return queued.withIndex()
        .filter { it.value !in held }
        .map { it.index to schedule(it.value) }
        .filter { (_, card) -> withinLearnAhead(card.type, card.dueEpochSeconds, nowSeconds) }
        .minByOrNull { (_, card) -> card.dueEpochSeconds!! }
}

/**
 * The first of the [queued] cards that is due and whose rating is not already held, with its
 * schedule, or null when there is none. [schedule] is only asked about unheld cards, and only as far
 * as the one returned, because each question is a provider round-trip.
 */
private fun firstUnheldDue(
    queued: List<CardKey>,
    held: Set<CardKey>,
    nowSeconds: Long,
    schedule: (CardKey) -> QueuedCard
): Pair<Int, QueuedCard>? {
    queued.forEachIndexed { index, key ->
        if (key in held) return@forEachIndexed
        val card = schedule(key)
        if (dueNow(card.type, card.dueEpochSeconds, nowSeconds)) return index to card
    }
    return null
}

/**
 * Whether [rating]'s card is still waiting for it: among the [queued] cards, due now or within the
 * learn-ahead limit it may have been served under, and scheduled as it was then. Anything else means
 * it was answered elsewhere, deleted, buried or moved.
 */
internal fun awaitsRating(
    rating: HeldRating,
    queued: List<CardKey>,
    nowSeconds: Long,
    schedule: (CardKey) -> QueuedCard
): Boolean {
    if (rating.key !in queued) return false
    val current = schedule(rating.key)
    val due = dueNow(current.type, current.dueEpochSeconds, nowSeconds) ||
        withinLearnAhead(current.type, current.dueEpochSeconds, nowSeconds)
    return due && sameSchedule(rating.schedule, current)
}

/** Whether two readings of a card agree. A value either reading could not get settles nothing. */
private fun sameSchedule(served: QueuedCard, current: QueuedCard): Boolean =
    (served.type == null || current.type == null || served.type == current.type) &&
        (served.dueEpochSeconds == null || current.dueEpochSeconds == null ||
            served.dueEpochSeconds == current.dueEpochSeconds)
