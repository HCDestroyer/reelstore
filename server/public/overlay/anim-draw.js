/*
 * Draws an animation of the library inside a zone of the output page (design/animations-plan.md, phase 2). ES2015, no libraries: it runs inside the
 * browsers of streaming apps. The engine that says what a motion looks like at a moment is OverlayAnim (anim.js); this file only turns that into DOM.
 *
 *   var inst = AnimDraw.mount(zoneEl, content, zone, provider);   provider() -> { vars, clocks, events, now }
 *   inst.start();            the layer was shown: play "in", then "loop"
 *   inst.leave() -> ms       the layer is going away: play "out"; returns how long it takes
 *   inst.destroy();
 *
 * Texts are drawn with textContent only. Animations start when THIS page shows the layer (a few hundred ms of difference between two outputs is
 * invisible for an entrance); what they show (variables, clocks) always comes from the server's state, so every output agrees on that.
 */
(function () {
  "use strict";
  var FONTS = { sans: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif", serif: "Georgia, 'Times New Roman', serif", mono: "ui-monospace, Menlo, Consolas, monospace" };
  // The cut shapes of a box (percent of the element): the pointed ends of a scoreboard segment.
  var CLIPS = {
    arrowR: "polygon(0 0, 88% 0, 100% 50%, 88% 100%, 0 100%)",
    arrowL: "polygon(12% 0, 100% 0, 100% 100%, 12% 100%, 0 50%)",
    slantR: "polygon(0 0, 100% 0, 90% 100%, 0 100%)",
    slantL: "polygon(10% 0, 100% 0, 100% 100%, 0 100%)",
    parallelogram: "polygon(10% 0, 100% 0, 90% 100%, 0 100%)"
  };
  var live = [];
  var raf = null;
  // Light mode (the link says `?para=camerafi` or `?ligero=1`): a phone that decodes, draws and broadcasts at once gets about 12 pictures a second
  // instead of 60, which is plenty for a graphic and a third of the work.
  var LIGHT = /[?&](para=camerafi|ligero=1)(&|$)/.test(location.search);
  var stats = { frames: 0, light: LIGHT };

  function now() { return Date.now(); }

  function schedule() {
    if (raf !== null || !live.length) return;
    var run = function () {
      raf = null;
      stats.frames++;
      for (var i = 0; i < live.length; i++) live[i].frame();
      if (live.length) raf = LIGHT || !window.requestAnimationFrame ? setTimeout(run, LIGHT ? 83 : 40) : window.requestAnimationFrame(run);
    };
    raf = LIGHT || !window.requestAnimationFrame ? setTimeout(run, LIGHT ? 83 : 40) : window.requestAnimationFrame(run);
  }

  function mount(zoneEl, content, zone, provider) {
    var A = window.OverlayAnim;
    var els = {};
    var texts = [];
    var motions = content.motions || {};
    var inst = { destroyed: false, startedAt: null, outAt: null, active: {}, lastVars: null, seenEvents: null, height: 0, width: 0 };

    zoneEl.style.overflow = "visible";
    for (var i = 0; i < content.elements.length; i++) {
      var d = content.elements[i];
      var e = document.createElement("div");
      var s = e.style;
      s.position = "absolute";
      s.left = d.x + "%";
      s.top = d.y + "%";
      s.width = d.w + "%";
      s.height = d.h + "%";
      s.boxSizing = "border-box";
      if (d.bg) s.background = d.gradient ? "linear-gradient(" + d.gradient.angle + "deg, " + d.bg + ", " + d.gradient.to + ")" : d.bg;
      if (d.clip && CLIPS[d.clip]) s.clipPath = CLIPS[d.clip];
      if (d.skew) e.__skew = d.skew;
      if (d.bgParam && content.params && typeof content.params["p." + d.bgParam] === "string") s.background = content.params["p." + d.bgParam];
      if (d.radius) e.__radius = d.radius;
      s.opacity = String(d.opacity);
      s.willChange = "transform, opacity";
      if (d.type === "image") {
        // The picture comes from an image parameter the person filled in; with none chosen the element stays empty.
        var url = content.images && content.images["p." + d.imageParam];
        if (url) {
          var img = document.createElement("img");
          img.alt = "";
          img.draggable = false;
          img.style.width = "100%";
          img.style.height = "100%";
          img.style.display = "block";
          img.style.objectFit = d.fit || "contain";
          img.src = url;
          e.appendChild(img);
        }
      }
      if (d.type === "text") {
        s.display = "flex";
        s.alignItems = "center";
        s.justifyContent = d.style.align === "left" ? "flex-start" : d.style.align === "right" ? "flex-end" : "center";
        s.color = d.style.color;
        s.fontWeight = d.style.weight;
        s.fontStyle = d.style.italic ? "italic" : "normal";
        s.fontFamily = FONTS[d.style.font] || FONTS.sans;
        s.whiteSpace = "nowrap";
        s.overflow = "hidden";
        s.lineHeight = "1.1";
        e.__size = d.style.size;
        e.__tpl = d.text;
        texts.push(e);
      }
      // a bar that fills with a variable or a clock: scaled from its left edge
      if (d.type === "box" && d.fill) { e.__fill = d.fill; s.transformOrigin = "0 50%"; }
      e.__base = d.opacity;
      els[d.id] = e;
      zoneEl.appendChild(e);
    }
    // Before the layer is shown nothing may flash on its own: the entrance sets the first picture.
    inst.hideAll = function (on) { for (var id in els) els[id].style.visibility = on ? "hidden" : ""; };
    inst.hideAll(true);

    function vars() {
      var p = provider();
      var out = {};
      for (var d0 in content.vars) out[d0] = content.vars[d0];
      for (var k in p.vars) out[k] = p.vars[k];
      for (var q in content.params) out[q] = content.params[q];
      var clocks = {};
      for (var c0 = 0; c0 < (content.clocks || []).length; c0++) {
        var decl = content.clocks[c0];
        // a name counts up from 0; { name, dir: "down", limitMs } is a countdown that reads its limit until it is started
        clocks[typeof decl === "string" ? decl : decl.name] = typeof decl === "string" ? A.freshClock(1, null, 0) : A.freshClock(decl.dir === "down" ? -1 : 1, decl.limitMs, decl.dir === "down" ? decl.limitMs : 0);
      }
      for (var c1 in p.clocks) clocks[c1] = p.clocks[c1];
      return { vars: out, clocks: clocks, events: p.events || {}, now: p.now };
    }

    function play(name) {
      if (motions.events && motions.events[name]) inst.active[name] = now();
    }

    // The values of every element at this moment: the entrance (held at its end), the loop over it, a way out over everything, events over all.
    function values(t) {
      var v = {};
      var merge = function (sampled) {
        for (var id in sampled) { if (!v[id]) v[id] = {}; for (var prop in sampled[id]) v[id][prop] = sampled[id][prop]; }
      };
      if (inst.startedAt !== null) {
        if (motions["in"]) { var ph = A.playhead(motions["in"], inst.startedAt, t, false); merge(A.sampleAnimation(motions["in"], ph.t)); }
        var inEnd = inst.startedAt + (motions["in"] ? motions["in"].durationMs : 0);
        if (motions.loop && t >= inEnd && inst.outAt === null) merge(A.sampleAnimation(motions.loop, A.playhead(motions.loop, inEnd, t, true).t));
        for (var name in inst.active) {
          var evPh = A.playhead(motions.events[name], inst.active[name], t, false);
          if (evPh.done) delete inst.active[name];
          else merge(A.sampleAnimation(motions.events[name], evPh.t));
        }
        if (inst.outAt !== null && motions.out) merge(A.sampleAnimation(motions.out, A.playhead(motions.out, inst.outAt, t, false).t));
      }
      return v;
    }

    inst.frame = function () {
      if (inst.destroyed) return;
      var p = vars();
      // texts follow the variables and the clocks
      for (var i = 0; i < texts.length; i++) {
        var shown = A.renderText(texts[i].__tpl, p.vars, p.clocks, p.now);
        if (texts[i].textContent !== shown) { texts[i].textContent = shown; texts[i].__dirty = true; }
      }
      // a text's size is a percent of the zone's height (in pixels, so it needs no newer CSS than the old browsers have)
      var h = zoneEl.clientHeight;
      var zw = zoneEl.clientWidth;
      if (h !== inst.height || zw !== inst.width) {
        inst.width = zw;
        // a rounded corner is a percent of the SHORTER side of the element, so a pill is a pill whatever its shape
        for (var rid in els) if (els[rid].__radius) els[rid].style.borderRadius = Math.min(els[rid].offsetWidth, els[rid].offsetHeight) * els[rid].__radius / 100 + "px";
        inst.height = h;
        for (var j = 0; j < texts.length; j++) { texts[j].style.fontSize = (texts[j].__size / 100) * h + "px"; texts[j].__dirty = true; }
      }
      // A text that does not fit its box (a long team name, a tall narrow zone) shrinks to fit instead of being cut: down to 20 % of its size.
      // (and again twice a second: a font that loads late or a layout that settles changes the widths without any text changing)
      var stamp = now();
      var sweep = stamp - (inst.lastFit || 0) > 500;
      if (sweep) inst.lastFit = stamp;
      for (var q = 0; q < texts.length; q++) {
        var te = texts[q];
        if (!te.__dirty && !sweep) continue;
        te.__dirty = false;
        var base = (te.__size / 100) * h;
        te.style.fontSize = base + "px";
        // measured with the text pushed to the left: content that overflows to the left (right-aligned or centred) is not counted by scrollWidth otherwise
        var justify = te.style.justifyContent;
        te.style.justifyContent = "flex-start";
        var needed = te.scrollWidth;
        te.style.justifyContent = justify;
        if (te.clientWidth > 4 && needed > te.clientWidth + 1) te.style.fontSize = Math.max(base * 0.2, base * (te.clientWidth / needed) * 0.97) + "px";
      }
      // events: a rule fires when a variable changes; a button of the control fires a named one
      if (inst.lastVars !== null && content.rules) {
        var fired = A.eventsFor(content.rules, inst.lastVars, p.vars);
        for (var f = 0; f < fired.length; f++) play(fired[f]);
      }
      inst.lastVars = p.vars;
      var counters = p.events;
      if (inst.seenEvents === null) {
        inst.seenEvents = {};
        for (var n0 in counters) inst.seenEvents[n0] = counters[n0].n;
      } else {
        for (var n1 in counters) {
          var seen = inst.seenEvents[n1] || 0;
          if (counters[n1].n > seen) { inst.seenEvents[n1] = counters[n1].n; if (p.now - counters[n1].at < 10000) play(n1); }
        }
      }
      var vals = values(now());
      for (var id in els) {
        var css = A.cssOf(vals[id]);
        var transform = css.transform;
        if (els[id].__fill) {
          var f = els[id].__fill;
          var raw = f.clock !== undefined ? (p.clocks[f.clock] ? A.clockValue(p.clocks[f.clock], p.now) / 1000 : 0) : (typeof p.vars[f.var] === "number" ? p.vars[f.var] : Number(p.vars[f.var]) || 0);
          var frac = (raw - f.min) / (f.max - f.min);
          frac = frac < 0 ? 0 : frac > 1 ? 1 : frac;
          transform = (transform ? transform + " " : "") + "scaleX(" + frac + ")";
        }
        if (els[id].__skew) transform = "skewX(" + els[id].__skew + "deg)" + (transform ? " " + transform : "");
        els[id].style.transform = transform;
        els[id].style.opacity = String(els[id].__base * (css.opacity === null ? 1 : css.opacity));
        els[id].style.filter = css.blur ? "blur(" + css.blur + "px)" : "";
      }
    };

    inst.start = function () {
      inst.startedAt = now();
      inst.outAt = null;
      inst.active = {};
      inst.hideAll(false);
      inst.frame();
    };

    inst.leave = function () {
      if (inst.startedAt === null || inst.outAt !== null) return motions.out ? motions.out.durationMs : 0;
      inst.outAt = now();
      return motions.out ? motions.out.durationMs : 0;
    };

    inst.destroy = function () {
      inst.destroyed = true;
      var k = live.indexOf(inst);
      if (k >= 0) live.splice(k, 1);
      for (var id in els) if (els[id].parentNode) els[id].parentNode.removeChild(els[id]);
    };

    live.push(inst);
    schedule();
    return inst;
  }

  window.AnimDraw = { mount: mount, stats: stats };
})();
