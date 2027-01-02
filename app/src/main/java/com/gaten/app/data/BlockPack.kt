/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.data

import android.content.Context
import android.content.res.AssetFileDescriptor
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.EOFException
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.zip.DataFormatException
import java.util.zip.Inflater

/**
 * Read-only, block-compressed sorted key-value store read directly via [FileChannel] positional
 * reads (zero copy to `filesDir`). Concurrent [get] calls are thread-safe.
 */
class BlockPack private constructor(
    private val channel: FileChannel,
    private val baseOffset: Long,
    private val blockOffsets: LongArray,
    private val firstKeys: Array<ByteArray>,
    private val closeAction: () -> Unit
) : Closeable {

    companion object {
        const val HEADER_SIZE = 32
        const val FORMAT_VERSION = 1
        val MAGIC = "GATENPK\u0000".toByteArray(Charsets.US_ASCII)
        private const val INFLATE_CHUNK_BYTES = 16384

        fun openAsset(
            context: Context,
            assetPath: String,
            expectedSchemaVersion: Int
        ): BlockPack {
            val afd: AssetFileDescriptor = context.assets.openFd(assetPath)
            var input: FileInputStream? = null
            try {
                val length = afd.length
                if (length < 0L) {
                    throw IOException("Asset $assetPath must be stored uncompressed (noCompress)")
                }
                input = afd.createInputStream()
                val stream = input
                return open(stream.channel, afd.startOffset, length, expectedSchemaVersion) {
                    try {
                        stream.close()
                    } finally {
                        afd.close()
                    }
                }
            } catch (e: Throwable) {
                try {
                    input?.close()
                } finally {
                    afd.close()
                }
                throw e
            }
        }

        fun openFile(file: File, expectedSchemaVersion: Int): BlockPack {
            val input = FileInputStream(file)
            try {
                val channel = input.channel
                return open(channel, 0L, channel.size(), expectedSchemaVersion) {
                    input.close()
                }
            } catch (e: Throwable) {
                input.close()
                throw e
            }
        }

        private fun open(
            channel: FileChannel,
            baseOffset: Long,
            length: Long,
            expectedSchemaVersion: Int,
            closeAction: () -> Unit
        ): BlockPack {
            if (length < HEADER_SIZE) {
                throw IOException("BlockPack too short: $length bytes")
            }
            val header = ByteArray(HEADER_SIZE)
            readFully(channel, baseOffset, ByteBuffer.wrap(header))
            for (i in MAGIC.indices) {
                if (header[i] != MAGIC[i]) {
                    throw IOException("Invalid BlockPack magic")
                }
            }
            val formatVersion = readUInt32LE(header, 8)
            if (formatVersion != FORMAT_VERSION.toLong()) {
                throw IOException("Unsupported BlockPack format version: $formatVersion")
            }
            val schemaVersion = readUInt32LE(header, 12)
            if (schemaVersion != expectedSchemaVersion.toLong()) {
                throw IOException(
                    "Unexpected BlockPack schema version: $schemaVersion (expected $expectedSchemaVersion)"
                )
            }
            val indexOffset = readInt64LE(header, 16)
            val indexByteLength = readUInt32LE(header, 24)
            val blockCountLong = readUInt32LE(header, 28)

            if (indexOffset < HEADER_SIZE || indexOffset > length) {
                throw IOException("Invalid BlockPack index offset: $indexOffset (size $length)")
            }
            if (indexByteLength > length - indexOffset) {
                throw IOException("Invalid BlockPack index length: $indexByteLength")
            }
            if (blockCountLong > Int.MAX_VALUE) {
                throw IOException("Unsupported BlockPack block count: $blockCountLong")
            }
            val blockCount = blockCountLong.toInt()
            val indexBytes = ByteArray(indexByteLength.toInt())
            if (indexBytes.isNotEmpty()) {
                readFully(channel, baseOffset + indexOffset, ByteBuffer.wrap(indexBytes))
            }

            val blockOffsets = LongArray(blockCount + 1)
            val firstKeys = Array(blockCount) { ByteArray(0) }
            var pos = 0
            for (i in 0 until blockCount) {
                if (pos + 6 > indexBytes.size) {
                    throw IOException("Truncated BlockPack index at entry $i")
                }
                val offset = readUInt32LE(indexBytes, pos)
                val firstKeyLen = readUInt16LE(indexBytes, pos + 4)
                pos += 6
                if (pos + firstKeyLen > indexBytes.size) {
                    throw IOException("Truncated BlockPack index key at entry $i")
                }
                if (i == 0 && offset != HEADER_SIZE.toLong()) {
                    throw IOException("Invalid first BlockPack block offset: $offset")
                }
                if (i > 0 && offset < blockOffsets[i - 1]) {
                    throw IOException("Non-monotonic BlockPack block offset at entry $i")
                }
                blockOffsets[i] = offset
                firstKeys[i] = indexBytes.copyOfRange(pos, pos + firstKeyLen)
                pos += firstKeyLen
            }
            if (pos != indexBytes.size) {
                throw IOException("Trailing bytes in BlockPack index")
            }
            if (blockCount > 0 && blockOffsets[blockCount - 1] > indexOffset) {
                throw IOException("Last BlockPack block offset exceeds index offset")
            }
            blockOffsets[blockCount] = indexOffset
            return BlockPack(channel, baseOffset, blockOffsets, firstKeys, closeAction)
        }

        private fun readFully(channel: FileChannel, position: Long, dst: ByteBuffer) {
            var pos = position
            while (dst.hasRemaining()) {
                val read = channel.read(dst, pos)
                if (read <= 0) {
                    throw EOFException("Unexpected EOF in BlockPack at offset $pos")
                }
                pos += read
            }
        }

        internal fun readUInt16LE(buf: ByteArray, offset: Int): Int =
            (buf[offset].toInt() and 0xFF) or
                ((buf[offset + 1].toInt() and 0xFF) shl 8)

        internal fun readUInt32LE(buf: ByteArray, offset: Int): Long =
            (buf[offset].toLong() and 0xFF) or
                ((buf[offset + 1].toLong() and 0xFF) shl 8) or
                ((buf[offset + 2].toLong() and 0xFF) shl 16) or
                ((buf[offset + 3].toLong() and 0xFF) shl 24)

        internal fun readInt64LE(buf: ByteArray, offset: Int): Long =
            (buf[offset].toLong() and 0xFF) or
                ((buf[offset + 1].toLong() and 0xFF) shl 8) or
                ((buf[offset + 2].toLong() and 0xFF) shl 16) or
                ((buf[offset + 3].toLong() and 0xFF) shl 24) or
                ((buf[offset + 4].toLong() and 0xFF) shl 32) or
                ((buf[offset + 5].toLong() and 0xFF) shl 40) or
                ((buf[offset + 6].toLong() and 0xFF) shl 48) or
                ((buf[offset + 7].toLong() and 0xFF) shl 56)

        internal fun compareUnsigned(a: ByteArray, b: ByteArray): Int =
            compareUnsignedRange(a, 0, a.size, b)

        private fun compareUnsignedRange(
            buf: ByteArray,
            offset: Int,
            length: Int,
            target: ByteArray
        ): Int {
            val minLen = minOf(length, target.size)
            for (i in 0 until minLen) {
                val diff = (buf[offset + i].toInt() and 0xFF) - (target[i].toInt() and 0xFF)
                if (diff != 0) return diff
            }
            return length - target.size
        }
    }

    fun get(key: ByteArray): ByteArray? {
        val blockIndex = findBlock(key)
        if (blockIndex < 0) return null
        val block = inflateBlock(blockIndex)
        var pos = 0
        while (pos < block.size) {
            if (pos + 6 > block.size) {
                throw IOException("Corrupt BlockPack record header at $pos")
            }
            val keyLen = readUInt16LE(block, pos)
            val valLenLong = readUInt32LE(block, pos + 2)
            val keyPos = pos + 6
            val valPosLong = keyPos.toLong() + keyLen
            val nextPosLong = valPosLong + valLenLong
            if (nextPosLong > block.size.toLong()) {
                throw IOException("Corrupt BlockPack record length at $pos")
            }
            val cmp = compareUnsignedRange(block, keyPos, keyLen, key)
            if (cmp == 0) {
                val valPos = valPosLong.toInt()
                return block.copyOfRange(valPos, nextPosLong.toInt())
            }
            if (cmp > 0) return null
            pos = nextPosLong.toInt()
        }
        return null
    }

    private fun findBlock(key: ByteArray): Int {
        var lo = 0
        var hi = firstKeys.size - 1
        var result = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            if (compareUnsigned(firstKeys[mid], key) <= 0) {
                result = mid
                lo = mid + 1
            } else {
                hi = mid - 1
            }
        }
        return result
    }

    private fun inflateBlock(blockIndex: Int): ByteArray {
        val start = blockOffsets[blockIndex]
        val compressedLenLong = blockOffsets[blockIndex + 1] - start
        if (compressedLenLong < 0L || compressedLenLong > Int.MAX_VALUE - 1) {
            throw IOException("Invalid compressed block size: $compressedLenLong")
        }
        val compressedLen = compressedLenLong.toInt()
        // Android/JDK Inflater(true) requires one trailing dummy byte for raw DEFLATE input.
        val compressed = ByteArray(compressedLen + 1)
        readFully(channel, baseOffset + start, ByteBuffer.wrap(compressed, 0, compressedLen))

        val inflater = Inflater(true)
        try {
            inflater.setInput(compressed, 0, compressedLen + 1)
            val out = ByteArrayOutputStream(INFLATE_CHUNK_BYTES)
            val scratch = ByteArray(INFLATE_CHUNK_BYTES)
            while (!inflater.finished()) {
                val count = inflater.inflate(scratch)
                if (count > 0) {
                    out.write(scratch, 0, count)
                } else if (inflater.needsDictionary() || inflater.needsInput()) {
                    throw IOException("Truncated DEFLATE block $blockIndex")
                }
            }
            return out.toByteArray()
        } catch (e: DataFormatException) {
            throw IOException("Corrupt DEFLATE block $blockIndex", e)
        } finally {
            inflater.end()
        }
    }

    override fun close() {
        closeAction()
    }
}
