/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.wanikani

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.net.URI

/**
 * The reader's meaning synonyms (`study_materials`): read for a queue in chunks and pages, kept per
 * account, merged before they are written so synonyms added on the website survive, and a token that
 * cannot write is reported as such. The API is stood in for with the documented payload shapes.
 */
class WaniKaniStudyMaterialsTest {

    @get:Rule
    val folder = TemporaryFolder()

    private val dir by lazy { File(folder.root, "wanikani") }

    private fun client(api: WaniKaniApi, token: String? = TOKEN) =
        WaniKaniClient(dir, Credentials(token), api) { 0L }

    // ------------------------------------------------------------------------------------ reading

    @Test
    fun `synonyms are read for the subjects asked about, at most 100 ids a request`() = runBlocking {
        val api = StudyApi()
        api.materials = { ids -> ids.filter { it % 2 == 0 }.map { material(it * 10, it, listOf("syn$it")) } }

        val read = client(api).studyMaterials((1..250).toList()) as WaniKaniStudyMaterialsRead.Available

        assertEquals(listOf(100, 100, 50), api.reads.map { it.size })
        assertEquals((1..250).filter { it % 2 == 0 }.toSet(), read.bySubject.keys)
        assertEquals(listOf("syn4"), read.bySubject.getValue(4).meaningSynonyms)
        assertTrue(!read.offline)
    }

    @Test
    fun `a collection that spans pages is read to its end`() = runBlocking {
        val api = StudyApi()
        api.pageTwo = collection(listOf(material(2, 20, listOf("b"))), next = null)
        api.firstPage = collection(listOf(material(1, 10, listOf("a"))), next = "$API/study_materials?page_after_id=1")

        val read = client(api).studyMaterials(listOf(10, 20)) as WaniKaniStudyMaterialsRead.Available

        assertEquals(setOf(10, 20), read.bySubject.keys)
        assertEquals(listOf("$API/study_materials?page_after_id=1"), api.urls)
    }

    @Test
    fun `the copy on the device answers when WaniKani cannot be reached, and says so`() = runBlocking {
        val api = StudyApi()
        api.materials = { listOf(material(7, 70, listOf("kept"))) }
        client(api).studyMaterials(listOf(70))

        api.failure = WaniKaniFetch.Failed(WaniKaniFailure.OFFLINE)
        val read = client(api).studyMaterials(listOf(70, 71)) as WaniKaniStudyMaterialsRead.Available

        assertTrue(read.offline)
        assertEquals(listOf("kept"), read.bySubject.getValue(70).meaningSynonyms)
    }

    @Test
    fun `with nothing stored a failed read is the failure, and a rejected token is its own answer`() = runBlocking {
        val api = StudyApi()
        api.failure = WaniKaniFetch.Failed(WaniKaniFailure.TIMEOUT)
        assertEquals(
            WaniKaniStudyMaterialsRead.Unreachable(WaniKaniFailure.TIMEOUT),
            client(api).studyMaterials(listOf(1))
        )
        api.failure = WaniKaniFetch.Unauthorized
        assertEquals(WaniKaniStudyMaterialsRead.AuthRejected, client(api).studyMaterials(listOf(1)))
        assertEquals(WaniKaniStudyMaterialsRead.NeedsToken, client(api, token = null).studyMaterials(listOf(1)))
    }

    @Test
    fun `a body that is not study materials fails the read as malformed`() = runBlocking {
        val api = StudyApi()
        api.firstPage = """{"object":"collection","data":[{"id":1,"object":"study_material","data":{}}]}"""
        assertEquals(
            WaniKaniStudyMaterialsRead.Unreachable(WaniKaniFailure.MALFORMED),
            client(api).studyMaterials(listOf(1))
        )
    }

    // ------------------------------------------------------------------------------------ writing

