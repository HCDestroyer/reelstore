package net.reelstore.player.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class PairingTest {
    @Test fun parsesStart() {
        val s = parsePairStart("""{"id":"abc","secret":"s3cret","code":"483920","expiresAt":1700000000000}""")
        assertEquals(PairStart("abc", "s3cret", "483920", 1700000000000), s)
    }

    @Test fun rejectsBadStart() {
        assertThrows(PairException::class.java) { parsePairStart("nope") }
        assertThrows(PairException::class.java) { parsePairStart("""{"id":"a","secret":"s","code":"12345"}""") }
        assertThrows(PairException::class.java) { parsePairStart("""{"id":"","secret":"s","code":"123456"}""") }
        assertThrows(PairException::class.java) { parsePairStart("""{"id":"a","secret":"s","code":"12345x"}""") }
    }

    @Test fun parsesStatus() {
        assertEquals(PairStatus.Pending, parsePairStatus("""{"status":"pending","expiresAt":1}"""))
        assertEquals(PairStatus.Linked("rs_x"), parsePairStatus("""{"status":"linked","token":"rs_x"}"""))
        assertEquals(PairStatus.Expired, parsePairStatus("""{"status":"expired"}"""))
        assertThrows(PairException::class.java) { parsePairStatus("""{"status":"linked"}""") }
        assertThrows(PairException::class.java) { parsePairStatus("""{"status":"what"}""") }
    }

    @Test fun formatsCode() {
        assertEquals("483 920", formatPairCode("483920"))
        assertEquals("12", formatPairCode("12"))
    }

    @Test fun namesTheScreenAfterItsModel() {
        assertEquals("Xiaomi Mi Box", pairingName("Xiaomi", "Mi Box"))
        assertEquals("Xiaomi Mi Box", pairingName("Xiaomi", "Xiaomi Mi Box"))
        assertEquals("Box", pairingName("", "Box"))
        assertEquals("A B", pairingName("", "A\nB"))
        assertEquals(60, pairingName("", "x".repeat(100)).length)
    }
}
