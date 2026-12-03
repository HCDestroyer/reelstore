package net.reelstore.player.data

import android.content.Context
import android.net.ConnectivityManager
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.ensureActive
import okhttp3.Dns
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Request

class HttpStatusException(val code: Int) : IOException("HTTP $code")

/**
 * Name resolution that does not give up on the first failure: the system resolver is tried first and, if it cannot find the
 * host (it happens on a device with several networks, or when the process's default network is stale), every connected
 * network is asked for the address explicitly. A browser opening the same address uses its own resolver, which is why a
 * site can open there while the app's lookup fails.
 */
class AppDns(private val context: Context) : Dns {
    @Suppress("DEPRECATION")
    override fun lookup(hostname: String): List<InetAddress> {
        try {
            return Dns.SYSTEM.lookup(hostname)
        } catch (first: UnknownHostException) {
            val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: throw first
            for (network in manager.allNetworks) {
                try {
                    val found = network.getAllByName(hostname)
                    if (found.isNotEmpty()) return found.toList()
                } catch (_: UnknownHostException) {
                    // Try the next network.
                } catch (_: SecurityException) {
                    throw first
                }
            }
            throw first
        }
    }
}

/** All network access of the player goes through here (and `sync/UpdateSocket` for the WebSocket). */
class Http(context: Context, private val token: () -> String) {
    val client: OkHttpClient = OkHttpClient.Builder()
        .dns(AppDns(context.applicationContext))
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

    fun postJson(url: String, json: String): String =
        client.newCall(request(url).newBuilder().post(json.toRequestBody("application/json".toMediaType())).build()).execute().use { response ->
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
