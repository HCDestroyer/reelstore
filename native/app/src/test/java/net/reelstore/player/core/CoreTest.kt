package net.reelstore.player.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

private val H1 = "a".repeat(64)
private val H2 = "b".repeat(64)

private fun file(id: String, sha: String, type: String = "image", ms: Long? = null) =
    FileItem(id, type, "/media/$id", sha, 10, ms)

private fun stream(id: String) = StreamItem(id, id, "hls", "direct", "http://x/$id.m3u8")

private fun manifest(vararg items: Item, priority: PriorityStream? = null) =
    Manifest("v1", "landscape", listOf(Carousel("c1", "C", Transition("fade", 500), items.toList())), priority)

private val opts = PlaylistOptions("server", 600, 8000)

class ManifestParserTest {
    private val good = """{"version":"v","orientation":"landscape","carousels":[{"id":"c","name":"N",
      "transition":{"type":"fade","durationMs":500},"items":[
      {"id":"m","type":"image","url":"/media/m.png","sha256":"$H1","size":5,"durationMs":3000},
      {"id":"s","type":"stream","name":"Cam","protocol":"hls","via":"direct","url":"https://h/a.m3u8"}]}],
      "priority":null}"""

    @Test fun parsesFilesAndStreams() {
        val m = parseManifest(good)
        assertEquals(2, m.carousels[0].items.size)
        assertTrue(m.carousels[0].items[1] is StreamItem)
        assertNull(m.priority)
    }

    @Test fun parsesPriority() {
        val text = good.replace(""""priority":null""",
            """"priority":{"id":"p","name":"P","protocol":"rtmp","via":"server","url":"/live/p/index.m3u8","interrupt":"now","rank":3}""")
        val p = parseManifest(text).priority
        assertNotNull(p)
        assertEquals(3, p!!.rank)
        assertEquals("now", p.interrupt)
    }

    @Test fun rejectsBadInput() {
        assertThrows(ManifestException::class.java) { parseManifest("nope") }
        assertThrows(ManifestException::class.java) { parseManifest(good.replace(H1, "xyz")) }
        assertThrows(ManifestException::class.java) { parseManifest(good.replace("\"landscape\"", "\"diagonal\"")) }
        assertThrows(ManifestException::class.java) { parseManifest(good.replace("/media/m.png", "http://evil/m.png")) }
        assertThrows(ManifestException::class.java) { parseManifest(good.replace("https://h/a.m3u8", "file:///etc/passwd")) }
        assertThrows(ManifestException::class.java) { parseManifest(good.replace("\"hls\"", "\"gopher\"")) }
    }
}

class PlaylistTest {
    @Test fun appliesDefaultsAndSkipsNotReady() {
        val m = manifest(file("1", H1), file("2", H2, ms = 2000), stream("s"))
        val all = buildPlaylist(m, opts)
        assertEquals(3, all.size)
        assertEquals(8000, all[0].durationMs)
        assertEquals(2000, all[1].durationMs)
        assertEquals("fade", all[0].transition.type)
        val some = buildPlaylist(m, opts.copy(ready = setOf(H2)))
        assertEquals(listOf("2", "s"), some.map { it.item.id })
    }

    @Test fun forcedTransition() {
        val l = buildPlaylist(manifest(file("1", H1)), PlaylistOptions("none", 600, 8000))
        assertEquals(Transition("none", 0), l[0].transition)
        val z = buildPlaylist(manifest(file("1", H1)), PlaylistOptions("zoom", 700, 8000))
        assertEquals(Transition("zoom", 700), z[0].transition)
    }

    @Test fun relocateKeepsPlace() {
        val a = buildPlaylist(manifest(file("1", H1), file("2", H2)), opts)
        val b = buildPlaylist(manifest(file("0", "c".repeat(64)), file("1", H1), file("2", H2)), opts)
        assertEquals(2, relocate(b, a[1], 1).let { if (b[it].contentKey == H2) 2 else -1 })
        assertEquals(0, relocate(emptyList(), a[0], 5))
        assertEquals(1, relocate(a.take(2), null, 9))
    }

