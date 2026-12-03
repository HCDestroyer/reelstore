//! The sync engine against the REAL server (`node server/src/index.js`): downloads checked by hash, a WebSocket push (the poll
//! timer is set to an hour, so only the socket can explain an update), old files removed only after the new ones are in place,
//! a boot with no network, a wrong token, and a corrupt file that must never be stored.
use reelstore::settings::Settings;
use reelstore::sync::{SyncEngine, SyncIssue, SyncState, SyncStatus};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const ADMIN: &str = "admin-secret";
const PLAYER: &str = "player-secret";

struct Server {
    child: Child,
    base: String,
    dir: PathBuf,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}

fn temp_dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("reelstore-desktop-{name}-{}-{}", std::process::id(), free_port()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn start_server() -> Server {
    let port = free_port();
    let dir = temp_dir("server");
    let server_js = format!("{}/../server/src/index.js", env!("CARGO_MANIFEST_DIR"));
    let child = Command::new("node")
        .arg(server_js)
        .env("PORT", port.to_string())
        .env("HOST", "127.0.0.1")
        .env("DATA_DIR", &dir)
        .env("REELSTORE_TOKEN", PLAYER)
        .env("REELSTORE_ADMIN_TOKEN", ADMIN)
        .env("REELSTORE_ADMIN_PASSWORD", "test password")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("node is needed for this test");
    let base = format!("http://127.0.0.1:{port}");
    let started = Instant::now();
    while ureq::get(&format!("{base}/health")).call().is_err() {
        assert!(started.elapsed() < Duration::from_secs(20), "the server did not start");
        std::thread::sleep(Duration::from_millis(100));
    }
    Server { child, base, dir }
}

fn admin_json(method: &str, base: &str, path: &str, body: Value) -> Value {
    ureq::request(method, &format!("{base}/api/admin/{path}")).set("Authorization", &format!("Bearer {ADMIN}")).send_json(body).unwrap().into_json().unwrap()
}

fn upload(base: &str, name: &str, bytes: &[u8]) -> Value {
    ureq::put(&format!("{base}/api/admin/media?name={name}")).set("Authorization", &format!("Bearer {ADMIN}")).send_bytes(bytes).unwrap().into_json().unwrap()
}

fn wait_for(what: &str, timeout_s: u64, mut cond: impl FnMut() -> bool) {
    let started = Instant::now();
    while !cond() {
        assert!(started.elapsed() < Duration::from_secs(timeout_s), "timed out waiting for: {what}");
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn settings(base: &str, token: &str) -> Settings {
    Settings { server_url: base.to_string(), token: token.to_string(), poll_seconds: 3600, ..Settings::default() }
}

fn engine(dir: PathBuf, s: Settings) -> SyncEngine {
    SyncEngine::new(dir, s, || {}).unwrap()
}

fn sha_of(state: &SyncState, id: &str) -> String {
    let m = state.manifest.as_ref().unwrap();
    m.carousels.iter().flat_map(|c| &c.items).find_map(|i| match i {
        reelstore::core::model::Item::File(f) if f.id == id => Some(f.sha256.clone()),
        _ => None,
    }).unwrap()
}

#[test]
fn downloads_checks_pushes_prunes_and_boots_offline() {
    let server = start_server();
    let a = upload(&server.base, "a.png", b"first picture bytes");
    let carousel = admin_json("POST", &server.base, "carousels", json!({ "name": "Sala", "orientation": "any", "items": [{ "mediaId": a["id"] }] }));
    let dir = temp_dir("engine");
    let engine = engine(dir.clone(), settings(&server.base, PLAYER));
    engine.start();

    wait_for("first download", 15, || {
        let s = engine.state();
        s.status == SyncStatus::Online && s.manifest.is_some() && !s.ready.is_empty() && s.total == 0
    });
    let state = engine.state();
    let sha_a = sha_of(&state, a["id"].as_str().unwrap());
    assert!(state.ready.contains(&sha_a));
    assert_eq!(std::fs::read(engine.store().file(&sha_a)).unwrap(), b"first picture bytes");
    assert!(dir.join("manifest.json").exists(), "the manifest is persisted for an offline boot");
    wait_for("socket up", 10, || engine.state().socket_up);

    // Push: the poll timer is an hour away, so only the WebSocket can bring this change.
    let b = upload(&server.base, "b.png", b"second picture bytes!");
    admin_json("PUT", &server.base, &format!("carousels/{}", carousel["id"].as_str().unwrap()), json!({ "name": "Sala", "orientation": "any", "items": [{ "mediaId": b["id"] }] }));
    wait_for("the pushed update", 15, || {
        let s = engine.state();
        s.manifest.as_ref().is_some_and(|m| m.carousels[0].items.len() == 1 && m.carousels[0].items[0].id() == b["id"].as_str().unwrap()) && s.total == 0
    });
    let sha_b = sha_of(&engine.state(), b["id"].as_str().unwrap());
    wait_for("the old file to be removed after the new one is in place", 10, || {
        let ready = engine.state().ready;
        ready.contains(&sha_b) && !ready.contains(&sha_a)
    });
    assert!(!engine.store().file(&sha_a).exists());
    assert!(engine.store().file(&sha_b).exists());

    // Boot with no network: a new engine on the same folder knows what it has before it ever reaches the server.
    engine.stop();
    drop(server);
    let offline = engine_offline(dir);
    let s = offline.state();
    assert!(s.manifest.is_some() && s.ready.contains(&sha_b), "an offline boot has the stored content");
}

fn engine_offline(dir: PathBuf) -> SyncEngine {
    let e = engine(dir, settings("http://127.0.0.1:1", PLAYER));
    e.start();
    e
}

#[test]
fn a_wrong_token_is_reported_as_such() {
    let server = start_server();
    let e = engine(temp_dir("badtoken"), settings(&server.base, "wrong"));
    e.start();
    wait_for("the auth error", 10, || e.state().last_error == Some(SyncIssue::Auth(401)));
    assert_eq!(e.state().status, SyncStatus::Offline);
    assert!(e.state().next_retry_at > 0, "a retry is planned");
    e.stop();
}

/// A server that claims a file is something it is not: the download is rejected and nothing is stored or played.
#[test]
fn a_corrupt_download_is_never_stored() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let claimed = "a".repeat(64); // the manifest says the file has this hash; the bytes below do not
    let manifest = json!({ "version": "v1", "orientation": "landscape", "carousels": [{ "id": "c", "name": "C", "transition": { "type": "fade", "durationMs": 500 },
        "items": [{ "id": "1", "type": "image", "url": "/media/1", "sha256": claimed, "size": 5 }] }] })
    .to_string();
    listener.set_nonblocking(true).unwrap();
    let handle = std::thread::spawn(move || {
        while !flag.load(Ordering::SeqCst) {
            let Ok((mut s, _)) = listener.accept() else { std::thread::sleep(Duration::from_millis(20)); continue };
            let _ = s.set_nonblocking(false);
            let mut buf = [0u8; 2048];
            let n = s.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]).to_string();
            let (kind, body): (&str, Vec<u8>) = if head.starts_with("GET /api/v1/manifest") { ("application/json", manifest.clone().into_bytes()) } else { ("application/octet-stream", b"WRONG".to_vec()) };
            let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
            let _ = s.write_all(&body);
            let _ = TcpStream::shutdown(&s, std::net::Shutdown::Both);
        }
    });
    let e = engine(temp_dir("corrupt"), settings(&format!("http://127.0.0.1:{port}"), PLAYER));
    e.start();
    wait_for("the download to be rejected", 10, || matches!(e.state().last_error, Some(SyncIssue::Download { .. })));
    let s = e.state();
    assert!(s.ready.is_empty() && e.store().stored().is_empty(), "a file that fails the check is never stored");
    assert!(matches!(&s.last_error, Some(SyncIssue::Download { detail, .. }) if detail.contains("sha256")), "{:?}", s.last_error);
    e.stop();
    stop.store(true, Ordering::SeqCst);
    let _ = handle.join();
}

