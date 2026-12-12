package com.gaten.app.captions

import android.app.Activity
import android.content.Context
import android.util.Log
import com.gaten.app.PlayInstall
import com.google.android.gms.tasks.Task
import com.google.android.play.core.assetpacks.AssetPackManager
import com.google.android.play.core.assetpacks.AssetPackManagerFactory
import com.google.android.play.core.assetpacks.AssetPackState
import com.google.android.play.core.assetpacks.AssetPackStateUpdateListener
import com.google.android.play.core.assetpacks.model.AssetPackStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal data class SpeechPackState(
    val status: Int = AssetPackStatus.UNKNOWN,
    val bytesDownloaded: Long = 0L,
    val totalBytesToDownload: Long = 0L
) {
    val isActivelyTransferring: Boolean
        get() = status == AssetPackStatus.PENDING ||
            status == AssetPackStatus.DOWNLOADING ||
            status == AssetPackStatus.TRANSFERRING

    val isCompleted: Boolean
        get() = status == AssetPackStatus.COMPLETED
}

internal object SpeechPack {
    private const val TAG = "GatenSpeech"

    const val PACK_NAME = "speech"

    const val ASSET_DIR = "speech/reazonspeech"

    private const val INSTALL_TIMEOUT_MS = 10 * 60 * 1000L

    private const val STATE_READ_TIMEOUT_MS = 2_000L

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val _state = MutableStateFlow(SpeechPackState())

    val state: StateFlow<SpeechPackState> = _state.asStateFlow()

    private var manager: AssetPackManager? = null

    val isTransferring: Boolean
        get() = _state.value.isActivelyTransferring

    fun completeDir(context: Context, files: List<SpeechModel.PackFile>): File? {
        val manager = manager(context) ?: return null
        val assetsPath = try {
            manager.getPackLocation(PACK_NAME)?.assetsPath()
        } catch (e: Exception) {
            Log.w(TAG, "Could not read the speech pack's location", e)
            null
        } ?: return null
        val directory = File(assetsPath, ASSET_DIR)
        return directory.takeIf { candidate -> files.all { it.isPresentIn(candidate) } }
    }

    suspend fun refreshNow(context: Context) {
        val manager = manager(context) ?: return
        try {
            val states = withTimeoutOrNull(STATE_READ_TIMEOUT_MS) {
                manager.getPackStates(listOf(PACK_NAME)).await()
            }
            states?.packStates()?.get(PACK_NAME)?.let { record(it) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "Could not read the speech pack's state", e)
        }
    }

    fun refresh(context: Context) {
        if (manager(context) == null) return
        scope.launch { refreshNow(context) }
    }

    suspend fun ensureInstalled(
        context: Context,
        files: List<SpeechModel.PackFile>,
        activity: Activity?
    ): Boolean {
        if (completeDir(context, files) != null) return true
        val manager = manager(context) ?: return false
        if (!isPlayInstall(context)) return false

        val fetchError = AtomicReference<String?>(null)
        _state.value = SpeechPackState(status = AssetPackStatus.PENDING)
        val request = try {
            manager.fetch(listOf(PACK_NAME))
        } catch (e: Exception) {
            _state.value = SpeechPackState(status = AssetPackStatus.FAILED)
            throw SpeechModel.DownloadException(
                "Google Play refused the ${PACK_NAME} download: ${e.message ?: e}"
            )
        }
        request.addOnFailureListener { error ->
            fetchError.set(error.message ?: error.toString())
            _state.value = SpeechPackState(status = AssetPackStatus.FAILED)
        }

        val prompted = AtomicBoolean(false)
        val terminal = withTimeoutOrNull(INSTALL_TIMEOUT_MS) {
            _state.first { state ->
                when (state.status) {
                    AssetPackStatus.COMPLETED,
                    AssetPackStatus.FAILED,
                    AssetPackStatus.CANCELED,
                    AssetPackStatus.WAITING_FOR_WIFI -> true
                    AssetPackStatus.REQUIRES_USER_CONFIRMATION -> {
                        if (prompted.compareAndSet(false, true)) {
                            scope.launch { confirm(manager, activity) }
                        }
                        false
                    }
                    else -> false
                }
            }.status
        } ?: run {
            _state.value = SpeechPackState(status = AssetPackStatus.FAILED)
            throw SpeechModel.DownloadException("Play did not finish delivering the ${PACK_NAME} pack.")
        }
        if (terminal != AssetPackStatus.COMPLETED) {
            throw SpeechModel.DownloadException(
                fetchError.get()?.let { "Google Play refused the ${PACK_NAME} download: $it" }
                    ?: refusal(terminal)
            )
        }
        if (completeDir(context, files) == null) {
            throw SpeechModel.DownloadException(
                "Play reported the ${PACK_NAME} pack installed but its files are incomplete."
            )
        }
        return true
    }

    suspend fun remove(context: Context) {
        val manager = manager(context)
            ?: throw SpeechModel.RemoveException("Play asset delivery is unavailable.")
        try {
            manager.removePack(PACK_NAME).await()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw SpeechModel.RemoveException(
                "Google Play could not remove the ${PACK_NAME} pack: ${e.message ?: e}",
                e
            )
        }
        _state.value = SpeechPackState(status = AssetPackStatus.NOT_INSTALLED)
        refreshNow(context)
    }

    fun isPlayInstall(context: Context): Boolean = PlayInstall.isPlayInstall(context) { e ->
        Log.w(TAG, "Could not read the installer of ${context.packageName}", e)
    }

    private fun manager(context: Context): AssetPackManager? = synchronized(this) {
        manager?.let { return it }
        val created = try {
            AssetPackManagerFactory.getInstance(context.applicationContext)
        } catch (e: Exception) {
            Log.w(TAG, "Play asset delivery is unavailable", e)
            null
        } ?: return null
        created.registerListener(AssetPackStateUpdateListener { state ->
            if (state.name() != PACK_NAME) return@AssetPackStateUpdateListener
            record(state)
        })
        manager = created
        created
    }

    private fun record(state: AssetPackState) {
        _state.value = SpeechPackState(
            status = state.status(),
            bytesDownloaded = state.bytesDownloaded(),
            totalBytesToDownload = state.totalBytesToDownload()
        )
    }

    private fun refusal(status: Int): String = when (status) {
        AssetPackStatus.WAITING_FOR_WIFI ->
            "Google Play is waiting for a Wi-Fi connection to finish the ${PACK_NAME} download."
        AssetPackStatus.CANCELED -> "The Google Play download of the ${PACK_NAME} pack was cancelled."
        AssetPackStatus.FAILED -> "Google Play could not download the ${PACK_NAME} pack."
        else -> "Google Play did not finish delivering the ${PACK_NAME} pack (state $status)."
    }

    private suspend fun confirm(manager: AssetPackManager, activity: Activity?) {
        val parent = activity ?: run {
            Log.w(TAG, "Play asked to confirm the pack download with no activity to prompt in")
            return
        }
        try {
            manager.showConfirmationDialog(parent).await()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "Could not show the pack's confirmation prompt", e)
        }
    }

    private fun SpeechModel.PackFile.isPresentIn(directory: File): Boolean {
        val file = File(directory, name)
        return file.isFile && file.length() == size
    }

    private suspend fun <T> Task<T>.await(): T = suspendCancellableCoroutine { continuation ->
        addOnSuccessListener { result ->
            if (continuation.isActive) continuation.resume(result)
        }
        addOnFailureListener { error ->
            if (continuation.isActive) continuation.resumeWithException(error)
        }
        addOnCanceledListener {
            if (continuation.isActive) continuation.cancel()
        }
    }
}
