//! The playback loop (mirrors `LoopController.kt` and the web `Player`). Two layers: the item on screen and the next one,
//! loaded and waiting underneath. A change is only the transition. Items whose file is not stored yet never get here (the
//! playlist is built from what is on the device), a stream that does not come up is skipped and left out for a minute, and a
//! content update never restarts the loop: the item on screen finishes and what follows is recomputed.
//!
//! It is a pure state machine: time comes in as an argument and the layers are behind the [`Slot`] trait, so every rule is tested
//! without a window, a GPU or libmpv. The real layers (libmpv / images on the GPU) implement [`Slot`].
use super::transition::{frames, Xform};
use crate::core::model::PlayItem;
use crate::core::playlist::{index_after, next_index, pick_playable, prev_index, relocate};
use crate::core::priority::PRIORITY_CAROUSEL;
use std::collections::HashMap;
use std::path::PathBuf;

pub const STREAM_READY_MS: u64 = 8_000;
pub const FILE_READY_MS: u64 = 8_000;
pub const PRIORITY_READY_MS: u64 = 25_000;
pub const STALL_MS: u64 = 12_000;
pub const BROKEN_AFTER_MS: u64 = 4_000;
pub const DEAD_STREAM_MS: u64 = 60_000;
pub const DEAD_RETRY_MS: u64 = 15_000;
/// A live stream waiting hidden is opened again this long before it is due: a source opened long before drifts away from the live edge and
/// may have stalled in the meantime, and the picture then freezes right when it appears.
pub const STREAM_REFRESH_LEAD_MS: u64 = 9_000;

/// Where a layer reads its media from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Source {
    /// A file stored on the device.
    File(PathBuf),
    /// A live stream address (the token already in its query when it goes through the server).
    Url(String),
}

/// One of the two layers.
pub trait Slot {
    /// Loads `item` hidden and paused.
    fn prepare(&mut self, item: &PlayItem, source: Source, sound: bool);
    /// Goes live: video plays from its beginning, a stream jumps to the live edge.
    fn start(&mut self);
    /// Starts the same item over, in place.
    fn restart(&mut self);
    /// Empties the layer.
    fn clear(&mut self);
    fn set_playing(&mut self, playing: bool);
    fn set_sound(&mut self, sound: bool);
    /// What the layer holds (a copy: the layers live behind a lock shared with the drawing code).
    fn item(&self) -> Option<PlayItem>;
    /// Loaded and showing a picture (a paused video may never draw its first frame, so "ready" means it knows its size).
    fn is_ready(&self) -> bool;
    fn failed(&self) -> bool;
    fn error(&self) -> Option<String>;
    fn ended(&self) -> bool;
    /// Since when (ms) the layer has been buffering after playing; 0 = not buffering.
    fn buffering_since(&self) -> u64;
    fn status(&self) -> String;
    /// How long (ms) the item on screen still has to play, when the layer knows (a video does; a picture's time is the loop's).
    fn remaining_ms(&self) -> Option<u64> {
        None
    }
}

/// What the host (the window) has to know.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    /// Nothing playable is on screen (the host shows the screensaver).
    Idle(bool),
    Position { index: usize, count: usize },
    /// The priority stream could not be shown in time; the host stops obeying it for a while.
    PriorityFailed(String),
    /// The priority stream is now on screen.
    PriorityOnAir,
}

/// One layer to draw, bottom to top.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Draw {
    pub slot: usize,
    pub xform: Xform,
}

struct Anim {
    incoming: usize,
    outgoing: Option<usize>,
    kind: String,
    duration_ms: u64,
    started_at: u64,
}

pub struct Controller<S: Slot> {
    slots: [S; 2],
    source_for: Box<dyn Fn(&PlayItem) -> Source>,
    sound: Box<dyn Fn() -> bool>,
    list: Vec<PlayItem>,
    front: Option<usize>,
    front_index: usize,
    front_started_at: u64,
    front_failed_at: u64,
    pending: Option<usize>,
    pending_index: usize,
    pending_since: u64,
    /// The waiting stream was already opened again close to its time (see `STREAM_REFRESH_LEAD_MS`).
    pending_refreshed: bool,
    anim: Option<Anim>,
    force_advance: bool,
    paused: bool,
    paused_at: u64,
    idle: bool,
    dead_until: HashMap<String, u64>,
    events: Vec<Event>,
}

