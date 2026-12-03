package net.reelstore.player.core

import org.json.JSONObject

/** Linking this screen with a code shown here and typed in the panel (mirrors `server/src/pairing.js`). */
data class PairStart(val id: String, val secret: String, val code: String, val expiresAt: Long)

sealed interface PairStatus {
    data object Pending : PairStatus
    data class Linked(val token: String) : PairStatus
    /** The code ran out, or the server forgot it: ask for a new one. */
    data object Expired : PairStatus
}

class PairException(message: String) : Exception(message)

private val CODE = Regex("^\\d{6}$")

fun parsePairStart(text: String): PairStart {
    val o = try { JSONObject(text) } catch (e: Exception) { throw PairException("invalid response") }
    val id = o.optString("id", "")
    val secret = o.optString("secret", "")
    val code = o.optString("code", "")
    if (id.isEmpty() || secret.isEmpty() || !CODE.matches(code)) throw PairException("invalid response")
    return PairStart(id, secret, code, o.optLong("expiresAt", 0))
}

fun parsePairStatus(text: String): PairStatus {
    val o = try { JSONObject(text) } catch (e: Exception) { throw PairException("invalid response") }
    return when (o.optString("status", "")) {
        "pending" -> PairStatus.Pending
        "linked" -> o.optString("token", "").takeIf { it.isNotEmpty() }?.let { PairStatus.Linked(it) } ?: throw PairException("invalid response")
        "expired" -> PairStatus.Expired
        else -> throw PairException("invalid response")
    }
}

/** `483920` -> `483 920`, the way it is read out and typed. */
fun formatPairCode(code: String): String = if (code.length == 6) "${code.take(3)} ${code.drop(3)}" else code

/** What the screen calls itself in the panel: the device model, without control characters. */
fun pairingName(manufacturer: String, model: String): String {
    val m = model.trim()
    val full = if (m.startsWith(manufacturer.trim(), ignoreCase = true) || manufacturer.isBlank()) m else "${manufacturer.trim()} $m"
    return full.replace(Regex("[\\u0000-\\u001f\\u007f]"), " ").trim().take(60)
}
