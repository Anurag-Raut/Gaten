/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.data

import com.gaten.app.dict.ExampleRepository
import com.gaten.app.rtk.RtkRepository
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.zip.Deflater

class BlockPackTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun writePack(
        file: File,
        entries: List<Pair<ByteArray, ByteArray>>,
        schemaVersion: Int = 2,
        targetBlockBytes: Int = 64
    ) {
        val sorted = entries.sortedWith { a, b -> BlockPack.compareUnsigned(a.first, b.first) }
        val index = mutableListOf<Pair<Int, ByteArray>>()
        val body = ByteArrayOutputStream()
        val blockBuf = ByteArrayOutputStream()
        var firstKey: ByteArray? = null

        fun flush() {
            if (blockBuf.size() == 0) return
            val offset = BlockPack.HEADER_SIZE + body.size()
            val raw = blockBuf.toByteArray()
            val deflater = Deflater(Deflater.BEST_COMPRESSION, true)
            try {
                deflater.setInput(raw)
                deflater.finish()
                val scratch = ByteArray(4096)
                while (!deflater.finished()) {
                    val count = deflater.deflate(scratch)
                    if (count > 0) body.write(scratch, 0, count)
                }
            } finally {
                deflater.end()
            }
            index.add(offset to firstKey!!)
            blockBuf.reset()
            firstKey = null
        }

        for ((key, value) in sorted) {
            val recHeader = ByteBuffer.allocate(6).order(ByteOrder.LITTLE_ENDIAN)
                .putShort(key.size.toShort())
                .putInt(value.size)
                .array()
            val recSize = 6 + key.size + value.size
            if (blockBuf.size() > 0 && blockBuf.size() + recSize > targetBlockBytes) {
                flush()
            }
            if (blockBuf.size() == 0) {
                firstKey = key
            }
            blockBuf.write(recHeader)
            blockBuf.write(key)
            blockBuf.write(value)
        }
        flush()

        val indexBuf = ByteArrayOutputStream()
        for ((offset, fk) in index) {
            val entryHeader = ByteBuffer.allocate(6).order(ByteOrder.LITTLE_ENDIAN)
                .putInt(offset)
                .putShort(fk.size.toShort())
                .array()
            indexBuf.write(entryHeader)
            indexBuf.write(fk)
        }
        val bodyBytes = body.toByteArray()
        val indexBytes = indexBuf.toByteArray()
        val header = ByteBuffer.allocate(BlockPack.HEADER_SIZE).order(ByteOrder.LITTLE_ENDIAN)
            .put(BlockPack.MAGIC)
            .putInt(BlockPack.FORMAT_VERSION)
            .putInt(schemaVersion)
            .putLong((BlockPack.HEADER_SIZE + bodyBytes.size).toLong())
            .putInt(indexBytes.size)
            .putInt(index.size)
            .array()

        file.outputStream().use { out ->
            out.write(header)
            out.write(bodyBytes)
            out.write(indexBytes)
        }
    }

    private fun encodeVarint(value: Long, out: ByteArrayOutputStream) {
        var v = value
        while (true) {
            val b = (v and 0x7F).toInt()
            v = v ushr 7
            if (v != 0L) {
                out.write(b or 0x80)
            } else {
                out.write(b)
                return
            }
        }
    }

    private fun encodeDeltaVarints(ranks: List<Int>): ByteArray {
        val out = ByteArrayOutputStream()
        var prev = 0
        for ((i, rank) in ranks.withIndex()) {
            val delta = if (i == 0) rank else rank - prev
            encodeVarint(delta.toLong(), out)
            prev = rank
        }
        return out.toByteArray()
    }

    private fun packRtkValue(
        keyword: String,
        story: String,
        primitive: String,
        mnemonicsJson: String
    ): ByteArray {
        val out = ByteArrayOutputStream()
        for (field in listOf(keyword, story, primitive, mnemonicsJson)) {
            val bytes = field.toByteArray(Charsets.UTF_8)
            out.write(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(bytes.size).array())
            out.write(bytes)
        }
        return out.toByteArray()
    }

    @Test
    fun multiBlockLookupHandlesBoundariesMissesAndUnsignedByteOrder() {
        val file = tempFolder.newFile("test.pack")
        val entries = listOf(
            byteArrayOf(0x00, 0x00, 0x00, 0x00, 0x00) to "rank0".toByteArray(),
            byteArrayOf(0x00, 0x00, 0x00, 0x00, 0x05) to "rank5".toByteArray(),
            byteArrayOf(0x01) + "a".toByteArray() to "ascii-a".toByteArray(),
            byteArrayOf(0x01) + "z".toByteArray() to "ascii-z".toByteArray(),
            byteArrayOf(0x7F) to "byte-7f".toByteArray(),
            byteArrayOf(0x80.toByte()) to "byte-80".toByteArray(),
            byteArrayOf(0xE3.toByte(), 0x81.toByte(), 0x82.toByte()) to "hiragana-a".toByteArray(),
            byteArrayOf(0xFE.toByte()) to "byte-fe".toByteArray(),
            byteArrayOf(0xFF.toByte()) to "byte-ff".toByteArray(),
            "学校".toByteArray(Charsets.UTF_8) to "school".toByteArray(),
            "勘弁".toByteArray(Charsets.UTF_8) to "pardon".toByteArray(),
            "猫".toByteArray(Charsets.UTF_8) to "cat".toByteArray(),
            "鬱".toByteArray(Charsets.UTF_8) to "gloom".toByteArray()
        )
        writePack(file, entries, schemaVersion = 2, targetBlockBytes = 24)

        BlockPack.openFile(file, expectedSchemaVersion = 2).use { pack ->
            for ((key, value) in entries) {
                assertArrayEquals(value, pack.get(key))
            }
            assertNull(pack.get(byteArrayOf()))
            assertNull(pack.get(byteArrayOf(0x00, 0x00, 0x00, 0x00, 0x03)))
            assertNull(pack.get(byteArrayOf(0x01) + "m".toByteArray()))
            assertNull(pack.get(byteArrayOf(0x7E)))
            assertNull(pack.get(byteArrayOf(0x81.toByte())))
            assertNull(pack.get(byteArrayOf(0xFF.toByte(), 0x00)))
            assertNull(pack.get("𠮷".toByteArray(Charsets.UTF_8)))
        }
    }

    @Test
    fun emptyPackReturnsNull() {
        val file = tempFolder.newFile("empty.pack")
        writePack(file, emptyList(), schemaVersion = 2)
        BlockPack.openFile(file, expectedSchemaVersion = 2).use { pack ->
            assertNull(pack.get(byteArrayOf(1, 2, 3)))
        }
    }

    @Test
    fun concurrentReadsReturnConsistentResults() {
        val file = tempFolder.newFile("concurrent.pack")
        val entries = (0 until 200).map { i ->
            val key = ByteBuffer.allocate(4).order(ByteOrder.BIG_ENDIAN).putInt(i).array()
            val value = "value-$i-${"x".repeat(i % 20)}".toByteArray(Charsets.UTF_8)
            key to value
        }
        writePack(file, entries, schemaVersion = 2, targetBlockBytes = 128)

        BlockPack.openFile(file, expectedSchemaVersion = 2).use { pack ->
            val pool = Executors.newFixedThreadPool(4)
            try {
                val futures = (0 until 8).map { worker ->
                    pool.submit {
                        for (i in 0 until 200) {
                            val idx = (i * 37 + worker * 13) % 200
                            val key = entries[idx].first
                            assertArrayEquals(entries[idx].second, pack.get(key))
                        }
                    }
                }
                futures.forEach { it.get(10, TimeUnit.SECONDS) }
            } finally {
                pool.shutdownNow()
            }
        }
    }

    @Test
    fun deltaVarintAndSentenceHelpersRoundTrip() {
        val ranks = listOf(0, 1, 127, 128, 300, 147_834)
        val encoded = encodeDeltaVarints(ranks)
        assertArrayEquals(ranks.toIntArray(), ExampleRepository.decodeDeltaVarints(encoded, 10))
        assertArrayEquals(intArrayOf(0, 1, 127), ExampleRepository.decodeDeltaVarints(encoded, 3))
        assertArrayEquals(IntArray(0), ExampleRepository.decodeDeltaVarints(encoded, 0))
        assertArrayEquals(IntArray(0), ExampleRepository.decodeDeltaVarints(ByteArray(0), 3))

        val jp = "猫に小判。".toByteArray(Charsets.UTF_8)
        val en = "Cast pearls before swine.".toByteArray(Charsets.UTF_8)
        val sentBytes = ByteBuffer.allocate(2 + jp.size + en.size)
            .order(ByteOrder.LITTLE_ENDIAN)
            .putShort(jp.size.toShort())
            .put(jp)
            .put(en)
            .array()
        val decoded = ExampleRepository.decodeSentence(sentBytes)
        assertEquals("猫に小判。", decoded.japanese)
        assertEquals("Cast pearls before swine.", decoded.english)

        assertArrayEquals(
            byteArrayOf(0, 0x00, 0x02, 0x41, 0x7A.toByte()),
            ExampleRepository.sentenceKey(147_834)
        )

        try {
            ExampleRepository.decodeDeltaVarints(byteArrayOf(0x80.toByte()), 1)
            fail("Expected IOException for truncated varint")
        } catch (_: IOException) {
            // expected
        }
    }

    @Test
    fun rtkDecodeRowRoundTrips() {
        val raw = packRtkValue(
            keyword = "day",
            story = "A *sun* story.",
            primitive = "",
            mnemonicsJson = """[{"index":1,"author":"a","profileUrl":"https://kanji.koohii.com/profile/a","date":"1-1-2020","score":5,"body":"hello"}]"""
        )
        val entry = RtkRepository.decodeRow("日", raw)
        assertEquals("日", entry.character)
        assertEquals("day", entry.keyword)
        assertEquals("A *sun* story.", entry.story)
        assertEquals("", entry.primitive)
        assertEquals(1, entry.mnemonics.size)
        assertEquals("hello", entry.mnemonics[0].body)
    }

    @Test
    fun rejectsInvalidHeaderMagicAndVersions() {
        val shortFile = tempFolder.newFile("short.pack")
        shortFile.writeBytes(ByteArray(16))
        expectIOException { BlockPack.openFile(shortFile, 2) }

        val badMagic = tempFolder.newFile("bad_magic.pack")
        badMagic.writeBytes(ByteArray(32))
        expectIOException { BlockPack.openFile(badMagic, 2) }

        val valid = tempFolder.newFile("valid.pack")
        writePack(valid, listOf("日".toByteArray() to "day".toByteArray()), schemaVersion = 2)
        expectIOException { BlockPack.openFile(valid, expectedSchemaVersion = 99) }

        val badFormat = tempFolder.newFile("bad_format.pack")
        val bytes = valid.readBytes()
        bytes[8] = 2
        badFormat.writeBytes(bytes)
        expectIOException { BlockPack.openFile(badFormat, expectedSchemaVersion = 2) }
    }

    @Test
    fun realPackAssetsRoundTripWhenPresent() {
        val examplesFile = File("src/main/assets/db/examples.pack")
        if (examplesFile.isFile) {
            BlockPack.openFile(examplesFile, ExampleRepository.SCHEMA_VERSION).use { pack ->
                val repo = ExampleRepository(pack)
                for (probe in listOf("勘弁", "猫", "水", "学校", "食べる", "ありがとう")) {
                    val hits = repo.lookup(probe, limit = 3)
                    assertTrue("Expected examples for $probe", hits.isNotEmpty())
                }
                assertTrue(repo.lookup("𠮷", limit = 3).isEmpty())
            }
        }

        val rtkFile = File("src/main/assets/db/rtk.pack")
        if (rtkFile.isFile) {
            BlockPack.openFile(rtkFile, RtkRepository.SCHEMA_VERSION).use { pack ->
                val repo = RtkRepository(pack)
                assertEquals("day", repo.lookup("日")?.keyword)
                assertEquals("one", repo.lookup("一")?.keyword)
                assertEquals("gloom", repo.lookup("鬱")?.keyword)
                assertNotNull(repo.lookup("半"))
                assertEquals(listOf(1, 2, 3, 5), repo.lookup("半")!!.mnemonics.map { it.index })
                assertNull(repo.lookup("𠮷"))
            }
        }
    }

    private fun expectIOException(block: () -> Unit) {
        try {
            block()
            fail("Expected IOException")
        } catch (_: IOException) {
            // expected
        }
    }
}
