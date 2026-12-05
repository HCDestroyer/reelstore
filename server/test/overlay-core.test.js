import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const core = createRequire(import.meta.url)("../src/overlay-core.cjs");

const slide = (id, durationMs) => ({ id, durationMs, contents: {} });
const layer = (mode, slides, extra = {}) => ({ id: "L", zones: [], slides, timing: { mode, delayMs: 0, everyMs: 60_000, gapMs: 0, ...extra } });
const state = (extra = {}) => ({ enabled: true, epoch: 1_000_000, triggeredAt: null, triggerSlide: 0, ...extra });
const view = (l, st, now) => core.layerView(l, st, now);

test("always: a single slide is always there, several take turns without a gap", () => {
  const one = layer("always", [slide("a", 5000)]);
  assert.equal(view(one, state(), 1_000_000 + 123_456).visible, true);
  const two = layer("always", [slide("a", 4000), slide("b", 6000)]);
  const st = state();
  assert.equal(view(two, st, st.epoch + 3999).slide, 0);
  assert.equal(view(two, st, st.epoch + 4000).slide, 1);
  assert.equal(view(two, st, st.epoch + 10_000).slide, 0, "back to the first after a full round");
});

test("cycle: each slide for its time, then the gap, then the next", () => {
  const l = layer("cycle", [slide("a", 3000), slide("b", 2000)], { gapMs: 1000 });
  const st = state();
  const at = (ms) => view(l, st, st.epoch + ms);
  assert.equal(at(0).slide, 0);
  assert.equal(at(2999).visible, true);
  assert.equal(at(3000).visible, false, "the gap");
  assert.equal(at(3999).visible, false);
  assert.equal(at(4000).slide, 1);
  assert.equal(at(6000).visible, false);
  assert.equal(at(7000).slide, 0, "the round starts again (3+1+2+1 = 7 s)");
});

test("recurring: W seconds every P, taking the slides in turn, after the delay", () => {
  const l = layer("recurring", [slide("a", 10_000), slide("b", 5000)], { everyMs: 60_000, delayMs: 20_000 });
  const st = state();
  const at = (ms) => view(l, st, st.epoch + ms);
  assert.equal(at(19_999).visible, false, "still in the delay");
  assert.deepEqual([at(20_000).visible, at(20_000).slide], [true, 0]);
  assert.equal(at(29_999).visible, true);
  assert.equal(at(30_000).visible, false);
  assert.deepEqual([at(80_000).visible, at(80_000).slide], [true, 1], "the second period shows the second slide");
  assert.equal(at(85_000).visible, false);
  assert.equal(at(140_000).slide, 0, "and then the first again");
  // A slide longer than the period is cut at the period.
  const long = layer("recurring", [slide("a", 90_000)], { everyMs: 60_000 });
  assert.equal(view(long, st, st.epoch + 59_999).visible, true);
  assert.equal(view(long, st, st.epoch + 60_000).visible, true, "the next period starts at once");
});

test("manual: hidden until it is shown, then plays its slides once; a last slide of 0 stays until hidden", () => {
  const l = layer("manual", [slide("a", 5000), slide("b", 0)]);
  const st = state();
  assert.equal(view(l, st, st.epoch + 1).visible, false);
  st.triggeredAt = st.epoch + 1000;
  const at = (ms) => view(l, st, st.epoch + 1000 + ms);
  assert.deepEqual([at(0).visible, at(0).slide, at(0).forced], [true, 0, true]);
  assert.equal(at(4999).slide, 0);
  assert.deepEqual([at(5000).slide, at(5000).until], [1, null]);
  assert.equal(at(3_600_000).visible, true, "indefinite");
});

test("a disabled layer shows nothing, whatever the schedule says", () => {
  const l = layer("always", [slide("a", 1000)]);
  assert.equal(view(l, state({ enabled: false }), 5_000_000).visible, false);
});

test("a forced showing takes over a scheduled layer and gives it back afterwards", () => {
  const l = layer("recurring", [slide("a", 5000)], { everyMs: 60_000, delayMs: 30_000 });
  const st = state({ triggeredAt: 1_000_000 + 10_000 });
  const at = (ms) => view(l, st, 1_000_000 + ms);
  assert.equal(at(9000).visible, false);
  assert.equal(at(10_000).forced, true);
  assert.equal(at(14_999).forced, true);
  assert.equal(at(15_000).visible, false, "its own schedule has not started yet");
  assert.equal(at(30_000).forced, false);
  assert.equal(at(30_000).visible, true);
});

/** The timeline must agree with asking `layerView` at every instant: that is the property that matters. */
function sampleAgrees(l, st, from, to, step = 50) {
  const windows = core.timeline(l, st, from, to);
  for (let now = from; now < to; now += step) {
    const v = core.layerView(l, st, now);
    const w = windows.find((x) => now >= x.start && now < x.end);
    assert.equal(!!w, v.visible, `visible at +${now - from} ms`);
    if (w) {
      assert.equal(w.slide, v.slide, `slide at +${now - from} ms`);
      assert.equal(w.forced, v.forced, `forced at +${now - from} ms`);
    }
  }
  return windows;
}

