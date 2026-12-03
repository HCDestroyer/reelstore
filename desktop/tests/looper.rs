//! The playback loop with fake layers and simulated time: every rule of `LoopController.kt`, no window and no libmpv needed.
use reelstore::core::model::*;
use reelstore::core::playlist::{build_playlist, PlaylistOptions};
use reelstore::core::priority::priority_play_item;
use reelstore::player::looper::*;

#[derive(Default)]
struct Fake {
    item: Option<PlayItem>,
    ready: bool,
    failed: bool,
    error: Option<String>,
    ended: bool,
    buffering: u64,
    prepared: Vec<String>,
    starts: u32,
    restarts: u32,
    clears: u32,
    playing: bool,
}

impl Slot for Fake {
    fn prepare(&mut self, item: &PlayItem, _source: Source, _sound: bool) {
        self.item = Some(item.clone());
        self.ready = false;
        self.failed = false;
        self.ended = false;
        self.playing = false;
        self.prepared.push(item.key.clone());
    }
    fn start(&mut self) {
        self.starts += 1;
        self.playing = true;
    }
    fn restart(&mut self) {
        self.restarts += 1;
    }
    fn clear(&mut self) {
        self.item = None;
        self.ready = false;
        self.failed = false;
        self.playing = false;
        self.clears += 1;
    }
    fn set_playing(&mut self, playing: bool) {
        self.playing = playing;
    }
    fn set_sound(&mut self, _: bool) {}
    fn item(&self) -> Option<PlayItem> {
        self.item.clone()
    }
    fn is_ready(&self) -> bool {
        self.ready
    }
    fn failed(&self) -> bool {
        self.failed
    }
    fn error(&self) -> Option<String> {
        self.error.clone()
    }
    fn ended(&self) -> bool {
        self.ended
    }
    fn buffering_since(&self) -> u64 {
        self.buffering
    }
    fn status(&self) -> String {
        "fake".into()
    }
}

fn sha(c: char) -> String {
    c.to_string().repeat(64)
}

fn image(id: &str, c: char, ms: u64) -> Item {
    Item::File(FileItem { id: id.into(), kind: "image".into(), url: format!("/media/{id}"), sha256: sha(c), size: 1, duration_ms: Some(ms), transition: None })
}

fn video(id: &str, c: char) -> Item {
    Item::File(FileItem { id: id.into(), kind: "video".into(), url: format!("/media/{id}"), sha256: sha(c), size: 1, duration_ms: None, transition: None })
}

fn stream(id: &str) -> Item {
    Item::Stream(StreamItem { id: id.into(), name: id.into(), protocol: "hls".into(), via: "direct".into(), url: format!("http://x/{id}.m3u8"), duration_ms: Some(5000), transition: None })
}

fn playlist(items: Vec<Item>, transition: Transition) -> Vec<PlayItem> {
    let m = Manifest { version: "v".into(), orientation: "landscape".into(), carousels: vec![Carousel { id: "c".into(), name: "C".into(), transition, items }], priority: None };
    build_playlist(Some(&m), &PlaylistOptions { transition_mode: "server".into(), forced_transition_ms: 600, image_ms: 8000, ready: None })
}

fn fade() -> Transition {
    Transition::new("fade", 500)
}

fn controller() -> Controller<Fake> {
    Controller::new([Fake::default(), Fake::default()], |i| Source::Url(format!("test://{}", i.key)), || false)
}

/// The slot that currently holds `key`, ready to be shown.
fn make_ready(c: &mut Controller<Fake>) -> usize {
    let at = c.slots().iter().position(|s| s.item.is_some() && !s.ready && s.playing == false).expect("a slot is loading");
    c.slots_mut()[at].ready = true;
    at
}

/// Brings the first item on screen; returns the time after its transition has finished.
fn show_first(c: &mut Controller<Fake>, list: Vec<PlayItem>) -> u64 {
    c.update(list, false, 0);
    make_ready(c);
    c.tick(10);
    c.tick(10 + 600); // transition over: the next item is loading underneath
    10 + 600
}

