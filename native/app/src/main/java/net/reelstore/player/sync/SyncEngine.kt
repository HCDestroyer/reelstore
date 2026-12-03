package net.reelstore.player.sync

import java.io.File
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import net.reelstore.player.R
import net.reelstore.player.core.FileItem
import net.reelstore.player.core.Manifest
import net.reelstore.player.core.manifestQuery
import net.reelstore.player.core.parseManifest
import net.reelstore.player.core.resolveUrl
import net.reelstore.player.core.retryDelay
import net.reelstore.player.core.wantedItems
import net.reelstore.player.data.Http
import net.reelstore.player.data.HttpStatusException
import net.reelstore.player.data.MediaStore
import net.reelstore.player.data.Settings

enum class SyncStatus { IDLE, SYNCING, ONLINE, OFFLINE }

data class SyncState(
    val manifest: Manifest? = null,
    /** sha256 of the files stored on the device. */
    val ready: Set<String> = emptySet(),
    val status: SyncStatus = SyncStatus.IDLE,
    val socketUp: Boolean = false,
    val lastSyncAt: Long = 0,
    val lastError: String? = null,
    val downloaded: Int = 0,
    val total: Int = 0,
    /** When the next attempt will be (ms since epoch) after a failure; 0 = none planned. */
    val nextRetryAt: Long = 0,
)

/**
 * Keeps the device's copy of the content up to date, beside the player and never in its way:
 * manifest -> download what is missing (size and sha256 checked, a bad file is deleted) -> delete what is no longer used.
 * A WebSocket `update` triggers a sync at once; a timer syncs anyway, so a dead socket only delays an update.
 */
class SyncEngine(private val context: android.content.Context, private val settings: Settings, private val store: MediaStore, private val dir: File) {
    private val _state = MutableStateFlow(SyncState())
    val state: StateFlow<SyncState> = _state

