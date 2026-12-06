/*
 * The rules of an overlay that do not depend on anything else: which slide of a layer is on screen at a given time, when that
 * changes next, and what each control command does to the live state.
 *
 * It is ONE file used in two places: the server (tests, commands, the timeline) and the overlay page that OBS and the phone apps
 * open. That page runs in whatever browser the streaming app embeds, some of them old: plain ES2015, no `?.`, no `??`, no spread
 * of objects, no modules (hence .cjs and a wrapper that works with both `require` and a <script> tag).
 *
 * Time is always milliseconds since the epoch of the SERVER's clock; the page corrects its own clock with the offset the server tells.
 *
 * Shapes (validated in overlay-model.js):
 *   layer = { id, timing: { mode, delayMs, everyMs, gapMs }, slides: [{ id, durationMs, contents }] }
 *   state = { enabled, epoch, triggeredAt, triggerSlide }     (the live state of one layer)
 *   view  = { visible, slide, since, until, forced }          (slide = index; until = null when it has no end)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OverlayCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var HIDDEN = { visible: false, slide: null, since: null, until: null, forced: false };

  function mod(a, n) {
    return ((a % n) + n) % n;
  }

  function total(slides, gap) {
    var sum = 0;
    for (var i = 0; i < slides.length; i++) sum += slides[i].durationMs + gap;
    return sum;
  }

  /** The showing a person asked for (Show now, a scene, a manual layer): the slides one after another, from `triggerSlide`. */
  function forcedView(layer, st, now) {
    var slides = layer.slides;
    var start = st.triggeredAt;
    if (now < start) return null;
    var at = start;
    for (var i = st.triggerSlide || 0; i < slides.length; i++) {
      var d = slides[i].durationMs;
      // 0 = stays until someone hides it (the last slide of a waiting screen).
      if (d === 0) return { visible: true, slide: i, since: at, until: null, forced: true };
      if (now < at + d) return { visible: true, slide: i, since: at, until: at + d, forced: true };
      at += d;
    }
    // The sequence is over. A manual layer set to loop starts again from its first slide and goes on until someone hides it.
    if (layer.timing.mode === "manual" && layer.timing.repeat === "loop" && slides.length > 0) return loopedView(slides, at, now);
    return null;
  }

  /** The slides again and again from `at` (when the first pass ended); a last slide of 0 s stays until it is hidden. */
  function loopedView(slides, at, now) {
    var sum = 0;
    var stays = slides[slides.length - 1].durationMs === 0;
    for (var i = 0; i < slides.length; i++) sum += slides[i].durationMs;
    if (!stays && sum <= 0) return null;
    var rel = now - at;
    var pos = stays ? Math.min(rel, sum) : mod(rel, sum);
    var base = now - pos; // where the pass that is on screen began
    var acc = 0;
    for (var j = 0; j < slides.length; j++) {
      var d = slides[j].durationMs;
      if (d === 0) return { visible: true, slide: j, since: base + acc, until: null, forced: true };
      if (pos < acc + d) return { visible: true, slide: j, since: base + acc, until: base + acc + d, forced: true };
      acc += d;
    }
    return null;
  }

  /**
   * "Only once" for a layer that appears by itself (always / cycle / recurring): the moment its single pass is over, or -1 when it never
   * gets one (its calendar never opens), or null when it repeats. The pass begins when the layer was switched on or restarted, or at the
   * first opening of its calendar after that.
   */
  function passEnd(layer, st) {
    var t = layer.timing;
    if (t.mode === "manual" || t.repeat !== "once") return null;
    var start = st.epoch;
    if (layer.schedule && !inSchedule(layer.schedule, start)) {
      start = nextScheduleFlip(layer.schedule, start);
      if (start === null) return -1;
    }
    var slides = layer.slides;
    if (slides.length === 0) return -1;
    if (t.mode === "always") return start + total(slides, 0);
    if (t.mode === "cycle") return start + total(slides, t.gapMs || 0);
    return start + (t.delayMs || 0) + Math.min(slides[0].durationMs, t.everyMs);
  }

  // ---------------------------------------------------------------------------------------------------- calendar schedule
  //
  // layer.schedule limits when a layer may appear BY ITSELF (always / cycle / recurring): between `from` and `to` (epoch ms), on some
  // weekdays (0 = Sunday), inside a daily window (minutes since midnight; start > end means overnight, belonging to the day it starts).
  // A person pressing "show" and a manual layer ignore it. The clock is the server's, shifted by a fixed `utcOffsetMin` (no daylight saving).

  var DAY_MS = 86400000;

  function dayAllowed(sc, weekday) {
    return !sc.days || sc.days.length === 0 || sc.days.indexOf(weekday) >= 0;
  }

  function inSchedule(sc, t) {
    if (!sc) return true;
    if (sc.from !== null && sc.from !== undefined && t < sc.from) return false;
    if (sc.to !== null && sc.to !== undefined && t >= sc.to) return false;
    var local = t + (sc.utcOffsetMin || 0) * 60000;
    var dayIndex = Math.floor(local / DAY_MS);
    var ms = local - dayIndex * DAY_MS;
    var weekday = mod(dayIndex + 4, 7); // 1970-01-01 was a Thursday
    var d = sc.daily;
    if (!d) return dayAllowed(sc, weekday);
    var start = d.start * 60000;
    var end = d.end * 60000;
    if (start < end) return dayAllowed(sc, weekday) && ms >= start && ms < end;
    return (dayAllowed(sc, weekday) && ms >= start) || (dayAllowed(sc, mod(weekday + 6, 7)) && ms < end);
  }

  /** The next moment (> t) at which `inSchedule` changes, or null when it never does. */
  function nextScheduleFlip(sc, t) {
    var was = inSchedule(sc, t);
    var best = null;
    var consider = function (x) {
      if (x !== null && x !== undefined && x > t && (best === null || x < best) && inSchedule(sc, x) !== was) best = x;
    };
    consider(sc.from);
    consider(sc.to);
    var offset = (sc.utcOffsetMin || 0) * 60000;
    var midnight = Math.floor((t + offset) / DAY_MS) * DAY_MS - offset; // the instant of today's local midnight
    for (var k = -1; k <= 8; k++) {
      var m = midnight + k * DAY_MS;
      consider(m);
      if (sc.daily) {
        consider(m + sc.daily.start * 60000);
        consider(m + sc.daily.end * 60000);
      }
    }
    return best;
  }

  /** What is on screen now. */
  function layerView(layer, st, now) {
    var slides = layer.slides;
    var n = slides.length;
    if (!st || !st.enabled || n === 0) return HIDDEN;
    if (st.triggeredAt !== null && st.triggeredAt !== undefined) {
      var forced = forcedView(layer, st, now);
      if (forced) return forced;
    }
    var t = layer.timing;
    var i;
    if (t.mode === "manual") return HIDDEN;
    if (layer.schedule && !inSchedule(layer.schedule, now)) return HIDDEN;
    var ends = passEnd(layer, st);
    if (ends !== null && now >= ends) return HIDDEN;
    if (t.mode === "always") {
      if (n === 1) return { visible: true, slide: 0, since: st.epoch, until: null, forced: false };
      var cycle = total(slides, 0);
      var pos = mod(now - st.epoch, cycle);
      var acc = 0;
      for (i = 0; i < n; i++) {
        if (pos < acc + slides[i].durationMs) return { visible: true, slide: i, since: now - (pos - acc), until: now - (pos - acc) + slides[i].durationMs, forced: false };
        acc += slides[i].durationMs;
      }
    }
    if (t.mode === "cycle") {
      var gap = t.gapMs || 0;
      var period = total(slides, gap);
      var p = mod(now - st.epoch, period);
      var a = 0;
      for (i = 0; i < n; i++) {
        var d = slides[i].durationMs;
        if (p >= a && p < a + d) return { visible: true, slide: i, since: now - (p - a), until: now - (p - a) + d, forced: false };
        a += d + gap;
      }
      return HIDDEN;
    }
    if (t.mode === "recurring") {
      var every = t.everyMs;
      var rel = now - st.epoch - (t.delayMs || 0);
      if (rel < 0) return HIDDEN;
      var k = Math.floor(rel / every);
      var inside = rel - k * every;
      var idx = k % n;
      var dur = Math.min(slides[idx].durationMs, every);
      if (inside < dur) {
        var since = st.epoch + (t.delayMs || 0) + k * every;
        return { visible: true, slide: idx, since: since, until: since + dur, forced: false };
      }
    }
    return HIDDEN;
  }

  /** The next moment (> now) at which `layerView` gives something different, or null when it never changes again. */
  function nextChange(layer, st, now) {
    var slides = layer.slides;
    var n = slides.length;
    if (!st || !st.enabled || n === 0) return null;
    var best = null;
    var consider = function (x) {
      if (x !== null && x > now && (best === null || x < best)) best = x;
    };
    var hasForced = st.triggeredAt !== null && st.triggeredAt !== undefined;
    if (hasForced) {
      var f = forcedView(layer, st, now);
      if (f) {
        consider(f.until);
        // The forced showing hides the schedule: its end is also when the schedule shows again, which the rest decides.
        if (f.until === null) return best;
        return scheduleChangeAfter(layer, st, f.until, best);
      }
      if (now < st.triggeredAt) consider(st.triggeredAt);
    }
    return scheduleChangeAfter(layer, st, now, best);
  }

  /** The change of the layer's own schedule after `from`; a layer that appears only once has nothing after its pass. */
  function scheduleChangeAfter(layer, st, from, best) {
    var end = passEnd(layer, st);
    if (end === null) return calendarChangeAfter(layer, st, from, best);
    if (end < 0 || from >= end) return best;
    var c = calendarChangeAfter(layer, st, from, null);
    if (c === null || c > end) c = end;
    return best === null || c < best ? c : best;
  }

  /** The change of the layer's own schedule after `from`: its timing, cut by the calendar schedule when it has one. */
  function calendarChangeAfter(layer, st, from, best) {
    var sc = layer.schedule;
    if (!sc || layer.timing.mode === "manual") return timingChangeAfter(layer, st, from, best);
    var flip = nextScheduleFlip(sc, from);
    // Outside the calendar nothing appears by itself until it opens; inside, the timing runs and the calendar may close it.
    var cand = inSchedule(sc, from) ? timingChangeAfter(layer, st, from, null) : null;
    if (flip !== null && (cand === null || flip < cand)) cand = flip;
    if (cand !== null && (best === null || cand < best)) best = cand;
    return best;
  }

  /** The change of the plain timing after `from` (the layer is not being forced at that moment). */
  function timingChangeAfter(layer, st, from, best) {
    var slides = layer.slides;
    var n = slides.length;
    var t = layer.timing;
    var cand = null;
    var i;
    if (t.mode === "always") {
      if (n === 1) return best;
      var cycle = total(slides, 0);
      var pos = mod(from - st.epoch, cycle);
      var acc = 0;
      for (i = 0; i < n; i++) {
        acc += slides[i].durationMs;
        if (pos < acc) {
          cand = from - pos + acc;
          break;
        }
      }
    } else if (t.mode === "cycle") {
      var gap = t.gapMs || 0;
      var period = total(slides, gap);
      var p = mod(from - st.epoch, period);
      var base = from - p;
      var a = 0;
      for (i = 0; i < n; i++) {
        var d = slides[i].durationMs;
        // Boundaries of slide i: its start, its end; the gap after it ends where the next slide starts.
        if (p < a) {
          cand = base + a;
          break;
        }
        if (p < a + d) {
          cand = base + a + d;
          break;
        }
        if (gap > 0 && p < a + d + gap) {
          cand = base + a + d + gap;
          break;
        }
        a += d + gap;
      }
      if (cand === null) cand = base + period;
    } else if (t.mode === "recurring") {
      var every = t.everyMs;
      var delay = t.delayMs || 0;
      var rel = from - st.epoch - delay;
      if (rel < 0) cand = st.epoch + delay;
      else {
        var k = Math.floor(rel / every);
        var inside = rel - k * every;
        var dur = Math.min(slides[k % n].durationMs, every);
        cand = inside < dur ? st.epoch + delay + k * every + dur : st.epoch + delay + (k + 1) * every;
      }
    }
    if (cand !== null && (best === null || cand < best)) best = cand;
    return best;
  }

  /**
   * The windows in which the layer is visible between `from` and `to`: [{ start, end, slide, forced }].
   * It walks the boundaries `nextChange` finds, so it is exact and cheap; the panel draws its timeline from it.
   */
  function timeline(layer, st, from, to) {
    var out = [];
    var at = from;
    var guard = 0;
    while (at < to && guard++ < 5000) {
      var v = layerView(layer, st, at);
      var next = nextChange(layer, st, at);
      var end = next === null ? to : Math.min(next, to);
      if (v.visible) {
        var last = out[out.length - 1];
        if (last && last.end === at && last.slide === v.slide && last.forced === v.forced) last.end = end;
        else out.push({ start: at, end: end, slide: v.slide, forced: v.forced });
      }
      if (next === null) break;
      at = next;
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------------ live state and commands

  function freshState(now) {
    return { enabled: true, epoch: now, triggeredAt: null, triggerSlide: 0 };
  }

  /** Makes sure every layer has a live state and removes the state of layers that are gone. Returns true when it changed anything. */
  function ensureLive(overlay, now) {
    var changed = false;
    if (!overlay.live) {
      overlay.live = { layers: {}, scene: null };
      changed = true;
    }
    var ids = {};
    for (var i = 0; i < overlay.layers.length; i++) {
      var id = overlay.layers[i].id;
      ids[id] = true;
      if (!overlay.live.layers[id]) {
        overlay.live.layers[id] = freshState(now);
        changed = true;
      }
    }
    for (var key in overlay.live.layers) {
      if (!ids[key]) {
        delete overlay.live.layers[key];
        changed = true;
      }
    }
    return changed;
  }

  function findLayer(overlay, id) {
    for (var i = 0; i < overlay.layers.length; i++) if (overlay.layers[i].id === id) return overlay.layers[i];
    return null;
  }

  /** Start offset of slide `j` inside one repetition of an `always` / `cycle` layer. */
  function offsetOf(layer, j, gap) {
    var acc = 0;
    for (var i = 0; i < j; i++) acc += layer.slides[i].durationMs + gap;
    return acc;
  }

  /** Moves the schedule so that the next showing starts right now (the `next` command). */
  function skipToNext(layer, st, now) {
    var t = layer.timing;
    var n = layer.slides.length;
    if (st.triggeredAt !== null && st.triggeredAt !== undefined) {
      var f = forcedView(layer, st, now);
      if (f && f.slide + 1 < n) {
        st.triggeredAt = now;
        st.triggerSlide = f.slide + 1;
        return;
      }
      st.triggeredAt = null; // the forced showing was at its last slide: back to the schedule
    }
    if (t.mode === "manual") {
      st.triggeredAt = now;
      st.triggerSlide = 0;
      return;
    }
    // The next showing starts after the one that is on screen (if any) has ended.
    var plain = { enabled: true, epoch: st.epoch, triggeredAt: null, triggerSlide: 0 };
    var current = layerView(layer, plain, now);
    if (current.visible && current.until === null) return; // a fixed layer has nothing to skip to
    var from = current.visible ? current.until : now + 1;
    var windows = timeline(layer, plain, from, from + 7 * 24 * 3600 * 1000);
    if (!windows.length) return;
    var w = windows[0];
    if (t.mode === "recurring") {
      var k = Math.round((w.start - st.epoch - (t.delayMs || 0)) / t.everyMs);
      st.epoch = now - (t.delayMs || 0) - k * t.everyMs;
    } else {
      var gap = t.mode === "cycle" ? t.gapMs || 0 : 0;
      st.epoch = now - offsetOf(layer, w.slide, gap);
    }
  }

  // ------------------------------------------------------------------------------------------------ the control's buttons
  //
  // A layer or a scene may have a `pad` { label, color, hidden } that changes how its button looks in the control (never what it does), and the
  // overlay has a `controlOrder` { layers: [ids], scenes: [ids] } for the order of the buttons (the order of `layers` is the stacking, not this).

  var PAD_COLORS = { green: "#19b985", blue: "#0ea5e9", purple: "#8b5cf6", pink: "#ec4899", orange: "#f59e0b", teal: "#14b8a6", red: "#ef4444", gray: "#64748b" };
  var PAD_LABEL_MAX = 40;

  /** The ids of `list` in the order the control shows them: the saved order first, then the rest as they come. */
  function padOrder(overlay, kind) {
    var list = kind === "scene" ? overlay.scenes || [] : overlay.layers;
    var saved = (overlay.controlOrder && overlay.controlOrder[kind === "scene" ? "scenes" : "layers"]) || [];
    var have = {};
    var out = [];
    var i;
    for (i = 0; i < list.length; i++) have[list[i].id] = true;
    for (i = 0; i < saved.length; i++) {
      if (have[saved[i]]) {
        out.push(saved[i]);
        have[saved[i]] = false;
      }
    }
    for (i = 0; i < list.length; i++) if (have[list[i].id]) out.push(list[i].id);
    return out;
  }

  /** `pad` command: { kind: "layer" | "scene", id, label?, color?, hidden?, move?: -1 | 1 }. Only looks, never behaviour. */
  function applyPad(overlay, cmd) {
    var kind = cmd.kind === "scene" ? "scene" : cmd.kind === "layer" ? "layer" : null;
    if (!kind) return { ok: false, error: "kind must be layer or scene" };
    var list = kind === "scene" ? overlay.scenes || [] : overlay.layers;
    var item = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === cmd.id) item = list[i];
    if (!item) return { ok: false, error: kind + " not found" };
    var pad = { label: item.pad && item.pad.label ? item.pad.label : null, color: item.pad && item.pad.color ? item.pad.color : null, hidden: !!(item.pad && item.pad.hidden) };
    if (Object.prototype.hasOwnProperty.call(cmd, "label")) {
      if (cmd.label !== null && typeof cmd.label !== "string") return { ok: false, error: "label must be text" };
      var label = cmd.label === null ? "" : cmd.label.trim();
      if (label.length > PAD_LABEL_MAX) return { ok: false, error: "label may have at most " + PAD_LABEL_MAX + " characters" };
      pad.label = label === "" ? null : label;
    }
    if (Object.prototype.hasOwnProperty.call(cmd, "color")) {
      if (cmd.color !== null && !Object.prototype.hasOwnProperty.call(PAD_COLORS, cmd.color)) return { ok: false, error: "unknown colour" };
      pad.color = cmd.color;
    }
    if (Object.prototype.hasOwnProperty.call(cmd, "hidden")) {
      if (typeof cmd.hidden !== "boolean") return { ok: false, error: "hidden must be true or false" };
      pad.hidden = cmd.hidden;
    }
    if (cmd.move !== undefined) {
      if (cmd.move !== -1 && cmd.move !== 1) return { ok: false, error: "move must be -1 or 1" };
      var order = padOrder(overlay, kind);
      var at = order.indexOf(item.id);
      var to = at + cmd.move;
      if (to >= 0 && to < order.length) {
        var other = order[to];
        order[to] = order[at];
        order[at] = other;
      }
      overlay.controlOrder = overlay.controlOrder || {};
      overlay.controlOrder[kind === "scene" ? "scenes" : "layers"] = order;
    }
    if (pad.label === null && pad.color === null && !pad.hidden) delete item.pad;
    else item.pad = pad;
    return { ok: true, live: false, config: true };
  }

  /**
   * Applies one control command to `overlay.live`. Returns { ok, live, config } or { ok: false, error }.
   *   live   = the live state changed (everybody must be told)
   *   config = a text was edited (the stored overlay changed, so it must be saved)
   * Commands: toggle, show, hide (switches a scheduled layer off), next, reset, scene, text, pad (how a button looks).
   */
  function applyCommand(overlay, cmd, now) {
    if (!cmd || typeof cmd !== "object" || typeof cmd.cmd !== "string") return { ok: false, error: "a command is required" };
    ensureLive(overlay, now);
    var live = overlay.live;
    if (cmd.cmd === "pad") return applyPad(overlay, cmd);
    if (cmd.cmd === "scene") {
      var scene = null;
      for (var s = 0; s < (overlay.scenes || []).length; s++) if (overlay.scenes[s].id === cmd.sceneId) scene = overlay.scenes[s];
      if (!scene) return { ok: false, error: "scene not found" };
      for (var i = 0; i < overlay.layers.length; i++) {
        var layer = overlay.layers[i];
        var st = live.layers[layer.id];
        var on = scene.layers[layer.id] === true;
        st.enabled = on;
        st.epoch = now;
        st.triggeredAt = null;
        st.triggerSlide = 0;
        // A waiting screen or a spot has no schedule: putting it in a scene is what puts it on air.
        if (on && layer.timing.mode === "manual") st.triggeredAt = now;
      }
      live.scene = scene.id;
      return { ok: true, live: true, config: false };
    }
    var target = findLayer(overlay, cmd.layerId);
    if (!target) return { ok: false, error: "layer not found" };
    var state = live.layers[target.id];
    live.scene = null;
    if (cmd.cmd === "toggle") {
      var enabled = typeof cmd.enabled === "boolean" ? cmd.enabled : !state.enabled;
      if (enabled && !state.enabled) {
        state.epoch = now;
        state.triggeredAt = null;
        state.triggerSlide = 0;
      }
      state.enabled = enabled;
      return { ok: true, live: true, config: false };
    }
    if (cmd.cmd === "show") {
      state.enabled = true;
      state.triggeredAt = now;
      state.triggerSlide = Number.isInteger(cmd.slide) && cmd.slide >= 0 && cmd.slide < target.slides.length ? cmd.slide : 0;
      return { ok: true, live: true, config: false };
    }
    if (cmd.cmd === "hide") {
      state.triggeredAt = null;
      // A layer that is on air because of its schedule has nothing "triggered" to take away: hiding it means switching it off,
      // otherwise the button would do nothing. (A manual layer is on air only because it was shown, so it just goes.)
      if (target.timing.mode !== "manual") state.enabled = false;
      return { ok: true, live: true, config: false };
    }
    if (cmd.cmd === "next") {
      state.enabled = true;
      skipToNext(target, state, now);
      return { ok: true, live: true, config: false };
    }
    if (cmd.cmd === "reset") {
      state.epoch = now;
      state.triggeredAt = null;
      state.triggerSlide = 0;
      return { ok: true, live: true, config: false };
    }
    if (cmd.cmd === "text") {
      if (typeof cmd.text !== "string" || cmd.text.length > 500) return { ok: false, error: "text must be a string of at most 500 characters" };
      var zone = null;
      for (var z = 0; z < target.zones.length; z++) if (target.zones[z].id === cmd.zoneId) zone = target.zones[z];
      if (!zone || zone.role !== "text") return { ok: false, error: "zone not found or not a text zone" };
      var slide = null;
      if (cmd.slideId !== undefined) {
        for (var q = 0; q < target.slides.length; q++) if (target.slides[q].id === cmd.slideId) slide = target.slides[q];
        if (!slide) return { ok: false, error: "slide not found" };
      }
      var content = { type: "text", text: cmd.text };
      if (slide) slide.contents[zone.id] = content;
      else zone.content = content;
      return { ok: true, live: true, config: true };
    }
    return { ok: false, error: "unknown command" };
  }

  return { PAD_COLORS: PAD_COLORS, PAD_LABEL_MAX: PAD_LABEL_MAX, padOrder: padOrder, inSchedule: inSchedule, nextScheduleFlip: nextScheduleFlip, layerView: layerView, nextChange: nextChange, timeline: timeline, ensureLive: ensureLive, applyCommand: applyCommand, freshState: freshState };
});
