package net.reelstore.player.core

// Mirrors server/src/model.js and app/src/core/types.ts.

val TRANSITION_TYPES: List<String> = listOf("none", "fade", "slide-left", "slide-up", "zoom")

data class Transition(val type: String, val durationMs: Long)

sealed interface Item {
    val id: String
    val durationMs: Long?
    val transition: Transition?
}

/** A file the screen downloads and keeps. */
data class FileItem(
    override val id: String,
    /** `video` or `image`. */
    val type: String,
    /** Path relative to the server address, e.g. `/media/ab12.mp4`. */
    val url: String,
    val sha256: String,
    val size: Long,
    override val durationMs: Long? = null,
    override val transition: Transition? = null,
) : Item {
    val isVideo: Boolean get() = type == "video"
}

/** A live stream: nothing is downloaded; `via == "server"` ones are converted to HLS by the server (`url` is then a path). */
data class StreamItem(
    override val id: String,
    val name: String,
    val protocol: String,
    /** `direct` or `server`. */
    val via: String,
    val url: String,
    override val durationMs: Long? = null,
    override val transition: Transition? = null,
) : Item

/** A stream the server designates to take over the screen; it is not part of any carousel. */
data class PriorityStream(val stream: StreamItem, val interrupt: String, val rank: Int)

data class Carousel(val id: String, val name: String, val transition: Transition, val items: List<Item>)

data class Manifest(
    val version: String,
    val orientation: String,
    val carousels: List<Carousel>,
    /** The stream taking over this screen right now; null = none. */
    val priority: PriorityStream? = null,
)

/** What identifies the content of an item across updates: the file's hash, or the stream's id. */
fun Item.contentKey(): String = when (this) {
    is StreamItem -> "stream:$id"
    is FileItem -> sha256
}

/** One slot of the flattened playlist, with every default already applied. */
data class PlayItem(
    val item: Item,
    /** Unique within the playlist (the same media can appear twice). */
    val key: String,
    val carouselId: String,
    val transition: Transition,
    /** How long an image or stream stays; always set so the player does not need to know the default. */
    val durationMs: Long,
) {
    val isStream: Boolean get() = item is StreamItem
    val isImage: Boolean get() = (item as? FileItem)?.type == "image"
    val isVideo: Boolean get() = (item as? FileItem)?.type == "video"
    val contentKey: String get() = item.contentKey()
}
