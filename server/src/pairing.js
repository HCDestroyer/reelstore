import { randomBytes, randomInt } from "node:crypto";
import { sameSecret } from "./auth.js";

/**
 * Linking a screen without typing its token. The screen asks for a short code (`start`), shows it and waits with a
 * secret only it knows (`status`). Somebody signed in to the panel types the code (`claim`), which makes the screen's
 * token; the screen collects it once and the pairing disappears.
 *
 * What keeps this safe: the code alone gives a screen nothing (only a panel user can use it), the token travels only to
 * the holder of the secret, codes expire in minutes, the number of waiting screens is capped (per address too), and
 * wrong codes are throttled per panel user, so guessing 6 digits is not practical.
 */
export function createPairing({ ttlMs = 10 * 60_000, maxPending = 50, maxPerAddress = 5, failuresBeforeLock = 8, lockMs = 60_000, now = Date.now } = {}) {
  /** id -> { id, secret, code, name, address, createdAt, expiresAt, token } */
  const pending = new Map();
  /** user id -> { fails, until } */
  const failures = new Map();

  const sweep = () => {
    const t = now();
    for (const [id, p] of pending) if (p.expiresAt <= t) pending.delete(id);
  };
  const normalize = (code) => String(code ?? "").replace(/\D/g, "");
  const cleanName = (name) => (typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 60) : "");

  return {
    /** A screen asks for a code. Returns what the screen needs, or null when there are too many waiting. */
    start({ name, address }) {
      sweep();
      if (pending.size >= maxPending) return null;
      if ([...pending.values()].filter((p) => p.address === address).length >= maxPerAddress) return null;
      let code;
      do code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      while ([...pending.values()].some((p) => p.code === code));
      const entry = { id: randomBytes(9).toString("base64url"), secret: randomBytes(18).toString("base64url"), code, name: cleanName(name), address, createdAt: now(), expiresAt: now() + ttlMs, token: null };
      pending.set(entry.id, entry);
      return { id: entry.id, secret: entry.secret, code, expiresAt: entry.expiresAt };
    },

    /** The screen polls. `linked` carries the token exactly once. */
    status(id, secret) {
      sweep();
      const p = pending.get(id);
      if (!p || !sameSecret(String(secret ?? ""), p.secret)) return { status: "expired" };
      if (!p.token) return { status: "pending", expiresAt: p.expiresAt };
      pending.delete(id);
      return { status: "linked", token: p.token };
    },

    /** Seconds a user must wait after too many wrong codes, 0 when free. */
    locked(userId) {
      const f = failures.get(userId);
      return f && f.until > now() ? Math.ceil((f.until - now()) / 1000) : 0;
    },

    /** Looks a code up for a panel user; counts a miss against them. */
    find(userId, code) {
      sweep();
      const wanted = normalize(code);
      const entry = wanted.length === 6 ? [...pending.values()].find((p) => p.code === wanted && !p.token) : undefined;
      if (entry) {
        failures.delete(userId);
        return entry;
      }
      const f = failures.get(userId) ?? { fails: 0, until: 0 };
      f.fails += 1;
      if (f.fails >= failuresBeforeLock) {
        f.fails = 0;
        f.until = now() + lockMs;
      }
      failures.set(userId, f);
      return null;
    },

    /** Hands the new token to the waiting screen. */
    complete(entry, token) {
      entry.token = token;
    },

    get size() {
      sweep();
      return pending.size;
    },
  };
}
