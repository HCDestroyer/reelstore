import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { parseOverlay } from "../src/overlay-model.js";

const core = createRequire(import.meta.url)("../src/overlay-core.cjs");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** The obvious way, with the platform's own calendar: shift the clock and read the parts. */
function naiveIn(sc, t) {
  if (!sc) return true;
  if (sc.from != null && t < sc.from) return false;
  if (sc.to != null && t >= sc.to) return false;
  const at = (x) => new Date(x + (sc.utcOffsetMin || 0) * MIN);
  const minuteOf = (d) => d.getUTCHours() * 60 + d.getUTCMinutes();
  const allowed = (d) => !sc.days || sc.days.length === 0 || sc.days.includes(d.getUTCDay());
  const d = at(t);
  if (!sc.daily) return allowed(d);
  const m = minuteOf(d) + (d.getUTCSeconds() + d.getUTCMilliseconds() / 1000) / 60;
  if (sc.daily.start < sc.daily.end) return allowed(d) && m >= sc.daily.start && m < sc.daily.end;
  const yesterday = at(t - DAY);
  return (allowed(d) && m >= sc.daily.start) || (allowed(yesterday) && m < sc.daily.end);
}

const T0 = Date.UTC(2026, 11, 7, 0, 0, 0); // a Monday, 00:00 UTC
const schedules = [
  { from: null, to: null, days: [1, 2, 3, 4, 5], daily: null, utcOffsetMin: 0 },
  { from: null, to: null, days: [], daily: { start: 20 * 60, end: 22 * 60 }, utcOffsetMin: -300 },
  { from: null, to: null, days: [5, 6], daily: { start: 22 * 60, end: 2 * 60 }, utcOffsetMin: 120 }, // Fri/Sat nights, past midnight
  { from: T0 + 36 * HOUR, to: T0 + 5 * DAY + 7 * MIN, days: [0, 6], daily: { start: 9 * 60 + 30, end: 17 * 60 }, utcOffsetMin: 330 },
  { from: T0 + 2 * DAY, to: null, days: [], daily: null, utcOffsetMin: 0 },
  { from: null, to: T0 + 3 * DAY + 13 * MIN, days: [], daily: null, utcOffsetMin: -840 },
  { from: null, to: null, days: [3], daily: { start: 0, end: 1380 }, utcOffsetMin: 840 },
];

test("inSchedule agrees with the platform's calendar over two weeks, every 7 minutes, for every kind of schedule", () => {
  for (const sc of schedules) {
    for (let t = T0 - DAY; t < T0 + 14 * DAY; t += 7 * MIN + 13_000) {
      assert.equal(core.inSchedule(sc, t), naiveIn(sc, t), `${JSON.stringify(sc)} at ${new Date(t).toISOString()}`);
    }
  }
});

test("nextScheduleFlip is the first moment the answer changes (checked minute by minute), and null when it never does", () => {
  for (const sc of schedules) {
    for (let t = T0; t < T0 + 9 * DAY; t += 3 * HOUR + 17 * MIN) {
      const flip = core.nextScheduleFlip(sc, t);
      const was = core.inSchedule(sc, t);
      // The first whole second where it differs, found the slow way.
      let expected = null;
      for (let x = t + 1000; x < t + 10 * DAY; x += 1000) {
        if (core.inSchedule(sc, x) !== was) {
          expected = x;
          break;
        }
      }
      if (flip === null) assert.equal(expected, null, `${JSON.stringify(sc)} at ${new Date(t).toISOString()}: it does flip, at ${expected && new Date(expected).toISOString()}`);
      else {
        assert.ok(flip > t);
        assert.ok(expected !== null && flip <= expected && expected - flip < 1000, `${JSON.stringify(sc)} at ${new Date(t).toISOString()}: ${new Date(flip).toISOString()} vs ${expected && new Date(expected).toISOString()}`);
        assert.notEqual(core.inSchedule(sc, flip), was, "and it is a real flip");
      }
    }
  }
});

const layer = (mode, extra = {}) => ({
  id: "l",
  name: "L",
  slides: [{ id: "a", durationMs: 10_000, contents: {} }, { id: "b", durationMs: 10_000, contents: {} }],
  timing: { mode, delayMs: 0, everyMs: 60_000, gapMs: 5000 },
  ...extra,
});
const state = (extra = {}) => ({ enabled: true, epoch: T0, triggeredAt: null, triggerSlide: 0, ...extra });

