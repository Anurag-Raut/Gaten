/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.wanikani

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.security.MessageDigest
import java.time.Instant

/**
 * The stats read's decisions, against WaniKani's documented payloads: one run of the account's
 * requests, the counts taken from `total_count` of the filtered scope, the recall section summed over
 * the pages of `GET /review_statistics` it is allowed to follow, a snapshot cached for five minutes, a
 * run that fails keeping the last complete snapshot, a rejected token dropping it, and a `304` leaving
 * a cached part in place.
 *
 * The API is stood in for rather than aimed at a server, so these run on a plain JVM with no socket
 * and no token anywhere near a real account.
 */
class WaniKaniStatsTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val dir by lazy { File(folder.root, "wanikani") }

    /** What the client is told the time is; a test moves it past the cache's five minutes. */
    private var now = 1_000_000L

    private fun stats(
        api: WaniKaniApi,
        credentials: WaniKaniCredentials = StatsCredentials(TOKEN)
    ) = WaniKaniStats(dir, credentials, api, { now })

    @Test
    fun `one run asks for the account, the summary, the SRS counts, the history and the recall pages`() =
        runBlocking {
            val api = StatsApi()
            val result = stats(api).read()

            assertEquals(
                listOf(
                    "user",
                    "summary",
                    "assignments?srs_stages=0&hidden=false",
                    "assignments?srs_stages=1,2,3,4&hidden=false",
                    "assignments?srs_stages=5,6&hidden=false",
                    "assignments?srs_stages=7&hidden=false",
                    "assignments?srs_stages=8&hidden=false",
                    "assignments?srs_stages=9&hidden=false",
                    // The level history, then the recall pages, then — for the one leech the default
                    // records contain — its assignment's stage and its name: one request each, not
                    // one per subject.
                    "level_progressions",
                    "review_statistics?hidden=false",
                    "assignments?subject_ids=11&hidden=false",
                    "subjects?ids=11"
                ),
                api.requests
            )

            val available = result as WaniKaniStatsResult.Available
            assertFalse(available.cached)
            assertFalse(available.stale)
            val snapshot = available.snapshot
            assertEquals("reader", snapshot.username)
            assertEquals(12, snapshot.level)
            assertEquals(60, snapshot.maxLevelGranted)
            assertEquals("recurring", snapshot.subscriptionType)

            // The summary's first bucket is "available now"; its buckets are the next 24 hours.
            assertEquals(3, snapshot.dueNow)
            assertEquals(25, snapshot.forecast.size)
            assertEquals(3, snapshot.forecast.first().count)
            assertEquals(Instant.parse(NEXT_REVIEWS_AT).toEpochMilli(), snapshot.nextReviewAt)

            // One entry per bucket, in WaniKani's own names, counted from `total_count`.
            assertEquals(STAGE_BUCKETS.map { it.key }, snapshot.stages.map { it.key })
            assertEquals(
                listOf("Not started", "Apprentice", "Guru", "Master", "Enlightened", "Burned"),
                snapshot.stages.map { it.label }
            )
            assertEquals(listOf(0, 40, 20, 7, 5, 200), snapshot.stages.map { it.count })
            assertEquals(now, snapshot.fetchedAt)
        }

    @Test
    fun `the level history carries every attempt with its own id and timestamps`() = runBlocking {
        val api = StatsApi()
        val snapshot = (stats(api).read() as WaniKaniStatsResult.Available).snapshot

        // Three rows: level 1 passed, level 2 abandoned by a reset, and the level the reset put the
        // reader back on — two attempts at one level, told apart by their ids, with the abandoned one
        // kept rather than dropped.
        assertEquals(
            listOf(
                WaniKaniLevelProgression(
                    id = 100,
                    level = 1,
                    startedAt = Instant.parse("2017-09-05T23:41:28.980679Z").toEpochMilli(),
                    passedAt = Instant.parse("2017-09-07T17:14:14.491889Z").toEpochMilli(),
                    abandonedAt = null
                ),
                WaniKaniLevelProgression(
                    id = 101,
                    level = 2,
                    startedAt = Instant.parse("2017-09-07T18:00:00.000000Z").toEpochMilli(),
                    passedAt = null,
                    abandonedAt = Instant.parse("2017-09-20T08:00:00.000000Z").toEpochMilli()
                ),
                // A row whose timestamps are all null, which is the level the reader is on now.
                WaniKaniLevelProgression(id = 102, level = 2, startedAt = null, passedAt = null, abandonedAt = null)
            ),
            snapshot.levelHistory
        )
    }

    @Test
    fun `an account with no level progressions has an empty history rather than a missing one`() =
        runBlocking {
            val api = StatsApi()
            api.levelRecords = emptyList()
            val snapshot = (stats(api).read() as WaniKaniStatsResult.Available).snapshot

            assertEquals(emptyList<WaniKaniLevelProgression>(), snapshot.levelHistory)
            assertEquals(12, snapshot.level)
        }

    @Test
    fun `a level history read that fails leaves the section null and the rest of the snapshot alone`() =
        runBlocking {
            val api = StatsApi()
            api.failOn = "level_progressions"
            val available = stats(api).read() as WaniKaniStatsResult.Available

            // The sections the dashboard cannot do without are there, and so is the recall section:
            // the history is the only part missing.
            assertNull(available.snapshot.levelHistory)
            assertNotNull(available.snapshot.recall)
            assertEquals(12, available.snapshot.level)
            assertEquals(listOf(0, 40, 20, 7, 5, 200), available.snapshot.stages.map { it.count })

            // A failed section is not remembered as a failure: the next fresh read asks again.
            api.failOn = null
            now += WaniKaniStats.STATS_TTL_MS + 1
            val next = stats(api).read() as WaniKaniStatsResult.Available
            assertNotNull(next.snapshot.levelHistory)
        }

    @Test
    fun `a history page cap reached with another page offered is null rather than a short history`() =
        runBlocking {
            val api = StatsApi()
            api.levelPages = WaniKaniStats.LEVEL_MAX_PAGES + 1
            val snapshot = (stats(api).read() as WaniKaniStatsResult.Available).snapshot

            val pages = api.requests.filter { it.startsWith("level_progressions") }
            assertEquals(WaniKaniStats.LEVEL_MAX_PAGES, pages.size)
            // Five pages of rows arrived and a sixth was offered: a history over five of them would
            // read as the account's whole history, so there is no history instead.
            assertNull(snapshot.levelHistory)
            assertNotNull(snapshot.recall)
        }

    @Test
    fun `a level history that is not the collection is null rather than empty`() = runBlocking {
        val api = StatsApi()
        api.levelBody = """{"object":"collection","url":"https://api.wanikani.com/v2/level_progressions"}"""
        val snapshot = (stats(api).read() as WaniKaniStatsResult.Available).snapshot

        // An empty list is an account with no progressions; a body with no rows at all is an answer
        // this client cannot read, and the two must not look the same to a dashboard.
        assertNull(snapshot.levelHistory)
    }

    @Test
    fun `a body that does not say how it is paged is null, not a collection that ended`() = runBlocking {
        // A collection with no `pages` object at all. Reading that as "the last page" would publish
        // the pages that happened to arrive as the account's overall accuracy.
        val paged = StatsApi()
        paged.reviewBody = """{"object":"collection","url":"https://api.wanikani.com/v2/review_statistics",
            "total_count":4,"data":[${defaultReviewRecords().joinToString(",")}]}"""
        assertNull(freshSnapshot(paged).recall)

        // A `pages` object with no `next_url`: the collection does not say whether it ended either.
        val unfinished = StatsApi()
        unfinished.reviewBody = """{"object":"collection","url":"https://api.wanikani.com/v2/review_statistics",
            "pages":{"per_page":500,"previous_url":null},"total_count":4,
            "data":[${defaultReviewRecords().joinToString(",")}]}"""
        assertNull(freshSnapshot(unfinished).recall)

        // A `next_url` that is not this endpoint's next page: refused rather than followed, which is
        // the same answer — a read this client cannot finish.
        val elsewhere = StatsApi()
        elsewhere.reviewBody = """{"object":"collection","url":"https://api.wanikani.com/v2/review_statistics",
            "pages":{"per_page":500,"next_url":"https://api.wanikani.com/v2/subjects?page_after_id=2",
            "previous_url":null},"total_count":4,"data":[${defaultReviewRecords().joinToString(",")}]}"""
        assertNull(freshSnapshot(elsewhere).recall)

        // And the level history read is held to the same rule, with the rest of the snapshot intact.
        val history = StatsApi()
        history.levelBody = """{"object":"collection","url":"https://api.wanikani.com/v2/level_progressions",
            "pages":{"per_page":500,"previous_url":null},"total_count":3,
            "data":[${defaultLevelRecords().joinToString(",")}]}"""
        val snapshot = freshSnapshot(history)
        assertNull(snapshot.levelHistory)
        assertNotNull(snapshot.recall)
        assertEquals(12, snapshot.level)
    }

    @Test
    fun `a row this client cannot read makes the history null rather than a guess`() = runBlocking {
        // A non-null `abandoned_at` that is not a timestamp: read as "not yet", it would draw an
        // abandoned attempt as the live run of its level.
        val abandoned = StatsApi()
        abandoned.levelRecords = listOf(
            levelProgression(
                id = 101,
                level = 2,
                startedAt = "2017-09-07T18:00:00.000000Z",
                passedAt = null,
                abandonedAt = "yesterday"
            )
        )
        assertNull(freshSnapshot(abandoned).levelHistory)

        // A non-null `passed_at` that is not a timestamp, which would make a finished level look
        // unfinished — the same mistake from the other side.
        val passed = StatsApi()
        passed.levelRecords = listOf(
            levelProgression(
                id = 100,
                level = 1,
                startedAt = "2017-09-05T23:41:28.980679Z",
                passedAt = "2017-13-45T99:00:00Z",
                abandonedAt = null
            )
        )
        assertNull(freshSnapshot(passed).levelHistory)

        // An id WaniKani does not give a progression, and a level outside its own 1-to-60 range.
        val unidentified = StatsApi()
        unidentified.levelRecords = listOf(
            levelProgression(id = 0, level = 1, startedAt = null, passedAt = null, abandonedAt = null)
        )
        assertNull(freshSnapshot(unidentified).levelHistory)

        val outOfRange = StatsApi()
        outOfRange.levelRecords = listOf(
            levelProgression(id = 100, level = 61, startedAt = null, passedAt = null, abandonedAt = null)
        )
        assertNull(freshSnapshot(outOfRange).levelHistory)

        // A timestamp field the API always sends, left out altogether: a record Gaten cannot read.
        val missing = StatsApi()
        missing.levelRecords = listOf(
            levelProgression(id = 100, level = 1, startedAt = null, passedAt = null, abandonedAt = null)
                .replace("\"passed_at\": null,", "")
        )
        assertNull(freshSnapshot(missing).levelHistory)

        // None of it touches the sections the dashboard cannot do without.
        val api = StatsApi()
        api.levelRecords = listOf(
            levelProgression(id = 100, level = 1, startedAt = null, passedAt = "yesterday", abandonedAt = null)
        )
        val snapshot = freshSnapshot(api)
        assertNull(snapshot.levelHistory)
        assertNotNull(snapshot.recall)
        assertEquals(listOf(0, 40, 20, 7, 5, 200), snapshot.stages.map { it.count })
    }

    /**
     * A read the cache cannot answer: the clock is moved past its five minutes first, so a test that
     * reads several fixtures in a row really asks for each of them.
     */
    private suspend fun freshSnapshot(api: WaniKaniApi): WaniKaniStatsSnapshot {
        now += WaniKaniStats.STATS_TTL_MS + 1
        // The local copy of the review statistics is what a delta would be merged into; a fixture that
        // is a different account's whole answer must not be.
        File(dir, "review-statistics").deleteRecursively()
        return (stats(api).read() as WaniKaniStatsResult.Available).snapshot
    }

    @Test
    fun `a snapshot younger than five minutes is answered without a request`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        val first = client.read() as WaniKaniStatsResult.Available

        now += WaniKaniStats.STATS_TTL_MS - 1
        val second = client.read() as WaniKaniStatsResult.Available

        // Eight account reads, one level history and one recall page, plus the worst three's
        // characters: one run, and no second one for the cached read.
        assertEquals(12, api.requests.size)
        assertTrue(second.cached)
        assertFalse(second.stale)
        assertEquals(first.snapshot.fetchedAt, second.snapshot.fetchedAt)
    }

    @Test
    fun `an aged snapshot is read again, and a repeated read after a refresh coalesces`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        client.read()

        now += WaniKaniStats.STATS_TTL_MS + 1
        val refreshed = client.refresh() as WaniKaniStatsResult.Available
        assertEquals(24, api.requests.size)
        assertFalse(refreshed.cached)
        assertEquals(now, refreshed.snapshot.fetchedAt)

        // A second tap straight after the first run answers from it instead of spending another.
        val again = client.refresh() as WaniKaniStatsResult.Available
        assertEquals(24, api.requests.size)
        assertTrue(again.cached)
        assertEquals(now, again.snapshot.fetchedAt)
    }

    @Test
    fun `a mutation the cache cannot know about is what the next read asks again for`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        client.read()
        assertEquals(12, api.requests.size)

        // A review WaniKani accepted a moment after the snapshot was read: the cached one predates it.
        client.markDirty(fingerprint(TOKEN))
        val after = client.read() as WaniKaniStatsResult.Available

        assertEquals(24, api.requests.size)
        assertFalse(after.cached)
        assertEquals(now, after.snapshot.fetchedAt)

        // The run that answered was read after the mutation, so the cache is worth having again: the
        // read that follows, with nothing new behind it, is answered from it rather than by asking.
        val cachedAgain = client.read() as WaniKaniStatsResult.Available
        assertEquals(24, api.requests.size)
        assertTrue(cachedAgain.cached)
    }

    @Test
    fun `a refresh coalesces with the run before it, until a mutation says the snapshot is old`() =
        runBlocking {
            val api = StatsApi()
            val client = stats(api)
            client.read()
            now += WaniKaniStats.STATS_TTL_MS + 1
            client.refresh()
            assertEquals(24, api.requests.size)

            client.refresh()
            assertEquals(24, api.requests.size)

            // A lesson started in between is exactly what the coalesced answer would be missing.
            client.markDirty(fingerprint(TOKEN))
            val refreshed = client.refresh() as WaniKaniStatsResult.Available
            assertEquals(36, api.requests.size)
            assertFalse(refreshed.cached)
        }

    @Test
    fun `a mutation does not spend a request WaniKani asked us to wait for`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        val first = client.read() as WaniKaniStatsResult.Available

        // WaniKani limits the read, and a review accepted in the meantime changes nothing about the
        // wait: the cached numbers answer, with the failure and the wait beside them, and no request
        // is spent inside it - the invalidation is held, not acted on.
        now += WaniKaniStats.STATS_TTL_MS + 1
        api.limited = true
        client.read()
        val requests = api.requests.size
        client.markDirty(fingerprint(TOKEN))
        val limited = client.read() as WaniKaniStatsResult.Available

        assertEquals(requests, api.requests.size)
        assertTrue(limited.cached)
        assertTrue(limited.stale)
        assertEquals(WaniKaniFailure.RATE_LIMITED, limited.failure)
        assertEquals(first.snapshot, limited.snapshot)
    }

    @Test
    fun `a mutation that lands while a run is in flight keeps the cache invalid`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        // The snapshot this run saves was read before the mutation, so it cannot answer for it.
        api.onFirstRequest = { client.markDirty(fingerprint(TOKEN)) }
        assertFalse((client.read() as WaniKaniStatsResult.Available).cached)

        val requests = api.requests.size
        client.read()

        assertEquals(requests * 2, api.requests.size)
    }

    @Test
    fun `a mutation for one account is not settled by another account's read`() = runBlocking {
        val api = StatsApi()
        val credentials = StatsCredentials(TOKEN)
        val client = stats(api, credentials)
        client.read()
        assertEquals(12, api.requests.size)

        // A review WaniKani accepted for the first account, and the reader then connects a second:
        // the second account's first read is a run of its own, and it is not the first account's
        // mutation that it is read after.
        client.markDirty(fingerprint(TOKEN))
        credentials.token = OTHER_TOKEN
        client.read()
        val requests = api.requests.size
        assertTrue(requests > 11)

        // Back on the first account, within the five minutes a snapshot is normally kept: its cached
        // numbers still predate its own mutation, so this read has to ask again.
        credentials.token = TOKEN
        val before = api.requests.size
        val back = client.read() as WaniKaniStatsResult.Available

        assertFalse(back.cached)
        assertEquals(before + 12, api.requests.size)
    }

    @Test
    fun `a mutation for one account made during another account's read is not consumed by it`() =
        runBlocking {
            val api = StatsApi()
            val credentials = StatsCredentials(TOKEN)
            val client = stats(api, credentials)
            client.read()

            // The reader has moved to the second account, and the first account's review is accepted
            // while the second account's first read is in flight.
            credentials.token = OTHER_TOKEN
            api.onFirstRequest = { client.markDirty(fingerprint(TOKEN)) }
            client.read()

            credentials.token = TOKEN
            val back = client.read() as WaniKaniStatsResult.Available

            assertFalse(back.cached)
        }

    @Test
    fun `a snapshot that could not be saved leaves the cache invalid`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        client.read()
        assertEquals(12, api.requests.size)

        // A stats directory that will not take a write. The run's own snapshot stays in memory only,
        // so the older file must not be served as if it were the one that run read.
        val statsDir = File(dir, "stats")
        assumeTrue("this filesystem will not make the stats directory read-only", statsDir.setWritable(false))
        try {
            client.markDirty(fingerprint(TOKEN))
            val unsaved = client.read() as WaniKaniStatsResult.Available
            assertEquals(WaniKaniFailure.STORAGE, unsaved.cacheFailure)
            assertEquals(24, api.requests.size)

            // The mutation is still outstanding: the next read asks WaniKani rather than answering
            // from the snapshot that was never written.
            client.read()
            assertEquals(36, api.requests.size)
        } finally {
            statsDir.setWritable(true)
        }
    }

    @Test
    fun `a run that fails keeps the last complete snapshot and says why`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        val first = client.read() as WaniKaniStatsResult.Available

        // The summary fails on the next run: the account's numbers are not half-updated.
        now += WaniKaniStats.STATS_TTL_MS + 1
        api.failOn = "summary"
        val second = client.read() as WaniKaniStatsResult.Available

        assertEquals(first.snapshot, second.snapshot)
        assertTrue(second.cached)
        assertTrue(second.stale)
        assertEquals(WaniKaniFailure.OFFLINE, second.failure)

        // A second failing run changes nothing either: the file still holds the complete snapshot.
        val third = client.read() as WaniKaniStatsResult.Available
        assertEquals(first.snapshot, third.snapshot)
        assertTrue(third.cached)
        assertTrue(third.stale)

        // And once WaniKani answers again, the read is a fresh one - the earlier failure left no
        // half-written snapshot behind for it to serve.
        api.failOn = null
        val fourth = client.read() as WaniKaniStatsResult.Available
        assertFalse(fourth.cached)
        assertEquals(now, fourth.snapshot.fetchedAt)
    }

    @Test
    fun `a first run that fails with nothing cached is an unreachable answer`() = runBlocking {
        val api = StatsApi()
        api.failOn = "assignments?srs_stages=5,6&hidden=false"
        val result = stats(api).read()

        assertEquals(WaniKaniStatsResult.Unreachable(WaniKaniFailure.OFFLINE), result)
    }

    @Test
    fun `a rejected token drops the snapshot with it`() = runBlocking {
        val api = StatsApi()
        val credentials = StatsCredentials(TOKEN)
        val client = stats(api, credentials)
        client.read()
        assertTrue(File(dir, "stats").listFiles()!!.isNotEmpty())

        now += WaniKaniStats.STATS_TTL_MS + 1
        api.reject = true
        assertEquals(WaniKaniStatsResult.AuthRejected, client.read())
        assertTrue(File(dir, "stats").listFiles().isNullOrEmpty())
    }

    @Test
    fun `no token is its own answer, with no request`() = runBlocking {
        val api = StatsApi()
        val result = stats(api, StatsCredentials(null)).read()

        assertEquals(WaniKaniStatsResult.NeedsToken, result)
        assertTrue(api.requests.isEmpty())
    }

    @Test
    fun `a 304 leaves the cached part of the snapshot standing`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        val first = client.read() as WaniKaniStatsResult.Available

        // The summary has not changed since the last read: 304, so its buckets are reused, and the
        // conditional request is what the cached ETag made possible.
        now += WaniKaniStats.STATS_TTL_MS + 1
        api.unchangedOn = "summary"
        val second = client.read() as WaniKaniStatsResult.Available

        assertEquals(first.snapshot.forecast, second.snapshot.forecast)
        assertEquals(first.snapshot.dueNow, second.snapshot.dueNow)
        assertEquals(now, second.snapshot.fetchedAt)
        assertEquals(listOf(first.snapshot.nextReviewAt), listOf(second.snapshot.nextReviewAt))
        assertEquals("summary|etag-1", api.conditional["summary"])
    }

    @Test
    fun `a cached snapshot from before the new sections still answers, with them null`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        client.read()

        // Rewrite the file the way a client that had neither section would have left it: no level
        // history, and a recall section with no completeness marker — the shape of a file whose totals
        // were summed over the pages a shorter read allowed, which are not the account's overall ones.
        val file = statsFile(TOKEN)
        val root = JSONObject(file.readText())
        root.remove("levelHistory")
        root.getJSONObject("recall").remove("complete")
        root.getJSONObject("recall").remove("bySubject")
        file.writeText(root.toString())

        // The snapshot still answers, and the parts it does have are untouched: an old file is not a
        // reason to show the reader nothing.
        val cached = client.read() as WaniKaniStatsResult.Available
        assertTrue(cached.cached)
        assertFalse(cached.stale)
        assertEquals("reader", cached.snapshot.username)
        assertEquals(12, cached.snapshot.level)
        assertEquals(25, cached.snapshot.forecast.size)
        assertEquals(listOf(0, 40, 20, 7, 5, 200), cached.snapshot.stages.map { it.count })
        assertEquals(now, cached.snapshot.fetchedAt)

        // The two sections the file cannot vouch for are null rather than guessed — a truncated sum
        // must never be shown as the account's overall accuracy.
        assertNull(cached.snapshot.recall)
        assertNull(cached.snapshot.levelHistory)

        // And the next fresh read fills both in, marker and all.
        now += WaniKaniStats.STATS_TTL_MS + 1
        val fresh = client.read() as WaniKaniStatsResult.Available
        assertFalse(fresh.cached)
        assertEquals(WaniKaniRecallSide(correct = 12, total = 23), fresh.snapshot.recall!!.reading)
        assertEquals(RECALL_TYPES.map { it.key }, fresh.snapshot.recall!!.bySubject!!.map { it.key })
        assertNotNull(fresh.snapshot.levelHistory)

        // Which means the rewritten file's sections survive a round trip through the cache too: the
        // whole snapshot comes back off disk as it went in, timestamps and per-kind rows included.
        val again = client.read() as WaniKaniStatsResult.Available
        assertTrue(again.cached)
        assertEquals(fresh.snapshot.recall, again.snapshot.recall)
        assertEquals(fresh.snapshot.levelHistory, again.snapshot.levelHistory)
        assertEquals(
            listOf(
                WaniKaniRecallType(key = "radical", label = "Radicals", correct = 0, total = 0),
                WaniKaniRecallType(key = "kanji", label = "Kanji", correct = 31, total = 50),
                WaniKaniRecallType(key = "vocabulary", label = "Vocabulary", correct = 0, total = 0)
            ),
            again.snapshot.recall!!.bySubject
        )
    }

    /** The cache file one account's snapshot is written to, named the way [WaniKaniStats] names it. */
    private fun statsFile(token: String): File =
        File(dir, "stats/${fingerprint(token).take(WaniKaniStats.ACCOUNT_KEY_CHARS)}.json")

    /**
     * The fingerprint of a token's account: what the counters are scoped to and what a mutation is
     * reported for, which is the whole digest rather than the length the cache's file name keeps.
     */
    private fun fingerprint(token: String): String =
        MessageDigest.getInstance("SHA-256").digest(token.toByteArray()).joinToString("") { "%02x".format(it) }

    @Test
    fun `the recall section sums the answers and ranks the leeches`() = runBlocking {
        val api = StatsApi()
        val snapshot = (stats(api).read() as WaniKaniStatsResult.Available).snapshot

        // Summed over the subjects, never averaged over their percentages: 12 right out of 23
        // readings, 19 out of 27 meanings.
        val recall = snapshot.recall!!
        assertEquals(WaniKaniRecallSide(correct = 12, total = 23), recall.reading)
        assertEquals(WaniKaniRecallSide(correct = 19, total = 27), recall.meaning)

        // Subject 11 is the one leech among the four records: eight wrong readings against a streak
        // of four is 8 / 4^1.5 = 1.0, the bar. The others fall under it, and the subject with two
        // answers is never ranked, though its answers are in the totals above.
        assertEquals(
            listOf(
                WaniKaniLeech(
                    subjectId = 11,
                    type = "kanji",
                    characters = "字11",
                    meaning = "Meaning 11",
                    score = 1.0,
                    weakest = "reading",
                    accuracy = 20,
                    attempts = 10
                )
            ),
            recall.leeches
        )
    }

    @Test
    fun `a side the account has never been asked is null rather than zero`() = runBlocking {
        val api = StatsApi()
        // A kana vocabulary is quizzed on its meaning only, so its reading counts are all zeroes.
        api.reviewRecords = listOf(
            reviewStatistic(
                subjectId = 20,
                readingCorrect = 0,
                readingIncorrect = 0,
                meaningCorrect = 1,
                meaningIncorrect = 4,
                percentage = 20,
                meaningStreak = 1
            )
        )
        val snapshot = (stats(api).read() as WaniKaniStatsResult.Available).snapshot

        val recall = snapshot.recall!!
        assertNull(recall.reading)
        assertEquals(WaniKaniRecallSide(correct = 1, total = 5), recall.meaning)
        // Five answers is a sample and a streak of one makes four wrong meanings a score of 4: the
        // subject is the ranking's only entry, named by the subjects answer.
        assertEquals(
            listOf(
                WaniKaniLeech(
                    subjectId = 20, type = "kanji", characters = "字20", meaning = "Meaning 20",
                    score = 4.0, weakest = "meaning", accuracy = 20, attempts = 5
                )
            ),
            recall.leeches
        )
    }

    @Test
    fun `a recall read that fails leaves the section null and the rest of the snapshot alone`() = runBlocking {
        val api = StatsApi()
        api.failOn = "review_statistics?hidden=false"
        val available = stats(api).read() as WaniKaniStatsResult.Available

        // Everything the dashboard cannot do without is there: only the optional section is not.
        assertNull(available.snapshot.recall)
        assertEquals(12, available.snapshot.level)
        assertEquals(25, available.snapshot.forecast.size)
        assertEquals(listOf(0, 40, 20, 7, 5, 200), available.snapshot.stages.map { it.count })
        // And no characters were asked for, because there was nothing to name.
        assertFalse(api.requests.any { it.startsWith("subjects") })

        // A failed section is not remembered as a failure: the next fresh read asks again.
        api.failOn = null
        now += WaniKaniStats.STATS_TTL_MS + 1
        val next = stats(api).read() as WaniKaniStatsResult.Available
        assertNotNull(next.snapshot.recall)
    }

    @Test
    fun `a recall read that fails part-way through its pages is null rather than a partial sum`() = runBlocking {
        val api = StatsApi()
        api.reviewPages = 3
        api.failOn = "review_statistics?page_after_id=2"
        val snapshot = (stats(api).read() as WaniKaniStatsResult.Available).snapshot

        // The first page arrived and the second did not: a total over one page would understate the
        // account's accuracy, so the section is missing instead.
        assertNull(snapshot.recall)
        assertEquals(11, api.requests.size)
    }

    @Test
    fun `the recall read sums each kind of subject, folding kana vocabulary into vocabulary`() =
        runBlocking {
            val api = StatsApi()
            // One of each kind WaniKani names, with counts that would give different answers if they
            // were averaged over the percentages instead of summed.
            api.reviewRecords = listOf(
                // A radical and a kana vocabulary are quizzed on their meanings only, so their
                // reading counts are zeroes — which is what the API itself answers for them.
                reviewStatistic(1, 0, 0, 8, 2, percentage = 70, subjectType = "radical"),
                reviewStatistic(2, 9, 1, 7, 3, percentage = 80, subjectType = "kanji"),
                reviewStatistic(3, 4, 6, 10, 0, percentage = 70, subjectType = "vocabulary"),
                reviewStatistic(4, 0, 0, 1, 9, percentage = 10, subjectType = "kana_vocabulary")
            )
            val recall = (stats(api).read() as WaniKaniStatsResult.Available).snapshot.recall!!

            // The radical's row is its meaning answers, 8 of 10. The kanji's is its readings and
            // meanings, 16 of 20. The vocabulary's is its own 14 of 20 with the kana vocabulary's 1 of
            // 10 folded in — 15 of 30 — because the two are one kind to a reader.
            assertEquals(
                listOf(
                    WaniKaniRecallType(key = "radical", label = "Radicals", correct = 8, total = 10),
                    WaniKaniRecallType(key = "kanji", label = "Kanji", correct = 16, total = 20),
                    WaniKaniRecallType(key = "vocabulary", label = "Vocabulary", correct = 15, total = 30)
                ),
                recall.bySubject
            )

            // And the overall sides are still the sums over every record: 13 of 20 readings, 26 of 40
            // meanings — 65% over the account's answers, not the 57.5% an average of the four
            // per-subject percentages would give.
            assertEquals(WaniKaniRecallSide(correct = 13, total = 20), recall.reading)
            assertEquals(WaniKaniRecallSide(correct = 26, total = 40), recall.meaning)
        }

    @Test
    fun `a kind the account has never answered is a zero row rather than a missing one`() = runBlocking {
        val api = StatsApi()
        // The default records are all kanji, so two of the three rows are zeroes.
        val recall = (stats(api).read() as WaniKaniStatsResult.Available).snapshot.recall!!

        assertEquals(
            listOf(
                WaniKaniRecallType(key = "radical", label = "Radicals", correct = 0, total = 0),
                WaniKaniRecallType(key = "kanji", label = "Kanji", correct = 31, total = 50),
                WaniKaniRecallType(key = "vocabulary", label = "Vocabulary", correct = 0, total = 0)
            ),
            recall.bySubject
        )
    }

    @Test
    fun `a record of a kind WaniKani does not name is in the totals but in no kind's row`() =
        runBlocking {
            val api = StatsApi()
            api.reviewRecords = listOf(
                reviewStatistic(1, 1, 1, 1, 1, percentage = 50, subjectType = "kanji"),
                reviewStatistic(2, 1, 1, 1, 1, percentage = 50, subjectType = "something_else")
            )
            val recall = (stats(api).read() as WaniKaniStatsResult.Available).snapshot.recall!!

            // Guessing which kind the unknown record was would put a number in a column that does not
            // mean it, so it counts towards the overall accuracy and towards no kind.
            assertEquals(WaniKaniRecallSide(correct = 2, total = 4), recall.reading)
            assertEquals(
                listOf(
                    WaniKaniRecallType(key = "radical", label = "Radicals", correct = 0, total = 0),
                    WaniKaniRecallType(key = "kanji", label = "Kanji", correct = 2, total = 4),
                    WaniKaniRecallType(key = "vocabulary", label = "Vocabulary", correct = 0, total = 0)
                ),
                recall.bySubject
            )
        }

    @Test
    fun `a record with an unreadable counter makes the recall section null, not a smaller total`() =
        runBlocking {
            // A record whose `meaning_incorrect` is missing altogether: defaulting it to zero would
            // report the account as more accurate than it is.
            val missing = StatsApi()
            missing.reviewRecords = listOf(
                reviewStatistic(1, 1, 1, 1, 1, percentage = 50)
                    .replace("\"meaning_incorrect\": 1,", "")
            )
            assertNull(freshSnapshot(missing).recall)

            // A counter that is a negative number, and one that is not a number at all.
            val negative = StatsApi()
            negative.reviewRecords = listOf(
                reviewStatistic(1, 1, 1, 1, 1, percentage = 50)
                    .replace("\"reading_correct\": 1,", "\"reading_correct\": -3,")
            )
            assertNull(freshSnapshot(negative).recall)

            val nonsense = StatsApi()
            nonsense.reviewRecords = listOf(
                reviewStatistic(1, 1, 1, 1, 1, percentage = 50)
                    .replace("\"meaning_correct\": 1,", "\"meaning_correct\": \"many\",")
            )
            assertNull(freshSnapshot(nonsense).recall)

            // A record with no subject kind at all, which would vanish from the per-kind rows.
            val kindless = StatsApi()
            kindless.reviewRecords = listOf(
                reviewStatistic(1, 1, 1, 1, 1, percentage = 50)
                    .replace("\"subject_type\": \"kanji\",", "")
            )
            assertNull(freshSnapshot(kindless).recall)

            // None of it touches the sections the dashboard cannot do without, or the other optional
            // one: only the section whose numbers cannot be totalled goes.
            val snapshot = freshSnapshot(missing)
            assertNull(snapshot.recall)
            assertNotNull(snapshot.levelHistory)
            assertEquals(12, snapshot.level)
            assertEquals(listOf(0, 40, 20, 7, 5, 200), snapshot.stages.map { it.count })
        }

    @Test
    fun `a record without a percentage is counted and ranked all the same`() = runBlocking {
        val api = StatsApi()
        api.reviewRecords = listOf(
            reviewStatistic(10, 2, 8, 5, 5, percentage = 50),
            reviewStatistic(11, 1, 1, 1, 1, percentage = 50)
                .replace("\"percentage_correct\": 50,", "")
        )
        val recall = freshSnapshot(api).recall!!

        // The percentage is not what anything here is built from: both records are counted, 3 of 12
        // readings and 6 of 12 meanings, and the ranking comes from the counters and streaks.
        assertEquals(WaniKaniRecallSide(correct = 3, total = 12), recall.reading)
        assertEquals(WaniKaniRecallSide(correct = 6, total = 12), recall.meaning)
        assertEquals(listOf(10), recall.leeches!!.map { it.subjectId })
    }

    @Test
    fun `the recall read stops at its page cap and calls the section unavailable, not partial`() =
        runBlocking {
            val api = StatsApi()
            api.reviewPages = WaniKaniStats.RECALL_MAX_PAGES + 2
            val snapshot = (stats(api).read() as WaniKaniStatsResult.Available).snapshot

            // Twenty pages, the last cursor inside the cap: the next page the API offers is not
            // followed. What arrived would sum to a part of the account's answers, and a dashboard
            // shows this section as the account's overall accuracy, so there is no section instead.
            val pages = api.requests.filter { it.startsWith("review_statistics") }
            assertEquals(WaniKaniStats.RECALL_MAX_PAGES, pages.size)
            assertFalse(pages.any { it.endsWith("page_after_id=${WaniKaniStats.RECALL_MAX_PAGES + 1}") })
            assertNull(snapshot.recall)

            // The rest of the snapshot is untouched by it.
            assertEquals(12, snapshot.level)
            assertEquals(listOf(0, 40, 20, 7, 5, 200), snapshot.stages.map { it.count })
            assertNotNull(snapshot.levelHistory)
        }

    @Test
    fun `a different token reads a different snapshot`() = runBlocking {
        val first = stats(StatsApi(), StatsCredentials(TOKEN))
        first.read()

        val other = StatsApi()
        val second = stats(other, StatsCredentials("another-token"))
        val result = second.read() as WaniKaniStatsResult.Available

        assertFalse(result.cached)
        assertEquals(12, other.requests.size)
    }

    @Test
    fun `a rate limit holds every caller to the wait, in seconds, per account`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        val first = client.read() as WaniKaniStatsResult.Available

        now += WaniKaniStats.STATS_TTL_MS + 1
        api.limited = true
        val limited = client.read() as WaniKaniStatsResult.Available

        // The wait comes back in seconds, the snapshot stays, and the run stopped at the first 429.
        assertEquals(WaniKaniFailure.RATE_LIMITED, limited.failure)
        assertEquals(120L, limited.retryAfterSeconds)
        assertTrue(limited.stale)
        assertTrue(limited.cached)
        assertEquals(first.snapshot, limited.snapshot)
        val afterLimit = api.requests.size
        assertEquals(13, afterLimit)

        // Nothing is asked while the wait runs: not the automatic read, not the reader's own refresh.
        val blocked = client.refresh() as WaniKaniStatsResult.Available
        assertEquals(WaniKaniFailure.RATE_LIMITED, blocked.failure)
        assertEquals(120L, blocked.retryAfterSeconds)
        assertEquals(afterLimit, api.requests.size)

        // Another account's credentials are not held by this account's wait.
        val other = StatsApi()
        other.limited = true
        val otherResult = stats(other, StatsCredentials("second-token")).read()
        assertTrue(otherResult is WaniKaniStatsResult.Unreachable)
        assertEquals(1, other.requests.size)

        // When the wait is up, a read asks again.
        now += 121_000
        api.limited = false
        val resumed = client.read() as WaniKaniStatsResult.Available
        assertFalse(resumed.stale)
        assertNull(resumed.failure)
        assertTrue(api.requests.size > afterLimit)
    }

    // --- Review statistics: the local copy and the delta --------------------------------------------

    private fun deltaPath(cursor: String) = "review_statistics?updated_after=$cursor"

    @Test
    fun `a delta merged into the copy gives exactly the totals and leeches of a full read`() = runBlocking {
        val first = listOf(
            reviewStatistic(10, 8, 2, 9, 1, percentage = 90),
            reviewStatistic(11, 2, 8, 5, 5, percentage = 50),
            reviewStatistic(12, 1, 1, 4, 2, percentage = 83, subjectType = "radical"),
            reviewStatistic(13, 1, 0, 1, 0, percentage = 100, subjectType = "vocabulary")
        )
        val api = StatsApi()
        api.reviewRecords = first
        val client = stats(api)
        client.read()

        // What changed since: 11 was answered again, 12 became hidden, 14 is new and in a kind that is
        // folded (kana vocabulary), and 13 is untouched — so not in the delta at all.
        val later = "2018-05-01T00:00:00.000000Z"
        val updated = reviewStatistic(11, 3, 9, 6, 7, percentage = 45, readingStreak = 0, meaningStreak = 1, updatedAt = later)
        val added = reviewStatistic(14, 0, 0, 2, 6, percentage = 25, subjectType = "kana_vocabulary", meaningStreak = 0, updatedAt = later)
        api.deltaRecords = listOf(
            updated,
            reviewStatistic(12, 1, 1, 4, 2, percentage = 83, subjectType = "radical", hidden = true, updatedAt = later),
            added
        )
        api.deltaUpdatedAt = later
        now += WaniKaniStats.STATS_TTL_MS + 1
        val merged = (client.read() as WaniKaniStatsResult.Available).snapshot.recall!!

        // The second run asked for the change only, after the newest timestamp the first one saw and
        // with no `hidden` filter, so the subject that became hidden could be taken back out.
        assertEquals(1, api.requests.count { it.startsWith("review_statistics") && it.contains("hidden=false") })
        assertTrue(api.requests.contains(deltaPath("2018-04-03T11:50:31.558505Z")))

        // A client that has never seen the account reads what the server holds now, in full: the
        // same records minus the hidden one, with the changed one and the new one.
        val full = StatsApi()
        full.reviewRecords = listOf(first[0], updated, first[3], added)
        val fresh = (WaniKaniStats(File(folder.root, "elsewhere"), StatsCredentials(TOKEN), full, { now })
            .read() as WaniKaniStatsResult.Available).snapshot.recall!!
        assertEquals(fresh, merged)
        assertNotNull(merged.reading)
        assertEquals(listOf(11, 14), merged.leeches!!.map { it.subjectId })
    }

    @Test
    fun `the second read asks only for what changed and keeps the cursor when nothing did`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        val before = (client.read() as WaniKaniStatsResult.Available).snapshot.recall!!

        now += WaniKaniStats.STATS_TTL_MS + 1
        api.requests.clear()
        val after = (client.read() as WaniKaniStatsResult.Available).snapshot.recall!!

        // An empty delta changes nothing, and its null `data_updated_at` does not blank the cursor.
        assertEquals(before, after)
        assertTrue(api.requests.contains(deltaPath("2018-04-03T11:50:31.558505Z")))
        assertFalse(api.requests.any { it == "review_statistics?hidden=false" })
        now += WaniKaniStats.STATS_TTL_MS + 1
        api.requests.clear()
        client.read()
        assertTrue(api.requests.contains(deltaPath("2018-04-03T11:50:31.558505Z")))
    }

    @Test
    fun `a delta that fails part-way publishes nothing and leaves the copy as it was`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        client.read()
        val file = File(dir, "review-statistics").listFiles()!!.single { it.name.endsWith(".json") }
        val copyBefore = file.readText()

        // Three pages of changes, the second of which fails.
        val cursor = "2018-04-03T11:50:31.558505Z"
        val later = "2018-05-01T00:00:00.000000Z"
        api.deltaRecords = listOf(reviewStatistic(10, 0, 0, 0, 30, percentage = 0, meaningStreak = 0, updatedAt = later))
        api.deltaUpdatedAt = later
        api.deltaPages = 3
        api.failOn = "review_statistics?page_after_id=2"
        now += WaniKaniStats.STATS_TTL_MS + 1
        val failed = (client.read() as WaniKaniStatsResult.Available).snapshot

        // The first page's change was never merged anywhere: no accuracy, no leeches, and the rest of
        // the snapshot is intact.
        assertNull(failed.recall)
        assertEquals(12, failed.level)
        assertEquals(copyBefore, file.readText())

        // And the run is not remembered as a failure: the next one asks for the same delta again.
        api.failOn = null
        api.deltaPages = 1
        now += WaniKaniStats.STATS_TTL_MS + 1
        api.requests.clear()
        val recovered = (client.read() as WaniKaniStatsResult.Available).snapshot.recall!!
        assertTrue(api.requests.contains(deltaPath(cursor)))
        assertEquals(listOf(10), recovered.leeches!!.map { it.subjectId }.take(1))
    }

    @Test
    fun `a delta record this client cannot read makes the section null and leaves the copy alone`() =
        runBlocking {
            val api = StatsApi()
            val client = stats(api)
            client.read()
            val file = File(dir, "review-statistics").listFiles()!!.single { it.name.endsWith(".json") }
            val copyBefore = file.readText()

            api.deltaRecords = listOf(
                reviewStatistic(10, 1, 1, 1, 1, percentage = 50).replace("\"reading_correct\": 1,", "")
            )
            now += WaniKaniStats.STATS_TTL_MS + 1
            assertNull((client.read() as WaniKaniStatsResult.Available).snapshot.recall)
            assertEquals(copyBefore, file.readText())
        }

    @Test
    fun `each account keeps its own copy, and a copy never answers for another token`() = runBlocking {
        val api = StatsApi()
        stats(api).read()

        val other = StatsApi()
        other.reviewRecords = listOf(reviewStatistic(50, 1, 0, 1, 0, percentage = 100))
        val secondClient = stats(other, StatsCredentials(OTHER_TOKEN))
        val second = (secondClient.read() as WaniKaniStatsResult.Available).snapshot.recall!!

        // The second account made a full read of its own, and its totals are its own.
        assertTrue(other.requests.contains("review_statistics?hidden=false"))
        assertEquals(WaniKaniRecallSide(1, 1), second.reading)
        assertEquals(2, File(dir, "review-statistics").listFiles()!!.count { it.name.endsWith(".json") })

        // A copy written for the first account, copied over the second's file, is not read as it:
        // the digest inside it is the first account's, so the second does a full read again.
        val files = File(dir, "review-statistics").listFiles()!!.filter { it.name.endsWith(".json") }
        val theirs = files.first { it.name != reviewStatisticsFile(dir, fingerprint(OTHER_TOKEN).take(WaniKaniStats.ACCOUNT_KEY_CHARS)).name }
        val mine = reviewStatisticsFile(dir, fingerprint(OTHER_TOKEN).take(WaniKaniStats.ACCOUNT_KEY_CHARS))
        mine.writeText(theirs.readText())
        now += WaniKaniStats.STATS_TTL_MS + 1
        other.requests.clear()
        secondClient.read()
        assertTrue(other.requests.contains("review_statistics?hidden=false"))
        assertFalse(other.requests.any { it.startsWith("review_statistics?updated_after") })
    }

    @Test
    fun `a corrupt or week-old copy is replaced by a full read`() = runBlocking {
        val api = StatsApi()
        val client = stats(api)
        client.read()
        val file = File(dir, "review-statistics").listFiles()!!.single { it.name.endsWith(".json") }

        file.writeText("{not json")
        now += WaniKaniStats.STATS_TTL_MS + 1
        api.requests.clear()
        assertNotNull((client.read() as WaniKaniStatsResult.Available).snapshot.recall)
        assertTrue(api.requests.contains("review_statistics?hidden=false"))

        // Once the copy is a week old a statistic WaniKani removed could still be in it.
        now += FULL_SYNC_MAX_AGE_MS + 1
        api.requests.clear()
        assertNotNull((client.read() as WaniKaniStatsResult.Available).snapshot.recall)
        assertTrue(api.requests.contains("review_statistics?hidden=false"))
    }

    // --- Leeches ----------------------------------------------------------------------------------

    @Test
    fun `the leech score is wrong answers over the streak to the one and a half, per side`() {
        assertEquals(8.0, leechScore(8, 1), 1e-9)
        assertEquals(8.0, leechScore(8, 0), 1e-9)
        assertEquals(1.0, leechScore(8, 4), 1e-9)
        assertEquals(0.0, leechScore(0, 3), 1e-9)

        // The larger side is the subject's, and a tie is the meaning's.
        val statistic = ReviewStatistic(1, 1, "kanji", 5, 3, 5, 6, readingStreak = 1, meaningStreak = 1)
        val ranked = leechCandidates(listOf(statistic)).single()
        assertEquals("meaning", ranked.weakest)
        assertEquals(6.0, ranked.score, 1e-9)
        val tie = ReviewStatistic(2, 2, "kanji", 5, 4, 5, 4, readingStreak = 1, meaningStreak = 1)
        assertEquals("meaning", leechCandidates(listOf(tie)).single().weakest)
        val reading = ReviewStatistic(3, 3, "kanji", 5, 9, 5, 4, readingStreak = 1, meaningStreak = 1)
        assertEquals("reading", leechCandidates(listOf(reading)).single().weakest)
    }

    @Test
    fun `leeches are ranked worst first, need a sample and a score, and stop at ten`() = runBlocking {
        val api = StatsApi()
        // Twelve subjects at scores 12, 11, … 1 (all meaning, streak 1) plus two that must not appear:
        // one with too few answers and one whose score is under the bar.
        val ranked = (1..12).map { n ->
            reviewStatistic(100 + n, 5, 0, 5, 13 - n, percentage = 50, readingStreak = 9, meaningStreak = 1)
        }
        val few = reviewStatistic(200, 0, 0, 1, 3, percentage = 25, meaningStreak = 1)
        val fine = reviewStatistic(201, 30, 1, 30, 1, percentage = 97, readingStreak = 20, meaningStreak = 20)
        api.reviewRecords = ranked + few + fine
        val leeches = freshSnapshot(api).recall!!.leeches!!

        assertEquals((101..110).toList(), leeches.map { it.subjectId })
        assertEquals((12 downTo 3).map { it.toDouble() }, leeches.map { it.score })
        assertTrue(leeches.all { it.weakest == "meaning" })
        // Names are resolved for the kept ten only.
        assertEquals("subjects?ids=${leeches.joinToString(",") { it.subjectId.toString() }}", api.requests.last())
    }

    @Test
    fun `burned and hidden subjects are not leeches, and the next ones take their place`() = runBlocking {
        val api = StatsApi()
        api.reviewRecords = (1..4).map { n ->
            reviewStatistic(n, 5, 0, 5, 20 - n, percentage = 40, readingStreak = 9, meaningStreak = 1)
        }
        api.stageOf[1] = 9
        api.noAssignment += 2
        val leeches = freshSnapshot(api).recall!!.leeches!!

        // 1 is burned and 2 has no assignment (hidden); 3 and 4 are what is left, still worst first.
        assertEquals(listOf(3, 4), leeches.map { it.subjectId })
        assertEquals("assignments?subject_ids=1,2,3,4&hidden=false", api.requests.single { it.startsWith("assignments?subject_ids") })

        // A statistic WaniKani itself marks hidden is not in the copy to begin with.
        val hidden = StatsApi()
        hidden.reviewRecords = listOf(
            reviewStatistic(1, 5, 0, 5, 9, percentage = 40, meaningStreak = 1, hidden = true),
            reviewStatistic(2, 5, 0, 5, 9, percentage = 40, meaningStreak = 1)
        )
        assertEquals(listOf(2), freshSnapshot(hidden).recall!!.leeches!!.map { it.subjectId })
    }

    @Test
    fun `candidates are checked in chunks of one hundred and burned runs do not empty the list`() =
        runBlocking {
            val api = StatsApi()
            api.reviewRecords = (1..130).map { n ->
                reviewStatistic(n, 5, 0, 5, 200 - n, percentage = 40, readingStreak = 9, meaningStreak = 1)
            }
            // The worst hundred are all burned, so the ten that are shown come from the second chunk.
            (1..100).forEach { api.stageOf[it] = 9 }
            val leeches = freshSnapshot(api).recall!!.leeches!!

            val chunks = api.requests.filter { it.startsWith("assignments?subject_ids") }
            assertEquals(2, chunks.size)
            assertEquals(100, chunks[0].substringAfter("=").substringBefore("&").split(",").size)
            assertEquals((101..110).toList(), leeches.map { it.subjectId })
        }

    @Test
    fun `leeches the read could not settle are null, not empty, and the accuracy still stands`() = runBlocking {
        val api = StatsApi()
        api.failOn = "assignments?subject_ids=11&hidden=false"
        val snapshot = freshSnapshot(api)

        // Without the burned check any list would be a guess, so there is none — and the sums are
        // still the account's own.
        val recall = snapshot.recall!!
        assertNull(recall.leeches)
        assertEquals(WaniKaniRecallSide(correct = 12, total = 23), recall.reading)

        // An account with nothing over the bar has an empty list, which is a different thing.
        val none = StatsApi()
        none.reviewRecords = listOf(reviewStatistic(10, 8, 2, 9, 1, percentage = 90))
        assertEquals(emptyList<WaniKaniLeech>(), freshSnapshot(none).recall!!.leeches)
        assertFalse(none.requests.any { it.startsWith("assignments?subject_ids") })

        // And a subjects read that fails leaves the list null as well, rather than nameless rows.
        val unnamed = StatsApi()
        unnamed.failOn = "subjects?ids=11"
        assertNull(freshSnapshot(unnamed).recall!!.leeches)
    }

    @Test
    fun `a radical with no character keeps its row, and the leeches survive the cache`() = runBlocking {
        val api = StatsApi()
        api.reviewRecords = listOf(
            reviewStatistic(12, 0, 0, 3, 9, percentage = 25, subjectType = "radical", meaningStreak = 1)
        )
        val client = stats(api)
        val fresh = (client.read() as WaniKaniStatsResult.Available).snapshot.recall!!
        val row = fresh.leeches!!.single()
        assertNull(row.characters)
        assertEquals("Radical 12", row.meaning)
        assertEquals("radical", row.type)

        val cached = client.read() as WaniKaniStatsResult.Available
        assertTrue(cached.cached)
        assertEquals(fresh, cached.snapshot.recall)

        // A cached file from before the list existed has no list at all — unknown, not empty.
        val file = statsFile(TOKEN)
        val root = JSONObject(file.readText())
        root.getJSONObject("recall").remove("leeches")
        file.writeText(root.toString())
        assertNull((client.read() as WaniKaniStatsResult.Available).snapshot.recall!!.leeches)
    }

    /** The account's numbers, as the API would answer them. */
    private class StatsApi : WaniKaniApi() {

        val requests = mutableListOf<String>()
        var failOn: String? = null
        var reject = false

        /** WaniKani's rate limit, with the wait it asks for, in seconds. */
        var limited = false
        var unchangedOn: String? = null
        val conditional = mutableMapOf<String, String?>()

        /** The review statistics rows every page answers with, for a test that wants its own. */
        var reviewRecords: List<String> = defaultReviewRecords()

        /** A body to answer `GET /review_statistics` with instead of the collection of [reviewRecords]. */
        var reviewBody: String? = null

        /**
         * How many pages `GET /review_statistics` says it has. The next page is offered until the
         * last one, so a test can ask for more than the read is allowed to follow — and its cursor is
         * the page number itself, with no subject ids to keep straight.
         */
        var reviewPages = 1

        /** What a `updated_after` read answers with, and the collection `data_updated_at` it carries. */
        var deltaRecords: List<String> = emptyList()
        var deltaUpdatedAt: String? = null
        var deltaPages = 1

        /** SRS stage per subject for `GET /assignments?subject_ids=…`; 5 (Guru) when not listed. */
        val stageOf = mutableMapOf<Int, Int>()

        /** Subjects with no assignment in the answer — hidden ones. */
        val noAssignment = mutableSetOf<Int>()

        /** Subjects that are radicals with no character, for `GET /subjects?ids=…`. */
        val imageRadicals = mutableSetOf(12)

        /** The level progression rows every page answers with, for a test that wants its own. */
        var levelRecords: List<String> = defaultLevelRecords()

        /** How many pages `GET /level_progressions` says it has, as [reviewPages] does for the recall. */
        var levelPages = 1

        /** A body to answer `GET /level_progressions` with instead of the collection of [levelRecords]. */
        var levelBody: String? = null

        /**
         * Run once, on the first request of a run: what lets a test make a mutation land while the
         * reads that run is made of are still in flight.
         */
        var onFirstRequest: (() -> Unit)? = null

        override suspend fun getWithMeta(
            path: String,
            query: List<Pair<String, String>>,
            token: String,
            ifNoneMatch: String?
        ): WaniKaniFetchWithMeta {
            val key = if (query.isEmpty()) {
                path
            } else {
                path + query.joinToString(separator = "&", prefix = "?") { "${it.first}=${it.second}" }
            }
            requests += key
            conditional[path] = if (ifNoneMatch == null) null else "$path|$ifNoneMatch"
            onFirstRequest?.let { it(); onFirstRequest = null }

            if (reject) return WaniKaniFetchWithMeta.Unauthorized
            if (limited) return WaniKaniFetchWithMeta.Failed(WaniKaniFailure.RATE_LIMITED, 120)
            if (failOn == key) return WaniKaniFetchWithMeta.Failed(WaniKaniFailure.OFFLINE)
            if (unchangedOn == path) {
                return WaniKaniFetchWithMeta.NotModified(WaniKaniMeta("etag-1", null))
            }
            val meta = WaniKaniMeta("etag-1", null)
            return when (path) {
                "user" -> WaniKaniFetchWithMeta.Body(USER_JSON, meta)
                "summary" -> WaniKaniFetchWithMeta.Body(summaryJson(), meta)
                "assignments" -> WaniKaniFetchWithMeta.Body(
                    if (query.any { it.first == "subject_ids" }) assignmentsJson(query) else countJson(query),
                    meta
                )
                "review_statistics" -> WaniKaniFetchWithMeta.Body(reviewStatisticsJson(query), meta)
                "level_progressions" -> WaniKaniFetchWithMeta.Body(levelProgressionsJson(query), meta)
                "subjects" -> WaniKaniFetchWithMeta.Body(subjectsJson(query), meta)
                else -> WaniKaniFetchWithMeta.Failed(WaniKaniFailure.SERVER)
            }
        }

        private fun reviewStatisticsJson(query: List<Pair<String, String>>): String {
            reviewBody?.let { return it }
            if (query.any { it.first == "updated_after" } ||
                (deltaPages > 1 && query.any { it.first == "page_after_id" })
            ) {
                val at = query.firstOrNull { it.first == "page_after_id" }?.second?.toIntOrNull() ?: 1
                return reviewStatistics(deltaRecords, if (at < deltaPages) at + 1 else null, deltaUpdatedAt)
            }
            val page = query.firstOrNull { it.first == "page_after_id" }?.second?.toIntOrNull() ?: 1
            return reviewStatistics(reviewRecords, if (page < reviewPages) page + 1 else null)
        }

        private fun levelProgressionsJson(query: List<Pair<String, String>>): String {
            levelBody?.let { return it }
            val page = query.firstOrNull { it.first == "page_after_id" }?.second?.toIntOrNull() ?: 1
            return levelProgressions(levelRecords, if (page < levelPages) page + 1 else null)
        }

        private fun ids(query: List<Pair<String, String>>, name: String): List<Int> =
            query.first { it.first == name }.second.split(",").map { it.toInt() }

        private fun assignmentsJson(query: List<Pair<String, String>>): String {
            val rows = ids(query, "subject_ids").filter { it !in noAssignment }.joinToString(",") { id ->
                """{"id":${id + 1000},"object":"assignment","data":{"subject_id":$id,"srs_stage":${stageOf[id] ?: 5}}}"""
            }
            return """{"object":"collection","url":"https://api.wanikani.com/v2/assignments",
                "pages":{"per_page":500,"next_url":null,"previous_url":null},
                "total_count":0,"data_updated_at":null,"data":[$rows]}"""
        }

        private fun subjectsJson(query: List<Pair<String, String>>): String = WaniKaniJson.collection(
            *ids(query, "ids").map { id ->
                if (id in imageRadicals) WaniKaniJson.radical(id = id, character = null, name = "Radical $id")
                else WaniKaniJson.kanji(id = id, character = "字$id", primaryMeaning = "Meaning $id")
            }.toTypedArray()
        )

        private fun countJson(query: List<Pair<String, String>>): String {
            val stages = query.first { it.first == "srs_stages" }.second
            val count = when (stages) {
                "0" -> 0
                "1,2,3,4" -> 40
                "5,6" -> 20
                "7" -> 7
                "8" -> 5
                else -> 200
            }
            // The body a real answer carries: the count, and a page of rows this read throws away.
            return """{"object":"collection","url":"https://api.wanikani.com/v2/assignments",
                "pages":{"per_page":500,"next_url":null,"previous_url":null},
                "total_count":$count,"data_updated_at":null,
                "data":[{"id":1,"object":"assignment","data":{"srs_stage":0,"subject_type":"radical"}}]}"""
        }
    }

    /** The token store without a keystore: what the stats read takes the credential from. */
    private class StatsCredentials(var token: String?) : WaniKaniCredentials {
        override fun hasToken(): Boolean = token != null
        override fun read(): String? = token
        override fun save(token: String): Boolean {
            this.token = token
            return true
        }

        override fun clear(): Boolean {
            token = null
            return true
        }
    }

    private companion object {
        const val TOKEN = "a-token"

        /** A second account on the same device, for the tests that switch between two. */
        const val OTHER_TOKEN = "another-token"
        const val NEXT_REVIEWS_AT = "2018-04-11T22:00:00.000000Z"

        /** `GET /user`, with the fields the dashboard reads. */
        const val USER_JSON = """{"object":"user","url":"https://api.wanikani.com/v2/user",
            "data":{"id":"5a6a5234","username":"reader","level":12,
            "started_at":"2012-05-11T00:52:18.958466Z","current_vacation_started_at":null,
            "subscription":{"active":true,"type":"recurring","max_level_granted":60}}}"""

        /** `GET /summary`: the current hour plus the next 24, and the next review's time. */
        fun summaryJson(): String {
            val buckets = (0 until 25).joinToString(separator = ",") { hour ->
                val subjects = if (hour == 0) "1,2,3" else ""
                val at = Instant.parse("2018-04-11T21:00:00.000000Z").plusSeconds(hour * 3600L)
                """{"available_at":"$at","subject_ids":[$subjects]}"""
            }
            return """{"object":"report","url":"https://api.wanikani.com/v2/summary",
                "data_updated_at":"2018-04-11T21:00:00.000000Z",
                "data":{"lessons":[],"next_reviews_at":"$NEXT_REVIEWS_AT","reviews":[$buckets]}}"""
        }

        /**
         * The four reviewed subjects the recall read is answered with by default: three with a sample
         * worth ranking and one with only two answers, which is counted in the account's totals but
         * left out of the worst three.
         */
        fun defaultReviewRecords(): List<String> = listOf(
            reviewStatistic(10, readingCorrect = 8, readingIncorrect = 2, meaningCorrect = 9, meaningIncorrect = 1, percentage = 90),
            reviewStatistic(11, readingCorrect = 2, readingIncorrect = 8, meaningCorrect = 5, meaningIncorrect = 5, percentage = 50),
            reviewStatistic(12, readingCorrect = 1, readingIncorrect = 1, meaningCorrect = 4, meaningIncorrect = 2, percentage = 83),
            reviewStatistic(13, readingCorrect = 1, readingIncorrect = 0, meaningCorrect = 1, meaningIncorrect = 0, percentage = 100)
        )

        /**
         * One `GET /review_statistics` resource: the four counts and the rate WaniKani reports for the
         * subject, in the reference's own shape. The streaks and the timestamps Gaten does not read
         * are the reference's example values.
         */
        fun reviewStatistic(
            subjectId: Int,
            readingCorrect: Int,
            readingIncorrect: Int,
            meaningCorrect: Int,
            meaningIncorrect: Int,
            percentage: Int,
            subjectType: String = "kanji",
            readingStreak: Int = 4,
            meaningStreak: Int = 8,
            hidden: Boolean = false,
            id: Int = subjectId,
            updatedAt: String = "2018-04-03T11:50:31.558505Z"
        ): String = """
            {
              "id": $id,
              "object": "review_statistic",
              "url": "https://api.wanikani.com/v2/review_statistics/$id",
              "data_updated_at": "$updatedAt",
              "data": {
                "created_at": "2017-09-05T23:38:10.964821Z",
                "subject_id": $subjectId,
                "subject_type": "$subjectType",
                "meaning_correct": $meaningCorrect,
                "meaning_incorrect": $meaningIncorrect,
                "meaning_max_streak": 8,
                "meaning_current_streak": $meaningStreak,
                "reading_correct": $readingCorrect,
                "reading_incorrect": $readingIncorrect,
                "reading_max_streak": 12,
                "reading_current_streak": $readingStreak,
                "percentage_correct": $percentage,
                "hidden": $hidden
              }
            }
        """.trimIndent()

        /** A `GET /review_statistics` collection around [records], offering page [nextPage] next. */
        fun reviewStatistics(
            records: List<String>,
            nextPage: Int? = null,
            updatedAt: String? = "2018-04-03T11:50:31.558505Z"
        ): String {
            val nextUrl = nextPage?.let {
                "\"https://api.wanikani.com/v2/review_statistics?page_after_id=$it\""
            } ?: "null"
            return """{"object":"collection","url":"https://api.wanikani.com/v2/review_statistics",
                "pages":{"per_page":500,"next_url":$nextUrl,"previous_url":null},
                "total_count":${records.size},"data_updated_at":${updatedAt?.let { "\"$it\"" } ?: "null"},
                "data":[${records.joinToString(",")}]}"""
        }

        /**
         * The level progressions the history read is answered with by default: a level passed, a level
         * abandoned by a reset, and the attempt the reset started — which is why two rows share a level
         * number and are told apart by their ids. The last row's timestamps are all null, as the level
         * a reader is on now answers.
         */
        fun defaultLevelRecords(): List<String> = listOf(
            levelProgression(
                id = 100,
                level = 1,
                startedAt = "2017-09-05T23:41:28.980679Z",
                passedAt = "2017-09-07T17:14:14.491889Z",
                abandonedAt = null
            ),
            levelProgression(
                id = 101,
                level = 2,
                startedAt = "2017-09-07T18:00:00.000000Z",
                passedAt = null,
                abandonedAt = "2017-09-20T08:00:00.000000Z"
            ),
            levelProgression(id = 102, level = 2, startedAt = null, passedAt = null, abandonedAt = null)
        )

        /**
         * One `GET /level_progressions` resource, in the reference's own shape: the timestamps Gaten
         * reads as parameters, the ones it does not (`created_at`, `unlocked_at`, `completed_at`) as
         * the reference's example values, and a null written as JSON null rather than a string.
         */
        fun levelProgression(
            id: Int,
            level: Int,
            startedAt: String?,
            passedAt: String?,
            abandonedAt: String?
        ): String = """
            {
              "id": $id,
              "object": "level_progression",
              "url": "https://api.wanikani.com/v2/level_progressions/$id",
              "data_updated_at": "2017-09-07T17:14:14.491889Z",
              "data": {
                "created_at": "2017-09-05T23:38:10.695133Z",
                "level": $level,
                "unlocked_at": "2017-09-05T23:38:10.695133Z",
                "started_at": ${startedAt?.let { "\"$it\"" } ?: "null"},
                "passed_at": ${passedAt?.let { "\"$it\"" } ?: "null"},
                "completed_at": null,
                "abandoned_at": ${abandonedAt?.let { "\"$it\"" } ?: "null"}
              }
            }
        """.trimIndent()

        /** A `GET /level_progressions` collection around [records], offering page [nextPage] next. */
        fun levelProgressions(records: List<String>, nextPage: Int? = null): String {
            val nextUrl = nextPage?.let {
                "\"https://api.wanikani.com/v2/level_progressions?page_after_id=$it\""
            } ?: "null"
            return """{"object":"collection","url":"https://api.wanikani.com/v2/level_progressions",
                "pages":{"per_page":500,"next_url":$nextUrl,"previous_url":null},
                "total_count":${records.size},"data_updated_at":"2017-09-07T17:14:14.491889Z",
                "data":[${records.joinToString(",")}]}"""
        }
    }
}
