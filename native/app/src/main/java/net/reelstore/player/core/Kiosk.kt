package net.reelstore.player.core

/** Where the kiosk lock stands, for the settings screen. */
enum class KioskState {
    /** The app is not the device owner: Android will not let it lock the tablet. */
    NOT_OWNER,
    /** It can lock the tablet, but the setting is off. */
    READY,
    /** The lock is on. */
    LOCKED,
}

fun kioskState(isOwner: Boolean, enabled: Boolean): KioskState = when {
    !isOwner -> KioskState.NOT_OWNER
    enabled -> KioskState.LOCKED
    else -> KioskState.READY
}

/** The one-time command, run from a computer with the tablet on USB (debugging on, no accounts added). */
fun kioskCommand(packageName: String, receiverClass: String): String = "adb shell dpm set-device-owner $packageName/$receiverClass"

/** The lock only exists with a PIN: without one nobody could leave it, so the setting counts as off. */
fun kioskEffective(enabled: Boolean, pin: String): Boolean = enabled && pin.trim().isNotEmpty()
