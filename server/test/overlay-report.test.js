import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { buildReport, reportCsv, snapshot, sponsorsOfSlide } from "../src/overlay-report.js";

const core = createRequire(import.meta.url)("../src/overlay-core.cjs");

const slide = (id, durationMs, contents = {}) => ({ id, durationMs, contents });
const zone = (id, role, extra = {}) => ({ id, role, x: 0, y: 0, w: 10, h: 10, ...extra });
const sponsorContent = (sponsorId) => ({ type: "sponsor", sponsorId });
const overlay = () => ({
  id: "o1",
  name: "Partido",
  layers: [
    // 10 s on, every 60 s: the logo of ACME in the first slide... one slide here
    { id: "logo", name: "Logo", zones: [zone("img", "image")], slides: [slide("a", 10_000, { img: sponsorContent("acme") })], timing: { mode: "recurring", delayMs: 0, everyMs: 60_000, gapMs: 0 } },
    // two sponsors in turns: 5 s each, no gap
    { id: "turns", name: "Turnos", zones: [zone("img", "image")], slides: [slide("t1", 5000, { img: sponsorContent("acme") }), slide("t2", 5000, { img: sponsorContent("beta") })], timing: { mode: "always", delayMs: 0, everyMs: 0, gapMs: 0 } },
    { id: "spot", name: "Spot", zones: [zone("v", "video")], slides: [slide("s", 8000)], timing: { mode: "manual", delayMs: 0, everyMs: 0, gapMs: 0 } },
  ],
});
const sponsors = [{ id: "acme", name: "ACME" }, { id: "beta", name: "Beta" }];
const live = (o, at, patch = {}) => {
  const l = {};
  for (const layer of o.layers) l[layer.id] = { enabled: true, epoch: at, triggeredAt: null, triggerSlide: 0, ...(patch[layer.id] ?? {}) };
  o.live = { layers: l, scene: null };
  return o;
};

/** The slow, obvious way: look at the screen every 25 ms and add up. */
function naive(o, entries, from, to) {
  const out = { connected: 0, layers: {}, sponsors: {} };
  const sorted = [...entries].sort((a, b) => a.t - b.t);
  for (let t = from; t < to; t += 25) {
    let entry = null;
    for (const e of sorted) if (e.t <= t) entry = e;
    if (!entry || entry.o <= 0) continue;
    out.connected += 25;
    for (const layer of o.layers) {
      const a = entry.l[layer.id];
      if (!a) continue;
      const v = core.layerView(layer, { enabled: a[0] === 1, epoch: a[1], triggeredAt: a[2] === 0 ? null : a[2], triggerSlide: a[3] }, t);
      if (!v.visible) continue;
      out.layers[layer.id] = (out.layers[layer.id] ?? 0) + 25;
      for (const s of sponsorsOfSlide(layer, v.slide)) out.sponsors[s] = (out.sponsors[s] ?? 0) + 25;
    }
  }
  return out;
}

test("the report agrees with looking at the screen every 25 ms (recurring, turns, forced showing, outputs coming and going)", () => {
  const o = overlay();
  const T0 = 1_000_000;
  const entries = [];
  entries.push(snapshot(live(o, T0), 0, T0)); // nobody watching yet
  entries.push(snapshot(o, 1, T0 + 7_000)); // an output connects at 7 s
  live(o, T0 + 7_000);
  o.live.layers.spot = { enabled: true, epoch: T0, triggeredAt: T0 + 20_000, triggerSlide: 0 };
  entries.push(snapshot(o, 1, T0 + 20_000)); // the spot is shown for 8 s
  o.live.layers.logo.enabled = false;
  entries.push(snapshot(o, 2, T0 + 41_000)); // a second output, the logo is switched off
  entries.push(snapshot(o, 0, T0 + 95_000)); // everybody leaves
  const from = T0;
  const to = T0 + 130_000;
  const report = buildReport({ overlay: o, sponsors, entries, from, to });
  const expected = naive(o, entries, from, to);
  const tol = 60;
  assert.ok(Math.abs(report.connectedMs - expected.connected) <= tol, `connected ${report.connectedMs} vs ${expected.connected}`);
  for (const l of report.layers) assert.ok(Math.abs(l.ms - (expected.layers[l.id] ?? 0)) <= tol * 2, `${l.id}: ${l.ms} vs ${expected.layers[l.id] ?? 0}`);
  for (const s of report.sponsors) assert.ok(Math.abs(s.ms - (expected.sponsors[s.id] ?? 0)) <= tol * 2, `${s.id}: ${s.ms} vs ${expected.sponsors[s.id] ?? 0}`);
  assert.ok(report.layers.find((l) => l.id === "spot").ms === 8000, "the 8 s spot counts 8 s");
  assert.equal(report.layers.find((l) => l.id === "spot").showings, 1);
  assert.ok(report.connectedMs > 0 && report.connectedMs < to - from, "time with nobody watching is not counted");
});

