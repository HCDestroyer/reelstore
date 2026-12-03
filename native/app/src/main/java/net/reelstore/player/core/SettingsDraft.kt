package net.reelstore.player.core

/** The settings screen's sections, in the order they are shown (mirrors app/src/core/draft.ts). */
enum class Section { ESTADO, CONEXION, CONTENIDO, REPRODUCCION, DISPOSITIVO, SEGURIDAD }

/** What the person edits in the settings screen: nothing is applied until they save. */
data class Draft(
    val serverUrl: String = "",
    val token: String = "",
    val orientation: String = "landscape",
    val carouselIds: Set<String> = emptySet(),
    val acceptPriority: Boolean = true,
    val pollSeconds: Long = 60,
    val showControls: Boolean = false,
    val sound: Boolean = false,
    val showDots: Boolean = false,
    val transitionMode: String = "server",
    val transitionMs: Long = 600,
    val imageSeconds: Long = 10,
    val autostart: Boolean = false,
    /** Lock the tablet into this app (needs the app to be the device owner, see core/Kiosk.kt). */
    val kioskLock: Boolean = false,
    val pin: String = "",
)

enum class DraftKey(val section: Section) {
    SERVER_URL(Section.CONEXION),
    TOKEN(Section.CONEXION),
    ORIENTATION(Section.CONTENIDO),
    CAROUSEL_IDS(Section.CONTENIDO),
    ACCEPT_PRIORITY(Section.CONTENIDO),
    POLL_SECONDS(Section.CONTENIDO),
    SHOW_CONTROLS(Section.REPRODUCCION),
    SOUND(Section.REPRODUCCION),
    SHOW_DOTS(Section.REPRODUCCION),
    TRANSITION_MODE(Section.REPRODUCCION),
    TRANSITION_MS(Section.REPRODUCCION),
    IMAGE_SECONDS(Section.REPRODUCCION),
    AUTOSTART(Section.DISPOSITIVO),
    KIOSK_LOCK(Section.DISPOSITIVO),
    PIN(Section.SEGURIDAD),
}

/** The settings whose draft value differs from the saved one. */
fun changedKeys(saved: Draft, draft: Draft): List<DraftKey> = buildList {
    if (saved.serverUrl != draft.serverUrl) add(DraftKey.SERVER_URL)
    if (saved.token != draft.token) add(DraftKey.TOKEN)
    if (saved.orientation != draft.orientation) add(DraftKey.ORIENTATION)
    if (saved.carouselIds != draft.carouselIds) add(DraftKey.CAROUSEL_IDS)
    if (saved.acceptPriority != draft.acceptPriority) add(DraftKey.ACCEPT_PRIORITY)
    if (saved.pollSeconds != draft.pollSeconds) add(DraftKey.POLL_SECONDS)
    if (saved.showControls != draft.showControls) add(DraftKey.SHOW_CONTROLS)
    if (saved.sound != draft.sound) add(DraftKey.SOUND)
    if (saved.showDots != draft.showDots) add(DraftKey.SHOW_DOTS)
    if (saved.transitionMode != draft.transitionMode) add(DraftKey.TRANSITION_MODE)
    if (saved.transitionMs != draft.transitionMs) add(DraftKey.TRANSITION_MS)
    if (saved.imageSeconds != draft.imageSeconds) add(DraftKey.IMAGE_SECONDS)
    if (saved.autostart != draft.autostart) add(DraftKey.AUTOSTART)
    if (saved.kioskLock != draft.kioskLock) add(DraftKey.KIOSK_LOCK)
    if (saved.pin != draft.pin) add(DraftKey.PIN)
}

fun changedSections(keys: Collection<DraftKey>): Set<Section> = keys.map { it.section }.toSet()
