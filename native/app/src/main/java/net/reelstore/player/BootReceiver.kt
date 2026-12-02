package net.reelstore.player

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import net.reelstore.player.data.Settings
import net.reelstore.player.ui.PlayerActivity

/**
 * Opens the player when the device finishes booting, if "start on boot" is on. Android 10+ silently ignores the start unless
 * the app may "display over other apps" (the settings screen asks for it next to the switch).
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action
        val booted = action == Intent.ACTION_BOOT_COMPLETED ||
            action == "android.intent.action.QUICKBOOT_POWERON" ||
            action == "com.htc.intent.action.QUICKBOOT_POWERON"
        if (!booted || !Settings(context).autostart) return
        try {
            context.startActivity(
                Intent(context, PlayerActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            )
        } catch (e: Exception) {
            Log.w("ReelStoreBoot", "Could not start the player after boot", e)
        }
    }
}
