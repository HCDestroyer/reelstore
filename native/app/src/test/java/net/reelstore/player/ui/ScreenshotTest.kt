package net.reelstore.player.ui

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.espresso.Espresso.onView
import androidx.test.espresso.matcher.ViewMatchers.isRoot
import com.github.takahirom.roborazzi.captureRoboImage
import net.reelstore.player.core.PinGuard
import net.reelstore.player.ui.rs.PinDialog
import net.reelstore.player.ui.rs.PinGate
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.GraphicsMode.Mode.NATIVE

/** Renders the real screens on the JVM and writes PNGs to build/shots, to look at the result without a device. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(NATIVE)
@Config(sdk = [34], qualifiers = "w390dp-h844dp-xxhdpi", application = net.reelstore.player.ReelStoreApp::class)
class ScreenshotTest {
    private val out = "build/shots"

    private fun settings(page: Int? = null): ActivityScenario<SettingsActivity> {
        val ctx = ApplicationProvider.getApplicationContext<Context>()
        ctx.getSharedPreferences("reelstore_native", Context.MODE_PRIVATE).edit().putString("serverUrl", "http://192.168.1.10:8080").putString("token", "rs_x").apply()
        return ActivityScenario.launch(Intent(ctx, SettingsActivity::class.java))
    }

    @Test fun settingsPhone() {
        settings().use { s ->
            s.onActivity { a ->
                val m = SettingsActivity::class.java.getDeclaredMethod("goTo", net.reelstore.player.core.Section::class.java).apply { isAccessible = true }
                m.invoke(a, net.reelstore.player.core.Section.REPRODUCCION)
            }
            onView(isRoot()).captureRoboImage("$out/settings-phone-reproduccion.png")
        }
    }

    @Test fun pinPhone() {
        settings().use { s ->
            s.onActivity { a ->
                val gate = PinGate("1234", { PinGuard() }, {})
                PinDialog(a, "Ajustes protegidos", "Introduce el PIN para abrir los ajustes.", "Abrir", gate, {}, {}).show()
            }
            onView(isRoot()).captureRoboImage("$out/pin-phone.png")
        }
    }
}
