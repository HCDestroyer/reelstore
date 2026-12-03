package net.reelstore.player;

import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/**
 * Signage player shell: the screen never sleeps and, while the player is shown, the system bars stay hidden (immersive),
 * so the content owns the whole display. The settings screen asks for the bars back ({@link #setImmersive}) so its header
 * and footer are laid out between them and never sit under the status bar or the navigation buttons.
 * It also shows over the lock screen and wakes the display, which is what an unattended screen needs after it opens itself at boot.
 */
public class MainActivity extends BridgeActivity {

    private boolean immersive = true;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable rehide = this::applySystemBars;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge starts.
        registerPlugin(KioskPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        applySystemBars();
        // When the bars show up while immersive (a swipe, a dialog), hide them again shortly after.
        getWindow().getDecorView().setOnSystemUiVisibilityChangeListener(visibility -> {
            if (immersive && (visibility & View.SYSTEM_UI_FLAG_HIDE_NAVIGATION) == 0) {
                handler.removeCallbacks(rehide);
                handler.postDelayed(rehide, 1500);
            }
        });
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applySystemBars();
    }

    /** Called from the web layer: true while the player is shown, false for the settings. */
    public void setImmersive(boolean enabled) {
        immersive = enabled;
        applySystemBars();
    }

    @SuppressWarnings("deprecation")
    private void applySystemBars() {
        Window window = getWindow();
        View decor = window.getDecorView();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
        if (immersive) {
            WindowCompat.setDecorFitsSystemWindows(window, false);
            window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                decor.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            } else {
                controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsetsCompat.Type.systemBars());
            }
        } else {
            WindowCompat.setDecorFitsSystemWindows(window, true);
            window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars());
            }
        }
    }
}
