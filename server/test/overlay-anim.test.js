import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const A = createRequire(import.meta.url)("../src/overlay-anim.cjs");

// small deterministic random numbers, so a failure can be repeated
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test("easing: every curve starts at 0, ends at 1 and is clamped outside", () => {
  for (const name of ["linear", "in", "out", "inout", "back", "bounce", "step"]) {
    near(A.ease(name, 0), 0, 1e-9);
    near(A.ease(name, 1), 1, 1e-9);
    near(A.ease(name, -5), 0, 1e-9);
    near(A.ease(name, 9), 1, 1e-9);
  }
  assert.equal(A.ease("nonsense", 0.25), 0.25, "unknown name = linear");
  assert.ok(A.ease("back", 0.8) > 1, "back overshoots");
  assert.ok(A.ease("in", 0.5) < 0.5 && A.ease("out", 0.5) > 0.5);
});

// The oracle: for a linear track, the value at t is found by checking EVERY segment (no early exit, no index walking).
function naiveLinear(keys, t) {
  if (t <= keys[0].t) return keys[0].v;
  if (t >= keys[keys.length - 1].t) return keys[keys.length - 1].v;
  let found = null;
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i], b = keys[i + 1];
    if (t >= a.t && t < b.t) found = b.t === a.t ? b.v : a.v + ((t - a.t) / (b.t - a.t)) * (b.v - a.v);
  }
  return found;
}

test("sampleTrack matches a naive scan on random linear tracks (including keys at the same time)", () => {
  const r = rng(7);
  for (let round = 0; round < 300; round++) {
    const n = 1 + Math.floor(r() * 8);
    const keys = [];
    let t = Math.floor(r() * 500);
    for (let i = 0; i < n; i++) {
      keys.push({ t, v: Math.round((r() - 0.5) * 2000) / 10 });
      t += r() < 0.15 ? 0 : 1 + Math.floor(r() * 900);
    }
    for (let probe = 0; probe < 40; probe++) {
      const at = Math.floor(r() * (t + 400)) - 100;
      near(A.sampleTrack({ keys }, at), naiveLinear(keys, at), 1e-7);
    }
  }
});

test("sampleTrack: the ease of a key shapes the segment that starts at it", () => {
  const tr = { keys: [{ t: 0, v: 0, ease: "in" }, { t: 1000, v: 100, ease: "out" }, { t: 2000, v: 0 }] };
  assert.ok(A.sampleTrack(tr, 500) < 50, "first segment eases in");
  assert.ok(A.sampleTrack(tr, 1500) < 50, "second segment (100 down to 0) eases out: it is already past halfway to 0");
  assert.equal(A.sampleTrack(tr, 1000), 100);
  assert.equal(A.sampleTrack({ keys: [] }, 5), null);
});

test("playhead: not started, running, finished and looping", () => {
  const anim = { durationMs: 1000, tracks: [] };
  assert.deepEqual(A.playhead(anim, null, 5000, false), { t: 0, done: true, playing: false });
  assert.equal(A.playhead(anim, 5000, 4000, false).playing, false, "triggered in the future");
  assert.deepEqual(A.playhead(anim, 5000, 5400, false), { t: 400, done: false, playing: true });
  assert.deepEqual(A.playhead(anim, 5000, 7000, false), { t: 1000, done: true, playing: false });
  assert.equal(A.playhead(anim, 5000, 7250, true).t, 250, "loop wraps");
  assert.equal(A.playhead(anim, 5000, 7250, true).done, false);
});

test("sampleAnimation and cssOf: values per element, transform and opacity only", () => {
  const anim = { durationMs: 1000, tracks: [
    { el: "bar", prop: "x", keys: [{ t: 0, v: -100 }, { t: 1000, v: 0 }] },
    { el: "bar", prop: "opacity", keys: [{ t: 0, v: 0 }, { t: 500, v: 1 }] },
    { el: "num", prop: "scale", keys: [{ t: 0, v: 1 }, { t: 1000, v: 2 }] },
  ] };
  const s = A.sampleAnimation(anim, 500);
  assert.deepEqual(s.bar, { x: -50, opacity: 1 });
  assert.deepEqual(s.num, { scale: 1.5 });
  const css = A.cssOf({ x: -50, y: 10, rotate: 5, scale: 1.5, opacity: 2 });
  assert.equal(css.transform, "translate(-50%,10%) rotate(5deg) scale(1.5,1.5)");
  assert.equal(css.opacity, 1, "opacity is clamped");
  assert.equal(A.cssOf({}).transform, "");
});

