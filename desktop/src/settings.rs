//! What the person configured. Stored as JSON in the user's config folder; every field has a default so an older file keeps
//! working after an update. The connection key says when a change needs the sync loops to start over.
use crate::core::urls::normalize_server_url;
use serde_json::{json, Value};
use std::fs;
use std::io;
use std::path::Path;

#[derive(Clone, Debug, PartialEq)]
pub struct Settings {
    pub server_url: String,
    pub token: String,
    pub orientation: String,
    pub carousel_ids: Vec<String>,
    pub accept_priority: bool,
    pub poll_seconds: u64,
    pub show_controls: bool,
    pub sound: bool,
    pub show_dots: bool,
    pub transition_mode: String,
    pub transition_ms: u64,
    pub image_seconds: u64,
    pub autostart: bool,
    /// Full screen without window frame (a kiosk); off = a normal window, for trying it out.
    pub fullscreen: bool,
    /// libmpv's `hwdec`: `auto-safe` uses the GPU's video decoder when it is safe; `no` decodes on the CPU (always works).
    pub hwdec: String,
    pub pin: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            server_url: String::new(),
            token: String::new(),
            orientation: "landscape".into(),
            carousel_ids: Vec::new(),
            accept_priority: true,
            poll_seconds: 60,
            show_controls: false,
            sound: false,
            show_dots: false,
            transition_mode: "server".into(),
            transition_ms: 600,
            image_seconds: 10,
            autostart: false,
            fullscreen: false,
            hwdec: "auto-safe".into(),
            pin: String::new(),
        }
    }
}

fn text(v: &Value, key: &str, default: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or(default).to_string()
}
fn flag(v: &Value, key: &str, default: bool) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(default)
}
/// Version of the file's meaning (2: full screen is no longer the default).
const SETTINGS_VERSION: u64 = 2;

fn num(v: &Value, key: &str, default: u64, min: u64, max: u64) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(default).clamp(min, max)
}

/// Only values libmpv understands for `hwdec` are kept (letters, digits, `-`, `,`): anything else falls back to the default.
fn hwdec_of(value: &str) -> String {
    let ok = !value.is_empty() && value.len() <= 40 && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == ',');
    if ok { value.to_string() } else { "auto-safe".into() }
}

impl Settings {
    pub fn configured(&self) -> bool {
        !self.server_url.is_empty()
    }

    /// What changes the content or its connection: when this differs, sync and the WebSocket start over.
    pub fn connection_key(&self) -> String {
        let mut ids = self.carousel_ids.clone();
        ids.sort();
        format!("{}|{}|{}|{}|{}", self.server_url, self.token, self.orientation, ids.join(","), self.accept_priority)
    }

    pub fn from_json(source: &str) -> Settings {
        let d = Settings::default();
        let Ok(v) = serde_json::from_str::<Value>(source) else { return d };
        let orientation = text(&v, "orientation", &d.orientation);
        let legacy = v.get("settingsVersion").and_then(Value::as_u64).unwrap_or(0) < SETTINGS_VERSION;
        Settings {
            server_url: normalize_server_url(&text(&v, "serverUrl", "")),
            token: text(&v, "token", "").trim().to_string(),
            orientation: if orientation == "portrait" { orientation } else { "landscape".into() },
            carousel_ids: v.get("carouselIds").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
            accept_priority: flag(&v, "acceptPriority", d.accept_priority),
            poll_seconds: num(&v, "pollSeconds", d.poll_seconds, 10, 3600),
            show_controls: flag(&v, "showControls", d.show_controls),
            sound: flag(&v, "sound", d.sound),
            show_dots: flag(&v, "showDots", d.show_dots),
            transition_mode: text(&v, "transitionMode", &d.transition_mode),
            transition_ms: num(&v, "transitionMs", d.transition_ms, 100, 5000),
            image_seconds: num(&v, "imageSeconds", d.image_seconds, 1, 3600),
            autostart: flag(&v, "autostart", d.autostart),
            // Up to v0.2.2 full screen was the default and got saved with the first change, so a file without `settingsVersion` says "full
            // screen" for people who never chose it: it is read as the new default (a normal window) once; saving writes the version.
            fullscreen: if legacy { d.fullscreen } else { flag(&v, "fullscreen", d.fullscreen) },
            hwdec: hwdec_of(&text(&v, "hwdec", &d.hwdec)),
            pin: text(&v, "pin", "").trim().to_string(),
        }
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(&json!({
            "settingsVersion": SETTINGS_VERSION,
            "serverUrl": self.server_url,
            "token": self.token,
            "orientation": self.orientation,
            "carouselIds": self.carousel_ids,
            "acceptPriority": self.accept_priority,
            "pollSeconds": self.poll_seconds,
            "showControls": self.show_controls,
            "sound": self.sound,
            "showDots": self.show_dots,
            "transitionMode": self.transition_mode,
            "transitionMs": self.transition_ms,
            "imageSeconds": self.image_seconds,
            "autostart": self.autostart,
            "fullscreen": self.fullscreen,
            "hwdec": self.hwdec,
            "pin": self.pin,
        }))
        .unwrap()
    }

