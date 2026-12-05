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
    next: "Próxima en ",
    always: "Siempre",
    show: "Mostrar ahora",
    hide: "Ocultar",
    skip: "Siguiente",
    apply: "Aplicar",
    active: "Activa",
    text: "Texto",
    noLayers: "Este overlay no tiene capas.",
    tooMany: "Demasiados cambios seguidos, espera un momento.",
    failed: "No se pudo aplicar: ",
    revoked: "Este enlace ya no es válido.",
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
    }, 3500);
  }

  // ----------------------------------------------------------------------------------------------------- commands

  function send(cmd) {
    var id = ++seq;
    try {
      if (navigator.vibrate) navigator.vibrate(12);
    } catch (e) {}
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "cmd", id: id, cmd: cmd }));
      return;
    }
    // The socket is down: the same command over HTTP, then a fresh look.
    var xhr = new XMLHttpRequest();
    xhr.open("POST", "/c/" + encodeURIComponent(key) + "/cmd");
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.onload = function () {
      if (xhr.status !== 200) fail(xhr.responseText);
      pull();
    };
    xhr.send(JSON.stringify(cmd));
  }

  function fail(text) {
    var error = "";
    try {
      error = JSON.parse(text).error || "";
    } catch (e) {}
    toast(/too many/.test(error) ? T.tooMany : T.failed + (error || "?"));
  }

  // ----------------------------------------------------------------------------------------------------- rendering

  /** The structure (which layers, scenes and text fields exist) is rebuilt only when it changes, so typing is never interrupted. */
  function structureKey(v) {
    var parts = [v.id];
    for (var i = 0; i < v.scenes.length; i++) parts.push("s:" + v.scenes[i].id + ":" + v.scenes[i].name);
    for (var j = 0; j < v.layers.length; j++) {
      var l = v.layers[j];
      parts.push("l:" + l.id + ":" + l.name + ":" + l.format + ":" + l.mode + ":" + l.slides.length);
      for (var t = 0; t < l.texts.length; t++) parts.push("t:" + l.texts[t].zoneId);
    }
    return parts.join("|");
  }

  function build(v) {
    $("title").textContent = v.name;
    var scenes = $("scenes");
    scenes.textContent = "";
    $("scenesBox").hidden = v.scenes.length === 0;
    els.scenes = {};
    v.scenes.forEach(function (scene) {
      var b = el("button", "scene", scene.name);
      b.onclick = function () {
        send({ cmd: "scene", sceneId: scene.id });
      };
      scenes.appendChild(b);
      els.scenes[scene.id] = b;
    });
    var box = $("layers");
    box.textContent = "";
    els.layers = {};
    if (!v.layers.length) box.appendChild(el("p", "empty", T.noLayers));
    v.layers.forEach(function (layer) {
      var card = el("div", "layer");
      var top = el("div", "top");
      var name = el("div", "name");
      name.appendChild(el("b", "", layer.name));
      if ((FORMATS[layer.format] || layer.format) !== layer.name) name.appendChild(el("small", "", FORMATS[layer.format] || layer.format));
      var chip = el("span", "chip", "");
      var sw = el("button", "switch");
      sw.setAttribute("role", "switch");
      sw.setAttribute("aria-label", T.active + ": " + layer.name);
      sw.onclick = function () {
        send({ cmd: "toggle", layerId: layer.id });
      };
      top.appendChild(name);
      top.appendChild(chip);
      top.appendChild(sw);
      card.appendChild(top);
      var actions = el("div", "actions");
      var show = el("button", "primary", T.show);
      show.onclick = function () {
        send({ cmd: "show", layerId: layer.id });
      };
      var hide = el("button", "", T.hide);
      hide.onclick = function () {
        send({ cmd: "hide", layerId: layer.id });
      };
      actions.appendChild(show);
      actions.appendChild(hide);
      if (layer.slides.length > 1 || layer.mode === "recurring" || layer.mode === "cycle") {
        var skip = el("button", "", T.skip);
        skip.onclick = function () {
          send({ cmd: "next", layerId: layer.id });
        };
        actions.appendChild(skip);
      }
      card.appendChild(actions);
      var inputs = {};
      layer.texts.forEach(function (t) {
        var row = el("div", "text");
        var input = el("input");
        input.type = "text";
        input.maxLength = 500;
        input.setAttribute("aria-label", T.text);
        var apply = el("button", "", T.apply);
        var go = function () {
          send({ cmd: "text", layerId: layer.id, zoneId: t.zoneId, text: input.value });
          input.dataset.dirty = "";
        };
        apply.onclick = go;
        input.onkeydown = function (e) {
          if (e.key === "Enter") go();
        };
        input.oninput = function () {
          input.dataset.dirty = "1";
        };
        row.appendChild(input);
        row.appendChild(apply);
        card.appendChild(row);
        inputs[t.zoneId] = input;
      });
      box.appendChild(card);
      els.layers[layer.id] = { card: card, chip: chip, sw: sw, show: show, hide: hide, inputs: inputs };
    });
    built = structureKey(v);
  }

  /** The parts that change with time and with commands: chips, countdowns, switches, scene highlight, texts that nobody is typing. */
  function refresh() {
    if (!view || !els.layers) return;
    var now = serverNow();
    view.layers.forEach(function (layer) {
      var ui = els.layers[layer.id];
      if (!ui) return;
      var def = { timing: layer.timing, slides: layer.slides };
      var v = core.layerView(def, layer.state, now);
      ui.sw.setAttribute("aria-checked", layer.state.enabled ? "true" : "false");
      var label, cls;
      if (!layer.state.enabled) {
        label = T.off;
        cls = "chip";
      } else if (v.visible) {
        label = T.on;
        cls = "chip live";
      } else {
        var next = core.nextChange(def, layer.state, now);
        label = next === null ? T.hidden : T.next + clock(next - now);
        cls = "chip wait";
      }
      ui.chip.textContent = label;
      ui.chip.className = cls;
      ui.hide.disabled = !v.visible;
      ui.card.className = "layer" + (layer.state.enabled && v.visible ? " live" : "");
      layer.texts.forEach(function (t) {
        var input = ui.inputs[t.zoneId];
        if (input && document.activeElement !== input && !input.dataset.dirty) input.value = t.text;
      });
    });
    for (var id in els.scenes) els.scenes[id].className = "scene" + (view.scene === id ? " active" : "");
  }

  function onState(next) {
    view = next;
    offset = next.now - Date.now();
    if (structureKey(next) !== built) build(next);
    refresh();
  }

  // ------------------------------------------------------------------------------------------------ the live channel

  function setConn(on) {
    var d = $("dot");
    d.className = on ? "conn on" : "conn";
    d.textContent = on ? "En vivo" : "Reconectando…";
    $("offline").style.display = on ? "none" : "block";
  }

  $("hideAll").onclick = function () {
    if (!view) return;
    var now = serverNow();
    view.layers.forEach(function (layer) {
      var v = core.layerView({ timing: layer.timing, slides: layer.slides }, layer.state, now);
      if (layer.state.enabled && v.visible) send({ cmd: "hide", layerId: layer.id });
    });
  };

  function connect() {
    var url = (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/overlay?key=" + encodeURIComponent(key);
    try {
      ws = new WebSocket(url);
    } catch (e) {
      return retry();
    }
    ws.onopen = function () {
      attempts = 0;
      setConn(true);
    };
    ws.onmessage = function (event) {
      var message;
      try {
        message = JSON.parse(event.data);
      } catch (e) {
        return;
      }
      if (message.type === "state") onState(message.view);
      if (message.type === "ack" && !message.ok) fail(JSON.stringify({ error: message.error }));
    };
    ws.onclose = function (event) {
      ws = null;
      setConn(false);
      if (event && event.code === 1008) toast(T.revoked);
      retry();
    };
    ws.onerror = function () {
      try {
        ws.close();
      } catch (e) {}
    };
  }

  function retry() {
    attempts += 1;
    setTimeout(connect, Math.min(30000, 1000 * Math.pow(2, Math.min(attempts, 5))));
  }

  function pull() {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "/c/" + encodeURIComponent(key) + "/state");
    xhr.onload = function () {
      if (xhr.status === 200) {
        try {
          onState(JSON.parse(xhr.responseText));
        } catch (e) {}
      }
    };
    xhr.send();
  }

  setInterval(refresh, 500);
  setInterval(function () {
    if (!ws || ws.readyState !== 1) pull();
  }, 5000);
  connect();
  pull();
})();
