//! Keeps the device's copy of the content up to date, beside the player and never in its way (mirrors `SyncEngine.kt` and
//! `UpdateSocket.kt`): manifest -> download what is missing (size and sha256 checked, a bad file is deleted) -> delete what is
//! no longer used, and only when everything is in place. A WebSocket `update` triggers a sync at once; a timer syncs anyway, so
//! a dead socket only delays an update, it never loses one.
use crate::core::manifest::{parse_manifest, ManifestError};
use crate::core::model::{FileItem, Manifest};
use crate::core::playlist::wanted_items;
use crate::core::urls::{manifest_query, reconnect_delay, resolve_url, retry_delay, socket_url};
use crate::http::{Http, HttpError};
use crate::settings::Settings;
use crate::store::{sha256_of, MediaStore};
use std::collections::HashSet;
use std::fmt;
use std::fs::{self, File};
use std::io;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::Message;

/// Files above this are checked by size only (hashing a very large video on a slow disk takes long).
pub const HASH_LIMIT: u64 = 200 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SyncStatus {
    Idle,
    Syncing,
    Online,
    Offline,
}

/// What went wrong, kept as data so the screen words it (in Spanish) instead of the engine.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SyncIssue {
    /// 401 or 403: the server does not accept the token.
    Auth(u16),
    Http(u16),
    /// No answer at all (DNS, refused, timeout...), with the system's words.
    Network(String),
    BadManifest(String),
    Download { item: String, detail: String },
    Disk(String),
}

impl fmt::Display for SyncIssue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SyncIssue::Auth(c) => write!(f, "token rejected (HTTP {c})"),
            SyncIssue::Http(c) => write!(f, "HTTP {c}"),
            SyncIssue::Network(m) | SyncIssue::BadManifest(m) | SyncIssue::Disk(m) => f.write_str(m),
            SyncIssue::Download { item, detail } => write!(f, "{item}: {detail}"),
        }
    }
}

fn issue_of(e: &HttpError) -> SyncIssue {
    match e {
        HttpError::Status(c) if *c == 401 || *c == 403 => SyncIssue::Auth(*c),
        HttpError::Status(c) => SyncIssue::Http(*c),
        HttpError::Transport(m) => SyncIssue::Network(m.clone()),
        HttpError::Io(e) => SyncIssue::Disk(e.to_string()),
        HttpError::Cancelled => SyncIssue::Network("cancelled".into()),
    }
}

#[derive(Clone, Debug)]
pub struct SyncState {
    pub manifest: Option<Manifest>,
    /// sha256 of the files stored on the device.
    pub ready: HashSet<String>,
    pub status: SyncStatus,
    pub socket_up: bool,
    pub last_sync_at: u64,
    pub last_error: Option<SyncIssue>,
    pub downloaded: usize,
    pub total: usize,
    /// When the next attempt will be (ms since the epoch) after a failure; 0 = none planned.
    pub next_retry_at: u64,
}

