package net.reelstore.player.ui

import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings as AndroidSettings
import net.reelstore.player.KioskAdminReceiver
import net.reelstore.player.core.kioskCommand

/**
 * Two things that keep a signage screen running by itself: the "display over other apps" permission (Android 10+ blocks
 * activities started from the background, e.g. at boot) and the kiosk lock (lock task mode), which needs the app to be the
 * device owner of the tablet.
 */
object Kiosk {
    fun overlayRequired(): Boolean = Build.VERSION.SDK_INT >= 29

    fun overlayGranted(context: Context): Boolean =
        !overlayRequired() || AndroidSettings.canDrawOverlays(context)

    fun overlayIntent(context: Context): Intent =
        Intent(AndroidSettings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))

    // ---- kiosk lock
    private fun policy(context: Context) = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    private fun admin(context: Context) = ComponentName(context, KioskAdminReceiver::class.java)

    /** Whether Android made this app the device owner (only `dpm set-device-owner` can do that). */
    fun isOwner(context: Context): Boolean = policy(context).isDeviceOwnerApp(context.packageName)

    /** The one-time command to become the device owner, with this build's package name. */
    fun ownerCommand(context: Context): String = kioskCommand(context.packageName, KioskAdminReceiver::class.java.name)

    /** Is the task locked right now (no Home, no Recents)? */
    fun locked(context: Context): Boolean =
        (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE

    /**
     * Puts the lock in the state the setting asks for: this app is (or is not) allowed to lock, and the screen it is in is
     * locked (or released). Does nothing when the app is not the device owner, so it is safe to call anywhere.
     */
    fun sync(activity: Activity, enabled: Boolean) {
        if (!isOwner(activity)) return
        val dpm = policy(activity)
        val admin = admin(activity)
        try {
            dpm.setLockTaskPackages(admin, if (enabled) arrayOf(activity.packageName) else emptyArray())
            // Android 9+: no feature at all (no Home, Recents, notifications or status bar) while locked.
            if (enabled && Build.VERSION.SDK_INT >= 28) dpm.setLockTaskFeatures(admin, 0)
            if (enabled && !locked(activity) && dpm.isLockTaskPermitted(activity.packageName)) activity.startLockTask()
            if (!enabled && locked(activity)) activity.stopLockTask()
        } catch (e: SecurityException) {
            // Lost ownership meanwhile: the screen keeps playing, only unlocked.
        }
    }

    /** Lets go of the lock for now (the person gave the PIN to leave); the setting stays on, so the next start locks again. */
    fun release(activity: Activity) {
        if (locked(activity)) {
            try { activity.stopLockTask() } catch (e: Exception) { /* not locked after all */ }
        }
    }

    /** Stops being the device owner, so the app can be updated through uninstalling or the tablet used normally again. */
    fun giveUp(activity: Activity) {
        sync(activity, false)
        try { policy(activity).clearDeviceOwnerApp(activity.packageName) } catch (e: SecurityException) { /* already not the owner */ }
    }
}
