import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dummyHash, verifyPassword } from "./passwords.js";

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
 * Login and sessions for the admin panel.
 *
 * A session is a signed, expiring token (`payload.signature`) that names the user and the user's password version.
 * It stays stateless, yet changing a password (which bumps `pwv`) or disabling/deleting the user ends every session
 * of that user at once. Wrong passwords are slowed down per address.
 *
 * @param {object} options
 * @param {string} options.dataDir
 * @param {(id: string) => object | undefined} options.getUser  looks a user up by id
 */
export async function createAuth({ dataDir, getUser, now = Date.now }) {
  const secret = await loadSecret(dataDir);
  const sign = (payload) => createHmac("sha256", secret).update(payload).digest("base64url");
  /** address -> { failures, lockedUntil } */
  const attempts = new Map();

  const issue = (user) => {
    const expiresAt = now() + SESSION_MS;
    const payload = Buffer.from(JSON.stringify({ u: user.id, v: user.pwv, exp: expiresAt })).toString("base64url");
    return { token: `${payload}.${sign(payload)}`, expiresAt };
  };

  return {
    issue,
    /** @param {(username: string) => object | undefined} findUser */
    async login(username, password, address, findUser) {
      const entry = attempts.get(address) ?? { failures: 0, lockedUntil: 0 };
      if (entry.lockedUntil > now()) throw new LoginError(429, "too many attempts, wait a moment", entry.lockedUntil - now());
      const user = typeof username === "string" ? findUser(username) : undefined;
      // The hash is always checked (against a dummy for unknown users), so timing does not reveal which part was wrong.
      const ok = await verifyPassword(typeof password === "string" ? password : "", user?.passHash ?? (await dummyHash()));
      if (!user || user.disabled || !ok) {
        entry.failures++;
        if (entry.failures >= FREE_ATTEMPTS) entry.lockedUntil = now() + Math.min(MAX_LOCK_MS, 1000 * 2 ** (entry.failures - FREE_ATTEMPTS));
        attempts.set(address, entry);
        throw new LoginError(401, "wrong username or password");
      }
      attempts.delete(address);
      return { ...issue(user), user };
    },
    /** The user a valid session belongs to, or null (bad signature, expired, user gone/disabled, password changed since). */
    verify(token) {
      const [payload, signature, extra] = String(token ?? "").split(".");
      if (!payload || !signature || extra !== undefined) return null;
      const expected = sign(payload);
      if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
      try {
        const { u, v, exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
        if (typeof exp !== "number" || exp <= now()) return null;
        const user = getUser(u);
        return user && !user.disabled && user.pwv === v ? user : null;
      } catch {
        return null;
      }
    },
    reset: () => attempts.clear(),
  };
}
