package net.reelstore.player.ui.rs

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.ColorRes
import androidx.annotation.DrawableRes
import androidx.appcompat.widget.SwitchCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import net.reelstore.player.R
import net.reelstore.player.core.Section
import kotlin.math.roundToInt

enum class Kind { INFO, SUCCESS, WARNING, DANGER }
enum class ButtonStyle { PRIMARY, SECONDARY, TERTIARY, DANGER_SOFT }

/**
 * The reusable pieces of the ReelStore look for native screens (the same components as the web page and the design
 * catalogue): island, card, section badge, alert, chip, button, field, switch. Colours and radii come from the generated
 * tokens (the tokens_colors and tokens_dimens resource files); nothing here hard-codes a colour.
 */
class Rs(val ctx: Context) {
    private val density = ctx.resources.displayMetrics.density
    fun dp(v: Int): Int = (v * density).roundToInt()
    fun dpf(v: Float): Float = v * density
    fun c(@ColorRes id: Int): Int = ContextCompat.getColor(ctx, id)

    /** A TV (or a box driven by a remote): no touch, so focus must be visible and spacing leaves room for overscan. */
    val isTv: Boolean
        get() = (ctx.getSystemService(Context.UI_MODE_SERVICE) as? android.app.UiModeManager)?.currentModeType == android.content.res.Configuration.UI_MODE_TYPE_TELEVISION ||
            ctx.packageManager.hasSystemFeature("android.software.leanback")

    /**
     * Makes a control reachable with the remote's directional pad: it can take focus and shows a ring in the focus colour
     * (not on touch, where nothing is focused).
     */
    fun <V : View> focusable(view: V, radiusDp: Float): V {
        view.isFocusable = true
        view.foreground = android.graphics.drawable.StateListDrawable().apply {
            addState(intArrayOf(android.R.attr.state_focused), focusRing(radiusDp))
            addState(intArrayOf(), android.graphics.drawable.ColorDrawable(0))
        }
        // A button also grows a little (its parents must not clip it): with a remote, "which one is selected" must be obvious from across the room.
        if (view !is EditText) {
            view.setOnFocusChangeListener { v, hasFocus -> v.animate().scaleX(if (hasFocus) 1.03f else 1f).scaleY(if (hasFocus) 1.03f else 1f).setDuration(120).start() }
        }
        return view
    }

    /**
     * The focus ring: a thick outer line in the text colour (dark in light mode, white in dark mode) and a thin inner line in the
     * surface colour, so it stands out on a pale card, on the violet gradient and on a dark scrim alike.
     */
    fun focusRing(radiusDp: Float): android.graphics.drawable.Drawable =
        android.graphics.drawable.LayerDrawable(
            arrayOf(
                shape(0, radiusDp, c(R.color.rs_foreground), 3),
                shape(0, maxOf(0f, radiusDp - 3f), c(R.color.rs_surface), 2),
            ),
        ).apply { setLayerInset(1, dp(3), dp(3), dp(3), dp(3)) }

