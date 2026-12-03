//! What the loop should play, from what the sync engine has and what the person configured (mirrors `PlayerActivity.recompute`):
//! the normal playlist, or the server's priority stream alone while there is one, stopping obeying a priority that failed for a
//! minute. Also the words of the screensaver and what to tell the settings about the priority stream.
use super::looper::Event;
use crate::core::model::{Manifest, PlayItem, PriorityStream};
use crate::core::playlist::{build_playlist, PlaylistOptions};
use crate::core::priority::{active_priority, effective_playlist, priority_play_item, takeover_change, PRIORITY_RETRY_MS};
use crate::settings::Settings;
use crate::sync::{SyncState, SyncStatus};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PriorityPhase {
    /// The setting "accept priority" is off.
    Disabled,
    /// The server has none.
    None,
    Starting,
    OnAir { took_ms: u64 },
    /// It could not be shown: why, and when it is tried again.
    Failed { reason: Option<String>, retry_at: u64 },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PriorityInfo {
    pub phase: PriorityPhase,
    pub name: String,
}

/// Why the screensaver is up (the screen words it).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SaverMessage {
    NoServer,
    Downloading { done: usize, total: usize },
    Offline,
    Empty,
    Waiting,
}

pub struct Composition {
    pub playlist: Vec<PlayItem>,
    /// Change over right now instead of letting the current item finish.
    pub takeover: bool,
    pub nothing_playable: bool,
}

#[derive(Default)]
pub struct Director {
    last_priority: Option<PriorityStream>,
    blocked_until: u64,
    on_air: bool,
    error: Option<String>,
    asked_at: u64,
    took_ms: u64,
}

impl Director {
    pub fn compose(&mut self, state: &SyncState, settings: &Settings, now: u64) -> Composition {
        let options = PlaylistOptions { transition_mode: settings.transition_mode.clone(), forced_transition_ms: settings.transition_ms, image_ms: settings.image_seconds * 1000, ready: Some(state.ready.clone()) };
        let normal = build_playlist(state.manifest.as_ref(), &options);
        let priority = if settings.accept_priority { active_priority(state.manifest.as_ref(), self.blocked_until, now).cloned() } else { None };
        let item = priority.as_ref().map(|p| priority_play_item(p, &settings.transition_mode, settings.transition_ms));
        let takeover = takeover_change(self.last_priority.as_ref(), priority.as_ref());
        let previous = self.last_priority.take();
        if priority.is_none() {
            self.on_air = false;
        }
        // The clock starts when a priority is first asked for, to know how long it takes to reach the screen.
        if let Some(p) = &priority {
            if previous.as_ref().map(|x| &x.stream.id) != Some(&p.stream.id) {
                self.asked_at = now;
                self.took_ms = 0;
            }
        }
        self.last_priority = priority;
        let nothing_playable = normal.is_empty();
        Composition { playlist: effective_playlist(normal, item), takeover, nothing_playable }
    }

    /// Reacts to the loop's events; true when the playlist must be composed again (a priority failed).
    pub fn handle(&mut self, event: &Event, now: u64) -> bool {
        match event {
            Event::PriorityOnAir => {
                self.on_air = true;
                self.error = None;
                if self.took_ms == 0 && self.asked_at != 0 {
                    self.took_ms = now.saturating_sub(self.asked_at);
                }
                false
            }
            Event::PriorityFailed(why) => {
                self.on_air = false;
                self.error = Some(why.clone());
                self.blocked_until = now + PRIORITY_RETRY_MS;
                true
            }
            _ => false,
        }
    }

    /// When the loop must be composed again by itself: the minute a failed priority sits out is over.
    pub fn recompose_at(&self, now: u64) -> Option<u64> {
        (self.blocked_until > now).then_some(self.blocked_until + 500)
    }

    pub fn priority_info(&self, manifest: Option<&Manifest>, settings: &Settings) -> PriorityInfo {
        let server = manifest.and_then(|m| m.priority.as_ref());
        let name = server.map(|p| p.stream.name.clone()).unwrap_or_default();
        let phase = if !settings.accept_priority {
            PriorityPhase::Disabled
        } else if server.is_none() {
            PriorityPhase::None
        } else if self.last_priority.is_none() {
            PriorityPhase::Failed { reason: self.error.clone(), retry_at: self.blocked_until }
        } else if self.on_air {
            PriorityPhase::OnAir { took_ms: self.took_ms }
        } else {
            PriorityPhase::Starting
        };
        PriorityInfo { phase, name }
    }
}

