package net.reelstore.player.ui

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.widget.FrameLayout
import kotlinx.coroutines.CoroutineScope
import net.reelstore.player.core.FileItem
import net.reelstore.player.core.PRIORITY_CAROUSEL
import net.reelstore.player.core.PlayItem
import net.reelstore.player.core.StreamItem
import net.reelstore.player.core.indexAfter
import net.reelstore.player.core.nextIndex
import net.reelstore.player.core.pickPlayable
import net.reelstore.player.core.prevIndex
import net.reelstore.player.core.relocate
import net.reelstore.player.core.resolveUrl
import net.reelstore.player.core.withToken
import net.reelstore.player.data.MediaStore

interface LoopHost {
    /** Nothing playable is on screen (the host shows the screensaver). */
    fun onIdle(idle: Boolean)
    fun onPosition(index: Int, count: Int)
    /** The priority stream could not be shown in time; the host stops obeying it for a while. */
    fun onPriorityFailed(reason: String)

    /** The priority stream is now on screen. */
    fun onPriorityOnAir()

    /** A line for the playback log (why an item changed, what failed). */
    fun onNote(text: String) {}
}

/**
 * The playback loop. Two layers (see [Slot]): the item on screen and the next one, loaded and waiting underneath. A change is
 * only the transition. Items whose file is not stored yet never get here (the playlist is built from what is on the device),
 * a stream that does not come up is skipped and left out for a minute, and a content update never restarts the loop: the item on
 * screen finishes and what follows is recomputed. Everything runs on the main thread, driven by a 250 ms tick.
 */
