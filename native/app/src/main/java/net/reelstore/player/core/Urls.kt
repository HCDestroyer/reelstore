package net.reelstore.player.core

import java.net.URL
import java.net.URLEncoder

/** Accepts `host:8080`, `http://host:8080/` and similar; returns `http://host:8080` or "" when unusable. */
fun normalizeServerUrl(input: String): String {
    var value = input.trim()
    if (value.isEmpty()) return ""
    if (!Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://").containsMatchIn(value)) value = "http://$value"
    return try {
        val url = URL(value)
        if (url.protocol != "http" && url.protocol != "https") return ""
        if (url.host.isNullOrEmpty()) return ""
        if (url.port != -1 && url.port !in 1..65535) return ""
        if (url.host.any { it.isWhitespace() }) return ""
        val port = if (url.port >= 0) ":${url.port}" else ""
        "${url.protocol}://${url.host}$port${url.path.trimEnd('/')}"
    } catch (e: Exception) {
        ""
    }
}

fun isValidServerUrl(input: String): Boolean = normalizeServerUrl(input).isNotEmpty()

fun resolveUrl(base: String, path: String): String = "${base.trimEnd('/')}${if (path.startsWith("/")) path else "/$path"}"

private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")

/** A player (ExoPlayer) opens streams without our headers on segment requests, so the token travels in the query. */
fun withToken(url: String, token: String): String {
    if (token.isEmpty()) return url
    return "$url${if (url.contains("?")) "&" else "?"}token=${encode(token)}"
}

/** Query string for the manifest and the WebSocket: the format, what the app understands, and the chosen playlists. */
fun manifestQuery(orientation: String, carouselIds: Collection<String>, acceptPriority: Boolean): String {
    val parts = arrayListOf(
        "orientation=${encode(orientation)}",
        "caps=${encode(if (acceptPriority) "stream,priority" else "stream")}",
    )
    if (carouselIds.isNotEmpty()) parts += "carousels=${encode(carouselIds.sorted().joinToString(","))}"
    return parts.joinToString("&")
}

fun socketUrl(serverUrl: String, token: String, orientation: String, carouselIds: Collection<String>, acceptPriority: Boolean): String {
    val base = resolveUrl(serverUrl, "/ws").replaceFirst(Regex("^http"), "ws")
    val query = manifestQuery(orientation, carouselIds, acceptPriority)
    return "$base?$query${if (token.isNotEmpty()) "&token=${encode(token)}" else ""}"
}

/** Reconnect delay: 1 s, 2 s, 4 s ... capped at 30 s, with up to 25 % random spread so players do not reconnect in step. */
fun reconnectDelay(attempt: Int, random: Double = Math.random()): Long {
    val base = minOf(30_000.0, 1000.0 * Math.pow(2.0, maxOf(0, attempt).toDouble()))
    return Math.round(base * (1 + random * 0.25))
}

/** Sync retry after a failure: 5 s, 10 s, 20 s ... capped at 60 s. */
fun retryDelay(failures: Int): Long = minOf(60_000L, 5_000L * (1L shl (maxOf(1, failures) - 1).coerceAtMost(10)))