test("the timeline agrees with layerView at every instant, in every mode", () => {
  const st = state();
  const from = st.epoch + 7_321;
  const cases = [
    layer("always", [slide("a", 4000), slide("b", 6500), slide("c", 1000)]),
    layer("cycle", [slide("a", 3000), slide("b", 2000)], { gapMs: 1500 }),
    layer("cycle", [slide("a", 3000)], { gapMs: 0 }),
    layer("recurring", [slide("a", 10_000), slide("b", 5000)], { everyMs: 30_000, delayMs: 7000 }),
    layer("recurring", [slide("a", 40_000)], { everyMs: 30_000 }),
    layer("manual", [slide("a", 5000), slide("b", 3000)]),
  ];
  for (const l of cases) {
    sampleAgrees(l, st, from, from + 200_000);
    // The same with a person's "show now" in the middle of it.
    sampleAgrees(l, { ...st, triggeredAt: from + 20_000, triggerSlide: 0 }, from, from + 200_000);
  }
});

test("nextChange is the first instant at which the view differs", () => {
  const st = state();
  const l = layer("recurring", [slide("a", 10_000)], { everyMs: 60_000, delayMs: 5000 });
  let now = st.epoch;
  for (let i = 0; i < 6; i++) {
    const next = core.nextChange(l, st, now);
    assert.ok(next > now);
    const before = view(l, st, next - 1);
    const after = view(l, st, next);
    assert.notDeepEqual([before.visible, before.slide], [after.visible, after.slide]);
    now = next;
  }
  assert.equal(core.nextChange(layer("always", [slide("a", 1000)]), st, 5), null, "a fixed logo never changes");
});

// ------------------------------------------------------------------------------------------------ commands

const overlay = () => ({
  layers: [
    { id: "logo", zones: [{ id: "t", role: "text", content: null }], slides: [{ id: "s1", durationMs: 10_000, contents: {} }, { id: "s2", durationMs: 10_000, contents: {} }], timing: { mode: "recurring", delayMs: 0, everyMs: 60_000, gapMs: 0 } },
    { id: "break", zones: [], slides: [{ id: "b1", durationMs: 0, contents: {} }], timing: { mode: "manual", delayMs: 0, everyMs: 60_000, gapMs: 0 } },
  ],
  scenes: [
    { id: "normal", name: "Normal", layers: { logo: true } },
    { id: "pause", name: "Pausa", layers: { break: true } },
  ],
  live: null,
});

test("toggle switches a layer and restarts its schedule when it comes back", () => {
  const o = overlay();
  core.ensureLive(o, 1000);
  assert.equal(core.applyCommand(o, { cmd: "toggle", layerId: "logo" }, 5000).ok, true);
  assert.equal(o.live.layers.logo.enabled, false);
  core.applyCommand(o, { cmd: "toggle", layerId: "logo", enabled: true }, 9000);
  assert.deepEqual([o.live.layers.logo.enabled, o.live.layers.logo.epoch], [true, 9000]);
});

test("show puts a layer on air now and hide takes a forced showing off", () => {
  const o = overlay();
  core.ensureLive(o, 0);
  core.applyCommand(o, { cmd: "show", layerId: "break" }, 4000);
  assert.equal(core.layerView(o.layers[1], o.live.layers.break, 4000 + 3_600_000).visible, true);
  core.applyCommand(o, { cmd: "hide", layerId: "break" }, 5000);
  assert.equal(core.layerView(o.layers[1], o.live.layers.break, 6000).visible, false);
});

test("hide switches a scheduled layer off (it would otherwise do nothing) and show brings it back", () => {
  const o = overlay();
  core.ensureLive(o, 0);
  const logo = () => core.layerView(o.layers[0], o.live.layers.logo, 5000).visible;
  assert.equal(logo(), true, "the recurring logo is in its first window");
  core.applyCommand(o, { cmd: "hide", layerId: "logo" }, 5000);
  assert.equal(o.live.layers.logo.enabled, false);
  assert.equal(logo(), false, "hide took it off the air");
  core.applyCommand(o, { cmd: "show", layerId: "logo" }, 6000);
  assert.equal(o.live.layers.logo.enabled, true);
  assert.equal(core.layerView(o.layers[0], o.live.layers.logo, 6000).visible, true, "show puts it on again");
  const manual = o.live.layers.break;
  core.applyCommand(o, { cmd: "hide", layerId: "break" }, 7000);
  assert.equal(manual.enabled, true, "a manual layer is not switched off by hide: it was only on air because it was shown");
});

