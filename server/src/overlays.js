import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { sameSecret } from "./auth.js";
import { extensionOf } from "./model.js";
import { parseAnimationParams } from "./overlay-model.js";

import { createHistory } from "./overlay-history.js";
import { buildReport, snapshot } from "./overlay-report.js";
const core = createRequire(import.meta.url)("./overlay-core.cjs");
const anim = createRequire(import.meta.url)("./overlay-anim.cjs");

/**
 * The live side of overlays: the two secret links of each overlay, what the output page and the control page are told, and the
 * WebSocket channel that keeps them in step.
 *
 *   output link  /o/<outKey>   read only: what OBS, Camerafi Live, Prism Live, Switcher Studio... load as a browser source
 *   control link /c/<ctlKey>   may send commands (show, hide, next, scenes, texts) from a phone or a tablet, no account needed
 *
 * Those apps cannot log in, so the link IS the credential: long, random and regenerable. The output key can only read; it can
 * ask for the media of THAT overlay (`/media/<file>?ov=<key>`) and nothing else of the library.
 */

export const newOutKey = () => `ou_${randomBytes(18).toString("base64url")}`;
export const newScoreKey = () => `os_${randomBytes(18).toString("base64url")}`;
export const newCtlKey = () => `oc_${randomBytes(18).toString("base64url")}`;

const MAX_SOCKETS_PER_OVERLAY = 24;
/** Commands per overlay in a window: a control page that goes wild cannot flood everybody. */
const COMMANDS_PER_WINDOW = 30;
const COMMAND_WINDOW_MS = 10_000;
/** How many command ids per overlay are remembered to recognise a repeated one. */
const RECENT_COMMANDS = 64;

