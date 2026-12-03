package net.reelstore.player.ui

import android.app.Activity
import android.os.Build
import android.view.View
import android.view.WindowManager
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * The system bars (status bar on top, navigation buttons below):
 * - immersive: hidden for good (sticky) and the content owns the whole display; used by the player.
 * - normal: shown, and the content is laid out between them, so nothing sits under the buttons; used by the settings.
 * Older Android (before 11) needs the classic flags, the newer ones the insets controller; both are set.
 */
@Suppress("DEPRECATION")
fun Activity.applySystemBars(immersive: Boolean) {
    val w = window
    val decor = w.decorView
    val controller = WindowInsetsControllerCompat(w, decor)
    if (immersive) {
        WindowCompat.setDecorFitsSystemWindows(w, false)
        w.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            decor.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        } else {
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        }
    } else {
        WindowCompat.setDecorFitsSystemWindows(w, true)
        w.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            decor.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }
}