test("validateAnimation: limits, order and values", () => {
  const ok = { durationMs: 1000, tracks: [{ el: "a", prop: "x", keys: [{ t: 0, v: 0 }, { t: 1000, v: 5, ease: "out" }] }] };
  assert.equal(A.validateAnimation(ok), null);
  const bad = (mut) => A.validateAnimation(mut(JSON.parse(JSON.stringify(ok))));
  assert.match(bad((a) => { a.durationMs = -1; return a; }), /durationMs/);
  assert.match(bad((a) => { a.durationMs = A.MAX_DURATION_MS + 1; return a; }), /durationMs/);
  assert.match(bad((a) => { a.tracks[0].prop = "background"; return a; }), /property/);
  assert.match(bad((a) => { a.tracks[0].keys[1].t = 2000; return a; }), /outside/);
  assert.match(bad((a) => { a.tracks[0].keys = [{ t: 500, v: 0 }, { t: 100, v: 0 }]; return a; }), /order/);
  assert.match(bad((a) => { a.tracks[0].keys[0].v = Infinity; return a; }), /finite/);
  assert.match(bad((a) => { a.tracks[0].keys[0].ease = "constructor"; return a; }), /ease/);
  assert.match(bad((a) => { a.tracks = new Array(A.MAX_TRACKS + 1).fill(a.tracks[0]); return a; }), /tracks/);
  assert.match(bad((a) => { a.tracks[0].keys = new Array(A.MAX_KEYS + 1).fill({ t: 0, v: 0 }); return a; }), /keys/);
  assert.match(A.validateAnimation(null), /object/);
});

// The oracle for the clock: walk the milliseconds one by one applying the commands in order.
function simulate(start, script, until) {
  let value = start.baseMs, running = false, dir = start.dir, limit = start.limitMs;
  const log = {};
  const cmds = new Map(script.map((c) => [c.at, c]));
  for (let ms = 0; ms <= until; ms++) {
    const c = cmds.get(ms);
    if (c) {
      if (c.cmd === "start") running = true;
      else if (c.cmd === "stop") running = false;
      else if (c.cmd === "set") value = limit !== null && c.ms > limit ? limit : c.ms;
      else if (c.cmd === "reset") { value = dir < 0 && limit !== null ? limit : 0; running = false; }
    }
    log[ms] = value;
    if (running) { value += dir; if (value < 0) value = 0; if (limit !== null && value > limit) value = limit; }
  }
  return log;
}

test("clock: value at every millisecond agrees with a step-by-step simulation (up, down, limits, stops, sets)", () => {
  const r = rng(11);
  for (let round = 0; round < 60; round++) {
    const dir = r() < 0.5 ? 1 : -1;
    const limit = r() < 0.5 ? 2000 + Math.floor(r() * 3000) : null;
    const startMs = dir < 0 ? (limit === null ? 3000 : limit) : 0;
    let clock = A.freshClock(dir, limit, startMs);
    const script = [];
    let at = 5;
    for (let i = 0; i < 8; i++) {
      at += 1 + Math.floor(r() * 700);
      const pick = r();
      const c = pick < 0.35 ? { cmd: "start" } : pick < 0.65 ? { cmd: "stop" } : pick < 0.9 ? { cmd: "set", ms: Math.floor(r() * 4000) } : { cmd: "reset" };
      script.push({ at, ...c });
    }
    const until = at + 1500;
    const expected = simulate(clock, script, until);
    const base = 1_000_000;
    let si = 0;
    for (let ms = 0; ms <= until; ms++) {
      while (si < script.length && script[si].at === ms) {
        const next = A.clockCommand(clock, script[si], base + ms);
        assert.ok(next, "command accepted");
        clock = next;
        si++;
      }
      assert.equal(A.clockValue(clock, base + ms), expected[ms], `round ${round} ms ${ms}`);
    }
  }
});

test("clock: commands do not change the clock they receive, bad ones are refused, start is idempotent", () => {
  const c = A.freshClock(-1, 60000, 60000);
  const frozen = JSON.stringify(c);
  const running = A.clockCommand(c, { cmd: "start" }, 1000);
  assert.equal(JSON.stringify(c), frozen);
  assert.equal(A.clockCommand(running, { cmd: "start" }, 5000).startedAt, 1000, "a second start does not restart it");
  assert.equal(A.clockCommand(c, { cmd: "set", ms: -1 }, 0), null);
  assert.equal(A.clockCommand(c, { cmd: "set", ms: NaN }, 0), null);
  assert.equal(A.clockCommand(c, { cmd: "explode" }, 0), null);
  assert.equal(A.clockValue(running, 1000 + 61000), 0, "a countdown stops at zero");
  assert.equal(A.clockEndsAt(running, 1000), 61000);
  assert.equal(A.clockEndsAt(c, 1000), null, "stopped: never");
  assert.equal(A.clockEndsAt(A.clockCommand(A.freshClock(1, null, 0), { cmd: "start" }, 0), 10), null, "counting up with no limit: never");
});

