/** The PIN pad's rules: how long a PIN is and how many wrong tries before the pad locks for a while. */
export const PIN_MIN = 4;
export const PIN_MAX = 8;
export const PIN_TRIES = 3;
export const PIN_LOCK_MS = 30_000;

export interface PinGuard {
  failures: number;
  /** ms since epoch until which the pad stays locked; 0 = not locked. */
  lockedUntil: number;
}

export const FRESH_GUARD: PinGuard = { failures: 0, lockedUntil: 0 };

export type PinResult =
  | { kind: "ok"; guard: PinGuard }
  | { kind: "wrong"; guard: PinGuard; triesLeft: number }
  | { kind: "locked"; guard: PinGuard; retryInMs: number };

export const isLocked = (guard: PinGuard, now: number): boolean => guard.lockedUntil > now;

/** Judges one attempt. A locked pad ignores attempts; the lock expires by itself and starts counting again. */
export function attempt(guard: PinGuard, entered: string, pin: string, now: number): PinResult {
  if (isLocked(guard, now)) return { kind: "locked", guard, retryInMs: guard.lockedUntil - now };
  const current = guard.lockedUntil !== 0 ? FRESH_GUARD : guard; // an expired lock starts over
  if (entered === pin) return { kind: "ok", guard: FRESH_GUARD };
  const failures = current.failures + 1;
  if (failures >= PIN_TRIES) return { kind: "locked", guard: { failures: 0, lockedUntil: now + PIN_LOCK_MS }, retryInMs: PIN_LOCK_MS };
  return { kind: "wrong", guard: { failures, lockedUntil: 0 }, triesLeft: PIN_TRIES - failures };
}

/** The pad is allowed to submit a PIN of this length. */
export const pinLengthOk = (value: string): boolean => value.length >= PIN_MIN && value.length <= PIN_MAX;

const KEY = "reelstore:pin-guard";

/** The guard survives a restart, so closing the app does not skip the lock. */
export function loadGuard(): PinGuard {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<PinGuard> | null;
    if (raw && Number.isFinite(raw.failures) && Number.isFinite(raw.lockedUntil)) return { failures: Number(raw.failures), lockedUntil: Number(raw.lockedUntil) };
  } catch {
    // Storage blocked: start fresh.
  }
  return FRESH_GUARD;
}

export function saveGuard(guard: PinGuard): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(guard));
  } catch {
    // Not stored: the lock then only lasts until the app restarts.
  }
}