test("showings: a layer that is always on is one showing; slides in turns are one showing but two sponsors with their own times", () => {
  const o = live(overlay(), 0);
  const entries = [snapshot(o, 1, 0)];
  const report = buildReport({ overlay: o, sponsors, entries, from: 0, to: 40_000 });
  const turns = report.layers.find((l) => l.id === "turns");
  assert.equal(turns.ms, 40_000);
  assert.equal(turns.showings, 1);
  const acme = report.sponsors.find((s) => s.id === "acme");
  const beta = report.sponsors.find((s) => s.id === "beta");
  assert.equal(beta.ms, 20_000);
  assert.equal(beta.showings, 4, "four separate 5 s appearances");
  // ACME is on in 0-5, 10-15, 20-25, 30-35 (turns) and 0-10 (the recurring logo): the union is 0-15, 20-25, 30-35 = 25 s, never the 30 s a plain sum would give.
  assert.equal(acme.ms, 25_000);
  assert.equal(acme.showings, 3);
});

test("nothing before the first entry, nothing without an output, and a range outside the history is empty", () => {
  const o = live(overlay(), 100_000);
  const entries = [snapshot(o, 0, 100_000), snapshot(o, 1, 200_000)];
  assert.equal(buildReport({ overlay: o, sponsors, entries, from: 0, to: 100_000 }).connectedMs, 0, "before the history");
  assert.equal(buildReport({ overlay: o, sponsors, entries, from: 100_000, to: 200_000 }).layers.every((l) => l.ms === 0), true, "no output connected");
  assert.equal(buildReport({ overlay: o, sponsors, entries: [], from: 0, to: 50_000 }).connectedMs, 0, "no history at all");
});

test("a layer that was deleted, or a sponsor that was, does not break the report", () => {
  const o = live(overlay(), 0);
  const entries = [snapshot(o, 1, 0)];
  o.layers = o.layers.slice(0, 2); // the spot is gone
  const report = buildReport({ overlay: o, sponsors: [{ id: "acme", name: "ACME" }], entries, from: 0, to: 20_000 });
  assert.equal(report.layers.length, 2);
  assert.equal(report.sponsors.find((s) => s.id === "beta").name, "(eliminado)");
});

test("the CSV escapes quotes and commas and neutralises names a spreadsheet would run as a formula", () => {
  const report = { from: 0, to: 1000, connectedMs: 5000, layers: [{ id: "a", name: '=HYPERLINK("x")', ms: 2000, showings: 1 }], sponsors: [{ id: "b", name: "Hola, \"mundo\"", ms: 3000, showings: 2 }] };
  const csv = reportCsv(report, "Mi overlay");
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 4);
  assert.match(lines[1], /,layer,"'=HYPERLINK\(""x""\)",2,1$/);
  assert.match(lines[2], /,sponsor,"Hola, ""mundo""",3,2$/);
  assert.match(lines[3], /,output_connected,,5,$/);
});

test("a long range is counted in full: a logo every 60 s for 20 days is 14 400 showings, not what fits in one timeline call", () => {
  const o = {
    id: "o2",
    name: "Largo",
    layers: [{ id: "logo", name: "Logo", zones: [zone("img", "image")], slides: [slide("a", 10_000, { img: sponsorContent("acme") })], timing: { mode: "recurring", delayMs: 0, everyMs: 60_000, gapMs: 0 } }],
  };
  live(o, 0);
  const DAYS = 20;
  const report = buildReport({ overlay: o, sponsors, entries: [snapshot(o, 1, 0)], from: 0, to: DAYS * 86_400_000 });
  const row = report.layers[0];
  assert.equal(row.showings, DAYS * 1440);
  assert.equal(row.ms, DAYS * 1440 * 10_000);
  assert.equal(report.sponsors[0].ms, row.ms);
});
