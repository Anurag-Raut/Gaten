/*
 * Gaten
 * Copyright (C) 2026 Anurag Raut
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest
import org.gradle.api.artifacts.ConfigurablePublishArtifact

/**
 * The `ppocr` on-demand asset pack: the optional PP-OCRv6 Medium recognition model, its
 * dictionary and the optional PP-OCRv6 Medium detector, delivered by Google Play instead of an
 * in-app download.
 *
 * The pack is this module's `src/main/assets/pp-ocr/medium/…`, which Google Play serves verbatim;
 * `ocr/PpOcrPack.kt` in the app reads it back through `AssetPackLocation.assetsPath()`. Nothing here
 * is committed — the weights are fetched and verified by [stagePpOcrAssets] into the pack, and the
 * staged path is gitignored — and the pack reaches a device only inside an app bundle (built with
 * `-PplayBundle=true`), never an APK.
 *
 * The module is only in the build graph when `-PplayBundle=true` (settings.gradle.kts), so an APK
 * build never evaluates it and never needs these files or a network.
 */
plugins {
    alias(libs.plugins.android.asset.pack)
}

assetPack {
    packName.set("ppocr")
    dynamicDelivery {
        // Downloaded only when the user requests it: the model is optional and nothing at launch
        // depends on it, so Play must not fetch it automatically after install.
        deliveryType.set("on-demand")
    }
}

/** The pack's asset root, and the path the app reads inside it. */
val packAssets = "src/main/assets"
val packAssetPath = "pp-ocr/medium"

/**
 * One file the pack must ship: the pinned upstream source, and what the staged copy must be. These
 * hashes are the ones recorded in docs/ocr-engines.md; the app trusts a pack file by size alone
 * because this task verified its hash here, at build time.
 */
data class SplitOutput(
    val graphSize: Long,
    val graphSha256: String,
    val dataSize: Long,
    val dataSha256: String
)

data class PinnedAsset(
    val name: String,
    val url: String,
    val sha256: String,
    val size: Long,
    val split: SplitOutput? = null
)

/**
 * Gaten's PP-OCRv6 medium recogniser (PaddlePaddle's official model fine-tuned with the 249 JMdict
 * kanji its dictionary lacks, published as a Gaten GitHub release), the dictionary it decodes
 * through, and PaddlePaddle's optional detector that finds the lines the recogniser reads. How the
 * recogniser was made and evaluated is in tools/ocr-train/RESULTS-v1.md and the release's
 * MODEL_CARD.md.
 */
val pinnedAssets = listOf(
    PinnedAsset(
        name = "rec.onnx",
        url = "https://github.com/Anurag-Raut/Gaten/releases/download/ocr-model-ppocrv6-medium-ja-v1/" + "rec.onnx",
        sha256 = "9ff69cbfa76011081ec8074fc775133e82438a47563f5f052a61b815984b6d48",
        size = 76_757_745L,
        split = SplitOutput(
            graphSize = 138_214L,
            graphSha256 = "1c5e045d583aa8c25d9f41fb902871b9cec2aa47dbb10e60d3a7234b79f70d33",
            dataSize = 76_750_080L,
            dataSha256 = "af6a11d4c71abff45bdf2959766833d4c49f30ed0f9fed5b54b9080dc998fcb9"
        )
    ),
    PinnedAsset(
        name = "dict.txt",
        url = "https://github.com/Anurag-Raut/Gaten/releases/download/ocr-model-ppocrv6-medium-ja-v1/" + "dict.txt",
        sha256 = "8c68d48914fb8feb5197909a24a9b8c0eca010ca64118308d12e5ec557864eeb",
        size = 75_943L
    ),
    PinnedAsset(
        name = "det.onnx",
        url = "https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_det_onnx/resolve/" +
            "61323801669c338b7891481ec7bac61ce31b576a/inference.onnx",
        sha256 = "eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1",
        size = 62_032_837L,
        split = SplitOutput(
            graphSize = 110_048L,
            graphSha256 = "76fc50416079f5f9c16ccc2ef484fe31bb6378571a30144e299a29a22d2505fc",
            dataSize = 62_074_880L,
            dataSha256 = "2299003b479f3a03f73a44afd41cd8737d463da2883c91926a9a653304a6b454"
        )
    )
)

/**
 * Puts the pinned files into the pack's assets, fetching only what is missing or wrong.
 *
 * A file already at its pinned size and SHA-256 is left alone, so a staged pack (and a rebuilt
 * bundle) needs the network once. Anything fetched is written to a `.part` beside its destination
 * and renamed only after its size and hash are checked, so an interrupted fetch can never leave a
 * half-written model looking staged. The task never counts as up to date: the size/hash check is the
 * authority, not a timestamp, and it is what also rejects a replaced or truncated local file.
 */
