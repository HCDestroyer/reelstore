package net.reelstore.player.core

/** `carouselId` of the item that stands for the priority stream in the playlist. */
const val PRIORITY_CAROUSEL = "priority"

/** A priority stream that failed is left out this long, then tried again if the server still says it is on. */
const val PRIORITY_RETRY_MS = 60_000L

/** The priority the screen should obey now: the server's, unless it failed recently. */
fun activePriority(manifest: Manifest?, blockedUntil: Long, now: Long): PriorityStream? {
    val priority = manifest?.priority ?: return null
    return if (now >= blockedUntil) priority else null
}

/** The priority stream as a playlist slot. It stays on screen (it is alone in its playlist) until the server withdraws it. */
fun priorityPlayItem(priority: PriorityStream, transitionMode: String, forcedTransitionMs: Long): PlayItem {
    val transition = if (transitionMode != "server") {
        Transition(transitionMode, if (transitionMode == "none") 0 else forcedTransitionMs)
    } else {
        Transition("fade", 600)
    }
    return PlayItem(priority.stream, "$PRIORITY_CAROUSEL/${priority.stream.id}", PRIORITY_CAROUSEL, transition, 60_000)
}

/** What the player plays: the priority alone while there is one, else the normal playlist. */
fun effectivePlaylist(normal: List<PlayItem>, priority: PlayItem?): List<PlayItem> = if (priority != null) listOf(priority) else normal

/**
 * Whether the player must change over right now instead of letting the current item finish: when a priority ends or fails
 * (always), when one starts or is replaced and it says `now`.
 */
fun takeoverChange(previous: PriorityStream?, next: PriorityStream?): Boolean {
    if (previous?.stream?.id == next?.stream?.id) return false
    if (next == null) return true
    return next.interrupt == "now"
}
