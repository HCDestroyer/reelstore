//! Mirrors `app/src/core/playlist.ts` and `native/.../core/Playlist.kt` (the cases in `contract/playlist-cases.json`).
use super::model::*;
use std::collections::HashSet;

pub const DEFAULT_IMAGE_MS: u64 = 10_000;

pub struct PlaylistOptions {
    /// `server` keeps what the server says; any other value forces that transition on every change.
    pub transition_mode: String,
    /// Duration used when `transition_mode` forces a transition.
    pub forced_transition_ms: u64,
    /// Used for images the server gave no duration to.
    pub image_ms: u64,
    /// When set, files are playable only if their sha256 is in the set (stored on the device). Streams need no download.
    pub ready: Option<HashSet<String>>,
}

/// Carousels play one after another, in server order; the whole list then loops.
pub fn build_playlist(manifest: Option<&Manifest>, options: &PlaylistOptions) -> Vec<PlayItem> {
    let Some(manifest) = manifest else { return Vec::new() };
    let mut out = Vec::new();
    for carousel in &manifest.carousels {
        for (index, item) in carousel.items.iter().enumerate() {
            if let (Some(ready), Item::File(f)) = (&options.ready, item) {
                if !ready.contains(&f.sha256) {
                    continue;
                }
            }
            let transition = if options.transition_mode == "server" {
                item.transition().unwrap_or(&carousel.transition).clone()
            } else {
                let ms = if options.transition_mode == "none" { 0 } else { options.forced_transition_ms };
                Transition::new(&options.transition_mode, ms)
            };
            out.push(PlayItem {
                item: item.clone(),
                key: format!("{}/{}/{}", carousel.id, index, item.content_key()),
                carousel_id: carousel.id.clone(),
                transition,
                duration_ms: item.duration_ms().unwrap_or(options.image_ms),
            });
        }
    }
    out
}

pub fn next_index(index: usize, length: usize) -> usize {
    if length == 0 {
        0
    } else {
        (index + 1) % length
    }
}

pub fn prev_index(index: usize, length: usize) -> usize {
    if length == 0 {
        0
    } else {
        (index + length - 1) % length
    }
}

/// Where to continue after the playlist changed under a playing item: the same slot if it still exists, else the same
/// media, else the same position (clamped), so a content update never restarts the loop from the beginning.
pub fn relocate(next: &[PlayItem], current: Option<&PlayItem>, previous_index: usize) -> usize {
    if next.is_empty() {
        return 0;
    }
    if let Some(current) = current {
        if let Some(i) = next.iter().position(|p| p.key == current.key) {
            return i;
        }
        if let Some(i) = next.iter().position(|p| p.content_key() == current.content_key()) {
            return i;
        }
    }
    previous_index.min(next.len() - 1)
}

/// Index of what plays after `current`: the slot after it; or, when an update moved it (an item was inserted before it, so its
/// slot key changed) the slot after the same media; and if it is gone altogether, the item that took its place, so nothing is
/// skipped and nothing repeats.
pub fn index_after(list: &[PlayItem], current: &PlayItem, current_index: usize) -> usize {
    if list.is_empty() {
        return 0;
    }
    if let Some(hit) = list.iter().position(|p| p.key == current.key) {
        return next_index(hit, list.len());
    }
    if let Some(moved) = list.iter().position(|p| p.content_key() == current.content_key()) {
        return next_index(moved, list.len());
    }
    current_index.min(list.len() - 1)
}

/// The files (by sha256) that must be on the device for this manifest. Live streams are not stored.
pub fn wanted_items(manifest: Option<&Manifest>) -> Vec<FileItem> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for carousel in manifest.map(|m| m.carousels.as_slice()).unwrap_or(&[]) {
        for item in &carousel.items {
            if let Item::File(f) = item {
                if seen.insert(f.sha256.clone()) {
                    out.push(f.clone());
                }
            }
        }
    }
    out
}

/// Which slot to prepare starting at `start`: the first one that can be shown and is not a stream found dead a moment ago.
/// If every playable slot is dead, the first of them is still tried (a lone dead camera gets its chance).
/// Returns `None` when nothing is playable.
pub fn pick_playable(list: &[PlayItem], start: usize, available: impl Fn(&PlayItem) -> bool, is_dead: impl Fn(&PlayItem) -> bool) -> Option<usize> {
    let mut fallback = None;
    for k in 0..list.len() {
        let i = (start + k) % list.len();
        let item = &list[i];
        if !available(item) {
            continue;
        }
        if is_dead(item) {
            fallback.get_or_insert(i);
            continue;
        }
        return Some(i);
    }
    fallback
}