    pub fn load(path: &Path) -> Settings {
        fs::read_to_string(path).map(|s| Settings::from_json(&s)).unwrap_or_default()
    }

    /// Never a partial file: written beside it and renamed.
    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let temp = path.with_extension("json.tmp");
        fs::write(&temp, self.to_json())?;
        if path.exists() {
            let _ = fs::remove_file(path);
        }
        fs::rename(&temp, path)
    }
}

/// The PIN lock after wrong tries is kept on disk next to the settings, so restarting the app does not skip it.
pub fn guard_path(settings_path: &Path) -> std::path::PathBuf {
    settings_path.with_file_name("pin_guard.json")
}

pub fn load_guard(path: &Path) -> crate::core::pin::PinGuard {
    let Ok(text) = fs::read_to_string(path) else { return Default::default() };
    let Ok(v) = serde_json::from_str::<Value>(&text) else { return Default::default() };
    crate::core::pin::PinGuard { failures: v.get("failures").and_then(Value::as_u64).unwrap_or(0) as u32, locked_until: v.get("lockedUntil").and_then(Value::as_u64).unwrap_or(0) }
}

pub fn save_guard(path: &Path, guard: &crate::core::pin::PinGuard) {
    let _ = fs::write(path, json!({ "failures": guard.failures, "lockedUntil": guard.locked_until }).to_string());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_defaults() {
        let s = Settings { server_url: "http://h:8080".into(), token: "rs_x".into(), carousel_ids: vec!["b".into(), "a".into()], pin: "1234".into(), ..Settings::default() };
        assert_eq!(Settings::from_json(&s.to_json()), s);
        assert_eq!(Settings::from_json("{}"), Settings::default());
        assert_eq!(Settings::from_json("not json"), Settings::default());
    }

    #[test]
    fn values_are_clamped_and_cleaned() {
        let s = Settings::from_json(r#"{"serverUrl":" host:80800 ","pollSeconds":1,"orientation":"sideways","imageSeconds":99999,"token":"  t  "}"#);
        assert_eq!(s.server_url, "");
        assert_eq!((s.poll_seconds, s.image_seconds, s.token.as_str(), s.orientation.as_str()), (10, 3600, "t", "landscape"));
    }

    #[test]
    fn the_pin_lock_survives_a_restart() {
        let dir = std::env::temp_dir().join(format!("reelstore-guard-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = guard_path(&dir.join("settings.json"));
        assert_eq!(load_guard(&path), Default::default());
        save_guard(&path, &crate::core::pin::PinGuard { failures: 2, locked_until: 123 });
        assert_eq!(load_guard(&path), crate::core::pin::PinGuard { failures: 2, locked_until: 123 });
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn connection_key_ignores_order_and_unrelated_settings() {
        let a = Settings { server_url: "http://h".into(), carousel_ids: vec!["b".into(), "a".into()], ..Settings::default() };
        let b = Settings { carousel_ids: vec!["a".into(), "b".into()], sound: true, ..a.clone() };
        assert_eq!(a.connection_key(), b.connection_key());
        assert_ne!(a.connection_key(), Settings { token: "x".into(), ..a.clone() }.connection_key());
    }

    #[test]
    fn full_screen_saved_by_an_old_version_is_read_as_the_new_default_once() {
        // Written by v0.2.2 or earlier: no version, full screen on because it was the default.
        assert!(!Settings::from_json(r#"{"serverUrl":"http://h:8080","fullscreen":true}"#).fullscreen);
        // Written now: the person's choice counts.
        let on = Settings { fullscreen: true, ..Settings::default() };
        assert!(Settings::from_json(&on.to_json()).fullscreen);
        assert!(!Settings::from_json(&Settings::default().to_json()).fullscreen);
    }
}
