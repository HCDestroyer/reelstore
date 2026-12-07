/*
 * The output page: what OBS, Camerafi Live, Prism Live, Switcher Studio... draw as a browser source.
 *
 * It keeps NO state of its own about what is on screen: the server says how the overlay is laid out and when each layer started,
 * and this page works out, from its own clock corrected with the server's, what to show right now (OverlayCore, the same rules file
 * the server tests). So several outputs agree, a reconnecting page picks up where it should be, and a page that lost the network
 * keeps its cycle going.
 *
 * Plain ES2015 on purpose (no ?., no ??, no async, no modules): it runs inside whatever browser the streaming apps embed.
 * Everything a person can type is put on the page with textContent, never as markup.
 *
 * PREVIEW MODE (?preview=1, inside the panel's editor): no network. The page that embeds it (same origin) sends the overlay being designed
 * with postMessage and commands to try (show, hide, next, scene...); this page runs them with OverlayCore on a simulated clock (speed x1...x60)
 * and reports what is on air back. The rules are the real ones, so what is seen here is what the output will do.
 *
 * URL options:  ?bg=00ff00   paint that colour (chroma key, for apps that cannot do transparency)
 *               ?fit=stretch fill the window ignoring the canvas proportion (default: keep it, centred)
 *               ?debug=1     small status badge, and the "window" zone of an L frame outlined
 */
