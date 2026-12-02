package net.reelstore.player;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * Opens the player when the device finishes booting, if the person turned "start on boot" on in the settings.
 *
 * On Android 10+ the system blocks activities started from the background unless the app may "display over other apps"
 * (see {@link KioskPlugin}); without that permission the call below is silently ignored, which is why the settings screen
 * asks for it next to the switch.
 */
public class BootReceiver extends BroadcastReceiver {

    private static final String TAG = "ReelStoreBoot";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        boolean booted =
            Intent.ACTION_BOOT_COMPLETED.equals(action) ||
            "android.intent.action.QUICKBOOT_POWERON".equals(action) ||
            "com.htc.intent.action.QUICKBOOT_POWERON".equals(action);
        if (!booted || !KioskPlugin.isAutostartEnabled(context)) return;

        try {
            Intent launch = new Intent(context, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            context.startActivity(launch);
        } catch (Exception error) {
            Log.w(TAG, "Could not start the player after boot", error);
        }
    }
}
