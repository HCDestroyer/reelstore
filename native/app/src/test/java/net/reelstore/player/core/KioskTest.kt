package net.reelstore.player.core

import org.junit.Assert.assertEquals
import org.junit.Test

class KioskTest {
    @Test fun state() {
        assertEquals(KioskState.NOT_OWNER, kioskState(isOwner = false, enabled = true))
        assertEquals(KioskState.READY, kioskState(isOwner = true, enabled = false))
        assertEquals(KioskState.LOCKED, kioskState(isOwner = true, enabled = true))
    }

    @Test fun command() {
        assertEquals(
            "adb shell dpm set-device-owner net.reelstore.nativeplayer/net.reelstore.player.KioskAdminReceiver",
            kioskCommand("net.reelstore.nativeplayer", "net.reelstore.player.KioskAdminReceiver"),
        )
    }

    @Test fun lockIsADraftSettingOfTheDeviceSection() {
        val base = Draft()
        assertEquals(listOf(DraftKey.KIOSK_LOCK), changedKeys(base, base.copy(kioskLock = true)))
        assertEquals(setOf(Section.DISPOSITIVO), changedSections(listOf(DraftKey.KIOSK_LOCK)))
    }

    @Test fun noPinNoLock() {
        assertEquals(false, kioskEffective(true, ""))
        assertEquals(false, kioskEffective(true, "   "))
        assertEquals(true, kioskEffective(true, "1234"))
        assertEquals(false, kioskEffective(false, "1234"))
    }
}
