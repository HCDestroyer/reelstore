//! Behaviour tests equal to `CoreTest.kt` / `DraftPinTest.kt` / `PairingTest.kt`.
use reelstore::core::manifest::parse_manifest;
use reelstore::core::model::*;
use reelstore::core::pairing::*;
use reelstore::core::pin::*;
use reelstore::core::playlist::*;
use reelstore::core::priority::*;
use std::collections::HashSet;

const H1: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const H2: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

fn file(id: &str, sha: &str, kind: &str, ms: Option<u64>) -> Item {
    Item::File(FileItem { id: id.into(), kind: kind.into(), url: format!("/media/{id}"), sha256: sha.into(), size: 10, duration_ms: ms, transition: None })
}

fn stream(id: &str) -> StreamItem {
    StreamItem { id: id.into(), name: id.into(), protocol: "hls".into(), via: "direct".into(), url: format!("http://x/{id}.m3u8"), duration_ms: None, transition: None }
}

fn manifest(items: Vec<Item>, priority: Option<PriorityStream>) -> Manifest {
    Manifest { version: "v1".into(), orientation: "landscape".into(), carousels: vec![Carousel { id: "c1".into(), name: "C".into(), transition: Transition::new("fade", 500), items }], priority }
}

fn opts() -> PlaylistOptions {
    PlaylistOptions { transition_mode: "server".into(), forced_transition_ms: 600, image_ms: 8000, ready: None }
}

#[test]
fn parses_files_streams_and_priority() {
    let text = format!(
        r#"{{"version":"v","orientation":"landscape","carousels":[{{"id":"c","name":"N","transition":{{"type":"fade","durationMs":500}},"items":[
        {{"id":"m","type":"image","url":"/media/m.png","sha256":"{H1}","size":5,"durationMs":3000}},
        {{"id":"s","type":"stream","name":"Cam","protocol":"hls","via":"direct","url":"https://h/a.m3u8"}}]}}],
        "priority":{{"id":"p","name":"P","protocol":"rtmp","via":"server","url":"/live/p/index.m3u8","interrupt":"now","rank":3}}}}"#
    );
    let m = parse_manifest(&text).unwrap();
    assert_eq!(m.carousels[0].items.len(), 2);
    assert!(matches!(m.carousels[0].items[1], Item::Stream(_)));
    let p = m.priority.unwrap();
    assert_eq!((p.rank, p.interrupt.as_str()), (3, "now"));
    assert!(parse_manifest(&text.replace(H1, "xyz")).is_err());
    assert!(parse_manifest(&text.replace("/media/m.png", "http://evil/m.png")).is_err());
    assert!(parse_manifest(&text.replace("https://h/a.m3u8", "file:///etc/passwd")).is_err());
    assert!(parse_manifest(&text.replace("\"hls\"", "\"gopher\"")).is_err());
}

#[test]
fn defaults_and_skips_not_ready() {
    let m = manifest(vec![file("1", H1, "image", None), file("2", H2, "image", Some(2000)), Item::Stream(stream("s"))], None);
    let all = build_playlist(Some(&m), &opts());
    assert_eq!(all.len(), 3);
    assert_eq!((all[0].duration_ms, all[1].duration_ms), (8000, 2000));
    assert_eq!(all[0].transition.kind, "fade");
    let some = build_playlist(Some(&m), &PlaylistOptions { ready: Some(HashSet::from([H2.to_string()])), ..opts() });
    assert_eq!(some.iter().map(|p| p.item.id().to_string()).collect::<Vec<_>>(), vec!["2", "s"]);
}

#[test]
fn relocate_keeps_the_place() {
    let a = build_playlist(Some(&manifest(vec![file("1", H1, "image", None), file("2", H2, "image", None)], None)), &opts());
    let b = build_playlist(Some(&manifest(vec![file("0", &"c".repeat(64), "image", None), file("1", H1, "image", None), file("2", H2, "image", None)], None)), &opts());
    assert_eq!(b[relocate(&b, Some(&a[1]), 1)].content_key(), H2);
    assert_eq!(relocate(&[], Some(&a[0]), 5), 0);
    assert_eq!(relocate(&a[..2], None, 9), 1);
}

#[test]
fn index_after_is_next_or_same_position() {
    let a = build_playlist(Some(&manifest(vec![file("1", H1, "image", None), file("2", H2, "image", None)], None)), &opts());
    assert_eq!(index_after(&a, &a[0], 0), 1);
    assert_eq!(index_after(&a, &a[1], 1), 0);
    // Gone altogether (another media, another slot): the item that took its place plays next.
    let mut gone = a[0].clone();
    gone.key = "gone".into();
    gone.item = file("9", &"9".repeat(64), "image", None);
    assert_eq!(index_after(&a, &gone, 0), 0);
    // Moved (an item was inserted before it, so its slot key changed): continue after the SAME media, not with it again.
    let inserted = build_playlist(Some(&manifest(vec![file("0", &"c".repeat(64), "image", None), file("1", H1, "image", None), file("2", H2, "image", None)], None)), &opts());
    assert_eq!(index_after(&inserted, &a[0], 0), 2, "after '1' (now at 1) comes '2', not '1' again");
}

