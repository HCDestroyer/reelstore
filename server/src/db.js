import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Tiny JSON-file database: the whole state is a few KB of metadata (the media themselves are files).
 * Writes are serialised and atomic (temp file + rename), so a crash never leaves half a file.
 */
export class Db {
  constructor(dir) {
    this.dir = dir;
    this.file = join(dir, "db.json");
    this.mediaDir = join(dir, "media");
    this.media = [];
    this.carousels = [];
    this.tokens = [];
    this.#queue = Promise.resolve();
  }
  #queue;

  async load() {
    await mkdir(this.mediaDir, { recursive: true });
    try {
      const data = JSON.parse(await readFile(this.file, "utf8"));
      this.media = Array.isArray(data.media) ? data.media : [];
      this.carousels = Array.isArray(data.carousels) ? data.carousels : [];
      this.tokens = Array.isArray(data.tokens) ? data.tokens : [];
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  save() {
    const snapshot = JSON.stringify({ media: this.media, carousels: this.carousels, tokens: this.tokens }, null, 2);
    this.#queue = this.#queue.then(async () => {
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, snapshot);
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
}
