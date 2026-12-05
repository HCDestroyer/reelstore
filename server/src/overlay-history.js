/**
 * The history behind the broadcast report: one JSON line per change, in a file per overlay (`<data>/overlay-history/<id>.jsonl`), so
 * db.json does not grow with every command. Appends are serialised per overlay; a failure to write is logged, never thrown (a full disk
 * must not stop a live control). The file is cut to its newest half when it passes MAX_LINES.
 */
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const MAX_LINES = 20_000;

export function createHistory(dir) {
  const chains = new Map();
  const counts = new Map();
  const file = (id) => join(dir, `${id.replace(/[^a-zA-Z0-9_-]/g, "_")}.jsonl`);

  const run = (id, job) => {
    const next = (chains.get(id) ?? Promise.resolve()).then(job).catch((e) => console.error(`overlay history: ${e.message}`));
    chains.set(id, next);
    return next;
  };

  async function read(id) {
    await (chains.get(id) ?? Promise.resolve());
    const text = await readFile(file(id), "utf8").catch(() => "");
    const out = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        /* a half-written last line after a crash */
      }
    }
    return out;
  }

  const append = (id, entry) =>
    run(id, async () => {
      await mkdir(dir, { recursive: true });
      await appendFile(file(id), JSON.stringify(entry) + "\n");
      // Known from the previous append, or counted once from the file (which already holds the new line).
      const n = counts.has(id) ? counts.get(id) + 1 : (await readFile(file(id), "utf8")).split("\n").length - 1;
      counts.set(id, n);
      if (n > MAX_LINES) {
        const lines = (await readFile(file(id), "utf8")).split("\n").filter(Boolean);
        const kept = lines.slice(-Math.floor(MAX_LINES / 2));
        await writeFile(`${file(id)}.tmp`, kept.join("\n") + "\n");
        await rename(`${file(id)}.tmp`, file(id));
        counts.set(id, kept.length);
      }
    });

  const remove = (id) =>
    run(id, async () => {
      counts.delete(id);
      await rm(file(id), { force: true });
    });

  const flush = () => Promise.all([...chains.values()]);

  return { append, read, remove, flush };
}
