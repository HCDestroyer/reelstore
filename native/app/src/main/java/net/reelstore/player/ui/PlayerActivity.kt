package net.reelstore.player.ui

import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.launch
import net.reelstore.player.R
import net.reelstore.player.ReelStoreApp
import net.reelstore.player.PriorityInfo
import net.reelstore.player.PriorityPhase
import net.reelstore.player.core.PRIORITY_RETRY_MS
import net.reelstore.player.core.PinGuard
import net.reelstore.player.ui.rs.PinDialog
import net.reelstore.player.ui.rs.PinGate
import net.reelstore.player.core.PlaylistOptions
import net.reelstore.player.core.activePriority
import net.reelstore.player.core.buildPlaylist
import net.reelstore.player.core.effectivePlaylist
import net.reelstore.player.core.priorityPlayItem
import net.reelstore.player.core.takeoverChange
import net.reelstore.player.core.PriorityStream
import net.reelstore.player.sync.SyncState
import net.reelstore.player.sync.SyncStatus

/**
 * The player: a full-screen black surface with no chrome. It plays only what is stored on the device; the sync runs beside it.
 * Five taps in the top-right corner open the settings (after the PIN, if one is set); with "show controls" on, a tap shows
 * previous / pause / next for a few seconds.
 */
class PlayerActivity : AppCompatActivity(), LoopHost {
    private val app get() = application as ReelStoreApp
    private val rs by lazy { net.reelstore.player.ui.rs.Rs(this) }
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var slots: FrameLayout
    private lateinit var saver: ScreensaverView
    private lateinit var dots: DotsView
    private lateinit var controls: LinearLayout
    private lateinit var pauseButton: ImageButton
    private lateinit var loop: LoopController

    private var lastPriority: PriorityStream? = null
    private var priorityBlockedUntil = 0L
    private var priorityOnAir = false
    private var priorityAskedAt = 0L
    private var priorityStartMs = 0L
    private var priorityError: String? = null
    private var cornerTaps = ArrayList<Long>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        @Suppress("DEPRECATION")
        window.addFlags(
            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD,
        )

        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        slots = FrameLayout(this)
        root.addView(slots, FrameLayout.LayoutParams(-1, -1))
        saver = ScreensaverView(this)
        root.addView(saver, FrameLayout.LayoutParams(-1, -1))
        dots = DotsView(this)
        val dp = resources.displayMetrics.density
        root.addView(dots, FrameLayout.LayoutParams(-1, (32 * dp).toInt(), Gravity.BOTTOM).apply { bottomMargin = (12 * dp).toInt() })
        controls = buildControls(dp)
        root.addView(controls, FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply { bottomMargin = (40 * dp).toInt() })
        setContentView(root)