pub fn saver_message(state: &SyncState, settings: &Settings, nothing_playable: bool) -> SaverMessage {
    if !settings.configured() {
        return SaverMessage::NoServer;
    }
    if state.total > 0 && nothing_playable {
        return SaverMessage::Downloading { done: state.downloaded, total: state.total };
    }
    if state.status == SyncStatus::Offline && state.manifest.is_none() {
        return SaverMessage::Offline;
    }
    if state.manifest.as_ref().is_some_and(|m| m.carousels.iter().all(|c| c.items.is_empty())) {
        return SaverMessage::Empty;
    }
    SaverMessage::Waiting
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::model::*;

    fn sha(c: char) -> String {
        c.to_string().repeat(64)
    }

    fn stream(id: &str) -> StreamItem {
        StreamItem { id: id.into(), name: format!("Camera {id}"), protocol: "hls".into(), via: "direct".into(), url: "http://x/a.m3u8".into(), duration_ms: None, transition: None }
    }

    fn state(priority: Option<PriorityStream>) -> SyncState {
        let item = Item::File(FileItem { id: "1".into(), kind: "image".into(), url: "/media/1".into(), sha256: sha('a'), size: 1, duration_ms: None, transition: None });
        let manifest = Manifest { version: "v".into(), orientation: "landscape".into(), carousels: vec![Carousel { id: "c".into(), name: "C".into(), transition: Transition::new("fade", 500), items: vec![item] }], priority };
        SyncState { manifest: Some(manifest), ready: [sha('a')].into_iter().collect(), ..SyncState::default() }
    }

    fn live(interrupt: &str) -> PriorityStream {
        PriorityStream { stream: stream("p"), interrupt: interrupt.into(), rank: 5 }
    }

    fn settings() -> Settings {
        Settings { server_url: "http://h".into(), ..Settings::default() }
    }

    #[test]
    fn normal_content_when_there_is_no_priority() {
        let mut d = Director::default();
        let c = d.compose(&state(None), &settings(), 1000);
        assert_eq!(c.playlist.len(), 1);
        assert!(!c.takeover && !c.nothing_playable);
    }

    #[test]
    fn a_priority_replaces_the_playlist_and_a_now_interrupt_takes_over() {
        let mut d = Director::default();
        let c = d.compose(&state(Some(live("now"))), &settings(), 1000);
        assert_eq!(c.playlist.len(), 1);
        assert!(c.playlist[0].is_stream() && c.takeover);
        // Unchanged on the next look: nothing to change over.
        assert!(!d.compose(&state(Some(live("now"))), &settings(), 1100).takeover);
        // After the item, not right now.
        let mut d = Director::default();
        assert!(!d.compose(&state(Some(live("after-item"))), &settings(), 1000).takeover);
        // It ends: back to the normal playlist, immediately.
        let back = d.compose(&state(None), &settings(), 2000);
        assert!(back.takeover && !back.playlist[0].is_stream());
    }

    #[test]
    fn the_setting_can_turn_priorities_off() {
        let mut d = Director::default();
        let c = d.compose(&state(Some(live("now"))), &Settings { accept_priority: false, ..settings() }, 1000);
        assert!(!c.playlist[0].is_stream());
        assert_eq!(d.priority_info(state(Some(live("now"))).manifest.as_ref(), &Settings { accept_priority: false, ..settings() }).phase, PriorityPhase::Disabled);
    }

    #[test]
    fn a_failed_priority_sits_out_for_a_minute_and_says_why() {
        let mut d = Director::default();
        d.compose(&state(Some(live("now"))), &settings(), 1000);
        assert_eq!(d.priority_info(state(Some(live("now"))).manifest.as_ref(), &settings()).phase, PriorityPhase::Starting);
        assert!(d.handle(&Event::PriorityFailed("IO_UNSPECIFIED".into()), 5000), "the loop is composed again");
        let during = d.compose(&state(Some(live("now"))), &settings(), 5100);
        assert!(!during.playlist[0].is_stream(), "the normal content plays while it is blocked");
        assert!(during.takeover, "and the change back is immediate");
        match d.priority_info(state(Some(live("now"))).manifest.as_ref(), &settings()).phase {
            PriorityPhase::Failed { reason, retry_at } => assert_eq!((reason.as_deref(), retry_at), (Some("IO_UNSPECIFIED"), 5000 + PRIORITY_RETRY_MS)),
            other => panic!("{other:?}"),
        }
        assert_eq!(d.recompose_at(5100), Some(5000 + PRIORITY_RETRY_MS + 500));
        // The minute is over and the server still says it is on: it is tried again.
        let again = d.compose(&state(Some(live("now"))), &settings(), 5000 + PRIORITY_RETRY_MS + 600);
        assert!(again.playlist[0].is_stream() && again.takeover);
        assert_eq!(d.recompose_at(5000 + PRIORITY_RETRY_MS + 600), None);
    }

    #[test]
    fn it_counts_how_long_the_priority_took_to_reach_the_screen() {
        let mut d = Director::default();
        d.compose(&state(Some(live("now"))), &settings(), 10_000);
        d.handle(&Event::PriorityOnAir, 13_400);
        assert_eq!(d.priority_info(state(Some(live("now"))).manifest.as_ref(), &settings()).phase, PriorityPhase::OnAir { took_ms: 3400 });
        assert_eq!(d.priority_info(state(None).manifest.as_ref(), &settings()).phase, PriorityPhase::None);
    }

    #[test]
    fn the_screensaver_says_why() {
        let none = SyncState::default();
        assert_eq!(saver_message(&none, &Settings::default(), true), SaverMessage::NoServer);
        assert_eq!(saver_message(&SyncState { total: 3, downloaded: 1, ..SyncState::default() }, &settings(), true), SaverMessage::Downloading { done: 1, total: 3 });
        assert_eq!(saver_message(&SyncState { status: SyncStatus::Offline, ..SyncState::default() }, &settings(), true), SaverMessage::Offline);
        assert_eq!(saver_message(&SyncState::default(), &settings(), true), SaverMessage::Waiting);
        let mut empty = state(None);
        empty.manifest.as_mut().unwrap().carousels[0].items.clear();
        assert_eq!(saver_message(&empty, &settings(), true), SaverMessage::Empty);
    }
}
