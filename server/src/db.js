import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** "promo.final.mp4" -> "promo.final": the name a person sees until they rename the file. */
export const displayName = (filename) => filename.replace(/\.[^./\\]+$/, "") || filename;

/**
 * Tiny JSON-file database: the whole state is a few KB of metadata (the media themselves are files).
 * Writes are serialised and atomic (temp file + rename), so a crash never leaves half a file.
 */
export class Db {
  constructor(dir) {
    this.dir = dir;
    this.file = join(dir, "db.json");
    this.mediaDir = join(dir, "media");
    this.users = [];
    this.groups = [];
    this.categories = [];
    this.media = [];
    this.streams = [];
    this.carousels = [];
    this.tokens = [];
    this.sponsors = [];
    this.overlays = [];
    this.animations = [];
    this.teams = [];
    this.#queue = Promise.resolve();
  }
  #queue;

  async load() {
    await mkdir(this.mediaDir, { recursive: true });
    try {
      const data = JSON.parse(await readFile(this.file, "utf8"));
      for (const key of ["users", "groups", "categories", "media", "streams", "carousels", "tokens", "sponsors", "overlays", "animations", "teams"]) {
        this[key] = Array.isArray(data[key]) ? data[key] : [];
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  /**
   * Brings data written by older versions up to date and gives every resource an owner.
   * Before users existed everything belonged to "the administrator": that is the user passed in.
   */
  migrate(ownerId) {
    for (const m of this.media) {
      m.ownerId ??= ownerId;
      m.name ??= displayName(m.filename);
      m.categoryId ??= null;
      m.groupIds ??= [];
    }
    for (const s of this.streams) {
      s.ownerId ??= ownerId;
      s.groupIds ??= [];
    }
    for (const c of this.carousels) {
      c.ownerId ??= ownerId;
      c.groupIds ??= [];
    }
    for (const t of this.tokens) t.ownerId ??= ownerId;
    for (const r of [...this.sponsors, ...this.overlays, ...this.animations, ...this.teams]) {
      r.ownerId ??= ownerId;
      r.groupIds ??= [];
    }
  }

  save() {
    const snapshot = JSON.stringify(
      {
        users: this.users,
        groups: this.groups,
        categories: this.categories,
        media: this.media,
        streams: this.streams,
        carousels: this.carousels,
        tokens: this.tokens,
        sponsors: this.sponsors,
        overlays: this.overlays,
        animations: this.animations,
        teams: this.teams,
      },
      null,
      2,
    );
    this.#queue = this.#queue.then(async () => {
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, snapshot, { mode: 0o600 });
      await rename(tmp, this.file);
    });
    return this.#queue;
  }

  static newId() {
    return randomUUID().replace(/-/g, "").slice(0, 12);
  }

  /** A fresh device token: unguessable, recognisable in a config file. */
  static newToken() {
    return `rs_${randomBytes(18).toString("base64url")}`;
  }

  user = (id) => this.users.find((u) => u.id === id);

  /** Removes a carousel everywhere it is referenced, so a token never points at something that is gone. */
  removeCarousel(id) {
    const index = this.carousels.findIndex((c) => c.id === id);
    if (index < 0) return null;
    const [removed] = this.carousels.splice(index, 1);
    for (const token of this.tokens) if (token.carouselIds) token.carouselIds = token.carouselIds.filter((c) => c !== id);
    return removed;
  }

  addMedia(entry) {
    this.media.push(entry);
  }

  removeMedia(id) {
    const index = this.media.findIndex((m) => m.id === id);
    if (index < 0) return null;
    const [removed] = this.media.splice(index, 1);
    for (const carousel of this.carousels) carousel.items = carousel.items.filter((i) => i.mediaId !== id);
    // Overlays and sponsors that used the file keep working: the zone is just empty (or the logo gone from the sponsor).
    for (const sponsor of this.sponsors) sponsor.logoMediaIds = sponsor.logoMediaIds.filter((m) => m !== id);
    for (const team of this.teams) {
      if (team.logoMediaId === id) team.logoMediaId = null;
      for (const player of team.players) if (player.photoMediaId === id) player.photoMediaId = null;
    }
    this.#clearPictureParams(id);
    for (const overlay of this.overlays) this.#clearContent(overlay, (c) => c?.type === "media" && c.mediaId === id);
    return removed;
  }

