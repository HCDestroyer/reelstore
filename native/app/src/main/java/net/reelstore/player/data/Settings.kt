package net.reelstore.player.data

import android.content.Context
import android.content.SharedPreferences
import net.reelstore.player.core.Draft
import net.reelstore.player.core.kioskEffective
import net.reelstore.player.core.normalizeServerUrl

/**
 * Everything the person can configure, in one SharedPreferences file. The settings screen (AndroidX Preference) edits the same
 * file, and the boot receiver reads `autostart` from it before any activity exists. Numbers are stored as text because
 * the Preference widgets that edit them store text; the getters below make them safe to use.
 */
class Settings(context: Context) {
    val prefs: SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    val serverUrl: String get() = normalizeServerUrl(prefs.getString(SERVER_URL, "") ?: "")
    val token: String get() = (prefs.getString(TOKEN, "") ?: "").trim()
    val orientation: String get() = prefs.getString(ORIENTATION, "landscape").let { if (it == "portrait") it else "landscape" }
    val carouselIds: Set<String> get() = prefs.getStringSet(CAROUSEL_IDS, emptySet())?.toSet() ?: emptySet()
    val showControls: Boolean get() = prefs.getBoolean(SHOW_CONTROLS, false)
    val showDots: Boolean get() = prefs.getBoolean(SHOW_DOTS, false)
    val sound: Boolean get() = prefs.getBoolean(SOUND, false)
    val acceptPriority: Boolean get() = prefs.getBoolean(ACCEPT_PRIORITY, true)
    val transitionMode: String get() = prefs.getString(TRANSITION_MODE, "server") ?: "server"
    val transitionMs: Long get() = number(TRANSITION_MS, 600, 0, 5000)
    val imageSeconds: Long get() = number(IMAGE_SECONDS, 10, 1, 3600)
    val pollSeconds: Long get() = number(POLL_SECONDS, 60, 10, 3600)
    val pin: String get() = (prefs.getString(PIN, "") ?: "").trim()
    val autostart: Boolean get() = prefs.getBoolean(AUTOSTART, false)
    /** Already takes the PIN into account: no PIN, no lock. */
    val kioskLock: Boolean get() = kioskEffective(prefs.getBoolean(KIOSK_LOCK, false), pin)

    val configured: Boolean get() = serverUrl.isNotEmpty()

    private fun number(key: String, default: Long, min: Long, max: Long): Long =
        (prefs.getString(key, null)?.trim()?.toLongOrNull() ?: default).coerceIn(min, max)

    /** What changes the content or its connection: when this differs, sync and the WebSocket start over. */
    fun connectionKey(): String = listOf(serverUrl, token, orientation, carouselIds.sorted().joinToString(","), acceptPriority).joinToString("|")

    fun setCarouselIds(ids: Set<String>) = prefs.edit().putStringSet(CAROUSEL_IDS, ids).apply()

    /** The values the settings screen edits (what is saved right now). */
    fun toDraft() = Draft(
        serverUrl = serverUrl, token = token, orientation = orientation, carouselIds = carouselIds,
        acceptPriority = acceptPriority, pollSeconds = pollSeconds, showControls = showControls, sound = sound,
        showDots = showDots, transitionMode = transitionMode, transitionMs = transitionMs, imageSeconds = imageSeconds,
        autostart = autostart, kioskLock = kioskLock, pin = pin,
    )

    /** Saves what the person confirmed in the settings screen, all at once. */
    fun apply(d: Draft) {
        prefs.edit()
            .putString(SERVER_URL, normalizeServerUrl(d.serverUrl))
            .putString(TOKEN, d.token.trim())
            .putString(ORIENTATION, d.orientation)
            .putStringSet(CAROUSEL_IDS, d.carouselIds)
            .putBoolean(ACCEPT_PRIORITY, d.acceptPriority)
            .putString(POLL_SECONDS, d.pollSeconds.toString())
            .putBoolean(SHOW_CONTROLS, d.showControls)
            .putBoolean(SOUND, d.sound)
            .putBoolean(SHOW_DOTS, d.showDots)
            .putString(TRANSITION_MODE, d.transitionMode)
            .putString(TRANSITION_MS, d.transitionMs.toString())
            .putString(IMAGE_SECONDS, d.imageSeconds.toString())
            .putBoolean(AUTOSTART, d.autostart)
            .putBoolean(KIOSK_LOCK, kioskEffective(d.kioskLock, d.pin))
            .putString(PIN, d.pin.trim())
            .apply()
    }

    /** Back to factory values. Keeps nothing, not even the server address. */
    fun reset() = prefs.edit().clear().apply()

    companion object {
        const val PREFS = "reelstore_native"
        const val SERVER_URL = "serverUrl"
        const val TOKEN = "token"
        const val ORIENTATION = "orientation"
        const val CAROUSEL_IDS = "carouselIds"
        const val SHOW_CONTROLS = "showControls"
        const val SHOW_DOTS = "showDots"
        const val SOUND = "sound"
        const val ACCEPT_PRIORITY = "acceptPriority"
        const val TRANSITION_MODE = "transitionMode"
        const val TRANSITION_MS = "transitionMs"
        const val IMAGE_SECONDS = "imageSeconds"
        const val POLL_SECONDS = "pollSeconds"
        const val PIN = "pin"
        const val AUTOSTART = "autostart"
        const val KIOSK_LOCK = "kioskLock"
    }
}