test("formatClock: a countdown rounds up, a clock that counts up rounds down", () => {
  assert.equal(A.formatClock(61_000, "mm:ss", 1), "01:01");
  assert.equal(A.formatClock(60_999, "mm:ss", 1), "01:00");
  assert.equal(A.formatClock(60_001, "mm:ss", -1), "01:01", "still has a bit of the minute");
  assert.equal(A.formatClock(0, "mm:ss", -1), "00:00");
  assert.equal(A.formatClock(125_000, "m:ss", 1), "2:05");
  assert.equal(A.formatClock(3_725_000, "h:mm:ss", 1), "1:02:05");
  assert.equal(A.formatClock(5_000, "ss", 1), "5");
  assert.equal(A.formatClock(65_450, "mm:ss.t", 1), "01:05.4");
  assert.equal(A.formatClock(-5, "mm:ss", 1), "00:00");
  // the displayed second of a countdown matches ceil of the exact value at every 100 ms
  for (let ms = 0; ms <= 3000; ms += 100) assert.equal(A.formatClock(ms, "ss", -1), String(Math.ceil(ms / 1000)));
});

test("renderText: variables, clocks with a format, unknown names empty, nothing else is interpreted", () => {
  const vars = { "local.goles": 3, "local.nombre": "Tigres", "local.vacio": null };
  const clocks = { reloj: A.clockCommand(A.freshClock(1, null, 0), { cmd: "start" }, 0) };
  assert.equal(A.renderText("{{local.nombre}} {{local.goles}}", vars, clocks, 0), "Tigres 3");
  assert.equal(A.renderText("{{ local.goles }}", vars, clocks, 0), "3");
  assert.equal(A.renderText("{{reloj}}", vars, clocks, 61_000), "01:01");
  assert.equal(A.renderText("{{reloj:m:ss}}", vars, clocks, 61_000), "1:01");
  assert.equal(A.renderText("{{nada}}|{{local.vacio}}|", vars, clocks, 0), "||");
  assert.equal(A.renderText("{{__proto__}}{{constructor}}{{toString}}", vars, clocks, 0), "", "inherited names are not variables");
  assert.equal(A.renderText("<b>{{local.nombre}}</b>", { "local.nombre": "<img src=x onerror=alert(1)>" }, null, 0), "<b><img src=x onerror=alert(1)></b>", "the result is plain text for textContent");
  assert.equal(A.renderText("{{a b}} {local.goles} {{}}", vars, null, 0), "{{a b}} {local.goles} {{}}");
  assert.deepEqual(A.variablesIn("{{a}} y {{b:ss}} y {{a}}"), ["a", "b"]);
});

test("eventsFor: a goal only when the score goes up, a correction down does not play it", () => {
  const rules = [{ var: "local.goles", when: "increase", event: "gol" }, { var: "periodo", when: "change", event: "periodo" }, { var: "local.faltas", when: "decrease", event: "baja" }];
  assert.deepEqual(A.eventsFor(rules, { "local.goles": 1 }, { "local.goles": 2 }), ["gol"]);
  assert.deepEqual(A.eventsFor(rules, { "local.goles": 2 }, { "local.goles": 1 }), []);
  assert.deepEqual(A.eventsFor(rules, { "local.goles": 2 }, { "local.goles": 2 }), []);
  assert.deepEqual(A.eventsFor(rules, { periodo: "1T" }, { periodo: "2T" }), ["periodo"]);
  assert.deepEqual(A.eventsFor(rules, { "local.faltas": 3 }, { "local.faltas": 2 }), ["baja"]);
  assert.deepEqual(A.eventsFor(rules, { "local.goles": "1" }, { "local.goles": "2" }), [], "text is not a number");
  assert.deepEqual(A.eventsFor([rules[0], rules[0]], { "local.goles": 0 }, { "local.goles": 1 }), ["gol"], "no duplicates");
});

test("the engine file is plain ES2015 (it runs in the pages of streaming apps)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/overlay-anim.cjs", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(src, /\?\.[A-Za-z_\[(]|\?\?|\.\.\.[A-Za-z_{\[]|=>|`/, "no optional chaining, nullish, spread, arrows or templates");
});