    // An unexpected error in a background task is shown as the last error; it must never close the app.
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default + kotlinx.coroutines.CoroutineExceptionHandler { _, e ->
        _state.update { it.copy(status = SyncStatus.OFFLINE, lastError = e.message ?: e.javaClass.simpleName) }
    })
    private val http = Http(context) { settings.token }
    private val trigger = Channel<Unit>(Channel.CONFLATED)
    private var job: Job? = null
    private var socket: UpdateSocket? = null
    private var key = ""
    private val manifestFile = File(dir, "manifest.json")


    val client get() = http.client

    // As soon as Android reports a network, sync at once instead of waiting out the retry delay (a screen that boots before
    // its Wi-Fi is up, or loses it for a moment, is back on the content within seconds).
    private val networkCallback = object : android.net.ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: android.net.Network) {
            trigger.trySend(Unit)
        }
    }

    init {
        try {
            val manager = context.getSystemService(android.content.Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
            manager.registerNetworkCallback(
                android.net.NetworkRequest.Builder().addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),
                networkCallback,
            )
        } catch (e: Exception) {
            // Without the callback the timer still retries.
        }
    }

    /** Idempotent: starts the loops, or restarts them when what they depend on changed. */
    @Synchronized
    fun start() {
        val now = settings.connectionKey()
        if (job?.isActive == true && now == key) return
        key = now
        job?.cancel()
        socket?.stop()
        loadStored()
        job = scope.launch { loop() }
        socket = UpdateSocket(scope, http.client, settings, { _state.value.manifest?.version }, { up -> _state.update { it.copy(socketUp = up) } }) { trigger.trySend(Unit) }
        if (settings.configured) socket?.start()
    }

    fun syncNow() {
        trigger.trySend(Unit)
    }

    /** Called after the person deleted the stored files. */
    fun contentCleared() {
        manifestFile.delete()
        _state.update { SyncState(socketUp = it.socketUp) }
        trigger.trySend(Unit)
    }

    private fun loadStored() {
        val ready = store.stored()
        // The persisted manifest never carries a priority: a device that boots offline plays its normal content.
        val manifest = try {
            if (manifestFile.exists()) parseManifest(manifestFile.readText()).copy(priority = null) else null
        } catch (e: Exception) {
            null
        }
        _state.update { it.copy(manifest = manifest, ready = ready) }
    }

    private suspend fun loop() {
        var failures = 0
        while (scope.isActive) {
            if (!settings.configured) {
                _state.update { it.copy(status = SyncStatus.IDLE) }
                trigger.receive()
                continue
            }
            val ok = try {
                syncOnce()
                true
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(status = SyncStatus.OFFLINE, lastError = describe(e)) }
                false
            }
            failures = if (ok) 0 else failures + 1
            val wait = if (ok) settings.pollSeconds * 1000 else retryDelay(failures)
            _state.update { it.copy(nextRetryAt = if (ok) 0 else System.currentTimeMillis() + wait) }
            withTimeoutOrNull(wait) { trigger.receive() }
        }
    }

    private fun describe(e: Exception): String = when (e) {
        is HttpStatusException -> if (e.code == 401 || e.code == 403) context.getString(R.string.test_auth) + " (${e.code})" else "HTTP ${e.code}"
        is java.net.UnknownHostException -> context.getString(R.string.err_dns, settings.serverUrl)
        else -> e.message ?: e.javaClass.simpleName
    }

    private suspend fun syncOnce() {
        _state.update { it.copy(status = SyncStatus.SYNCING) }
        val base = settings.serverUrl
        val url = resolveUrl(base, "/api/v1/manifest?" + manifestQuery(settings.orientation, settings.carouselIds, settings.acceptPriority))
        val text = withContext(Dispatchers.IO) { http.getText(url) }
        val manifest = parseManifest(text)
        withContext(Dispatchers.IO) { writeAtomically(manifestFile, text) }
        _state.update { it.copy(manifest = manifest, status = SyncStatus.ONLINE, lastSyncAt = System.currentTimeMillis(), lastError = null) }

        val wanted = wantedItems(manifest)
        val missing = wanted.filter { it.sha256 !in _state.value.ready }
        _state.update { it.copy(downloaded = 0, total = missing.size) }
        var failed = false
        for (item in missing) {
            try {
                withContext(Dispatchers.IO) { fetch(base, item) }
                _state.update { it.copy(ready = it.ready + item.sha256, downloaded = it.downloaded + 1) }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                failed = true
                _state.update { it.copy(lastError = "${item.id}: ${describe(e)}") }
            }
        }
        // Only when everything is in place: what the manifest no longer uses goes away.
        if (!failed) {
            val keep = wanted.map { it.sha256 }.toSet()
            withContext(Dispatchers.IO) { store.prune(keep) }
            _state.update { it.copy(ready = store.stored(), total = 0, downloaded = 0) }
        } else {
            throw IOException(_state.value.lastError ?: "download failed")
        }
    }

    private suspend fun fetch(base: String, item: FileItem) {
        val temp = store.newTemp()
        try {
            http.download(resolveUrl(base, item.url), temp)
            if (temp.length() != item.size) throw IOException("size mismatch (${temp.length()} of ${item.size})")
            if (item.size <= HASH_LIMIT) {
                val actual = temp.inputStream().use { MediaStore.sha256(it) }
                if (actual != item.sha256) throw IOException("sha256 mismatch")
            }
            store.commit(temp, item.sha256)
        } finally {
            if (temp.exists()) temp.delete() // a failed file is never kept, so it can never be played
        }
    }

    private fun writeAtomically(target: File, text: String) {
        val temp = File(target.parentFile, target.name + ".tmp")
        temp.writeText(text)
        if (!temp.renameTo(target)) temp.delete()
    }

    companion object {
        /** Files above this are checked by size only (hashing a very large video on an old device takes long). */
        const val HASH_LIMIT = 200L * 1024 * 1024
    }
}
