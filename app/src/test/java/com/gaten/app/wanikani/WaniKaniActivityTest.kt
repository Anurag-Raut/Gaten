/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.wanikani

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.time.Instant
import java.time.ZoneId

/** Study per day from the three on-device records: Gaten's own reviews, statistics and assignments. */
class WaniKaniActivityTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val utc = ZoneId.of("UTC")
    private val now = at("2026-12-20T12:00:00Z")

    private fun at(text: String) = Instant.parse(text).toEpochMilli()

    private fun review(subjectId: Int, at: String) =
        LedgerEntry(1, subjectId, subjectId, 1, 2, 0, 0, at(at))

    private fun assignment(subjectId: Int, started: String, passed: String? = null, hidden: Boolean = false) =
        StoredAssignment(
            id = subjectId, subjectId = subjectId, srsStage = 5, availableAt = 0, unlockedAt = at(started),
            startedAt = at(started), passedAt = passed?.let { at(it) } ?: 0, burnedAt = 0, hidden = hidden
        )

    @Test
    fun `study done outside Gaten counts, and a subject counts once per day`() {
        val activity = studyActivity(
            ledger = listOf(review(1, "2026-12-19T09:00:00Z"), review(1, "2026-12-19T18:00:00Z")),
            seen = StudyEvents(
                since = at("2026-12-18T08:00:00Z"),
                events = setOf(
                    StudyEvent(1, at("2026-12-19T18:00:01Z")),
                    StudyEvent(2, at("2026-12-19T20:00:00Z")),
                    StudyEvent(2, at("2026-12-20T10:00:00Z"))
                )
            ),
            assignments = listOf(
                assignment(3, started = "2026-12-01T10:00:00Z", passed = "2026-12-10T10:00:00Z"),
                assignment(4, started = "2026-12-02T10:00:00Z", hidden = true)
            ),
            zone = utc,
            now = now
        )
        assertEquals(
            listOf("2026-12-01" to 1, "2026-12-10" to 1, "2026-12-19" to 2, "2026-12-20" to 1),
            activity.perDay
        )
        assertEquals("2026-12-18", activity.knownFrom)
    }

    @Test
    fun `today keeps reviews and lessons apart, counts each subject once and starts at local midnight`() {
        fun pending(subjectId: Int, at: String) = PendingReview(subjectId, subjectId, 0, 0, at(at), 0)
        fun today(zone: String) = todayStudy(
            ledger = listOf(review(1, "2026-12-20T09:00:00Z"), review(5, "2026-12-19T23:00:00Z")),
            pending = listOf(pending(2, "2026-12-20T11:00:00Z")),
            seen = StudyEvents(
                since = at("2026-12-18T08:00:00Z"),
                events = setOf(StudyEvent(1, at("2026-12-20T09:00:01Z")), StudyEvent(3, at("2026-12-20T10:00:00Z")))
            ),
            assignments = listOf(
                assignment(6, started = "2026-12-20T08:00:00Z"),
                assignment(7, started = "2026-12-19T23:30:00Z"),
                assignment(8, started = "2026-12-20T08:00:00Z", hidden = true)
            ),
            zone = ZoneId.of(zone),
            now = now,
            synced = true
        )

        assertEquals(WaniKaniTodayStudy("2026-12-20", reviewed = 3, lessons = 1, synced = true), today("UTC"))
        // In Tokyo 23:00 and 23:30 UTC on the 19th are already the 20th.
        assertEquals(WaniKaniTodayStudy("2026-12-20", reviewed = 4, lessons = 2, synced = true), today("Asia/Tokyo"))
    }

    @Test
    fun `days are local calendar days, and nothing seen yet knows no empty day`() {
        // 23:30 UTC on the 1st is already the 2nd in Tokyo.
        val ledger = listOf(review(1, "2026-12-01T09:00:00Z"), review(2, "2026-12-01T23:30:00Z"))
        fun days(zone: String) = studyActivity(ledger, null, emptyList(), ZoneId.of(zone), now)

        assertEquals(listOf("2026-12-01" to 2), days("UTC").perDay)
        assertEquals(listOf("2026-12-01" to 1, "2026-12-02" to 1), days("Asia/Tokyo").perDay)
        assertNull(days("UTC").knownFrom)
    }

    @Test
    fun `the store keeps earlier events and its start, and drops what the heatmap cannot show`() {
        val store = WaniKaniActivityStore(File(folder.root, "activity.json"))
        val first = StudyEvent(1, now)
        store.add(listOf(first, StudyEvent(2, now - STUDY_ACTIVITY_KEEP_MS)), now)
        val later = now + 86_400_000L
        store.add(listOf(StudyEvent(1, later)), later)

        assertEquals(StudyEvents(now, setOf(first, StudyEvent(1, later))), store.read())
    }
}
