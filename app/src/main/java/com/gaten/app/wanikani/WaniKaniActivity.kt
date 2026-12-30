/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.wanikani

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.time.ZoneId

/** Study on the account, wherever it was done: in Gaten, on wanikani.com or in another app. */
data class WaniKaniActivitySummary(
    /** Subjects studied per local calendar day, `YYYY-MM-DD` to count, oldest day first. */
    val perDay: List<Pair<String, Int>>,
    /** The first local day a missing count means "nothing studied"; null when no day can say that. */
    val knownFrom: String?
)

/** What the account did on [date], the local calendar day (`YYYY-MM-DD`), wherever it was done. */
data class WaniKaniTodayStudy(
    val date: String,
    /** Distinct subjects reviewed, with the answers still waiting on this device to be sent. */
    val reviewed: Int,
    /** Lessons started. */
    val lessons: Int,
    /** Whether the assignments were just read from WaniKani; false when only the device's copy answered. */
    val synced: Boolean
)

/** One subject the account did a lesson or a review of at [at], epoch milliseconds. */
internal data class StudyEvent(val subjectId: Int, val at: Long)

/** What the store holds: the events, and when it started to be kept. */
internal data class StudyEvents(val since: Long, val events: Set<StudyEvent>)

/**
 * The review times seen in `GET /review_statistics`, kept because WaniKani does not keep them.
 *
 * WaniKani stores no review log. A statistic only carries when its subject was started (`created_at`)
 * and last reviewed (`data_updated_at`), and the latest moves on with the next review. Remembering each
 * one as it is seen stops a past day from emptying when its subjects are reviewed again.
 */
internal class WaniKaniActivityStore(private val file: File) {

    fun exists(): Boolean = file.isFile

    fun read(): StudyEvents? {
        val text = WaniKaniFiles.read(file) ?: return null
        return try {
            val root = JSONObject(text)
            val rows = root.getJSONArray("events")
            val events = LinkedHashSet<StudyEvent>(rows.length() * 2)
            for (index in 0 until rows.length()) {
                val row = rows.getJSONArray(index)
                events.add(StudyEvent(row.getInt(0), row.getLong(1)))
            }
            StudyEvents(root.getLong("since"), events)
        } catch (e: JSONException) {
            null
        }
    }

    /** Adds [seen] and drops what is older than [STUDY_ACTIVITY_KEEP_MS]; the first call starts the store. */
    fun add(seen: List<StudyEvent>, now: Long): Boolean = synchronized(WaniKaniFiles.lock) {
        val stored = read()
        if (stored != null && seen.isEmpty()) return true
        val rows = JSONArray()
        (stored?.events.orEmpty() + seen)
            .filter { it.at > now - STUDY_ACTIVITY_KEEP_MS }
            .forEach { rows.put(JSONArray().put(it.subjectId).put(it.at)) }
        val root = JSONObject().put("since", stored?.since ?: now).put("events", rows)
        WaniKaniFiles.write(file, root.toString())
    }
}

/**
 * Merges the three on-device records of study into subjects per local day: the reviews Gaten sent, the
 * review times seen in the statistics, and the dates an assignment keeps (lesson done, passed, burned).
 *
 * They overlap, so a subject counts once per day. An assignment's `updated_at` is not used: vacation
 * mode moves it without any study.
 */
internal fun studyActivity(
    ledger: List<LedgerEntry>,
    seen: StudyEvents?,
    assignments: Collection<StoredAssignment>,
    zone: ZoneId,
    now: Long
): WaniKaniActivitySummary {
    fun dayOf(at: Long) = Instant.ofEpochMilli(at).atZone(zone).toLocalDate().toString()

    val events = ledger.map { StudyEvent(it.subjectId, it.createdAt) } +
        seen?.events.orEmpty() +
        assignments.filter { !it.hidden }.flatMap { a ->
            listOf(a.startedAt, a.passedAt, a.burnedAt).map { StudyEvent(a.subjectId, it) }
        }
    val perDay = events
        .filter { it.at > now - STUDY_ACTIVITY_KEEP_MS && it.at <= now }
        .groupBy({ dayOf(it.at) }, { it.subjectId })
        .toSortedMap()
        .map { (day, subjects) -> day to subjects.distinct().size }
    return WaniKaniActivitySummary(perDay, seen?.let { dayOf(it.since) })
}

/**
 * Today's reviews and lessons apart, from the same on-device records as [studyActivity] plus the
 * [pending] answers WaniKani has not been sent yet. A subject reviewed twice counts once.
 */
internal fun todayStudy(
    ledger: List<LedgerEntry>,
    pending: List<PendingReview>,
    seen: StudyEvents?,
    assignments: Collection<StoredAssignment>,
    zone: ZoneId,
    now: Long,
    synced: Boolean
): WaniKaniTodayStudy {
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val start = today.atStartOfDay(zone).toInstant().toEpochMilli()
    val reviewed = HashSet<Int>()
    ledger.filter { it.createdAt >= start }.mapTo(reviewed) { it.subjectId }
    val (lessons, reviews) = pending.filter { it.completedAt >= start }.partition { it.lesson }
    reviews.mapTo(reviewed) { it.subjectId }
    seen?.events.orEmpty().filter { it.at >= start }.mapTo(reviewed) { it.subjectId }
    return WaniKaniTodayStudy(
        date = today.toString(),
        reviewed = reviewed.size,
        lessons = (assignments.filter { !it.hidden && it.startedAt >= start }.map { it.id } +
            lessons.map { it.assignmentId }).distinct().size,
        synced = synced
    )
}

/** Where one account's store lives: with its assignment copy, in the cache `disconnect` deletes. */
internal fun studyActivityFile(cache: File, token: String): File =
    File(WaniKaniFiles.accountDir(cache, token), "activity.json")

/** Longer than the sixty weeks the heatmap can page back through, so its oldest day is never cut. */
internal const val STUDY_ACTIVITY_KEEP_MS = 430L * 24 * 60 * 60 * 1000