#[test]
fn wanted_deduplicates_and_ignores_streams() {
    let m = manifest(vec![file("1", H1, "image", None), file("2", H1, "image", None), Item::Stream(stream("s")), file("3", H2, "image", None)], None);
    assert_eq!(wanted_items(Some(&m)).iter().map(|f| f.sha256.clone()).collect::<Vec<_>>(), vec![H1.to_string(), H2.to_string()]);
}

#[test]
fn pick_playable_skips_dead_but_falls_back() {
    let l = build_playlist(Some(&manifest(vec![Item::Stream(stream("a")), Item::Stream(stream("b")), file("c", H1, "image", None)], None)), &opts());
    let dead = |p: &PlayItem| p.content_key() == "stream:a";
    assert_eq!(pick_playable(&l, 0, |_| true, dead), Some(1));
    assert_eq!(pick_playable(&l[..1], 0, |_| true, dead), Some(0));
    assert_eq!(pick_playable(&l, 0, |_| false, |_| false), None);
    assert_eq!(pick_playable(&l, 2, |_| true, |_| false), Some(2));
}

#[test]
fn priority_rules() {
    let p = PriorityStream { stream: stream("p"), interrupt: "now".into(), rank: 5 };
    let m = manifest(vec![file("1", H1, "image", None)], Some(p.clone()));
    assert!(active_priority(Some(&m), 1000, 500).is_none());
    assert_eq!(active_priority(Some(&m), 1000, 1000), Some(&p));
    assert!(active_priority(Some(&manifest(vec![], None)), 0, 0).is_none());
    let later = PriorityStream { interrupt: "after-item".into(), ..p.clone() };
    assert!(takeover_change(None, Some(&p)));
    assert!(!takeover_change(None, Some(&later)));
    assert!(takeover_change(Some(&p), None));
    assert!(!takeover_change(Some(&p), Some(&p)));
    let normal = build_playlist(Some(&m), &opts());
    let item = priority_play_item(&p, "server", 600);
    assert_eq!(effective_playlist(normal.clone(), Some(item.clone())), vec![item]);
    assert_eq!(effective_playlist(normal.clone(), None), normal);
}

#[test]
fn pin_three_tries_then_thirty_seconds() {
    let g = PinGuard::default();
    let PinResult::Wrong { guard: g, tries_left } = attempt(g, "0000", "1234", 1000) else { panic!() };
    assert_eq!(tries_left, 2);
    let PinResult::Wrong { guard: g, tries_left } = attempt(g, "0000", "1234", 1100) else { panic!() };
    assert_eq!(tries_left, 1);
    let PinResult::Locked { guard: g, retry_in_ms } = attempt(g, "0000", "1234", 1200) else { panic!() };
    assert_eq!(retry_in_ms, PIN_LOCK_MS);
    // Even the right PIN is ignored while locked, and works again once the lock has expired.
    assert!(matches!(attempt(g, "1234", "1234", 1300), PinResult::Locked { .. }));
    assert!(matches!(attempt(g, "1234", "1234", 1200 + PIN_LOCK_MS), PinResult::Ok(_)));
    assert!(pin_length_ok("1234") && pin_length_ok("12345678") && !pin_length_ok("123") && !pin_length_ok("123456789"));
}

#[test]
fn pairing_responses() {
    let s = parse_pair_start(r#"{"id":"abc","secret":"s3cret","code":"483920","expiresAt":1700000000000}"#).unwrap();
    assert_eq!((s.id.as_str(), s.code.as_str(), s.expires_at), ("abc", "483920", 1700000000000));
    assert!(parse_pair_start("nope").is_err());
    assert!(parse_pair_start(r#"{"id":"a","secret":"s","code":"12345"}"#).is_err());
    assert!(parse_pair_start(r#"{"id":"","secret":"s","code":"123456"}"#).is_err());
    assert_eq!(parse_pair_status(r#"{"status":"pending"}"#).unwrap(), PairStatus::Pending);
    assert_eq!(parse_pair_status(r#"{"status":"linked","token":"rs_x"}"#).unwrap(), PairStatus::Linked("rs_x".into()));
    assert_eq!(parse_pair_status(r#"{"status":"expired"}"#).unwrap(), PairStatus::Expired);
    assert!(parse_pair_status(r#"{"status":"linked"}"#).is_err());
    assert_eq!(format_pair_code("483920"), "483 920");
    assert_eq!(pairing_name("A\nB"), "A B");
    assert_eq!(pairing_name(&"x".repeat(100)).len(), 60);
}