    @Test fun indexAfterIsNextOrSamePosition() {
        val a = buildPlaylist(manifest(file("1", H1), file("2", H2)), opts)
        assertEquals(1, indexAfter(a, a[0], 0))
        assertEquals(0, indexAfter(a, a[1], 1))
        // Gone altogether (another media, another slot): the item that took its place plays next.
        val gone = a[0].copy(key = "gone", item = file("9", "9".repeat(64)))
        assertEquals(0, indexAfter(a, gone, 0))
        // Moved (an item was inserted before it, so its slot key changed): continue after the SAME media, not with it again.
        val inserted = buildPlaylist(manifest(file("0", "c".repeat(64)), file("1", H1), file("2", H2)), opts)
        assertEquals(2, indexAfter(inserted, a[0], 0))
    }

    @Test fun wantedDeduplicatesAndIgnoresStreams() {
        val m = manifest(file("1", H1), file("2", H1), stream("s"), file("3", H2))
        assertEquals(listOf(H1, H2), wantedItems(m).map { it.sha256 })
    }

    @Test fun pickPlayableSkipsDeadButFallsBack() {
        val l = buildPlaylist(manifest(stream("a"), stream("b"), file("c", H1)), opts)
        val dead = setOf("stream:a")
        assertEquals(1, pickPlayable(l, 0, { true }, { it.contentKey in dead }))
        assertEquals(0, pickPlayable(l.take(1), 0, { true }, { it.contentKey in dead }))
        assertNull(pickPlayable(l, 0, { false }, { false }))
        assertEquals(2, pickPlayable(l, 2, { true }, { false }))
    }
}

class PriorityTest {
    private val p = PriorityStream(stream("p"), "now", 5)

    @Test fun blockedPriorityIsIgnoredUntilRetry() {
        val m = manifest(file("1", H1), priority = p)
        assertNull(activePriority(m, 1000, 500))
        assertEquals(p, activePriority(m, 1000, 1000))
        assertNull(activePriority(manifest(file("1", H1)), 0, 0))
    }

    @Test fun takeover() {
        assertTrue(takeoverChange(null, p))
        assertFalse(takeoverChange(null, p.copy(interrupt = "after-item")))
        assertTrue(takeoverChange(p, null))
        assertFalse(takeoverChange(p, p))
    }

    @Test fun effectiveIsAloneWhenPriority() {
        val normal = buildPlaylist(manifest(file("1", H1)), opts)
        val pi = priorityPlayItem(p, "server", 600)
        assertEquals(listOf(pi), effectivePlaylist(normal, pi))
        assertEquals(normal, effectivePlaylist(normal, null))
    }
}

class UrlsTest {
    @Test fun normalize() {
        assertEquals("http://host:8080", normalizeServerUrl(" host:8080/ "))
        assertEquals("https://a.b", normalizeServerUrl("https://a.b/"))
        assertEquals("", normalizeServerUrl("ftp://a"))
        assertEquals("", normalizeServerUrl("192.168.1.10:80800"))
        assertEquals("", normalizeServerUrl("http://exa mple.com"))
        assertEquals("http://h:65535", normalizeServerUrl("h:65535"))
        assertEquals("", normalizeServerUrl(""))
    }

    @Test fun queries() {
        assertEquals("orientation=landscape&caps=stream%2Cpriority&carousels=a%2Cb", manifestQuery("landscape", listOf("b", "a"), true))
        assertEquals("orientation=portrait&caps=stream", manifestQuery("portrait", emptyList(), false))
        assertEquals("ws://h:1/ws?orientation=landscape&caps=stream&token=rs_1", socketUrl("http://h:1", "rs_1", "landscape", emptyList(), false))
        assertEquals("wss://h/ws?orientation=landscape&caps=stream", socketUrl("https://h", "", "landscape", emptyList(), false))
        assertEquals("http://h/x?token=t%20k", withToken("http://h/x", "t k").replace("+", "%20"))
    }

    @Test fun backoff() {
        assertEquals(1000, reconnectDelay(0, 0.0))
        assertEquals(4000, reconnectDelay(2, 0.0))
        assertEquals(30000, reconnectDelay(20, 0.0))
        assertEquals(5000, retryDelay(1))
        assertEquals(20000, retryDelay(3))
        assertEquals(60000, retryDelay(30))
    }
}