#[test]
fn the_first_item_waits_for_its_layer_then_shows() {
    let mut c = controller();
    c.update(playlist(vec![image("1", 'a', 1000), image("2", 'b', 1000)], fade()), false, 0);
    assert_eq!(c.tick(10), vec![Event::Idle(true)], "nothing is ready: the screensaver shows");
    assert!(c.front_item().is_none());
    make_ready(&mut c);
    let events = c.tick(20);
    assert!(events.contains(&Event::Idle(false)) && events.contains(&Event::Position { index: 0, count: 2 }), "{events:?}");
    assert_eq!(c.front_item().unwrap().item.id(), "1");
    // During the transition the arriving layer is drawn alone (nothing leaves), faded in from 0.
    let draws = c.draws(20);
    assert_eq!(draws.len(), 1);
    assert!(draws[0].xform.opacity < 0.05);
    // Once it is over the layer underneath loads what comes next.
    c.tick(20 + 500);
    assert!(c.slots().iter().any(|s| s.prepared.last().map(String::as_str) == Some(&format!("c/1/{}", sha('b')))));
}

#[test]
fn an_image_moves_on_when_its_time_is_up_and_the_next_is_ready() {
    let mut c = controller();
    let _ = show_first(&mut c, playlist(vec![image("1", 'a', 1000), image("2", 'b', 1000)], fade()));
    let loading = make_ready(&mut c);
    c.tick(700);
    assert_eq!(c.front_item().unwrap().item.id(), "1", "its time is not up yet");
    c.tick(10 + 1000);
    assert_eq!(c.front_item().unwrap().item.id(), "2");
    // While changing, the leaving layer is underneath the arriving one.
    let draws = c.draws(10 + 1100);
    assert_eq!(draws.len(), 2);
    assert_eq!(draws[1].slot, loading);
    assert!(draws[0].xform.opacity > 0.0 && draws[1].xform.opacity > 0.0);
}

#[test]
fn a_video_waits_until_it_ends() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![video("1", 'a'), image("2", 'b', 1000)], fade()));
    make_ready(&mut c);
    c.tick(t + 60_000);
    assert_eq!(c.front_item().unwrap().item.id(), "1", "a video does not run on a timer");
    let front = c.slots().iter().position(|s| s.item.as_ref().is_some_and(|i| i.item.id() == "1")).unwrap();
    c.slots_mut()[front].ended = true;
    c.tick(t + 60_100);
    assert_eq!(c.front_item().unwrap().item.id(), "2");
}

#[test]
fn a_stream_that_never_comes_up_is_skipped_and_left_out_for_a_minute() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![image("1", 'a', 1000), stream("cam"), image("3", 'c', 1000)], fade()));
    // The camera is loading underneath and never gets ready.
    c.tick(t + 8_001);
    let prepared: Vec<String> = c.slots().iter().flat_map(|s| s.prepared.clone()).collect();
    assert!(prepared.last().unwrap().contains(&sha('c')), "after 8 s it gave up and prepared the next item: {prepared:?}");
    // For the next minute the camera is not even tried: from the picture, what follows is the third item.
    let list = playlist(vec![image("1", 'a', 1000), stream("cam"), image("3", 'c', 1000)], fade());
    c.update(list, false, t + 9_000);
    c.tick(t + 9_100);
    assert!(c.slots().iter().all(|s| s.item.as_ref().is_none_or(|i| !i.is_stream())), "a dead stream is not loaded again");
}

