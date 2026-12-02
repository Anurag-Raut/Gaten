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

/**
 * The reader's own meaning synonyms for a subject: WaniKani's `study_materials`. A synonym is judged
 * exactly like an accepted meaning, so the review needs them before the first prompt; they are read
 * for the subjects in the queue and kept per account, so a review with no connection still honours them.
 */
data class WaniKaniStudyMaterial(
    /** WaniKani's id for the study material, which is what an update is addressed to. */
    val id: Int,
    val subjectId: Int,
    val meaningSynonyms: List<String>
)

/** What reading the synonyms for a queue answered. */
sealed interface WaniKaniStudyMaterialsRead {
    /** Synonyms by subject id; a subject with none is simply absent. [offline] when the stored copy answered. */
    data class Available(
        val bySubject: Map<Int, WaniKaniStudyMaterial>,
        val offline: Boolean
    ) : WaniKaniStudyMaterialsRead

    data object NeedsToken : WaniKaniStudyMaterialsRead
    data object AuthRejected : WaniKaniStudyMaterialsRead
    data class Unreachable(val failure: WaniKaniFailure, val retryAfterSeconds: Long? = null) : WaniKaniStudyMaterialsRead
}

/** What changing a subject's synonyms answered. */
sealed interface WaniKaniSynonymWrite {
    /** WaniKani accepted it; [synonyms] is the list it now holds. */
    data class Saved(val studyMaterial: WaniKaniStudyMaterial) : WaniKaniSynonymWrite

    /** The synonym was already on the list (ignoring case), so nothing was sent. */
    data class Unchanged(val studyMaterial: WaniKaniStudyMaterial?) : WaniKaniSynonymWrite

    data object NeedsToken : WaniKaniSynonymWrite

    /**
     * 401 or 403. The token cannot write study materials: it lacks the `study_materials` create/update
     * permission, or WaniKani no longer accepts it. The API does not say which, so the UI states both.
     */
    data object Refused : WaniKaniSynonymWrite

    data class Failed(val failure: WaniKaniFailure, val retryAfterSeconds: Long? = null) : WaniKaniSynonymWrite
}

/** Study materials as WaniKani sends them: one resource, or a collection of them. */
internal fun decodeStudyMaterial(resource: JSONObject): WaniKaniStudyMaterial? {
    if (resource.optString("object", "study_material") != "study_material") return null
    val data = resource.optJSONObject("data") ?: return null
    val id = resource.optInt("id", 0)
    val subjectId = data.optInt("subject_id", 0)
    if (id <= 0 || subjectId <= 0) return null
    val synonyms = data.optJSONArray("meaning_synonyms") ?: JSONArray()
    return WaniKaniStudyMaterial(
        id, subjectId,
        (0 until synonyms.length()).mapNotNull { synonyms.optString(it, "").trim().takeIf { s -> s.isNotEmpty() } }
    )
}

/** Null when [body] is not a study-materials collection; a resource that cannot be read fails the whole page. */
internal fun decodeStudyMaterialCollection(body: String): List<WaniKaniStudyMaterial>? = try {
    val data = JSONObject(body).optJSONArray("data")
    if (data == null) null else {
        val list = ArrayList<WaniKaniStudyMaterial>(data.length())
        var ok = true
        for (i in 0 until data.length()) {
            val material = data.optJSONObject(i)?.let(::decodeStudyMaterial)
            if (material == null) { ok = false; break }
            list.add(material)
        }
        if (ok) list else null
    }
} catch (e: JSONException) {
    null
}

/** One study material from the body of a `POST` or `PUT`. */
internal fun decodeStudyMaterialResource(body: String): WaniKaniStudyMaterial? = try {
    decodeStudyMaterial(JSONObject(body))
} catch (e: JSONException) {
    null
}

/** Synonyms that differ only by case or surrounding space are one synonym. */
internal fun sameSynonym(a: String, b: String): Boolean = a.trim().equals(b.trim(), ignoreCase = true)

/** The per-account copy of the synonyms last read or written. */
internal class WaniKaniStudyMaterialStore(private val file: File) {

    fun read(): Map<Int, WaniKaniStudyMaterial> = synchronized(WaniKaniFiles.lock) {
        val text = WaniKaniFiles.read(file) ?: return emptyMap()
        try {
            val array = JSONArray(text)
            (0 until array.length()).mapNotNull { array.optJSONObject(it) }.mapNotNull { o ->
                val synonyms = o.optJSONArray("s") ?: JSONArray()
                val id = o.optInt("id", 0)
                val subject = o.optInt("subject", 0)
                if (id <= 0 || subject <= 0) null
                else WaniKaniStudyMaterial(id, subject, (0 until synonyms.length()).map { synonyms.optString(it) })
            }.associateBy { it.subjectId }
        } catch (e: JSONException) {
            emptyMap()
        }
    }

