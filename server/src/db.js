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
    this.#queue = Promise.resolve();
  }
  #queue;

  async load() {
    await mkdir(this.mediaDir, { recursive: true });
    try {
      const data = JSON.parse(await readFile(this.file, "utf8"));
      for (const key of ["users", "groups", "categories", "media", "streams", "carousels", "tokens"]) {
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
    for (const r of [...this.media, ...this.streams, ...this.carousels]) r.groupIds = r.groupIds.filter((g) => g !== id);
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
    for (const r of [...this.media, ...this.streams, ...this.carousels, ...this.tokens, ...this.categories]) if (r.ownerId === id) r.ownerId = successorId;
    for (const g of this.groups) g.memberIds = g.memberIds.filter((m) => m !== id);
    return removed;
  }
}
