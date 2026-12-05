package net.reelstore.player

import android.app.Application
import net.reelstore.player.data.MediaStore
import net.reelstore.player.data.Settings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import net.reelstore.player.sync.SyncEngine

enum class PriorityPhase { NONE, DISABLED, STARTING, ON_AIR, FAILED }

/** What the priority stream is doing on this screen, so the settings can say it (nothing is shown otherwise). */
data class PriorityInfo(val phase: PriorityPhase = PriorityPhase.NONE, val name: String? = null, val detail: String? = null, val retryAt: Long = 0, /** How long the stream took to reach the screen once it was asked for. */ val startMs: Long = 0)

/**
 * The last things the playback loop did (why each item gave way to the next, what failed), so Estado can show them: a TV has no log
 * to read, and "each video lasts two seconds" cannot be told from outside.
 */
class PlayLog {
    private val lines = ArrayDeque<String>()
    private val _flow = MutableStateFlow<List<String>>(emptyList())
    val flow: StateFlow<List<String>> = _flow

    @Synchronized
    fun add(text: String) {
        val stamp = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date())
        lines.addFirst("$stamp  $text")
        while (lines.size > 12) lines.removeLast()
        _flow.value = lines.toList()
    }
}

/** Process-wide singletons: the settings, the stored content and the sync, shared by the player and the settings screen. */
class ReelStoreApp : Application() {
    lateinit var settings: Settings
        private set
    lateinit var store: MediaStore
        private set
    lateinit var sync: SyncEngine
        private set

    val playLog = PlayLog()

    private val _priority = MutableStateFlow(PriorityInfo())
    val priority: StateFlow<PriorityInfo> = _priority

    fun setPriority(info: PriorityInfo) {
        _priority.value = info
    }

    override fun onCreate() {
        super.onCreate()
        settings = Settings(this)
        store = MediaStore(filesDir)
        sync = SyncEngine(this, settings, store, filesDir)
    }
}
