import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEY_BYTES = 32;

export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 200;

/** Why a new password is unacceptable, or null when it is fine. */
export function passwordProblem(password) {
  if (typeof password !== "string") return "password must be a string";
  if (password.length < MIN_PASSWORD) return `password must have at least ${MIN_PASSWORD} characters`;
  if (password.length > MAX_PASSWORD) return `password must have at most ${MAX_PASSWORD} characters`;
  return null;
}

/** `s1$salt$key` (base64): scrypt with a random salt, so equal passwords never look alike in the database. */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEY_BYTES, PARAMS);
  return `s1$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const [version, salt, key] = String(stored).split("$");
  if (version !== "s1" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64");
  const actual = await scryptAsync(String(password), Buffer.from(salt, "base64"), expected.length || KEY_BYTES, PARAMS);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

let dummy;
/** A hash to compare against when the user does not exist, so a missing user costs the same time as a wrong password. */
export function dummyHash() {
  dummy ??= hashPassword(randomBytes(12).toString("base64"));
  return dummy;
}
