//! Links this screen to the panel without typing the token (mirrors `PairDialog.kt`): asks the server for a code, shows it and
//! waits until a panel user types it (Pantallas -> Vincular pantalla). The token then arrives here. A code that runs out is
//! replaced by a new one; a network problem is retried until the person cancels.
use crate::core::pairing::{parse_pair_start, parse_pair_status, PairStatus};
use crate::core::urls::resolve_url;
use crate::http::{Http, HttpError};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PairProblem {
    /// 404: an older server without this feature.
    Unsupported,
    /// 429: too many screens waiting.
    TooMany,
    Other(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PairPhase {
    Starting,
    /// The code to type in the panel, as six digits.
    Waiting { code: String },
    /// Done: the token for this screen.
    Linked(String),
    /// The last attempt failed; it is retried by itself.
    Problem(PairProblem),
}

pub struct Pairing {
    phase: Arc<Mutex<PairPhase>>,
    stop: Arc<AtomicBool>,
}

fn problem(e: &HttpError) -> PairProblem {
    match e {
        HttpError::Status(404) => PairProblem::Unsupported,
        HttpError::Status(429) => PairProblem::TooMany,
        other => PairProblem::Other(other.to_string()),
    }
}

fn sleep_unless(stop: &AtomicBool, ms: u64) {
    let mut left = ms;
    while left > 0 && !stop.load(Ordering::SeqCst) {
        let step = left.min(100);
        std::thread::sleep(Duration::from_millis(step));
        left -= step;
    }
}

impl Pairing {
    /// `name` is what this computer is called in the panel; `poll_ms` is how often the server is asked (2000 in the app).
    pub fn start(server_url: String, name: String, poll_ms: u64, notify: impl Fn() + Send + Sync + 'static) -> Self {
        let phase = Arc::new(Mutex::new(PairPhase::Starting));
        let stop = Arc::new(AtomicBool::new(false));
        let (p, s) = (phase.clone(), stop.clone());
        std::thread::Builder::new()
            .name("pairing".into())
            .spawn(move || {
                let http = Http::new(Arc::new(String::new));
                let base = resolve_url(&server_url, "/api/v1/pair");
                let set = |next: PairPhase| {
                    *p.lock().unwrap() = next;
                    notify();
                };
                while !s.load(Ordering::SeqCst) {
                    let started = http.post_json(&base, &json!({ "name": name }).to_string()).map_err(|e| problem(&e)).and_then(|t| parse_pair_start(&t).map_err(|_| PairProblem::Other("invalid response".into())));
                    let start = match started {
                        Ok(start) => start,
                        Err(pr) => {
                            set(PairPhase::Problem(pr));
                            sleep_unless(&s, 4000);
                            continue;
                        }
                    };
                    set(PairPhase::Waiting { code: start.code.clone() });
                    while !s.load(Ordering::SeqCst) {
                        sleep_unless(&s, poll_ms);
                        if s.load(Ordering::SeqCst) {
                            return;
                        }
                        let status = http.get_text_with(&format!("{base}/{}", start.id), &start.secret).map_err(|e| problem(&e)).and_then(|t| parse_pair_status(&t).map_err(|_| PairProblem::Other("invalid response".into())));
                        match status {
                            Ok(PairStatus::Pending) => {}
                            Ok(PairStatus::Expired) => break,
                            Ok(PairStatus::Linked(token)) => {
                                set(PairPhase::Linked(token));
                                return;
                            }
                            Err(pr) => {
                                set(PairPhase::Problem(pr));
                                sleep_unless(&s, 4000);
                                break;
                            }
                        }
                    }
                }
            })
            .expect("pairing thread");
        Self { phase, stop }
    }

    pub fn phase(&self) -> PairPhase {
        self.phase.lock().unwrap().clone()
    }

    pub fn cancel(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

impl Drop for Pairing {
    fn drop(&mut self) {
        self.cancel();
    }
}