    @Test
    fun `adding a synonym keeps the ones the website already holds and updates in place`() = runBlocking {
        val api = StudyApi()
        // The device's copy is stale: the website now also has "from the site".
        api.materials = { listOf(material(55, 5, listOf("old", "from the site"))) }

        val write = client(api).addSynonym(5, "  hill ") as WaniKaniSynonymWrite.Saved

        assertEquals(listOf("PUT study_materials/55"), api.writes.map { it.first })
        val sent = JSONObject(api.writes.single().second).getJSONObject("study_material")
        assertEquals(listOf("old", "from the site", "hill"), sent.getJSONArray("meaning_synonyms").let { a -> (0 until a.length()).map(a::getString) })
        assertTrue("an update sends the list only", !sent.has("subject_id"))
        assertEquals(listOf("old", "from the site", "hill"), write.studyMaterial.meaningSynonyms)
    }

    @Test
    fun `a subject with no study material gets one created`() = runBlocking {
        val api = StudyApi()

        val write = client(api).addSynonym(9, "knoll") as WaniKaniSynonymWrite.Saved

        assertEquals(listOf("POST study_materials"), api.writes.map { it.first })
        val sent = JSONObject(api.writes.single().second).getJSONObject("study_material")
        assertEquals(9, sent.getInt("subject_id"))
        assertEquals("knoll", sent.getJSONArray("meaning_synonyms").getString(0))
        assertEquals(listOf("knoll"), write.studyMaterial.meaningSynonyms)
        // What was written is what the next offline read finds.
        api.failure = WaniKaniFetch.Failed(WaniKaniFailure.OFFLINE)
        val read = client(api).studyMaterials(listOf(9)) as WaniKaniStudyMaterialsRead.Available
        assertEquals(listOf("knoll"), read.bySubject.getValue(9).meaningSynonyms)
    }

    @Test
    fun `a synonym already on the list, in any case, is not sent again`() = runBlocking {
        val api = StudyApi()
        api.materials = { listOf(material(55, 5, listOf("Hill"))) }

        val write = client(api).addSynonym(5, "hill")

        assertTrue(write is WaniKaniSynonymWrite.Unchanged)
        assertEquals(emptyList<Pair<String, String>>(), api.writes)
    }

    @Test
    fun `removing a synonym sends the rest of the website's list`() = runBlocking {
        val api = StudyApi()
        api.materials = { listOf(material(55, 5, listOf("hill", "knoll"))) }

        val write = client(api).removeSynonym(5, "HILL") as WaniKaniSynonymWrite.Saved

        assertEquals(listOf("knoll"), write.studyMaterial.meaningSynonyms)
        assertEquals(listOf("PUT study_materials/55"), api.writes.map { it.first })
    }

    @Test
    fun `a token that cannot write study materials is refused, and nothing is stored`() = runBlocking {
        val api = StudyApi()
        api.writeFailure = WaniKaniFetch.Unauthorized

        assertEquals(WaniKaniSynonymWrite.Refused, client(api).addSynonym(5, "hill"))

        api.failure = WaniKaniFetch.Failed(WaniKaniFailure.OFFLINE)
        assertTrue(
            "the refused synonym is not remembered",
            (client(api).studyMaterials(listOf(5)) as WaniKaniStudyMaterialsRead.Unreachable).failure == WaniKaniFailure.OFFLINE
        )
    }

    @Test
    fun `a failed read before the write stops it, rather than sending a list built blind`() = runBlocking {
        val api = StudyApi()
        api.failure = WaniKaniFetch.Failed(WaniKaniFailure.OFFLINE)

        val write = client(api).addSynonym(5, "hill")

        assertEquals(WaniKaniSynonymWrite.Failed(WaniKaniFailure.OFFLINE), write)
        assertEquals(emptyList<Pair<String, String>>(), api.writes)
    }