#[test]
fn a_priority_stream_gets_25_seconds_then_reports_why_it_failed() {
    let mut c = controller();
    let p = PriorityStream { stream: StreamItem { id: "p".into(), name: "P".into(), protocol: "hls".into(), via: "direct".into(), url: "http://x/p.m3u8".into(), duration_ms: None, transition: None }, interrupt: "now".into(), rank: 5 };
    c.update(vec![priority_play_item(&p, "server", 600)], true, 0);
    c.tick(1);
    let early = c.tick(24_000);
    assert!(!early.iter().any(|e| matches!(e, Event::PriorityFailed(_))), "still within its window");
    let late = c.tick(25_100);
    assert!(late.iter().any(|e| matches!(e, Event::PriorityFailed(why) if why.contains("no first frame in 25 s"))), "{late:?}");
}

#[test]
fn a_priority_that_comes_up_is_announced_and_a_failing_layer_reports_its_error() {
    let mut c = controller();
    let p = PriorityStream { stream: StreamItem { id: "p".into(), name: "P".into(), protocol: "hls".into(), via: "direct".into(), url: "http://x/p.m3u8".into(), duration_ms: None, transition: None }, interrupt: "now".into(), rank: 5 };
    c.update(vec![priority_play_item(&p, "server", 600)], true, 0);
    make_ready(&mut c);
    assert!(c.tick(5).contains(&Event::PriorityOnAir));
    // Later the layer breaks: the host is told why, so the screen stops obeying it for a while.
    let at = c.slots().iter().position(|s| s.item.is_some()).unwrap();
    c.slots_mut()[at].failed = true;
    c.slots_mut()[at].error = Some("IO_UNSPECIFIED".into());
    assert!(c.tick(2000).contains(&Event::PriorityFailed("IO_UNSPECIFIED".into())));
}

#[test]
fn a_content_update_never_restarts_the_loop() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![image("a", 'a', 5000), image("b", 'b', 5000), image("c", 'c', 5000)], fade()));
    let front_slot = c.slots().iter().position(|s| s.item.as_ref().is_some_and(|i| i.item.id() == "a")).unwrap();
    let clears_before = c.slots()[front_slot].clears;
    // A new item arrives at the start of the carousel while "a" is on screen.
    let events = c.update(playlist(vec![image("x", 'x', 5000), image("a", 'a', 5000), image("b", 'b', 5000), image("c", 'c', 5000)], fade()), false, t + 100);
    assert_eq!(c.front_item().unwrap().item.id(), "a", "the item on screen finishes");
    assert_eq!(c.slots()[front_slot].clears, clears_before, "and is not touched");
    assert!(events.contains(&Event::Position { index: 1, count: 4 }), "it knows where it is in the new list: {events:?}");
    // What comes after "a" is still "b", not "x".
    let loading = c.slots().iter().find(|s| s.item.is_some() && !s.ready).unwrap();
    assert_eq!(loading.item.as_ref().unwrap().item.id(), "b");
}

#[test]
fn a_takeover_changes_over_right_now() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![image("a", 'a', 60_000), image("b", 'b', 60_000)], fade()));
    let p = PriorityStream { stream: StreamItem { id: "p".into(), name: "P".into(), protocol: "hls".into(), via: "direct".into(), url: "http://x/p.m3u8".into(), duration_ms: None, transition: None }, interrupt: "now".into(), rank: 5 };
    c.update(vec![priority_play_item(&p, "server", 600)], true, t + 100);
    make_ready(&mut c);
    c.tick(t + 200);
    assert_eq!(c.front_item().unwrap().item.id(), "p", "no waiting for the 60 s picture to finish");
}

#[test]
fn a_broken_item_ends_in_the_screensaver_after_four_seconds() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![image("a", 'a', 60_000)], fade()));
    let front = c.slots().iter().position(|s| s.item.is_some()).unwrap();
    c.slots_mut()[front].failed = true;
    assert!(c.tick(t + 1000).is_empty(), "still on screen for a moment");
    assert!(c.front_item().is_some());
    assert!(c.tick(t + 1000 + BROKEN_AFTER_MS + 100).contains(&Event::Idle(true)));
    assert!(c.front_item().is_none());
}