impl<S: Slot> Controller<S> {
    pub fn new(slots: [S; 2], source_for: impl Fn(&PlayItem) -> Source + 'static, sound: impl Fn() -> bool + 'static) -> Self {
        Self {
            slots,
            source_for: Box::new(source_for),
            sound: Box::new(sound),
            list: Vec::new(),
            front: None,
            front_index: 0,
            front_started_at: 0,
            front_failed_at: 0,
            pending: None,
            pending_index: 0,
            pending_since: 0,
            pending_refreshed: false,
            anim: None,
            force_advance: false,
            paused: false,
            paused_at: 0,
            idle: false,
            dead_until: HashMap::new(),
            events: Vec::new(),
        }
    }

    pub fn is_paused(&self) -> bool {
        self.paused
    }

    pub fn slots(&self) -> &[S; 2] {
        &self.slots
    }

    pub fn slots_mut(&mut self) -> &mut [S; 2] {
        &mut self.slots
    }

    pub fn front_item(&self) -> Option<PlayItem> {
        self.front.and_then(|f| self.slots[f].item())
    }

    pub fn position(&self) -> (usize, usize) {
        (self.front_index, self.list.len())
    }

    fn transitioning(&self) -> bool {
        self.anim.is_some()
    }

    fn is_dead(&self, item: &PlayItem, now: u64) -> bool {
        item.is_stream() && self.dead_until.get(&item.content_key()).copied().unwrap_or(0) > now
    }

    fn mark_dead(&mut self, item: &PlayItem, now: u64) {
        self.dead_until.insert(item.content_key(), now + DEAD_STREAM_MS);
    }

    fn discard_pending(&mut self) {
        if let Some(p) = self.pending.take() {
            self.slots[p].clear();
        }
        self.force_advance = false;
    }

    fn pending_key(&self) -> Option<String> {
        self.pending.and_then(|p| self.slots[p].item()).map(|i| i.key)
    }

    /// Loads into the hidden layer the first playable item from `from`. `immediate` = show it as soon as it is ready.
    fn prepare_next(&mut self, from: usize, immediate: bool, now: u64) {
        if self.list.is_empty() {
            return;
        }
        let list = self.list.clone();
        let Some(idx) = pick_playable(&list, from, |_| true, |i| self.is_dead(i, now)) else {
            self.pending = None;
            return;
        };
        let target = list[idx].clone();
        let shown_key = self.front_item().map(|i| i.key);
        if shown_key.as_deref() == Some(target.key.as_str()) && !immediate {
            self.pending = None; // the same single item: it just starts over, in place
            return;
        }
        let slot = (0..2).find(|s| Some(*s) != self.front).unwrap();
        let source = (self.source_for)(&target);
        let sound = (self.sound)();
        self.slots[slot].prepare(&target, source, sound);
        self.pending = Some(slot);
        self.pending_index = idx;
        self.pending_since = now;
        self.pending_refreshed = false;
        if immediate {
            self.force_advance = true;
        }
    }

    /// The playlist changed (content, settings or priority). `takeover` = change over right now instead of letting the
    /// current item finish.
    pub fn update(&mut self, new_list: Vec<PlayItem>, takeover: bool, now: u64) -> Vec<Event> {
        let old_empty = self.list.is_empty();
        self.list = new_list;
        if self.list.is_empty() {
            self.discard_pending();
            if !old_empty || self.front.is_some() {
                if let Some(f) = self.front.take() {
                    self.slots[f].clear();
                }
            }
            return std::mem::take(&mut self.events);
        }
        let current = self.front_item();
        if current.is_none() && !takeover && self.pending.is_some() {
            // Still loading the first item: do not start over on every sync progress message.
            let list = self.list.clone();
            if let Some(target) = pick_playable(&list, 0, |_| true, |i| self.is_dead(i, now)) {
                if Some(list[target].key.clone()) == self.pending_key() {
                    return std::mem::take(&mut self.events);
                }
            }
        }
        if current.is_none() || takeover {
            self.discard_pending();
            let from = match &current {
                Some(c) => relocate(&self.list, Some(c), self.front_index),
                None => 0,
            };
            self.prepare_next(from, true, now);
            return std::mem::take(&mut self.events);
        }
        let current = current.unwrap();
        self.front_index = relocate(&self.list, Some(&current), self.front_index);
        let after = index_after(&self.list, &current, self.front_index);
        let list = self.list.clone();
        let wanted = pick_playable(&list, after, |_| true, |i| self.is_dead(i, now));
        let same = wanted.map(|w| list[w].key.clone()) == self.pending_key() && wanted.is_some();
        if !same {
            if !self.transitioning() {
                self.discard_pending();
                self.prepare_next(after, false, now);
            }
        } else if let Some(w) = wanted {
            self.pending_index = w;
        }
        self.events.push(Event::Position { index: self.front_index, count: self.list.len() });
        std::mem::take(&mut self.events)
    }