    @Test
    fun `an empty synonym or no token sends nothing`() = runBlocking {
        val api = StudyApi()
        assertEquals(WaniKaniSynonymWrite.Failed(WaniKaniFailure.MALFORMED), client(api).addSynonym(5, "   "))
        assertEquals(WaniKaniSynonymWrite.NeedsToken, client(api, token = null).addSynonym(5, "hill"))
        assertEquals(emptyList<Pair<String, String>>(), api.writes)
    }

    // ------------------------------------------------------------------------------------ helpers

    private fun material(id: Int, subjectId: Int, synonyms: List<String>): String = """
        {"id":$id,"object":"study_material","url":"$API/study_materials/$id","data_updated_at":"2018-05-13T03:34:54.000000Z",
         "data":{"created_at":"2017-09-05T23:41:28.000000Z","subject_id":$subjectId,"subject_type":"vocabulary",
         "meaning_note":null,"reading_note":null,"meaning_synonyms":[${synonyms.joinToString(",") { "\"$it\"" }}]}}
    """.trimIndent()

    private fun collection(resources: List<String>, next: String?): String = """
        {"object":"collection","url":"$API/study_materials","pages":{"per_page":500,
         "next_url":${if (next == null) "null" else "\"$next\""},"previous_url":null},
         "total_count":${resources.size},"data_updated_at":"2018-05-13T03:34:54.000000Z","data":[${resources.joinToString(",")}]}
    """.trimIndent()

    private inner class StudyApi : WaniKaniApi() {
        var materials: (List<Int>) -> List<String> = { emptyList() }
        var firstPage: String? = null
        var pageTwo: String? = null
        var failure: WaniKaniFetch? = null
        var writeFailure: WaniKaniFetch? = null

        val reads = mutableListOf<List<Int>>()
        val urls = mutableListOf<String>()
        val writes = mutableListOf<Pair<String, String>>()

        override suspend fun get(path: String, query: List<Pair<String, String>>, token: String): WaniKaniFetch {
            failure?.let { return it }
            check(path == "study_materials") { path }
            val ids = query.first { it.first == "subject_ids" }.second.split(",").map { it.toInt() }
            reads += ids
            return WaniKaniFetch.Body(firstPage ?: collection(materials(ids), next = null))
        }

        override suspend fun getUrl(url: String, token: String): WaniKaniFetch {
            if (!WaniKaniPolicy.isAllowedApiUrl(URI(url))) return WaniKaniFetch.Failed(WaniKaniFailure.MALFORMED)
            urls += url
            return WaniKaniFetch.Body(pageTwo ?: collection(emptyList(), next = null))
        }

        override suspend fun post(path: String, body: String, token: String): WaniKaniFetch {
            writes += "POST $path" to body
            writeFailure?.let { return it }
            val sent = JSONObject(body).getJSONObject("study_material")
            val synonyms = sent.getJSONArray("meaning_synonyms").let { a -> (0 until a.length()).map(a::getString) }
            return WaniKaniFetch.Body(material(900, sent.getInt("subject_id"), synonyms))
        }

        override suspend fun put(path: String, body: String, token: String): WaniKaniFetch {
            writes += "PUT $path" to body
            writeFailure?.let { return it }
            val sent = JSONObject(body).getJSONObject("study_material")
            val synonyms = sent.getJSONArray("meaning_synonyms").let { a -> (0 until a.length()).map(a::getString) }
            val id = path.substringAfterLast('/').toInt()
            return WaniKaniFetch.Body(material(id, id / 11, synonyms))
        }
    }

    private class Credentials(private var stored: String?) : WaniKaniCredentials {
        override fun hasToken(): Boolean = stored != null
        override fun read(): String? = stored
        override fun save(token: String): Boolean {
            stored = token
            return true
        }

        override fun clear(): Boolean {
            stored = null
            return true
        }
    }

    private companion object {
        const val API = "https://api.wanikani.com/v2"
        const val TOKEN = "0123456789abcdef0123456789abcdef"
    }
}
