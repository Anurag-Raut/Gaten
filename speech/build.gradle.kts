import java.net.HttpURLConnection
import java.net.URI
import java.security.MessageDigest
import org.gradle.api.artifacts.ConfigurablePublishArtifact

plugins {
    alias(libs.plugins.android.asset.pack)
}

assetPack {
    packName.set("speech")
    dynamicDelivery {
        deliveryType.set("fast-follow")
    }
}

val packAssets = "src/main/assets"
val packAssetPath = "speech/reazonspeech"

data class PinnedAsset(val name: String, val url: String, val sha256: String, val size: Long)

val pinnedAssets = listOf(
    PinnedAsset(
        name = "encoder-epoch-99-avg-1.int8.onnx",
        url = "https://huggingface.co/csukuangfj/reazonspeech-k2-v2/resolve/7ebed8f70b8ef67f656aa08e3084e5885202d0e6/" + "encoder-epoch-99-avg-1.int8.onnx",
        sha256 = "2c7bd08a8a99f9ddd0d9e458456577b1f6279214e51426f114f9eced44c54e1d",
        size = 154_670_139L
    ),
    PinnedAsset(
        name = "decoder-epoch-99-avg-1.int8.onnx",
        url = "https://huggingface.co/csukuangfj/reazonspeech-k2-v2/resolve/7ebed8f70b8ef67f656aa08e3084e5885202d0e6/" + "decoder-epoch-99-avg-1.int8.onnx",
        sha256 = "8f0bff94d38797b03b762634ed03211a8e303d06cc4603cdd0cf4199d6eb1485",
        size = 2_959_337L
    ),
    PinnedAsset(
        name = "joiner-epoch-99-avg-1.int8.onnx",
        url = "https://huggingface.co/csukuangfj/reazonspeech-k2-v2/resolve/7ebed8f70b8ef67f656aa08e3084e5885202d0e6/" + "joiner-epoch-99-avg-1.int8.onnx",
        sha256 = "49cc7ea1d3d35a40a27442db5e89996da64bf0e683a903dce76e99e57a12e4de",
        size = 2_696_970L
    ),
    PinnedAsset(
        name = "tokens.txt",
        url = "https://huggingface.co/csukuangfj/reazonspeech-k2-v2/resolve/7ebed8f70b8ef67f656aa08e3084e5885202d0e6/" + "tokens.txt",
        sha256 = "2c3ac659818a48a0c04010e0593bbc4d7c8a24a054340b01131499c05fd52def",
        size = 45_754L
    ),
    PinnedAsset(
        name = "silero_vad_v5.onnx",
        url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/" + "silero_vad_v5.onnx",
        sha256 = "6b99cbfd39246b6706f98ec13c7c50c6b299181f2474fa05cbc8046acc274396",
        size = 2_313_101L
    )
)

val stageSpeechAssets by tasks.registering {
    description = "Fetches and verifies the pinned ReazonSpeech and Silero VAD models into the asset pack."
    val directory = layout.projectDirectory.dir("$packAssets/$packAssetPath")
    outputs.dir(directory)
    outputs.upToDateWhen { false }
    doLast {
        val target = directory.asFile
        target.mkdirs()
        for (asset in pinnedAssets) {
            val destination = File(target, asset.name)
            if (destination.isFile && destination.length() == asset.size &&
                sha256Of(destination) == asset.sha256
            ) {
                logger.lifecycle("speech: ${asset.name} is already staged and verified")
                continue
            }
            logger.lifecycle("speech: fetching ${asset.name} (${asset.size} bytes)")
            fetchPinned(asset, destination)
            logger.lifecycle("speech: staged and verified ${asset.name}")
        }
    }
}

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

configurations.named("packElements") {
    artifacts.forEach { artifact ->
        (artifact as? ConfigurablePublishArtifact)?.builtBy(stageSpeechAssets)
    }
}