  /** Sets to null every zone content of an overlay for which `matches(content)` is true (default of the zone or of a slide). */
  #clearContent(overlay, matches) {
    let changed = false;
    for (const layer of overlay.layers) {
      for (const zone of layer.zones) {
        if (matches(zone.content)) {
          zone.content = null;
          changed = true;
        }
      }
      for (const slide of layer.slides) {
        for (const zoneId of Object.keys(slide.contents)) {
          if (matches(slide.contents[zoneId])) {
            slide.contents[zoneId] = null;
            changed = true;
          }
        }
      }
    }
    if (changed) overlay.rev = (overlay.rev ?? 0) + 1;
  }

  /** Removes a sponsor; the zones that pointed at it become empty. */
  removeSponsor(id) {
    const index = this.sponsors.findIndex((s) => s.id === id);
    if (index < 0) return null;
    const [removed] = this.sponsors.splice(index, 1);
    for (const overlay of this.overlays) this.#clearContent(overlay, (c) => c?.type === "sponsor" && c.sponsorId === id);
    return removed;
  }

  /** Takes a deleted picture out of the settings of every animation use. */
  #clearPictureParams(mediaId) {
    this.#eachAnimationUse((content) => {
      let touched = false;
      for (const key of Object.keys(content.params ?? {})) if (content.params[key] === mediaId) { delete content.params[key]; touched = true; }
      return touched;
    });
  }

  /** Calls `fn(content)` for every animation content of every overlay (zone default or slide) and bumps the overlay's revision when `fn` returns true (it changed something). */
  #eachAnimationUse(fn) {
    for (const overlay of this.overlays) {
      let changed = false;
      for (const layer of overlay.layers) {
        for (const zone of layer.zones) if (zone.content?.type === "animation" && fn(zone.content)) changed = true;
        for (const slide of layer.slides) for (const content of Object.values(slide.contents ?? {})) if (content?.type === "animation" && fn(content)) changed = true;
      }
      if (changed) overlay.rev = (overlay.rev ?? 0) + 1;
    }
  }

  /** Removes a team; the animation uses that had it go back to the name they were given. */
  removeTeam(id) {
    const index = this.teams.findIndex((t) => t.id === id);
    if (index < 0) return null;
    const [removed] = this.teams.splice(index, 1);
    this.#eachAnimationUse((content) => {
      let touched = false;
      for (const key of Object.keys(content.params ?? {})) if (key.endsWith("Team") && content.params[key] === id) { delete content.params[key]; touched = true; }
      return touched;
    });
    // The control's short list and the settings changed while on air forget it too.
    for (const overlay of this.overlays) {
      let changed = false;
      if (overlay.controlTeams?.includes(id)) { overlay.controlTeams = overlay.controlTeams.filter((t) => t !== id); changed = true; }
      for (const use of Object.values(overlay.live?.uses ?? {})) for (const key of Object.keys(use.params ?? {})) if (key.endsWith("Team") && use.params[key] === id) { delete use.params[key]; changed = true; }
      if (changed) overlay.rev = (overlay.rev ?? 0) + 1;
    }
    return removed;
  }

  /** Removes an animation; the zones that used it become empty. */
  removeAnimation(id) {
    const index = this.animations.findIndex((a) => a.id === id);
    if (index < 0) return null;
    const [removed] = this.animations.splice(index, 1);
    for (const overlay of this.overlays) this.#clearContent(overlay, (c) => c?.type === "animation" && c.animationId === id);
    return removed;
  }

  /** Removes a screen token, and the mentions of it in streams' priority targets. */
  removeToken(id) {
    const index = this.tokens.findIndex((t) => t.id === id);
    if (index < 0) return null;
    const [removed] = this.tokens.splice(index, 1);
    for (const stream of this.streams) if (stream.priority?.tokenIds) stream.priority.tokenIds = stream.priority.tokenIds.filter((t) => t !== id);
    return removed;
  }

  /** Removes a stream, and its items from every playlist. */
  removeStream(id) {
    const index = this.streams.findIndex((s) => s.id === id);
    if (index < 0) return null;
    const [removed] = this.streams.splice(index, 1);
    for (const carousel of this.carousels) carousel.items = carousel.items.filter((i) => i.streamId !== id);
    return removed;
  }

  /** Deleting a group un-shares everything that was shared with it. */
  removeGroup(id) {
    const index = this.groups.findIndex((g) => g.id === id);
    if (index < 0) return null;
    const [removed] = this.groups.splice(index, 1);
    for (const r of [...this.media, ...this.streams, ...this.carousels, ...this.sponsors, ...this.overlays, ...this.animations, ...this.teams]) r.groupIds = r.groupIds.filter((g) => g !== id);
    return removed;
  }

  /** Deleting a category keeps its media: they just become uncategorised. */
  removeCategory(id) {
    const index = this.categories.findIndex((c) => c.id === id);
    if (index < 0) return null;
    const [removed] = this.categories.splice(index, 1);
    for (const m of this.media) if (m.categoryId === id) m.categoryId = null;
    return removed;
  }

  /** Deleting a user hands everything they owned to `successorId`, so screens and playlists keep working. */
  removeUser(id, successorId) {
    const index = this.users.findIndex((u) => u.id === id);
    if (index < 0) return null;
    const [removed] = this.users.splice(index, 1);
    for (const r of [...this.media, ...this.streams, ...this.carousels, ...this.tokens, ...this.categories, ...this.sponsors, ...this.overlays, ...this.animations, ...this.teams]) if (r.ownerId === id) r.ownerId = successorId;
    for (const g of this.groups) g.memberIds = g.memberIds.filter((m) => m !== id);
    return removed;
  }
}