        loop = LoopController(this, slots, lifecycleScope, app.store, this, { app.settings.serverUrl }, { app.settings.token }, { app.settings.sound })
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            // A signage screen is not left with Back; only in kiosk lock does Back offer the way out (with the PIN).
            override fun handleOnBackPressed() { if (Kiosk.locked(this@PlayerActivity)) askExit() }
        })

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                app.sync.state.collect { recompute(it) }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        applySettings()
        app.sync.start()
        loop.start()
    }

    override fun onResume() {
        super.onResume()
        hideSystemBars()
        applySettings()
        Kiosk.sync(this, app.settings.kioskLock)
        app.sync.start() // restarts only if the connection settings changed
        recompute(app.sync.state.value)
    }

    override fun onStop() {
        loop.stop()
        super.onStop()
    }

    override fun onDestroy() {
        loop.release()
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemBars()
    }

    /** Immersive, and again whenever the bars show up (a swipe, a dialog closing, the settings screen going away). */
    @Suppress("DEPRECATION")
    private fun hideSystemBars() {
        applySystemBars(true)
        window.decorView.setOnSystemUiVisibilityChangeListener { visibility ->
            if (visibility and View.SYSTEM_UI_FLAG_HIDE_NAVIGATION == 0) {
                handler.removeCallbacks(rehide)
                handler.postDelayed(rehide, 1500)
            }
        }
    }

    private val rehide = Runnable { applySystemBars(true) }

    private fun applySettings() {
        val s = app.settings
        // A TV (or box) shows whatever shape the system gives it, so the orientation is not locked there; the "format" setting
        // still decides which playlists the server sends (a TV turned on its side is set up in the system and here as vertical).
        requestedOrientation = when {
            rs.isTv -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            s.orientation == "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            else -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
        dots.visibility = if (s.showDots) View.VISIBLE else View.GONE
        if (!s.showControls) controls.visibility = View.GONE
        loop.applySound()
    }

    private fun recompute(state: SyncState) {
        val s = app.settings
        val now = System.currentTimeMillis()
        val options = PlaylistOptions(s.transitionMode, s.transitionMs, s.imageSeconds * 1000, state.ready)
        val normal = buildPlaylist(state.manifest, options)
        val priority = if (s.acceptPriority) activePriority(state.manifest, priorityBlockedUntil, now) else null
        val priorityItem = priority?.let { priorityPlayItem(it, s.transitionMode, s.transitionMs) }
        val previous = lastPriority
        val takeover = takeoverChange(previous, priority)
        lastPriority = priority
        if (priority == null) priorityOnAir = false
        // The clock starts when a priority is first asked for, to know how long it takes to reach the screen.
        if (priority != null && previous?.stream?.id != priority.stream.id) {
            priorityAskedAt = now
            priorityStartMs = 0
        }
        publishPriority(state, priority, now)
        loop.update(effectivePlaylist(normal, priorityItem), takeover)
        saver.message = saverMessage(state, normal.isEmpty())
    }

    /** Tells the settings what the priority stream is doing, so a stream that does not appear is never a silent failure. */
    private fun publishPriority(state: SyncState, active: net.reelstore.player.core.PriorityStream?, now: Long) {
        val server = state.manifest?.priority
        val info = when {
            !app.settings.acceptPriority -> PriorityInfo(PriorityPhase.DISABLED)
            server == null -> PriorityInfo(PriorityPhase.NONE)
            active == null -> PriorityInfo(PriorityPhase.FAILED, server.stream.name, priorityError, priorityBlockedUntil)
            priorityOnAir -> PriorityInfo(PriorityPhase.ON_AIR, server.stream.name, startMs = priorityStartMs)
            else -> PriorityInfo(PriorityPhase.STARTING, server.stream.name)
        }
        app.setPriority(info)
    }

    private fun saverMessage(state: SyncState, nothingPlayable: Boolean): String {
        if (!app.settings.configured) return getString(R.string.player_no_server)
        if (state.total > 0 && nothingPlayable) return getString(R.string.player_downloading, state.downloaded, state.total)
        if (state.status == SyncStatus.OFFLINE && state.manifest == null) return getString(R.string.player_offline)
        if (state.manifest != null && state.manifest.carousels.all { it.items.isEmpty() }) return getString(R.string.player_empty)
        return getString(R.string.player_waiting)
    }

    // LoopHost
    override fun onIdle(idle: Boolean) {
        saver.visibility = if (idle) View.VISIBLE else View.GONE
    }

    override fun onPosition(index: Int, count: Int) = dots.set(index, count)

    override fun onNote(text: String) = app.playLog.add(text)

    override fun onPriorityOnAir() {
        priorityOnAir = true
        priorityError = null
        if (priorityStartMs == 0L && priorityAskedAt != 0L) priorityStartMs = System.currentTimeMillis() - priorityAskedAt
        publishPriority(app.sync.state.value, lastPriority, System.currentTimeMillis())
    }

    override fun onPriorityFailed(reason: String) {
        priorityOnAir = false
        priorityError = reason
        priorityBlockedUntil = System.currentTimeMillis() + PRIORITY_RETRY_MS
        handler.post { recompute(app.sync.state.value) }
        handler.postDelayed({ recompute(app.sync.state.value) }, PRIORITY_RETRY_MS + 500)
    }

    // Touch: corner gesture for the settings, tap for the optional controls.
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.action == MotionEvent.ACTION_DOWN) {
            val corner = maxOf(resources.displayMetrics.widthPixels * 0.18f, 96 * resources.displayMetrics.density)
            val inCorner = event.rawX > window.decorView.width - corner && event.rawY < corner
            if (inCorner) {
                val now = System.currentTimeMillis()
                cornerTaps.add(now)
                cornerTaps.removeAll { now - it > 3000 }
                if (cornerTaps.size >= 5) {
                    cornerTaps.clear()
                    openSettings()
                    return true
                }
            } else if (app.settings.showControls && !isInsideControls(event)) {
                showControls()
            }
        }
        return super.dispatchTouchEvent(event)
    }

    private fun isInsideControls(event: MotionEvent): Boolean {
        if (controls.visibility != View.VISIBLE) return false
        val loc = IntArray(2)
        controls.getLocationOnScreen(loc)
        return event.rawX >= loc[0] && event.rawX <= loc[0] + controls.width && event.rawY >= loc[1] && event.rawY <= loc[1] + controls.height
    }

    private fun showControls() {
        controls.visibility = View.VISIBLE
        handler.removeCallbacks(hideControls)
        handler.postDelayed(hideControls, 4000)
    }

    private val hideControls = Runnable { controls.visibility = View.GONE }

    private fun buildControls(dp: Float): LinearLayout {
        fun button(icon: Int, label: Int, action: () -> Unit) = ImageButton(this).apply {
            setImageResource(icon)
            imageTintList = ColorStateList.valueOf(CONTROL_ICON)
            contentDescription = getString(label)
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.argb(140, 0, 0, 0)) }
            layoutParams = LinearLayout.LayoutParams((64 * dp).toInt(), (64 * dp).toInt()).apply { marginStart = (8 * dp).toInt(); marginEnd = (8 * dp).toInt() }
            setOnClickListener { action(); showControls() }
        }
        pauseButton = button(R.drawable.ic_pause, R.string.player_pause) { togglePause() }
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            visibility = View.GONE
            addView(button(R.drawable.ic_prev, R.string.player_previous) { loop.previous() })
            addView(pauseButton)
            addView(button(R.drawable.ic_next, R.string.player_next) { loop.next() })
        }
    }

    // Remote control: Menu, or holding OK, opens the settings (the corner taps need a touch screen). With "show controls" on,
    // the directional buttons and the media keys drive the player; with it off the remote does nothing else (a clean screen).
    private fun isOk(keyCode: Int) = keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (isOk(keyCode)) {
            event.startTracking()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onKeyLongPress(keyCode: Int, event: KeyEvent): Boolean {
        if (isOk(keyCode)) {
            openSettings()
            return true
        }
        return super.onKeyLongPress(keyCode, event)
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        val controls = app.settings.showControls
        when {
            keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_SETTINGS -> {
                openSettings()
                return true
            }
            isOk(keyCode) && event.isTracking && !event.isCanceled -> {
                if (controls) {
                    showControls()
                    togglePause()
                }
                return true
            }
            controls && (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT || keyCode == KeyEvent.KEYCODE_MEDIA_NEXT || keyCode == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) -> {
                showControls()
                loop.next()
                return true
            }
            controls && (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_MEDIA_PREVIOUS || keyCode == KeyEvent.KEYCODE_MEDIA_REWIND) -> {
                showControls()
                loop.previous()
                return true
            }
            controls && (keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || keyCode == KeyEvent.KEYCODE_MEDIA_PLAY || keyCode == KeyEvent.KEYCODE_MEDIA_PAUSE) -> {
                showControls()
                togglePause()
                return true
            }
        }
        return super.onKeyUp(keyCode, event)
    }

    private fun togglePause() {
        val paused = loop.togglePause()
        // Paused: the button is the logo (its own colours) and means "play". Playing: the pause icon in the logo's violet.
        val dp = resources.displayMetrics.density
        pauseButton.scaleType = if (paused) ImageView.ScaleType.FIT_CENTER else ImageView.ScaleType.CENTER
        val pad = if (paused) (13 * dp).toInt() else 0
        pauseButton.setPadding(pad, pad, pad, pad)
        pauseButton.imageTintList = if (paused) null else ColorStateList.valueOf(CONTROL_ICON)
        pauseButton.setImageResource(if (paused) R.drawable.logo_symbol_small else R.drawable.ic_pause)
        pauseButton.contentDescription = getString(if (paused) R.string.player_play else R.string.player_pause)
    }

    private fun openSettings() {
        val pin = app.settings.pin
        if (pin.isEmpty()) {
            startActivity(Intent(this, SettingsActivity::class.java))
            return
        }
        PinDialog(this, getString(R.string.pin_title), getString(R.string.pin_help), getString(R.string.pin_open), pinGate(pin),
            onUse = { startActivity(Intent(this, SettingsActivity::class.java)) },
            onCancel = {},
        ).show()
    }

    /** The lock after wrong tries is kept on the device, so restarting the app does not skip it. */
    private fun pinGate(pin: String): PinGate {
        val prefs = getSharedPreferences("reelstore_pin_guard", MODE_PRIVATE)
        return PinGate(
            pin,
            load = { PinGuard(prefs.getInt("failures", 0), prefs.getLong("lockedUntil", 0)) },
            save = { g -> prefs.edit().putInt("failures", g.failures).putLong("lockedUntil", g.lockedUntil).apply() },
        )
    }

    /** Back in kiosk lock: with the PIN the tablet is released and the app closes; without a PIN set nothing happens. */
    private fun askExit() {
        val pin = app.settings.pin
        if (pin.isEmpty()) return
        PinDialog(this, getString(R.string.kiosk_exit_title), getString(R.string.kiosk_exit_help), getString(R.string.kiosk_exit_action), pinGate(pin),
            onUse = {
                Kiosk.release(this)
                finish()
            },
            onCancel = {},
        ).show()
    }

    private companion object {
        /** The logo's light violet: the player is always black, so a fixed colour (not a theme one) keeps the icons readable on any video. */
        val CONTROL_ICON = Color.parseColor("#8B7CFF")
    }
}
