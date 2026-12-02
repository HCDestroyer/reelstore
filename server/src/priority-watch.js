import { viaOf } from "./model.js";

/**
 * Keeps track of which priority sources are really live, for streams whose priority only applies "when live".
 *
 * It only works while somebody needs the answer (a screen is connected, or asked for its manifest recently), so an idle
 * server never probes cameras. A source counts as live after one good check and stops counting after `failuresToDrop`
 * bad ones in a row, so a hiccup does not make every screen flip back and forth. A source that is currently being converted
 * for a screen is live by definition and is not probed again (many sources accept only one reader).
 *
 * @param {object} options
 * @param {{ streams: object[] }} options.db
 * @param {{ status: (id: string) => { running: boolean, error: string | null } }} options.live
 * @param {(stream: object) => Promise<{ ok: boolean, error?: string }>} options.probe
 * @param {() => void} options.onChange called when some source went live or stopped being live
 * @param {() => boolean} options.hasDemand true while screens are connected
 */
export function createPriorityWatcher({ db, live, probe, onChange = () => {}, hasDemand = () => false, intervalMs = 15_000, failuresToDrop = 2, now = Date.now }) {
  /** streamId -> { live, fails, checkedAt, error } */
  const state = new Map();
  let demandUntil = 0;
  let running = false;

  const watched = () => db.streams.filter((s) => s.priority?.enabled && s.priority.mode === "live");

  async function check(stream) {
    const converting = viaOf(stream) === "server" ? live.status(stream.id) : null;
    const result = converting?.running && !converting.error ? { ok: true } : await probe(stream);
    const before = state.get(stream.id) ?? { live: false, fails: 0 };
    let after;
    if (result.ok) after = { live: true, fails: 0, checkedAt: now(), error: null };
    else {
      const fails = before.fails + 1;
      after = { live: before.live && fails < failuresToDrop, fails, checkedAt: now(), error: result.error ?? "no answer" };
    }
    state.set(stream.id, after);
    return before.live !== after.live;
  }

  async function tick() {
    if (running) return;
    if (!hasDemand() && now() >= demandUntil) return;
    running = true;
    try {
      let changed = false;
      for (const stream of watched()) {
        const last = state.get(stream.id)?.checkedAt ?? 0;
        // Requests also trigger checks: they only run when the last one is older than the interval.
        if (now() - last < intervalMs * 0.9) continue;
        try {
          changed = (await check(stream)) || changed;
        } catch {
          // A failing check is just "not live"; it must never stop the watcher.
        }
      }
      if (changed) onChange();
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();

  return {
    isLive: (id) => state.get(id)?.live === true,
    state: (id) => state.get(id) ?? null,
    /** A screen just asked about its priority: keep checking for a while even without a WebSocket. */
    markDemand() {
      demandUntil = now() + 90_000;
    },
    /** Check soon (a screen connected, or a stream was edited). */
    kick: () => void tick(),
    /** Forget what was known (the stream was edited or deleted). */
    forget: (id) => state.delete(id),
    tick,
    close: () => clearInterval(timer),
  };
}
