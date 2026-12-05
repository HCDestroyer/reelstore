/**
 * The broadcast report: how long and how many times each layer and each sponsor was on screen while an output was connected.
 *
 * Nothing is measured on the screen: every output page *computes* what it shows from the live state (see overlay-core.cjs), so the report
 * replays the history of that state with the same rules. The history holds one entry per change: { t, o, l } = time, how many output pages
 * were connected, and the live state of each layer as [enabled, epoch, triggeredAt, triggerSlide]. An entry holds until the next one.
 * Limit: the layers are taken as they are defined now (editing a layer later changes how its past is counted).
 */
import { createRequire } from "node:module";

const core = createRequire(import.meta.url)("./overlay-core.cjs");

/** The entry the history stores for the overlay as it is now. */
export function snapshot(overlay, outputs, now) {
  const l = {};
  for (const layer of overlay.layers) {
    const st = overlay.live?.layers?.[layer.id];
    if (st) l[layer.id] = [st.enabled ? 1 : 0, st.epoch, st.triggeredAt ?? 0, st.triggerSlide ?? 0];
  }
  return { t: now, o: outputs, l };
}

const stateOf = (a) => ({ enabled: a[0] === 1, epoch: a[1], triggeredAt: a[2] === 0 ? null : a[2], triggerSlide: a[3] });

/** The sponsors a slide of a layer puts on screen (the sponsor's logo in an image zone, from the slide or from the zone's own content). */
export function sponsorsOfSlide(layer, slideIndex) {
  const slide = layer.slides[slideIndex];
  const ids = new Set();
  for (const zone of layer.zones) {
    if (zone.role !== "image") continue;
    const content = slide?.contents?.[zone.id] ?? zone.content;
    if (content?.type === "sponsor") ids.add(content.sponsorId);
  }
  return [...ids];
}

const CHUNK_MS = 30 * 60_000;

const merge = (list) => {
  const out = [];
  for (const w of list.sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && w.start <= last.end) last.end = Math.max(last.end, w.end);
    else out.push({ ...w });
  }
  return out;
};
const sum = (list) => list.reduce((n, w) => n + (w.end - w.start), 0);

/**
 * @param {{ overlay: object, sponsors: {id:string,name:string}[], entries: object[], from: number, to: number }} input
 */
export function buildReport({ overlay, sponsors, entries, from, to }) {
  const sorted = [...entries].sort((a, b) => a.t - b.t);
  const byLayer = new Map(overlay.layers.map((l) => [l.id, []]));
  const bySponsor = new Map();
  let connectedMs = 0;
  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i];
    const a = Math.max(entry.t, from);
    const b = Math.min(sorted[i + 1]?.t ?? to, to);
    if (b <= a || entry.o <= 0) continue;
    connectedMs += b - a;
    for (const layer of overlay.layers) {
      const arr = entry.l[layer.id];
      if (!arr) continue;
      const st = stateOf(arr);
      // In pieces: `core.timeline` stops after a few thousand steps, which a layer that appears every minute reaches in a day or two.
      for (let c = a; c < b; c += CHUNK_MS) {
        for (const w of core.timeline(layer, st, c, Math.min(c + CHUNK_MS, b))) {
          byLayer.get(layer.id).push({ start: w.start, end: w.end });
          for (const sponsorId of sponsorsOfSlide(layer, w.slide)) {
            if (!bySponsor.has(sponsorId)) bySponsor.set(sponsorId, []);
            bySponsor.get(sponsorId).push({ start: w.start, end: w.end });
          }
        }
      }
    }
  }
  const names = new Map(sponsors.map((s) => [s.id, s.name]));
  const row = (id, name, windows) => {
    const m = merge(windows);
    return { id, name, ms: sum(m), showings: m.length };
  };
  return {
    from,
    to,
    connectedMs,
    layers: overlay.layers.map((l) => row(l.id, l.name, byLayer.get(l.id))),
    sponsors: [...bySponsor].map(([id, windows]) => row(id, names.get(id) ?? "(eliminado)", windows)).sort((x, y) => y.ms - x.ms),
  };
}

const cell = (v) => {
  const s = String(v);
  // A name that starts with = + - @ would be read as a formula by a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The report as CSV (one table: kind, name, seconds on screen, showings). */
export function reportCsv(report, overlayName) {
  const lines = [["overlay", "from", "to", "kind", "name", "seconds_on_screen", "showings"].join(",")];
  const iso = (t) => new Date(t).toISOString();
  for (const [kind, rows] of [["layer", report.layers], ["sponsor", report.sponsors]]) {
    for (const r of rows) lines.push([overlayName, iso(report.from), iso(report.to), kind, r.name, Math.round(r.ms / 1000), r.showings].map(cell).join(","));
  }
  lines.push([overlayName, iso(report.from), iso(report.to), "output_connected", "", Math.round(report.connectedMs / 1000), ""].map(cell).join(","));
  return lines.join("\r\n") + "\r\n";
}
