//! Checks a server response before the player trusts it; anything unexpected is an error, never a guess.
//! Mirrors `app/src/core/manifest.ts` and `native/.../core/ManifestParser.kt` (the cases in `contract/manifest-cases.json`).
use super::model::*;
use serde_json::{Map, Value};
use std::fmt;

#[derive(Debug, PartialEq, Eq)]
pub struct ManifestError(pub String);

impl fmt::Display for ManifestError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ManifestError {}

type Res<T> = Result<T, ManifestError>;

fn err<T>(msg: String) -> Res<T> {
    Err(ManifestError(msg))
}

const PROTOCOLS: [&str; 6] = ["hls", "http", "rtmp", "rtsp", "srt", "udp"];

fn is_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_http_url(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

fn text<'a>(o: &'a Map<String, Value>, key: &str) -> &'a str {
    o.get(key).and_then(Value::as_str).unwrap_or("")
}

fn number(o: &Map<String, Value>, key: &str) -> Option<f64> {
    o.get(key).and_then(Value::as_f64)
}

fn present<'a>(o: &'a Map<String, Value>, key: &str) -> Option<&'a Value> {
    o.get(key).filter(|v| !v.is_null())
}

fn transition(raw: Option<&Value>, at: &str) -> Res<Transition> {
    let Some(Value::Object(o)) = raw else { return err(format!("{at}: invalid transition")) };
    let kind = text(o, "type");
    let ms = number(o, "durationMs");
    match ms {
        Some(ms) if TRANSITION_TYPES.contains(&kind) && ms >= 0.0 => Ok(Transition::new(kind, ms as u64)),
        _ => err(format!("{at}: invalid transition")),
    }
}

fn optional_transition(o: &Map<String, Value>, at: &str) -> Res<Option<Transition>> {
    present(o, "transition").map(|t| transition(Some(t), &format!("{at}.transition"))).transpose()
}

fn optional_duration(o: &Map<String, Value>, at: &str) -> Res<Option<u64>> {
    let Some(v) = present(o, "durationMs") else { return Ok(None) };
    match v.as_f64() {
        Some(ms) if ms >= 1.0 => Ok(Some(ms as u64)),
        _ => err(format!("{at}: invalid durationMs")),
    }
}

fn stream(o: &Map<String, Value>, at: &str) -> Res<StreamItem> {
    let id = text(o, "id");
    if id.is_empty() {
        return err(format!("{at}: missing id"));
    }
    let Some(name) = o.get("name").and_then(Value::as_str) else { return err(format!("{at}: missing name")) };
    let protocol = text(o, "protocol");
    if !PROTOCOLS.contains(&protocol) {
        return err(format!("{at}: unknown protocol"));
    }
    let via = text(o, "via");
    if via != "direct" && via != "server" {
        return err(format!("{at}: invalid via"));
    }
    let Some(url) = o.get("url").and_then(Value::as_str) else { return err(format!("{at}: missing url")) };
    // Through the server the address is one of ours (a path); direct streams are opened at an http(s) address.
    let fits = if via == "server" { url.starts_with('/') } else { is_http_url(url) };
    if !fits {
        return err(format!("{at}: url does not fit how it is delivered"));
    }
    Ok(StreamItem {
        id: id.to_string(),
        name: name.to_string(),
        protocol: protocol.to_string(),
        via: via.to_string(),
        url: url.to_string(),
        duration_ms: optional_duration(o, at)?,
        transition: optional_transition(o, at)?,
    })
}

fn item(raw: Option<&Value>, at: &str) -> Res<Item> {
    let Some(Value::Object(o)) = raw else { return err(format!("{at}: not an object")) };
    if text(o, "type") == "stream" {
        return Ok(Item::Stream(stream(o, at)?));
    }
    let id = text(o, "id");
    if id.is_empty() {
        return err(format!("{at}: missing id"));
    }
    let kind = text(o, "type");
    if kind != "video" && kind != "image" {
        return err(format!("{at}: unknown type"));
    }
    let url = text(o, "url");
    if !url.starts_with('/') {
        return err(format!("{at}: url must be a server path"));
    }
    let sha = text(o, "sha256");
    if !is_sha256(sha) {
        return err(format!("{at}: invalid sha256"));
    }
    let size = match number(o, "size") {
        Some(s) if s >= 1.0 => s as u64,
        _ => return err(format!("{at}: invalid size")),
    };
    Ok(Item::File(FileItem {
        id: id.to_string(),
        kind: kind.to_string(),
        url: url.to_string(),
        sha256: sha.to_string(),
        size,
        duration_ms: optional_duration(o, at)?,
        transition: optional_transition(o, at)?,
    }))
}

fn priority(raw: Option<&Value>) -> Res<Option<PriorityStream>> {
    let Some(raw) = raw.filter(|v| !v.is_null()) else { return Ok(None) };
    let Value::Object(o) = raw else { return err("priority: not an object".into()) };
    let base = stream(o, "priority")?;
    let interrupt = text(o, "interrupt");
    if interrupt != "now" && interrupt != "after-item" {
        return err("priority: invalid interrupt".into());
    }
    match number(o, "rank") {
        Some(r) if r == r.floor() => Ok(Some(PriorityStream { stream: base, interrupt: interrupt.to_string(), rank: r as i64 })),
        _ => err("priority: invalid rank".into()),
    }
}

pub fn parse_manifest(source: &str) -> Res<Manifest> {
    let root: Value = serde_json::from_str(source).map_err(|_| ManifestError("manifest is not a JSON object".into()))?;
    parse_manifest_value(&root)
}

pub fn parse_manifest_value(root: &Value) -> Res<Manifest> {
    let Value::Object(root) = root else { return err("manifest is not a JSON object".into()) };
    let version = text(root, "version");
    if version.is_empty() {
        return err("missing version".into());
    }
    let orientation = text(root, "orientation");
    if orientation != "landscape" && orientation != "portrait" {
        return err("invalid orientation".into());
    }
    let Some(Value::Array(list)) = root.get("carousels") else { return err("carousels must be an array".into()) };
    let mut carousels = Vec::with_capacity(list.len());
    for (i, c) in list.iter().enumerate() {
        let Value::Object(c) = c else { return err(format!("carousels[{i}]: invalid")) };
        let name = c.get("name").and_then(Value::as_str);
        let items = c.get("items").and_then(Value::as_array);
        if text(c, "id").is_empty() || name.is_none() || items.is_none() {
            return err(format!("carousels[{i}]: invalid"));
        }
        let mut parsed = Vec::new();
        for (j, it) in items.unwrap().iter().enumerate() {
            parsed.push(item(Some(it), &format!("carousels[{i}].items[{j}]"))?);
        }
        carousels.push(Carousel {
            id: text(c, "id").to_string(),
            name: name.unwrap().to_string(),
            transition: transition(c.get("transition"), &format!("carousels[{i}].transition"))?,
            items: parsed,
        });
    }
    Ok(Manifest { version: version.to_string(), orientation: orientation.to_string(), carousels, priority: priority(root.get("priority"))? })
}
