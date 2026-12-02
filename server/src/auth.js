import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const SESSION_MS = 12 * 60 * 60 * 1000;
const FREE_ATTEMPTS = 5;
const MAX_LOCK_MS = 60_000;

/** Compares secrets of any length without leaking where they differ (both sides are hashed first). */
export function sameSecret(a, b) {
  const x = createHash("sha256").update(String(a)).digest();
  const y = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(x, y);
}

/** The signing key lives in the data directory, so sessions survive a server restart. */
async function loadSecret(dir) {
  const file = join(dir, "session.key");
  try {
    return await readFile(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const secret = randomBytes(32);
  await writeFile(file, secret, { mode: 0o600 });
  await chmod(file, 0o600);
  return secret;
}

export class LoginError extends Error {
  constructor(status, message, retryAfterMs = 0) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Username + password login for the admin panel. A successful login returns a signed, expiring session token
 * (stateless: `payload.signature`), accepted wherever the admin token is. Wrong passwords are slowed down per address.
 */
export async function createAuth({ dataDir, user, password, now = Date.now }) {
  const secret = await loadSecret(dataDir);
  const sign = (payload) => createHmac("sha256", secret).update(payload).digest("base64url");
  /** address -> { failures, lockedUntil } */
  const attempts = new Map();

  return {
    user,
    login(username, given, address) {
      const entry = attempts.get(address) ?? { failures: 0, lockedUntil: 0 };
      if (entry.lockedUntil > now()) throw new LoginError(429, "too many attempts, wait a moment", entry.lockedUntil - now());
      // Both checks always run, so timing does not tell which of the two was wrong.
      const okUser = sameSecret(username ?? "", user);
      const okPassword = sameSecret(given ?? "", password);
      if (!okUser || !okPassword) {
        entry.failures++;
        if (entry.failures >= FREE_ATTEMPTS) entry.lockedUntil = now() + Math.min(MAX_LOCK_MS, 1000 * 2 ** (entry.failures - FREE_ATTEMPTS));
        attempts.set(address, entry);
        throw new LoginError(401, "wrong username or password");
      }
      attempts.delete(address);
      const payload = Buffer.from(JSON.stringify({ u: user, exp: now() + SESSION_MS })).toString("base64url");
      return { token: `${payload}.${sign(payload)}`, expiresAt: now() + SESSION_MS };
    },
    /** True for an untampered, unexpired session token. */
    verify(token) {
      const [payload, signature, extra] = String(token ?? "").split(".");
      if (!payload || !signature || extra !== undefined) return false;
      const expected = sign(payload);
      if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return false;
      try {
        const { u, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        return u === user && typeof exp === "number" && exp > now();
      } catch {
        return false;
      }
    },
    /** Forget failed attempts (used by tests and when the password changes). */
    reset: () => attempts.clear(),
  };
}