impl Default for SyncState {
    fn default() -> Self {
        Self { manifest: None, ready: HashSet::new(), status: SyncStatus::Idle, socket_up: false, last_sync_at: 0, last_error: None, downloaded: 0, total: 0, next_retry_at: 0 }
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

struct Inner {
    state: Mutex<SyncState>,
    settings: Mutex<Settings>,
    store: MediaStore,
    dir: PathBuf,
    /// Called after every change of the state (the screen repaints).
    notify: Box<dyn Fn() + Send + Sync>,
    wake: Mutex<bool>,
    cv: Condvar,
    /// Bumped on every restart: the threads of an older generation stop by themselves.
    generation: AtomicU64,
    key: Mutex<String>,
}

#[derive(Clone)]
pub struct SyncEngine {
    inner: Arc<Inner>,
}

impl Inner {
    fn alive(&self, gen: u64) -> bool {
        self.generation.load(Ordering::SeqCst) == gen
    }
    fn settings(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }
    fn update(&self, f: impl FnOnce(&mut SyncState)) {
        f(&mut self.state.lock().unwrap());
        (self.notify)();
    }
    fn trigger(&self) {
        *self.wake.lock().unwrap() = true;
        self.cv.notify_all();
    }
    /// Sleeps until triggered, `ms` passed (None = until triggered) or this generation ended.
    fn wait(&self, gen: u64, ms: Option<u64>) {
        let deadline = ms.map(|m| Instant::now() + Duration::from_millis(m));
        let mut woken = self.wake.lock().unwrap();
        loop {
            if *woken {
                *woken = false;
                return;
            }
            if !self.alive(gen) {
                return;
            }
            let slice = match deadline {
                Some(d) => match d.checked_duration_since(Instant::now()) {
                    Some(left) if !left.is_zero() => left.min(Duration::from_millis(500)),
                    _ => return,
                },
                None => Duration::from_millis(500),
            };
            woken = self.cv.wait_timeout(woken, slice).unwrap().0;
        }
    }
    fn manifest_file(&self) -> PathBuf {
        self.dir.join("manifest.json")
    }
}

impl SyncEngine {
    /// `dir` holds `manifest.json` and the media folders; `notify` is called whenever the state changes.
    pub fn new(dir: PathBuf, settings: Settings, notify: impl Fn() + Send + Sync + 'static) -> io::Result<Self> {
        fs::create_dir_all(&dir)?;
        let store = MediaStore::open(&dir)?;
        let inner = Arc::new(Inner {
            state: Mutex::new(SyncState::default()),
            settings: Mutex::new(settings),
            store,
            dir,
            notify: Box::new(notify),
            wake: Mutex::new(false),
            cv: Condvar::new(),
            generation: AtomicU64::new(0),
            key: Mutex::new(String::new()),
        });
        let engine = Self { inner };
        engine.load_stored();
        Ok(engine)
    }

    pub fn state(&self) -> SyncState {
        self.inner.state.lock().unwrap().clone()
    }

    pub fn store(&self) -> &MediaStore {
        &self.inner.store
    }

    /// The settings the engine works with now.
    pub fn settings(&self) -> Settings {
        self.inner.settings()
    }

    /// Hands the engine new settings; the loops start over only when what they depend on changed.
    pub fn apply_settings(&self, settings: Settings) {
        *self.inner.settings.lock().unwrap() = settings;
        self.start();
    }

    /// Idempotent: starts the loops, or restarts them when what they depend on changed.
    pub fn start(&self) {
        let inner = &self.inner;
        let key = inner.settings().connection_key();
        {
            let mut current = inner.key.lock().unwrap();
            if *current == key && inner.generation.load(Ordering::SeqCst) > 0 {
                return;
            }
            *current = key;
        }
        let gen = inner.generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.load_stored();
        let a = inner.clone();
        std::thread::Builder::new().name("sync".into()).spawn(move || sync_loop(a, gen)).expect("sync thread");
        if inner.settings().configured() {
            let a = inner.clone();
            std::thread::Builder::new().name("socket".into()).spawn(move || socket_loop(a, gen)).expect("socket thread");
        }
    }

    pub fn stop(&self) {
        self.inner.generation.fetch_add(1, Ordering::SeqCst);
        self.inner.key.lock().unwrap().clear();
        self.inner.cv.notify_all();
    }

    pub fn sync_now(&self) {
        self.inner.trigger();
    }

    /// Called after the person deleted the stored files.
    pub fn content_cleared(&self) {
        let _ = fs::remove_file(self.inner.manifest_file());
        let socket_up = self.state().socket_up;
        self.inner.update(|s| *s = SyncState { socket_up, ..SyncState::default() });
        self.inner.trigger();
    }

    fn load_stored(&self) {
        let ready = self.inner.store.stored();
        // The persisted manifest never carries a priority: a device that boots offline plays its normal content.
        let manifest = fs::read_to_string(self.inner.manifest_file()).ok().and_then(|t| parse_manifest(&t).ok()).map(|mut m| {
            m.priority = None;
            m
        });
        self.inner.update(|s| {
            s.manifest = manifest;
            s.ready = ready;
        });
    }
}

fn sync_loop(inner: Arc<Inner>, gen: u64) {
    let token_source = inner.clone();
    let http = Http::new(Arc::new(move || token_source.settings().token));
    let mut failures = 0u32;
    while inner.alive(gen) {
        let settings = inner.settings();
        if !settings.configured() {
            inner.update(|s| s.status = SyncStatus::Idle);
            inner.wait(gen, None);
            continue;
        }
        let ok = match sync_once(&inner, gen, &http, &settings) {
            Ok(()) => true,
            Err(SyncError::Stopped) => return,
            Err(SyncError::Issue(issue)) => {
                inner.update(|s| {
                    s.status = SyncStatus::Offline;
                    s.last_error = Some(issue);
                });
                false
            }
        };
        failures = if ok { 0 } else { failures + 1 };
        let wait = if ok { settings.poll_seconds * 1000 } else { retry_delay(failures) };
        inner.update(|s| s.next_retry_at = if ok { 0 } else { now_ms() + wait });
        inner.wait(gen, Some(wait));
    }
}

enum SyncError {
    Stopped,
    Issue(SyncIssue),
}

impl From<HttpError> for SyncError {
    fn from(e: HttpError) -> Self {
        match e {
            HttpError::Cancelled => SyncError::Stopped,
            other => SyncError::Issue(issue_of(&other)),
        }
    }
}

impl From<ManifestError> for SyncError {
    fn from(e: ManifestError) -> Self {
        SyncError::Issue(SyncIssue::BadManifest(e.0))
    }
}

impl From<io::Error> for SyncError {
    fn from(e: io::Error) -> Self {
        SyncError::Issue(SyncIssue::Disk(e.to_string()))
    }
}

fn sync_once(inner: &Arc<Inner>, gen: u64, http: &Http, settings: &Settings) -> Result<(), SyncError> {
    inner.update(|s| s.status = SyncStatus::Syncing);
    let base = settings.server_url.clone();
    let url = resolve_url(&base, &format!("/api/v1/manifest?{}", manifest_query(&settings.orientation, &settings.carousel_ids, settings.accept_priority)));
    let text = http.get_text(&url)?;
    let manifest = parse_manifest(&text)?;
    write_atomically(&inner.manifest_file(), &text)?;
    inner.update(|s| {
        s.manifest = Some(manifest.clone());
        s.status = SyncStatus::Online;
        s.last_sync_at = now_ms();
        s.last_error = None;
    });
    let wanted = wanted_items(Some(&manifest));
    let missing: Vec<&FileItem> = {
        let ready = inner.state.lock().unwrap().ready.clone();
        wanted.iter().filter(|f| !ready.contains(&f.sha256)).collect()
    };
    inner.update(|s| {
        s.downloaded = 0;
        s.total = missing.len();
    });
    let mut failure: Option<SyncIssue> = None;
    for item in missing {
        if !inner.alive(gen) {
            return Err(SyncError::Stopped);
        }
        match fetch(inner, gen, http, &base, item) {
            Ok(()) => inner.update(|s| {
                s.ready.insert(item.sha256.clone());
                s.downloaded += 1;
            }),
            Err(SyncError::Stopped) => return Err(SyncError::Stopped),
            Err(SyncError::Issue(issue)) => {
                let issue = SyncIssue::Download { item: item.id.clone(), detail: issue.to_string() };
                inner.update(|s| s.last_error = Some(issue.clone()));
                failure = Some(issue);
            }
        }
    }
    // Only when everything is in place: what the manifest no longer uses goes away.
    match failure {
        None => {
            let keep: HashSet<String> = wanted.iter().map(|f| f.sha256.clone()).collect();
            inner.store.prune(&keep);
            let stored = inner.store.stored();
            inner.update(|s| {
                s.ready = stored;
                s.total = 0;
                s.downloaded = 0;
            });
            Ok(())
        }
        Some(issue) => Err(SyncError::Issue(issue)),
    }
}

fn fetch(inner: &Arc<Inner>, gen: u64, http: &Http, base: &str, item: &FileItem) -> Result<(), SyncError> {
    let temp = inner.store.new_temp();
    let result = (|| {
        http.download(&resolve_url(base, &item.url), &temp, &|| !inner.alive(gen))?;
        let size = fs::metadata(&temp)?.len();
        if size != item.size {
            return Err(SyncError::Issue(SyncIssue::Disk(format!("size mismatch ({size} of {})", item.size))));
        }
        if item.size <= HASH_LIMIT && sha256_of(&mut File::open(&temp)?)? != item.sha256 {
            return Err(SyncError::Issue(SyncIssue::Disk("sha256 mismatch".into())));
        }
        inner.store.commit(&temp, &item.sha256)?;
        Ok(())
    })();
    if temp.exists() {
        let _ = fs::remove_file(&temp); // a failed file is never kept, so it can never be played
    }
    result
}

fn write_atomically(target: &PathBuf, text: &str) -> io::Result<()> {
    let temp = target.with_extension("json.tmp");
    fs::write(&temp, text)?;
    if target.exists() {
        let _ = fs::remove_file(target);
    }
    fs::rename(&temp, target).inspect_err(|_| {
        let _ = fs::remove_file(&temp);
    })
}

// ------------------------------------------------------------------------------------------- WebSocket

fn jitter() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.subsec_nanos() as f64 / 1e9).unwrap_or(0.5)
}

