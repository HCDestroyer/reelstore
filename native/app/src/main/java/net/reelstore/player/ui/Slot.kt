package net.reelstore.player.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import net.reelstore.player.R
import net.reelstore.player.core.PlayItem

/**
 * One of the two layers: the item on screen and the next one, already loaded and hidden underneath. Each slot has its own
 * ExoPlayer (video and live streams) and an ImageView (images). It reports `ready` when the first frame is available, and
 * `failed` when it cannot be shown; the controller decides what to do about it.
 */
class Slot(context: Context, parent: ViewGroup, private val scope: CoroutineScope) {
    val root: View = LayoutInflater.from(context).inflate(R.layout.slot, parent, false).also { parent.addView(it) }
    private val image: ImageView = root.findViewById(R.id.image)
    private val videoView: PlayerView = root.findViewById(R.id.video)
    // A converted live stream can take a while to answer its first request (the server starts ffmpeg and waits for the first
    // segment), so the connection gets longer than ExoPlayer's 8 s default. DefaultDataSource reads stored files (file://) as
    // well as the network; only its HTTP part gets the longer timeouts.
    private val dataSources = androidx.media3.datasource.DefaultDataSource.Factory(
        context,
        androidx.media3.datasource.DefaultHttpDataSource.Factory()
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000)
            .setAllowCrossProtocolRedirects(true),
    )

    /**
     * HLS read by us, not by the default factory, to leave out what trips ExoPlayer up in TV streams: the SCTE-35 splice stream
     * (ad markers) made it throw "IllegalStateException in SampleQueue.sampleMetadata" and refuse the whole channel. Streams
     * without a clean keyframe at the start of each segment are also accepted.
     */
    private val hlsSources = androidx.media3.exoplayer.hls.HlsMediaSource.Factory(dataSources)
        .setExtractorFactory(
            androidx.media3.exoplayer.hls.DefaultHlsExtractorFactory(
                androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory.FLAG_IGNORE_SPLICE_INFO_STREAM or
                    androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES or
                    androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS,
                /* exposeCea608WhenMissingDeclarations = */ false,
            ),
        )

    private val player: ExoPlayer = ExoPlayer.Builder(context)
        .setMediaSourceFactory(androidx.media3.exoplayer.source.DefaultMediaSourceFactory(dataSources))
        // Start sooner: the defaults wait for 2.5 s of picture before playing, which is a long time when a screen has to change
        // over (a priority stream). A little less than the defaults at the start, the same safety margin once it is running.
        .setLoadControl(
            androidx.media3.exoplayer.DefaultLoadControl.Builder()
                .setBufferDurationsMs(10_000, 30_000, 800, 2_500)
                .build(),
        )
        .build()
    private var loading: Job? = null

    var item: PlayItem? = null
        private set
    var ready = false
        private set
    /**
     * Whether the item can be put on screen. A video is ready when its first frame was drawn, or when the player is ready
     * and knows the picture size: ExoPlayer may draw nothing while it is paused (the hidden layer waits paused), and waiting
     * for that frame would leave a perfectly good stream waiting for ever.
     */
    val isReady: Boolean
        get() = ready || (item?.isImage == false && !failed && player.playbackState == Player.STATE_READY && player.videoSize.width > 0)

    /** What the player is doing, for the failure message when an item never gets ready. */
    fun status(): String {
        val state = when (player.playbackState) {
            Player.STATE_IDLE -> "IDLE"
            Player.STATE_BUFFERING -> "BUFFERING"
            Player.STATE_READY -> "READY"
            Player.STATE_ENDED -> "ENDED"
            else -> "?"
        }
        return "state=$state size=${player.videoSize.width}x${player.videoSize.height} loading=${player.isLoading} tracks=${player.currentTracks.groups.size}"
    }

    var failed = false
        private set
    /** What the player said when it could not open the item (shown in Estado for the priority stream). */
    var error: String? = null
        private set
    var ended = false
        private set
    private var liveRejoins = 0
    var bufferingSince = 0L
        private set

    init {
        videoView.player = player
        player.addListener(object : Player.Listener {
            override fun onRenderedFirstFrame() {
                if (item != null) ready = true
            }

            override fun onPlayerError(error: PlaybackException) {
                // A live stream that fell behind its window (hidden layer waited too long) is not broken: rejoin at the live edge.
                if (item?.isStream == true && error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW && liveRejoins < 5) {
                    liveRejoins++
                    player.seekToDefaultPosition()
                    player.prepare()
                    return
                }
                if (item != null) {
                    failed = true
                    this@Slot.error = describe(error)
                }
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (item == null) return
                if (state == Player.STATE_ENDED) ended = true
                bufferingSince = if (state == Player.STATE_BUFFERING && ready) System.currentTimeMillis() else 0
            }
        })
    }

    /** `uri` is a stored file or a stream address. Images are decoded off the main thread, reduced to the screen size. */
    fun prepare(playItem: PlayItem, uri: Uri, sound: Boolean, maxSide: Int) {
        clear()
        item = playItem
        if (playItem.isImage) {
            loading = scope.launch {
                val bitmap = withContext(Dispatchers.IO) { decode(File(requireNotNull(uri.path)), maxSide) }
                if (item !== playItem) return@launch
                if (bitmap == null) {
                    failed = true
                } else {
                    image.setImageBitmap(bitmap)
                    image.visibility = View.VISIBLE
                    ready = true
                }
            }
        } else {
            videoView.visibility = View.VISIBLE
            player.volume = if (sound) 1f else 0f
            val media = MediaItem.fromUri(uri)
            if (uri.path?.endsWith(".m3u8", ignoreCase = true) == true) player.setMediaSource(hlsSources.createMediaSource(media))
            else player.setMediaItem(media)
            player.playWhenReady = false
            player.prepare()
        }
    }

    /** For the playback log: how far the video got and how long it is (-1 when unknown). */
    fun positionMs(): Long = player.currentPosition

    fun durationMs(): Long = if (player.duration == androidx.media3.common.C.TIME_UNSET) -1L else player.duration

    /** The item goes live: video plays from its beginning, a stream jumps to the live edge. */
    fun start() {
        if (item?.isImage == true) return
        if (item?.isStream == true) player.seekToDefaultPosition() else player.seekTo(0)
        ended = false
        player.playWhenReady = true
    }

    fun restart() {
        ended = false
        if (item?.isVideo == true) {
            player.seekTo(0)
            player.playWhenReady = true
        }
    }

    /** The screen went to the background (Home, or the settings opened): nothing should keep playing or counting time. */
    fun pauseForBackground() {
        if (item?.isImage == false) player.playWhenReady = false
    }

    /**
     * The screen is back. A live stream kept in the background is far behind the live edge (or stalled with nothing to show),
     * so it jumps to the live edge and its stall timer starts again; the layer on screen plays on, the hidden one stays paused.
     */
    fun resumeFromBackground(onScreen: Boolean, paused: Boolean) {
        val current = item ?: return
        if (current.isImage) return
        bufferingSince = if (player.playbackState == Player.STATE_BUFFERING) System.currentTimeMillis() else 0
        if (current.isStream && !failed) {
            if (player.playbackState == Player.STATE_IDLE) player.prepare()
            player.seekToDefaultPosition()
        }
        player.playWhenReady = onScreen && !paused
    }

    fun setPlaying(playing: Boolean) {
        if (item?.isImage == false) player.playWhenReady = playing
    }

    fun setSound(sound: Boolean) {
        player.volume = if (sound) 1f else 0f
    }

    fun resetTransform() {
        root.animate().cancel()
        root.alpha = 1f
        root.translationX = 0f
        root.translationY = 0f
        root.scaleX = 1f
        root.scaleY = 1f
    }

    /** The error code, the message and, for an unexpected exception, where it was thrown (so a failure can be traced from Estado). */
    private fun describe(error: PlaybackException): String {
        val root = generateSequence<Throwable>(error) { it.cause }.last()
        val where = root.stackTrace.take(3).joinToString(" < ") { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" }
        return "${error.errorCodeName}: ${root.javaClass.simpleName} ${root.message ?: ""}".trim() + if (where.isNotEmpty()) " [$where]" else ""
    }

    /** Frees the memory of what was shown (bitmaps and decoders); the slot is then a plain black layer. */
    fun clear() {
        loading?.cancel()
        loading = null
        item = null
        ready = false
        failed = false
        error = null
        ended = false
        liveRejoins = 0
        bufferingSince = 0
        player.stop()
        player.clearMediaItems()
        image.setImageDrawable(null)
        image.visibility = View.GONE
        videoView.visibility = View.GONE
    }

    fun release() {
        clear()
        videoView.player = null
        player.release()
    }

    private fun decode(file: File, maxSide: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        if (bounds.outWidth <= 0) return null
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
        return BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
    }
}
