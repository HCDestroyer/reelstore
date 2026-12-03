package net.reelstore.player.core

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** The same fixtures as app/src/core/contract.test.ts: every front must agree with them. */
class ContractTest {
    private fun load(name: String) = JSONObject(File("../../contract/$name").readText())

    @Test fun playlistCases() {
        val cases = load("playlist-cases.json").getJSONArray("cases")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val manifest = if (c.isNull("manifest")) null else parseManifest(c.getJSONObject("manifest").toString())
            val o = c.getJSONObject("options")
            val ready = if (o.isNull("ready")) null else o.getJSONArray("ready").let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
            val list = buildPlaylist(manifest, PlaylistOptions(o.getString("transitionMode"), o.getLong("forcedTransitionMs"), o.getLong("imageMs"), ready))
            val expected = c.getJSONArray("expected")
            val name = c.getString("name")
            assertEquals(name, expected.length(), list.size)
            for (k in 0 until expected.length()) {
                val e = expected.getJSONObject(k)
                assertEquals("$name key", e.getString("key"), list[k].key)
                assertEquals("$name duration", e.getLong("durationMs"), list[k].durationMs)
                assertEquals("$name transition", e.getJSONObject("transition").getString("type"), list[k].transition.type)
                assertEquals("$name transition ms", e.getJSONObject("transition").getLong("durationMs"), list[k].transition.durationMs)
            }
        }
    }

    @Test fun manifestValidation() {
        val file = load("manifest-cases.json")
        parseManifest(file.getJSONObject("valid").toString())
        val invalid: JSONArray = file.getJSONArray("invalid")
        for (i in 0 until invalid.length()) {
            val c = invalid.getJSONObject(i)
            val text = c.get("manifest").let { if (it is String) it else it.toString() }
            assertThrows("should reject: ${c.getString("name")}", ManifestException::class.java) { parseManifest(text) }
        }
    }
}