test("next brings the following showing forward to now (recurring and cycle)", () => {
  const o = overlay();
  core.ensureLive(o, 0);
  core.applyCommand(o, { cmd: "next", layerId: "logo" }, 25_000); // between showings: the one at 60 s starts now
  const v = core.layerView(o.layers[0], o.live.layers.logo, 25_000);
  assert.deepEqual([v.visible, v.slide], [true, 1], "the second showing shows the second slide");
  const c = { id: "c", zones: [], slides: [{ id: "x", durationMs: 4000, contents: {} }, { id: "y", durationMs: 4000, contents: {} }], timing: { mode: "cycle", delayMs: 0, everyMs: 60_000, gapMs: 2000 } };
  const o2 = { layers: [c], scenes: [], live: null };
  core.ensureLive(o2, 0);
  core.applyCommand(o2, { cmd: "next", layerId: "c" }, 1000); // slide x is on: y starts now
  assert.equal(core.layerView(c, o2.live.layers.c, 1000).slide, 1);
});

test("a scene switches layers on and off, and puts manual layers on air", () => {
  const o = overlay();
  core.ensureLive(o, 0);
  core.applyCommand(o, { cmd: "scene", sceneId: "pause" }, 10_000);
  assert.deepEqual([o.live.layers.logo.enabled, o.live.layers.break.enabled], [false, true]);
  assert.equal(core.layerView(o.layers[1], o.live.layers.break, 20_000).visible, true);
  assert.equal(o.live.scene, "pause");
  core.applyCommand(o, { cmd: "scene", sceneId: "normal" }, 30_000);
  assert.deepEqual([o.live.layers.logo.enabled, o.live.layers.break.enabled], [true, false]);
  assert.equal(core.applyCommand(o, { cmd: "scene", sceneId: "nope" }, 1).ok, false);
});

test("text edits a text zone (or one slide of it) and says the stored overlay changed", () => {
  const o = overlay();
  const done = core.applyCommand(o, { cmd: "text", layerId: "logo", zoneId: "t", text: "Gracias a: ACME" }, 1);
  assert.deepEqual([done.ok, done.config], [true, true]);
  assert.equal(o.layers[0].zones[0].content.text, "Gracias a: ACME");
  core.applyCommand(o, { cmd: "text", layerId: "logo", slideId: "s2", zoneId: "t", text: "Otro" }, 2);
  assert.equal(o.layers[0].slides[1].contents.t.text, "Otro");
  assert.equal(core.applyCommand(o, { cmd: "text", layerId: "logo", zoneId: "nope", text: "x" }, 3).ok, false);
  assert.equal(core.applyCommand(o, { cmd: "text", layerId: "logo", zoneId: "t", text: "x".repeat(501) }, 3).ok, false);
});

test("bad commands are refused, never thrown", () => {
  const o = overlay();
  for (const bad of [null, {}, { cmd: 5 }, { cmd: "toggle" }, { cmd: "toggle", layerId: "zzz" }, { cmd: "explode", layerId: "logo" }]) {
    assert.equal(core.applyCommand(o, bad, 1).ok, false, JSON.stringify(bad));
  }
});

test("ensureLive gives new layers a state and drops the state of removed ones", () => {
  const o = overlay();
  core.ensureLive(o, 100);
  o.layers.pop();
  assert.equal(core.ensureLive(o, 200), true);
  assert.deepEqual(Object.keys(o.live.layers), ["logo"]);
  assert.equal(core.ensureLive(o, 300), false, "nothing to do the second time");
});

/** A deliberately naive reference: it walks the schedule round by round, so it shares nothing with the real implementation. */
function oracle(l, epoch, now) {
  const t = l.timing;
  const rel = now - epoch;
  if (t.mode === "cycle") {
    let at = 0;
    for (let round = 0; round < 10_000; round++) {
      for (let i = 0; i < l.slides.length; i++) {
        const d = l.slides[i].durationMs;
        if (rel >= at && rel < at + d) return i;
        at += d + t.gapMs;
        if (at > rel) { if (rel < at) { /* in the gap or later slides */ } }
      }
      if (at > rel) return null;
    }
  }
  if (t.mode === "recurring") {
    const r = rel - t.delayMs;
    if (r < 0) return null;
    const k = Math.floor(r / t.everyMs);
    const i = k % l.slides.length;
    return r - k * t.everyMs < Math.min(l.slides[i].durationMs, t.everyMs) ? i : null;
  }
  return undefined;
}

test("cycle and recurring agree with a naive reference (gaps included)", () => {
  const st = state({ epoch: 500_000 });
  const cases = [
    layer("cycle", [slide("a", 3000), slide("b", 2000)], { gapMs: 1000 }),
    layer("cycle", [slide("a", 1000), slide("b", 1000), slide("c", 4000)], { gapMs: 7000 }),
    layer("recurring", [slide("a", 10_000), slide("b", 3000)], { everyMs: 25_000, delayMs: 4000 }),
  ];
  for (const l of cases) {
    for (let now = st.epoch - 3000; now < st.epoch + 150_000; now += 137) {
      const v = core.layerView(l, st, now);
      const want = oracle(l, st.epoch, now);
      if (l.timing.mode === "cycle" && now < st.epoch) continue; // before the epoch the cycle simply runs backwards: not a real case
      assert.equal(v.visible ? v.slide : null, want, `${l.timing.mode} at +${now - st.epoch} ms`);
    }
  }
});
