package net.reelstore.player.data

import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.ensureActive
import okhttp3.OkHttpClient
import okhttp3.Request

class HttpStatusException(val code: Int) : IOException("HTTP $code")

/** All network access of the player goes through here (and `sync/UpdateSocket` for the WebSocket). */
class Http(private val token: () -> String) {
    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private fun request(url: String): Request {
        val builder = Request.Builder().url(url)
        if (token().isNotEmpty()) builder.header("Authorization", "Bearer ${token()}")
        return builder.build()
    }

    fun getText(url: String): String =
        client.newCall(request(url)).execute().use { response ->
            if (!response.isSuccessful) throw HttpStatusException(response.code)
            response.body?.string() ?: throw IOException("empty response")
        }

    /** Streams `url` into `target`; checks cancellation between chunks so a restart does not wait for a big file. */
    suspend fun download(url: String, target: File) {
        client.newCall(request(url)).execute().use { response ->
            if (!response.isSuccessful) throw HttpStatusException(response.code)
            val body = response.body ?: throw IOException("empty response")
            body.byteStream().use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(128 * 1024)
                    while (true) {
                        coroutineContext.ensureActive()
                        val n = input.read(buffer)
                        if (n < 0) break
                        output.write(buffer, 0, n)
                    }
                }
            }
        }
    }
}