val stagePpOcrAssets by tasks.registering {
    description = "Fetches and verifies the pinned PP-OCRv6 Medium model into the asset pack."
    val directory = layout.projectDirectory.dir("$packAssets/$packAssetPath")
    val splitterScript = rootProject.layout.projectDirectory.file("tools/split_onnx_weights.py")
    outputs.dir(directory)
    outputs.upToDateWhen { false }
    doLast {
        val target = directory.asFile
        target.mkdirs()
        for (asset in pinnedAssets) {
            val destination = File(target, asset.name)
            val split = asset.split
            if (split == null) {
                if (hasPinnedContent(destination, asset.size, asset.sha256)) {
                    logger.lifecycle("ppocr: ${asset.name} is already staged and verified")
                    continue
                }
                logger.lifecycle("ppocr: fetching ${asset.name} (${asset.size} bytes)")
                fetchPinned(asset, destination)
                logger.lifecycle("ppocr: staged and verified ${asset.name}")
                continue
            }

            val dataDestination = File(target, "${asset.name}.data")
            if (hasPinnedContent(destination, split.graphSize, split.graphSha256) &&
                hasPinnedContent(dataDestination, split.dataSize, split.dataSha256)
            ) {
                logger.lifecycle("ppocr: ${asset.name} + ${dataDestination.name} are already staged and verified")
                continue
            }

            val upstreamTemp = File(target, "${asset.name}.upstream.tmp")
            try {
                logger.lifecycle("ppocr: fetching ${asset.name} (${asset.size} bytes)")
                fetchPinned(asset, upstreamTemp)
                splitOnnx(splitterScript.asFile, upstreamTemp, destination)
                if (!hasPinnedContent(destination, split.graphSize, split.graphSha256) ||
                    !hasPinnedContent(dataDestination, split.dataSize, split.dataSha256)
                ) {
                    destination.delete()
                    dataDestination.delete()
                    throw GradleException("Split output mismatch for ${asset.name}")
                }
                logger.lifecycle("ppocr: staged and verified ${asset.name} + ${dataDestination.name}")
            } finally {
                upstreamTemp.delete()
            }
        }
    }
}

/** Streams one file to a `.part` beside its destination, verifies it, then renames it into place. */
fun fetchPinned(asset: PinnedAsset, destination: File) {
    val part = File(destination.parentFile, "${destination.name}.part")
    part.delete()
    try {
        var current = URI(asset.url).toURL()
        val protocol = current.protocol
        var hops = 0
        while (true) {
            val connection = current.openConnection() as HttpURLConnection
            try {
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 30_000
                connection.readTimeout = 60_000
                connection.requestMethod = "GET"
                val status = connection.responseCode
                if (status in 300..399) {
                    val location = connection.getHeaderField("Location")
                        ?: throw GradleException("Redirect without a Location from $current")
                    if (++hops > 5) throw GradleException("Too many redirects for ${asset.name}")
                    val next = current.toURI().resolve(location).toURL()
                    if (next.protocol != protocol) {
                        throw GradleException("Redirect from $protocol to ${next.protocol} refused")
                    }
                    current = next
                    continue
                }
                if (status !in 200..299) throw GradleException("HTTP $status from $current")
                val digest = MessageDigest.getInstance("SHA-256")
                var total = 0L
                connection.inputStream.use { input ->
                    part.outputStream().use { output ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            val read = input.read(buffer)
                            if (read < 0) break
                            output.write(buffer, 0, read)
                            digest.update(buffer, 0, read)
                            total += read
                        }
                    }
                }
                if (total != asset.size) {
                    throw GradleException(
                        "Expected ${asset.size} bytes for ${asset.name}, received $total"
                    )
                }
                if (!digest.digest().toHex().equals(asset.sha256, ignoreCase = true)) {
                    throw GradleException("Checksum mismatch for ${asset.name}")
                }
            } finally {
                connection.disconnect()
            }
            break
        }
        if (!part.renameTo(destination)) {
            throw GradleException("Could not install ${asset.name}")
        }
    } catch (e: Throwable) {
        part.delete()
        throw e
    }
}

fun hasPinnedContent(file: File, expectedSize: Long, expectedSha256: String): Boolean =
    file.isFile && file.length() == expectedSize &&
        sha256Of(file).equals(expectedSha256, ignoreCase = true)

fun splitOnnx(script: File, source: File, destination: File) {
    val process = ProcessBuilder("python3", script.absolutePath, source.absolutePath, destination.absolutePath)
        .redirectErrorStream(true)
        .start()
    val output = process.inputStream.bufferedReader().use { it.readText() }
    val exitCode = process.waitFor()
    if (exitCode != 0) {
        throw GradleException("Failed to split ${destination.name} (exit $exitCode): $output")
    }
}

/** The file's SHA-256 as lowercase hex. */
fun sha256Of(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            digest.update(buffer, 0, read)
        }
    }
    return digest.digest().toHex()
}

fun ByteArray.toHex(): String {
    val hex = CharArray(size * 2)
    for (index in indices) {
        val value = this[index].toInt() and 0xFF
        hex[index * 2] = "0123456789abcdef"[value ushr 4]
        hex[index * 2 + 1] = "0123456789abcdef"[value and 0x0F]
    }
    return String(hex)
}

/*
 * The asset-pack plugin publishes `src/main/assets` as its consumed `packElements` artifact but
 * registers no producer for it, so Gradle would otherwise be free to hand the bundle an empty pack.
 * Attaching the staging task to that artifact is what makes it a real dependency of the bundle —
 * and of nothing else, since only a bundle build consumes the pack at all.
 */
configurations.named("packElements") {
    artifacts.forEach { artifact ->
        (artifact as? ConfigurablePublishArtifact)?.builtBy(stagePpOcrAssets)
    }
}
