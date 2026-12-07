import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { parseOverlay } from "../src/overlay-model.js";

const core = createRequire(import.meta.url)("../src/overlay-core.cjs");
const S = 1000;
const T0 = 1_000_000;

const slides = (...durations) => durations.map((d, i) => ({ id: `s${i}`, durationMs: d * S, contents: {} }));
const layer = (mode, durations, timing = {}, extra = {}) => ({ id: "l", name: "L", slides: slides(...durations), timing: { mode, delayMs: 0, everyMs: 60 * S, gapMs: 0, ...timing }, ...extra });
const shown = (at, extra = {}) => ({ enabled: true, epoch: T0, triggeredAt: at, triggerSlide: 0, ...extra });
const idle = () => ({ enabled: true, epoch: T0, triggeredAt: null, triggerSlide: 0 });

/** The slow, obvious way: the sequence of slides written out one after another for as long as needed. */
function expectedSlide(durations, startSlide, loop, rel) {
  let at = 0;
  const order = [];
  for (let i = startSlide; i < durations.length; i++) order.push(i);
  for (let round = 0; loop && round < 200; round++) for (let i = 0; i < durations.length; i++) order.push(i);
  for (const i of order) {
    const d = durations[i] * S;
    if (d === 0) return i; // until hidden
    if (rel < at + d) return i;
    at += d;
  }
  return null;
}

test("a manual layer plays once by default and as often as it is shown: it ends and disappears", () => {
  for (const timing of [{}, { repeat: "once" }]) {
    const l = layer("manual", [5, 3], timing);
    assert.equal(core.layerView(l, shown(T0), T0 + 2 * S).slide, 0);
    assert.equal(core.layerView(l, shown(T0), T0 + 6 * S).slide, 1);
    assert.equal(core.layerView(l, shown(T0), T0 + 8 * S).visible, false, "the pass is over");
    assert.equal(core.layerView(l, shown(T0), T0 + 3600 * S).visible, false);
    assert.equal(core.nextChange(l, shown(T0), T0 + 8 * S), null, "and nothing else will happen");
  }
});

test("a manual layer set to loop goes round and round until it is hidden, and agrees with writing the sequence out", () => {
  const durations = [5, 3, 4];
  const l = layer("manual", durations, { repeat: "loop" });
  for (const startSlide of [0, 1, 2]) {
    const st = shown(T0, { triggerSlide: startSlide });
    for (let rel = 0; rel < 200 * S; rel += 250) {
      const v = core.layerView(l, st, T0 + rel);
      assert.equal(v.visible, true, `still on air at ${rel} ms (started at slide ${startSlide})`);
      assert.equal(v.slide, expectedSlide(durations, startSlide, true, rel), `slide at ${rel} ms (started at slide ${startSlide})`);
    }
  }
  // Hidden: nothing, and the timeline walks the loop without getting stuck.
  assert.equal(core.layerView(l, { ...shown(T0), triggeredAt: null }, T0 + 5 * S).visible, false);
  const windows = core.timeline(l, shown(T0), T0, T0 + 120 * S);
  assert.equal(windows.reduce((n, w) => n + (w.end - w.start), 0), 120 * S);
  assert.ok(windows.length >= 30, "a window per slide, again and again");
});

test("a looped waiting screen that ends in 'until hidden' stays on its last slide once it gets there", () => {
  const l = layer("manual", [4, 0], { repeat: "loop" });
  assert.equal(core.layerView(l, shown(T0), T0 + 2 * S).slide, 0);
  assert.equal(core.layerView(l, shown(T0), T0 + 9999 * S).slide, 1);
  assert.equal(core.layerView(l, shown(T0), T0 + 9999 * S).until, null);
});

test("an automatic layer set to appear only once: a single pass, whatever its mode", () => {
  // always: two slides in turns, 5 s each -> 10 s, then gone.
  const always = layer("always", [5, 5], { repeat: "once" });
  assert.equal(core.layerView(always, idle(), T0 + 4 * S).slide, 0);
  assert.equal(core.layerView(always, idle(), T0 + 7 * S).slide, 1);
  assert.equal(core.layerView(always, idle(), T0 + 10 * S).visible, false);
  assert.equal(core.layerView(always, idle(), T0 + 20 * S).visible, false, "it does not come back");
  assert.equal(core.nextChange(always, idle(), T0 + 3 * S), T0 + 5 * S);
  assert.equal(core.nextChange(always, idle(), T0 + 7 * S), T0 + 10 * S);
  assert.equal(core.nextChange(always, idle(), T0 + 11 * S), null);
  // always with one slide used to stay forever; once, it lasts its duration.
  const single = layer("always", [7], { repeat: "once" });
  assert.equal(core.layerView(single, idle(), T0 + 6 * S).visible, true);
  assert.equal(core.layerView(single, idle(), T0 + 7 * S).visible, false);
  assert.equal(core.layerView(layer("always", [7]), idle(), T0 + 7000 * S).visible, true, "the default is untouched");
  // recurring: only the first window, after its delay.
  const recurring = layer("recurring", [6], { repeat: "once", delayMs: 4 * S, everyMs: 20 * S });
  const w = core.timeline(recurring, idle(), T0, T0 + 600 * S);
  assert.deepEqual(w.map((x) => [x.start - T0, x.end - T0]), [[4 * S, 10 * S]]);
  // cycle: one period.
  const cycle = layer("cycle", [3, 3], { repeat: "once", gapMs: 2 * S });
  const c = core.timeline(cycle, idle(), T0, T0 + 600 * S);
  assert.deepEqual(c.map((x) => [x.start - T0, x.end - T0, x.slide]), [[0, 3 * S, 0], [5 * S, 8 * S, 1]]);
});