    fun shape(fill: Int, radiusDp: Float, stroke: Int = 0, strokeDp: Int = 0): GradientDrawable =
        GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dpf(radiusDp)
            if (strokeDp > 0) setStroke(dp(strokeDp), stroke)
        }

    fun gradient(c0: Int, c1: Int, radiiDp: FloatArray, stroke: Int = 0): GradientDrawable =
        GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(c0, c1)).apply {
            cornerRadii = FloatArray(8) { dpf(radiiDp[it]) }
            if (stroke != 0) setStroke(dp(1), stroke)
        }

    fun ripple(base: android.graphics.drawable.Drawable): RippleDrawable =
        RippleDrawable(ColorStateList.valueOf(c(R.color.rs_default)), base, null)

    fun text(s: CharSequence, sp: Float = 14f, bold: Boolean = false, color: Int = c(R.color.rs_foreground)): TextView =
        TextView(ctx).apply {
            text = s
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
            setTextColor(color)
            if (bold) typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        }

    fun shapeView(color: Int, sizeDp: Int): View = View(ctx).apply { background = shape(color, sizeDp / 2f) }

    fun muted(s: CharSequence, sp: Float = 12f): TextView = text(s, sp, color = c(R.color.rs_muted))

    fun icon(@DrawableRes id: Int, sizeDp: Int, tint: Int): ImageView =
        ImageView(ctx).apply {
            setImageResource(id)
            setColorFilter(tint)
            layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }

    fun lin(vertical: Boolean = true, gapDp: Int = 0): LinearLayout =
        LinearLayout(ctx).apply {
            orientation = if (vertical) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
            if (gapDp > 0) {
                showDividers = LinearLayout.SHOW_DIVIDER_MIDDLE
                dividerDrawable = GradientDrawable().apply { setSize(dp(gapDp), dp(gapDp)); setColor(0) }
            }
        }

    fun lp(w: Int, h: Int, weight: Float = 0f) = LinearLayout.LayoutParams(w, h, weight)
    val match = ViewGroup.LayoutParams.MATCH_PARENT
    val wrap = ViewGroup.LayoutParams.WRAP_CONTENT

    // ---- section colours
    fun hue(section: Section): Int = c(when (section) {
        Section.ESTADO -> R.color.rs_estado
        Section.CONEXION -> R.color.rs_conexion
        Section.CONTENIDO -> R.color.rs_contenido
        Section.REPRODUCCION -> R.color.rs_reproduccion
        Section.DISPOSITIVO -> R.color.rs_dispositivo
        Section.SEGURIDAD -> R.color.rs_seguridad
    })

    fun tint(section: Section): Int = c(when (section) {
        Section.ESTADO -> R.color.rs_estado_tint
        Section.CONEXION -> R.color.rs_conexion_tint
        Section.CONTENIDO -> R.color.rs_contenido_tint
        Section.REPRODUCCION -> R.color.rs_reproduccion_tint
        Section.DISPOSITIVO -> R.color.rs_dispositivo_tint
        Section.SEGURIDAD -> R.color.rs_seguridad_tint
    })

    @DrawableRes fun sectionIcon(section: Section): Int = when (section) {
        Section.ESTADO -> R.drawable.ic_rs_activity
        Section.CONEXION -> R.drawable.ic_rs_wifi
        Section.CONTENIDO -> R.drawable.ic_rs_layers
        Section.REPRODUCCION -> R.drawable.ic_rs_play
        Section.DISPOSITIVO -> R.drawable.ic_rs_monitor
        Section.SEGURIDAD -> R.drawable.ic_rs_shield
    }

    fun sectionLabel(section: Section): String = ctx.getString(when (section) {
        Section.ESTADO -> R.string.sec_estado
        Section.CONEXION -> R.string.sec_conexion
        Section.CONTENIDO -> R.string.sec_contenido
        Section.REPRODUCCION -> R.string.sec_reproduccion
        Section.DISPOSITIVO -> R.string.sec_dispositivo
        Section.SEGURIDAD -> R.string.sec_seguridad
    })

    fun sectionHelp(section: Section): String = ctx.getString(when (section) {
        Section.ESTADO -> R.string.help_estado
        Section.CONEXION -> R.string.help_conexion
        Section.CONTENIDO -> R.string.help_contenido
        Section.REPRODUCCION -> R.string.help_reproduccion
        Section.DISPOSITIVO -> R.string.help_dispositivo
        Section.SEGURIDAD -> R.string.help_seguridad
    })

    /** The icon chip of a section, in the section's own colour. */
    fun badge(section: Section, sizeDp: Int): View =
        FrameLayout(ctx).apply {
            background = shape(tint(section), sizeDp * 0.36f)
            layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
            addView(icon(sectionIcon(section), (sizeDp * 0.57f).roundToInt(), hue(section)), FrameLayout.LayoutParams(dp((sizeDp * 0.57f).roundToInt()), dp((sizeDp * 0.57f).roundToInt()), Gravity.CENTER))
        }

    // ---- surfaces
    /** A floating surface detached from the content. */
    fun island(radiusDp: Float = 28f): LinearLayout =
        lin(false).apply {
            // A focus ring or a button that grows a little is drawn over the padding: it must not be clipped there.
            clipToPadding = false
            clipChildren = false
            background = shape(c(R.color.rs_island_glass), radiusDp, c(R.color.rs_border), 1)
            ViewCompat.setElevation(this, dpf(10f))
            gravity = Gravity.CENTER_VERTICAL
        }

    fun card(vararg children: View): LinearLayout =
        lin().apply {
            clipToPadding = false
            clipChildren = false
            background = shape(c(R.color.rs_surface), 24f, c(R.color.rs_border), 1)
            setPadding(dp(20), dp(20), dp(20), dp(20))
            children.forEachIndexed { i, v ->
                addView(v, lp(match, wrap).apply { if (i > 0) topMargin = dp(20) })
            }
        }

    // ---- small things
    fun changedTag(): TextView =
        text(ctx.getString(R.string.modified), 11f, true, c(R.color.rs_vivid_text)).apply {
            background = shape(c(R.color.rs_vivid_tint), 10f)
            setPadding(dp(8), dp(2), dp(8), dp(2))
            visibility = View.GONE
        }

    fun chip(label: String, kind: Kind?): TextView {
        val (bg, fg) = when (kind) {
            Kind.SUCCESS -> c(R.color.rs_success_gradient_0) to c(R.color.rs_estado)
            Kind.DANGER -> c(R.color.rs_danger_gradient_0) to c(R.color.rs_seguridad)
            Kind.WARNING -> c(R.color.rs_warning_gradient_0) to c(R.color.rs_reproduccion)
            Kind.INFO -> c(R.color.rs_vivid_tint) to c(R.color.rs_vivid_text)
            null -> c(R.color.rs_default) to c(R.color.rs_muted)
        }
        return text(label, 12f, true, fg).apply {
            background = shape(bg, 13f)
            setPadding(dp(12), dp(4), dp(12), dp(4))
        }
    }

    fun alert(kind: Kind, title: String, body: String? = null): View {
        val (g0, g1, edge, solid) = when (kind) {
            Kind.INFO -> listOf(R.color.rs_info_gradient_0, R.color.rs_info_gradient_1, R.color.rs_info_edge, R.color.rs_info_solid)
            Kind.SUCCESS -> listOf(R.color.rs_success_gradient_0, R.color.rs_success_gradient_1, R.color.rs_success_edge, R.color.rs_success_solid)
            Kind.WARNING -> listOf(R.color.rs_warning_gradient_0, R.color.rs_warning_gradient_1, R.color.rs_warning_edge, R.color.rs_warning_solid)
            Kind.DANGER -> listOf(R.color.rs_danger_gradient_0, R.color.rs_danger_gradient_1, R.color.rs_danger_edge, R.color.rs_danger_solid)
        }
        val iconRes = when (kind) {
            Kind.INFO -> R.drawable.ic_rs_info
            Kind.SUCCESS -> R.drawable.ic_rs_circle_check
            Kind.WARNING -> R.drawable.ic_rs_alert_triangle
            Kind.DANGER -> R.drawable.ic_rs_circle_alert
        }
        val ink = if (kind == Kind.WARNING) c(R.color.rs_on_warning) else c(R.color.rs_accent_foreground)
        val badge = FrameLayout(ctx).apply {
            background = shape(c(solid), 14f)
            addView(icon(iconRes, 22, ink), FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER))
        }
        val texts = lin().apply {
            addView(text(title, 14f, true))
            if (body != null) addView(text(body, 13f).apply { alpha = 0.8f }, lp(wrap, wrap).apply { topMargin = dp(2) })
        }
        return lin(false).apply {
            gravity = Gravity.CENTER_VERTICAL
            background = gradient(c(g0), c(g1), floatArrayOf(22f, 22f, 22f, 22f, 22f, 22f, 8f, 8f), c(edge))
            setPadding(dp(14), dp(14), dp(16), dp(14))
            addView(badge, lp(dp(40), dp(40)))
            addView(texts, lp(0, wrap, 1f).apply { marginStart = dp(14) })
            contentDescription = title
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
    }

    fun button(label: String, style: ButtonStyle = ButtonStyle.SECONDARY, @DrawableRes iconRes: Int? = null, onClick: () -> Unit): View {
        val (bg, fg) = when (style) {
            ButtonStyle.PRIMARY -> null to c(R.color.rs_accent_foreground)
            ButtonStyle.SECONDARY -> shape(c(R.color.rs_default), 24f) to c(R.color.rs_foreground)
            ButtonStyle.TERTIARY -> shape(0, 24f) to c(R.color.rs_foreground)
            ButtonStyle.DANGER_SOFT -> shape(c(R.color.rs_danger_gradient_0), 24f) to c(R.color.rs_seguridad)
        }
        return lin(false).apply {
            gravity = Gravity.CENTER
            minimumHeight = dp(48)
            // An icon-only button is a round target with the icon centred (padding would squeeze the icon).
            if (label.isEmpty()) setPadding(0, 0, 0, 0) else setPadding(dp(18), 0, dp(18), 0)
            background = ripple(bg ?: GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(c(R.color.rs_save_gradient_0), c(R.color.rs_save_gradient_1))).apply { cornerRadius = dpf(24f) })
            if (iconRes != null) addView(icon(iconRes, 20, fg), lp(dp(20), dp(20)).apply { if (label.isNotEmpty()) marginEnd = dp(8) })
            if (label.isNotEmpty()) addView(text(label, 14f, true, fg).apply { isSingleLine = true })
            isClickable = true
            isFocusable = true
            contentDescription = label
            setOnClickListener { onClick() }
        }.also { focusable(it, 24f) }
    }

    fun field(value: String, inputType: Int = InputType.TYPE_CLASS_TEXT, hint: String? = null, onChange: (String) -> Unit): EditText =
        EditText(ctx).apply {
            setText(value)
            this.inputType = inputType
            this.hint = hint
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            setTextColor(c(R.color.rs_field_foreground))
            setHintTextColor(c(R.color.rs_field_placeholder))
            background = shape(c(R.color.rs_field_background), 15f, fieldStroke(), if (isTv) 2 else 1)
            minimumHeight = dp(52)
            setPadding(dp(16), 0, dp(16), 0)
            maxLines = 1
            isSingleLine = true
            // "Done" on the keyboard closes it, so the save island is reachable again.
            imeOptions = android.view.inputmethod.EditorInfo.IME_ACTION_DONE
            setOnEditorActionListener { v, actionId, _ ->
                if (actionId == android.view.inputmethod.EditorInfo.IME_ACTION_DONE) {
                    // With a remote the focus must stay where the person was (they continue with the directional pad).
                    if (!isTv) v.clearFocus()
                    (ctx.getSystemService(Context.INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager).hideSoftInputFromWindow(v.windowToken, 0)
                    true
                } else {
                    false
                }
            }
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, st: Int, c: Int, a: Int) {}
                override fun onTextChanged(s: CharSequence?, st: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: android.text.Editable?) = onChange(s?.toString() ?: "")
            })
        }.also { focusable(it, 15f) }

    /** Fields must be visible from the sofa: on a TV the outline is the muted colour, not the faint border. */
    private fun fieldStroke(): Int = if (isTv) c(R.color.rs_muted) else c(R.color.rs_border)

    /** Marks a field as changed (vivid ring) or normal. */
    fun ring(view: View, changed: Boolean, invalid: Boolean = false) {
        val stroke = when { invalid -> c(R.color.rs_danger); changed -> c(R.color.rs_focus); else -> fieldStroke() }
        view.background = shape(c(R.color.rs_field_background), 15f, stroke, if (changed || invalid || isTv) 2 else 1)
    }

    fun switchView(checked: Boolean, label: String, onChange: (Boolean) -> Unit): SwitchCompat =
        SwitchCompat(ctx).apply {
            isChecked = checked
            contentDescription = label
            thumbTintList = ColorStateList.valueOf(c(R.color.rs_accent_foreground))
            // Off must read as "off" on a pale card (the old track was almost the card colour): a visible grey, accent when on.
            trackTintList = ColorStateList(
                arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                intArrayOf(c(R.color.rs_accent), androidx.core.graphics.ColorUtils.setAlphaComponent(c(R.color.rs_muted), 0x99)),
            )
            setOnCheckedChangeListener { _, value -> onChange(value) }
            minHeight = dp(48)
            setPadding(dp(6), 0, dp(6), 0)
        }.also { focusable(it, 24f) }
}
