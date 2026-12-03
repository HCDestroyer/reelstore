//! Linking this screen with a code shown here and typed in the panel (mirrors `server/src/pairing.js` and `Pairing.kt`).
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PairStart {
    pub id: String,
    pub secret: String,
    pub code: String,
    pub expires_at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PairStatus {
    Pending,
    Linked(String),
    /// The code ran out, or the server forgot it: ask for a new one.
    Expired,
}

#[derive(Debug, PartialEq, Eq)]
pub struct PairError;

fn object(source: &str) -> Result<serde_json::Map<String, Value>, PairError> {
    match serde_json::from_str::<Value>(source) {
        Ok(Value::Object(o)) => Ok(o),
        _ => Err(PairError),
    }
}

fn s<'a>(o: &'a serde_json::Map<String, Value>, k: &str) -> &'a str {
    o.get(k).and_then(Value::as_str).unwrap_or("")
}

pub fn parse_pair_start(source: &str) -> Result<PairStart, PairError> {
    let o = object(source)?;
    let (id, secret, code) = (s(&o, "id"), s(&o, "secret"), s(&o, "code"));
    if id.is_empty() || secret.is_empty() || code.len() != 6 || !code.bytes().all(|b| b.is_ascii_digit()) {
        return Err(PairError);
    }
    Ok(PairStart { id: id.into(), secret: secret.into(), code: code.into(), expires_at: o.get("expiresAt").and_then(Value::as_u64).unwrap_or(0) })
}

pub fn parse_pair_status(source: &str) -> Result<PairStatus, PairError> {
    let o = object(source)?;
    match s(&o, "status") {
        "pending" => Ok(PairStatus::Pending),
        "linked" => match s(&o, "token") {
            "" => Err(PairError),
            token => Ok(PairStatus::Linked(token.into())),
        },
        "expired" => Ok(PairStatus::Expired),
        _ => Err(PairError),
    }
}

/// `483920` -> `483 920`, the way it is read out and typed.
pub fn format_pair_code(code: &str) -> String {
    if code.len() == 6 {
        format!("{} {}", &code[..3], &code[3..])
    } else {
        code.to_string()
    }
}

/// What the screen calls itself in the panel: the computer's name, without control characters.
pub fn pairing_name(raw: &str) -> String {
    let cleaned: String = raw.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    cleaned.trim().chars().take(60).collect()
}
