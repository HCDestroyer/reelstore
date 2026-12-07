import { createHash, randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { reportCsv } from "./overlay-report.js";
import { canManage, canSee, makeActor, shareableGroupIds } from "./access.js";
import { Db, displayName } from "./db.js";
import { HttpError, readJson, sendJson } from "./http.js";
import {
  classify,
  DEFAULT_PRIORITY,
  extensionOf,
  maskUrl,
  parseCarousel,
  parseCategory,
  parseGroup,
  parseMediaPatch,
  parseNewUser,
  parseShare,
  parseStream,
  parseToken,
  parseUserPatch,
  streamProtocol,
  viaOf,
} from "./model.js";
import { hashPassword, passwordProblem, verifyPassword } from "./passwords.js";
import { defaultLayer, OVERLAY_FORMATS, parseOverlay, parseSponsor } from "./overlay-model.js";
import { parseAnimationDoc } from "./animation-model.js";
import { parseTeam } from "./team-model.js";
import { GALLERY } from "./animation-gallery.js";
import { newCtlKey, newOutKey, newScoreKey } from "./overlays.js";

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The admin API (`/api/admin/*`): everything the panel does. Every handler gets the `actor` (the logged-in user, or the
 * first administrator for the scripts' static token) and only touches what that actor may see or manage.
 *
 * @param {object} ctx { db, auth, commit, sockets, playerToken, maxUploadBytes, startedAt, version, live }
 */
export function createAdmin({ pairing, db, auth, commit, overlays, converter, sockets, playerToken, maxUploadBytes, startedAt, version, live, probe, watcher }) {
  const ownerName = (id) => db.user(id)?.name ?? "—";
  const publicUser = (u) => ({
    id: u.id,
    username: u.username,
    name: u.name,
    role: u.role,
    disabled: !!u.disabled,
    groupIds: db.groups.filter((g) => g.memberIds.includes(u.id)).map((g) => g.id),
    createdAt: u.createdAt,
  });
  const requireAdmin = (actor) => {
    if (!actor.isAdmin) throw new HttpError(403, "administrators only");
  };

  const usedIn = (mediaId) => db.carousels.filter((c) => c.items.some((i) => i.mediaId === mediaId)).length;
  const mediaBrief = (id) => {
    const m = db.media.find((x) => x.id === id);
    return m ? { id: m.id, name: m.name, filename: m.filename, type: m.type, size: m.size } : null;
  };
  const mediaView = (actor, m) => ({
    ...m,
    // The share link is a credential: only whoever manages the file sees it (the `...m` above must not leak it to anyone else).
    share: canManage(actor, m) ? m.share ?? null : null,
    ownerName: ownerName(m.ownerId),
    categoryName: db.categories.find((c) => c.id === m.categoryId)?.name ?? null,
    usedIn: usedIn(m.id),
    mine: m.ownerId === actor.id,
    canManage: canManage(actor, m),
  });
  const streamBrief = (id) => {
    const s = db.streams.find((x) => x.id === id);
    return s ? { id: s.id, name: s.name, protocol: streamProtocol(s.url), via: viaOf(s) } : null;
  };
  const usedInStream = (streamId) => db.carousels.filter((c) => c.items.some((i) => i.streamId === streamId)).length;
  const streamView = (actor, s) => ({
    id: s.id,
    name: s.name,
    // Whoever may use a stream but not manage it never sees the source's credentials.
    url: canManage(actor, s) ? s.url : maskUrl(s.url),
    mode: s.mode,
    transcode: s.transcode,
    protocol: streamProtocol(s.url),
    via: viaOf(s),
    ownerId: s.ownerId,
    ownerName: ownerName(s.ownerId),
    groupIds: s.groupIds,
    createdAt: s.createdAt,
    usedIn: usedInStream(s.id),
    mine: s.ownerId === actor.id,
    canManage: canManage(actor, s),
    live: live.status(s.id),
    priority: s.priority ?? { ...DEFAULT_PRIORITY },
    // What the server last found out about the source (only for "when live" priorities): is it broadcasting right now.
    priorityState: watcher.state(s.id),
  });
  const carouselView = (actor, c) => ({
    ...c,
    ownerName: ownerName(c.ownerId),
    mine: c.ownerId === actor.id,
    canManage: canManage(actor, c),
    // Item thumbnails and names need the details even when the file or stream is not in the actor's own library.
    items: c.items.map((i) => (i.streamId !== undefined ? { ...i, media: null, stream: streamBrief(i.streamId) } : { ...i, media: mediaBrief(i.mediaId), stream: null })),
  });
  const tokenView = (t) => ({ ...t, ownerName: ownerName(t.ownerId) });
  const groupView = (g) => ({
    id: g.id,
    name: g.name,
    memberIds: g.memberIds,
    members: g.memberIds.flatMap((id) => {
      const u = db.user(id);
      return u ? [{ id: u.id, name: u.name, username: u.username }] : [];
    }),
    createdAt: g.createdAt,
  });

  /**
   * After anything that changes who can see what (un-sharing, group changes, role changes), screens must not keep
   * playlists their owner can no longer see.
   */
  function pruneTokens() {
    for (const token of db.tokens) {
      const owner = db.user(token.ownerId);
      if (!owner || !token.carouselIds) continue;
      const actor = makeActor(db, owner);
      token.carouselIds = token.carouselIds.filter((id) => {
        const carousel = db.carousels.find((c) => c.id === id);
        return carousel && canSee(actor, carousel);
      });
    }
  }

  const activeAdmins = () => db.users.filter((u) => u.role === "admin" && !u.disabled);

  async function login(req, res, address) {
    const body = await readJson(req);
    const { token, expiresAt, user } = await auth.login(body?.username, body?.password, address, (name) =>
      db.users.find((u) => u.username.toLowerCase() === String(name).trim().toLowerCase()),
    );
    return sendJson(res, 200, { token, expiresAt, user: publicUser(user) });
  }

  async function uploadMedia(req, res, url, actor) {
    const name = (url.searchParams.get("name") ?? "").split(/[\\/]/).pop().trim();
    const kind = name ? classify(name) : null;
    if (!kind) throw new HttpError(400, "name is required and must end in a supported extension (mp4, webm, mkv, mov, m4v, jpg, png, webp, gif)");
    const categoryId = url.searchParams.get("category") || null;
    if (categoryId && !db.categories.some((c) => c.id === categoryId && c.ownerId === actor.id)) throw new HttpError(400, "category does not exist");
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > maxUploadBytes) throw new HttpError(413, "file too large");

    const id = Db.newId();
    const final = join(db.mediaDir, `${id}${extensionOf(name)}`);
    const partial = `${final}.part`;
    const hash = createHash("sha256");
    let size = 0;
    const meter = new Transform({
      transform(chunk, _enc, done) {
        size += chunk.length;
        if (size > maxUploadBytes) return done(new HttpError(413, "file too large"));
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      await pipeline(req, meter, createWriteStream(partial));
      if (size === 0) throw new HttpError(400, "empty body");
      await rename(partial, final);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    const entry = {
      id,
      filename: name,
      name: displayName(name),
      type: kind.type,
      size,
      sha256: hash.digest("hex"),
      uploadedAt: new Date().toISOString(),
      ownerId: actor.id,
      categoryId,
      groupIds: [],
    };
    // A video is looked at as soon as it is stored ("checking"), so a list loaded a moment later already knows something is going on.
    if (entry.type === "video") entry.processing = "checking";
    db.addMedia(entry);
    await commit();
    sendJson(res, 201, mediaView(actor, entry));
    // A video a browser could not show is converted in the background (the record says how it goes); the answer above does not wait for it.
    if (entry.type === "video") void converter.consider(entry.id);
  }

  /** Re-checks a carousel body: playlists may only use media the editor can see (or that were already in it). */
  const teamView = (actor, t) => ({
    ...t,
    ownerName: ownerName(t.ownerId),
    mine: t.ownerId === actor.id,
    canManage: canManage(actor, t),
    usedIn: db.overlays.filter((o) => overlays.teamIdsOf(o).has(t.id)).length,
  });

  /** What a team may use: the pictures the editor can see, plus the ones the team already had. */
  function teamContext(actor, existing) {
    const mediaTypes = new Map(db.media.filter((m) => canSee(actor, m)).map((m) => [m.id, m.type]));
    if (existing) for (const id of [existing.logoMediaId, ...existing.players.map((p) => p.photoMediaId)]) {
      const media = id ? db.media.find((m) => m.id === id) : undefined;
      if (media) mediaTypes.set(id, media.type);
    }
    return { mediaTypes };
  }

  const animationView = (actor, a) => ({
    ...a,
    ownerName: ownerName(a.ownerId),
    mine: a.ownerId === actor.id,
    canManage: canManage(actor, a),
  });

  const sponsorView = (actor, s) => ({
    ...s,
    ownerName: ownerName(s.ownerId),
    mine: s.ownerId === actor.id,
    canManage: canManage(actor, s),
    usedIn: db.overlays.filter((o) => overlays.sponsorIdsOf(o).has(s.id)).length,
  });

  /** Everything an overlay shows; its two links only to whoever manages it (a member of a shared overlay can operate it, not hand it out). */
  const overlayView = (actor, o) => {
    overlays.ensureLive(o);
    const { outKey, ctlKey, scoreKey, ...rest } = o;
    return {
      ...rest,
      ownerName: ownerName(o.ownerId),
      mine: o.ownerId === actor.id,
      canManage: canManage(actor, o),
      ...(canManage(actor, o) ? { outKey, ctlKey, scoreKey } : {}),
    };
  };

  /** What an editor may put in an overlay: media and sponsors they can see, plus the ones it already had. */
  function overlayContext(actor, existing) {
    const mediaTypes = new Map(db.media.filter((m) => canSee(actor, m)).map((m) => [m.id, m.type]));
    const sponsorIds = new Set(db.sponsors.filter((s) => canSee(actor, s)).map((s) => s.id));
    if (existing) {
      for (const id of overlays.mediaIdsOf(existing)) {
        const media = db.media.find((m) => m.id === id);
        if (media) mediaTypes.set(id, media.type);
      }
      for (const id of overlays.sponsorIdsOf(existing)) sponsorIds.add(id);
    }
    // A sponsor's logos are usable through the sponsor even if the editor cannot see the files themselves.
    const animations = new Map(db.animations.filter((a) => canSee(actor, a)).map((a) => [a.id, a]));
    if (existing) for (const id of overlays.animationIdsOf(existing)) { const a = db.animations.find((x) => x.id === id); if (a) animations.set(id, a); }
    const teams = new Map(db.teams.filter((t) => canSee(actor, t)).map((t) => [t.id, t]));
    if (existing) for (const id of overlays.teamIdsOf(existing)) { const t = db.teams.find((x) => x.id === id); if (t) teams.set(id, t); }
    return { mediaTypes, sponsorIds, animations, teams };
  }

  /**
   * The body of a copy of `source` for `actor`: same canvas, layers, scenes and order of buttons, a new name, and only the content the copier can see
   * (a media file or sponsor of someone else that was never shared with them is dropped from its zone, not kept as a window onto it).
   */
  function overlayCopyBody(actor, source, name) {
    const ctx = overlayContext(actor);
    const usable = (c) => !c || c.type === "text" || (c.type === "media" && ctx.mediaTypes.has(c.mediaId)) || (c.type === "sponsor" && ctx.sponsorIds.has(c.sponsorId)) || (c.type === "animation" && ctx.animations.has(c.animationId));
    const body = structuredClone({ name, canvas: source.canvas, layers: source.layers, scenes: source.scenes, controlOrder: source.controlOrder, controlTeams: (source.controlTeams ?? []).filter((id) => ctx.teams.has(id)) });
    let dropped = 0;
    // A picture handed to an animation that the copier cannot see is taken out of its settings (the animation itself stays).
    const dropPictures = (content) => {
      if (content?.type !== "animation") return;
      const a = db.animations.find((x) => x.id === content.animationId);
      for (const p of a?.params ?? []) {
        if (p.type === "image" && content.params?.[p.id] !== undefined && !ctx.mediaTypes.has(content.params[p.id])) { delete content.params[p.id]; dropped += 1; }
        if (p.type === "team" && content.params?.[`${p.id}Team`] !== undefined && !ctx.teams.has(content.params[`${p.id}Team`])) { delete content.params[`${p.id}Team`]; dropped += 1; }
      }
    };
    for (const layer of body.layers) {
      for (const zone of layer.zones) dropPictures(zone.content);
      for (const slide of layer.slides) for (const content of Object.values(slide.contents ?? {})) dropPictures(content);
    }
    for (const layer of body.layers) {
      for (const zone of layer.zones) {
        if (!usable(zone.content)) {
          zone.content = null;
          dropped += 1;
        }
      }
      for (const slide of layer.slides) {
        for (const [zoneId, content] of Object.entries(slide.contents ?? {})) {
          if (!usable(content)) {
            delete slide.contents[zoneId];
            dropped += 1;
          }
        }
      }
    }
    return { body, dropped };
  }

  function sponsorContext(actor, existing) {
    const mediaTypes = new Map(db.media.filter((m) => canSee(actor, m)).map((m) => [m.id, m.type]));
    for (const id of existing?.logoMediaIds ?? []) {
      const media = db.media.find((m) => m.id === id);
      if (media) mediaTypes.set(id, media.type);
    }
    return { mediaTypes };
  }

  function carouselFields(actor, body, existing) {
    const usable = new Set(db.media.filter((m) => canSee(actor, m)).map((m) => m.id));
    const usableStreams = new Set(db.streams.filter((s) => canSee(actor, s)).map((s) => s.id));
    for (const item of existing?.items ?? []) {
      if (item.streamId !== undefined) usableStreams.add(item.streamId);
      else usable.add(item.mediaId);
    }
    return parseCarousel(body, usable, usableStreams);
  }

  /** A stream delivered through the server needs ffmpeg (and SRT support for srt:// addresses). */
  async function requireConvertible(parsed) {
    if (viaOf(parsed) !== "server") return;
    const info = await live.available();
    if (!info.available) {
      throw new HttpError(400, "ffmpeg is not installed on this server: RTMP, SRT, RTSP, UDP and streams delivered through the server need it");
    }
    if (streamProtocol(parsed.url) === "srt" && !info.protocols.includes("srt")) throw new HttpError(400, "this ffmpeg was built without SRT support");
  }

  /** New `groupIds` for a resource: the actor's choice, plus groups it has no say over (kept as they were). */
  function mergeShare(actor, existing, requested) {
    const allowed = shareableGroupIds(db, actor);
    const kept = existing.filter((g) => !allowed.has(g));
    return [...new Set([...kept, ...requested])];
  }

  async function handle(req, res, url, route, actor) {
    const [collection, id, sub] = route.split("/");
    const { method } = req;
    const noContent = () => void res.writeHead(204).end();

    // ---- who am I, and my password
    if (collection === "me") {
      if (!id && method === "GET") return sendJson(res, 200, publicUser(actor.user));
      if (id === "password" && method === "POST") {
        if (actor.viaToken) throw new HttpError(400, "sign in with your user name and password to change it");
        const body = await readJson(req);
        if (!(await verifyPassword(typeof body?.current === "string" ? body.current : "", actor.user.passHash))) {
          throw new HttpError(403, "the current password is wrong");
        }
        const problem = passwordProblem(body?.password);
        if (problem) throw new HttpError(400, problem);
        actor.user.passHash = await hashPassword(body.password);
        actor.user.pwv++; // ends every other session of this user
        await commit();
        return sendJson(res, 200, auth.issue(actor.user));
      }
    }

    // ---- overview, limited to what the actor can see
    if (collection === "status" && method === "GET" && !id) {
      const visibleMedia = db.media.filter((m) => canSee(actor, m));
      const visibleCarousels = db.carousels.filter((c) => canSee(actor, c));
      const myTokens = db.tokens.filter((t) => canManage(actor, t));
      return sendJson(res, 200, {
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        media: { count: visibleMedia.length, bytes: visibleMedia.reduce((sum, m) => sum + m.size, 0) },
        carousels: { total: visibleCarousels.length, active: visibleCarousels.filter((c) => c.active).length },
        // The shared token opens every playlist, so only administrators may see it.
        playerToken: actor.isAdmin ? playerToken : null,
        tokens: myTokens.length,
        users: actor.isAdmin ? db.users.length : null,
        // Which version is installed (administrators only; updating is done on the server with `reelstore upgrade`).
        version: actor.isAdmin ? version : null,
        players: [...sockets.values()]
          .filter((s) => (s.tokenId ? myTokens.some((t) => t.id === s.tokenId) : actor.isAdmin))
          .map((s) => ({
            orientation: s.orientation,
            address: s.address,
            since: s.since,
            tokenId: s.tokenId,
            tokenName: s.tokenId ? (db.tokens.find((t) => t.id === s.tokenId)?.name ?? null) : null,
          })),
      });
    }

    // ---- users (administrators)
    if (collection === "users") {
      requireAdmin(actor);
      if (!id && method === "GET") return sendJson(res, 200, db.users.map(publicUser));
      if (!id && method === "POST") {
        const body = parseNewUser(await readJson(req));
        if (db.users.some((u) => u.username.toLowerCase() === body.username.toLowerCase())) throw new HttpError(409, "that user name is taken");
        const problem = passwordProblem(body.password);
        if (problem) throw new HttpError(400, problem);
        const user = {
          id: Db.newId(),
          username: body.username,
          name: body.name,
          role: body.role,
          passHash: await hashPassword(body.password),
          pwv: 1,
          disabled: false,
          createdAt: new Date().toISOString(),
        };
        db.users.push(user);
        await commit();
        return sendJson(res, 201, publicUser(user));
      }
      const user = id ? db.user(id) : undefined;
      if (id && !user) throw new HttpError(404, "user not found");
      if (id && sub === "password" && method === "POST") {
        const body = await readJson(req);
        const problem = passwordProblem(body?.password);
        if (problem) throw new HttpError(400, problem);
        user.passHash = await hashPassword(body.password);
        user.pwv++;
        await commit();
        return noContent();
      }
      if (id && !sub && method === "PUT") {
        const patch = parseUserPatch(await readJson(req));
        const losesAdmin = user.role === "admin" && ((patch.role && patch.role !== "admin") || patch.disabled === true);
        if (patch.disabled === true && user.id === actor.id) throw new HttpError(400, "you cannot disable your own account");
        if (losesAdmin && activeAdmins().every((u) => u.id === user.id)) throw new HttpError(400, "there must be at least one active administrator");
        Object.assign(user, patch);
        pruneTokens();
        await commit();
        return sendJson(res, 200, publicUser(user));
      }
      if (id && !sub && method === "DELETE") {
        if (user.id === actor.id) throw new HttpError(400, "you cannot delete your own account");
        if (user.role === "admin" && activeAdmins().every((u) => u.id === user.id)) throw new HttpError(400, "there must be at least one active administrator");
        db.removeUser(user.id, actor.id); // what they owned passes to the administrator who deletes them
        pruneTokens();
        await commit();
        return noContent();
      }
    }

    // ---- groups: everyone lists the groups they belong to, administrators manage them
    if (collection === "groups") {
      if (!id && method === "GET") {
        return sendJson(res, 200, db.groups.filter((g) => actor.isAdmin || actor.groupIds.has(g.id)).map(groupView));
      }
      requireAdmin(actor);
      const userIds = new Set(db.users.map((u) => u.id));
      if (!id && method === "POST") {
        const group = { id: Db.newId(), ...parseGroup(await readJson(req), userIds), createdAt: new Date().toISOString() };
        db.groups.push(group);
        await commit();
        return sendJson(res, 201, groupView(group));
      }
      const group = id ? db.groups.find((g) => g.id === id) : undefined;
      if (id && !group) throw new HttpError(404, "group not found");
      if (id && method === "PUT") {
        Object.assign(group, parseGroup(await readJson(req), userIds));
        pruneTokens();
        await commit();
        return sendJson(res, 200, groupView(group));
      }
      if (id && method === "DELETE") {
        db.removeGroup(id);
        pruneTokens();
        await commit();
        return noContent();
      }
    }

    // ---- categories of the library (each user has their own)
    if (collection === "categories") {
      if (!id && method === "GET") {
        return sendJson(res, 200, db.categories.filter((c) => canManage(actor, c)).map((c) => ({ ...c, ownerName: ownerName(c.ownerId), media: db.media.filter((m) => m.categoryId === c.id).length })));
      }
      if (!id && method === "POST") {
        const { name } = parseCategory(await readJson(req));
        if (db.categories.some((c) => c.ownerId === actor.id && c.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, "you already have a category with that name");
        const category = { id: Db.newId(), name, ownerId: actor.id };
        db.categories.push(category);
        await commit();
        return sendJson(res, 201, category);
      }
      const category = id ? db.categories.find((c) => c.id === id) : undefined;
      if (id && (!category || !canManage(actor, category))) throw new HttpError(404, "category not found");
      if (id && method === "PUT") {
        const { name } = parseCategory(await readJson(req));
        if (db.categories.some((c) => c.id !== id && c.ownerId === category.ownerId && c.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, "that owner already has a category with that name");
        category.name = name;
        await commit();
        return sendJson(res, 200, category);
      }
      if (id && method === "DELETE") {
        db.removeCategory(id);
        await commit();
        return noContent();
      }
    }

    // ---- media library
    if (collection === "media") {
      if (!id && method === "GET") return sendJson(res, 200, db.media.filter((m) => canSee(actor, m)).map((m) => mediaView(actor, m)));
      if (!id && method === "PUT") return uploadMedia(req, res, url, actor);
      const media = id ? db.media.find((m) => m.id === id) : undefined;
      if (id && (!media || !canSee(actor, media))) throw new HttpError(404, "media not found");
      if (id && method === "PUT") {
        if (!canManage(actor, media)) throw new HttpError(403, "only the owner can change this file");
        const patch = parseMediaPatch(await readJson(req), {
          categoryIds: new Set(db.categories.filter((c) => c.ownerId === media.ownerId).map((c) => c.id)),
          groupIds: shareableGroupIds(db, actor),
        });
        if (patch.groupIds) patch.groupIds = mergeShare(actor, media.groupIds, patch.groupIds);
        Object.assign(media, patch);
        pruneTokens();
        await commit();
        return sendJson(res, 200, mediaView(actor, media));
      }
      // Convert a video to H.264 / MP4 (again, or for a file uploaded before this existed): the original stays until the new file is ready.
      if (id && sub === "convert" && method === "POST") {
        if (!canManage(actor, media)) throw new HttpError(403, "only the owner can convert this file");
        if (media.type !== "video") throw new HttpError(400, "only videos can be converted");
        if (media.processing === "converting") throw new HttpError(409, "already converting");
        void converter.consider(media.id, { force: true });
        return sendJson(res, 202, mediaView(actor, media));
      }
      // An animated picture (WebP, with its transparency) made from a video: for apps whose browser cannot show a video as an overlay. A new file, owned by who asks.
      if (id && sub === "animation" && method === "POST") {
        if (media.type !== "video") throw new HttpError(400, "only videos can become an animation");
        const body = await readJson(req).catch(() => ({}));
        try {
          const entry = await converter.animate(media.id, actor, { fps: Number(body?.fps) || 15, maxWidth: Number(body?.maxWidth) || 960, loop: body?.loop === true });
          return sendJson(res, 202, mediaView(actor, entry));
        } catch (e) {
          throw new HttpError(400, e.message);
        }
      }
      // A link anyone can open without an account, to see or download this one file. Whoever manages the file makes it, replaces it and takes it away.
      if (id && sub === "share" && method === "POST") {
        if (!canManage(actor, media)) throw new HttpError(403, "only the owner can share this file with a link");
        const body = await readJson(req).catch(() => ({}));
        const minutes = body?.expiresInMinutes ?? null;
        if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 43_200)) throw new HttpError(400, "expiresInMinutes must be a whole number of minutes between 1 and 43200, or null");
        media.share = { key: `sh_${randomBytes(18).toString("base64url")}`, createdAt: new Date().toISOString(), expiresAt: minutes === null ? null : new Date(Date.now() + minutes * 60_000).toISOString() };
        await commit();
        return sendJson(res, 200, mediaView(actor, media));
      }
      if (id && sub === "share" && method === "DELETE") {
        if (!canManage(actor, media)) throw new HttpError(403, "only the owner can take the link away");
        delete media.share;
        await commit();
        return sendJson(res, 200, mediaView(actor, media));
      }
      // A light copy (720 p, 30 fps, about 2.5 Mbit/s) of a video, as a new video: for a phone that cannot keep up. The original stays.
      if (id && sub === "light" && method === "POST") {
        if (media.type !== "video") throw new HttpError(400, "only videos can get a light copy");
        try {
          return sendJson(res, 202, mediaView(actor, await converter.makeLight(media.id, actor)));
        } catch (e) {
          throw new HttpError(400, e.message);
        }
      }
      if (id && method === "DELETE") {
        if (!canManage(actor, media)) throw new HttpError(403, "only the owner can delete this file");
        db.removeMedia(id);
        await rm(join(db.mediaDir, `${media.id}${extensionOf(media.filename)}`), { force: true });
        await commit();
        return noContent();
      }
    }

    // ---- live streams: administrators add the sources, whoever a stream is shared with can put it in a playlist
    if (collection === "streams") {
      if (!id && method === "GET") return sendJson(res, 200, db.streams.filter((s) => canSee(actor, s)).map((s) => streamView(actor, s)));
      if (id === "capabilities" && method === "GET") {
        const info = await live.available();
        return sendJson(res, 200, {
          ffmpeg: info.available,
          version: info.version,
          protocols: { rtmp: info.protocols.includes("rtmp"), srt: info.protocols.includes("srt"), rtsp: info.protocols.includes("rtsp") },
          maxStreams: live.maxStreams,
        });
      }
      if (id === "test" && method === "POST") {
        requireAdmin(actor);
        const parsed = parseStream({ name: "test", ...(await readJson(req)) });
        return sendJson(res, 200, await probe(parsed));
      }
      if (!id && method === "POST") {
        requireAdmin(actor);
        const body = await readJson(req);
        const parsed = parseStream(body, new Set(db.tokens.map((t) => t.id)));
        await requireConvertible(parsed);
        const stream = {
          id: Db.newId(),
          priority: { ...DEFAULT_PRIORITY },
          ...parsed,
          ownerId: actor.id,
          groupIds: parseShare(body?.groupIds, shareableGroupIds(db, actor)) ?? [],
          createdAt: new Date().toISOString(),
        };
        db.streams.push(stream);
        await commit();
        watcher.kick();
        return sendJson(res, 201, streamView(actor, stream));
      }
      const stream = id ? db.streams.find((s) => s.id === id) : undefined;
      if (id && (!stream || !canSee(actor, stream))) throw new HttpError(404, "stream not found");
      if (id && method === "PUT") {
        if (!canManage(actor, stream)) throw new HttpError(403, "only the owner can change this stream");
        const body = await readJson(req);
        const parsed = parseStream(body, new Set(db.tokens.map((t) => t.id)));
        await requireConvertible(parsed);
        const groupIds = body?.groupIds === undefined ? stream.groupIds : mergeShare(actor, stream.groupIds, parseShare(body.groupIds, shareableGroupIds(db, actor)));
        Object.assign(stream, parsed, { groupIds });
        watcher.forget(stream.id); // a new address or setting: what was known about the source no longer holds
        pruneTokens();
        await commit(); // a running conversion notices the new address on its next playlist request
        watcher.kick();
        return sendJson(res, 200, streamView(actor, stream));
      }
      if (id && method === "DELETE") {
        if (!canManage(actor, stream)) throw new HttpError(403, "only the owner can delete this stream");
        await live.stop(id);
        watcher.forget(id);
        db.removeStream(id);
        await commit();
        return noContent();
      }
    }

    // ---- playlists (carousels)
    if (collection === "carousels") {
      if (!id && method === "GET") return sendJson(res, 200, db.carousels.filter((c) => canSee(actor, c)).map((c) => carouselView(actor, c)));
      if (!id && method === "POST") {
        const body = await readJson(req);
        const carousel = {
          id: Db.newId(),
          ownerId: actor.id,
          groupIds: parseShare(body?.groupIds, shareableGroupIds(db, actor)) ?? [],
          ...carouselFields(actor, body, undefined),
        };
        db.carousels.push(carousel);
        await commit();
        return sendJson(res, 201, carouselView(actor, carousel));
      }
      const carousel = id ? db.carousels.find((c) => c.id === id) : undefined;
      if (id && (!carousel || !canSee(actor, carousel))) throw new HttpError(404, "carousel not found");
      if (id && !sub && method === "GET") return sendJson(res, 200, carouselView(actor, carousel));
      if (id && !sub && method === "PUT") {
        const body = await readJson(req);
        const fields = carouselFields(actor, body, carousel);
        let groupIds = carousel.groupIds;
        const requested = parseShare(body?.groupIds, canManage(actor, carousel) ? shareableGroupIds(db, actor) : new Set(carousel.groupIds));
        if (requested !== undefined) {
          if (!canManage(actor, carousel)) {
            // Members of a shared playlist can edit it, but not change who it is shared with.
            if (!sameSet(requested, carousel.groupIds)) throw new HttpError(403, "only the owner can change who a playlist is shared with");
          } else {
            groupIds = mergeShare(actor, carousel.groupIds, requested);
          }
        }
        Object.assign(carousel, fields, { groupIds });
        pruneTokens();
        await commit();
        return sendJson(res, 200, carouselView(actor, carousel));
      }
      if (id && !sub && method === "DELETE") {
        if (!canManage(actor, carousel)) throw new HttpError(403, "only the owner can delete this playlist");
        db.removeCarousel(id);
        await commit();
        return noContent();
      }
      if (id && sub === "duplicate" && method === "POST") {
        const body = await readJson(req).catch(() => ({}));
        const name = typeof body?.name === "string" && body.name.trim() ? body.name.trim() : `${carousel.name} (copy)`;
        const copy = {
          ...structuredClone(carousel),
          id: Db.newId(),
          name,
          ownerId: actor.id,
          groupIds: [],
          // Only media the copier can see: a copy must not keep a window onto files that were never theirs.
          items: carousel.items.filter((i) => {
            const r = i.streamId !== undefined ? db.streams.find((x) => x.id === i.streamId) : db.media.find((x) => x.id === i.mediaId);
            return r && canSee(actor, r);
          }),
        };
        db.carousels.push(copy);
        await commit();
        return sendJson(res, 201, carouselView(actor, copy));
      }
    }

    // ---- screen tokens (each belongs to one user)
    if (collection === "sponsors") {
      if (!id && method === "GET") return sendJson(res, 200, db.sponsors.filter((x) => canSee(actor, x)).map((x) => sponsorView(actor, x)));
      if (!id && method === "POST") {
        const body = await readJson(req);
        const sponsor = {
          id: Db.newId(),
          ownerId: actor.id,
          groupIds: parseShare(body?.groupIds, shareableGroupIds(db, actor)) ?? [],
          ...parseSponsor(body, sponsorContext(actor)),
          createdAt: new Date().toISOString(),
        };
        db.sponsors.push(sponsor);
        await commit();
        return sendJson(res, 201, sponsorView(actor, sponsor));
      }
      const sponsor = id ? db.sponsors.find((x) => x.id === id) : undefined;
      if (id && (!sponsor || !canSee(actor, sponsor))) throw new HttpError(404, "sponsor not found");
      if (id && method === "GET") return sendJson(res, 200, sponsorView(actor, sponsor));
      if (id && method === "PUT") {
        const body = await readJson(req);
        const fields = parseSponsor(body, sponsorContext(actor, sponsor));
        let groupIds = sponsor.groupIds;
        const requested = parseShare(body?.groupIds, canManage(actor, sponsor) ? shareableGroupIds(db, actor) : new Set(sponsor.groupIds));
        if (requested !== undefined) {
          if (!canManage(actor, sponsor)) {
            if (!sameSet(requested, sponsor.groupIds)) throw new HttpError(403, "only the owner can change who a sponsor is shared with");
          } else {
            groupIds = mergeShare(actor, sponsor.groupIds, requested);
          }
        }
        Object.assign(sponsor, fields, { groupIds });
        // The logos of a sponsor feed the overlays that use it: they must redraw.
        for (const overlay of db.overlays) if (overlays.sponsorIdsOf(overlay).has(sponsor.id)) overlay.rev = (overlay.rev ?? 0) + 1;
        await commit();
        return sendJson(res, 200, sponsorView(actor, sponsor));
      }
      if (id && method === "DELETE") {
        if (!canManage(actor, sponsor)) throw new HttpError(403, "only the owner can delete this sponsor");
        db.removeSponsor(id);
        await commit();
        return noContent();
      }
    }

    if (collection === "teams") {
      if (!id && method === "GET") return sendJson(res, 200, db.teams.filter((x) => canSee(actor, x)).map((x) => teamView(actor, x)));
      if (!id && method === "POST") {
        const body = await readJson(req);
        const team = {
          id: Db.newId(),
          ownerId: actor.id,
          groupIds: parseShare(body?.groupIds, shareableGroupIds(db, actor)) ?? [],
          ...parseTeam(body, teamContext(actor)),
          createdAt: new Date().toISOString(),
        };
        db.teams.push(team);
        await commit();
        return sendJson(res, 201, teamView(actor, team));
      }
      const team = id ? db.teams.find((x) => x.id === id) : undefined;
      if (id && (!team || !canSee(actor, team))) throw new HttpError(404, "team not found");
      if (id && method === "GET") return sendJson(res, 200, teamView(actor, team));
      if (id && method === "PUT") {
        const body = await readJson(req);
        const fields = parseTeam(body, teamContext(actor, team));
        let groupIds = team.groupIds;
        const requested = parseShare(body?.groupIds, canManage(actor, team) ? shareableGroupIds(db, actor) : new Set(team.groupIds));
        if (requested !== undefined) {
          if (!canManage(actor, team)) {
            if (!sameSet(requested, team.groupIds)) throw new HttpError(403, "only the owner can change who a team is shared with");
          } else {
            groupIds = mergeShare(actor, team.groupIds, requested);
          }
        }
        Object.assign(team, fields, { groupIds });
        for (const overlay of db.overlays) if (overlays.teamIdsOf(overlay).has(team.id)) overlay.rev = (overlay.rev ?? 0) + 1;
        await commit();
        return sendJson(res, 200, teamView(actor, team));
      }
      if (id && method === "DELETE") {
        if (!canManage(actor, team)) throw new HttpError(403, "only the owner can delete this team");
        db.removeTeam(id);
        await commit();
        return noContent();
      }
    }

    if (collection === "animations") {
      // The ready-made ones: anyone signed in may read them; "Usar" copies one into their own list (POST { galleryId }).
      if (id === "gallery" && method === "GET") return sendJson(res, 200, GALLERY);
      if (!id && method === "GET") return sendJson(res, 200, db.animations.filter((x) => canSee(actor, x)).map((x) => animationView(actor, x)));
      if (!id && method === "POST") {
        const body = await readJson(req);
        let source = body;
        if (typeof body?.galleryId === "string") {
          const found = GALLERY.find((g) => g.galleryId === body.galleryId);
          if (!found) throw new HttpError(404, "gallery animation not found");
          source = { ...found, ...(typeof body.name === "string" && body.name.trim() ? { name: body.name } : {}) };
        }
        const animation = {
          id: Db.newId(),
          ownerId: actor.id,
          groupIds: parseShare(body?.groupIds, shareableGroupIds(db, actor)) ?? [],
          ...parseAnimationDoc(source),
          rev: 1,
          createdAt: new Date().toISOString(),
        };
        db.animations.push(animation);
        await commit();
        return sendJson(res, 201, animationView(actor, animation));
      }
      const animation = id ? db.animations.find((x) => x.id === id) : undefined;
      if (id && (!animation || !canSee(actor, animation))) throw new HttpError(404, "animation not found");
      if (id && !sub && method === "GET") return sendJson(res, 200, animationView(actor, animation));
      if (id && !sub && method === "PUT") {
        const body = await readJson(req);
        const fields = parseAnimationDoc(body);
        let groupIds = animation.groupIds;
        const requested = parseShare(body?.groupIds, canManage(actor, animation) ? shareableGroupIds(db, actor) : new Set(animation.groupIds));
        if (requested !== undefined) {
          if (!canManage(actor, animation)) {
            if (!sameSet(requested, animation.groupIds)) throw new HttpError(403, "only the owner can change who an animation is shared with");
          } else {
            groupIds = mergeShare(actor, animation.groupIds, requested);
          }
        }
        Object.assign(animation, fields, { groupIds, rev: (animation.rev ?? 0) + 1 });
        for (const overlay of db.overlays) if (overlays.animationIdsOf(overlay).has(animation.id)) overlay.rev = (overlay.rev ?? 0) + 1;
        await commit();
        return sendJson(res, 200, animationView(actor, animation));
      }
      if (id && !sub && method === "DELETE") {
        if (!canManage(actor, animation)) throw new HttpError(403, "only the owner can delete this animation");
        db.removeAnimation(id);
        await commit();
        return noContent();
      }
      if (id && sub === "duplicate" && method === "POST") {
        const copy = { ...structuredClone(animation), id: Db.newId(), ownerId: actor.id, groupIds: [], name: `${animation.name} (copia)`.slice(0, 80), rev: 1, createdAt: new Date().toISOString() };
        db.animations.push(copy);
        await commit();
        return sendJson(res, 201, animationView(actor, copy));
      }
    }

    if (collection === "overlays") {
      // The starting point of each format of the catalogue (fresh ids every time), for the editor's "add a layer".
      if (id === "formats" && method === "GET") return sendJson(res, 200, OVERLAY_FORMATS.map((format) => defaultLayer(format)));
      if (!id && method === "GET") return sendJson(res, 200, db.overlays.filter((o) => canSee(actor, o)).map((o) => overlayView(actor, o)));
      if (!id && method === "POST") {
        const body = await readJson(req);
        const overlay = {
          id: Db.newId(),
          ownerId: actor.id,
          groupIds: parseShare(body?.groupIds, shareableGroupIds(db, actor)) ?? [],
          ...parseOverlay(body, overlayContext(actor)),
          outKey: newOutKey(),
          ctlKey: newCtlKey(),
          scoreKey: newScoreKey(),
          rev: 1,
          live: null,
          createdAt: new Date().toISOString(),
        };
        overlays.ensureLive(overlay);
        db.overlays.push(overlay);
        await commit();
        return sendJson(res, 201, overlayView(actor, overlay));
      }
      const overlay = id ? db.overlays.find((o) => o.id === id) : undefined;
      if (id && (!overlay || !canSee(actor, overlay))) throw new HttpError(404, "overlay not found");
      if (id && !sub && method === "GET") return sendJson(res, 200, overlayView(actor, overlay));
      if (id && !sub && method === "PUT") {
        const body = await readJson(req);
        const fields = parseOverlay(body, overlayContext(actor, overlay));
        let groupIds = overlay.groupIds;
        const requested = parseShare(body?.groupIds, canManage(actor, overlay) ? shareableGroupIds(db, actor) : new Set(overlay.groupIds));
        if (requested !== undefined) {
          if (!canManage(actor, overlay)) {
            // Members of a shared overlay can edit it, but not change who it is shared with.
            if (!sameSet(requested, overlay.groupIds)) throw new HttpError(403, "only the owner can change who an overlay is shared with");
          } else {
            groupIds = mergeShare(actor, overlay.groupIds, requested);
          }
        }
        // What the designer does not send stays as it was: the order of the control's buttons (changed from the control page) and the short list of teams.
        const kept = { ...(body?.controlOrder === undefined && overlay.controlOrder ? { controlOrder: overlay.controlOrder } : {}), ...(body?.controlTeams === undefined && overlay.controlTeams ? { controlTeams: overlay.controlTeams } : {}) };
        Object.assign(overlay, fields, kept, { groupIds, rev: (overlay.rev ?? 0) + 1 });
        overlays.ensureLive(overlay); // new layers get a live state, removed ones lose it
        overlays.pruneScoped(overlay); // and so do the scores and clocks of a removed animation zone
        await commit();
        return sendJson(res, 200, overlayView(actor, overlay));
      }
      if (id && !sub && method === "DELETE") {
        if (!canManage(actor, overlay)) throw new HttpError(403, "only the owner can delete this overlay");
        db.overlays.splice(db.overlays.indexOf(overlay), 1);
        overlays.drop(overlay.id, "overlay deleted");
        await commit();
        return noContent();
      }
      // A copy to start from: same design, new secret links, nothing on air, owned by whoever copies, not shared with anyone.
      if (id && sub === "duplicate" && method === "POST") {
        const requested = (await readJson(req).catch(() => ({})))?.name;
        const base = typeof requested === "string" && requested.trim() ? requested.trim() : `${overlay.name} (copia)`;
        const { body, dropped } = overlayCopyBody(actor, overlay, base.slice(0, 80));
        const copy = {
          id: Db.newId(),
          ownerId: actor.id,
          groupIds: [],
          ...parseOverlay(body, overlayContext(actor)),
          outKey: newOutKey(),
          ctlKey: newCtlKey(),
          scoreKey: newScoreKey(),
          rev: 1,
          live: null,
          createdAt: new Date().toISOString(),
        };
        overlays.ensureLive(copy);
        db.overlays.push(copy);
        await commit();
        return sendJson(res, 201, { ...overlayView(actor, copy), droppedContent: dropped });
      }
      // New secret links: the old ones stop working at once (a link that was shared too widely).
      if (id && sub === "regenerate" && method === "POST") {
        if (!canManage(actor, overlay)) throw new HttpError(403, "only the owner can regenerate the links");
        const which = (await readJson(req).catch(() => ({})))?.which ?? "both";
        if (!["out", "ctl", "score", "both"].includes(which)) throw new HttpError(400, "which must be out, ctl, score or both");
        if (which === "out" || which === "both") overlay.outKey = newOutKey();
        if (which === "ctl" || which === "both") overlay.ctlKey = newCtlKey();
        if (which === "score" || which === "both") overlay.scoreKey = newScoreKey();
        overlay.rev = (overlay.rev ?? 0) + 1;
        overlays.drop(overlay.id);
        await commit();
        return sendJson(res, 200, overlayView(actor, overlay));
      }
      // The panel operates an overlay with the same commands as the control link.
      if (id && sub === "control" && method === "POST") {
        const result = await overlays.command(overlay, await readJson(req));
        return sendJson(res, result.ok ? 200 : 400, result.ok ? overlayView(actor, overlay) : result);
      }
      // How long and how many times each layer and sponsor were on screen while an output was connected (JSON, or CSV with ?format=csv).
      if (id && sub === "report" && method === "GET") {
        const now = Date.now();
        const to = Number(url.searchParams.get("to") ?? now);
        const from = Number(url.searchParams.get("from") ?? to - 24 * 3_600_000);
        if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw new HttpError(400, "from and to must be times in milliseconds, from before to");
        if (to - from > 90 * 24 * 3_600_000) throw new HttpError(400, "the range may not be longer than 90 days");
        const report = await overlays.report(overlay, from, to);
        if (url.searchParams.get("format") === "csv") {
          res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="overlay-report.csv"', "Cache-Control": "no-store" });
          return res.end(reportCsv(report, overlay.name));
        }
        return sendJson(res, 200, report);
      }
      // When each layer will be on screen in the next minutes (the panel draws its timeline from this).
      if (id && sub === "timeline" && method === "GET") {
        const minutes = Math.min(Math.max(Number(url.searchParams.get("minutes") ?? 10) || 10, 1), 240);
        const now = Date.now();
        return sendJson(res, 200, { now, to: now + minutes * 60_000, layers: overlays.timeline(overlay, now, now + minutes * 60_000) });
      }
    }

    if (collection === "tokens") {
      const usable = () => new Set(db.carousels.filter((c) => canSee(actor, c)).map((c) => c.id));
      if (!id && method === "GET") return sendJson(res, 200, db.tokens.filter((t) => canManage(actor, t)).map(tokenView));
      if (!id && method === "POST") {
        const token = {
          id: Db.newId(),
          token: Db.newToken(),
          createdAt: new Date().toISOString(),
          ownerId: actor.id,
          ...parseToken(await readJson(req), usable()),
        };
        db.tokens.push(token);
        await commit();
        return sendJson(res, 201, tokenView(token));
      }
      const token = id ? db.tokens.find((t) => t.id === id) : undefined;
      if (id && (!token || !canManage(actor, token))) throw new HttpError(404, "token not found");
      if (id && method === "PUT") {
        // The secret itself never changes here; to replace it, delete the token and make another.
        Object.assign(token, parseToken(await readJson(req), usable()));
        await commit();
        return sendJson(res, 200, tokenView(token));
      }
      if (id && method === "DELETE") {
        db.removeToken(token.id);
        await commit(); // also disconnects the screens that were using it
        return noContent();
      }
    }

    // ---- linking a screen by the code it shows (see pairing.js)
    if (collection === "pairing") {
      const locked = pairing.locked(actor.id);
      if (locked) throw new HttpError(429, `too many wrong codes, try again in ${locked} s`);
      // Look the code up: which screen is it? (so the person can check before linking)
      if (id && method === "GET") {
        const entry = pairing.find(actor.id, id);
        if (!entry) throw new HttpError(404, "code not found or expired");
        return sendJson(res, 200, { name: entry.name, address: entry.address });
      }
      if (!id && method === "POST") {
        const body = await readJson(req);
        const entry = pairing.find(actor.id, body?.code);
        if (!entry) throw new HttpError(404, "code not found or expired");
        const usable = new Set(db.carousels.filter((c) => canSee(actor, c)).map((c) => c.id));
        const token = {
          id: Db.newId(),
          token: Db.newToken(),
          createdAt: new Date().toISOString(),
          ownerId: actor.id,
          ...parseToken({ name: body?.name || entry.name || "Pantalla", carouselIds: body?.carouselIds ?? null }, usable),
        };
        db.tokens.push(token);
        await commit();
        pairing.complete(entry, token.token);
        return sendJson(res, 201, tokenView(token));
      }
    }

    throw new HttpError(404, "not found");
  }

  return { handle, login, publicUser };
}
