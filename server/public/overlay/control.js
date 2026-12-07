/*
 * The control page: a phone or a tablet in the operator's hand. No account: the link is the credential.
 * It talks to the server over the same WebSocket as the output (commands go as {type:"cmd"}), falls back to plain HTTP when the socket is
 * down, and works out what is on screen itself with OverlayCore (the same rules the output page uses), so the status chips and the
 * countdowns are always current. Plain ES2015, and everything typed is shown with textContent.
 */
(function () {
  "use strict";

  var core = window.OverlayCore;
  var key = decodeURIComponent(location.pathname.split("/")[2] || "");
  // /c/<key> is the full control; /m/<key> is the scorer's link (only the panel of the animation)
  var base = "/" + (location.pathname.split("/")[1] === "m" ? "m" : "c") + "/";
  var view = null;
  var offset = 0;
  var ws = null;
  var attempts = 0;
  var seq = 0;
  var built = "";
  var els = {};
  var toastTimer = null;

  var T = {
    on: "En pantalla",
    off: "Apagada",
    hidden: "Oculta",
    outside: "Fuera de horario",
    opens: "abre ",
    next: "Próxima en ",
    show: "Mostrar ahora",
    hide: "Ocultar",
    skip: "Pasar a la siguiente",
    reset: "Reiniciar",
    apply: "Aplicar",
    applied: "Listo",
    sending: "Enviando…",
    auto: "Sigue su horario",
    autoOff: "Apagada: no aparece",
    textLabel: "Texto en pantalla",
    noLayers: "Este overlay no tiene capas.",
    tooMany: "Demasiados cambios seguidos, espera un momento.",
    failed: "No se pudo aplicar: ",
    gaveUp: "No se pudo enviar el cambio. Revisa la conexión y vuelve a intentarlo.",
    revoked: "Este enlace ya no es válido. Pide uno nuevo.",
    live: "En vivo",
    slow: "Conexión lenta",
    reconnecting: "Reconectando…",
    offlineNone: "Sin conexión: los cambios se enviarán solos en cuanto vuelva.",
    offlinePending: "Sin conexión: {n} cambio(s) esperando para enviarse.",
    slowMode: "Conexión inestable: los cambios van por la red normal y pueden tardar.",
    loadFailed: "No se pudo cargar. Reintentando…",
    confirmHideAll: "¿Ocultar todo? Toca otra vez",
    hideAll: "Ocultar todo",
    pause: "Pausar automáticas",
    resume: "Reanudar automáticas",
    confirmPause: "¿Pausar? Toca otra vez",
    more: "Más opciones",
    customize: "Personalizar este botón",
    padName: "Nombre del botón",
    padNameApply: "Cambiar nombre",
    padColor: "Color",
    padNoColor: "Sin color",
    padBefore: "Antes",
    padAfter: "Después",
    padHide: "Ocultar este botón",
    padShow: "Mostrar este botón",
    showHidden: "Mostrar botones ocultos",
    hideHidden: "Volver a ocultarlos",
    elements: "Elementos: toca uno para sacarlo ahora",
    panel: "Panel",
    hiddenTag: "oculto",
    nothingOn: "Nada en pantalla",
    onNow: "En pantalla: ",
  };
  var FORMATS = {
    "recurring-logo": "Logo recurrente",
    "bottom-banner": "Bottom banner",
    "l-frame": "Layout en L",
    spot: "Spot comercial",
    "segment-sponsor": "Patrocinio de segmento",
    "sponsor-break": "Sponsor break",
    thanks: "Agradecimiento",
    custom: "Capa",
  };

  function $(id) {
    return document.getElementById(id);
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function serverNow() {
    return Date.now() + offset;
  }
  function clock(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    var m = Math.floor(s / 60);
    return m + ":" + (s % 60 < 10 ? "0" : "") + (s % 60);
  }
  function toast(message) {
    var t = $("toast");
    t.textContent = message;
    t.style.display = "block";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      t.style.display = "none";
    }, 5000);
  }

  // --------------------------------------------------------------------------------------------- reliable commands
  //
  // A command gets an id (`cid`) and is kept until the server confirms it. The same copy goes over the WebSocket and, when no
  // answer comes in 4 s, over plain HTTP, and again with growing pauses while the network is bad (for up to 45 s). The server
  // recognises the id, so a copy that arrives twice is applied once. Nothing is lost while the phone has no signal: the change goes
  // out the moment it is back.

  // `?fast=1` shrinks the watchdog times ten times: only so the end-to-end test does not wait for half a minute.
  var SCALE = /[?&]fast=1/.test(location.search) ? 0.1 : 1;
  var GIVE_UP_MS = 45000;
  var ACK_MS = 4000;
  var pending = {}; // cid -> entry
  var pendingCount = 0;
  var dead = false; // the link was revoked: nothing more to do here

  function newCid() {
    seq += 1;
    return Date.now().toString(36) + "-" + seq + "-" + Math.random().toString(36).slice(2, 8);
  }

  function send(cmd, done) {
    if (dead) return;
    try {
      if (navigator.vibrate) navigator.vibrate(12);
    } catch (e) {}
    cmd.cid = newCid();
    var entry = { cmd: cmd, since: Date.now(), tries: 0, timer: null, ackTimer: null, xhr: null, done: done || null };
    pending[cmd.cid] = entry;
    pendingCount += 1;
    markBusy();
    attempt(entry);
  }

  function finish(entry, ok, message) {
    if (!pending[entry.cmd.cid]) return;
    delete pending[entry.cmd.cid];
    pendingCount -= 1;
    clearTimeout(entry.timer);
    clearTimeout(entry.ackTimer);
    if (entry.xhr) {
      try {
        entry.xhr.abort();
      } catch (e) {}
    }
    if (message) toast(message);
    if (entry.done) entry.done(ok);
    markBusy();
    updateBanner();
  }

  function attempt(entry) {
    if (!pending[entry.cmd.cid]) return;
    entry.tries += 1;
    clearTimeout(entry.timer);
    clearTimeout(entry.ackTimer);
    if (Date.now() - entry.since > GIVE_UP_MS) return finish(entry, false, T.gaveUp);
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({ type: "cmd", id: entry.cmd.cid, cmd: entry.cmd }));
        // No answer in time: the socket may be half dead. Try the other road with the same id.
        entry.ackTimer = setTimeout(function () {
          sendHttp(entry);
        }, ACK_MS);
        return;
      } catch (e) {}
    }
    sendHttp(entry);
  }

  function later(entry) {
    var wait = Math.min(8000, 700 * Math.pow(1.7, entry.tries));
    entry.timer = setTimeout(function () {
      attempt(entry);
    }, wait);
  }

  function sendHttp(entry) {
    if (!pending[entry.cmd.cid]) return;
    var xhr = new XMLHttpRequest();
    entry.xhr = xhr;
    xhr.open("POST", base + encodeURIComponent(key) + "/cmd");
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.timeout = 8000;
    xhr.onload = function () {
      entry.xhr = null;
      if (xhr.status === 200) {
        finish(entry, true);
        return pull();
      }
      var error = errorOf(xhr.responseText);
      if (xhr.status === 404) return revoke();
      if (xhr.status === 429 || /too many/.test(error)) {
        // Throttled: wait a little and send it again, the person need not do anything.
        entry.timer = setTimeout(function () {
          attempt(entry);
        }, 2000);
        return;
      }
      if (xhr.status >= 500) return later(entry);
      finish(entry, false, T.failed + (error || xhr.status));
    };
    xhr.onerror = xhr.ontimeout = function () {
      entry.xhr = null;
      later(entry);
      updateBanner();
    };
    xhr.send(JSON.stringify(entry.cmd));
  }

  function errorOf(text) {
    try {
      return JSON.parse(text).error || "";
    } catch (e) {
      return "";
    }
  }

  function onAck(message) {
    var entry = pending[message.id];
    if (!entry) return;
    if (message.ok) return finish(entry, true);
    if (/too many/.test(message.error || "")) {
      clearTimeout(entry.ackTimer);
      entry.timer = setTimeout(function () {
        attempt(entry);
      }, 2000);
      return;
    }
    finish(entry, false, T.failed + (message.error || "?"));
  }

  /** The commands that did not get through yet are sent again at once (the socket came back, the network came back). */
  function flush() {
    for (var cid in pending) attempt(pending[cid]);
  }

  function revoke() {
    if (dead) return;
    dead = true;
    for (var cid in pending) finish(pending[cid], false);
    toast(T.revoked);
    var b = $("offline");
    b.textContent = T.revoked;
    b.style.display = "block";
    var buttons = document.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = true;
    try {
      if (ws) ws.close();
    } catch (e) {}
  }

  // ----------------------------------------------------------------------------------------------------- rendering

  /** The structure (which layers, scenes and text fields exist) is rebuilt only when it changes, so typing is never interrupted. */
  function padKey(pad) {
    return pad ? [pad.label || "", pad.color || "", pad.hidden ? "h" : ""].join("~") : "";
  }
  function structureKey(v) {
    var parts = [v.id];
    for (var i = 0; i < v.scenes.length; i++) parts.push("s:" + v.scenes[i].id + ":" + v.scenes[i].name + ":" + padKey(v.scenes[i].pad));
    for (var j = 0; j < v.layers.length; j++) {
      var l = v.layers[j];
      parts.push("l:" + l.id + ":" + l.name + ":" + l.format + ":" + l.mode + ":" + padKey(l.pad) + ":" + l.slides.map(function (x) { return x.label; }).join("/"));
      for (var t = 0; t < l.texts.length; t++) parts.push("t:" + l.texts[t].zoneId);
      var ws = l.widgets || [];
      for (var w = 0; w < ws.length; w++) parts.push("w:" + ws[w].animationId + ":" + ws[w].controls.map(function (c) { return c.id + c.label; }).join("/") + ":" + ws[w].params.map(function (p) { return p.id + p.label; }).join("/"));
    }
    parts.push(showHidden ? "H" : "");
    return parts.join("|");
  }

  // Small drawings for each kind of layer (fixed strings, never anything typed by a person).
  var ICONS = {
    "recurring-logo": '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
    "bottom-banner": '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 15h18"/>',
    "l-frame": '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v12h13"/>',
    spot: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m10 9 5 3-5 3z"/>',
    "segment-sponsor": '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="5" y="12" width="9" height="5" rx="1"/>',
    "sponsor-break": '<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>',
    thanks: '<path d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z"/>',
    custom: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  };
  function iconOf(format) {
    return '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[format] || ICONS.custom) + "</svg>";
  }

  /** At most one layer's options are open, as a sheet from the bottom with a dark backdrop. */
  var openCard = null;
  function closeSheet() {
    if (!openCard) return;
    openCard.classList.remove("open");
    var m = openCard.querySelector(".more");
    if (m) m.setAttribute("aria-expanded", "false");
    openCard = null;
    document.body.classList.remove("sheet");
  }
  $("scrim").onclick = closeSheet;
  $("hiddenBtn").onclick = function () {
    showHidden = !showHidden;
    if (view) build(view);
    refresh();
  };
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeSheet();
  });

  // ------------------------------------------------------------------------------------------------------------- theme
  // Light by default (the normal look); the button cycles light -> dark -> follow the phone, and the choice is remembered.
  var THEMES = ["light", "dark", "auto"];
  var THEME_NAMES = { light: "Claro", dark: "Oscuro", auto: "Automático" };
  function currentTheme() {
    var t = "light";
    try {
      t = localStorage.getItem("rs-control-theme") || "light";
    } catch (e) {}
    return THEMES.indexOf(t) >= 0 ? t : "light";
  }
  function applyTheme(t) {
    if (t === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", t);
    $("themeBtn").textContent = "Tema: " + THEME_NAMES[t];
    var bg = getComputedStyle(document.body).backgroundColor;
    if (bg) $("themeColor").setAttribute("content", bg);
  }
  $("themeBtn").onclick = function () {
    var next = THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length];
    try {
      localStorage.setItem("rs-control-theme", next);
    } catch (e) {}
    applyTheme(next);
  };
  // Inside the panel the theme belongs to the panel (theme.js already set it): the page neither shows the button nor changes it.
  if (!document.documentElement.hasAttribute("data-embed")) applyTheme(currentTheme());

  var showHidden = false;
  var COLOR_NAMES = { green: "Verde", blue: "Azul", purple: "Morado", pink: "Rosa", orange: "Naranja", teal: "Turquesa", red: "Rojo", gray: "Gris" };

  /** "#rrggbb" as rgba(), for the soft background of a coloured button. */
  function tint(hex, alpha) {
    var n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alpha + ")";
  }
  function paintPad(node, pad) {
    var hex = pad && pad.color ? core.PAD_COLORS[pad.color] : null;
    if (hex) {
      node.style.setProperty("--pad-bg", tint(hex, 0.2));
      node.style.setProperty("--pad-ink", hex);
    } else {
      node.style.removeProperty("--pad-bg");
      node.style.removeProperty("--pad-ink");
    }
  }

  /** The look of a button, in the sheet: its name, its colour, its place and whether it is shown. Only looks: what it does never changes here. */
  function customizeBlock(kind, id, defaultName, pad) {
    var box = el("div", "custom");
    box.appendChild(el("p", "customtitle", T.customize));
    var row = el("div", "labelrow");
    var input = el("input");
    input.type = "text";
    input.maxLength = 40;
    input.placeholder = defaultName;
    input.value = pad.label || "";
    input.setAttribute("aria-label", T.padName);
    var apply = el("button", "", T.padNameApply);
    var go = function () {
      send({ cmd: "pad", kind: kind, id: id, label: input.value });
    };
    apply.onclick = go;
    input.onkeydown = function (e) {
      if (e.key === "Enter") go();
    };
    row.appendChild(input);
    row.appendChild(apply);
    box.appendChild(row);
    var colors = el("div", "swatches");
    colors.setAttribute("role", "group");
    colors.setAttribute("aria-label", T.padColor);
    var none = el("button", "swatch none", "");
    none.setAttribute("aria-label", T.padNoColor);
    none.setAttribute("aria-pressed", pad.color ? "false" : "true");
    none.onclick = function () {
      send({ cmd: "pad", kind: kind, id: id, color: null });
    };
    colors.appendChild(none);
    Object.keys(core.PAD_COLORS).forEach(function (name) {
      var sw = el("button", "swatch", "");
      sw.style.background = core.PAD_COLORS[name];
      sw.setAttribute("aria-label", COLOR_NAMES[name]);
      sw.setAttribute("aria-pressed", pad.color === name ? "true" : "false");
      sw.onclick = function () {
        send({ cmd: "pad", kind: kind, id: id, color: name });
      };
      colors.appendChild(sw);
    });
    box.appendChild(colors);
    var moves = el("div", "pair");
    var before = el("button", "padbtn", "◀ " + T.padBefore);
    before.onclick = function () {
      send({ cmd: "pad", kind: kind, id: id, move: -1 });
    };
    var after = el("button", "padbtn", T.padAfter + " ▶");
    after.onclick = function () {
      send({ cmd: "pad", kind: kind, id: id, move: 1 });
    };
    moves.appendChild(before);
    moves.appendChild(after);
    box.appendChild(moves);
    var hide = el("button", "padbtn hidebtn", pad.hidden ? T.padShow : T.padHide);
    hide.onclick = function () {
      send({ cmd: "pad", kind: kind, id: id, hidden: !pad.hidden });
    };
    box.appendChild(hide);
    return box;
  }

  /** The sheet of a button (a layer's or a scene's): its head, and what goes in it. */
  function sheetOf(titleText) {
    var extra = el("div", "extra");
    var head = el("div", "sheethead");
    head.appendChild(el("b", "", titleText));
    var close = el("button", "", "Cerrar");
    close.type = "button";
    close.onclick = closeSheet;
    head.appendChild(close);
    extra.appendChild(head);
    return extra;
  }
  function moreButton(wrap, label) {
    var more = el("button", "more", "");
    more.type = "button";
    more.setAttribute("aria-expanded", "false");
    more.setAttribute("aria-label", T.more + ": " + label);
    more.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
    more.onclick = function () {
      var opening = openCard !== wrap;
      closeSheet();
      if (!opening) return;
      wrap.classList.add("open");
      more.setAttribute("aria-expanded", "true");
      openCard = wrap;
      document.body.classList.add("sheet");
    };
    return more;
  }

  function build(v) {
    // A change of looks rebuilds the buttons: the sheet that was open stays open on the same button.
    var reopen = openCard ? openCard.getAttribute("data-pad") : null;
    closeSheet();
    $("title").textContent = v.name;
    document.title = v.name + " · ReelStore";
    var scenes = $("scenes");
    scenes.textContent = "";
    els.scenes = {};
    var hiddenCount = 0;
    var shownScenes = 0;
    v.scenes.forEach(function (scene) {
      var pad = scene.pad || { label: null, color: null, hidden: false };
      if (pad.hidden) hiddenCount += 1;
      if (pad.hidden && !showHidden) return;
      shownScenes += 1;
      var wrap = el("div", "scenewrap" + (pad.hidden ? " ghost" : ""));
      wrap.setAttribute("data-pad", "scene:" + scene.id);
      var b = el("button", "scene", pad.label || scene.name);
      b.onclick = function () {
        send({ cmd: "scene", sceneId: scene.id });
      };
      paintPad(wrap, pad);
      wrap.appendChild(b);
      var sheet = sheetOf(pad.label || scene.name);
      sheet.appendChild(customizeBlock("scene", scene.id, scene.name, pad));
      wrap.appendChild(moreButton(wrap, scene.name));
      wrap.appendChild(sheet);
      scenes.appendChild(wrap);
      els.scenes[scene.id] = b;
    });
    $("scenesBox").hidden = shownScenes === 0 && hiddenCount === 0;
    var box = $("layers");
    box.textContent = "";
    els.layers = {};
    var shownLayers = 0;
    v.layers.forEach(function (layer) {
      var pad = layer.pad || { label: null, color: null, hidden: false };
      if (pad.hidden) hiddenCount += 1;
      if (pad.hidden && !showHidden) return;
      shownLayers += 1;
      var shownName = pad.label || layer.name;
      var card = el("div", "layer" + (pad.hidden ? " ghost" : ""));
      card.setAttribute("data-pad", "layer:" + layer.id);
      paintPad(card, pad);
      // The whole pad is the button that matters most: put the layer on air, or take it off.
      var main = el("button", "main", "");
      var top = el("span", "top");
      var ico = el("span", "ico", "");
      ico.innerHTML = iconOf(layer.format);
      top.appendChild(ico);
      if (layer.texts.length) top.appendChild(el("span", "tag", "Aa"));
      if (pad.hidden) top.appendChild(el("span", "tag", T.hiddenTag));
      var name = el("span", "name", shownName);
      var chip = el("span", "chip", "");
      chip.setAttribute("aria-live", "polite");
      var act = el("span", "act", T.show);
      main.appendChild(top);
      main.appendChild(name);
      main.appendChild(chip);
      main.appendChild(act);
      main.onclick = function () {
        send(main.dataset.act === "hide" ? { cmd: "hide", layerId: layer.id } : { cmd: "show", layerId: layer.id });
      };
      card.appendChild(main);
      // A layer whose animation brings controls (a scoreboard) gets its own panel, one tap from the pad.
      (layer.widgets || []).forEach(function (widget, wi) {
        var pb = el("button", "panelbtn", T.panel + " ▸");
        pb.type = "button";
        pb.setAttribute("data-panel", layer.id);
        pb.setAttribute("aria-label", T.panel + ": " + widget.name);
        pb.onclick = function () { window.ControlPanel.open(layer.id, wi); };
        card.appendChild(pb);
      });

      // What is used less often waits in the sheet behind the dots: the schedule switch, next, restart, the elements, the live texts and the look of the button.
      var extra = sheetOf(shownName);

      var sw = null;
      var autoLabel = null;
      if (layer.mode !== "manual") {
        // The switch is "does it follow its schedule": on = it appears by itself, off = it never appears.
        var row = el("div", "autorow");
        sw = el("button", "switch");
        sw.setAttribute("role", "switch");
        sw.setAttribute("aria-label", T.auto + ": " + layer.name);
        sw.onclick = function () {
          send({ cmd: "toggle", layerId: layer.id, enabled: sw.getAttribute("aria-checked") !== "true" });
        };
        autoLabel = el("span", "autolabel", T.auto);
        row.appendChild(sw);
        row.appendChild(autoLabel);
        extra.appendChild(row);
      }

      var skip = null;
      var restart = null;
      if (layer.slides.length > 1 || layer.mode === "recurring" || layer.mode === "cycle") {
        // "Siguiente" jumps ahead; "Reiniciar" goes back to the start: the first element and the schedule counted from now.
        var pair = el("div", "pair");
        skip = el("button", "skip", T.skip);
        skip.onclick = function () {
          send({ cmd: "next", layerId: layer.id });
        };
        restart = el("button", "skip", T.reset);
        restart.title = "Vuelve al primer elemento y cuenta el horario desde ahora";
        restart.onclick = function () {
          send({ cmd: "reset", layerId: layer.id });
        };
        pair.appendChild(skip);
        pair.appendChild(restart);
        extra.appendChild(pair);
      }

      // The elements of the layer by name (a sponsor, a file, a text): tap one to put exactly that one on air now.
      var picks = [];
      if (layer.slides.length > 1) {
        var list = el("div", "elements");
        list.appendChild(el("p", "customtitle", T.elements));
        layer.slides.forEach(function (sl, i) {
          var pick = el("button", "element", sl.label);
          pick.onclick = function () {
            send({ cmd: "show", layerId: layer.id, slide: i });
          };
          picks.push(pick);
          list.appendChild(pick);
        });
        extra.appendChild(list);
      }

      // The buttons an animation adds (a scoreboard's +1 and clock): one block per animation. A button that drives a variable shows its value.
      var readouts = [];
      (layer.widgets || []).forEach(function (widget) {
        var block = el("div", "widget");
        block.appendChild(el("p", "customtitle", widget.name));
        var grid = el("div", "wgrid");
        widget.controls.forEach(function (c) {
          var b = el("button", "wbtn" + (c.kind === "add" ? " big" : ""), "");
          b.appendChild(el("span", "wlabel", c.label));
          if (c.kind === "add") {
            var val = el("span", "wval", "");
            b.appendChild(val);
            readouts.push({ el: val, name: c.var, scope: widget.scope });
          }
          b.onclick = function () {
            if (c.kind === "add") send({ cmd: "var", scope: widget.scope, name: c.var, delta: c.delta });
            else if (c.kind === "set") send({ cmd: "var", scope: widget.scope, name: c.var, value: c.value });
            else if (c.kind === "event") send({ cmd: "event", scope: widget.scope, name: c.event });
            else {
              var clockCmd = { cmd: "clock", scope: widget.scope, name: c.clock, action: c.action };
              if (c.dir) { clockCmd.dir = c.dir === "down" ? -1 : 1; clockCmd.limitMs = c.limitMs; }
              send(clockCmd);
            }
          };
          grid.appendChild(b);
        });
        block.appendChild(grid);
        extra.appendChild(block);
      });

      var inputs = {};
      layer.texts.forEach(function (t) {
        var wrap = el("div", "textbox");
        wrap.appendChild(el("span", "textlabel", T.textLabel));
        var row2 = el("div", "text");
        var input = el("input");
        input.type = "text";
        input.maxLength = 500;
        input.setAttribute("aria-label", T.textLabel + ": " + layer.name);
        var apply = el("button", "", T.apply);
        var go = function () {
          var value = input.value;
          apply.disabled = true;
          apply.textContent = T.sending;
          send({ cmd: "text", layerId: layer.id, zoneId: t.zoneId, text: value }, function (ok) {
            apply.disabled = false;
            if (ok) {
              if (input.value === value) input.dataset.dirty = "";
              apply.textContent = T.applied;
              setTimeout(function () {
                apply.textContent = T.apply;
              }, 1500);
            } else apply.textContent = T.apply;
          });
        };
        apply.onclick = go;
        input.onkeydown = function (e) {
          if (e.key === "Enter") go();
        };
        input.oninput = function () {
          input.dataset.dirty = "1";
        };
        row2.appendChild(input);
        row2.appendChild(apply);
        wrap.appendChild(row2);
        extra.appendChild(wrap);
        inputs[t.zoneId] = input;
      });
      extra.appendChild(customizeBlock("layer", layer.id, layer.name, pad));
      card.appendChild(moreButton(card, layer.name));
      card.appendChild(extra);
      box.appendChild(card);
      els.layers[layer.id] = { card: card, chip: chip, act: act, sw: sw, autoLabel: autoLabel, main: main, skip: skip, restart: restart, picks: picks, readouts: readouts, inputs: inputs, id: layer.id, mode: layer.mode, name: shownName };
    });
    if (!v.layers.length) box.appendChild(el("p", "empty", T.noLayers));
    // The buttons that were hidden are one tap away, so hiding one is never a loss.
    var hiddenBtn = $("hiddenBtn");
    hiddenBtn.hidden = hiddenCount === 0;
    hiddenBtn.textContent = showHidden ? T.hideHidden : T.showHidden + " (" + hiddenCount + ")";
    if (reopen) {
      var again = document.querySelector('[data-pad="' + reopen + '"]');
      var dots = again && again.querySelector(".more");
      if (dots) dots.click();
    }
    built = structureKey(v);
  }

  /** Layers with a command in flight show "Enviando…" and cannot be pressed twice. */
  function markBusy() {
    var busy = {};
    for (var cid in pending) busy[pending[cid].cmd.layerId || "*"] = true;
    for (var id in els.layers) {
      var ui = els.layers[id];
      var on = !!(busy[id] || busy["*"]);
      ui.card.classList.toggle("busy", on);
      ui.main.disabled = on || dead;
      if (ui.skip) ui.skip.disabled = ui.restart.disabled = on || dead;
      if (on) ui.act.textContent = T.sending;
      else if (view) refreshLayer(ui, serverNow());
    }
  }

  var DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  /** "20:00" today, "mañana 20:00" or "sáb 20:00": a moment on the schedule's own clock. */
  function whenLabel(at, sc, now) {
    var off = (sc.utcOffsetMin || 0) * 60000;
    var d = new Date(at + off);
    var hh = d.getUTCHours();
    var mm = d.getUTCMinutes();
    var time = (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm;
    var dayDiff = Math.floor((at + off) / 86400000) - Math.floor((now + off) / 86400000);
    if (dayDiff <= 0) return time;
    if (dayDiff === 1) return "mañana " + time;
    return DAYS[d.getUTCDay()] + " " + time;
  }

  function refreshLayer(ui, now) {
    var layer = null;
    for (var i = 0; i < view.layers.length; i++) if (view.layers[i].id === ui.id) layer = view.layers[i];
    if (!layer) return;
    var def = { timing: layer.timing, slides: layer.slides, schedule: layer.schedule };
    var v = core.layerView(def, layer.state, now);
    var onAir = layer.state.enabled && v.visible;
    var label, cls;
    if (onAir) {
      label = T.on;
      cls = "chip live";
    } else if (!layer.state.enabled && layer.mode !== "manual") {
      label = T.off;
      cls = "chip";
    } else if (layer.mode !== "manual" && layer.schedule && !core.inSchedule(layer.schedule, now)) {
      // Closed by the calendar: say when it opens (on the schedule's own clock).
      var opens = core.nextScheduleFlip(layer.schedule, now);
      label = opens === null ? T.outside : T.outside + " · " + T.opens + whenLabel(opens, layer.schedule, now);
      cls = "chip";
    } else {
      var next = core.nextChange(def, layer.state, now);
      label = next === null ? T.hidden : T.next + clock(next - now);
      cls = "chip wait";
      if (layer.mode === "manual") {
        label = T.hidden;
        cls = "chip";
      }
    }
    ui.chip.textContent = label;
    ui.chip.className = cls;
    if (ui.sw) {
      ui.sw.setAttribute("aria-checked", layer.state.enabled ? "true" : "false");
      ui.autoLabel.textContent = layer.state.enabled ? T.auto : T.autoOff;
    }
    var act = onAir ? "hide" : "show";
    ui.main.dataset.act = act;
    ui.act.textContent = onAir ? T.hide : T.show;
    ui.main.className = "main" + (onAir ? " on" : "");
    ui.onAir = onAir;
    if (ui.picks) for (var pi = 0; pi < ui.picks.length; pi++) ui.picks[pi].classList.toggle("on", onAir && v.slide === pi);
    ui.card.classList.toggle("live", onAir);
    ui.card.classList.toggle("off", !onAir && cls !== "chip wait");
    if (ui.readouts) for (var ri = 0; ri < ui.readouts.length; ri++) {
      var ro = ui.readouts[ri];
      var scopedKey = ro.scope + "|" + ro.name;
      var current = view.vars && Object.prototype.hasOwnProperty.call(view.vars, scopedKey) ? view.vars[scopedKey] : view.vars && Object.prototype.hasOwnProperty.call(view.vars, ro.name) ? view.vars[ro.name] : 0;
      if (ui.readouts[ri].el.textContent !== String(current)) ui.readouts[ri].el.textContent = String(current);
    }
    layer.texts.forEach(function (t) {
      var input = ui.inputs[t.zoneId];
      if (input && document.activeElement !== input && !input.dataset.dirty) input.value = t.text;
    });
  }

  /** The parts that change with time and with commands: chips, countdowns, switches, scene highlight, texts that nobody is typing. */
  function refresh() {
    if (!view || !els.layers) return;
    var now = serverNow();
    for (var id in els.layers) {
      var ui = els.layers[id];
      if (!ui.card.classList.contains("busy")) refreshLayer(ui, now);
    }
    for (var sid in els.scenes) els.scenes[sid].className = "scene" + (view.scene === sid ? " active" : "");
    // At a glance: what is on air right now, and whether the automatic layers are paused.
    var names = [];
    for (var lid in els.layers) if (els.layers[lid].onAir) names.push(els.layers[lid].name);
    $("summary").textContent = names.length ? T.onNow + names.join(", ") : T.nothingOn;
    $("summary").className = names.length ? "on" : "";
    var auto = autoLayers();
    var pauseBtn = $("pauseAll");
    pauseBtn.hidden = auto.length === 0;
    if (!pauseTimer) pauseBtn.textContent = allPaused(auto) ? T.resume : T.pause;
    if (window.ControlPanel) window.ControlPanel.refresh();
  }

  function autoLayers() {
    var out = [];
    if (!view) return out;
    for (var i = 0; i < view.layers.length; i++) if (view.layers[i].mode !== "manual") out.push(view.layers[i]);
    return out;
  }
  function allPaused(list) {
    if (list.length === 0) return false;
    for (var i = 0; i < list.length; i++) if (list[i].state.enabled) return false;
    return true;
  }

  // "Pause" stops what appears by itself (every layer that follows a schedule); "Resume" lets it go on. Pausing asks twice, like hide-all:
  // it takes the logo and the banners off at once, and a stray tap in the middle of a broadcast must not do that.
  var pauseTimer = null;
  $("pauseAll").onclick = function () {
    var b = $("pauseAll");
    if (!view || dead) return;
    var list = autoLayers();
    var paused = allPaused(list);
    if (!paused && !pauseTimer) {
      b.textContent = T.confirmPause;
      b.className = "armed";
      pauseTimer = setTimeout(resetPause, 3000);
      return;
    }
    resetPause();
    list.forEach(function (layer) {
      if (layer.state.enabled !== paused) send({ cmd: "toggle", layerId: layer.id, enabled: paused });
    });
  };
  function resetPause() {
    clearTimeout(pauseTimer);
    pauseTimer = null;
    var b = $("pauseAll");
    b.className = "";
    b.textContent = allPaused(autoLayers()) ? T.resume : T.pause;
  }

  function onState(next) {
    view = next;
    offset = next.now - Date.now();
    gotState = Date.now();
    if (structureKey(next) !== built) build(next);
    // The scorer's link has no pads: the panel of the animation is the page.
    if (next.role === "score" && window.ControlPanel) {
      document.documentElement.setAttribute("data-score", "1");
      if (!window.ControlPanel.isOpen()) window.ControlPanel.openFirst();
    }
    refresh();
    markBusy();
  }

  // "Hide everything" asks twice: one stray tap must not take the sponsors off the air.
  var hideAllTimer = null;
  $("hideAll").onclick = function () {
    var b = $("hideAll");
    if (!view || dead) return;
    if (!hideAllTimer) {
      b.textContent = T.confirmHideAll;
      b.className = "armed";
      hideAllTimer = setTimeout(resetHideAll, 3000);
      return;
    }
    resetHideAll();
    var now = serverNow();
    view.layers.forEach(function (layer) {
      var v = core.layerView({ timing: layer.timing, slides: layer.slides, schedule: layer.schedule }, layer.state, now);
      if (layer.state.enabled && v.visible) send({ cmd: "hide", layerId: layer.id });
    });
  };
  function resetHideAll() {
    clearTimeout(hideAllTimer);
    hideAllTimer = null;
    var b = $("hideAll");
    b.textContent = T.hideAll;
    b.className = "";
  }

  // ------------------------------------------------------------------------------------------------ the live channel
  //
  // The socket is the fast road; plain HTTP polling is the road that always works. The page shows which one it is on and never
  // blocks: a half-dead socket (no messages for a while, even though the phone thinks it is connected) is dropped and replaced.

  var connectTimer = null;
  var lastMessage = 0;
  var lastPullOk = 0;
  var lastPullFail = 0;
  var gotState = 0;

  /** The plain HTTP road worked lately and its last try did not fail. */
  function pullWorks() {
    return lastPullOk > lastPullFail && Date.now() - lastPullOk < 12000 * SCALE;
  }

  function setConn() {
    var open = !!(ws && ws.readyState === 1);
    var d = $("dot");
    var fresh = pullWorks();
    if (open) {
      d.className = "conn on";
      d.textContent = T.live;
    } else if (fresh) {
      d.className = "conn";
      d.textContent = T.slow;
    } else {
      d.className = "conn off";
      d.textContent = T.reconnecting;
    }
    updateBanner();
  }

  function updateBanner() {
    if (dead) return;
    var open = !!(ws && ws.readyState === 1);
    var fresh = pullWorks();
    var b = $("offline");
    if (open) {
      b.style.display = "none";
      return;
    }
    b.style.display = "block";
    if (!fresh) b.textContent = pendingCount ? T.offlinePending.replace("{n}", pendingCount) : T.offlineNone;
    else b.textContent = T.slowMode;
  }

  function connect() {
    clearTimeout(connectTimer);
    if (dead) return;
    if (ws && ws.readyState <= 1) return;
    var url = (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/overlay?key=" + encodeURIComponent(key);
    var socket;
    try {
      socket = new WebSocket(url);
    } catch (e) {
      return retry();
    }
    ws = socket;
    // A connection that never finishes (a captive portal, a very bad signal) is dropped after 10 s so the next try can start.
    var opening = setTimeout(function () {
      if (socket.readyState === 0) {
        try {
          socket.close();
        } catch (e) {}
      }
    }, 10000);
    socket.onopen = function () {
      clearTimeout(opening);
      attempts = 0;
      lastMessage = Date.now();
      setConn();
      flush();
    };
    socket.onmessage = function (event) {
      lastMessage = Date.now();
      var message;
      try {
        message = JSON.parse(event.data);
      } catch (e) {
        return;
      }
      if (message.type === "state") onState(message.view);
      if (message.type === "ack") onAck(message);
    };
    socket.onclose = function (event) {
      clearTimeout(opening);
      if (ws === socket) ws = null;
      setConn();
      if (event && event.code === 1008) return revoke();
      retry();
    };
    socket.onerror = function () {
      try {
        socket.close();
      } catch (e) {}
    };
  }

  function retry() {
    if (dead) return;
    attempts += 1;
    clearTimeout(connectTimer);
    connectTimer = setTimeout(connect, Math.min(15000, 600 * Math.pow(2, Math.min(attempts, 5))));
  }

  function pull() {
    if (dead) return;
    var xhr = new XMLHttpRequest();
    xhr.open("GET", base + encodeURIComponent(key) + "/state");
    xhr.timeout = 8000;
    xhr.onload = function () {
      if (xhr.status === 404) return revoke();
      if (xhr.status !== 200) return;
      lastPullOk = Date.now();
      try {
        onState(JSON.parse(xhr.responseText));
      } catch (e) {}
      setConn();
    };
    xhr.onerror = xhr.ontimeout = function () {
      lastPullFail = Date.now();
      setConn();
    };
    xhr.send();
  }

  /** Everything that can go wrong quietly is checked here, every 4 s. */
  function watchdog() {
    var now = Date.now();
    if (ws && ws.readyState === 1) {
      // Alive means we heard something lately. The server answers "sync" with the full state, so silence is a real sign.
      if (now - lastMessage > 35000 * SCALE) {
        try {
          ws.close();
        } catch (e) {}
      } else if (now - lastMessage > 12000 * SCALE) {
        try {
          ws.send(JSON.stringify({ type: "sync" }));
        } catch (e) {}
      }
    } else {
      pull();
      if (!ws && !connectTimer) connect();
    }
    if (!gotState && now - started > 10000) $("layers").firstChild.textContent = T.loadFailed;
    setConn();
  }

  var started = Date.now();
  window.addEventListener("online", function () {
    attempts = 0;
    connect();
    pull();
    flush();
  });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) return;
    // Coming back to the page (the phone was locked): the socket is probably dead and what is shown is old.
    attempts = 0;
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({ type: "sync" }));
      } catch (e) {}
    } else connect();
    pull();
    flush();
  });

  setInterval(refresh, 500);
  setInterval(watchdog, 4000 * SCALE);
  connect();
  pull();
  if (window.ControlPanel) window.ControlPanel.init({ send: function (cmd, done) { send(cmd, done); }, view: function () { return view; }, now: serverNow });
})();
