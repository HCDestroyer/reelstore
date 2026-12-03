package net.reelstore.player.core

/** The PIN pad's rules (mirrors app/src/core/pin.ts): 4 to 8 digits, three wrong tries lock the pad for 30 s. */
const val PIN_MIN = 4
const val PIN_MAX = 8
const val PIN_TRIES = 3
const val PIN_LOCK_MS = 30_000L

data class PinGuard(val failures: Int = 0, /** ms since epoch until which the pad stays locked; 0 = not locked. */ val lockedUntil: Long = 0)

sealed interface PinResult {
    val guard: PinGuard
    data class Ok(override val guard: PinGuard) : PinResult
    data class Wrong(override val guard: PinGuard, val triesLeft: Int) : PinResult
    data class Locked(override val guard: PinGuard, val retryInMs: Long) : PinResult
}

fun isLocked(guard: PinGuard, now: Long): Boolean = guard.lockedUntil > now

/** Judges one attempt. A locked pad ignores attempts; an expired lock starts counting again. */
fun attempt(guard: PinGuard, entered: String, pin: String, now: Long): PinResult {
    if (isLocked(guard, now)) return PinResult.Locked(guard, guard.lockedUntil - now)
    val current = if (guard.lockedUntil != 0L) PinGuard() else guard
    if (entered == pin) return PinResult.Ok(PinGuard())
    val failures = current.failures + 1
    if (failures >= PIN_TRIES) return PinResult.Locked(PinGuard(0, now + PIN_LOCK_MS), PIN_LOCK_MS)
    return PinResult.Wrong(PinGuard(failures, 0), PIN_TRIES - failures)
}

fun pinLengthOk(value: String): Boolean = value.length in PIN_MIN..PIN_MAX
