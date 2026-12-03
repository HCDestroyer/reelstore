package net.reelstore.player

import android.app.Application
import net.reelstore.player.data.MediaStore
import net.reelstore.player.data.Settings
import net.reelstore.player.sync.SyncEngine

/** Process-wide singletons: the settings, the stored content and the sync, shared by the player and the settings screen. */
class ReelStoreApp : Application() {
    lateinit var settings: Settings
        private set
    lateinit var store: MediaStore
        private set
    lateinit var sync: SyncEngine
        private set

    override fun onCreate() {
        super.onCreate()
        settings = Settings(this)
        store = MediaStore(filesDir)
        sync = SyncEngine(this, settings, store, filesDir)
    }
}
