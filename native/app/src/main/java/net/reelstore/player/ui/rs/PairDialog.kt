package net.reelstore.player.ui.rs

import android.app.Dialog
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import net.reelstore.player.R
import net.reelstore.player.core.PairStatus
import net.reelstore.player.core.formatPairCode
import net.reelstore.player.core.pairingName
import net.reelstore.player.core.parsePairStart
import net.reelstore.player.core.parsePairStatus
import net.reelstore.player.core.resolveUrl
import net.reelstore.player.data.Http
import net.reelstore.player.data.HttpStatusException
import org.json.JSONObject

/**
 * Links this screen to the panel without typing the token: asks the server for a code, shows it large and waits until a
 * panel user types it (Pantallas → Vincular pantalla). The token then arrives here and goes to [onLinked].
 * A code that runs out is replaced by a new one; a network problem is retried until the person cancels.
 */
class PairDialog(
    context: Context,
    private val scope: CoroutineScope,
    private val serverUrl: String,
    private val onLinked: (token: String) -> Unit,
    private val onCancel: () -> Unit,
) : Dialog(context, R.style.RsFullDialog) {
    private val rs = Rs(context)
    private var job: Job? = null
    private lateinit var codeView: TextView
    private lateinit var statusView: TextView
    private lateinit var spinner: ProgressBar
    private lateinit var cancelButton: View

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        requestWindowFeature(Window.FEATURE_NO_TITLE)
        setCancelable(false)
        setContentView(build())
        window?.apply {
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            clearFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            addFlags(android.view.WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or android.view.WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)
            @Suppress("DEPRECATION")
            decorView.systemUiVisibility = (ownerActivity ?: (context as? android.app.Activity))?.window?.decorView?.systemUiVisibility ?: 0
        }
        setOnKeyListener { _, keyCode, event ->
            if (event.action == KeyEvent.ACTION_DOWN && (keyCode == KeyEvent.KEYCODE_BACK || keyCode == KeyEvent.KEYCODE_ESCAPE)) {
                close()
                true
            } else {
                false
            }
        }
        if (rs.isTv) cancelButton.requestFocus()
        begin()
    }

    override fun onStop() {
        job?.cancel()
        super.onStop()
    }

    private fun close() {
        job?.cancel()
        dismiss()
        onCancel()
    }

    private fun build(): View {
        val root = FrameLayout(context).apply { setBackgroundColor(rs.c(R.color.rs_scrim)) }
        codeView = rs.text("", 56f, true, rs.c(R.color.rs_vivid_text)).apply {
            gravity = Gravity.CENTER
            typeface = android.graphics.Typeface.MONOSPACE
            letterSpacing = 0.08f
            contentDescription = context.getString(R.string.pair_starting)
        }
        statusView = rs.muted(context.getString(R.string.pair_starting), 14f).apply { gravity = Gravity.CENTER }
        spinner = ProgressBar(context).apply { isIndeterminate = true }
        cancelButton = rs.button(context.getString(R.string.cancel), ButtonStyle.SECONDARY) { close() }

        val codeBox = FrameLayout(context).apply {
            background = rs.shape(rs.c(R.color.rs_vivid_tint), 24f, rs.c(R.color.rs_vivid), 1)
            setPadding(rs.dp(16), rs.dp(20), rs.dp(16), rs.dp(20))
            addView(codeView, FrameLayout.LayoutParams(rs.match, rs.wrap, Gravity.CENTER))
        }
        val sheet = rs.island(32f).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = rs.shape(rs.c(R.color.rs_surface), 32f, rs.c(R.color.rs_border), 1)
            setPadding(rs.dp(24), rs.dp(24), rs.dp(24), rs.dp(20))
            addView(rs.text(context.getString(R.string.pair_dialog_title), 20f, true).apply { gravity = Gravity.CENTER }, rs.lp(rs.match, rs.wrap))
            addView(rs.muted(context.getString(R.string.pair_steps), 14f).apply { gravity = Gravity.CENTER }, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(6) })
            addView(codeBox, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(20) })
            val status = rs.lin(false).apply {
                gravity = Gravity.CENTER
                addView(spinner, rs.lp(rs.dp(20), rs.dp(20)))
                addView(statusView, rs.lp(rs.wrap, rs.wrap).apply { marginStart = rs.dp(10) })
            }
            addView(status, rs.lp(rs.match, rs.wrap).apply { topMargin = rs.dp(16) })
            addView(cancelButton, rs.lp(rs.match, rs.dp(48)).apply { topMargin = rs.dp(16) })
        }
        val width = minOf(context.resources.displayMetrics.widthPixels - rs.dp(32), rs.dp(560))
        root.addView(sheet, FrameLayout.LayoutParams(width, rs.wrap, Gravity.CENTER))
        return root
    }

    private fun say(text: String, busy: Boolean = true) {
        statusView.text = text
        spinner.visibility = if (busy) View.VISIBLE else View.GONE
    }

    private fun begin() {
        job?.cancel()
        job = scope.launch {
            val base = resolveUrl(serverUrl, "/api/v1/pair")
            while (isActive) {
                try {
                    say(context.getString(R.string.pair_starting))
                    val body = JSONObject().put("name", pairingName(Build.MANUFACTURER ?: "", Build.MODEL ?: "")).toString()
                    val start = withContext(Dispatchers.IO) { parsePairStart(Http(context) { "" }.postJson(base, body)) }
                    val shown = formatPairCode(start.code)
                    codeView.text = shown
                    codeView.contentDescription = shown.replace("", " ").trim()
                    say(context.getString(R.string.pair_waiting))
                    val poller = Http(context) { start.secret }
                    var waiting = true
                    while (waiting && isActive) {
                        delay(2000)
                        when (val status = withContext(Dispatchers.IO) { parsePairStatus(poller.getText("$base/${start.id}")) }) {
                            PairStatus.Pending -> Unit
                            PairStatus.Expired -> waiting = false
                            is PairStatus.Linked -> {
                                say(context.getString(R.string.pair_linked), busy = false)
                                dismiss()
                                onLinked(status.token)
                                return@launch
                            }
                        }
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    val text = when {
                        e is HttpStatusException && e.code == 404 -> context.getString(R.string.pair_unsupported)
                        e is HttpStatusException && e.code == 429 -> context.getString(R.string.pair_too_many)
                        else -> context.getString(R.string.pair_error, e.message ?: e.javaClass.simpleName)
                    }
                    codeView.text = "• • •"
                    say(text)
                    delay(4000)
                }
            }
        }
    }
}