test("a scheduled layer appears only inside its schedule, and its timeline equals looking every 5 s (all three automatic modes)", () => {
  const sc = { from: null, to: null, days: [1, 3], daily: { start: 20 * 60, end: 1 * 60 }, utcOffsetMin: 0 }; // Mon and Wed nights, past midnight
  for (const mode of ["always", "cycle", "recurring"]) {
    const l = layer(mode, { schedule: sc });
    const st = state();
    const from = T0;
    const to = T0 + 4 * DAY;
    const windows = core.timeline(l, st, from, to);
    let naive = 0;
    let visibleNow = false;
    for (let t = from; t < to; t += 5000) {
      const v = core.layerView(l, st, t);
      if (v.visible) naive += 5000;
      assert.equal(v.visible && !naiveIn(sc, t), false, `${mode}: visible outside the schedule at ${new Date(t).toISOString()}`);
      visibleNow = visibleNow || v.visible;
    }
    const fromWindows = windows.reduce((n, w) => n + (w.end - w.start), 0);
    assert.ok(visibleNow, `${mode}: it does appear at some point`);
    assert.ok(Math.abs(fromWindows - naive) <= 10_000, `${mode}: timeline ${fromWindows} vs looking ${naive}`);
    for (const w of windows) assert.ok(naiveIn(sc, w.start) && naiveIn(sc, w.end - 1), `${mode}: a window outside the schedule`);
  }
});

test("a showing a person asked for, and a manual layer, ignore the schedule", () => {
  const closed = { from: null, to: T0 - 1, days: [], daily: null, utcOffsetMin: 0 }; // over long ago
  const auto = layer("always", { schedule: closed });
  assert.equal(core.layerView(auto, state(), T0 + 5000).visible, false, "closed: it does not appear by itself");
  assert.equal(core.layerView(auto, state({ triggeredAt: T0, triggerSlide: 0 }), T0 + 5000).visible, true, "but Show now works");
  const manual = layer("manual", { schedule: closed });
  assert.equal(core.layerView(manual, state({ triggeredAt: T0 }), T0 + 5000).visible, true);
  assert.equal(core.nextChange(manual, state(), T0), null, "a manual layer has no schedule to wait for");
});

test("nextChange of a closed layer is when the calendar opens, so a page wakes up exactly then", () => {
  const sc = { from: null, to: null, days: [], daily: { start: 20 * 60, end: 22 * 60 }, utcOffsetMin: 0 };
  const l = layer("recurring", { schedule: sc });
  const at = T0 + 3 * HOUR;
  assert.equal(core.layerView(l, state(), at).visible, false);
  assert.equal(core.nextChange(l, state(), at), T0 + 20 * HOUR);
  // Inside, the timing runs and the calendar may close it first: never later than the closing.
  const inside = T0 + 21 * HOUR + 59 * MIN + 30_000;
  const next = core.nextChange(l, state(), inside);
  assert.ok(next > inside && next <= T0 + 22 * HOUR);
});

test("the model accepts a sensible schedule, normalises it and refuses the rest", () => {
  const base = { name: "O", layers: [{ id: "l", name: "L", format: "custom", zones: [{ id: "z", role: "box", x: 0, y: 0, w: 10, h: 10 }], slides: [{ id: "s", durationMs: 1000, contents: {} }], timing: { mode: "always", delayMs: 0, everyMs: 60_000, gapMs: 0 } }] };
  const ctx = { mediaTypes: new Map(), sponsorIds: new Set() };
  const parse = (schedule) => parseOverlay({ ...base, layers: [{ ...base.layers[0], schedule }] }, ctx).layers[0].schedule;
  assert.equal(parse(undefined), null);
  assert.equal(parse({}), null, "an empty schedule is no schedule");
  assert.equal(parse({ days: [0, 1, 2, 3, 4, 5, 6], daily: { start: 0, end: 1440 } }), null, "every day, all day: nothing to restrict");
  assert.deepEqual(parse({ days: [5, 1, 1, 3], daily: { start: 600, end: 700 }, utcOffsetMin: -180 }), { from: null, to: null, days: [1, 3, 5], daily: { start: 600, end: 700 }, utcOffsetMin: -180 });
  for (const bad of [
    { from: 10, to: 5 },
    { from: "x" },
    { days: [7] },
    { days: [1.5] },
    { days: "mon" },
    { daily: { start: 600, end: 600 } },
    { daily: { start: -1, end: 10 } },
    { daily: { start: 0, end: 1441 } },
    { daily: [1, 2] },
    { utcOffsetMin: 900 },
    { utcOffsetMin: 1.5 },
    "tuesday",
    [],
  ]) assert.throws(() => parse(bad), undefined, JSON.stringify(bad));
});
