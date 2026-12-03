package net.reelstore.player.sync

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import net.reelstore.player.core.reconnectDelay
import net.reelstore.player.core.socketUrl
import net.reelstore.player.data.Settings
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/**
 * The server's "something changed" channel. A message carries only a version; when it differs from ours the engine fetches
 * the manifest again. Reconnects forever with backoff: a dead socket delays an update, it never loses one (the poll timer is
 * the safety net).
 */
class UpdateSocket(
    private val scope: CoroutineScope,
    private val client: OkHttpClient,
    private val settings: Settings,
    private val currentVersion: () -> String?,
    private val onUp: (Boolean) -> Unit,
    private val onChange: () -> Unit,
) {
    private var job: Job? = null
    @Volatile private var socket: WebSocket? = null

    fun start() {
        job = scope.launch {
            var attempt = 0
            while (true) {
                // A bad address must be a failed attempt, not a crash.
                val opened = try {
                    connectOnce()
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (e: Exception) {
                    false
                }
                attempt = if (opened) 0 else attempt + 1
                onUp(false)
                delay(reconnectDelay(attempt))
            }
        }
    }

    fun stop() {
        job?.cancel()
        socket?.cancel()
        socket = null
        onUp(false)
    }

    /** Returns when the connection ended; true if it was ever open. */
    private suspend fun connectOnce(): Boolean {
        val closed = kotlinx.coroutines.CompletableDeferred<Unit>()
        var opened = false
        val url = socketUrl(settings.serverUrl, settings.token, settings.orientation, settings.carouselIds, settings.acceptPriority)
        val ws = client.newWebSocket(Request.Builder().url(url).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                opened = true
                onUp(true)
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val version = try {
                    JSONObject(text).optString("version", "")
                } catch (e: Exception) {
                    return
                }
                if (version.isNotEmpty() && version != currentVersion()) onChange()
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                closed.complete(Unit)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                closed.complete(Unit)
            }
        })
        socket = ws
        try {
            closed.await()
        } finally {
            ws.cancel()
        }
        return opened
    }
}
