import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { canManage, canSee, makeActor, shareableGroupIds } from "./access.js";
import { Db, displayName } from "./db.js";
import { HttpError, readJson, sendJson } from "./http.js";
import {
  classify,
  extensionOf,
  parseCarousel,
  parseCategory,
  parseGroup,
  parseMediaPatch,
  parseNewUser,
  parseShare,
  parseToken,
  parseUserPatch,
} from "./model.js";
import { hashPassword, passwordProblem, verifyPassword } from "./passwords.js";

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The admin API (`/api/admin/*`): everything the panel does. Every handler gets the `actor` (the logged-in user, or the
 * first administrator for the scripts' static token) and only touches what that actor may see or manage.
 *
 * @param {object} ctx { db, auth, commit, sockets, playerToken, maxUploadBytes, startedAt, version }
 */
export function createAdmin({ db, auth, commit, sockets, playerToken, maxUploadBytes, startedAt, version }) {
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
    ownerName: ownerName(m.ownerId),
    categoryName: db.categories.find((c) => c.id === m.categoryId)?.name ?? null,
    usedIn: usedIn(m.id),
    mine: m.ownerId === actor.id,
    canManage: canManage(actor, m),
  });
  const carouselView = (actor, c) => ({
    ...c,
    ownerName: ownerName(c.ownerId),
    mine: c.ownerId === actor.id,
    canManage: canManage(actor, c),
    // Item thumbnails and names need the media's details even when the file itself is not in the actor's library.
    items: c.items.map((i) => ({ ...i, media: mediaBrief(i.mediaId) })),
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
    db.addMedia(entry);
    await commit();
    sendJson(res, 201, mediaView(actor, entry));
  }

  /** Re-checks a carousel body: playlists may only use media the editor can see (or that were already in it). */
  function carouselFields(actor, body, existing) {
    const usable = new Set(db.media.filter((m) => canSee(actor, m)).map((m) => m.id));
    for (const item of existing?.items ?? []) usable.add(item.mediaId);
    return parseCarousel(body, usable);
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
      if (id && method === "DELETE") {
        if (!canManage(actor, media)) throw new HttpError(403, "only the owner can delete this file");
        db.removeMedia(id);
        await rm(join(db.mediaDir, `${media.id}${extensionOf(media.filename)}`), { force: true });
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
            const m = db.media.find((x) => x.id === i.mediaId);
            return m && canSee(actor, m);
          }),
        };
        db.carousels.push(copy);
        await commit();
        return sendJson(res, 201, carouselView(actor, copy));
      }
    }

    // ---- screen tokens (each belongs to one user)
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
        db.tokens.splice(db.tokens.indexOf(token), 1);
        await commit(); // also disconnects the screens that were using it
        return noContent();
      }
    }

    throw new HttpError(404, "not found");
  }

  return { handle, login, publicUser };
}