export function createOverlays({ db, save, historyDir = null }) {
  const history = historyDir ? createHistory(historyDir) : null;
  /** socket -> { overlayId, role: "out" | "ctl", alive, rev } */
  const sockets = new Map();
  const windows = new Map(); // overlayId -> { start, count }
  const recent = new Map(); // overlayId -> Map(cid -> result promise), see command()

  let closing = false; // the server is stopping: sockets going away then are not 'outputs leaving' (the next start closes the open stretch)
  const outputsOf = (overlayId) => [...sockets.values()].filter((i) => i.overlayId === overlayId && i.role === "out").length;
  /** One history line for the overlay as it is now (state of every layer and how many outputs are connected): what the report replays. */
  const record = (overlay) => {
    if (history && overlay?.live) history.append(overlay.id, snapshot(overlay, outputsOf(overlay.id), Date.now()));
  };
  // A restart disconnects every output: close the open stretch of each overlay that was being watched.
  if (history) {
    for (const overlay of db.overlays) {
      history.read(overlay.id).then((entries) => {
        if (entries.length && entries[entries.length - 1].o > 0) {
          core.ensureLive(overlay, Date.now());
          record(overlay);
        }
      });
    }
  }

  /** The overlay behind a link and what the link allows: { overlay, role } or null. Compared in constant time. */
  function byKey(key) {
    if (typeof key !== "string" || key.length < 20 || key.length > 80) return null;
    for (const overlay of db.overlays) {
      if (sameSecret(key, overlay.outKey)) return { overlay, role: "out" };
      if (sameSecret(key, overlay.ctlKey)) return { overlay, role: "ctl" };
      // The scorer's link: the score, the clock, the events and the settings of the animations, and nothing else.
      if (overlay.scoreKey && sameSecret(key, overlay.scoreKey)) return { overlay, role: "score" };
    }
    return null;
  }

  /** Every media file an overlay uses: directly, or as the logo of a sponsor. */
  function mediaIdsOf(overlay) {
    const ids = new Set();
    const add = (content) => {
      if (!content) return;
      if (content.type === "media") ids.add(content.mediaId);
      if (content.type === "sponsor") for (const m of db.sponsors.find((s) => s.id === content.sponsorId)?.logoMediaIds ?? []) ids.add(m);
      if (content.type === "animation") {
        const a = db.animations.find((x) => x.id === content.animationId);
        for (const p of a?.params ?? []) {
          if (p.type === "image" && typeof content.params?.[p.id] === "string") ids.add(content.params[p.id]);
          if (p.type === "team") {
            const team = db.teams.find((t) => t.id === content.params?.[`${p.id}Team`]);
            if (team?.logoMediaId) ids.add(team.logoMediaId);
          }
        }
      }
    };
    for (const layer of overlay.layers) {
      for (const zone of layer.zones) add(zone.content);
      for (const slide of layer.slides) for (const content of Object.values(slide.contents)) add(content);
    }
    // The crests of the teams the control may pick while on air.
    for (const id of overlay.controlTeams ?? []) {
      const team = db.teams.find((t) => t.id === id);
      if (team?.logoMediaId) ids.add(team.logoMediaId);
    }
    return ids;
  }

  /** The sponsors an overlay points at (an editor may keep using them even when they cannot see them). */
  function sponsorIdsOf(overlay) {
    const ids = new Set();
    const add = (content) => content?.type === "sponsor" && ids.add(content.sponsorId);
    for (const layer of overlay.layers) {
      for (const zone of layer.zones) add(zone.content);
      for (const slide of layer.slides) for (const content of Object.values(slide.contents)) add(content);
    }
    return ids;
  }

  /** The teams an overlay's animations use (a team param is stored as `<param>Team`). */
  function teamIdsOf(overlay) {
    const ids = new Set(overlay.controlTeams ?? []);
    const add = (content) => {
      if (content?.type !== "animation") return;
      for (const [key, value] of Object.entries(content.params ?? {})) if (key.endsWith("Team") && typeof value === "string") ids.add(value);
    };
    for (const layer of overlay.layers) {
      for (const zone of layer.zones) add(zone.content);
      for (const slide of layer.slides) for (const content of Object.values(slide.contents)) add(content);
    }
    return ids;
  }

  /** The animations an overlay uses (an editor may keep using them even when they cannot see them). */
  function animationIdsOf(overlay) {
    const ids = new Set();
    const add = (content) => content?.type === "animation" && ids.add(content.animationId);
    for (const layer of overlay.layers) {
      for (const zone of layer.zones) add(zone.content);
      for (const slide of layer.slides) for (const content of Object.values(slide.contents)) add(content);
    }
    return ids;
  }

  const mediaUrl = (media, key) => `/media/${media.id}${extensionOf(media.filename)}?ov=${encodeURIComponent(key)}`;

  /** A zone's content as the page needs it: ready to draw, with the address of the file. */
  function resolve(content, key, overrides) {
    if (!content) return null;
    if (content.type === "text") return { type: "text", text: content.text };
    if (content.type === "media") {
      const media = db.media.find((m) => m.id === content.mediaId);
      return media ? { type: media.type, url: mediaUrl(media, key), animated: media.animated === true } : null;
    }
    if (content.type === "animation") {
      const a = db.animations.find((x) => x.id === content.animationId);
      if (!a) return null;
      // What the control changed while on air lies over what the design saved (null = taken away).
      if (overrides) {
        const merged = { ...(content.params ?? {}) };
        for (const [k, v] of Object.entries(overrides)) {
          if (v === null) delete merged[k];
          else merged[k] = v;
        }
        content = { ...content, params: merged };
      }
      const params = {};
      const images = {};
      for (const p of a.params) {
        const value = Object.hasOwn(content.params ?? {}, p.id) ? content.params[p.id] : p.default;
        if (p.type === "team") {
          // The team of the library wins; without one the name typed (or the default) is used, with its own colour.
          const team = db.teams.find((t) => t.id === content.params?.[`${p.id}Team`]);
          const name = team ? team.name : String(value ?? "");
          params[`p.${p.id}`] = name;
          params[`p.${p.id}.short`] = team ? team.short : name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3).toUpperCase();
          params[`p.${p.id}.color`] = team ? team.color : p.color ?? "#5b4bf0";
          params[`p.${p.id}.color2`] = team ? team.color2 : "#ffffff";
          // The first 18 players of the list, for line-ups: number, name and position as p.<id>.n1, .p1, .pos1 ...
          for (let k = 0; k < 18; k++) {
            const player = team?.players[k];
            params[`p.${p.id}.n${k + 1}`] = player ? String(player.number) : "";
            params[`p.${p.id}.p${k + 1}`] = player ? player.name : "";
            params[`p.${p.id}.pos${k + 1}`] = player ? player.position : "";
          }
          const logo = team?.logoMediaId ? db.media.find((m) => m.id === team.logoMediaId && m.type === "image") : undefined;
          if (logo) images[`p.${p.id}.logo`] = mediaUrl(logo, key);
        } else if (p.type === "image") {
          const media = typeof value === "string" ? db.media.find((m) => m.id === value && m.type === "image") : undefined;
          if (media) images[`p.${p.id}`] = mediaUrl(media, key);
        } else params[`p.${p.id}`] = value;
      }
      return { type: "animation", images, animationId: a.id, rev: a.rev ?? 1, weight: a.weight, elements: a.elements, motions: a.motions, rules: a.rules, vars: a.vars ?? {}, clocks: a.clocks ?? [], params };
    }
    if (content.type === "sponsor") {
      const sponsor = db.sponsors.find((s) => s.id === content.sponsorId);
      const media = db.media.find((m) => m.id === sponsor?.logoMediaIds[content.logoIndex ?? 0]);
      return media ? { type: "image", url: mediaUrl(media, key), name: sponsor.name } : null;
    }
    return null;
  }

  /** What the output page draws from: layout, contents resolved, timing and the live state. Never any key or owner. */
  function outputView(overlay, now = Date.now()) {
    core.ensureLive(overlay, now);
    return {
      id: overlay.id,
      name: overlay.name,
      rev: overlay.rev ?? 0,
      now,
      canvas: overlay.canvas,
      layers: overlay.layers.map((layer) => ({
        id: layer.id,
        format: layer.format,
        timing: layer.timing,
        schedule: layer.schedule ?? null,
        transition: layer.transition,
        zones: layer.zones.map((zone) => ({ id: zone.id, role: zone.role, x: zone.x, y: zone.y, w: zone.w, h: zone.h, fit: zone.fit, bg: zone.bg, radius: zone.radius, opacity: zone.opacity, style: zone.style ?? null, loop: zone.loop === true, sound: zone.sound === true, canvas: zone.canvas === true, closePlayer: zone.closePlayer === true, audioDelayMs: zone.audioDelayMs ?? 0, ...(zone.role === "animation" ? { zoom: zone.zoom ?? 1 } : {}) })),
        // Each slide carries the content of EVERY zone: the slide's own, or else the zone's default.
        slides: layer.slides.map((slide) => ({
          id: slide.id,
          durationMs: slide.durationMs,
          contents: Object.fromEntries(
            layer.zones.map((zone) => [zone.id, resolve(Object.hasOwn(slide.contents, zone.id) ? slide.contents[zone.id] : zone.content, overlay.outKey, overlay.live.uses?.[`${layer.id}:${zone.id}`]?.params)]),
          ),
        })),
        state: overlay.live.layers[layer.id],
      })),
      vars: overlay.live.vars ?? {},
      clocks: overlay.live.clocks ?? {},
      events: overlay.live.events ?? {},
    };
  }

  /** What a slide puts on screen, in a few words, so the control can offer it by name: a sponsor, a file or a text. */
  function slideLabel(layer, slide, index) {
    for (const zone of layer.zones) {
      const content = Object.hasOwn(slide.contents, zone.id) ? slide.contents[zone.id] : zone.content;
      if (content?.type === "sponsor") return db.sponsors.find((x) => x.id === content.sponsorId)?.name ?? `#${index + 1}`;
      if (content?.type === "media") return db.media.find((m) => m.id === content.mediaId)?.name ?? `#${index + 1}`;
      if (content?.type === "text" && content.text.trim()) return content.text.trim().slice(0, 32);
    }
    return `#${index + 1}`;
  }

  /** The buttons that the animations of a layer add to the control: one block per animation, each control with the variable or clock it drives. */
  function widgetsOf(layer) {
    // One block per USE of an animation (a zone of the layer), not per animation: two scoreboards of the same design are two panels with scores of their own.
    const uses = layer.zones.filter((z) => z.role === "animation").map((z) => ({ zone: z, content: animationOf(layer, z) })).filter((u) => u.content);
    const out = [];
    for (const { zone, content } of uses) {
      const a = db.animations.find((x) => x.id === content.animationId);
      if (!a || !(a.controls.length || a.params.length)) continue;
      const scope = `${layer.id}:${zone.id}`;
      const same = uses.filter((u) => u.content.animationId === a.id).length > 1;
      out.push({ animationId: a.id, name: same ? `${a.name} · zona ${layer.zones.indexOf(zone) + 1}` : a.name, scope, controls: a.controls, params: a.params, clocks: a.clocks ?? [], vars: a.vars ?? {}, panel: a.panel ?? null, uses: [scope] });
    }
    return out;
  }

  /** The uses ("<layer>:<zone>") of animations an overlay has: what a scoped command may point at. */
  function useKeysOf(overlay) {
    const keys = new Set();
    for (const layer of overlay.layers) for (const zone of layer.zones) if (zone.role === "animation" && animationOf(layer, zone)) keys.add(`${layer.id}:${zone.id}`);
    return keys;
  }

  /** Takes out the scoped variables, clocks and events of uses that no longer exist (a deleted layer or zone). */
  function pruneScoped(overlay) {
    const live = overlay.live;
    if (!live) return;
    const keys = useKeysOf(overlay);
    for (const dict of [live.vars, live.clocks, live.events]) {
      if (!dict) continue;
      for (const k of Object.keys(dict)) {
        const i = k.indexOf("|");
        if (i > 0 && !keys.has(k.slice(0, i))) delete dict[k];
      }
    }
  }

  /** What the control page shows: the buttons (in their order, with the look they were given), the scenes, and the texts that can be edited live. */
  function controlView(overlay, now = Date.now(), role = "ctl") {
    const linkKey = role === "score" ? overlay.scoreKey : overlay.ctlKey;
    core.ensureLive(overlay, now);
    const byId = (list) => new Map(list.map((x) => [x.id, x]));
    const layerById = byId(overlay.layers);
    const sceneById = byId(overlay.scenes);
    const padOf = (item) => ({ label: item.pad?.label ?? null, color: item.pad?.color ?? null, hidden: item.pad?.hidden === true });
    return {
      id: overlay.id,
      name: overlay.name,
      rev: overlay.rev ?? 0,
      now,
      role,
      scene: overlay.live.scene ?? null,
      vars: overlay.live.vars ?? {},
      clocks: overlay.live.clocks ?? {},
      events: overlay.live.events ?? {},
      uses: Object.fromEntries(Object.entries(overlay.live.uses ?? {}).map(([k, v]) => [k, v.params])),
      undo: (overlay.live.undo ?? []).map((u) => u.label),
      teams: (overlay.controlTeams ?? []).flatMap((id) => {
        const t = db.teams.find((x) => x.id === id);
        const logo = t?.logoMediaId ? db.media.find((m) => m.id === t.logoMediaId && m.type === "image") : undefined;
        return t ? [{ id: t.id, name: t.name, short: t.short, color: t.color, color2: t.color2, logo: logo ? mediaUrl(logo, linkKey) : null }] : [];
      }),
      scenes: core.padOrder(overlay, "scene").map((id) => ({ id, name: sceneById.get(id).name, pad: padOf(sceneById.get(id)) })),
      layers: core.padOrder(overlay, "layer").map((id) => {
        const layer = layerById.get(id);
        const state = overlay.live.layers[layer.id];
        const view = core.layerView(layer, state, now);
        return {
          id: layer.id,
          name: layer.name,
          pad: padOf(layer),
          format: layer.format,
          mode: layer.timing.mode,
          enabled: state.enabled,
          visible: view.visible,
          forced: view.forced,
          slide: view.slide,
          // The control page works out what is on screen itself (it changes with time), from the same rules the output uses.
          timing: layer.timing,
          schedule: layer.schedule ?? null,
          state,
          slides: layer.slides.map((sl, i) => ({ id: sl.id, durationMs: sl.durationMs, label: slideLabel(layer, sl, i) })),
          widgets: widgetsOf(layer),
          texts: layer.zones
            .filter((z) => z.role === "text")
            .map((z) => ({ zoneId: z.id, text: z.content?.type === "text" ? z.content.text : "" })),
        };
      }),
    };
  }


  const viewFor = (overlay, role) => (role === "out" ? outputView(overlay) : controlView(overlay, Date.now(), role));

  const send = (ws, message) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };

  /** Tells everyone connected to `overlay` its new state (each role gets its own view). */
  function broadcast(overlay) {
    for (const [ws, info] of sockets) {
      if (info.overlayId !== overlay.id) continue;
      info.rev = overlay.rev ?? 0;
      send(ws, { type: "state", view: viewFor(overlay, info.role) });
    }
  }

  /** After any change of the stored data (an edit in the panel, a deleted file): tell the overlays whose revision moved. */
  function broadcastChanged() {
    for (const overlay of db.overlays) {
      if ([...sockets.values()].some((i) => i.overlayId === overlay.id && i.rev !== (overlay.rev ?? 0))) broadcast(overlay);
    }
  }

  /** Throttle for control commands. */
  function allowCommand(overlay) {
    const now = Date.now();
    const w = windows.get(overlay.id);
    if (!w || now - w.start > COMMAND_WINDOW_MS) {
      windows.set(overlay.id, { start: now, count: 1 });
      return true;
    }
    w.count += 1;
    return w.count <= COMMANDS_PER_WINDOW;
  }

  /**
   * Applies a command (from the control link, a control socket or the panel). Returns { ok, error? } and, when something changed,
   * saves it and tells everybody.
   */
  /** What the scorer's link may send: numbers, clocks, events and the settings of an animation (never show, hide, scenes, texts, buttons or links). */
  const SCORE_COMMANDS = new Set(["var", "clock", "event", "param", "undo"]);

  async function command(overlay, cmd, role = "ctl") {
    if (role === "score" && !SCORE_COMMANDS.has(cmd?.cmd)) return { ok: false, error: "this link only keeps the score" };
    // A command may carry a `cid` chosen by the sender. A phone on a bad connection sends it again when the answer is lost, and the
    // second copy must not toggle or skip twice, even while the first is still being saved: both get the same answer.
    const cid = typeof cmd?.cid === "string" && cmd.cid.length > 0 && cmd.cid.length <= 64 ? cmd.cid : null;
    if (!cid) return apply(overlay, cmd);
    let seen = recent.get(overlay.id);
    if (!seen) recent.set(overlay.id, (seen = new Map()));
    if (seen.has(cid)) return seen.get(cid);
    const pending = apply(overlay, cmd);
    seen.set(cid, pending);
    if (seen.size > RECENT_COMMANDS) seen.delete(seen.keys().next().value);
    const result = await pending;
    if (!result.ok) seen.delete(cid); // a refusal (too many commands...) may succeed when sent again
    return result;
  }

  /** The starting value an animation of this overlay declares for a variable (a quarter starts at 1, a possession bar at 50), or undefined. */
  function declaredStart(overlay, name, scope) {
    if (scope) {
      const [layerId, zoneId] = [scope.slice(0, scope.indexOf(":")), scope.slice(scope.indexOf(":") + 1)];
      const layer = overlay.layers.find((l) => l.id === layerId);
      const zone = layer?.zones.find((z) => z.id === zoneId);
      const a = zone && layer ? db.animations.find((x) => x.id === animationOf(layer, zone)?.animationId) : null;
      return a && Object.hasOwn(a.vars ?? {}, name) ? a.vars[name] : undefined;
    }
    for (const id of animationIdsOf(overlay)) {
      const a = db.animations.find((x) => x.id === id);
      if (a && Object.hasOwn(a.vars ?? {}, name)) return a.vars[name];
    }
    return undefined;
  }

  // ---------------------------------------------------------------------------------------- live settings of an animation
  const MAX_UNDO = 10;

  /** The animation content a (layer, zone) shows: the zone's own, or else the first slide that overrides it with an animation. */
  function animationOf(layer, zone) {
    const candidates = [zone.content, ...layer.slides.map((sl) => (Object.hasOwn(sl.contents, zone.id) ? sl.contents[zone.id] : null))];
    return candidates.find((c) => c?.type === "animation") ?? null;
  }

  /** What an overlay's animation settings can be set to from the control: its declared parameters, text/colour/number/team only (no pictures: the control sees no library). */
  function teamCtx(overlay) {
    return { mediaTypes: new Map(), teams: new Map((overlay.controlTeams ?? []).map((id) => [id, db.teams.find((t) => t.id === id)]).filter(([, t]) => t)) };
  }

  /** `{ cmd: "param", layerId, zoneId, params: { id: value, idTeam: teamId | null }, reset? }` (the settings of one use, changed while on air). */
  function applyParam(overlay, cmd) {
    const layer = overlay.layers.find((l) => l.id === cmd.layerId);
    const zone = layer?.zones.find((z) => z.id === cmd.zoneId && z.role === "animation");
    if (!layer || !zone) return { ok: false, error: "layer or animation zone not found" };
    const content = animationOf(layer, zone);
    const a = content && db.animations.find((x) => x.id === content.animationId);
    if (!a) return { ok: false, error: "this zone has no animation" };
    const key = `${layer.id}:${zone.id}`;
    overlay.live.uses ??= {};
    if (cmd.reset === true) {
      delete overlay.live.uses[key];
      return { ok: true };
    }
    if (typeof cmd.params !== "object" || cmd.params === null || Array.isArray(cmd.params)) return { ok: false, error: "params must be an object" };
    let parsed;
    try {
      parsed = parseAnimationParams(cmd.params, a.params, "params", teamCtx(overlay));
    } catch (error) {
      return { ok: false, error: error.message };
    }
    // `null` on a team takes the team away (the typed name shows again).
    for (const p of a.params) if (p.type === "team" && cmd.params[`${p.id}Team`] === null) parsed[`${p.id}Team`] = null;
    if (Object.keys(parsed).length === 0) return { ok: false, error: "nothing to change" };
    const current = overlay.live.uses[key]?.params ?? {};
    overlay.live.uses[key] = { params: { ...current, ...parsed } };
    return { ok: true };
  }

  /** "Guardar como predeterminado": what the control changed becomes the design's own settings. */
  function applyParamSave(overlay, cmd) {
    const layer = overlay.layers.find((l) => l.id === cmd.layerId);
    const zone = layer?.zones.find((z) => z.id === cmd.zoneId && z.role === "animation");
    const key = `${cmd.layerId}:${cmd.zoneId}`;
    const overrides = overlay.live.uses?.[key]?.params;
    if (!layer || !zone) return { ok: false, error: "layer or animation zone not found" };
    if (!overrides || Object.keys(overrides).length === 0) return { ok: false, error: "nothing to save" };
    const fold = (content) => {
      if (content?.type !== "animation") return;
      content.params ??= {};
      for (const [k, v] of Object.entries(overrides)) {
        if (v === null) delete content.params[k];
        else content.params[k] = v;
      }
    };
    fold(zone.content);
    for (const slide of layer.slides) if (Object.hasOwn(slide.contents, zone.id)) fold(slide.contents[zone.id]);
    delete overlay.live.uses[key];
    return { ok: true, config: true };
  }

  /** What an action changes, noted BEFORE it is applied, so "Deshacer" can put it back. */
  function snapshotFor(overlay, cmd) {
    const live = overlay.live ?? {};
    // Only own properties: a name like "constructor" must never reach the snapshot (the command itself is refused later).
    if (cmd?.cmd === "var" && typeof cmd.name === "string") {
      const key = anim.scopedName(cmd.scope, cmd.name);
      const had = Object.hasOwn(live.vars ?? {}, key);
      return { label: cmd.name, kind: "var", name: key, had, value: had ? live.vars[key] : undefined };
    }
    if (cmd?.cmd === "clock" && typeof cmd.name === "string") {
      const key = anim.scopedName(cmd.scope, cmd.name);
      const had = Object.hasOwn(live.clocks ?? {}, key);
      return { label: cmd.name, kind: "clock", name: key, had, clock: had ? structuredClone(live.clocks[key]) : undefined };
    }
    if (cmd?.cmd === "param" && typeof cmd.layerId === "string" && typeof cmd.zoneId === "string") {
      const key = `${cmd.layerId}:${cmd.zoneId}`;
      const had = Object.hasOwn(live.uses ?? {}, key);
      return { label: "ajustes", kind: "param", key, had, value: had ? structuredClone(live.uses[key]) : undefined };
    }
    return null;
  }

  function applyUndo(overlay) {
    const entry = overlay.live.undo?.pop();
    if (!entry) return { ok: false, error: "nothing to undo" };
    if (entry.kind === "var") {
      overlay.live.vars ??= {};
      if (entry.had) overlay.live.vars[entry.name] = entry.value;
      else delete overlay.live.vars[entry.name];
    } else if (entry.kind === "clock") {
      overlay.live.clocks ??= {};
      if (entry.had) overlay.live.clocks[entry.name] = entry.clock;
      else delete overlay.live.clocks[entry.name];
    } else if (entry.kind === "param") {
      overlay.live.uses ??= {};
      if (entry.had) overlay.live.uses[entry.key] = entry.value;
      else delete overlay.live.uses[entry.key];
    }
    return { ok: true };
  }

  async function apply(overlay, cmd) {
    if (!allowCommand(overlay)) return { ok: false, error: "too many commands, wait a moment" };
    // A "+1" on a variable nobody has touched starts from what the design shows (not from 0): the screen and the button must agree.
    if (cmd?.scope !== undefined && cmd?.scope !== null && !(typeof cmd.scope === "string" && useKeysOf(overlay).has(cmd.scope))) return { ok: false, error: "unknown animation use" };
    if (cmd?.cmd === "var" && typeof cmd.name === "string" && cmd.delta !== undefined && !Object.hasOwn(overlay.live?.vars ?? {}, anim.scopedName(cmd.scope, cmd.name))) {
      // a scoreboard's first "+1" continues from the shared value it was showing (an overlay made before scores were per use), else from its declared start
      const shared = cmd.scope && Object.hasOwn(overlay.live?.vars ?? {}, cmd.name) ? overlay.live.vars[cmd.name] : undefined;
      const start = typeof shared === "number" ? shared : declaredStart(overlay, cmd.name, cmd.scope);
      if (typeof start === "number") {
        overlay.live ??= { layers: {}, scene: null };
        overlay.live.vars ??= {};
        overlay.live.vars[anim.scopedName(cmd.scope, cmd.name)] = start;
      }
    }
    core.ensureLive(overlay, Date.now());
    const snapshot = snapshotFor(overlay, cmd);
    let result;
    if (cmd?.cmd === "var" || cmd?.cmd === "clock" || cmd?.cmd === "event") result = anim.applyLiveCommand(overlay, cmd, Date.now());
    else if (cmd?.cmd === "param") result = applyParam(overlay, cmd);
    else if (cmd?.cmd === "paramsave") result = applyParamSave(overlay, cmd);
    else if (cmd?.cmd === "undo") result = applyUndo(overlay);
    else result = core.applyCommand(overlay, cmd, Date.now());
    if (!result.ok) return result;
    if (snapshot) {
      overlay.live.undo ??= [];
      overlay.live.undo.push(snapshot);
      if (overlay.live.undo.length > MAX_UNDO) overlay.live.undo.splice(0, overlay.live.undo.length - MAX_UNDO);
    }
    overlay.rev = (overlay.rev ?? 0) + 1;
    await save();
    broadcast(overlay);
    record(overlay);
    return { ok: true };
  }


  const ACTIONS = new Set(["show", "hide", "toggle", "next", "reset", "text"]);

  /** A layer by id or, failing that, by name (ignoring case): { layer } or { error }. */
  function pick(list, wanted, what) {
    const exact = list.find((x) => x.id === wanted);
    if (exact) return { found: exact };
    const named = list.filter((x) => typeof x.name === "string" && x.name.trim().toLowerCase() === wanted.trim().toLowerCase());
    if (named.length === 1) return { found: named[0] };
    return { error: named.length > 1 ? `more than one ${what} is called "${wanted}": use its id` : `${what} not found` };
  }

  /**
   * The trigger links: /do/layer/<layer>/<show|hide|toggle|next|reset|text> and /do/scene/<scene>, written so a Stream Deck, a phone shortcut or
   * Companion can fire a command with one request. `query` may carry `cid` (safe retries), `slide` (index, for show), `text` (and `zone`).
   * Returns { cmd } for command() or { error }.
   */
  function trigger(overlay, segments, query) {
    const [kind, name, action] = segments;
    const cid = query.get("cid") || undefined;
    if (kind === "scene" && name && segments.length === 2) {
      const r = pick(overlay.scenes ?? [], name, "scene");
      return r.error ? { error: r.error } : { cmd: { cmd: "scene", sceneId: r.found.id, cid } };
    }
    if (kind === "layer" && name && action && segments.length === 3) {
      if (!ACTIONS.has(action)) return { error: `unknown action "${action}"` };
      const r = pick(overlay.layers, name, "layer");
      if (r.error) return { error: r.error };
      const layer = r.found;
      const cmd = { cmd: action, layerId: layer.id, cid };
      if (action === "show" && query.has("slide")) cmd.slide = Number(query.get("slide"));
      if (action === "text") {
        const text = query.get("text");
        if (text === null) return { error: "text is required" };
        const zoneId = query.get("zone") ?? layer.zones.find((z) => z.role === "text")?.id;
        if (!zoneId) return { error: "this layer has no text zone" };
        Object.assign(cmd, { zoneId, text });
      }
      return { cmd };
    }
    // Scores, clocks and events from outside (a script, a spreadsheet, a scoreboard device, Stream Deck): the same commands as the control's buttons.
    // `?layer=<id|name>` (and `&zone=` when the layer has several animations) points at ONE scoreboard; without it the value is shared by all.
    let scope;
    if ((kind === "var" || kind === "clock" || kind === "event") && query.has("layer")) {
      const r = pick(overlay.layers, query.get("layer"), "layer");
      if (r.error) return { error: r.error };
      const zones = r.found.zones.filter((z) => z.role === "animation" && animationOf(r.found, z));
      const zone = query.has("zone") ? zones.find((z) => z.id === query.get("zone")) : zones.length === 1 ? zones[0] : undefined;
      if (!zone) return { error: zones.length === 0 ? "that layer has no animation" : "that layer has several animations: add &zone=<id>" };
      scope = `${r.found.id}:${zone.id}`;
    }
    if (kind === "var" && name && segments.length === 2) {
      const delta = query.get("delta");
      const value = query.get("value");
      if ((delta === null) === (value === null)) return { error: "give either delta or value" };
      if (delta !== null) return Number.isFinite(Number(delta)) && delta.trim() !== "" ? { cmd: { cmd: "var", name, delta: Number(delta), scope, cid } } : { error: "delta must be a number" };
      return { cmd: { cmd: "var", name, value: value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : value, scope, cid } };
    }
    if (kind === "clock" && name && action && segments.length === 3) {
      const cmd = { cmd: "clock", name, action, scope, cid };
      if (action === "set") {
        const raw = query.get("seconds");
        const seconds = Number(raw);
        if (raw === null || raw.trim() === "" || !Number.isFinite(seconds) || seconds < 0) return { error: "seconds (a number, 0 or more) is required for set" };
        cmd.ms = Math.round(seconds * 1000);
      }
      if (query.has("down")) {
        const down = Number(query.get("down"));
        if (!Number.isFinite(down) || down <= 0) return { error: "down must be a number of seconds above 0" };
        cmd.dir = -1;
        cmd.limitMs = Math.round(down * 1000);
      }
      return { cmd };
    }
    if (kind === "event" && name && segments.length === 2) return { cmd: { cmd: "event", name, scope, cid } };
    return { error: "use /do/layer/<layer>/<action>, /do/scene/<scene>, /do/var/<name>?delta=|value=, /do/clock/<name>/<start|stop|reset|set> or /do/event/<name>" };
  }

  /** A new WebSocket for the link in `key`; false when the link is wrong or the overlay has too many viewers already. */
  function accept(ws, key) {
    const found = byKey(key);
    if (!found) return false;
    const { overlay, role } = found;
    if ([...sockets.values()].filter((i) => i.overlayId === overlay.id).length >= MAX_SOCKETS_PER_OVERLAY) return false;
    const info = { overlayId: overlay.id, role, alive: true, rev: overlay.rev ?? 0 };
    sockets.set(ws, info);
    if (role === "out") record(overlay);
    const gone = () => {
      if (!sockets.delete(ws) || role !== "out" || closing) return;
      const current = db.overlays.find((o) => o.id === info.overlayId);
      if (current) record(current);
    };
    ws.on("pong", () => (info.alive = true));
    ws.on("close", gone);
    ws.on("error", gone);
    ws.on("message", async (raw) => {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      const current = db.overlays.find((o) => o.id === info.overlayId);
      if (!current) return ws.close(1008, "overlay deleted");
      if (message?.type === "sync") return send(ws, { type: "state", view: viewFor(current, info.role) });
      if (message?.type === "cmd") {
        // Only the control link may change anything; the output link is read only.
        const result = info.role === "ctl" || info.role === "score" ? await command(current, message.cmd, info.role) : { ok: false, error: "this link cannot control" };
        send(ws, { type: "ack", id: message.id ?? null, ok: result.ok, error: result.error });
      }
    });
    send(ws, { type: "state", view: viewFor(overlay, role) });
    return true;
  }

  /** Called with the server's heartbeat: dead connections (an app that lost the network) do not pile up. */
  function heartbeat() {
    for (const [ws, info] of sockets) {
      if (!info.alive) {
        ws.terminate(); // its "close" event records the change
        continue;
      }
      info.alive = false;
      ws.ping();
    }
  }

  /** The overlay was deleted or its links were regenerated: those connections must go. */
  function drop(overlayId, reason = "link revoked") {
    recent.delete(overlayId);
    windows.delete(overlayId);
    for (const [ws, info] of sockets) {
      if (info.overlayId !== overlayId) continue;
      sockets.delete(ws);
      ws.close(1008, reason);
    }
    const current = db.overlays.find((o) => o.id === overlayId);
    if (!current) history?.remove(overlayId); // the overlay is gone: so is its history
    else record(current);
  }

  /** The broadcast report for [from, to] (never into the future). */
  async function report(overlay, from, to) {
    const now = Date.now();
    const entries = history ? await history.read(overlay.id) : [];
    return buildReport({ overlay, sponsors: db.sponsors, entries, from, to: Math.min(to, now) });
  }

  /** When each layer is visible between `from` and `to`: what the panel's timeline draws. */
  function timeline(overlay, from, to) {
    core.ensureLive(overlay, from);
    return overlay.layers.map((layer) => ({ layerId: layer.id, windows: core.timeline(layer, overlay.live.layers[layer.id], from, to) }));
  }

  return { report, pruneScoped, byKey, mediaIdsOf, sponsorIdsOf, animationIdsOf, teamIdsOf, trigger, ensureLive: (overlay) => core.ensureLive(overlay, Date.now()), timeline, outputView, controlView, broadcast, broadcastChanged, command, accept, heartbeat, drop, closeAll: () => [...sockets.keys()].forEach((ws) => ws.terminate()),
    /** Stopping the server: close the sockets without recording them as outputs leaving, and wait for the history to be written. */
    shutdown: async () => {
      closing = true;
      [...sockets.keys()].forEach((ws) => ws.terminate());
      await history?.flush();
    },
  };
}