#[test]
fn linking_by_code_gives_the_screen_a_working_token() {
    use reelstore::pair::{PairPhase, Pairing};
    let server = start_server();
    let pairing = Pairing::start(server.base.clone(), "Escritorio de prueba".into(), 200, || {});
    let mut code = String::new();
    wait_for("a code", 10, || match pairing.phase() {
        PairPhase::Waiting { code: c } => {
            code = c;
            true
        }
        _ => false,
    });
    assert_eq!(code.len(), 6);
    // The panel side: a signed-in user types the code.
    let token = admin_json("POST", &server.base, "pairing", json!({ "code": code, "name": "Sala escritorio" }));
    wait_for("the token to arrive", 10, || matches!(pairing.phase(), PairPhase::Linked(_)));
    let PairPhase::Linked(got) = pairing.phase() else { unreachable!() };
    assert_eq!(got, token["token"].as_str().unwrap());
    // ...and it works as a player token.
    let status = ureq::get(&format!("{}/api/v1/manifest?orientation=landscape", server.base)).set("Authorization", &format!("Bearer {got}")).call().unwrap().status();
    assert_eq!(status, 200);
}

#[test]
fn linking_reports_a_server_that_does_not_know_it() {
    use reelstore::pair::{PairPhase, PairProblem, Pairing};
    let port = free_port();
    let listener = TcpListener::bind(("127.0.0.1", port)).unwrap();
    std::thread::spawn(move || {
        for s in listener.incoming().flatten() {
            let mut s = s;
            let mut buf = [0u8; 1024];
            let _ = s.read(&mut buf);
            let _ = s.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        }
    });
    let pairing = Pairing::start(format!("http://127.0.0.1:{port}"), "x".into(), 100, || {});
    wait_for("the problem", 10, || pairing.phase() == PairPhase::Problem(PairProblem::Unsupported));
}
