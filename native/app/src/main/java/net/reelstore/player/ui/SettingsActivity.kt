package net.reelstore.player.ui

import android.app.AlertDialog
import android.os.Bundle
import android.text.InputType
import android.text.format.DateUtils
import android.text.format.Formatter
import android.view.MenuItem
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import androidx.preference.EditTextPreference
import androidx.preference.Preference
import androidx.preference.PreferenceFragmentCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import net.reelstore.player.BuildConfig
import net.reelstore.player.R
import net.reelstore.player.ReelStoreApp
import net.reelstore.player.core.isValidServerUrl
import net.reelstore.player.core.manifestQuery
import net.reelstore.player.core.normalizeServerUrl
import net.reelstore.player.core.parseManifest
import net.reelstore.player.core.resolveUrl
import net.reelstore.player.data.Http
import net.reelstore.player.data.HttpStatusException
import net.reelstore.player.data.Settings
import net.reelstore.player.sync.SyncStatus
import org.json.JSONArray

class SettingsActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setTheme(R.style.SettingsTheme)
        setContentView(R.layout.activity_settings)
        setSupportActionBar(findViewById(R.id.toolbar))
        title = getString(R.string.settings_title)
        supportActionBar?.setDisplayHomeAsUpEnabled(true)
        if (savedInstanceState == null) {
            supportFragmentManager.beginTransaction().replace(R.id.container, SettingsFragment()).commit()
        }
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        if (item.itemId == android.R.id.home) {
            finish()
            return true
        }
        return super.onOptionsItemSelected(item)
    }
}

/**
 * Sections, top to bottom: Estado, Conexión, Contenido, Reproducción, Dispositivo, Seguridad. Security and the risky actions
 * (PIN, delete stored content, reset) are always the last blocks, away from what people change every day.
 */
class SettingsFragment : PreferenceFragmentCompat() {
    private val app get() = requireActivity().application as ReelStoreApp

    override fun onCreatePreferences(savedInstanceState: Bundle?, rootKey: String?) {
        preferenceManager.sharedPreferencesName = Settings.PREFS
        setPreferencesFromResource(R.xml.preferences, rootKey)
        setup()
    }