#[test]
fn a_lone_item_starts_over_in_place() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![image("a", 'a', 1000)], fade()));
    c.tick(10 + 1000);
    let front = c.slots().iter().position(|s| s.item.is_some()).unwrap();
    assert_eq!(c.slots()[front].restarts, 1);
    assert!(c.slots().iter().filter(|s| s.item.is_some()).count() == 1, "no second layer for a single item");
    let _ = t;
}

#[test]
fn next_and_previous_move_by_one() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![image("a", 'a', 60_000), image("b", 'b', 60_000), image("c", 'c', 60_000)], fade()));
    make_ready(&mut c);
    c.next(t + 10);
    c.tick(t + 20);
    assert_eq!(c.front_item().unwrap().item.id(), "b");
    c.tick(t + 20 + 600); // transition over
    c.previous(t + 700);
    make_ready(&mut c);
    c.tick(t + 710);
    assert_eq!(c.front_item().unwrap().item.id(), "a");
}

#[test]
fn pausing_stops_the_clock_and_resuming_gives_back_the_time() {
    let mut c = controller();
    let _ = show_first(&mut c, playlist(vec![image("a", 'a', 1000), image("b", 'b', 1000)], fade()));
    make_ready(&mut c);
    assert!(c.toggle_pause(400)); // it has been on screen for 390 ms
    c.tick(20_000);
    assert_eq!(c.front_item().unwrap().item.id(), "a", "paused: it does not move on");
    assert!(!c.toggle_pause(20_000));
    c.tick(20_100);
    assert_eq!(c.front_item().unwrap().item.id(), "a", "the paused time does not count: it still has about 600 ms to go");
    c.tick(20_700);
    assert_eq!(c.front_item().unwrap().item.id(), "b");
}

#[test]
fn a_stream_that_stalls_is_dropped() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![stream("cam"), image("b", 'b', 1000)], fade()));
    make_ready(&mut c);
    let front = c.slots().iter().position(|s| s.item.as_ref().is_some_and(|i| i.is_stream())).unwrap();
    c.slots_mut()[front].buffering = t + 100;
    c.tick(t + 100 + STALL_MS + 100);
    assert_eq!(c.front_item().unwrap().item.id(), "b", "after 12 s of stalling it moves on");
}

#[test]
fn an_empty_playlist_clears_the_screen() {
    let mut c = controller();
    let _ = show_first(&mut c, playlist(vec![image("a", 'a', 1000)], fade()));
    c.update(Vec::new(), false, 5000);
    assert!(c.front_item().is_none());
    assert!(c.tick(5100).contains(&Event::Idle(true)));
}

#[test]
fn a_waiting_stream_is_opened_again_shortly_before_its_turn() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![image("a", 'a', 30_000), stream("s")], fade()));
    let at = c.slots().iter().position(|s| s.item.as_ref().is_some_and(|i| i.is_stream())).expect("the stream waits underneath");
    assert_eq!(c.slots()[at].prepared.len(), 1);
    c.slots_mut()[at].ready = true; // it came up and waits (a stream that never comes up is skipped after 8 s)
    c.tick(t + 10_000); // about 20 s to go: a source opened now would be stale by its turn
    assert_eq!(c.slots()[at].prepared.len(), 1);
    c.tick(t + 22_000); // under 9 s to go: it is opened again, at the live edge
    assert_eq!(c.slots()[at].prepared.len(), 2);
    c.tick(t + 23_000);
    assert_eq!(c.slots()[at].prepared.len(), 2, "only once");
}

#[test]
fn a_waiting_file_is_never_reopened() {
    let mut c = controller();
    let t = show_first(&mut c, playlist(vec![image("a", 'a', 30_000), image("b", 'b', 30_000)], fade()));
    let at = c.slots().iter().position(|s| s.item.is_some() && s.prepared.len() == 1 && s.playing == false).expect("the next picture waits");
    c.tick(t + 25_000);
    assert_eq!(c.slots()[at].prepared.len(), 1);
}