/// `{type:"hello"|"update", version}`: an update, or a hello for a version we do not have, means "fetch the manifest again".
fn needs_sync(message: &str, current: Option<&str>) -> bool {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(message) else { return false };
    match v.get("type").and_then(|t| t.as_str()) {
        Some("update") => true,
        Some("hello") => v.get("version").and_then(|t| t.as_str()) != current,
        _ => false,
    }
}

fn set_read_timeout(stream: &mut MaybeTlsStream<std::net::TcpStream>, timeout: Duration) {
    match stream {
        MaybeTlsStream::Plain(s) => {
            let _ = s.set_read_timeout(Some(timeout));
        }
        MaybeTlsStream::Rustls(s) => {
            let _ = s.get_mut().set_read_timeout(Some(timeout));
        }
        _ => {}
    }
}

/// Reconnects forever with backoff: a dead socket delays an update, it never loses one (the poll timer still runs).
fn socket_loop(inner: Arc<Inner>, gen: u64) {
    let mut attempt = 0u32;
    while inner.alive(gen) {
        let s = inner.settings();
        let url = socket_url(&s.server_url, &s.token, &s.orientation, &s.carousel_ids, s.accept_priority);
        if let Ok((mut ws, _)) = tungstenite::connect(url) {
            set_read_timeout(ws.get_mut(), Duration::from_millis(700));
            attempt = 0;
            inner.update(|st| st.socket_up = true);
            while inner.alive(gen) {
                match ws.read() {
                    Ok(Message::Text(text)) => {
                        let version = inner.state.lock().unwrap().manifest.as_ref().map(|m| m.version.clone());
                        if needs_sync(&text, version.as_deref()) {
                            inner.trigger();
                        }
                    }
                    Ok(Message::Close(_)) => break,
                    Ok(_) => {}
                    // The read timeout only lets us notice that this generation ended.
                    Err(tungstenite::Error::Io(e)) if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
                    Err(_) => break,
                }
            }
            let _ = ws.close(None);
            inner.update(|st| st.socket_up = false);
        }
        let wait = reconnect_delay(attempt, jitter());
        attempt += 1;
        let until = Instant::now() + Duration::from_millis(wait);
        while inner.alive(gen) && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(200));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn socket_messages() {
        assert!(needs_sync(r#"{"type":"update","version":"v2"}"#, Some("v1")));
        assert!(needs_sync(r#"{"type":"hello","version":"v2"}"#, Some("v1")));
        assert!(needs_sync(r#"{"type":"hello","version":"v2"}"#, None));
        assert!(!needs_sync(r#"{"type":"hello","version":"v1"}"#, Some("v1")));
        assert!(!needs_sync("not json", None));
        assert!(!needs_sync(r#"{"type":"other"}"#, None));
    }
}