    private fun setup() {
        val numeric = EditTextPreference.OnBindEditTextListener { it.inputType = InputType.TYPE_CLASS_NUMBER }
        listOf(Settings.POLL_SECONDS, Settings.TRANSITION_MS, Settings.IMAGE_SECONDS).forEach {
            findPreference<EditTextPreference>(it)?.setOnBindEditTextListener(numeric)
        }

        findPreference<EditTextPreference>(Settings.SERVER_URL)?.apply {
            setOnBindEditTextListener { it.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI }
            summaryProvider = Preference.SummaryProvider<EditTextPreference> { p ->
                p.text?.takeIf { it.isNotBlank() }?.let { normalizeServerUrl(it).ifEmpty { it } } ?: getString(R.string.server_not_set)
            }
            setOnPreferenceChangeListener { _, value ->
                val text = (value as String).trim()
                if (text.isNotEmpty() && !isValidServerUrl(text)) {
                    Toast.makeText(requireContext(), R.string.server_url_invalid, Toast.LENGTH_LONG).show()
                    false
                } else {
                    true
                }
            }
        }
        findPreference<EditTextPreference>(Settings.TOKEN)?.apply {
            setOnBindEditTextListener { it.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
            summaryProvider = Preference.SummaryProvider<EditTextPreference> { p ->
                getString(if (p.text.isNullOrBlank()) R.string.token_empty else R.string.token_set)
            }
        }
        findPreference<EditTextPreference>(Settings.PIN)?.apply {
            setOnBindEditTextListener { it.inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD }
            summaryProvider = Preference.SummaryProvider<EditTextPreference> { p ->
                getString(if (p.text.isNullOrBlank()) R.string.pin_summary_empty else R.string.pin_summary_set)
            }
        }

        findPreference<Preference>("test")?.setOnPreferenceClickListener { testConnection(it); true }
        findPreference<Preference>("playlist")?.setOnPreferenceClickListener { choosePlaylists(it); true }
        findPreference<Preference>("overlay")?.setOnPreferenceClickListener {
            if (Kiosk.overlayRequired() && !Kiosk.overlayGranted(requireContext())) startActivity(Kiosk.overlayIntent(requireContext()))
            true
        }
        findPreference<Preference>("clearContent")?.setOnPreferenceClickListener { confirmClear(); true }
        findPreference<Preference>("reset")?.setOnPreferenceClickListener { confirmReset(); true }
        findPreference<Preference>("about")?.summary = getString(R.string.about_value, BuildConfig.VERSION_NAME)
        refreshPlaylistSummary()
        refreshStatus()
    }

    override fun onViewCreated(view: android.view.View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        viewLifecycleOwner.lifecycleScope.launch {
            app.sync.state.collect { refreshStatus() }
        }
    }

    override fun onResume() {
        super.onResume()
        refreshStatus()
    }

    private fun refreshStatus() {
        if (!isAdded) return
        val state = app.sync.state.value
        val ctx = requireContext()
        findPreference<Preference>("st_sync")?.summary = when (state.status) {
            SyncStatus.IDLE -> getString(R.string.status_idle)
            SyncStatus.SYNCING -> if (state.total > 0) getString(R.string.player_downloading, state.downloaded, state.total) else getString(R.string.status_syncing)
            SyncStatus.ONLINE -> getString(R.string.status_online)
            SyncStatus.OFFLINE -> getString(R.string.status_offline)
        }
        findPreference<Preference>("st_live")?.summary = getString(if (state.socketUp) R.string.status_connected else R.string.status_disconnected)
        findPreference<Preference>("st_last")?.summary =
            if (state.lastSyncAt == 0L) getString(R.string.status_never)
            else DateUtils.getRelativeTimeSpanString(state.lastSyncAt, System.currentTimeMillis(), DateUtils.SECOND_IN_MILLIS).toString()
        findPreference<Preference>("st_stored")?.summary =
            getString(R.string.status_stored_value, state.ready.size, Formatter.formatShortFileSize(ctx, app.store.totalBytes()))
        findPreference<Preference>("st_error")?.summary = state.lastError ?: getString(R.string.status_none)
        findPreference<Preference>("overlay")?.summary = when {
            !Kiosk.overlayRequired() -> getString(R.string.overlay_not_needed)
            Kiosk.overlayGranted(ctx) -> getString(R.string.overlay_granted)
            else -> getString(R.string.overlay_missing) + (if (app.settings.autostart) "\n" + getString(R.string.overlay_warning) else "")
        }
    }

    private fun refreshPlaylistSummary() {
        val n = app.settings.carouselIds.size
        findPreference<Preference>("playlist")?.summary = if (n == 0) getString(R.string.playlist_all) else getString(R.string.playlist_selected, n)
    }

    /** Uses what is typed right now, even if the connection settings are not saved yet by the system. */
    private fun testConnection(pref: Preference) {
        val s = app.settings
        if (!s.configured) {
            Toast.makeText(requireContext(), R.string.server_url_invalid, Toast.LENGTH_LONG).show()
            return
        }
        pref.summary = getString(R.string.testing)
        viewLifecycleOwner.lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                try {
                    val text = Http { s.token }.getText(resolveUrl(s.serverUrl, "/api/v1/manifest?" + manifestQuery(s.orientation, s.carouselIds, s.acceptPriority)))
                    val m = parseManifest(text)
                    getString(R.string.test_ok, m.carousels.size, m.carousels.sumOf { it.items.size })
                } catch (e: HttpStatusException) {
                    if (e.code == 401 || e.code == 403) getString(R.string.test_auth) else getString(R.string.test_fail, "HTTP ${e.code}")
                } catch (e: Exception) {
                    getString(R.string.test_fail, e.message ?: e.javaClass.simpleName)
                }
            }
            if (isAdded) pref.summary = result
        }
    }

    private fun choosePlaylists(pref: Preference) {
        val s = app.settings
        if (!s.configured) {
            Toast.makeText(requireContext(), R.string.settings_back_needs_server, Toast.LENGTH_SHORT).show()
            return
        }
        pref.summary = getString(R.string.playlist_loading)
        viewLifecycleOwner.lifecycleScope.launch {
            val loaded = withContext(Dispatchers.IO) {
                try {
                    val array = JSONArray(Http { s.token }.getText(resolveUrl(s.serverUrl, "/api/v1/carousels?orientation=${s.orientation}")))
                    Result.success((0 until array.length()).map { array.getJSONObject(it) }.map { Triple(it.getString("id"), it.optString("name"), it.optJSONArray("items")?.length() ?: 0) })
                } catch (e: Exception) {
                    Result.failure(e)
                }
            }
            if (!isAdded) return@launch
            refreshPlaylistSummary()
            val list = loaded.getOrElse {
                Toast.makeText(requireContext(), getString(R.string.playlist_failed, it.message ?: ""), Toast.LENGTH_LONG).show()
                return@launch
            }
            if (list.isEmpty()) {
                Toast.makeText(requireContext(), R.string.playlist_none, Toast.LENGTH_LONG).show()
                return@launch
            }
            val chosen = s.carouselIds.toMutableSet()
            val labels = list.map { "${it.second} · " + getString(R.string.playlist_items, it.third) }.toTypedArray()
            val checked = BooleanArray(list.size) { list[it].first in chosen }
            AlertDialog.Builder(requireContext())
                .setTitle(R.string.playlist)
                .setMultiChoiceItems(labels, checked) { _, i, on -> if (on) chosen.add(list[i].first) else chosen.remove(list[i].first) }
                .setPositiveButton(R.string.accept) { _, _ ->
                    s.setCarouselIds(chosen.filter { id -> list.any { it.first == id } }.toSet())
                    refreshPlaylistSummary()
                }
                .setNegativeButton(R.string.cancel, null)
                .show()
        }
    }

    private fun confirmClear() {
        val size = Formatter.formatShortFileSize(requireContext(), app.store.totalBytes())
        AlertDialog.Builder(requireContext())
            .setTitle(R.string.clear_content)
            .setMessage(getString(R.string.clear_content_confirm, size))
            .setPositiveButton(R.string.clear_content) { _, _ ->
                app.store.clear()
                app.sync.contentCleared()
                Toast.makeText(requireContext(), R.string.clear_content_done, Toast.LENGTH_SHORT).show()
                refreshStatus()
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }

    private fun confirmReset() {
        AlertDialog.Builder(requireContext())
            .setTitle(R.string.reset_settings)
            .setMessage(R.string.reset_settings_confirm)
            .setPositiveButton(R.string.reset_settings) { _, _ ->
                app.settings.reset()
                app.sync.start()
                preferenceScreen = null
                setPreferencesFromResource(R.xml.preferences, null)
                setup()
                Toast.makeText(requireContext(), R.string.reset_settings_done, Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton(R.string.cancel, null)
            .show()
    }
}
