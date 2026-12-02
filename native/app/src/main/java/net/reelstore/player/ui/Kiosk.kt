package net.reelstore.player.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings as AndroidSettings

/** The "display over other apps" permission: Android 10+ blocks activities started from the background (boot) without it. */
object Kiosk {
    fun overlayRequired(): Boolean = Build.VERSION.SDK_INT >= 29

    fun overlayGranted(context: Context): Boolean =
        !overlayRequired() || AndroidSettings.canDrawOverlays(context)

    fun overlayIntent(context: Context): Intent =
        Intent(AndroidSettings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))
}
