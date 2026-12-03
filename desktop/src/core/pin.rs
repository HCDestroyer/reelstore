//! The PIN pad's rules (mirrors `app/src/core/pin.ts` and `PinGuard.kt`): 4 to 8 digits, three wrong tries lock the pad for 30 s.
pub const PIN_MIN: usize = 4;
pub const PIN_MAX: usize = 8;
pub const PIN_TRIES: u32 = 3;
pub const PIN_LOCK_MS: u64 = 30_000;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PinGuard {
    pub failures: u32,
    /// ms since the epoch until which the pad stays locked; 0 = not locked.
    pub locked_until: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PinResult {
    Ok(PinGuard),
    Wrong { guard: PinGuard, tries_left: u32 },
    Locked { guard: PinGuard, retry_in_ms: u64 },
}

pub fn is_locked(guard: &PinGuard, now: u64) -> bool {
    guard.locked_until > now
}

/// Judges one attempt. A locked pad ignores attempts; an expired lock starts counting again.
pub fn attempt(guard: PinGuard, entered: &str, pin: &str, now: u64) -> PinResult {
    if is_locked(&guard, now) {
        return PinResult::Locked { guard, retry_in_ms: guard.locked_until - now };
    }
    let current = if guard.locked_until != 0 { PinGuard::default() } else { guard };
    if entered == pin {
        return PinResult::Ok(PinGuard::default());
    }
    let failures = current.failures + 1;
    if failures >= PIN_TRIES {
        return PinResult::Locked { guard: PinGuard { failures: 0, locked_until: now + PIN_LOCK_MS }, retry_in_ms: PIN_LOCK_MS };
    }
    PinResult::Wrong { guard: PinGuard { failures, locked_until: 0 }, tries_left: PIN_TRIES - failures }
}

pub fn pin_length_ok(value: &str) -> bool {
    (PIN_MIN..=PIN_MAX).contains(&value.chars().count())
}
