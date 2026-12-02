package net.reelstore.player.core

import org.json.JSONArray
import org.json.JSONObject

class ManifestException(message: String) : Exception(message)

private val PROTOCOLS = setOf("hls", "http", "rtmp", "rtsp", "srt", "udp")
private val SHA256 = Regex("^[0-9a-f]{64}$")
private val HTTP_URL = Regex("^https?://", RegexOption.IGNORE_CASE)

private fun JSONObject.number(key: String): Double? = (opt(key) as? Number)?.toDouble()

private fun transition(raw: Any?, where: String): Transition {
    val o = raw as? JSONObject ?: throw ManifestException("$where: invalid transition")
    val type = o.optString("type", "")
    val ms = o.number("durationMs")
    if (type !in TRANSITION_TYPES || ms == null || ms < 0) throw ManifestException("$where: invalid transition")
    return Transition(type, ms.toLong())
}

private fun optionalTransition(o: JSONObject, where: String): Transition? =
    if (o.has("transition") && !o.isNull("transition")) transition(o.get("transition"), "$where.transition") else null

private fun optionalDuration(o: JSONObject, where: String): Long? {
    if (!o.has("durationMs") || o.isNull("durationMs")) return null
    val ms = o.number("durationMs")
    if (ms == null || ms < 1) throw ManifestException("$where: invalid durationMs")
    return ms.toLong()
}

private fun stream(o: JSONObject, where: String): StreamItem {
    val id = o.optString("id", "")
    if (id.isEmpty()) throw ManifestException("$where: missing id")
    if (o.opt("name") !is String) throw ManifestException("$where: missing name")
    val protocol = o.optString("protocol", "")
    if (protocol !in PROTOCOLS) throw ManifestException("$where: unknown protocol")
    val via = o.optString("via", "")
    if (via != "direct" && via != "server") throw ManifestException("$where: invalid via")
    val url = o.opt("url") as? String ?: throw ManifestException("$where: missing url")
    // Through the server the address is one of ours (a path); direct streams are opened at an http(s) address.
    val fits = if (via == "server") url.startsWith("/") else HTTP_URL.containsMatchIn(url)
    if (!fits) throw ManifestException("$where: url does not fit how it is delivered")
    return StreamItem(id, o.getString("name"), protocol, via, url, optionalDuration(o, where), optionalTransition(o, where))
}

private fun item(raw: Any?, where: String): Item {
    val o = raw as? JSONObject ?: throw ManifestException("$where: not an object")
    if (o.optString("type") == "stream") return stream(o, where)
    val id = o.optString("id", "")
    if (id.isEmpty()) throw ManifestException("$where: missing id")
    val type = o.optString("type", "")
    if (type != "video" && type != "image") throw ManifestException("$where: unknown type")
    val url = o.optString("url", "")
    if (!url.startsWith("/")) throw ManifestException("$where: url must be a server path")
    val sha = o.optString("sha256", "")
    if (!SHA256.matches(sha)) throw ManifestException("$where: invalid sha256")
    val size = o.number("size")
    if (size == null || size < 1) throw ManifestException("$where: invalid size")
    return FileItem(id, type, url, sha, size.toLong(), optionalDuration(o, where), optionalTransition(o, where))
}

private fun priority(raw: Any?): PriorityStream? {
    if (raw == null || raw == JSONObject.NULL) return null
    val o = raw as? JSONObject ?: throw ManifestException("priority: not an object")
    val base = stream(o, "priority")
    val interrupt = o.optString("interrupt", "")
    if (interrupt != "now" && interrupt != "after-item") throw ManifestException("priority: invalid interrupt")
    val rank = o.number("rank")
    if (rank == null || rank != Math.floor(rank)) throw ManifestException("priority: invalid rank")
    return PriorityStream(base, interrupt, rank.toInt())
}

/** Checks a server response before the player trusts it; anything unexpected is an error, never a guess. */
fun parseManifest(text: String): Manifest {
    val root = try {
        JSONObject(text)
    } catch (e: Exception) {
        throw ManifestException("manifest is not a JSON object")
    }
    val version = root.optString("version", "")
    if (version.isEmpty()) throw ManifestException("missing version")
    val orientation = root.optString("orientation", "")
    if (orientation != "landscape" && orientation != "portrait") throw ManifestException("invalid orientation")
    val list = root.opt("carousels") as? JSONArray ?: throw ManifestException("carousels must be an array")
    val carousels = (0 until list.length()).map { i ->
        val c = list.opt(i) as? JSONObject
        if (c == null || c.optString("id", "").isEmpty() || c.opt("name") !is String || c.opt("items") !is JSONArray) {
            throw ManifestException("carousels[$i]: invalid")
        }
        val items = c.getJSONArray("items")
        Carousel(
            id = c.getString("id"),
            name = c.getString("name"),
            transition = transition(c.opt("transition"), "carousels[$i].transition"),
            items = (0 until items.length()).map { j -> item(items.opt(j), "carousels[$i].items[$j]") },
        )
    }
    return Manifest(version, orientation, carousels, priority(root.opt("priority")))
}
