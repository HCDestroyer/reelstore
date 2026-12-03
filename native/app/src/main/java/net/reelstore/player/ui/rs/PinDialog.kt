package net.reelstore.player.ui.rs

import android.animation.ObjectAnimator
import android.app.Dialog
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import net.reelstore.player.R
import net.reelstore.player.core.PIN_MAX
import net.reelstore.player.core.PIN_MIN
import net.reelstore.player.core.PinGuard
import net.reelstore.player.core.PinResult
import net.reelstore.player.core.attempt
import net.reelstore.player.core.isLocked
import net.reelstore.player.core.pinLengthOk

enum class PinStatus { IDLE, WRONG, LOCKED, OK }

/** Asks for the settings PIN: the guard is stored by the caller so a restart does not skip the lock. */
class PinGate(val pin: String, val load: () -> PinGuard, val save: (PinGuard) -> Unit)

/**
 * The PIN dialog, with its own number pad (the system keyboard is absent or flaky on kiosk devices, and it makes
 * immersive mode jump). Used to unlock the settings (with a [PinGate]) and to choose a new PIN (without one).
 * The hardware keyboard works too: digits, Delete, Enter, Escape.
 */
class PinDialog(
    context: Context,
    private val title: String,
    private val help: String,
    private val actionLabel: String,
    private val gate: PinGate?,
    private val onUse: (String) -> Unit,
    private val onCancel: () -> Unit,
) : Dialog(context, R.style.RsFullDialog) {
    private val rs = Rs(context)
    private val handler = Handler(Looper.getMainLooper())
    private var value = ""
    private var status = PinStatus.IDLE
    private var triesLeft = 0
    private var guard = gate?.load() ?: PinGuard()

    private lateinit var dots: LinearLayout
    private lateinit var notice: FrameLayout
    private lateinit var openButton: View
    private val keys = mutableListOf<View>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        setCancelable(false)
        setContentView(build())
        // Cover the whole display (the content is laid out by this window, not inset by the system), and keep the
        // owner's system-bar state so an immersive player stays immersive while the PIN is asked.
        window?.apply {
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            clearFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            addFlags(android.view.WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or android.view.WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)
            @Suppress("DEPRECATION")
            decorView.systemUiVisibility = (ownerActivity ?: (context as? android.app.Activity))?.window?.decorView?.systemUiVisibility ?: 0
        }
        setOnKeyListener { _, keyCode, event ->
            if (event.action != KeyEvent.ACTION_DOWN) return@setOnKeyListener false
            when {
                keyCode in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> add(('0' + (keyCode - KeyEvent.KEYCODE_0)).toString())
                keyCode == KeyEvent.KEYCODE_DEL -> back()
                // With a remote the OK button clicks the focused key; a keyboard's Enter (nothing focused) submits.
                keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER -> if (currentFocus != null) return@setOnKeyListener false else submit()
                keyCode == KeyEvent.KEYCODE_ESCAPE || keyCode == KeyEvent.KEYCODE_BACK -> close()
                else -> return@setOnKeyListener false
            }
            true
        }
        refresh()
        // With a remote there is no touch: start on a key so the pad can be driven with the directional buttons.
        if (rs.isTv) keys.getOrNull(4)?.requestFocus()
        if (gate != null && isLocked(guard, System.currentTimeMillis())) {
            status = PinStatus.LOCKED
            refresh()
            tick()
        }
    }

    override fun onStop() {
        handler.removeCallbacksAndMessages(null)
        super.onStop()
    }

    private fun close() {
        dismiss()
        onCancel()
    }

    // ---- layout
    private fun build(): View {
        val short = context.resources.configuration.screenHeightDp < 640
        val root = FrameLayout(context).apply { setBackgroundColor(rs.c(R.color.rs_scrim)) }

        val header = rs.lin().apply {
            gravity = if (short) Gravity.START else Gravity.CENTER_HORIZONTAL
            val badge = FrameLayout(context).apply {
                background = rs.shape(rs.c(R.color.rs_vivid_tint), 18f)
                addView(rs.icon(R.drawable.ic_rs_lock, 26, rs.c(R.color.rs_vivid_text)), FrameLayout.LayoutParams(rs.dp(26), rs.dp(26), Gravity.CENTER))
            }
            addView(badge, rs.lp(rs.dp(52), rs.dp(52)))
            addView(rs.text(title, 20f, true).apply { gravity = if (short) Gravity.START else Gravity.CENTER }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(12) })
            addView(rs.muted(help, 13f).apply { gravity = if (short) Gravity.START else Gravity.CENTER }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(2) })
        }

        dots = rs.lin(false).apply { gravity = Gravity.CENTER; contentDescription = "" }
        val pad = rs.lin().apply {
            gravity = Gravity.CENTER_HORIZONTAL
            addView(dots, rs.lp(rs.wrap, rs.dp(18)))
            addView(grid(), rs.lp(rs.wrap, rs.wrap).apply { topMargin = rs.dp(20) })
        }

        notice = FrameLayout(context).apply { minimumHeight = rs.dp(52) }

        val cancelButton = rs.button(context.getString(R.string.cancel), ButtonStyle.SECONDARY) { close() }
        openButton = rs.button(actionLabel, ButtonStyle.PRIMARY) { submit() }
        val actions = rs.lin(false).apply {
            addView(cancelButton, rs.lp(0, rs.dp(48), 1f))
            addView(openButton, rs.lp(0, rs.dp(48), 2f).apply { marginStart = rs.dp(8) })
        }

        val sheet = rs.island(32f).apply {
            background = rs.shape(rs.c(R.color.rs_surface), 32f, rs.c(R.color.rs_border), 1)
            setPadding(rs.dp(24), rs.dp(24), rs.dp(24), rs.dp(20))
        }
        if (short) {
            val left = rs.lin().apply {
                addView(header, rs.lp(rs.match, rs.wrap))
                addView(notice, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(16) })
                addView(actions, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(12) })
            }
            sheet.gravity = Gravity.CENTER_VERTICAL
            sheet.addView(left, rs.lp(0, rs.wrap, 1f))
            sheet.addView(pad, rs.lp(rs.wrap, rs.wrap).apply { marginStart = rs.dp(28) })
            root.addView(sheet, FrameLayout.LayoutParams(rs.dp(660), rs.wrap, Gravity.CENTER))
        } else {
            sheet.orientation = LinearLayout.VERTICAL
            sheet.gravity = Gravity.CENTER_HORIZONTAL
            sheet.addView(header, rs.lp(rs.match, rs.wrap))
            sheet.addView(pad, rs.lp(rs.wrap, rs.wrap).apply { topMargin = rs.dp(16) })
            sheet.addView(notice, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(12) })
            sheet.addView(actions, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(8) })
            root.addView(sheet, FrameLayout.LayoutParams(rs.match, rs.wrap, Gravity.BOTTOM).apply { setMargins(rs.dp(16), 0, rs.dp(16), rs.dp(36)) })
        }
        return root
    }

    private fun grid(): View {
        val rows = rs.lin()
        val labels = listOf("1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫")
        labels.chunked(3).forEach { row ->
            val line = rs.lin(false)
            row.forEach { label ->
                val key: View = when (label) {
                    "" -> View(context)
                    "⌫" -> keyView(null, R.drawable.ic_rs_backspace) { back() }
                    else -> keyView(label, null) { add(label) }
                }
                if (label != "") keys += key
                line.addView(key, rs.lp(rs.dp(72), rs.dp(64)).apply { setMargins(rs.dp(6), rs.dp(6), rs.dp(6), rs.dp(6)) })
            }
            rows.addView(line)
        }
        return rows
    }

    private fun keyView(label: String?, iconRes: Int?, onClick: () -> Unit): View =
        FrameLayout(context).apply {
            background = rs.ripple(rs.shape(if (label != null) rs.c(R.color.rs_surface_secondary) else 0, 24f))
            isClickable = true
            isFocusable = true
            contentDescription = label ?: context.getString(R.string.pin_backspace)
            setOnClickListener { onClick() }
            rs.focusable(this, 24f)
            if (label != null) addView(rs.text(label, 24f, true).apply { gravity = Gravity.CENTER }, FrameLayout.LayoutParams(rs.match, rs.match))
            if (iconRes != null) addView(rs.icon(iconRes, 24, rs.c(R.color.rs_foreground)), FrameLayout.LayoutParams(rs.dp(24), rs.dp(24), Gravity.CENTER))
        }

    // ---- behaviour
    private val disabled get() = status == PinStatus.LOCKED || status == PinStatus.OK

    private fun add(digit: String) {
        if (disabled) return
        val base = if (status == PinStatus.WRONG) "" else value
        if (base.length < PIN_MAX) value = base + digit
        status = PinStatus.IDLE
        refresh()
    }

    private fun back() {
        if (disabled) return
        value = if (status == PinStatus.WRONG) "" else value.dropLast(1)
        status = PinStatus.IDLE
        refresh()
    }

    private fun submit() {
        if (disabled || !pinLengthOk(value)) return
        if (gate == null) {
            dismiss()
            onUse(value)
            return
        }
        when (val result = attempt(guard, value, gate.pin, System.currentTimeMillis())) {
            is PinResult.Ok -> {
                guard = result.guard
                gate.save(guard)
                status = PinStatus.OK
                refresh()
                handler.postDelayed({ dismiss(); onUse(value) }, 350)
            }
            is PinResult.Wrong -> {
                guard = result.guard
                gate.save(guard)
                triesLeft = result.triesLeft
                status = PinStatus.WRONG
                refresh()
                shake()
            }
            is PinResult.Locked -> {
                guard = result.guard
                gate.save(guard)
                value = ""
                status = PinStatus.LOCKED
                refresh()
                tick()
            }
        }
    }

    /** While locked, counts down to the unlock. */
    private fun tick() {
        handler.removeCallbacksAndMessages(null)
        if (status != PinStatus.LOCKED) return
        if (!isLocked(guard, System.currentTimeMillis())) {
            status = PinStatus.IDLE
            value = ""
            refresh()
            return
        }
        refresh()
        handler.postDelayed({ tick() }, 500)
    }

    private fun shake() {
        ObjectAnimator.ofFloat(dots, View.TRANSLATION_X, 0f, -rs.dpf(6f), rs.dpf(6f), -rs.dpf(6f), rs.dpf(6f), 0f).setDuration(300).start()
    }

    private fun refresh() {
        dots.removeAllViews()
        val slots = maxOf(PIN_MIN, minOf(PIN_MAX, value.length))
        val color = when (status) {
            PinStatus.OK -> rs.c(R.color.rs_success_solid)
            PinStatus.WRONG, PinStatus.LOCKED -> rs.c(R.color.rs_danger)
            PinStatus.IDLE -> rs.c(R.color.rs_vivid)
        }
        for (i in 0 until slots) {
            val filled = i < value.length || status == PinStatus.OK
            val dot = View(context).apply {
                background = if (filled) rs.shape(color, 7f) else rs.shape(0, 7f, rs.c(R.color.rs_border), 2)
            }
            dots.addView(dot, rs.lp(rs.dp(14), rs.dp(14)).apply { setMargins(rs.dp(7), 0, rs.dp(7), 0) })
        }
        dots.contentDescription = "${value.length}"
        keys.forEach { it.alpha = if (disabled) 0.4f else 1f }
        openButton.alpha = if (pinLengthOk(value) && !disabled) 1f else 0.55f
        notice.removeAllViews()
        val view: View = when (status) {
            PinStatus.WRONG -> rs.alert(Kind.DANGER, if (triesLeft == 1) context.getString(R.string.pin_wrong_last) else context.getString(R.string.pin_wrong_tries, triesLeft))
            PinStatus.LOCKED -> rs.alert(Kind.WARNING, context.getString(R.string.pin_locked, maxOf(0, ((guard.lockedUntil - System.currentTimeMillis() + 999) / 1000).toInt())))
            PinStatus.OK -> rs.alert(Kind.SUCCESS, context.getString(R.string.pin_ok_title), context.getString(R.string.pin_ok_body))
            PinStatus.IDLE -> rs.muted(context.getString(R.string.pin_hint)).apply { gravity = Gravity.CENTER }
        }
        notice.addView(view, FrameLayout.LayoutParams(rs.match, if (status == PinStatus.IDLE) rs.dp(52) else rs.wrap, Gravity.CENTER_VERTICAL))
    }
}