    pub fn next(&mut self, now: u64) {
        self.force_advance = true;
        if self.pending.is_none() {
            self.prepare_next(next_index(self.front_index, self.list.len()), false, now);
        }
    }

    pub fn previous(&mut self, now: u64) {
        if self.list.is_empty() || self.transitioning() {
            return;
        }
        self.discard_pending();
        self.prepare_next(prev_index(self.front_index, self.list.len()), false, now);
        self.force_advance = true;
    }

    pub fn toggle_pause(&mut self, now: u64) -> bool {
        self.paused = !self.paused;
        if self.paused {
            self.paused_at = now;
        } else {
            self.front_started_at += now - self.paused_at;
        }
        if let Some(f) = self.front {
            let playing = !self.paused;
            self.slots[f].set_playing(playing);
        }
        self.paused
    }

    pub fn apply_sound(&mut self) {
        let on = (self.sound)();
        for s in &mut self.slots {
            s.set_sound(on);
        }
    }

    /// One step of the loop; call it often (the Android app uses 250 ms; calling it every frame is fine).
    pub fn tick(&mut self, now: u64) -> Vec<Event> {
        self.step(now);
        std::mem::take(&mut self.events)
    }

    fn step(&mut self, now: u64) {
        if let Some(a) = &self.anim {
            if now >= a.started_at + a.duration_ms {
                let outgoing = a.outgoing;
                self.finish_transition(outgoing, now);
            }
        }
        let shown = self.front;
        let shown_item = shown.and_then(|s| self.slots[s].item());
        // 1. What is on screen: has it run its time, ended or broken?
        let mut due = false;
        if let (Some(s), Some(item)) = (shown, shown_item.as_ref()) {
            if self.slots[s].failed() && self.front_failed_at == 0 {
                self.front_failed_at = now;
                if item.is_stream() {
                    self.mark_dead(item, now);
                }
                if item.carousel_id == PRIORITY_CAROUSEL {
                    let why = self.slots[s].error().unwrap_or_else(|| "error".into());
                    self.events.push(Event::PriorityFailed(why));
                }
            }
            let buffering = self.slots[s].buffering_since();
            if item.is_stream() && buffering > 0 && now.saturating_sub(buffering) > STALL_MS && self.front_failed_at == 0 {
                self.front_failed_at = now;
                self.mark_dead(item, now);
                if item.carousel_id == PRIORITY_CAROUSEL {
                    self.events.push(Event::PriorityFailed("stalled".into()));
                }
            }
            if !self.paused {
                due = if self.slots[s].failed() || self.front_failed_at > 0 {
                    true
                } else if item.is_video() {
                    self.slots[s].ended()
                } else {
                    now.saturating_sub(self.front_started_at) >= item.duration_ms
                };
            }
        }
        if self.force_advance {
            due = true;
        }
        // 1b. A waiting live stream is opened again shortly before its turn, so it is at the live edge and warm when it shows.
        if let (Some(w), Some(item), Some(s), true) = (self.pending, self.pending.and_then(|p| self.slots[p].item()), shown, !self.pending_refreshed && !self.paused && !self.transitioning()) {
            if item.is_stream() && item.carousel_id != PRIORITY_CAROUSEL {
                let remaining = match shown_item.as_ref() {
                    Some(f) if f.is_video() => self.slots[s].remaining_ms(),
                    Some(f) if f.is_image() => Some(f.duration_ms.saturating_sub(now.saturating_sub(self.front_started_at))),
                    _ => None,
                };
                if remaining.is_some_and(|r| r <= STREAM_REFRESH_LEAD_MS) {
                    let source = (self.source_for)(&item);
                    let sound = (self.sound)();
                    self.slots[w].prepare(&item, source, sound);
                    self.pending_since = now;
                    self.pending_refreshed = true;
                }
            }
        }
        // 2. The next layer: ready, failed or taking too long.
        let waiting = self.pending;
        let waiting_item = waiting.and_then(|w| self.slots[w].item());
        let free = !self.transitioning();
        if let (Some(w), Some(item), true) = (waiting, waiting_item.as_ref(), free) {
            // The priority is an order from the server and its source may take a while to start: it gets a longer window.
            let limit = if item.carousel_id == PRIORITY_CAROUSEL {
                PRIORITY_READY_MS
            } else if item.is_stream() {
                STREAM_READY_MS
            } else {
                FILE_READY_MS
            };
            let broken = self.slots[w].failed() || (!self.slots[w].is_ready() && now.saturating_sub(self.pending_since) > limit);
            if broken {
                if item.is_stream() {
                    self.mark_dead(item, now);
                }
                if item.carousel_id == PRIORITY_CAROUSEL {
                    let why = self.slots[w].error().unwrap_or_else(|| format!("no first frame in {} s ({})", limit / 1000, self.slots[w].status()));
                    self.events.push(Event::PriorityFailed(why));
                }
                let skipped = self.pending_index;
                self.discard_pending();
                let next = next_index(skipped, self.list.len());
                self.prepare_next(next, shown.is_none(), now);
            } else if self.slots[w].is_ready() && (due || shown.is_none()) {
                self.swap(w, item, now);
                return;
            }
        } else if waiting.is_none() && free && !self.list.is_empty() {
            match (shown, shown_item.as_ref()) {
                (None, _) => self.prepare_next(0, true, now),
                (Some(s), Some(item)) if due && !self.paused => self.restart_in_place(s, item, now),
                _ => {}
            }
        }
        if self.pending.is_none() && !self.transitioning() {
            self.force_advance = false;
        }
        // 3. A broken item that nothing replaced: after a few seconds stop showing it (the host shows the screensaver).
        if let Some(s) = shown {
            let next_ready = self.pending.is_some_and(|p| self.slots[p].is_ready());
            if self.front_failed_at > 0 && now.saturating_sub(self.front_failed_at) > BROKEN_AFTER_MS && !next_ready {
                self.slots[s].clear();
                self.front = None;
                self.front_failed_at = 0;
            }
        }
        let now_idle = self.front.is_none();
        if now_idle != self.idle {
            self.idle = now_idle;
            self.events.push(Event::Idle(now_idle));
        }
    }