class LoopController(
    private val context: Context,
    container: FrameLayout,
    scope: CoroutineScope,
    private val store: MediaStore,
    private val host: LoopHost,
    private val serverUrl: () -> String,
    private val token: () -> String,
    private val sound: () -> Boolean,
) {
    private val handler = Handler(Looper.getMainLooper())
    private val slots = arrayOf(Slot(context, container, scope), Slot(context, container, scope))
    private val maxSide: Int = context.resources.displayMetrics.let { maxOf(it.widthPixels, it.heightPixels) }

    private var list: List<PlayItem> = emptyList()
    private var front: Slot? = null
    private var frontIndex = 0
    private var frontStartedAt = 0L
    private var frontFailedAt = 0L
    private var pending: Slot? = null
    private var pendingIndex = 0
    private var pendingSince = 0L
    private var transitioning = false
    private var forceAdvance = false
    private var paused = false
    private var pausedAt = 0L
    private var idle = false
    private val deadUntil = HashMap<String, Long>()
    private var running = false

    fun start() {
        if (running) return
        running = true
        // Coming back from the background (Home, or the settings): live streams start from the live edge and no stall is
        // blamed on the time spent away, which used to drop a priority stream the moment the screen returned.
        slots.forEach { it.resumeFromBackground(onScreen = it === front, paused = paused) }
        handler.post(tick)
    }

    fun stop() {
        running = false
        handler.removeCallbacks(tick)
        slots.forEach { it.pauseForBackground() }
    }

    fun release() {
        stop()
        slots.forEach { it.release() }
    }

    val isPaused: Boolean get() = paused

    /**
     * The playlist changed (content, settings or priority). `takeover` = change over right now instead of letting the
     * current item finish.
     */
    fun update(newList: List<PlayItem>, takeover: Boolean) {
        val oldList = list
        list = newList
        if (newList.isEmpty()) {
            discardPending()
            if (oldList.isNotEmpty() || front != null) {
                front?.clear()
                front = null
            }
            return
        }
        val current = front?.item
        if (current == null && !takeover && pending != null) {
            // Still loading the first item: do not start over on every sync progress message.
            val target = pickPlayable(newList, 0, { true }) { isDead(it) }
            if (target != null && newList[target].key == pending?.item?.key) return
        }
        if (current == null || takeover) {
            discardPending()
            val from = if (current != null) relocate(newList, current, frontIndex) else 0
            prepareNext(from, immediate = true)
            return
        }
        frontIndex = relocate(newList, current, frontIndex)
        val after = indexAfter(newList, current, frontIndex)
        val wanted = pickPlayable(newList, after, { true }) { isDead(it) }
        if (wanted == null || pending?.item?.key != newList.getOrNull(wanted)?.key) {
            if (!transitioning) {
                discardPending()
                prepareNext(after)
            }
        } else {
            pendingIndex = wanted
        }
        host.onPosition(frontIndex, newList.size)
    }

    fun next() {
        forceAdvance = true
        if (pending == null) prepareNext(nextIndex(frontIndex, list.size))
    }

    fun previous() {
        if (list.isEmpty() || transitioning) return
        discardPending()
        prepareNext(prevIndex(frontIndex, list.size))
        forceAdvance = true
    }

    fun togglePause(): Boolean {
        val now = System.currentTimeMillis()
        paused = !paused
        if (paused) pausedAt = now else frontStartedAt += now - pausedAt
        front?.setPlaying(!paused)
        return paused
    }

    fun applySound() {
        slots.forEach { it.setSound(sound()) }
    }

    private fun isDead(item: PlayItem): Boolean =
        item.isStream && (deadUntil[item.contentKey] ?: 0) > System.currentTimeMillis()

    private fun uriFor(item: PlayItem): Uri = when (val i = item.item) {
        is FileItem -> Uri.fromFile(store.file(i.sha256))
        is StreamItem -> Uri.parse(if (i.via == "server") withToken(resolveUrl(serverUrl(), i.url), token()) else i.url)
    }

    private fun discardPending() {
        pending?.clear()
        pending = null
        forceAdvance = false
    }

    /** Loads into the hidden layer the first playable item from `from`. `immediate` = show it as soon as it is ready. */
    private fun prepareNext(from: Int, immediate: Boolean = false) {
        if (list.isEmpty()) return
        val idx = pickPlayable(list, from, { true }) { isDead(it) }
        if (idx == null) {
            pending = null
            return
        }
        val target = list[idx]
        val shown = front?.item
        if (shown != null && shown.key == target.key && !immediate) {
            pending = null // the same single item: it just starts over, in place
            return
        }
        val slot = slots.first { it !== front }
        slot.resetTransform()
        slot.prepare(target, uriFor(target), sound(), maxSide)
        pending = slot
        pendingIndex = idx
        pendingSince = System.currentTimeMillis()
        if (immediate) forceAdvance = true
    }

    private val tick = object : Runnable {
        override fun run() {
            if (!running) return
            try {
                step(System.currentTimeMillis())
            } finally {
                handler.postDelayed(this, TICK_MS)
            }
        }
    }

    private fun step(now: Long) {
        val shown = front
        val shownItem = shown?.item

        // 1. What is on screen: has it run its time, ended or broken?
        var due = false
        var why = ""
        if (shown != null && shownItem != null) {
            if (shown.failed && frontFailedAt == 0L) {
                host.onNote("falló en pantalla: ${label(shownItem)}: ${shown.error ?: "imagen ilegible"}")
                frontFailedAt = now
                if (shownItem.isStream) markDead(shownItem)
                if (shownItem.carouselId == PRIORITY_CAROUSEL) host.onPriorityFailed(shown.error ?: "error")
            }
            if (shownItem.isStream && shown.bufferingSince > 0 && now - shown.bufferingSince > STALL_MS && frontFailedAt == 0L) {
                frontFailedAt = now
                markDead(shownItem)
                if (shownItem.carouselId == PRIORITY_CAROUSEL) host.onPriorityFailed("stalled")
            }
            if (!paused) {
                due = when {
                    shown.failed || frontFailedAt > 0 -> {
                        why = "falló"
                        true
                    }
                    shownItem.isVideo -> {
                        if (shown.ended) why = "terminó el video (${shown.positionMs()} de ${shown.durationMs()} ms)"
                        shown.ended
                    }
                    else -> {
                        val timeUp = now - frontStartedAt >= shownItem.durationMs
                        if (timeUp) why = "se cumplió su tiempo (${shownItem.durationMs} ms)"
                        timeUp
                    }
                }
            }
        }
        if (forceAdvance) {
            due = true
            why = "cambio forzado"
        }

        // 2. The next layer: ready, failed or taking too long.
        val waiting = pending
        val waitingItem = waiting?.item
        if (waiting != null && waitingItem != null && !transitioning) {
            // The priority is an order from the server and its source may take a while to start: it gets a longer window.
            val limit = when {
                waitingItem.carouselId == PRIORITY_CAROUSEL -> PRIORITY_READY_MS
                waitingItem.isStream -> STREAM_READY_MS
                else -> FILE_READY_MS
            }
            val broken = waiting.failed || (!waiting.isReady && now - pendingSince > limit)
            if (broken) {
                host.onNote("se salta ${label(waitingItem)}: ${waiting.error ?: waiting.status()}")
                if (waitingItem.isStream) markDead(waitingItem)
                if (waitingItem.carouselId == PRIORITY_CAROUSEL) host.onPriorityFailed(waiting.error ?: "no first frame in ${limit / 1000} s (${waiting.status()})")
                val skipped = pendingIndex
                discardPending()
                prepareNext(nextIndex(skipped, list.size), immediate = shown == null)
            } else if (waiting.isReady && (due || shown == null)) {
                swap(waiting, waitingItem, if (shown == null) "primer elemento" else why)
                return
            }
        } else if (waiting == null && !transitioning && list.isNotEmpty()) {
            if (shown == null) {
                prepareNext(0, immediate = true)
            } else if (due && !paused) {
                // Nothing else to show: the same item starts over in place (one item, or the rest are dead).
                restartInPlace(shown, shownItem!!, now)
            }
        }
        if (pending == null && !transitioning) forceAdvance = false

        // 3. A broken item that nothing replaced: after a few seconds stop showing it (the host shows the screensaver).
        if (shown != null && frontFailedAt > 0 && now - frontFailedAt > BROKEN_AFTER_MS && pending?.isReady != true) {
            shown.clear()
            front = null
            frontFailedAt = 0
        }

        val nowIdle = front == null
        if (nowIdle != idle) {
            idle = nowIdle
            host.onIdle(nowIdle)
        }
    }

    private fun restartInPlace(shown: Slot, item: PlayItem, now: Long) {
        if (shown.failed || frontFailedAt > 0) {
            // A lone dead item: try it again now and then, never a frozen frame.
            if (now - frontFailedAt < DEAD_RETRY_MS) return
            frontFailedAt = 0
            deadUntil.remove(item.contentKey)
            shown.prepare(item, uriFor(item), sound(), maxSide)
            shown.start()
            frontStartedAt = now
            return
        }
        frontStartedAt = now
        shown.restart()
    }

    private fun markDead(item: PlayItem) {
        deadUntil[item.contentKey] = System.currentTimeMillis() + DEAD_STREAM_MS
    }

    private fun label(item: PlayItem) = (if (item.isVideo) "video " else if (item.isStream) "stream " else "imagen ") + item.item.id.take(8)

    private fun swap(incoming: Slot, item: PlayItem, why: String) {
        host.onNote("→ ${label(item)}  (antes: $why)")
        val outgoing = front
        pending = null
        forceAdvance = false
        transitioning = true
        frontIndex = pendingIndex
        front = incoming
        frontFailedAt = 0
        incoming.root.bringToFront()
        incoming.start()
        frontStartedAt = System.currentTimeMillis()
        paused = false
        host.onPosition(frontIndex, list.size)
        if (item.carouselId == PRIORITY_CAROUSEL) host.onPriorityOnAir()
        if (idle) {
            idle = false
            host.onIdle(false)
        }
        val finish = {
            outgoing?.clear()
            outgoing?.resetTransform()
            transitioning = false
            // Now the layer underneath is free: load what comes after this item.
            prepareNext(nextIndex(frontIndex, list.size))
        }
        animateTransition(incoming.root, outgoing?.root, item.transition.type, item.transition.durationMs, finish)
    }

    /**
     * Same look as the web player and contract/transitions.json: the arriving layer and the leaving one animate together,
     * with ease-in-out; slides move by one screen, the zoom arrives from 1.15.
     */
    private fun animateTransition(incoming: android.view.View, outgoing: android.view.View?, type: String, ms: Long, done: () -> Unit) {
        if (type == "none" || ms <= 0) {
            done()
            return
        }
        val w = incoming.width.toFloat().takeIf { it > 0 } ?: context.resources.displayMetrics.widthPixels.toFloat()
        val h = incoming.height.toFloat().takeIf { it > 0 } ?: context.resources.displayMetrics.heightPixels.toFloat()
        val easing = android.view.animation.PathInterpolator(0.42f, 0f, 0.58f, 1f)
        val inAnim = incoming.animate().setDuration(ms).setInterpolator(easing)
        val outAnim = outgoing?.animate()?.setDuration(ms)?.setInterpolator(easing)
        when (type) {
            "slide-left" -> {
                incoming.translationX = w; inAnim.translationX(0f); outAnim?.translationX(-w)
            }
            "slide-up" -> {
                incoming.translationY = h; inAnim.translationY(0f); outAnim?.translationY(-h)
            }
            "zoom" -> {
                incoming.alpha = 0f; incoming.scaleX = 1.15f; incoming.scaleY = 1.15f
                inAnim.alpha(1f).scaleX(1f).scaleY(1f); outAnim?.alpha(0f)
            }
            else -> {
                incoming.alpha = 0f; inAnim.alpha(1f); outAnim?.alpha(0f)
            }
        }
        outAnim?.start()
        inAnim.withEndAction(done).start()
    }

    companion object {
        const val TICK_MS = 250L
        const val STREAM_READY_MS = 8_000L
        const val FILE_READY_MS = 8_000L
        const val PRIORITY_READY_MS = 25_000L
        const val STALL_MS = 12_000L
        const val BROKEN_AFTER_MS = 4_000L
        const val DEAD_STREAM_MS = 60_000L
        const val DEAD_RETRY_MS = 15_000L
    }
}
