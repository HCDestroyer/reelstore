package net.reelstore.player.ui

import android.os.Bundle
import android.text.InputType
import android.text.format.DateUtils
import android.text.format.Formatter
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import net.reelstore.player.BuildConfig
import net.reelstore.player.R
import net.reelstore.player.ReelStoreApp
import net.reelstore.player.core.Draft
import net.reelstore.player.core.DraftKey
import net.reelstore.player.core.Section
import net.reelstore.player.core.changedKeys
import net.reelstore.player.core.changedSections
import net.reelstore.player.core.isValidServerUrl
import net.reelstore.player.core.manifestQuery
import net.reelstore.player.core.normalizeServerUrl
import net.reelstore.player.core.parseManifest
import net.reelstore.player.core.pinLengthOk
import net.reelstore.player.core.resolveUrl
import net.reelstore.player.data.Http
import net.reelstore.player.data.HttpStatusException
import net.reelstore.player.data.Settings
import net.reelstore.player.sync.SyncStatus
import net.reelstore.player.ui.rs.ButtonStyle
import net.reelstore.player.ui.rs.Kind
import net.reelstore.player.ui.rs.PairDialog
import net.reelstore.player.ui.rs.PinDialog
import net.reelstore.player.ui.rs.Rs
import org.json.JSONArray

/**
 * Settings as pages (one section at a time) with a draft: nothing is applied until "Guardar cambios", and "Descartar"
 * goes back to what is saved. Navigation and the save bar are floating islands; risky actions (Seguridad) apply at once
 * but ask first. Mirrors the web settings page and the design catalogue.
 */
class SettingsActivity : AppCompatActivity() {
    private val app get() = application as ReelStoreApp
    private lateinit var rs: Rs
    private lateinit var saved: Draft
    private lateinit var draft: Draft
    private var section = Section.ESTADO
    private var justSaved = false
    private val invalid = mutableSetOf<DraftKey>()
    private val updaters = mutableListOf<() -> Unit>()
    /** What the last connection test said; the notice is built fresh on every render (a view cannot be reinserted under a new parent). */
    private var testOutcome: Triple<Kind, String, String>? = null

    private lateinit var pageHost: LinearLayout
    private lateinit var navSide: FrameLayout
    private lateinit var navBottom: FrameLayout
    private lateinit var actionSlot: FrameLayout
    private lateinit var scroll: ScrollView
    private lateinit var headerHost: FrameLayout
    private var wide = false
    private var imeVisible = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setTheme(R.style.SettingsTheme)
        // The settings are a normal screen: system bars shown, content laid out between them (the player hides them).
        applySystemBars(false)
        rs = Rs(this)
        saved = app.settings.toDraft()
        draft = saved
        section = if (saved.serverUrl.isEmpty()) Section.CONEXION else Section.ESTADO
        wide = resources.configuration.screenWidthDp >= 840
        title = getString(R.string.settings_title)