    fn restart_in_place(&mut self, shown: usize, item: &PlayItem, now: u64) {
        if self.slots[shown].failed() || self.front_failed_at > 0 {
            // A lone dead item: try it again now and then, never a frozen frame.
            if now.saturating_sub(self.front_failed_at) < DEAD_RETRY_MS {
                return;
            }
            self.front_failed_at = 0;
            self.dead_until.remove(&item.content_key());
            let (source, sound) = ((self.source_for)(item), (self.sound)());
            self.slots[shown].prepare(item, source, sound);
            self.slots[shown].start();
            self.front_started_at = now;
            return;
        }
        self.front_started_at = now;
        self.slots[shown].restart();
    }

    fn swap(&mut self, incoming: usize, item: &PlayItem, now: u64) {
        let outgoing = self.front;
        self.pending = None;
        self.force_advance = false;
        self.front_index = self.pending_index;
        self.front = Some(incoming);
        self.front_failed_at = 0;
        self.slots[incoming].start();
        self.front_started_at = now;
        self.paused = false;
        self.events.push(Event::Position { index: self.front_index, count: self.list.len() });
        if item.carousel_id == PRIORITY_CAROUSEL {
            self.events.push(Event::PriorityOnAir);
        }
        if self.idle {
            self.idle = false;
            self.events.push(Event::Idle(false));
        }
        if item.transition.kind == "none" || item.transition.duration_ms == 0 {
            self.anim = Some(Anim { incoming, outgoing, kind: "none".into(), duration_ms: 0, started_at: now });
            self.finish_transition(outgoing, now);
        } else {
            self.anim = Some(Anim { incoming, outgoing, kind: item.transition.kind.clone(), duration_ms: item.transition.duration_ms, started_at: now });
        }
    }

    fn finish_transition(&mut self, outgoing: Option<usize>, now: u64) {
        if let Some(o) = outgoing {
            self.slots[o].clear();
        }
        self.anim = None;
        // Now the layer underneath is free: load what comes after this item.
        let next = next_index(self.front_index, self.list.len());
        self.prepare_next(next, false, now);
    }

    /// The layers to draw now, bottom to top, with their transform (during a transition the leaving layer is underneath).
    pub fn draws(&self, now: u64) -> Vec<Draw> {
        let Some(front) = self.front else { return Vec::new() };
        match &self.anim {
            Some(a) if a.duration_ms > 0 => {
                let linear = (now.saturating_sub(a.started_at) as f32 / a.duration_ms as f32).clamp(0.0, 1.0);
                let (arriving, leaving) = frames(&a.kind, linear);
                let mut out = Vec::new();
                if let Some(o) = a.outgoing {
                    out.push(Draw { slot: o, xform: leaving });
                }
                out.push(Draw { slot: a.incoming, xform: arriving });
                out
            }
            _ => vec![Draw { slot: front, xform: Xform::REST }],
        }
    }
}
