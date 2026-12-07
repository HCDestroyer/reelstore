/*
 * The animation engine of overlays (phase 1 of design/animations-plan.md): what an animation looks like at a moment, the live
 * variables its texts show, the match clock and the events a change of variables fires. Pure functions, no DOM, no timers.
 *
 * Like overlay-core.cjs it is ONE file for the server (tests, validation) and for the pages the streaming apps open, so it is plain
 * ES2015: no `?.`, no `??`, no object spread, no modules. Time is milliseconds; a page passes the SERVER's clock (its own corrected
 * with the offset the server tells), so every output agrees and a reconnecting one resumes in place.
 *
 * Shapes:
 *   track     = { el, prop, keys: [{ t, v, ease? }] }      numeric property of an element; keys sorted by t; the ease of a key
 *                                                            shapes the segment that STARTS at it
 *   animation = { durationMs, tracks: [track] }
 *   clock     = { running, baseMs, startedAt, dir: 1 | -1, limitMs: number | null }   (the live state, owned by the server)
 *   rule      = { var, when: "increase" | "decrease" | "change", event }             (a change of a variable plays an event)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OverlayAnim = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MAX_TRACKS = 64;
  var MAX_KEYS = 64;
  var MAX_DURATION_MS = 600000;
  var PROPS = ["x", "y", "scale", "scaleX", "scaleY", "rotate", "opacity", "blur", "skewX"];

  // ------------------------------------------------------------------ easing
  function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }

  function bounceOut(t) {
    var n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) { t -= 1.5 / d; return n * t * t + 0.75; }
    if (t < 2.5 / d) { t -= 2.25 / d; return n * t * t + 0.9375; }
    t -= 2.625 / d;
    return n * t * t + 0.984375;
  }

  var EASES = {
    linear: function (t) { return t; },
    in: function (t) { return t * t * t; },
    out: function (t) { var u = 1 - t; return 1 - u * u * u; },
    inout: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
    back: function (t) { var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
    bounce: bounceOut,
    step: function (t) { return t < 1 ? 0 : 1; }
  };

  function ease(name, t) {
    var f = EASES[name] || EASES.linear;
    t = clamp01(t);
    return f(t);
  }

  // ------------------------------------------------------------------ tracks
  // The value of a track at time t (ms from the start of the animation). Before the first key it holds the first value, after the
  // last one the last value.
  function sampleTrack(track, t) {
    var keys = track.keys;
    if (!keys.length) return null;
    if (t <= keys[0].t) return keys[0].v;
    var last = keys[keys.length - 1];
    if (t >= last.t) return last.v;
    var i = 0;
    while (i < keys.length - 1 && keys[i + 1].t <= t) i++;
    var a = keys[i], b = keys[i + 1];
    var span = b.t - a.t;
    if (span <= 0) return b.v;
    return a.v + (b.v - a.v) * ease(a.ease || "linear", (t - a.t) / span);
  }

  // All the values of an animation at `t`: { elementId: { prop: value } }.
  function sampleAnimation(anim, t) {
    var out = {};
    for (var i = 0; i < anim.tracks.length; i++) {
      var tr = anim.tracks[i];
      var v = sampleTrack(tr, t);
      if (v === null) continue;
      if (!out[tr.el]) out[tr.el] = {};
      out[tr.el][tr.prop] = v;
    }
    return out;
  }

  // Where the playhead is: `startedAt` is when the animation was triggered (null = not playing); `loop` repeats it.
  // Returns { t, done } with t in [0, durationMs].
  function playhead(anim, startedAt, now, loop) {
    if (startedAt === null || startedAt === undefined) return { t: 0, done: true, playing: false };
    var el = now - startedAt;
    if (el < 0) return { t: 0, done: false, playing: false };
    var d = anim.durationMs;
    if (d <= 0) return { t: 0, done: true, playing: false };
    if (loop) return { t: el % d, done: false, playing: true };
    if (el >= d) return { t: d, done: true, playing: false };
    return { t: el, done: false, playing: true };
  }

  // A CSS transform and opacity for the values of one element (the only things the pages animate: nothing forces a repaint of the canvas).
  function cssOf(values) {
    var v = values || {};
    var parts = [];
    if (v.x !== undefined || v.y !== undefined) parts.push("translate(" + (v.x || 0) + "%," + (v.y || 0) + "%)");
    if (v.rotate !== undefined) parts.push("rotate(" + v.rotate + "deg)");
    if (v.skewX !== undefined) parts.push("skewX(" + v.skewX + "deg)");
    var sx = v.scaleX !== undefined ? v.scaleX : v.scale;
    var sy = v.scaleY !== undefined ? v.scaleY : v.scale;
    if (sx !== undefined || sy !== undefined) parts.push("scale(" + (sx === undefined ? 1 : sx) + "," + (sy === undefined ? 1 : sy) + ")");
    return { transform: parts.join(" "), opacity: v.opacity === undefined ? null : clamp01(v.opacity), blur: v.blur === undefined ? null : Math.max(0, v.blur) };
  }

  // ------------------------------------------------------------------ validation (shared with the model of animations)
  function validateAnimation(a) {
    if (!a || typeof a !== "object") return "animation must be an object";
    if (typeof a.durationMs !== "number" || !isFinite(a.durationMs) || a.durationMs < 0 || a.durationMs > MAX_DURATION_MS) return "durationMs must be 0.." + MAX_DURATION_MS;
    if (!Array.isArray(a.tracks) || a.tracks.length > MAX_TRACKS) return "tracks must be a list of at most " + MAX_TRACKS;
    for (var i = 0; i < a.tracks.length; i++) {
      var tr = a.tracks[i];
      if (!tr || typeof tr.el !== "string" || !tr.el || tr.el.length > 64) return "track " + i + ": el must be a short string";
      if (PROPS.indexOf(tr.prop) < 0) return "track " + i + ": unknown property";
      if (!Array.isArray(tr.keys) || tr.keys.length < 1 || tr.keys.length > MAX_KEYS) return "track " + i + ": keys must be 1.." + MAX_KEYS;
      var prev = -1;
      for (var k = 0; k < tr.keys.length; k++) {
        var key = tr.keys[k];
        if (!key || typeof key.t !== "number" || !isFinite(key.t) || key.t < 0 || key.t > a.durationMs) return "track " + i + " key " + k + ": t outside the animation";
        if (key.t < prev) return "track " + i + " key " + k + ": keys must be in time order";
        if (typeof key.v !== "number" || !isFinite(key.v) || Math.abs(key.v) > 1e6) return "track " + i + " key " + k + ": v must be a finite number";
        if (key.ease !== undefined && !Object.prototype.hasOwnProperty.call(EASES, key.ease)) return "track " + i + " key " + k + ": unknown ease";
        prev = key.t;
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ the match clock
  // The server owns it. While running, the value is a function of the time, so a page needs no ticking from the server.
  function clockValue(clock, now) {
    var v = clock.baseMs;
    if (clock.running) v += clock.dir * (now - clock.startedAt);
    if (v < 0) v = 0;
    if (clock.limitMs !== null && clock.limitMs !== undefined && v > clock.limitMs) v = clock.limitMs;
    return v;
  }

  // When a running clock reaches its end (0 counting down, the limit counting up); null when it does not.
  function clockEndsAt(clock, now) {
    if (!clock.running) return null;
    var cur = clockValue(clock, now);
    if (clock.dir < 0) return cur <= 0 ? now : now + cur;
    if (clock.limitMs === null || clock.limitMs === undefined) return null;
    return cur >= clock.limitMs ? now : now + (clock.limitMs - cur);
  }

  function freshClock(dir, limitMs, startMs) {
    return { running: false, baseMs: startMs || 0, startedAt: 0, dir: dir < 0 ? -1 : 1, limitMs: limitMs === undefined ? null : limitMs };
  }

  // start | stop | set (ms) | add (+/- ms) | reset. Returns a NEW clock: the caller stores it.
  function clockCommand(clock, cmd, now) {
    var c = { running: clock.running, baseMs: clock.baseMs, startedAt: clock.startedAt, dir: clock.dir, limitMs: clock.limitMs };
    if (cmd.cmd === "start") {
      if (!c.running) { c.baseMs = clockValue(clock, now); c.startedAt = now; c.running = true; }
    } else if (cmd.cmd === "stop") {
      if (c.running) { c.baseMs = clockValue(clock, now); c.running = false; }
    } else if (cmd.cmd === "set") {
      if (typeof cmd.ms !== "number" || !isFinite(cmd.ms) || cmd.ms < 0) return null;
      c.baseMs = c.limitMs !== null && c.limitMs !== undefined && cmd.ms > c.limitMs ? c.limitMs : cmd.ms;
      c.startedAt = now;
    } else if (cmd.cmd === "add") {
      // +/- some milliseconds on the clock as it reads now (a minute more, ten seconds less), kept inside 0 and the limit; a running clock keeps running.
      if (typeof cmd.ms !== "number" || !isFinite(cmd.ms) || Math.abs(cmd.ms) > 86400000) return null;
      var moved = clockValue(clock, now) + cmd.ms;
      if (moved < 0) moved = 0;
      if (c.limitMs !== null && c.limitMs !== undefined && moved > c.limitMs) moved = c.limitMs;
      c.baseMs = moved;
      c.startedAt = now;
    } else if (cmd.cmd === "reset") {
      c.baseMs = c.dir < 0 && c.limitMs !== null && c.limitMs !== undefined ? c.limitMs : 0;
      c.startedAt = now;
      c.running = false;
    } else return null;
    return c;
  }

  // mm:ss (the default), m:ss, mm:ss.t (tenths), ss, or h:mm:ss. A countdown shows the seconds it still has (rounded up, so it reads
  // 0:00 only when it has really ended); a clock that counts up shows the seconds it has completed.
  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  function formatClock(ms, fmt, dir) {
    if (ms < 0) ms = 0;
    var whole = dir < 0 ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
    var m = Math.floor(whole / 60), s = whole % 60;
    if (fmt === "ss") return String(whole);
    if (fmt === "m:ss") return m + ":" + pad2(s);
    if (fmt === "h:mm:ss") { var h = Math.floor(whole / 3600); return h + ":" + pad2(Math.floor(whole / 60) % 60) + ":" + pad2(s); }
    if (fmt === "mm:ss.t") {
      var tenths = dir < 0 ? Math.ceil(ms / 100) : Math.floor(ms / 100);
      var ws = Math.floor(tenths / 10);
      return pad2(Math.floor(ws / 60)) + ":" + pad2(ws % 60) + "." + (tenths % 10);
    }
    return pad2(m) + ":" + pad2(s);
  }

  // ------------------------------------------------------------------ variables in texts
  // `{{local.goles}}`, `{{clock}}`, `{{clock:mm:ss.t}}`. A name is letters, digits, `_`, `.` and `-`; anything else stays as typed, so a
  // text can never run anything: the result is always a string the page draws with textContent.
  var TOKEN = /\{\{\s*([A-Za-z0-9_.\-]+)(?::([A-Za-z0-9.:]+))?\s*\}\}/g;

  function variablesIn(text) {
    var names = [];
    String(text).replace(TOKEN, function (all, name) { if (names.indexOf(name) < 0) names.push(name); return all; });
    return names;
  }

  // vars = { "local.goles": 2, "local.nombre": "Tigres" }; clocks = { clock: clockObject }
  function renderText(text, vars, clocks, now) {
    return String(text).replace(TOKEN, function (all, name, fmt) {
      if (clocks && Object.prototype.hasOwnProperty.call(clocks, name)) {
        var c = clocks[name];
        return formatClock(clockValue(c, now), fmt || "mm:ss", c.dir);
      }
      if (vars && Object.prototype.hasOwnProperty.call(vars, name)) {
        var v = vars[name];
        return v === null || v === undefined ? "" : String(v);
      }
      return "";
    });
  }

  // ------------------------------------------------------------------ events from changes
  // Which events play when the variables go from `prev` to `next`: a goal when `local.goles` goes UP, not when it is corrected down.
  function eventsFor(rules, prev, next) {
    var out = [];
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      var a = prev[r.var], b = next[r.var];
      if (a === b) continue;
      var fire = false;
      if (r.when === "change") fire = true;
      else if (typeof a === "number" && typeof b === "number") fire = r.when === "increase" ? b > a : r.when === "decrease" ? b < a : false;
      if (fire && out.indexOf(r.event) < 0) out.push(r.event);
    }
    return out;
  }

  // ------------------------------------------------------------------ live commands (variables and clocks of an overlay)
  var NAME = /^[A-Za-z0-9_.\-]{1,40}$/;
  var RESERVED = { "__proto__": true, "constructor": true, "prototype": true, "hasOwnProperty": true, "toString": true };
  var MAX_VARS = 200;
  var MAX_CLOCKS = 40;
  // A use of an animation (a layer's zone, "<layer>:<zone>") has variables, clocks and events of its own: they are stored as "<scope>|<name>",
  // so two scoreboards never share a score. A command without a scope writes the shared (global) value every use falls back to.
  var SCOPE = /^[A-Za-z0-9_.\-]{1,40}:[A-Za-z0-9_.\-]{1,40}$/;
  function goodScope(scope) { return scope === undefined || scope === null || (typeof scope === "string" && SCOPE.test(scope)); }
  function scopedName(scope, name) { return scope ? scope + "|" + name : name; }
  /** The variables, clocks and events of one use out of the live dictionaries: the shared ones, overridden by that use's own. */
  function scopedView(dict, scope) {
    var out = {};
    var own = scope + "|";
    var k;
    for (k in dict) if (Object.prototype.hasOwnProperty.call(dict, k) && k.indexOf("|") < 0) out[k] = dict[k];
    for (k in dict) if (Object.prototype.hasOwnProperty.call(dict, k) && k.indexOf(own) === 0) out[k.slice(own.length)] = dict[k];
    return out;
  }
  var MAX_TEXT = 100;

  function goodName(name) { return typeof name === "string" && NAME.test(name) && !RESERVED[name]; }
  function count(o) { var n = 0; for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) n++; return n; }

  // { cmd: "var", name, value }  or  { cmd: "var", name, delta }  (a number, +1 / -1 for a score)
  // { cmd: "clock", name, action: "start" | "stop" | "set" | "reset" | "config", ms?, dir?, limitMs? }
  // Both live in overlay.live.vars / overlay.live.clocks. Returns { ok, live, config } like overlay-core's applyCommand.
  function applyLiveCommand(overlay, cmd, now) {
    if (!overlay.live) overlay.live = { layers: {}, scene: null };
    var live = overlay.live;
    if (!goodName(cmd.name)) return { ok: false, error: "name must be 1-40 letters, digits, _ . -" };
    if (!goodScope(cmd.scope)) return { ok: false, error: "scope must be <layer>:<zone>" };
    var key = scopedName(cmd.scope, cmd.name);
    if (cmd.cmd === "var") {
      if (!live.vars) live.vars = {};
      var has = Object.prototype.hasOwnProperty.call(live.vars, key);
      if (!has && count(live.vars) >= MAX_VARS) return { ok: false, error: "too many variables" };
      if (cmd.delta !== undefined) {
        if (typeof cmd.delta !== "number" || !isFinite(cmd.delta) || Math.abs(cmd.delta) > 1000) return { ok: false, error: "delta must be a number" };
        var cur = has && typeof live.vars[key] === "number" ? live.vars[key] : 0;
        var nextV = cur + cmd.delta;
        if (nextV < 0) nextV = 0;
        if (nextV > 100000) return { ok: false, error: "value out of range" };
        live.vars[key] = nextV;
      } else if (typeof cmd.value === "number" && isFinite(cmd.value) && Math.abs(cmd.value) <= 100000) {
        live.vars[key] = cmd.value;
      } else if (typeof cmd.value === "string" && cmd.value.length <= MAX_TEXT) {
        live.vars[key] = cmd.value;
      } else return { ok: false, error: "value must be a number or a text of at most " + MAX_TEXT + " characters" };
      return { ok: true, live: true, config: false };
    }
    if (cmd.cmd === "event") {
      // A named event for the animations on screen ("gol"): the pages play it when the counter goes up (and only if it is recent).
      if (!live.events) live.events = {};
      var had = Object.prototype.hasOwnProperty.call(live.events, key);
      if (!had && count(live.events) >= MAX_VARS) return { ok: false, error: "too many events" };
      live.events[key] = { n: (had ? live.events[key].n : 0) + 1, at: now };
      return { ok: true, live: true, config: false };
    }
    if (cmd.cmd === "clock") {
      if (!live.clocks) live.clocks = {};
      var clock = Object.prototype.hasOwnProperty.call(live.clocks, key) ? live.clocks[key] : null;
      if (cmd.action === "config" || !clock) {
        if (!clock && count(live.clocks) >= MAX_CLOCKS) return { ok: false, error: "too many clocks" };
        var dir = cmd.dir === -1 || cmd.dir === "down" ? -1 : 1;
        var limit = cmd.limitMs === undefined || cmd.limitMs === null ? null : cmd.limitMs;
        if (limit !== null && (typeof limit !== "number" || !isFinite(limit) || limit < 0 || limit > 86400000)) return { ok: false, error: "limitMs must be 0..86400000" };
        var start = dir < 0 && limit !== null ? limit : 0;
        if (cmd.action === "config" || cmd.dir !== undefined || cmd.limitMs !== undefined) { live.clocks[key] = freshClock(dir, limit, start); clock = live.clocks[key]; }
        else { live.clocks[key] = freshClock(1, null, 0); clock = live.clocks[key]; }
        if (cmd.action === "config") return { ok: true, live: true, config: false };
      }
      var next = clockCommand(clock, { cmd: cmd.action, ms: cmd.ms }, now);
      if (!next) return { ok: false, error: "clock action must be start, stop, set (ms), reset or config" };
      live.clocks[key] = next;
      return { ok: true, live: true, config: false };
    }
    return { ok: false, error: "unknown command" };
  }

  return {
    PROPS: PROPS, MAX_TRACKS: MAX_TRACKS, MAX_KEYS: MAX_KEYS, MAX_DURATION_MS: MAX_DURATION_MS,
    ease: ease, sampleTrack: sampleTrack, sampleAnimation: sampleAnimation, playhead: playhead, cssOf: cssOf, validateAnimation: validateAnimation,
    clockValue: clockValue, clockEndsAt: clockEndsAt, freshClock: freshClock, clockCommand: clockCommand, formatClock: formatClock,
    variablesIn: variablesIn, renderText: renderText, eventsFor: eventsFor, applyLiveCommand: applyLiveCommand, scopedView: scopedView, scopedName: scopedName, goodScope: goodScope
  };
});
