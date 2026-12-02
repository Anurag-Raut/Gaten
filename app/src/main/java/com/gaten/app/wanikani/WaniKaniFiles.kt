/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

package com.gaten.app.wanikani

import java.io.File
import java.io.IOException
import java.security.MessageDigest

/**
 * What the account-scoped files share: where they live, how they are written, and the one lock that
 * orders them.
 *
 * Everything the account owns on this device - the assignment copy, the answers waiting to be sent,
 * the review ledger - sits in `<cache>/account/<fingerprint>/`, where the fingerprint is the SHA-256
 * digest of the token (never the token). Two tokens never share a file, and because the folder is
 * inside the cache, **Disconnect** deleting the cache deletes all of it.
 */
internal object WaniKaniFiles {

    /**
     * One lock for every read-modify-write of an account file in the process. The repository builds a
     * client per call, so the lock cannot live on one; it is held only around file work, never around
     * a request, which is what lets an answer be queued while an earlier one is still being sent.
     */
    val lock = Any()

    /** The folder of the account behind [token]. */
    fun accountDir(cache: File, token: String): File = File(File(cache, ACCOUNT), fingerprint(token))

    /** The SHA-256 digest of [token] as hex, shortened to a file name; a digest, never the token. */
    fun fingerprint(token: String): String =
        MessageDigest.getInstance("SHA-256").digest(token.toByteArray())
            .joinToString("") { "%02x".format(it) }
            .take(FINGERPRINT_CHARS)

    fun read(file: File): String? = try {
        if (file.isFile) file.readText().takeIf { it.isNotBlank() } else null
    } catch (e: IOException) {
        null
    }

    /** Writes through a unique temp file and a rename, so a reader never sees a half-written file. */
    fun write(file: File, text: String): Boolean = try {
        file.parentFile?.mkdirs()
        val temp = File.createTempFile(file.name, PART, file.parentFile)
        try {
            temp.writeText(text)
            if (temp.renameTo(file)) {
                true
            } else {
                file.delete()
                temp.renameTo(file)
            }
        } finally {
            temp.delete()
        }
    } catch (e: IOException) {
        false
    }

    private const val ACCOUNT = "account"
    private const val FINGERPRINT_CHARS = 32
    private const val PART = ".part"
}