    /** Replaces what is known about [asked] subjects with [fresh]; subjects not asked about are kept. */
    fun update(asked: Collection<Int>, fresh: Collection<WaniKaniStudyMaterial>): Boolean =
        synchronized(WaniKaniFiles.lock) {
            val merged = read().filterKeys { it !in asked }.toMutableMap()
            fresh.forEach { merged[it.subjectId] = it }
            write(merged.values)
        }

    fun put(material: WaniKaniStudyMaterial): Boolean = update(listOf(material.subjectId), listOf(material))

    private fun write(materials: Collection<WaniKaniStudyMaterial>): Boolean {
        val array = JSONArray()
        materials.forEach {
            array.put(
                JSONObject().put("id", it.id).put("subject", it.subjectId).put("s", JSONArray(it.meaningSynonyms))
            )
        }
        return WaniKaniFiles.write(file, array.toString())
    }
}

/** Reads the synonyms for [subjectIds], at most [SUBJECT_CHUNK] ids to a request, every page of each. */
internal suspend fun WaniKaniApi.readStudyMaterials(
    subjectIds: List<Int>,
    token: String
): ChunkedRead<WaniKaniStudyMaterial> {
    val items = ArrayList<WaniKaniStudyMaterial>()
    for (chunk in subjectIds.distinct().chunked(SUBJECT_CHUNK)) {
        when (val read = getAllPages("study_materials", listOf("subject_ids" to chunk.joinToString(",")), token)) {
            is PagedRead.Complete -> for (body in read.bodies) {
                items.addAll(decodeStudyMaterialCollection(body) ?: return ChunkedRead.Failed(WaniKaniFailure.MALFORMED))
            }
            PagedRead.Unauthorized -> return ChunkedRead.Unauthorized
            is PagedRead.Failed -> return ChunkedRead.Failed(read.failure, read.retryAfterSeconds)
        }
    }
    return ChunkedRead.Complete(items)
}

/**
 * Changes a subject's synonym list by [change], sending only the merged list.
 *
 * The list is read from WaniKani first, not taken from the device's copy, so a synonym added on the
 * website since is part of what is sent rather than overwritten. A failed read stops the write: sending
 * a list built from a stale copy is how synonyms get lost. With no study material the list is created
 * (`POST /study_materials`), otherwise updated (`PUT /study_materials/<id>`).
 */
internal suspend fun WaniKaniApi.writeSynonyms(
    subjectId: Int,
    token: String,
    store: WaniKaniStudyMaterialStore,
    change: (List<String>) -> List<String>
): WaniKaniSynonymWrite {
    if (subjectId <= 0) return WaniKaniSynonymWrite.Failed(WaniKaniFailure.MALFORMED)
    val current = when (val read = readStudyMaterials(listOf(subjectId), token)) {
        is ChunkedRead.Complete -> read.items.firstOrNull { it.subjectId == subjectId }
        ChunkedRead.Unauthorized -> return WaniKaniSynonymWrite.Refused
        is ChunkedRead.Failed -> return WaniKaniSynonymWrite.Failed(read.failure, read.retryAfterSeconds)
    }
    val before = current?.meaningSynonyms.orEmpty()
    val after = change(before)
    if (after == before) {
        current?.let { store.put(it) }
        return WaniKaniSynonymWrite.Unchanged(current)
    }
    val list = JSONArray(after).toString()
    val fetch = if (current == null) {
        post("study_materials", """{"study_material":{"subject_id":$subjectId,"meaning_synonyms":$list}}""", token)
    } else {
        put("study_materials/${current.id}", """{"study_material":{"meaning_synonyms":$list}}""", token)
    }
    return when (fetch) {
        is WaniKaniFetch.Body -> {
            val saved = decodeStudyMaterialResource(fetch.text)
                ?: return WaniKaniSynonymWrite.Failed(WaniKaniFailure.MALFORMED)
            store.put(saved)
            WaniKaniSynonymWrite.Saved(saved)
        }
        WaniKaniFetch.Unauthorized -> WaniKaniSynonymWrite.Refused
        WaniKaniFetch.NotFound -> WaniKaniSynonymWrite.Failed(WaniKaniFailure.SERVER)
        is WaniKaniFetch.Failed -> WaniKaniSynonymWrite.Failed(fetch.failure, fetch.retryAfterSeconds)
    }
}
