package net.reelstore.player;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * What the web layer cannot do on its own for a signage screen: start the app when the device powers on, and ask for the
 * "display over other apps" permission that Android 10+ requires before an app may open itself from the background.
 *
 * The autostart choice lives in SharedPreferences (not in the web storage) because the boot receiver runs while the
 * WebView does not exist yet.
 */
@CapacitorPlugin(name = "Kiosk")
public class KioskPlugin extends Plugin {

    private static final String PREFS = "reelstore_kiosk";
    private static final String KEY_AUTOSTART = "autostart";

    /** Read by {@link BootReceiver}. */
    static boolean isAutostartEnabled(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_AUTOSTART, false);
    }

    private boolean overlayRequired() {
        // Before Android 10 an app may open itself after boot without any special permission.
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
    }

    private boolean overlayGranted() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(getContext());
    }

    private JSObject state() {
        JSObject result = new JSObject();
        result.put("autostart", isAutostartEnabled(getContext()));
        result.put("overlayRequired", overlayRequired());
        result.put("overlayGranted", overlayGranted());
        result.put("sdk", Build.VERSION.SDK_INT);
        return result;
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void setAutostart(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled", false);
        SharedPreferences.Editor editor = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        editor.putBoolean(KEY_AUTOSTART, Boolean.TRUE.equals(enabled));
        editor.apply();
        call.resolve(state());
    }

    /** The player hides the system bars; the settings show them (see {@link MainActivity#setImmersive}). */
    @PluginMethod
    public void setImmersive(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        if (getActivity() instanceof MainActivity) {
            getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).setImmersive(enabled));
        }
        call.resolve();
    }

    /** Opens the system screen where the person grants "display over other apps" to this app. */
    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open the permission screen: " + error.getMessage());
        }
    }
}