(function () {
  "use strict";

  var core = window.OverlayCore;
  var params = new URLSearchParams(location.search);

  // Per link (not per layer): the same overlay is loaded by apps that need different things. ?para=camerafi draws videos on a canvas and closes the app's
  // player window; the explicit switches ?canvas=1|0, ?cerrar=1|0, ?sonido=1|0 and ?audio=<ms> override what each zone says.
  var forLink = { canvas: null, close: null, sound: null, audio: null };
  (function () {
    var flag = function (name) {
      var v = params.get(name);
      return v === "1" ? true : v === "0" ? false : null;
    };
    if (params.get("para") === "camerafi") {
      forLink.canvas = true;
      forLink.close = true;
    }
    if (flag("canvas") !== null) forLink.canvas = flag("canvas");
    if (flag("cerrar") !== null) forLink.close = flag("cerrar");
    if (flag("sonido") !== null) forLink.sound = flag("sonido");
    var a = params.get("audio");
    if (a && /^\d{1,4}$/.test(a)) forLink.audio = Math.min(5000, parseInt(a, 10));
  })();
  /** What a video zone does on THIS link: the link's choice when it has one, else the zone's. */
  function videoOptions(zone) {
    return {
      canvas: forLink.canvas !== null ? forLink.canvas : zone.canvas === true,
      close: forLink.close !== null ? forLink.close : zone.closePlayer === true,
      sound: forLink.sound !== null ? forLink.sound : zone.sound === true,
      delay: forLink.audio !== null ? forLink.audio : zone.audioDelayMs > 0 ? zone.audioDelayMs : 0,
    };
  }
  var key = decodeURIComponent(location.pathname.split("/")[2] || "");
  var stage = document.getElementById("stage");
  var debugEl = document.getElementById("debug");

  var view = null; // the last state the server sent
  var offset = 0; // server clock - this device's clock, in ms
  var layers = {}; // id -> runtime
  var order = [];
  var ws = null;
  var attempts = 0;
  var status = "conectando";
  var revoked = false;

  var preview = params.get("preview") === "1";
  var sim = null; // preview only: { overlay, realStart, simStart, speed }

  var FONTS = { sans: "Helvetica, Arial, sans-serif", serif: "Georgia, 'Times New Roman', serif", mono: "'Courier New', monospace" };

  var bg = params.get("bg");
  if (bg && /^[0-9a-fA-F]{6}$/.test(bg)) document.body.style.background = "#" + bg;
  if (params.get("debug") === "1") {
    document.body.className += " debug";
    debugEl.hidden = false;
  }

  function serverNow() {
    if (preview && sim) return sim.simStart + (Date.now() - sim.realStart) * sim.speed;
    return Date.now() + offset;
  }

  // ---------------------------------------------------------------------------------------------------------- layout

  var stageW = 0;
  var stageH = 0;

  /** Fits the canvas into the window (keeping its proportion, centred) and sizes everything that depends on pixels. */
  function applyGeometry() {
    if (!view) return;
    var W = window.innerWidth;
    var H = window.innerHeight;
    var ratio = view.canvas.w / view.canvas.h;
    var w = W;
    var h = H;
    if (params.get("fit") !== "stretch") {
      if (W / H > ratio) w = H * ratio;
      else h = W / ratio;
    }
    stageW = Math.round(w);
    stageH = Math.round(h);
    stage.style.width = stageW + "px";
    stage.style.height = stageH + "px";
    stage.style.left = Math.round((W - w) / 2) + "px";
    stage.style.top = Math.round((H - h) / 2) + "px";
    for (var i = 0; i < order.length; i++) {
      var rt = layers[order[i]];
      for (var z = 0; z < rt.def.zones.length; z++) {
        var zone = rt.def.zones[z];
        var el = rt.zoneEls[zone.id];
        el.style.left = zone.x + "%";
        el.style.top = zone.y + "%";
        el.style.width = zone.w + "%";
        el.style.height = zone.h + "%";
        el.style.opacity = String(zone.opacity);
        if (zone.role === "animation" && zone.zoom && zone.zoom !== 1) { el.style.transform = "scale(" + zone.zoom + ")"; el.style.transformOrigin = "50% 50%"; } else el.style.transform = "";
        el.style.borderRadius = Math.round((zone.radius / 100) * Math.min((zone.w / 100) * stageW, (zone.h / 100) * stageH)) + "px";
        if (zone.role === "text" && zone.style) el.style.fontSize = Math.max(1, Math.round((zone.style.size / 100) * stageH)) + "px";
        if (zone.role === "window" && debugEl && !debugEl.hidden) el.title = Math.round((zone.w / 100) * view.canvas.w) + "x" + Math.round((zone.h / 100) * view.canvas.h);
      }
    }
  }

  // -------------------------------------------------------------------------------------------------------- building

  function layoutKey(def) {
    return JSON.stringify({ z: def.zones, s: def.slides, t: def.timing, c: def.schedule, x: def.transition });
  }

  function buildLayer(def) {
    var el = document.createElement("div");
    el.className = "layer";
    el.setAttribute("data-layer", def.id);
    var zoneEls = {};
    for (var i = 0; i < def.zones.length; i++) {
      var zone = def.zones[i];
      var z = document.createElement("div");
      z.className = "zone " + zone.role;
      // only boxes, texts and pictures have a background (an animation or a video that was a box before keeps the old colour in its data)
      if (zone.bg && (zone.role === "box" || zone.role === "text" || zone.role === "image")) z.style.background = zone.bg;
      if (zone.role === "text" && zone.style) {
        z.style.color = zone.style.color;
        z.style.fontWeight = zone.style.weight;
        z.style.fontStyle = zone.style.italic ? "italic" : "normal";
        z.style.textAlign = zone.style.align;
        z.style.fontFamily = FONTS[zone.style.font] || FONTS.sans;
      }
      zoneEls[zone.id] = z;
      el.appendChild(z);
    }
    stage.appendChild(el);
    return { id: def.id, def: def, key: layoutKey(def), el: el, zoneEls: zoneEls, shown: false, slide: null, suppress: null, hideTimer: null, rendered: null, anims: [] };
  }

  function destroyLayer(rt) {
    clearTimeout(rt.hideTimer);
    stopMedia(rt);
    destroyAnims(rt);
    if (rt.el.parentNode) rt.el.parentNode.removeChild(rt.el);
  }

  /**
   * The sound of a video, late: an app that captures the page shows the picture behind the sound, so the sound is played by a separate <audio> that starts
   * _delayMs after the picture (and again every time the video starts over). The video itself is muted. An <audio> does not open a player window.
   */
  function delayedAudio(video, url) {
    var audio = document.createElement("audio");
    // Not loaded until shortly before it starts: the same file is already being downloaded for the picture, and two downloads at once make a phone stutter.
    audio.preload = "none";
    audio.src = url;
    video._audio = audio;
    var last = 0;
    video.addEventListener("timeupdate", function () {
      if (video.currentTime + 0.5 < last) scheduleAudio(video); // looped: the picture started over
      last = video.currentTime;
    });
  }

  function scheduleAudio(video) {
    var audio = video._audio;
    if (!audio) return;
    clearTimeout(video._atimer);
    clearTimeout(video._ltimer);
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch (e) {}
    var lead = Math.max(0, video._delayMs - 1500);
    video._ltimer = setTimeout(function () {
      try {
        audio.load();
      } catch (e) {}
    }, lead);
    video._atimer = setTimeout(function () {
      video._audioStarted = true;
      try {
        var p = audio.play();
        if (p && p.catch) p.catch(function () {});
      } catch (e) {}
    }, video._delayMs);
  }

  function stopAudio(video) {
    clearTimeout(video._atimer);
    clearTimeout(video._ltimer);
    var audio = video._audio;
    if (!audio) return;
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch (e) {}
  }

  /**
   * Some iPhone apps (Camerafi Live) play every <video> in a native player window of their own. When a zone with closePlayer is done, ask that window
   * to close (WebKit's exit calls) and, if the video still says it is in full screen a moment later, reload the page: the output has no state of its own
   * (it recomputes from the server's clock), so it comes back where it was. Never in the panel's preview.
   */
  function closeNativePlayer(video, done) {
    if (!video._close || preview) return done();
    var full = function () {
      return video.webkitDisplayingFullscreen === true || video.webkitPresentationMode === "fullscreen" || video.webkitPresentationMode === "picture-in-picture";
    };
    if (!full()) return done();
    try {
      if (video.webkitSetPresentationMode) video.webkitSetPresentationMode("inline");
      if (video.webkitExitFullscreen) video.webkitExitFullscreen();
      if (document.webkitExitFullscreen && document.webkitIsFullScreen) document.webkitExitFullscreen();
      if (document.exitFullscreen && document.fullscreenElement) document.exitFullscreen();
    } catch (e) {}
    // The window needs a moment to go; the video is torn down only after we know whether it did.
    setTimeout(function () {
      if (full()) location.reload();
      else done();
    }, 400);
  }

  function stopMedia(rt) {
    var videos = rt.el.getElementsByTagName("video");
    for (var i = 0; i < videos.length; i++) {
      (function (v) {
        stopAudio(v);
        closeNativePlayer(v, function () {
          try {
            v.pause();
            v.removeAttribute("src");
            v.load();
          } catch (e) {}
        });
      })(videos[i]);
    }
  }

  /** Puts the content of slide `idx` in the zones (hidden or not): images, videos (loaded, paused) and texts. */
  // Each use of an animation (this layer's zone) sees the variables, clocks and events of its own, over the shared ones: two scoreboards never share a score.
  function animProviderFor(scope) {
    return function () {
      var A = window.OverlayAnim;
      return { vars: A.scopedView(view.vars || {}, scope), clocks: A.scopedView(view.clocks || {}, scope), events: A.scopedView(view.events || {}, scope), now: serverNow() };
    };
  }

  function destroyAnims(rt) {
    var list = rt.anims || [];
    for (var i = 0; i < list.length; i++) list[i].destroy();
    rt.anims = [];
  }

  function renderSlide(rt, idx) {
    if (rt.rendered === idx) return;
    stopMedia(rt);
    destroyAnims(rt);
    rt.tplEls = [];
    var slide = rt.def.slides[idx];
    for (var i = 0; i < rt.def.zones.length; i++) {
      var zone = rt.def.zones[i];
      var el = rt.zoneEls[zone.id];
      while (el.firstChild) el.removeChild(el.firstChild);
      var content = slide.contents[zone.id];
      if (!content) continue;
      if (content.type === "animation") {
        if (window.AnimDraw && window.OverlayAnim) rt.anims.push(window.AnimDraw.mount(el, content, zone, animProviderFor(rt.def.id + ":" + zone.id)));
      } else if (content.type === "text") {
        // A text may carry {{variables}} and {{clock}}: the tick keeps it up to date. Always textContent, never innerHTML.
        if (content.text.indexOf("{{") >= 0 && window.OverlayAnim) {
          el.__tpl = content.text;
          el.textContent = window.OverlayAnim.renderText(content.text, view.vars || {}, view.clocks || {}, serverNow());
          rt.tplEls.push(el);
        } else el.textContent = content.text;
      } else if (content.type === "image") {
        var img = document.createElement("img");
        img.alt = "";
        img.draggable = false;
        img.style.objectFit = zone.fit;
        img.src = content.url;
        // An animated picture (made from a video for apps that cannot show one) must start from its first frame each time the layer is shown.
        if (content.animated) img.setAttribute("data-anim", content.url);
        el.appendChild(img);
      } else if (content.type === "video") {
        var video = document.createElement("video");
        // With a delay the sound comes from a separate <audio> that starts later (see delayedAudio), so the video itself stays muted.
        var opts = videoOptions(zone);
        var delayMs = opts.sound && opts.delay > 0 ? opts.delay : 0;
        video.muted = !opts.sound || delayMs > 0; // autoplay is only certain without sound; with sound, playVideos falls back to muted if the engine refuses
        video.setAttribute("playsinline", "");
        video.setAttribute("webkit-playsinline", "");
        video.setAttribute("disablepictureinpicture", "");
        video.setAttribute("disableremoteplayback", "");
        video.setAttribute("controlslist", "nodownload nofullscreen noremoteplayback");
        video.preload = "auto";
        // Repeat inside its element (the zone's "loop"), or play once and then get out of the way: a video that has ended is a black frame
        // in some engines, so it is hidden and whatever is behind the overlay (the programme) shows through, until the element ends.
        video.loop = zone.loop === true;
        video._close = opts.close;
        if (delayMs > 0) video._delayMs = delayMs;
        video.style.objectFit = zone.fit;
        video.onended = function () {
          if (video.loop) return;
          // Hidden and taken out of the page: some apps open a video in a player of their own and leave a black window when it ends. The next show draws it again.
          video.style.visibility = "hidden";
          rt.rendered = null;
          stopAudio(video);
          closeNativePlayer(video, function () {
            try {
              video.pause();
              video.removeAttribute("src");
              video.load();
              if (video.parentNode) video.parentNode.removeChild(video);
              if (video._canvas && video._canvas.parentNode) video._canvas.parentNode.removeChild(video._canvas);
            } catch (e) {}
          });
        };
        video.src = content.url;
        el.appendChild(video);
        if (delayMs > 0) delayedAudio(video, content.url);
        if (opts.canvas) video._canvas = drawOnCanvas(rt, el, video, zone.fit);
      }
    }
    rt.rendered = idx;
  }

  // ------------------------------------------------------------------------------------------------------ animations

  function transformOf(type) {
    switch (type) {
      case "slide-left":
        return "translateX(-100%)";
      case "slide-right":
        return "translateX(100%)";
      case "slide-up":
        return "translateY(100%)";
      case "slide-down":
        return "translateY(-100%)";
      case "zoom":
        return "scale(0.9)";
      default:
        return "none";
    }
  }

  function transitionCss(t) {
    return t.type === "none" ? "none" : "opacity " + t.durationMs + "ms ease, transform " + t.durationMs + "ms ease";
  }

  /** A refused play() with sound is tried again muted: a picture without sound beats a frozen one. */
  function retryMuted(video) {
    return function () {
      if (video.muted) return;
      try {
        video.muted = true;
        var q = video.play();
        if (q && q.catch) q.catch(function () {});
      } catch (e) {}
    };
  }

  /**
   * Canvas mode (a zone's `canvas`): some apps (Camerafi Live) take a visible <video> out of the page and show it in a player window of their own. Here the
   * element stays in the page but is a 1-pixel, almost invisible thing that only plays (it still gives the sound), and its pictures are drawn on a <canvas>.
   */
  function drawOnCanvas(rt, zoneEl, video, fit) {
    var canvas = document.createElement("canvas");
    canvas.className = "vcanvas";
    canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;display:block";
    video.style.cssText = "position:absolute;left:0;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none";
    zoneEl.insertBefore(canvas, video);
    var ctx = canvas.getContext("2d");
    // Light on purpose: a phone that captures the page (Camerafi shows it at 360p or 720p) cannot use more, and a heavy canvas makes the video stutter.
    // At most ~25 pictures a second, only when the video has a new one, and never wider than 960 px.
    var lastTime = -1;
    var lastDraw = 0;
    function frame() {
      if (!canvas.parentNode) return; // the zone was emptied: stop
      var now = Date.now();
      var w = zoneEl.clientWidth;
      var h = zoneEl.clientHeight;
      if (w > 0 && h > 0 && rt.el.style.visibility !== "hidden" && video.readyState >= 2 && video.videoWidth > 0 && video.currentTime !== lastTime && now - lastDraw >= 38) {
        lastTime = video.currentTime;
        lastDraw = now;
        var scale = Math.min(1, 960 / w);
        var cw = Math.round(w * scale);
        var ch = Math.round(h * scale);
        if (canvas.width !== cw || canvas.height !== ch) {
          canvas.width = cw;
          canvas.height = ch;
        }
        var k = fit === "cover" ? Math.max(cw / video.videoWidth, ch / video.videoHeight) : Math.min(cw / video.videoWidth, ch / video.videoHeight);
        var dw = Math.round(video.videoWidth * k);
        var dh = Math.round(video.videoHeight * k);
        if (dw < cw || dh < ch) ctx.clearRect(0, 0, cw, ch); // bars around a picture that does not fill the zone
        ctx.drawImage(video, Math.round((cw - dw) / 2), Math.round((ch - dh) / 2), dw, dh);
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    return canvas;
  }

  /** Starts every animated picture of a layer from its first frame: a new element replaces the old one once it has loaded (no empty flash). */
  function restartAnimations(rt) {
    var imgs = rt.el.getElementsByTagName("img");
    for (var i = 0; i < imgs.length; i++) {
      var old = imgs[i];
      var url = old.getAttribute("data-anim");
      if (!url) continue;
      (function (old, url) {
        var fresh = new Image();
        fresh.alt = "";
        fresh.draggable = false;
        fresh.style.objectFit = old.style.objectFit;
        fresh.setAttribute("data-anim", url);
        fresh.onload = function () {
          if (old.parentNode) old.parentNode.replaceChild(fresh, old);
        };
        fresh.src = url + (url.indexOf("?") >= 0 ? "&" : "?") + "r=" + Date.now();
      })(old, url);
    }
  }

  function playVideos(rt) {
    restartAnimations(rt);
    var videos = rt.el.getElementsByTagName("video");
    for (var i = 0; i < videos.length; i++) {
      try {
        videos[i].style.visibility = "";
        if (videos[i].currentTime > 0.05) videos[i].currentTime = 0; // seeking a video that is already at the start makes some engines stall
        var p = videos[i].play();
        if (p && p.catch) p.catch(retryMuted(videos[i]));
        if (videos[i]._audio) scheduleAudio(videos[i]);
      } catch (e) {}
    }
  }

  function show(rt, idx, animate) {
    clearTimeout(rt.hideTimer);
    renderSlide(rt, idx);
    var t = rt.def.transition["in"];
    var el = rt.el;
    el.style.transition = "none";
    el.style.visibility = "visible";
    if (animate && t.type !== "none") {
      el.style.opacity = "0";
      el.style.transform = transformOf(t.type);
      void el.offsetWidth; // the start position must be painted before the transition begins
    }
    el.style.transition = transitionCss(t);
    el.style.opacity = "1";
    el.style.transform = "none";
    rt.shown = true;
    rt.slide = idx;
    playVideos(rt);
    var anims = rt.anims || [];
    for (var ai = 0; ai < anims.length; ai++) anims[ai].start();
  }

  function hide(rt) {
    if (!rt.shown) return;
    var t = rt.def.transition.out;
    var el = rt.el;
    el.style.transition = transitionCss(t);
    el.style.opacity = "0";
    el.style.transform = transformOf(t.type);
    rt.shown = false;
    // An animation plays its own way out; the layer stays until it has ended.
    var leaveMs = 0;
    var anims = rt.anims || [];
    for (var ai = 0; ai < anims.length; ai++) leaveMs = Math.max(leaveMs, anims[ai].leave());
    clearTimeout(rt.hideTimer);
    rt.hideTimer = setTimeout(function () {
      el.style.visibility = "hidden";
      rt.rendered = null;
      stopMedia(rt);
      destroyAnims(rt);
    }, Math.max(t.type === "none" ? 0 : t.durationMs, leaveMs) + 60);
  }

  // ----------------------------------------------------------------------------------------------------------- loop

  function tick() {
    if (!view) return;
    var now = serverNow();
    if (window.OverlayAnim) {
      for (var li = 0; li < order.length; li++) {
        var tpls = layers[order[li]].tplEls || [];
        for (var ti = 0; ti < tpls.length; ti++) {
          var shown = window.OverlayAnim.renderText(tpls[ti].__tpl, view.vars || {}, view.clocks || {}, now);
          if (tpls[ti].textContent !== shown) tpls[ti].textContent = shown;
        }
      }
    }
    for (var i = 0; i < order.length; i++) {
      var rt = layers[order[i]];
      var def = rt.def;
      var layer = { timing: def.timing, slides: def.slides, schedule: def.schedule };
      var v = revoked ? { visible: false } : core.layerView(layer, def.state, now);
      var outMs = def.transition.out.type === "none" ? 0 : def.transition.out.durationMs;
      var inMs = def.transition["in"].type === "none" ? 0 : def.transition["in"].durationMs;
      // The window of a showing includes its own transitions: the way out starts early so it ends where the window ends.
      var leaving = v.visible && v.until !== null && def.timing.mode !== "always" && now >= Math.max(v.since + inMs, v.until - outMs);
      if (v.visible && !leaving && rt.suppress !== v.since) {
        if (!rt.shown) show(rt, v.slide, !rt.redrawn);
        else if (rt.slide !== v.slide) show(rt, v.slide, true); // the next slide of a layer that stays up
        rt.redrawn = false;
      } else {
        if (leaving) rt.suppress = v.since; // do not bring this showing back during its last milliseconds
        if (rt.shown) hide(rt);
        // About to appear: load its pictures and videos now, so the first frame is not an empty box.
        if (!rt.shown && !revoked && rt.el.style.visibility !== "visible") {
          var next = core.nextChange(layer, def.state, now);
          if (next !== null && next - now < 4000) {
            var upcoming = core.layerView(layer, def.state, next + 1);
            if (upcoming.visible) renderSlide(rt, upcoming.slide);
          }
        }
      }
    }
    if (!debugEl.hidden) debugEl.textContent = status + " · ventana " + window.innerWidth + "x" + window.innerHeight + " · lienzo " + stageW + "x" + stageH + " · rev " + (view.rev || 0) + " · reloj " + (offset >= 0 ? "+" : "") + offset + " ms";
  }

  /** A new state from the server: keep the layers whose layout did not change (so a switch does not make them blink). */
  function onState(next) {
    view = next;
    if (!preview) offset = next.now - Date.now();
    revoked = false;
    var seen = {};
    order = [];
    for (var i = 0; i < next.layers.length; i++) {
      var def = next.layers[i];
      seen[def.id] = true;
      order.push(def.id);
      var rt = layers[def.id];
      var wasShown = rt ? rt.shown : false;
      if (rt && rt.key !== layoutKey(def)) {
        destroyLayer(rt);
        rt = null;
      }
      if (!rt) {
        rt = buildLayer(def);
        layers[def.id] = rt;
        // An edit while the layer was on screen redraws it in place, without a new entrance.
        rt.redrawn = wasShown;
      }
      rt.def = def; // the live state travels with the definition
    }
    for (var id in layers) {
      if (!seen[id]) {
        destroyLayer(layers[id]);
        delete layers[id];
      }
    }
    applyGeometry();
    preloadImages(next);
    tick();
  }

  var preloaded = {};
  function preloadImages(v) {
    var count = 0;
    for (var i = 0; i < v.layers.length && count < 60; i++) {
      for (var s = 0; s < v.layers[i].slides.length; s++) {
        var contents = v.layers[i].slides[s].contents;
        for (var zone in contents) {
          var c = contents[zone];
          if (c && c.type === "image" && !preloaded[c.url]) {
            preloaded[c.url] = new Image();
            preloaded[c.url].src = c.url;
            count++;
          }
        }
      }
    }
  }

  // ----------------------------------------------------------------------------------------------- the live channel

  function setStatus(text) {
    status = text;
  }

  function connect() {
    var url = (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/overlay?key=" + encodeURIComponent(key);
    try {
      ws = new WebSocket(url);
    } catch (e) {
      return retry();
    }
    ws.onopen = function () {
      attempts = 0;
      setStatus("conectado");
    };
    ws.onmessage = function (event) {
      var message;
      try {
        message = JSON.parse(event.data);
      } catch (e) {
        return;
      }
      if (message.type === "state") onState(message.view);
    };
    ws.onclose = function (event) {
      ws = null;
      setStatus("sin conexión");
      if (event && event.code === 1008) {
        // The link was regenerated or the overlay deleted: show nothing, and look again now and then.
        revoked = true;
        tick();
      }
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

  /** The safety net: a socket that died quietly delays an update, never loses it. */
  function poll() {
    var xhr = new XMLHttpRequest();
    xhr.open("GET", "/o/" + encodeURIComponent(key) + "/state");
    xhr.onload = function () {
      if (xhr.status === 200) {
        try {
          var next = JSON.parse(xhr.responseText);
          if (!view || next.rev !== view.rev) onState(next);
        } catch (e) {}
      } else if (xhr.status === 404) {
        revoked = true;
        tick();
      }
    };
    xhr.send();
  }

  // ------------------------------------------------------------------------------------------------------ preview mode

  function simClock(speed) {
    var now = sim ? serverNow() : Date.now();
    return { realStart: Date.now(), simStart: now, speed: speed || (sim ? sim.speed : 1) };
  }

  /** Draws the overlay being designed with the live state of the simulation. */
  function pushPreview() {
    if (!sim || !sim.overlay) return;
    var o = sim.overlay;
    core.ensureLive(o, serverNow());
    var out = { id: "preview", name: o.name || "", rev: ++sim.rev, now: serverNow(), canvas: o.canvas, layers: [] };
    for (var i = 0; i < o.layers.length; i++) {
      var copy = {};
      for (var k in o.layers[i]) copy[k] = o.layers[i][k];
      copy.state = o.live.layers[o.layers[i].id];
      out.layers.push(copy);
    }
    onState(out);
  }

  function reportPreview() {
    if (!sim || !sim.overlay || !window.parent || window.parent === window) return;
    var o = sim.overlay;
    var now = serverNow();
    var layersOut = [];
    for (var i = 0; i < o.layers.length; i++) {
      var l = o.layers[i];
      var st = o.live.layers[l.id];
      var def = { timing: l.timing, slides: l.slides, schedule: l.schedule };
      var v = core.layerView(def, st, now);
      layersOut.push({
        id: l.id,
        enabled: !!st.enabled,
        visible: !!v.visible,
        forced: !!v.forced,
        slide: v.slide,
        outside: !!(l.schedule && l.timing.mode !== "manual" && !core.inSchedule(l.schedule, now)),
        next: core.nextChange(def, st, now),
      });
    }
    window.parent.postMessage({ type: "rs-state", now: now, speed: sim.speed, scene: o.live.scene || null, layers: layersOut }, location.origin);
  }

  function onPreviewMessage(event) {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    var m = event.data;
    if (!m || typeof m !== "object") return;
    if (m.type === "rs-draft" && m.draft && m.draft.canvas && m.draft.layers) {
      var old = sim ? sim.overlay : null;
      var clock = simClock();
      sim = { overlay: m.draft, realStart: clock.realStart, simStart: clock.simStart, speed: clock.speed, rev: sim ? sim.rev : 0 };
      sim.overlay.scenes = m.draft.scenes || [];
      sim.overlay.live = old && old.live ? old.live : null; // the simulation goes on while the design changes
      pushPreview();
      reportPreview();
    } else if (sim && m.type === "rs-cmd" && m.cmd) {
      core.applyCommand(sim.overlay, m.cmd, serverNow());
      pushPreview();
      reportPreview();
    } else if (sim && m.type === "rs-speed" && typeof m.speed === "number" && m.speed > 0 && m.speed <= 120) {
      var c = simClock(m.speed);
      sim.realStart = c.realStart;
      sim.simStart = c.simStart;
      sim.speed = c.speed;
      reportPreview();
    } else if (sim && m.type === "rs-restart") {
      sim.overlay.live = null;
      sim.realStart = Date.now();
      sim.simStart = Date.now();
      pushPreview();
      reportPreview();
    }
  }

  window.addEventListener("resize", applyGeometry);
  setInterval(tick, 100);
  if (preview) {
    document.body.className += " debug"; // outlines the programme window of an L frame
    window.addEventListener("message", onPreviewMessage);
    setInterval(reportPreview, 400);
    if (window.parent && window.parent !== window) window.parent.postMessage({ type: "rs-ready" }, location.origin);
  } else {
    setInterval(function () {
      if (!ws || ws.readyState !== 1) poll();
    }, 5000);
    setInterval(poll, 60000);
    connect();
    poll();
  }
})();
