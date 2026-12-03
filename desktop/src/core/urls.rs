//! Server address handling and the query strings of the manifest and the WebSocket
//! (mirrors `app/src/core/http.ts`, `playlists.ts` and `native/.../core/Urls.kt`).
use url::Url;

/// Accepts `host:8080`, `http://host:8080/` and similar; returns `http://host:8080` or "" when unusable.
pub fn normalize_server_url(input: &str) -> String {
    let mut value = input.trim().to_string();
    if value.is_empty() {
        return String::new();
    }
    if !has_scheme(&value) {
        value = format!("http://{value}");
    }
    let Ok(url) = Url::parse(&value) else { return String::new() };
    if url.scheme() != "http" && url.scheme() != "https" {
        return String::new();
    }
    let Some(host) = url.host_str().filter(|h| !h.is_empty()) else { return String::new() };
    if host.chars().any(char::is_whitespace) {
        return String::new();
    }
    let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
    format!("{}://{}{}{}", url.scheme(), host, port, url.path().trim_end_matches('/'))
}

fn has_scheme(value: &str) -> bool {
    let Some(at) = value.find("://") else { return false };
    let scheme = &value[..at];
    let mut chars = scheme.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic()) && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
}

pub fn is_valid_server_url(input: &str) -> bool {
    !normalize_server_url(input).is_empty()
}

pub fn resolve_url(base: &str, path: &str) -> String {
    let base = base.trim_end_matches('/');
    if path.starts_with('/') {
        format!("{base}{path}")
    } else {
        format!("{base}/{path}")
    }
}

/// Like `URLEncoder` with spaces as `%20`: letters, digits and `.-_*` stay, everything else is percent-encoded.
pub fn encode(value: &str) -> String {
    let mut out = String::new();
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || b".-_*".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A player (libmpv) opens streams without our headers on segment requests, so the token travels in the query.
pub fn with_token(url: &str, token: &str) -> String {
    if token.is_empty() {
        return url.to_string();
    }
    format!("{url}{}token={}", if url.contains('?') { "&" } else { "?" }, encode(token))
}

/// Query string for the manifest and the WebSocket: the format, what the app understands, and the chosen playlists.
pub fn manifest_query(orientation: &str, carousel_ids: &[String], accept_priority: bool) -> String {
    let mut parts = vec![format!("orientation={}", encode(orientation)), format!("caps={}", encode(if accept_priority { "stream,priority" } else { "stream" }))];
    if !carousel_ids.is_empty() {
        let mut ids: Vec<&str> = carousel_ids.iter().map(String::as_str).collect();
        ids.sort_unstable();
        parts.push(format!("carousels={}", encode(&ids.join(","))));
    }
    parts.join("&")
}

pub fn socket_url(server_url: &str, token: &str, orientation: &str, carousel_ids: &[String], accept_priority: bool) -> String {
    let base = resolve_url(server_url, "/ws");
    let base = match base.strip_prefix("http") {
        Some(rest) => format!("ws{rest}"),
        None => base,
    };
    let query = manifest_query(orientation, carousel_ids, accept_priority);
    let token = if token.is_empty() { String::new() } else { format!("&token={}", encode(token)) };
    format!("{base}?{query}{token}")
}

/// Reconnect delay: 1 s, 2 s, 4 s ... capped at 30 s, with up to 25 % random spread so players do not reconnect in step.
pub fn reconnect_delay(attempt: u32, random: f64) -> u64 {
    let base = (1000.0 * 2f64.powi(attempt.min(20) as i32)).min(30_000.0);
    (base * (1.0 + random * 0.25)).round() as u64
}

/// Sync retry after a failure: 5 s, 10 s, 20 s ... capped at 60 s.
pub fn retry_delay(failures: u32) -> u64 {
    (5_000u64 << (failures.max(1) - 1).min(10)).min(60_000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize() {
        assert_eq!(normalize_server_url(" host:8080/ "), "http://host:8080");
        assert_eq!(normalize_server_url("https://a.b/"), "https://a.b");
        assert_eq!(normalize_server_url("ftp://a"), "");
        assert_eq!(normalize_server_url("192.168.1.10:80800"), "");
        assert_eq!(normalize_server_url("http://exa mple.com"), "");
        assert_eq!(normalize_server_url("h:65535"), "http://h:65535");
        assert_eq!(normalize_server_url(""), "");
    }

    #[test]
    fn queries() {
        let ids = vec!["b".to_string(), "a".to_string()];
        assert_eq!(manifest_query("landscape", &ids, true), "orientation=landscape&caps=stream%2Cpriority&carousels=a%2Cb");
        assert_eq!(manifest_query("portrait", &[], false), "orientation=portrait&caps=stream");
        assert_eq!(socket_url("http://h:1", "rs_1", "landscape", &[], false), "ws://h:1/ws?orientation=landscape&caps=stream&token=rs_1");
        assert_eq!(socket_url("https://h", "", "landscape", &[], false), "wss://h/ws?orientation=landscape&caps=stream");
        assert_eq!(with_token("http://h/x", "t k"), "http://h/x?token=t%20k");
        assert_eq!(with_token("http://h/x?a=1", "t"), "http://h/x?a=1&token=t");
        assert_eq!(with_token("http://h/x", ""), "http://h/x");
    }

    #[test]
    fn backoff() {
        assert_eq!(reconnect_delay(0, 0.0), 1000);
        assert_eq!(reconnect_delay(2, 0.0), 4000);
        assert_eq!(reconnect_delay(20, 0.0), 30000);
        assert_eq!(retry_delay(1), 5000);
        assert_eq!(retry_delay(3), 20000);
        assert_eq!(retry_delay(30), 60000);
    }
}
