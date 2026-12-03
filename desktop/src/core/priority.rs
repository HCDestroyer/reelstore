//! Mirrors `app/src/core/priority.ts` and `native/.../core/Priority.kt`.
use super::model::*;

/// `carousel_id` of the item that stands for the priority stream in the playlist.
pub const PRIORITY_CAROUSEL: &str = "priority";
/// A priority stream that failed is left out this long, then tried again if the server still says it is on.
pub const PRIORITY_RETRY_MS: u64 = 60_000;

/// The priority the screen should obey now: the server's, unless it failed recently.
pub fn active_priority(manifest: Option<&Manifest>, blocked_until: u64, now: u64) -> Option<&PriorityStream> {
    let priority = manifest?.priority.as_ref()?;
    (now >= blocked_until).then_some(priority)
}

/// The priority stream as a playlist slot. It stays on screen (it is alone in its playlist) until the server withdraws it.
pub fn priority_play_item(priority: &PriorityStream, transition_mode: &str, forced_transition_ms: u64) -> PlayItem {
    let transition = if transition_mode != "server" {
        Transition::new(transition_mode, if transition_mode == "none" { 0 } else { forced_transition_ms })
    } else {
        Transition::new("fade", 600)
    };
    PlayItem {
        item: Item::Stream(priority.stream.clone()),
        key: format!("{PRIORITY_CAROUSEL}/{}", priority.stream.id),
        carousel_id: PRIORITY_CAROUSEL.to_string(),
        transition,
        duration_ms: 60_000,
    }
}

/// What the player plays: the priority alone while there is one, else the normal playlist.
pub fn effective_playlist(normal: Vec<PlayItem>, priority: Option<PlayItem>) -> Vec<PlayItem> {
    match priority {
        Some(p) => vec![p],
        None => normal,
    }
}

/// Whether the player must change over right now instead of letting the current item finish: when a priority ends or
/// fails (always), when one starts or is replaced and it says `now`.
pub fn takeover_change(previous: Option<&PriorityStream>, next: Option<&PriorityStream>) -> bool {
    if previous.map(|p| &p.stream.id) == next.map(|p| &p.stream.id) {
        return false;
    }
    match next {
        None => true,
        Some(n) => n.interrupt == "now",
    }
}
