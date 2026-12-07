/*
 * The live panel of one animation (design/live-panel-plan.md, phase 2): a scoreboard's score, clock, teams and colours, all in one place,
 * opened from the "Panel" button of a pad in the control page. ES2015, no libraries (it runs in phone browsers).
 *
 *   ControlPanel.init({ send: fn(cmd, done), view: fn() -> view, now: fn() -> ms })
 *   ControlPanel.open(layerId, widgetIndex); ControlPanel.close(); ControlPanel.refresh();
 *
 * Everything is built from what the server says (the widget of the layer: controls, params, clocks), so it works for any animation.
 * Texts are set with textContent only. Commands are the ones of the control link: var, clock, event, param, paramsave, undo, show, hide.
 */
(function () {
  "use strict";
  var A = window.OverlayAnim;
  var host = null;
  var cfg = null;
  var cur = null; // { layerId, index, key }
  var dyn = null; // what refresh() updates

  var COLORS = ["#e11d48", "#f97316", "#facc15", "#16a34a", "#0ea5e9", "#2563eb", "#7c3aed", "#db2777", "#ffffff", "#94a3b8", "#334155", "#000000"];
  var PRESETS = [20, 30, 45, 90];
  var S = {
    close: "Cerrar", noAnimation: "Este overlay no tiene ninguna animación con panel.", undo: "Deshacer", show: "Mostrar", hide: "Ocultar", onAir: "En pantalla", off: "Oculto",
    score: "Marcador", clock: "Reloj", events: "Eventos", settings: "Ajustes",
    start: "Iniciar", stop: "Detener", reset: "Reiniciar", up: "Sube", down: "Baja", duration: "Duración",
    periods: "Periodo", set: "Poner", typed: "Escribe el tiempo", clear: "Borrar", addMin: "+1 min", subMin: "−1 min", addSec: "+10 s", subSec: "−10 s",
    extend: "Ampliar +1 min", team: "Equipo", typedName: "Nombre escrito", none: "(ninguno)", apply: "Aplicar", color: "Color",
    saveDefault: "Guardar como predeterminado", saveHelp: "Los cambios de aquí se quedan hasta que cambies de diseño; guárdalos para que sean el punto de partida.",
    nothing: "Esta animación no tiene nada que ajustar en vivo.", picture: "La imagen se elige en el diseñador.", min: "min",
    sending: "Enviando…", saved: "Guardado"
  };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function layerOf(v, id) {
    for (var i = 0; i < v.layers.length; i++) if (v.layers[i].id === id) return v.layers[i];
    return null;
  }
  function pairOf(key) {
    var i = key.indexOf(":");
    return { layerId: key.slice(0, i), zoneId: key.slice(i + 1) };
  }
  function clockName(c) { return typeof c === "string" ? c : c.name; }
  function declOf(widget, name) {
    for (var i = 0; i < widget.clocks.length; i++) if (clockName(widget.clocks[i]) === name) return widget.clocks[i];
    return null;
  }
  function clockNames(widget) {
    var names = [];
    var add = function (n) { if (names.indexOf(n) < 0) names.push(n); };
    widget.clocks.forEach(function (c) { add(clockName(c)); });
    widget.controls.forEach(function (c) { if (c.kind === "clock") add(c.clock); });
    return names;
  }
  // The clock as the screen sees it: the live one, or the declared start before anyone touched it.
  // a use's own value, else the shared one (what the output draws)
  function own(dict, widget, name) {
    if (!dict) return undefined;
    var k = widget.scope + "|" + name;
    if (Object.prototype.hasOwnProperty.call(dict, k)) return dict[k];
    if (Object.prototype.hasOwnProperty.call(dict, name)) return dict[name];
    return undefined;
  }
  function clockOf(widget, name) {
    var v = cfg.view();
    var live = own(v.clocks, widget, name);
    if (live !== undefined) return live;
    var d = declOf(widget, name);
    if (d && typeof d !== "string" && d.dir === "down") return A.freshClock(-1, d.limitMs, d.limitMs);
    var fromControl = null;
    widget.controls.forEach(function (c) { if (c.kind === "clock" && c.clock === name && c.dir) fromControl = c; });
    if (fromControl) return A.freshClock(fromControl.dir === "down" || fromControl.dir === -1 ? -1 : 1, fromControl.limitMs, fromControl.dir === "down" || fromControl.dir === -1 ? fromControl.limitMs : 0);
    return A.freshClock(1, null, 0);
  }

  function ensure() {
    if (host) return;
    host = el("div", "panel");
    host.id = "panel";
    host.setAttribute("role", "dialog");
    host.setAttribute("aria-modal", "true");
    host.hidden = true;
    document.body.appendChild(host);
    document.addEventListener("keydown", function (e) {
      if (host.hidden) return;
      if (e.key === "Escape") { close(); return; }
      // Shortcuts for a keyboard on the desk: space = clock start/stop, left and right arrows = a goal for the first and the second score.
      var t = e.target;
      var typing = t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA");
      if (typing || e.ctrlKey || e.metaKey || e.altKey || !dyn) return;
      if (e.key === " " && dyn.clocks.length) { e.preventDefault(); dyn.clocks[0].go.click(); }
      else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && dyn.scoreButtons.length) {
        var b = dyn.scoreButtons[e.key === "ArrowLeft" ? 0 : 1];
        if (b) { e.preventDefault(); b.click(); }
      }
    });
  }

  // The phone's Back button closes the panel instead of leaving the page (the same rule as every sheet of the admin panel).
  var pushed = false;
  window.addEventListener("popstate", function () {
    if (pushed && host && !host.hidden && !(history.state && history.state.rsPanel)) { pushed = false; hideNow(); }
  });

  function open(layerId, index) {
    ensure();
    if (!pushed && !solo()) {
      try { history.pushState({ rsPanel: 1 }, ""); pushed = true; } catch (e) {}
    }
    var v = cfg.view();
    var layer = layerOf(v, layerId);
    if (!layer || !layer.widgets || !layer.widgets[index || 0]) return;
    cur = { layerId: layerId, index: index || 0 };
    build();
    host.hidden = false;
    document.body.classList.add("paneled");
    refresh();
    var first = host.querySelector("button");
    if (first) first.focus();
  }

  var solo = function () { return !!cfg && cfg.view() && cfg.view().role === "score"; };

  /** The scorer's link: open the first animation that has a panel; with several, a row of buttons picks the one. */
  function openFirst() {
    var v = cfg.view();
    for (var i = 0; i < v.layers.length; i++) if (v.layers[i].widgets && v.layers[i].widgets.length) return open(v.layers[i].id, 0);
    ensure();
    host.hidden = false;
    host.textContent = "";
    host.appendChild(el("p", "pnote pempty", S.noAnimation));
  }

  function close() {
    if (!host || host.hidden || solo()) return;
    if (pushed) { pushed = false; try { history.back(); } catch (e) {} }
    hideNow();
  }
  function hideNow() {
    host.hidden = true;
    host.textContent = "";
    cur = null;
    dyn = null;
    document.body.classList.remove("paneled");
  }

  /** Sends a value to every zone that uses the animation (usually one). */
  function sendParams(widget, params, extra) {
    widget.uses.forEach(function (key) {
      var p = pairOf(key);
      var cmd = { cmd: "param", layerId: p.layerId, zoneId: p.zoneId, params: params };
      if (extra) for (var k in extra) cmd[k] = extra[k];
      cfg.send(cmd);
    });
  }

  function build() {
    var v = cfg.view();
    var layer = layerOf(v, cur.layerId);
    var widget = layer.widgets[cur.index];
    host.textContent = "";
    dyn = { scoreButtons: [], score: [], clocks: [], fields: [], teamSelects: [], texts: [] };

    var sheet = el("div", "psheet");
    var head = el("div", "phead");
    var who = el("div", "pwho");
    var brand = el("img", "pbrand");
    brand.src = "/o/assets/logo-symbol-small.svg";
    brand.alt = "";
    who.appendChild(brand);
    var title = el("div", "ptitle");
    title.appendChild(el("b", "", widget.name));
    title.appendChild(el("span", "psub", layer.name));
    who.appendChild(title);
    head.appendChild(who);
    var actions = el("div", "pactions");
    var undo = el("button", "pundo", S.undo);
    undo.onclick = function () { cfg.send({ cmd: "undo" }); };
    actions.appendChild(undo);
    var closeBtn = el("button", "pclose lv4", S.close);
    closeBtn.onclick = close;
    if (!solo()) actions.appendChild(closeBtn);
    head.appendChild(actions);
    sheet.appendChild(head);
    if (solo()) {
      // several animations: one button each
      var all = [];
      v.layers.forEach(function (l) { (l.widgets || []).forEach(function (w, wi) { all.push({ layer: l, widget: w, index: wi }); }); });
      if (all.length > 1) {
        var pick = el("div", "pchips");
        all.forEach(function (x) {
          var pb = el("button", "pchip", x.widget.name + " · " + x.layer.name);
          pb.setAttribute("aria-pressed", x.layer.id === cur.layerId && x.index === cur.index ? "true" : "false");
          pb.onclick = function () { open(x.layer.id, x.index); };
          pick.appendChild(pb);
        });
        sheet.appendChild(pick);
      }
    }
    dyn.undo = undo;

    var bar = el("div", "pbar");
    var vis = el("button", "pvis lv1", "");
    vis.onclick = function () {
      var l = layerOf(cfg.view(), cur.layerId);
      cfg.send({ cmd: l && l.state.enabled && l.visible ? "hide" : "show", layerId: cur.layerId });
    };
    bar.appendChild(vis);
    if (!solo()) sheet.appendChild(bar);
    dyn.vis = vis;

    // Which sections exist depends on what the animation offers.
    var sections = [];
    var addControls = widget.controls.filter(function (c) { return c.kind === "add" || c.kind === "set"; });
    // a "remove one" twin of an "add one" is the minus button of the same cell, not a cell of its own
    addControls = addControls.filter(function (c) {
      return !(c.kind === "add" && c.delta < 0 && addControls.some(function (o) { return o.kind === "add" && o.var === c.var && o.delta === -c.delta; }));
    });
    if (addControls.length) sections.push({ id: "score", label: S.score, build: function (body) { buildScore(body, widget, addControls); } });
    var names = clockNames(widget);
    if (names.length) sections.push({ id: "clock", label: S.clock, build: function (body) { names.forEach(function (n) { buildClock(body, widget, n); }); } });
    var eventControls = widget.controls.filter(function (c) { return c.kind === "event"; });
    if (eventControls.length) sections.push({ id: "events", label: S.events, build: function (body) { buildEvents(body, widget, eventControls); } });
    if (widget.params.length) sections.push({ id: "settings", label: S.settings, build: function (body) { buildSettings(body, widget); } });
    if (!sections.length) sections.push({ id: "none", label: S.settings, build: function (body) { body.appendChild(el("p", "pnote", S.nothing)); } });

    var tabs = el("div", "ptabs");
    tabs.setAttribute("role", "tablist");
    var bodies = el("div", "pbodies");
    var buttons = [];
    var panes = [];
    sections.forEach(function (sec, i) {
      var b = el("button", "ptab", sec.label);
      b.setAttribute("role", "tab");
      b.setAttribute("data-tab", sec.id);
      var pane = el("div", "ppane");
      pane.setAttribute("role", "tabpanel");
      sec.build(pane);
      var select = function () {
        buttons.forEach(function (x, j) {
          x.setAttribute("aria-selected", j === i ? "true" : "false");
          panes[j].hidden = j !== i;
        });
      };
      b.onclick = select;
      buttons.push(b);
      panes.push(pane);
      tabs.appendChild(b);
      bodies.appendChild(pane);
    });
    sheet.appendChild(tabs);
    sheet.appendChild(bodies);
    buttons[0].setAttribute("aria-selected", "true");
    panes.forEach(function (p, j) { p.hidden = j !== 0; });
    host.appendChild(sheet);
    host.onclick = function (e) { if (e.target === host) close(); };
    if (solo()) host.className = "panel solo";
  }

  function buildScore(body, widget, controls) {
    var grid = el("div", "pgrid");
    controls.forEach(function (c) {
      var cell = el("div", "pscore");
      cell.appendChild(el("span", "plabel", c.label));
      var value = el("span", "pvalue tabular", "");
      cell.appendChild(value);
      var row = el("div", "prow");
      if (c.kind === "add") {
        var plus = el("button", "pbig lv2", c.delta > 0 ? "+" + c.delta : String(c.delta));
        plus.onclick = function () { cfg.send({ cmd: "var", scope: widget.scope, name: c.var, delta: c.delta }); };
        var minus = el("button", "pminus", c.delta > 0 ? "−" + c.delta : "+" + (-c.delta));
        minus.onclick = function () { cfg.send({ cmd: "var", scope: widget.scope, name: c.var, delta: -c.delta }); };
        row.appendChild(minus);
        row.appendChild(plus);
        if (c.delta > 0) dyn.scoreButtons.push(plus);
        dyn.score.push({ el: value, name: c.var, widget: widget, start: widget.vars[c.var] });
      } else {
        var set = el("button", "pbig lv2", c.label);
        set.onclick = function () { cfg.send({ cmd: "var", scope: widget.scope, name: c.var, value: c.value }); };
        row.appendChild(set);
        value.hidden = true;
        cell.querySelector(".plabel").hidden = true;
      }
      cell.appendChild(row);
      grid.appendChild(cell);
    });
    body.appendChild(grid);
  }

  function parseDigits(d) {
    // the keypad types like a microwave: 4 5 0 0 -> 45:00
    var s = d;
    while (s.length < 4) s = "0" + s;
    var m = parseInt(s.slice(0, s.length - 2), 10);
    var sec = parseInt(s.slice(-2), 10);
    return { m: m, s: sec, ms: (m * 60 + sec) * 1000 };
  }
  function shown(d) {
    var p = parseDigits(d);
    return (p.m < 10 ? "0" : "") + p.m + ":" + (p.s < 10 ? "0" : "") + p.s;
  }

  function buildClock(body, widget, name) {
    var card = el("div", "pclock");
    var read = el("div", "pread tabular", "00:00");
    read.setAttribute("aria-live", "off");
    card.appendChild(read);
    var go = el("button", "pbig pgo lv1", S.start);
    var running = function () { return !!clockOf(widget, name).running; };
    go.onclick = function () {
      var c = clockOf(widget, name);
      var live = own(cfg.view().clocks, widget, name) !== undefined;
      if (!live) cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "config", dir: c.dir, limitMs: c.limitMs });
      cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: running() ? "stop" : "start" });
    };
    var reset = el("button", "lvw", S.reset);
    reset.onclick = function () { cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "reset" }); };
    var r1 = el("div", "prow");
    r1.appendChild(go);
    r1.appendChild(reset);
    card.appendChild(r1);

    // direction and length: Sube / Baja and 20 / 30 / 45 / 90 minutes
    var shortClock = false;
    var decl0 = declOf(widget, name);
    if (decl0 && typeof decl0 !== "string" && decl0.limitMs && decl0.limitMs < 60000) shortClock = true;
    widget.controls.forEach(function (c) { if (c.kind === "clock" && c.clock === name && c.limitMs && c.limitMs < 60000) shortClock = true; });
    if (!shortClock) card.appendChild(el("span", "plabel", S.duration));
    var chips = el("div", "pchips");
    var dirBtns = {};
    var reconfig = function (dir, limitMs) {
      var c = clockOf(widget, name);
      var d = dir === undefined ? c.dir : dir;
      var l = limitMs === undefined ? c.limitMs : limitMs;
      cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "config", dir: d, limitMs: l });
    };
    [["up", 1, S.up], ["down", -1, S.down]].forEach(function (d) {
      var b = el("button", "pchip", d[2]);
      b.onclick = function () { reconfig(d[1]); };
      dirBtns[d[0]] = b;
      chips.appendChild(b);
    });
    var presetBtns = [];
    var wanted = widget.panel && widget.panel.presets && widget.panel.presets.length ? widget.panel.presets : PRESETS;
    if (shortClock) wanted = [];
    wanted.forEach(function (m) {
      var b = el("button", "pchip", m + " " + S.min);
      b.onclick = function () { reconfig(undefined, m * 60000); };
      presetBtns.push({ el: b, ms: m * 60000 });
      chips.appendChild(b);
    });
    if (!shortClock) card.appendChild(chips);

    // the periods of the game (1T, 2T, prórroga...): each sets the clock and may write a text variable
    var periods = widget.panel && widget.panel.periods ? widget.panel.periods.filter(function (p) { return p.clock === name; }) : [];
    if (periods.length) {
      card.appendChild(el("span", "plabel", S.periods));
      var pc = el("div", "pchips");
      periods.forEach(function (per) {
        var b = el("button", "pchip pperiod", per.label);
        b.onclick = function () {
          var current = clockOf(widget, name);
          var limit = per.keepLimit && current.limitMs ? current.limitMs : per.limitMin * 60000;
          var dir = per.dir === "down" ? -1 : 1;
          cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "config", dir: dir, limitMs: limit });
          var start = dir < 0 && !per.startMin ? limit : per.startMin * 60000;
          if (start) cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "set", ms: start });
          // a number written as text ("3" for the third quarter) is sent as a number, so a "+1" button keeps working on it
          if (per.var) cfg.send({ cmd: "var", scope: widget.scope, name: per.var, value: /^\d{1,6}$/.test(per.text) ? Number(per.text) : per.text });
        };
        pc.appendChild(b);
      });
      card.appendChild(pc);
    }

    // nudges
    var nudge = el("div", "pchips");
    [[S.subMin, -60000], [S.subSec, -10000], [S.addSec, 10000], [S.addMin, 60000]].forEach(function (n) {
      var b = el("button", "pchip", n[0]);
      b.onclick = function () { cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "add", ms: n[1] }); };
      nudge.appendChild(b);
    });
    var extend = el("button", "pchip", S.extend);
    extend.onclick = function () {
      // added time: a longer limit without losing the minute the clock is at (config resets it, so put it back)
      var c = clockOf(widget, name);
      var value = A.clockValue(c, cfg.now());
      var was = !!c.running;
      var limit = (c.limitMs === null || c.limitMs === undefined ? Math.ceil(value / 60000) * 60000 : c.limitMs) + 60000;
      cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "config", dir: c.dir, limitMs: limit });
      cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "set", ms: c.dir < 0 ? value + 60000 : value });
      if (was) cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "start" });
    };
    if (!shortClock) nudge.appendChild(extend);
    card.appendChild(nudge);

    // the keypad
    card.appendChild(el("span", "plabel", S.typed));
    var digits = "";
    var screen = el("div", "pkeyscreen tabular", "00:00");
    var pad = el("div", "pkeys");
    var redraw = function () { screen.textContent = shown(digits); };
    "123456789".split("").forEach(function (k) { addKey(k); });
    addKey("C");
    addKey("0");
    var okb = el("button", "pkey pset lv2", S.set);
    function addKey(k) {
      var b = el("button", "pkey", k === "C" ? "⌫" : k);
      b.setAttribute("aria-label", k === "C" ? S.clear : k);
      b.onclick = function () {
        if (k === "C") digits = digits.slice(0, -1);
        else if (digits.length < 4) digits += k;
        redraw();
      };
      pad.appendChild(b);
    }
    okb.onclick = function () {
      var ms = parseDigits(digits).ms;
      var c = clockOf(widget, name);
      var live = own(cfg.view().clocks, widget, name) !== undefined;
      if (!live) cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "config", dir: c.dir, limitMs: c.limitMs });
      cfg.send({ cmd: "clock", scope: widget.scope, name: name, action: "set", ms: ms });
      digits = "";
      redraw();
    };
    var keywrap = el("div", "pkeywrap");
    keywrap.appendChild(screen);
    keywrap.appendChild(pad);
    keywrap.appendChild(okb);
    card.appendChild(keywrap);
    body.appendChild(card);
    dyn.clocks.push({ widget: widget, name: name, read: read, go: go, dirBtns: dirBtns, presets: presetBtns });
  }

  function buildEvents(body, widget, controls) {
    var grid = el("div", "pgrid");
    controls.forEach(function (c) {
      var b = el("button", "pbig pevent lv2", c.label);
      b.onclick = function () { cfg.send({ cmd: "event", scope: widget.scope, name: c.event }); };
      grid.appendChild(b);
    });
    body.appendChild(grid);
  }

  function buildSettings(body, widget) {
    var v = cfg.view();
    widget.params.forEach(function (p) {
      var field = el("div", "pfield");
      field.appendChild(el("span", "plabel", p.label));
      var current = function () {
        var key = widget.uses[0];
        var u = key && cfg.view().uses ? cfg.view().uses[key] : null;
        return u && Object.prototype.hasOwnProperty.call(u, p.id) ? u[p.id] : p.default;
      };
      if (p.type === "text" || p.type === "number" || p.type === "team") {
        var row = el("div", "prow");
        if (p.type === "team") {
          var sel = el("select", "pselect");
          sel.setAttribute("aria-label", p.label + ": " + S.team);
          var none = el("option", "", S.none);
          none.value = "";
          sel.appendChild(none);
          (v.teams || []).forEach(function (t) {
            var o = el("option", "", t.name);
            o.value = t.id;
            sel.appendChild(o);
          });
          sel.onchange = function () {
            var params = {};
            params[p.id + "Team"] = sel.value === "" ? null : sel.value;
            sendParams(widget, params);
          };
          field.appendChild(sel);
          dyn.teamSelects.push({ el: sel, id: p.id, widget: widget });
        }
        var input = el("input", "pinput");
        input.type = p.type === "number" ? "number" : "text";
        input.maxLength = 100;
        input.setAttribute("aria-label", p.label + (p.type === "team" ? ": " + S.typedName : ""));
        input.value = String(current());
        var apply = el("button", "", S.apply);
        var go = function () {
          var params = {};
          params[p.id] = p.type === "number" ? Number(input.value) : input.value;
          if (p.type === "number" && !isFinite(params[p.id])) return;
          sendParams(widget, params);
          input.dataset.dirty = "";
        };
        apply.onclick = go;
        input.onkeydown = function (e) { if (e.key === "Enter") go(); };
        input.oninput = function () { input.dataset.dirty = "1"; };
        row.appendChild(input);
        row.appendChild(apply);
        field.appendChild(row);
        dyn.fields.push({ el: input, id: p.id, widget: widget, def: p.default });
      } else if (p.type === "color") {
        var sw = el("div", "pswatches");
        var all = COLORS.slice();
        all.forEach(function (c) {
          var b = el("button", "pswatch", "");
          b.style.background = c;
          b.setAttribute("aria-label", p.label + " " + c);
          b.onclick = function () {
            var params = {};
            params[p.id] = c;
            sendParams(widget, params);
          };
          sw.appendChild(b);
        });
        var free = el("input", "pcolor");
        free.type = "color";
        free.value = String(current());
        free.setAttribute("aria-label", p.label);
        free.onchange = function () {
          var params = {};
          params[p.id] = free.value;
          sendParams(widget, params);
        };
        sw.appendChild(free);
        field.appendChild(sw);
      } else {
        field.appendChild(el("p", "pnote", S.picture));
      }
      body.appendChild(field);
    });
    var foot = el("div", "pfoot");
    var save = el("button", "psave lv1", S.saveDefault);
    save.onclick = function () {
      widget.uses.forEach(function (key) {
        var p = pairOf(key);
        cfg.send({ cmd: "paramsave", layerId: p.layerId, zoneId: p.zoneId });
      });
      save.textContent = S.saved;
      setTimeout(function () { save.textContent = S.saveDefault; }, 1500);
    };
    foot.appendChild(save);
    foot.appendChild(el("p", "pnote", S.saveHelp));
    body.appendChild(foot);
  }

  function refresh() {
    if (!host || host.hidden || !cur || !dyn) return;
    var v = cfg.view();
    var layer = layerOf(v, cur.layerId);
    if (!layer || !layer.widgets[cur.index]) { close(); return; }
    var now = cfg.now();
    var on = layer.state.enabled && layer.visible;
    dyn.vis.textContent = on ? S.hide : S.show;
    dyn.vis.className = "pvis lv1" + (on ? " on" : "");
    dyn.vis.setAttribute("aria-label", (on ? S.onAir : S.off) + ": " + (on ? S.hide : S.show));
    var u = v.undo || [];
    dyn.undo.disabled = !u.length;
    dyn.undo.textContent = u.length ? S.undo + " · " + u[u.length - 1] : S.undo;
    dyn.score.forEach(function (s) {
      var shown0 = own(v.vars, s.widget, s.name);
      var val = shown0 !== undefined ? shown0 : s.start === undefined ? 0 : s.start;
      var t = String(val);
      if (s.el.textContent !== t) s.el.textContent = t;
    });
    dyn.clocks.forEach(function (c) {
      var clk = clockOf(c.widget, c.name);
      var txt = A.formatClock(A.clockValue(clk, now), "mm:ss", clk.dir);
      if (c.read.textContent !== txt) c.read.textContent = txt;
      var label = clk.running ? S.stop : S.start;
      if (c.go.textContent !== label) c.go.textContent = label;
      c.dirBtns.up.setAttribute("aria-pressed", clk.dir > 0 ? "true" : "false");
      c.dirBtns.down.setAttribute("aria-pressed", clk.dir < 0 ? "true" : "false");
      c.presets.forEach(function (p) { p.el.setAttribute("aria-pressed", clk.limitMs === p.ms ? "true" : "false"); });
    });
    dyn.fields.forEach(function (f) {
      if (document.activeElement === f.el || f.el.dataset.dirty === "1") return;
      var key = f.widget.uses[0];
      var uu = key && v.uses ? v.uses[key] : null;
      var val = uu && Object.prototype.hasOwnProperty.call(uu, f.id) ? uu[f.id] : f.def;
      if (f.el.value !== String(val)) f.el.value = String(val);
    });
    dyn.teamSelects.forEach(function (s) {
      if (document.activeElement === s.el) return;
      var key = s.widget.uses[0];
      var uu = key && v.uses ? v.uses[key] : null;
      var id = uu && uu[s.id + "Team"] ? uu[s.id + "Team"] : "";
      if (s.el.value !== id) s.el.value = id;
    });
  }

  window.ControlPanel = {
    init: function (c) { cfg = c; ensure(); },
    open: open,
    openFirst: openFirst,
    close: close,
    refresh: refresh,
    isOpen: function () { return !!host && !host.hidden; }
  };
})();
