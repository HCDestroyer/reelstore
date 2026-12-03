package net.reelstore.player.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DraftTest {
    private val base = Draft(serverUrl = "http://h:8080", token = "t", carouselIds = setOf("a", "b"))

    @Test fun nothingChanged() = assertEquals(emptyList<DraftKey>(), changedKeys(base, base.copy(carouselIds = setOf("b", "a"))))

    @Test fun listsWhatChanged() {
        val keys = changedKeys(base, base.copy(serverUrl = "http://x", carouselIds = setOf("a"), sound = true))
        assertEquals(setOf(DraftKey.SERVER_URL, DraftKey.CAROUSEL_IDS, DraftKey.SOUND), keys.toSet())
    }

    @Test fun groupsBySection() {
        assertEquals(setOf(Section.CONEXION, Section.REPRODUCCION, Section.SEGURIDAD), changedSections(listOf(DraftKey.SERVER_URL, DraftKey.SOUND, DraftKey.SHOW_DOTS, DraftKey.PIN)))
    }
}

class PinGuardTest {
    @Test fun rightPinClearsFailures() {
        assertEquals(PinResult.Ok(PinGuard()), attempt(PinGuard(2, 0), "1234", "1234", 1000))
    }

    @Test fun countsWrongTries() {
        val one = attempt(PinGuard(), "0000", "1234", 0)
        assertEquals(2, (one as PinResult.Wrong).triesLeft)
        assertEquals(1, (attempt(one.guard, "0000", "1234", 1) as PinResult.Wrong).triesLeft)
    }

    @Test fun locksAfterThirdWrongAndIgnoresEvenTheRightPin() {
        var g = PinGuard()
        repeat(2) { g = attempt(g, "0000", "1234", 0).guard }
        val locked = attempt(g, "0000", "1234", 100)
        assertTrue(locked is PinResult.Locked)
        assertTrue(isLocked(locked.guard, 200))
        assertTrue(attempt(locked.guard, "1234", "1234", 200) is PinResult.Locked)
        assertFalse(isLocked(locked.guard, 100 + PIN_LOCK_MS))
    }

    @Test fun expiredLockStartsOver() {
        val g = PinGuard(0, 500)
        assertEquals(2, (attempt(g, "0000", "1234", 1000) as PinResult.Wrong).triesLeft)
        assertTrue(attempt(g, "1234", "1234", 1000) is PinResult.Ok)
    }

    @Test fun lengthRule() = assertEquals(listOf(false, true, true, false), listOf("123", "1234", "12345678", "123456789").map(::pinLengthOk))
}