        setContentView(buildRoot())
        val night = (resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
        render()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = requestBack()
        })
        lifecycleScope.launch {
            app.sync.state.collect { if (section == Section.ESTADO) renderPage() }
        }
        lifecycleScope.launch {
            app.priority.collect { if (section == Section.ESTADO) renderPage() }
        }
    }

    override fun onResume() {
        super.onResume()
        applySystemBars(false)
    }

    // ---------------------------------------------------------------- frame
    private fun buildRoot(): View {
        val root = FrameLayout(this).apply { setBackgroundColor(rs.c(R.color.rs_background)) }
        // Android 15 forces edge-to-edge and older ROMs sometimes keep a bar over the content: whatever the system says the
        // bars cover, the screen keeps clear of it (top for the status bar, bottom for the navigation buttons, sides for a notch).
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            // A TV may crop the edges of the picture (overscan): keep 5% clear on every side.
            val tvX = if (rs.isTv) (resources.displayMetrics.widthPixels * 0.05f).toInt() else 0
            val tvY = if (rs.isTv) (resources.displayMetrics.heightPixels * 0.05f).toInt() else 0
            v.setPadding(bars.left + tvX, bars.top + tvY, bars.right + tvX, bars.bottom + tvY)
            WindowInsetsCompat.CONSUMED
        }

        root.viewTreeObserver.addOnGlobalLayoutListener {
            val frame = android.graphics.Rect()
            root.getWindowVisibleDisplayFrame(frame)
            val screenHeight = root.rootView.height
            val visible = screenHeight - frame.bottom > screenHeight * 0.15f
            if (visible != imeVisible) {
                imeVisible = visible
                applyKeyboardLayout()
            }
            // The keyboard resizes the page after the field got focus (and again while it animates): check on every layout.
            if (imeVisible) (currentFocus as? EditText)?.let { keepInView(it) }
        }

        pageHost = rs.lin()
        scroll = ScrollView(this).apply {
            isFillViewport = false
            clipToPadding = false
            setPadding(0, 0, 0, rs.dp(if (wide) 120 else 200))
            // Side space: at least 16 dp, and more on wide screens so the content never gets wider than 720 dp and stays centred.
            val areaPx = resources.displayMetrics.widthPixels - if (wide) rs.dp(264 + 16) else 0
            val side = maxOf(rs.dp(16), (areaPx - rs.dp(720)) / 2)
            addView(FrameLayout(context).apply {
                setPadding(side, rs.dp(8), side, 0)
                addView(pageHost, FrameLayout.LayoutParams(rs.match, rs.wrap))
            })
        }
        // The header stays put while the page scrolls under it.
        headerHost = FrameLayout(this).apply { setBackgroundColor(rs.c(R.color.rs_background)) }
        val column = rs.lin()
        column.addView(headerHost, rs.lp(rs.match, rs.wrap))
        column.addView(View(this).apply { setBackgroundColor(rs.c(R.color.rs_separator)) }, rs.lp(rs.match, rs.dp(1)))
        column.addView(scroll, rs.lp(rs.match, 0, 1f))

        navSide = FrameLayout(this).apply {
            // Above the page: the page paints after it and would cut the island's shadow at the seam.
            ViewCompat.setElevation(this, rs.dpf(12f))
            translationZ = rs.dpf(12f)
        }
        navBottom = FrameLayout(this)
        actionSlot = FrameLayout(this)
        // The islands cast a shadow outside their own bounds: no parent may clip it (it showed as a cut-off edge).
        root.clipChildren = false
        root.clipToPadding = false
        listOf(navSide, navBottom, actionSlot).forEach { it.clipChildren = false; it.clipToPadding = false }

        if (wide) {
            val row = rs.lin(false)
            row.clipChildren = false
            row.clipToPadding = false
            row.addView(navSide, rs.lp(rs.dp(264), rs.match).apply { setMargins(rs.dp(16), rs.dp(16), rs.dp(16), rs.dp(16)) })
            val content = FrameLayout(this)
            content.clipChildren = false
            content.addView(column, FrameLayout.LayoutParams(rs.match, rs.match))
            content.addView(actionSlot, FrameLayout.LayoutParams(rs.wrap, rs.wrap, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply { bottomMargin = rs.dp(24) })
            row.addView(content, rs.lp(0, rs.match, 1f))
            root.addView(row, FrameLayout.LayoutParams(rs.match, rs.match))
        } else {
            root.addView(column, FrameLayout.LayoutParams(rs.match, rs.match))
            val bottom = rs.lin().apply { gravity = Gravity.BOTTOM; clipChildren = false; clipToPadding = false }
            bottom.addView(actionSlot, rs.lp(rs.match, rs.wrap).apply { setMargins(rs.dp(16), 0, rs.dp(16), rs.dp(12)) })
            bottom.addView(navBottom, rs.lp(rs.match, rs.dp(64)).apply { setMargins(rs.dp(16), 0, rs.dp(16), rs.dp(12)) })
            root.addView(bottom, FrameLayout.LayoutParams(rs.match, rs.wrap, Gravity.BOTTOM))
        }
        return root
    }

    /**
     * While the keyboard is open the navigation island is hidden (it would cover the field being edited) and only the save
     * island stays, with room under the page so the field can scroll above it.
     */
    private fun applyKeyboardLayout() {
        navBottom.visibility = if (imeVisible && !wide) View.GONE else View.VISIBLE
        // A TV keyboard is a panel over the page: the side navigation and the save island would float in the middle of
        // the screen above it, so they wait until the keyboard is closed (its check key).
        val tvTyping = imeVisible && rs.isTv
        navSide.visibility = if (tvTyping) View.GONE else View.VISIBLE
        actionSlot.visibility = if (tvTyping) View.GONE else View.VISIBLE
        scroll.setPadding(0, 0, 0, rs.dp(if (imeVisible) (if (rs.isTv) 24 else 96) else if (wide) 120 else 200))
        if (imeVisible) currentFocus?.let { scrollAboveIsland(it) }
    }

    private fun scrollAboveIsland(view: View) {
        // Once now and again after the keyboard has finished resizing the page.
        listOf(0L, 150L, 450L).forEach { delay -> scroll.postDelayed({ if (imeVisible) keepInView(view) }, delay) }
    }

    /** Scrolls (up or down) just enough that the whole field is inside the visible part of the page, above the keyboard. */
    private fun keepInView(view: View) {
        val r = android.graphics.Rect()
        view.getDrawingRect(r)
        scroll.offsetDescendantRectToMyCoords(view, r)
        val margin = rs.dp(16)
        val top = scroll.scrollY
        val bottom = top + scroll.height - scroll.paddingBottom
        when {
            r.bottom + margin > bottom -> scroll.scrollTo(0, r.bottom + margin - (scroll.height - scroll.paddingBottom))
            r.top - margin < top -> scroll.scrollTo(0, maxOf(0, r.top - margin))
        }
    }

    private fun render() {
        renderPage()
        renderChrome()
    }

    /**
     * With a remote, DOWN from the last control of the page must reach the save island ("Descartar", "Guardar"), not the "Volver"
     * button of the side navigation (which is nearer in a straight line). The links are redone after every render.
     */
    private fun linkActionFocus() {
        if (actionSlot.visibility != View.VISIBLE) return
        val island = actionSlot.getChildAt(0) ?: return
        val actions = ArrayList<View>()
        island.addFocusables(actions, View.FOCUS_DOWN)
        val first = actions.firstOrNull() ?: return
        val controls = ArrayList<View>()
        pageHost.addFocusables(controls, View.FOCUS_DOWN)
        val loc = IntArray(2)
        val last = controls.filter { it.isShown }.maxByOrNull { v -> v.getLocationOnScreen(loc); loc[1] } ?: return
        if (first.id == View.NO_ID) first.id = View.generateViewId()
        if (last.id == View.NO_ID) last.id = View.generateViewId()
        last.nextFocusDownId = first.id
        actions.forEach { it.nextFocusUpId = last.id }
    }

    private val changed get() = changedKeys(saved, draft)
    private val canSave get() = changed.isNotEmpty() && invalid.isEmpty() && (draft.serverUrl.isEmpty() || isValidServerUrl(draft.serverUrl))

    /** Called when something in the draft changes: updates tags, rings, the navigation dots and the save island. */
    private fun onDraftChanged() {
        updaters.forEach { it() }
        justSaved = false
        renderChrome()
    }

    private fun renderChrome() {
        val dirty = changedSections(changed)
        // Navigation
        val nav = if (wide) sideNav(dirty) else bottomNav(dirty)
        val slot = if (wide) navSide else navBottom
        slot.removeAllViews()
        slot.addView(nav, FrameLayout.LayoutParams(rs.match, rs.match))
        // Save island
        actionSlot.removeAllViews()
        val count = changed.size
        if (count > 0) {
            actionSlot.addView(actionIsland(count))
        } else if (justSaved) {
            val island = rs.island().apply { setPadding(rs.dp(20), rs.dp(12), rs.dp(20), rs.dp(12)) }
            island.addView(rs.icon(R.drawable.ic_rs_check, 18, rs.c(R.color.rs_success_solid)), rs.lp(rs.dp(18), rs.dp(18)))
            island.addView(rs.text(getString(R.string.saved), 14f, true), rs.lp(rs.wrap, rs.wrap).apply { marginStart = rs.dp(8) })
            actionSlot.addView(island, FrameLayout.LayoutParams(rs.wrap, rs.wrap, Gravity.CENTER_HORIZONTAL))
        }
        actionSlot.post { linkActionFocus() }
    }

    private fun sideNav(dirty: Set<Section>): View {
        val island = rs.island().apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.TOP
            setPadding(rs.dp(14), rs.dp(14), rs.dp(14), rs.dp(14))
            background = rs.shape(rs.c(R.color.rs_surface), 28f, rs.c(R.color.rs_border), 1)
        }
        val brand = rs.lin(false).apply { gravity = Gravity.CENTER_VERTICAL }
        brand.addView(rs.text(getString(R.string.app_name), 16f, true))
        island.addView(brand, rs.lp(rs.match, rs.wrap).apply { setMargins(rs.dp(8), rs.dp(4), 0, rs.dp(16)) })
        Section.values().forEach { s ->
            val active = s == section
            val row = rs.lin(false).apply {
                gravity = Gravity.CENTER_VERTICAL
                setPadding(rs.dp(10), 0, rs.dp(10), 0)
                background = rs.ripple(if (active) rs.shape(rs.c(R.color.rs_vivid_tint), 16f, rs.c(R.color.rs_vivid), 1) else rs.shape(0, 16f))
                isClickable = true
                isFocusable = true
                contentDescription = rs.sectionLabel(s)
                setOnClickListener { goTo(s) }
                rs.focusable(this, 16f)
            }
            row.addView(rs.badge(s, 28))
            row.addView(rs.text(rs.sectionLabel(s), 14f, active).apply { setPadding(rs.dp(12), 0, 0, 0) }, rs.lp(0, rs.wrap, 1f))
            if (s in dirty) row.addView(rs.shapeView(rs.c(R.color.rs_vivid), 8), rs.lp(rs.dp(8), rs.dp(8)))
            island.addView(row, rs.lp(rs.match, rs.dp(46)).apply { bottomMargin = rs.dp(4) })
        }
        val spacer = View(this)
        island.addView(spacer, rs.lp(rs.match, 0, 1f))
        island.addView(rs.button(getString(R.string.back_to_player), ButtonStyle.SECONDARY, R.drawable.ic_rs_arrow_left) { requestBack() }, rs.lp(rs.match, rs.dp(44)))
        return island
    }

    private fun bottomNav(dirty: Set<Section>): View {
        val island = rs.island(32f).apply { setPadding(rs.dp(8), rs.dp(8), rs.dp(8), rs.dp(8)); weightSum = Section.values().size.toFloat() }
        Section.values().forEach { s ->
            val active = s == section
            val cell = FrameLayout(this).apply {
                background = rs.ripple(if (active) rs.shape(rs.c(R.color.rs_vivid_tint), 24f, rs.c(R.color.rs_vivid), 1) else rs.shape(0, 24f))
                isClickable = true
                isFocusable = true
                contentDescription = rs.sectionLabel(s)
                setOnClickListener { goTo(s) }
                rs.focusable(this, 24f)
            }
            cell.addView(rs.badge(s, 32), FrameLayout.LayoutParams(rs.dp(32), rs.dp(32), Gravity.CENTER))
            if (s in dirty) cell.addView(rs.shapeView(rs.c(R.color.rs_vivid), 8), FrameLayout.LayoutParams(rs.dp(8), rs.dp(8), Gravity.TOP or Gravity.END).apply { setMargins(0, rs.dp(8), rs.dp(8), 0) })
            island.addView(cell, rs.lp(0, rs.dp(48), 1f))
        }
        return island
    }

    private fun actionIsland(count: Int): View {
        val island = rs.island().apply { setPadding(rs.dp(16), rs.dp(8), rs.dp(8), rs.dp(8)) }
        island.addView(rs.shapeView(rs.c(R.color.rs_vivid), 10), rs.lp(rs.dp(10), rs.dp(10)))
        val label = if (count == 1) getString(if (wide) R.string.unsaved_one else R.string.change_one) else getString(if (wide) R.string.unsaved_many else R.string.change_many, count)
        val texts = rs.lin().apply {
            addView(rs.text(label, 14f, true))
            if (wide) addView(rs.muted(getString(R.string.unsaved_help)))
        }
        island.addView(texts, rs.lp(0, rs.wrap, 1f).apply { setMargins(rs.dp(12), 0, rs.dp(8), 0) })
        island.addView(rs.button(getString(R.string.discard), ButtonStyle.SECONDARY) { discard() }, rs.lp(rs.wrap, rs.dp(48)))
        val save = rs.button(getString(if (wide) R.string.save_changes else R.string.save_short), ButtonStyle.PRIMARY, R.drawable.ic_rs_check) { save() }
        save.alpha = if (canSave) 1f else 0.5f
        island.addView(save, rs.lp(rs.wrap, rs.dp(48)).apply { marginStart = rs.dp(8) })
        return island
    }

    private fun goTo(s: Section) {
        if (s == section) return
        section = s
        testOutcome = null
        render()
        scroll.scrollTo(0, 0)
    }

    // ---------------------------------------------------------------- actions
    private fun hideKeyboard() {
        currentFocus?.let { v ->
            v.clearFocus()
            (getSystemService(INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager).hideSoftInputFromWindow(v.windowToken, 0)
        }
    }

    private fun save() {
        if (!canSave) return
        hideKeyboard()
        app.settings.apply(draft)
        Kiosk.sync(this, app.settings.kioskLock)
        saved = app.settings.toDraft()
        draft = saved
        invalid.clear()
        justSaved = true
        app.sync.start()
        render()
        pageHost.postDelayed({ if (justSaved) { justSaved = false; renderChrome() } }, 2200)
    }

    private fun discard() {
        hideKeyboard()
        draft = saved
        invalid.clear()
        render()
    }

    private fun requestBack() {
        if (changed.isEmpty()) {
            finish()
            return
        }
        AlertDialog.Builder(this)
            .setTitle(R.string.leave_title)
            .setMessage(R.string.leave_body)
            .setNegativeButton(R.string.leave_stay, null)
            .setNeutralButton(R.string.leave_discard) { _, _ -> finish() }
            .setPositiveButton(R.string.leave_save) { _, _ -> if (canSave) { save(); finish() } else Toast.makeText(this, R.string.server_url_invalid, Toast.LENGTH_LONG).show() }
            .show()
    }

    // ---------------------------------------------------------------- pages
    private fun renderPage() {
        updaters.clear()
        pageHost.removeAllViews()
        val header = rs.lin(false).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(rs.dp(16), rs.dp(12), rs.dp(16), rs.dp(12))
        }
        header.addView(rs.badge(section, 40))
        val titles = rs.lin().apply {
            addView(rs.text(rs.sectionLabel(section), 24f, true))
            addView(rs.muted(rs.sectionHelp(section), 14f))
        }
        header.addView(titles, rs.lp(0, rs.wrap, 1f).apply { marginStart = rs.dp(12) })
        if (!wide) {
            val back = rs.button("", ButtonStyle.SECONDARY, R.drawable.ic_rs_arrow_left) { requestBack() }
            back.contentDescription = getString(R.string.back_to_player)
            header.addView(back, rs.lp(rs.dp(48), rs.dp(48)))
        }
        headerHost.removeAllViews()
        headerHost.addView(header, FrameLayout.LayoutParams(rs.match, rs.wrap))
        if (app.settings.serverUrl.isEmpty()) pageHost.addView(rs.alert(Kind.INFO, getString(R.string.settings_back_needs_server)), rs.lp(rs.match, rs.wrap).apply { bottomMargin = rs.dp(16) })
        when (section) {
            Section.ESTADO -> pageEstado()
            Section.CONEXION -> pageConexion()
            Section.CONTENIDO -> pageContenido()
            Section.REPRODUCCION -> pageReproduccion()
            Section.DISPOSITIVO -> pageDispositivo()
            Section.SEGURIDAD -> pageSeguridad()
        }
        pageHost.post { linkActionFocus() }
    }

    private fun add(v: View, topDp: Int = 0) = pageHost.addView(v, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(topDp) })

    private fun isChanged(key: DraftKey) = key in changed

    /** "Label [Modificado]" above a control; the tag follows the draft. */
    private fun labelWithTag(label: String, key: DraftKey): View {
        val tag = rs.changedTag()
        updaters += { tag.visibility = if (isChanged(key)) View.VISIBLE else View.GONE }
        updaters.last()()
        return rs.lin(false).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(rs.text(label, 14f, true))
            addView(tag, rs.lp(rs.wrap, rs.wrap).apply { marginStart = rs.dp(8) })
        }
    }

    private fun switchRow(label: String, help: String, key: DraftKey, value: Boolean, onChange: (Boolean) -> Unit): View {
        val top = rs.lin(false).apply { gravity = Gravity.CENTER_VERTICAL }
        top.addView(labelWithTag(label, key), rs.lp(0, rs.wrap, 1f))
        top.addView(rs.switchView(value, label) { v -> onChange(v); onDraftChanged() })
        return rs.lin().apply {
            addView(top)
            addView(rs.muted(help), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(2) })
        }
    }

    private fun textRow(label: String, help: String?, key: DraftKey, value: String, inputType: Int, validate: (String) -> Boolean = { true }, hint: String? = null, onChange: (String) -> Unit): View {
        val box = rs.lin()
        box.addView(labelWithTag(label, key))
        var error: TextView? = null
        val field = rs.field(value, inputType, hint) { text ->
            val ok = validate(text)
            if (ok) { invalid.remove(key); onChange(text) } else invalid.add(key)
            onDraftChanged()
            error?.visibility = if (ok) View.GONE else View.VISIBLE
        }
        field.setOnFocusChangeListener { v, hasFocus -> if (hasFocus && imeVisible) scrollAboveIsland(v) }
        updaters += { rs.ring(field, isChanged(key), key in invalid) }
        updaters.last()()
        box.addView(field, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(6) })
        error = rs.text("", 12f, color = rs.c(R.color.rs_danger)).apply { visibility = View.GONE }
        box.addView(error, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(4) })
        if (help != null) box.addView(rs.muted(help), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(4) })
        return box.also { b -> error.text = ""; b.tag = error }
    }

    private fun numberRow(label: String, help: String?, key: DraftKey, value: Long, min: Long, max: Long, onChange: (Long) -> Unit): View {
        val row = textRow(label, help, key, value.toString(), InputType.TYPE_CLASS_NUMBER, { it.toLongOrNull()?.let { n -> n in min..max } == true }) { onChange(it.toLong()) }
        (row.tag as? TextView)?.text = getString(R.string.number_invalid, min.toInt(), max.toInt())
        return row
    }

    private fun selectRow(label: String, help: String?, key: DraftKey, options: List<Pair<String, String>>, value: String, onChange: (String) -> Unit): View {
        val box = rs.lin()
        box.addView(labelWithTag(label, key))
        val current = options.firstOrNull { it.first == value }?.second ?: value
        val trigger = rs.lin(false).apply {
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = rs.dp(52)
            setPadding(rs.dp(16), 0, rs.dp(16), 0)
            isClickable = true
            isFocusable = true
            contentDescription = "$label: $current"
            rs.focusable(this, 15f)
            addView(rs.text(current, 16f), rs.lp(0, rs.wrap, 1f))
            addView(rs.icon(R.drawable.ic_rs_chevron_down, 18, rs.c(R.color.rs_muted)), rs.lp(rs.dp(18), rs.dp(18)))
            setOnClickListener {
                AlertDialog.Builder(this@SettingsActivity)
                    .setTitle(label)
                    .setSingleChoiceItems(options.map { it.second }.toTypedArray(), options.indexOfFirst { it.first == value }) { d, which ->
                        d.dismiss()
                        onChange(options[which].first)
                        onDraftChanged()
                        renderPage()
                    }
                    .setNegativeButton(R.string.cancel, null)
                    .show()
            }
        }
        updaters += { rs.ring(trigger, isChanged(key)) }
        updaters.last()()
        box.addView(trigger, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(6) })
        if (help != null) box.addView(rs.muted(help), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(4) })
        return box
    }

    private fun pageEstado() {
        val state = app.sync.state.value
        val rows = rs.lin()
        fun row(label: String, value: View) {
            rows.addView(rs.lin(false).apply {
                gravity = Gravity.CENTER_VERTICAL
                addView(rs.muted(label, 14f), rs.lp(0, rs.wrap, 1f))
                addView(value)
            }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(12) })
        }
        val (syncLabel, kind) = when (state.status) {
            SyncStatus.IDLE -> getString(R.string.status_idle) to null
            SyncStatus.SYNCING -> (if (state.total > 0) getString(R.string.player_downloading, state.downloaded, state.total) else getString(R.string.status_syncing)) to Kind.INFO
            SyncStatus.ONLINE -> getString(R.string.status_online) to Kind.SUCCESS
            SyncStatus.OFFLINE -> getString(R.string.status_offline) to Kind.DANGER
        }
        row(getString(R.string.status_sync), rs.chip(syncLabel, kind))
        row(getString(R.string.status_live), rs.text(getString(if (state.socketUp) R.string.status_connected else R.string.status_disconnected), 14f))
        row(getString(R.string.status_last_sync), rs.text(if (state.lastSyncAt == 0L) getString(R.string.status_never) else DateUtils.getRelativeTimeSpanString(state.lastSyncAt, System.currentTimeMillis(), DateUtils.SECOND_IN_MILLIS).toString(), 14f))
        val retryIn = ((state.nextRetryAt - System.currentTimeMillis() + 999) / 1000).toInt()
        if (state.status == SyncStatus.OFFLINE && retryIn > 0) row(getString(R.string.status_next_try), rs.text(getString(R.string.status_next_try_value, retryIn), 14f))
        row(getString(R.string.status_stored), rs.text(getString(R.string.status_stored_value, state.ready.size, Formatter.formatShortFileSize(this, app.store.totalBytes())), 14f))
        val prio = app.priority.value
        val (prioLabel, prioKind) = when (prio.phase) {
            net.reelstore.player.PriorityPhase.NONE -> getString(R.string.prio_none) to null
            net.reelstore.player.PriorityPhase.DISABLED -> getString(R.string.prio_disabled) to null
            net.reelstore.player.PriorityPhase.STARTING -> getString(R.string.prio_starting, prio.name ?: "") to Kind.INFO
            net.reelstore.player.PriorityPhase.ON_AIR -> (getString(R.string.prio_on_air, prio.name ?: "") + if (prio.startMs > 0) getString(R.string.prio_took, prio.startMs / 1000.0) else "") to Kind.SUCCESS
            net.reelstore.player.PriorityPhase.FAILED -> getString(R.string.prio_failed_chip) to Kind.DANGER
        }
        row(getString(R.string.prio_title), rs.chip(prioLabel, prioKind))
        add(rs.card(rows))
        if (prio.phase == net.reelstore.player.PriorityPhase.FAILED) {
            val retry = ((prio.retryAt - System.currentTimeMillis() + 999) / 1000).toInt().coerceAtLeast(0)
            add(rs.alert(Kind.WARNING, getString(R.string.prio_failed_title, prio.name ?: ""), getString(R.string.prio_failed_body, prio.detail ?: "?", retry)), 12)
        }
        val playLog = app.playLog.flow.value
        if (playLog.isNotEmpty()) {
            val box = rs.lin()
            box.addView(rs.text(getString(R.string.play_log_title), 16f, true))
            box.addView(rs.muted(getString(R.string.play_log_help), 13f), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(4) })
            playLog.forEach { box.addView(rs.muted(it, 12f), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(6) }) }
            add(rs.card(box), 12)
        }
        add(rs.button(getString(R.string.sync_now), ButtonStyle.SECONDARY, R.drawable.ic_rs_rotate) { app.sync.syncNow() }, 12)
        state.lastError?.let { add(rs.alert(Kind.DANGER, getString(R.string.status_last_error), it), 16) }
    }

    private fun pageConexion() {
        val box = rs.lin()
        box.addView(textRow(getString(R.string.server_url), getString(R.string.server_url_help), DraftKey.SERVER_URL, draft.serverUrl, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI, { it.isEmpty() || isValidServerUrl(it) }, hint = "192.168.1.10:8080") { draft = draft.copy(serverUrl = it) }.also { (it.tag as? TextView)?.text = getString(R.string.server_url_invalid) })
        // The easy way in: only the address, then confirm a code in the panel (no token to type with a remote).
        val pair = rs.lin()
        pair.addView(rs.text(getString(R.string.pair_title), 16f, true))
        pair.addView(rs.muted(getString(R.string.pair_help), 13f), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(4) })
        pair.addView(rs.button(getString(R.string.pair_button), ButtonStyle.PRIMARY, R.drawable.ic_rs_plug) { startPairing() }, rs.lp(rs.wrap, rs.dp(48)).apply { topMargin = rs.dp(12) })
        box.addView(pair, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
        box.addView(textRow(getString(R.string.token), null, DraftKey.TOKEN, draft.token, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD, hint = getString(R.string.token_hint)) { draft = draft.copy(token = it) }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(24) })
        val result = FrameLayout(this)
        box.addView(rs.button(getString(R.string.test_connection), ButtonStyle.SECONDARY, R.drawable.ic_rs_plug) { testConnection(result) }, rs.lp(rs.wrap, rs.dp(48)).apply { topMargin = rs.dp(20) })
        box.addView(result, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(16) })
        testOutcome?.let { (kind, title, body) -> result.addView(rs.alert(kind, title, body)) }
        add(rs.card(box))
    }

    /** Shows a code and waits for the panel; the new token is applied at once (only address and token, other drafts stay drafts). */
    private fun startPairing() {
        val url = normalizeServerUrl(draft.serverUrl)
        if (url.isEmpty()) {
            Toast.makeText(this, R.string.pair_need_server, Toast.LENGTH_LONG).show()
            return
        }
        hideKeyboard()
        PairDialog(this, lifecycleScope, url, onLinked = { token -> linked(url, token) }, onCancel = {}).show()
    }

    private fun linked(url: String, token: String) {
        app.settings.apply(app.settings.toDraft().copy(serverUrl = url, token = token))
        saved = app.settings.toDraft()
        draft = draft.copy(serverUrl = saved.serverUrl, token = saved.token)
        invalid.remove(DraftKey.SERVER_URL)
        testOutcome = null
        app.sync.start()
        Toast.makeText(this, R.string.pair_linked, Toast.LENGTH_LONG).show()
        section = Section.ESTADO
        render()
    }

    private fun testConnection(host: FrameLayout) {
        if (draft.serverUrl.isEmpty() || !isValidServerUrl(draft.serverUrl)) {
            Toast.makeText(this, R.string.server_url_invalid, Toast.LENGTH_LONG).show()
            return
        }
        host.removeAllViews()
        host.addView(rs.muted(getString(R.string.testing), 14f))
        val d = draft
        lifecycleScope.launch {
            val view = withContext(Dispatchers.IO) {
                try {
                    val base = net.reelstore.player.core.normalizeServerUrl(d.serverUrl)
                    val text = Http(this@SettingsActivity) { d.token.trim() }.getText(resolveUrl(base, "/api/v1/manifest?" + manifestQuery(d.orientation, d.carouselIds, d.acceptPriority)))
                    val m = parseManifest(text)
                    Triple(Kind.SUCCESS, getString(R.string.status_online), getString(R.string.test_ok, m.carousels.size, m.carousels.sumOf { it.items.size }))
                } catch (e: HttpStatusException) {
                    Triple(Kind.DANGER, getString(R.string.status_offline), if (e.code == 401 || e.code == 403) getString(R.string.test_auth) else getString(R.string.test_fail, "HTTP ${e.code}"))
                } catch (e: Exception) {
                    Triple(Kind.DANGER, getString(R.string.status_offline), getString(R.string.test_fail, e.message ?: e.javaClass.simpleName))
                }
            }
            testOutcome = view
            host.removeAllViews()
            host.addView(rs.alert(view.first, view.second, view.third))
        }
    }

    private fun pageContenido() {
        val box = rs.lin()
        box.addView(selectRow(getString(R.string.orientation), getString(R.string.orientation_help), DraftKey.ORIENTATION, listOf("landscape" to getString(R.string.landscape), "portrait" to getString(R.string.portrait)), draft.orientation) { draft = draft.copy(orientation = it) })
        box.addView(switchRow(getString(R.string.accept_priority), getString(R.string.accept_priority_help), DraftKey.ACCEPT_PRIORITY, draft.acceptPriority) { draft = draft.copy(acceptPriority = it) }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
        box.addView(numberRow(getString(R.string.poll_seconds), getString(R.string.poll_help), DraftKey.POLL_SECONDS, draft.pollSeconds, 10, 3600) { draft = draft.copy(pollSeconds = it) }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
        add(rs.card(box))

        val list = rs.lin()
        list.addView(labelWithTag(getString(R.string.playlist), DraftKey.CAROUSEL_IDS))
        list.addView(rs.muted(getString(R.string.playlist_help)), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(4) })
        val summary = rs.text(if (draft.carouselIds.isEmpty()) getString(R.string.playlist_all) else getString(R.string.playlist_selected, draft.carouselIds.size), 14f)
        list.addView(summary, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(12) })
        list.addView(rs.button(getString(R.string.choose_playlists), ButtonStyle.SECONDARY) { choosePlaylists(summary) }, rs.lp(rs.wrap, rs.dp(48)).apply { topMargin = rs.dp(12) })
        add(rs.card(list), 16)
    }

    private fun choosePlaylists(summary: TextView) {
        val s = app.settings
        if (!s.configured) {
            Toast.makeText(this, R.string.settings_back_needs_server, Toast.LENGTH_SHORT).show()
            return
        }
        summary.text = getString(R.string.playlist_loading)
        lifecycleScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                try {
                    val array = JSONArray(Http(this@SettingsActivity) { s.token }.getText(resolveUrl(s.serverUrl, "/api/v1/carousels?orientation=${s.orientation}")))
                    Result.success((0 until array.length()).map { array.getJSONObject(it) }.map { Triple(it.getString("id"), it.optString("name"), it.optJSONArray("items")?.length() ?: 0) })
                } catch (e: Exception) {
                    Result.failure(e)
                }
            }
            summary.text = if (draft.carouselIds.isEmpty()) getString(R.string.playlist_all) else getString(R.string.playlist_selected, draft.carouselIds.size)
            val list = loaded.getOrElse {
                Toast.makeText(this@SettingsActivity, getString(R.string.playlist_failed, it.message ?: ""), Toast.LENGTH_LONG).show()
                return@launch
            }
            if (list.isEmpty()) {
                Toast.makeText(this@SettingsActivity, R.string.playlist_none, Toast.LENGTH_LONG).show()
                return@launch
            }
            val chosen = draft.carouselIds.toMutableSet()
            val checked = BooleanArray(list.size) { list[it].first in chosen }
            AlertDialog.Builder(this@SettingsActivity)
                .setTitle(R.string.playlist)
                .setMultiChoiceItems(list.map { "${it.second} · " + getString(R.string.playlist_items, it.third) }.toTypedArray(), checked) { _, i, on -> if (on) chosen.add(list[i].first) else chosen.remove(list[i].first) }
                .setPositiveButton(R.string.accept) { _, _ ->
                    draft = draft.copy(carouselIds = chosen.filter { id -> list.any { it.first == id } }.toSet())
                    onDraftChanged()
                    renderPage()
                }
                .setNegativeButton(R.string.cancel, null)
                .show()
        }
    }

    private fun pageReproduccion() {
        val box = rs.lin()
        box.addView(switchRow(getString(R.string.show_controls), getString(R.string.show_controls_help), DraftKey.SHOW_CONTROLS, draft.showControls) { draft = draft.copy(showControls = it) })
        box.addView(switchRow(getString(R.string.sound), getString(R.string.sound_help), DraftKey.SOUND, draft.sound) { draft = draft.copy(sound = it) }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
        box.addView(switchRow(getString(R.string.show_dots), getString(R.string.show_dots_help), DraftKey.SHOW_DOTS, draft.showDots) { draft = draft.copy(showDots = it) }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
        val modes = listOf("server", "none", "fade", "slide-left", "slide-up", "zoom").zip(resources.getStringArray(R.array.transition_entries).toList())
        box.addView(selectRow(getString(R.string.transition), getString(R.string.transition_help), DraftKey.TRANSITION_MODE, modes, draft.transitionMode) { draft = draft.copy(transitionMode = it) }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
        if (draft.transitionMode != "server" && draft.transitionMode != "none") {
            box.addView(numberRow(getString(R.string.transition_ms_short), null, DraftKey.TRANSITION_MS, draft.transitionMs, 100, 5000) { draft = draft.copy(transitionMs = it) }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
        }
        box.addView(numberRow(getString(R.string.image_seconds), getString(R.string.image_seconds_help), DraftKey.IMAGE_SECONDS, draft.imageSeconds, 1, 600) { draft = draft.copy(imageSeconds = it) }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
        add(rs.card(box))
    }

    private fun pageDispositivo() {
        val box = rs.lin()
        box.addView(switchRow(getString(R.string.autostart), getString(R.string.autostart_help), DraftKey.AUTOSTART, draft.autostart) { draft = draft.copy(autostart = it) })
        val granted = Kiosk.overlayGranted(this)
        val overlay = rs.lin(false).apply { gravity = Gravity.CENTER_VERTICAL }
        overlay.addView(rs.text(getString(R.string.overlay), 14f, true), rs.lp(0, rs.wrap, 1f))
        overlay.addView(rs.chip(getString(when { !Kiosk.overlayRequired() -> R.string.overlay_not_needed; granted -> R.string.overlay_granted; else -> R.string.overlay_missing }), if (!Kiosk.overlayRequired() || granted) Kind.SUCCESS else Kind.DANGER))
        box.addView(overlay, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
        box.addView(rs.muted(getString(R.string.overlay_help)), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(4) })
        if (Kiosk.overlayRequired() && !granted) {
            box.addView(rs.button(getString(R.string.overlay_grant), ButtonStyle.SECONDARY) {
                // Some TVs have no screen for this permission: say so instead of crashing.
                val intent = Kiosk.overlayIntent(this)
                if (intent.resolveActivity(packageManager) != null) startActivity(intent) else Toast.makeText(this, R.string.overlay_unavailable, Toast.LENGTH_LONG).show()
            }, rs.lp(rs.wrap, rs.dp(48)).apply { topMargin = rs.dp(12) })
        }
        add(rs.card(box))
        add(rs.card(kioskCard()), 16)
        if (draft.autostart && Kiosk.overlayRequired() && !granted) add(rs.alert(Kind.WARNING, getString(R.string.overlay), getString(R.string.overlay_warning)), 16)
    }

    /** The kiosk lock: needs the app to be the device owner, which is set once from a computer (shown here with the command). */
    private fun kioskCard(): View {
        val owner = Kiosk.isOwner(this)
        val state = net.reelstore.player.core.kioskState(owner, draft.kioskLock)
        val box = rs.lin()
        val head = rs.lin(false).apply { gravity = Gravity.CENTER_VERTICAL }
        head.addView(rs.text(getString(R.string.kiosk_title), 16f, true), rs.lp(0, rs.wrap, 1f))
        head.addView(rs.chip(getString(if (owner) R.string.kiosk_state_owner else R.string.kiosk_state_not_owner), if (owner) Kind.SUCCESS else Kind.WARNING))
        box.addView(head)
        if (!owner) {
            box.addView(rs.muted(getString(R.string.kiosk_setup), 13f), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(8) })
            box.addView(
                rs.text(Kiosk.ownerCommand(this), 12f).apply {
                    typeface = android.graphics.Typeface.MONOSPACE
                    setTextIsSelectable(true)
                    background = rs.shape(rs.c(R.color.rs_surface_secondary), 14f)
                    setPadding(rs.dp(12), rs.dp(10), rs.dp(12), rs.dp(10))
                },
                rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(10) },
            )
            return box
        }
        if (draft.pin.trim().isEmpty()) {
            // Without a PIN nobody could leave the lock, so it cannot be turned on.
            box.addView(rs.alert(Kind.WARNING, getString(R.string.kiosk_title), getString(R.string.kiosk_no_pin)), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(12) })
        } else {
            box.addView(switchRow(getString(R.string.kiosk_lock), getString(R.string.kiosk_lock_help), DraftKey.KIOSK_LOCK, draft.kioskLock) { draft = draft.copy(kioskLock = it) }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(12) })
        }
        box.addView(rs.button(getString(R.string.kiosk_release), ButtonStyle.SECONDARY) {
            AlertDialog.Builder(this)
                .setTitle(R.string.kiosk_release_title)
                .setMessage(R.string.kiosk_release_body)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.kiosk_release) { _, _ ->
                    Kiosk.giveUp(this)
                    draft = draft.copy(kioskLock = false)
                    saved = saved.copy(kioskLock = false)
                    app.settings.apply(app.settings.toDraft().copy(kioskLock = false))
                    render()
                }
                .show()
        }, rs.lp(rs.wrap, rs.dp(48)).apply { topMargin = rs.dp(16) })
        return box
    }

    private fun pageSeguridad() {
        val box = rs.lin()
        box.addView(labelWithTag(getString(R.string.pin), DraftKey.PIN))
        box.addView(rs.chip(getString(if (draft.pin.isEmpty()) R.string.pin_off else R.string.pin_on), if (draft.pin.isEmpty()) null else Kind.SUCCESS), rs.lp(rs.wrap, rs.wrap).apply { topMargin = rs.dp(10) })
        val row = rs.lin(false).apply { gravity = Gravity.CENTER_VERTICAL }
        row.addView(rs.button(getString(if (draft.pin.isEmpty()) R.string.pin_set else R.string.pin_change), ButtonStyle.SECONDARY) { editPin() }, rs.lp(rs.wrap, rs.dp(48)))
        if (draft.pin.isNotEmpty()) row.addView(rs.button(getString(R.string.pin_remove), ButtonStyle.TERTIARY) { draft = draft.copy(pin = ""); onDraftChanged(); renderPage() }, rs.lp(rs.wrap, rs.dp(48)).apply { marginStart = rs.dp(8) })
        box.addView(row, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(12) })
        box.addView(rs.muted(getString(R.string.pin_summary_empty)), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(8) })
        add(rs.card(box))

        val danger = rs.lin().apply {
            background = rs.shape(rs.c(R.color.rs_surface), 24f, rs.c(R.color.rs_seguridad), 1)
            setPadding(rs.dp(20), rs.dp(20), rs.dp(20), rs.dp(20))
        }
        danger.addView(rs.text(getString(R.string.danger_title), 16f, true, rs.c(R.color.rs_seguridad)))
        danger.addView(rs.muted(getString(R.string.danger_help)), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(2) })
        danger.addView(rs.button(getString(R.string.clear_content), ButtonStyle.DANGER_SOFT, R.drawable.ic_rs_trash) { confirmClear() }, rs.lp(rs.wrap, rs.dp(48)).apply { topMargin = rs.dp(16) })
        danger.addView(rs.muted(getString(R.string.clear_content_help)), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(4) })
        danger.addView(rs.button(getString(R.string.reset_settings), ButtonStyle.DANGER_SOFT, R.drawable.ic_rs_rotate) { confirmReset() }, rs.lp(rs.wrap, rs.dp(48)).apply { topMargin = rs.dp(16) })
        danger.addView(rs.muted(getString(R.string.reset_settings_help)), rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(4) })
        add(danger, 16)
        add(rs.muted(getString(R.string.about_value, BuildConfig.VERSION_NAME)), 16)
    }

    private fun editPin() {
        PinDialog(this, getString(R.string.pin_new_title), getString(R.string.pin_new_help), getString(R.string.pin_use), null,
            onUse = { value -> if (pinLengthOk(value)) { draft = draft.copy(pin = value); onDraftChanged(); renderPage() } },
            onCancel = {},
        ).show()
    }

    private fun confirmClear() {
        val size = Formatter.formatShortFileSize(this, app.store.totalBytes())
        AlertDialog.Builder(this)
            .setTitle(R.string.clear_content)
            .setMessage(getString(R.string.clear_content_confirm, size))
            .setPositiveButton(R.string.clear_content) { _, _ ->
                app.store.clear()
                app.sync.contentCleared()
                Toast.makeText(this, R.string.clear_content_done, Toast.LENGTH_SHORT).show()
                renderPage()
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    private fun confirmReset() {
        AlertDialog.Builder(this)
            .setTitle(R.string.reset_settings)
            .setMessage(R.string.reset_settings_confirm)
            .setPositiveButton(R.string.reset_settings) { _, _ ->
                Kiosk.sync(this, false)
                app.settings.reset()
                app.sync.start()
                saved = app.settings.toDraft()
                draft = saved
                invalid.clear()
                Toast.makeText(this, R.string.reset_settings_done, Toast.LENGTH_SHORT).show()
                render()
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }
}
