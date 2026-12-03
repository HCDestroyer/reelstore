package net.reelstore.player.core

const val DEFAULT_IMAGE_MS = 10_000L

data class PlaylistOptions(
    /** `server` keeps what the server says; any other value forces that transition on every change. */
    val transitionMode: String,
    /** Duration used when `transitionMode` forces a transition. */
    val forcedTransitionMs: Long,
    /** Used for images the server gave no duration to. */
    val imageMs: Long,
    /** When set, files are playable only if their sha256 is in the set (stored on the device). Streams need no download. */
    val ready: Set<String>? = null,
)

/** Carousels play one after another, in server order; the whole list then loops. */
fun buildPlaylist(manifest: Manifest?, options: PlaylistOptions): List<PlayItem> {
    if (manifest == null) return emptyList()
    val out = ArrayList<PlayItem>()
    for (carousel in manifest.carousels) {
        carousel.items.forEachIndexed { index, item ->
            if (options.ready != null && item is FileItem && item.sha256 !in options.ready) return@forEachIndexed
            val transition = if (options.transitionMode == "server") {
                item.transition ?: carousel.transition
            } else {
                Transition(options.transitionMode, if (options.transitionMode == "none") 0 else options.forcedTransitionMs)
            }
            out += PlayItem(item, "${carousel.id}/$index/${item.contentKey()}", carousel.id, transition, item.durationMs ?: options.imageMs)
        }
    }
    return out
}

fun nextIndex(index: Int, length: Int): Int = if (length == 0) 0 else (index + 1) % length
fun prevIndex(index: Int, length: Int): Int = if (length == 0) 0 else (index - 1 + length) % length

/**
 * Where to continue after the playlist changed under a playing item.
 * Same slot if it still exists, else the same media, else the same position (clamped), so a content
 * update never restarts the loop from the beginning.
 */
fun relocate(next: List<PlayItem>, current: PlayItem?, previousIndex: Int): Int {
    if (next.isEmpty()) return 0
    if (current != null) {
        val byKey = next.indexOfFirst { it.key == current.key }
        if (byKey >= 0) return byKey
        val byContent = next.indexOfFirst { it.contentKey == current.contentKey }
        if (byContent >= 0) return byContent
    }
    return previousIndex.coerceIn(0, next.size - 1)
}

/**
 * Index of what plays after `current`: the slot after it; or, when an update moved it (an item inserted before it changes the
 * slot key of everything after) the slot after the same media, so it does not play again; and if it is gone altogether, the
 * item that took its place, so nothing is skipped and nothing repeats.
 */
fun indexAfter(list: List<PlayItem>, current: PlayItem, currentIndex: Int): Int {
    if (list.isEmpty()) return 0
    val hit = list.indexOfFirst { it.key == current.key }
    if (hit >= 0) return nextIndex(hit, list.size)
    val moved = list.indexOfFirst { it.contentKey == current.contentKey }
    if (moved >= 0) return nextIndex(moved, list.size)
    return currentIndex.coerceIn(0, list.size - 1)
}

/** The files (by sha256) that must be on the device for this manifest. Live streams are not stored. */
fun wantedItems(manifest: Manifest?): List<FileItem> {
    val seen = LinkedHashMap<String, FileItem>()
    for (carousel in manifest?.carousels.orEmpty()) {
        for (item in carousel.items) if (item is FileItem && item.sha256 !in seen) seen[item.sha256] = item
    }
    return seen.values.toList()
}

/**
 * Which slot to prepare starting at `start`: the first one that can be shown and is not a stream found dead a moment ago.
 * If every playable slot is dead, the first of them is still tried (a lone dead camera gets its chance).
 * Returns null when nothing is playable.
 */
fun pickPlayable(list: List<PlayItem>, start: Int, available: (PlayItem) -> Boolean, isDead: (PlayItem) -> Boolean): Int? {
    var fallback: Int? = null
    for (k in list.indices) {
        val i = (start + k).mod(list.size)
        val item = list[i]
        if (!available(item)) continue
        if (isDead(item)) {
            if (fallback == null) fallback = i
            continue
        }
        return i
    }
    return fallback
}