test("'only once' starts counting when the layer is switched on or restarted, and Show now still works afterwards", () => {
  const l = layer("always", [5], { repeat: "once" });
  assert.equal(core.layerView(l, idle(), T0 + 60 * S).visible, false);
  const again = { enabled: true, epoch: T0 + 60 * S, triggeredAt: null, triggerSlide: 0 };
  assert.equal(core.layerView(l, again, T0 + 62 * S).visible, true, "restarted: a new pass");
  assert.equal(core.layerView(l, again, T0 + 66 * S).visible, false);
  assert.equal(core.layerView(l, shown(T0 + 100 * S), T0 + 102 * S).visible, true, "a person's Show now ignores 'only once'");
});

test("'only once' with a calendar: the pass begins when the calendar opens, and never if it never does", () => {
  const closedNow = { from: T0 + 30 * S, to: null, days: [], daily: null, utcOffsetMin: 0 };
  const l = layer("always", [10], { repeat: "once" }, { schedule: closedNow });
  assert.equal(core.layerView(l, idle(), T0 + 10 * S).visible, false, "closed");
  assert.equal(core.layerView(l, idle(), T0 + 35 * S).visible, true, "opened at 30 s: its pass runs 30-40 s");
  assert.equal(core.layerView(l, idle(), T0 + 41 * S).visible, false);
  assert.equal(core.nextChange(l, idle(), T0 + 10 * S), T0 + 30 * S);
  const never = layer("always", [10], { repeat: "once" }, { schedule: { from: null, to: T0 - 1, days: [], daily: null, utcOffsetMin: 0 } });
  assert.equal(core.layerView(never, idle(), T0 + 10 * S).visible, false);
  assert.equal(core.nextChange(never, idle(), T0 + 10 * S), null);
});

test("the timeline of a 'once' layer equals looking every 100 ms", () => {
  const cases = [layer("always", [4, 6], { repeat: "once" }), layer("cycle", [3, 4], { repeat: "once", gapMs: 2 * S }), layer("recurring", [5, 5], { repeat: "once", delayMs: 3 * S, everyMs: 12 * S }), layer("manual", [4, 2], { repeat: "loop" })];
  for (const l of cases) {
    const st = l.timing.mode === "manual" ? shown(T0) : idle();
    let sampled = 0;
    for (let t = T0; t < T0 + 90 * S; t += 100) if (core.layerView(l, st, t).visible) sampled += 100;
    const fromTimeline = core.timeline(l, st, T0, T0 + 90 * S).reduce((n, w) => n + (w.end - w.start), 0);
    assert.ok(Math.abs(sampled - fromTimeline) <= 200, `${l.timing.mode}/${l.timing.repeat}: ${fromTimeline} vs ${sampled}`);
  }
});

test("the model accepts repeat once|loop, leaves it out when absent, and keeps a video's loop only on a video zone", () => {
  const base = (timing, zones) => ({ name: "O", layers: [{ id: "l", name: "L", format: "custom", zones, slides: [{ id: "s", durationMs: 5000, contents: {} }], timing: { mode: "manual", delayMs: 0, everyMs: 60_000, gapMs: 0, ...timing } }] });
  const ctx = { mediaTypes: new Map(), sponsorIds: new Set() };
  const box = { id: "z", role: "box", x: 0, y: 0, w: 10, h: 10 };
  const video = { id: "v", role: "video", x: 0, y: 0, w: 10, h: 10 };
  assert.equal(parseOverlay(base({}, [box]), ctx).layers[0].timing.repeat, undefined);
  assert.equal(parseOverlay(base({ repeat: "loop" }, [box]), ctx).layers[0].timing.repeat, "loop");
  assert.equal(parseOverlay(base({ repeat: "once" }, [box]), ctx).layers[0].timing.repeat, "once");
  assert.throws(() => parseOverlay(base({ repeat: "forever" }, [box]), ctx), /repeat/);
  assert.equal(parseOverlay(base({}, [video]), ctx).layers[0].zones[0].loop, false, "a video does not loop unless asked");
  assert.equal(parseOverlay(base({}, [{ ...video, loop: true }]), ctx).layers[0].zones[0].loop, true);
  assert.equal(parseOverlay(base({}, [{ ...box, loop: true }]), ctx).layers[0].zones[0].loop, undefined, "only a video zone has it");
  assert.equal(parseOverlay(base({}, [{ ...video, sound: true }]), ctx).layers[0].zones[0].sound, true, "a video zone can have sound");
  assert.equal(parseOverlay(base({}, [video]), ctx).layers[0].zones[0].sound, false, "and it has none by default");
  assert.equal(parseOverlay(base({}, [{ ...video, canvas: true }]), ctx).layers[0].zones[0].canvas, true, "a video zone can be drawn on a canvas");
  assert.equal(parseOverlay(base({}, [video]), ctx).layers[0].zones[0].canvas, false, "and is not by default");
  assert.equal(parseOverlay(base({}, [{ ...video, closePlayer: true }]), ctx).layers[0].zones[0].closePlayer, true, "a video zone can close the app's own player window");
  assert.equal(parseOverlay(base({}, [video]), ctx).layers[0].zones[0].closePlayer, false);
  assert.equal(parseOverlay(base({}, [{ ...video, audioDelayMs: 2000 }]), ctx).layers[0].zones[0].audioDelayMs, 2000, "the sound can be late");
  assert.equal(parseOverlay(base({}, [video]), ctx).layers[0].zones[0].audioDelayMs, 0);
  assert.throws(() => parseOverlay(base({}, [{ ...video, audioDelayMs: 9000 }]), ctx), /audioDelayMs/);
  assert.throws(() => parseOverlay(base({}, [{ ...video, audioDelayMs: 1.5 }]), ctx), /audioDelayMs/);
});
