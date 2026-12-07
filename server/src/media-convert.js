/**
 * Videos that browsers cannot show. A .mov from a phone is usually HEVC, and a camera's is often ProRes or 10-bit: the file loads, the sound plays
 * and the picture is black (the browser reports a size of 0 x 0). The overlay pages, the panel and the screens are all browsers, so such a file is
 * converted once, when it is uploaded, to H.264 + AAC in an MP4 (what every browser plays), and it replaces the original. Needs ffmpeg; without it
 * the file is kept as it is and the panel says so.
 *
 * A video WITH TRANSPARENCY (motion graphics, animations on no background: ProRes 4444, an alpha channel) must not become an H.264 MP4, which has
 * no alpha: the background would turn black. Those go to WebM VP9 with alpha, which browsers show with the see-through parts intact.
 *
 * ffmpeg is always started with an argument array (never a shell), and one conversion runs at a time (it is heavy).
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Db } from "./db.js";
import { extensionOf } from "./model.js";

const WEB_VIDEO = new Set(["h264", "vp8", "vp9", "av1"]);
const WEB_PIXEL = /^(yuvj?420p|yuva420p)$/;
const ALPHA_PIXEL = /^(yuva|ya\d|gbrap|rgba|bgra|argb|abgr)/;

/** What `ffmpeg -i file` prints about the streams (it prints it to stderr and exits with an error: there is no output file). */
export function parseStreams(text) {
  const video = text.split("\n").find((l) => /Stream #\d+:\d+.*Video:/.test(l) && !/attached pic/.test(l));
  const audio = text.split("\n").find((l) => /Stream #\d+:\d+.*Audio:/.test(l));
  if (!video) return { video: null, audio: audio ? /Audio: (\w+)/.exec(audio)?.[1] ?? null : null };
  const after = video.slice(video.indexOf("Video:") + 6).trim();
  const size = /\b(\d{2,5})x(\d{2,5})\b/.exec(after);
  const pixFmt = /,\s*((?:yuv|nv|gray|rgb|bgr|gbr|p0|ya|argb|abgr)\w*)/.exec(after)?.[1] ?? null;
  // Transparency: a pixel format with an alpha plane, or the WebM flag that says the file carries one (its pixel format reads as plain yuv420p).
  const lines = text.split("\n");
  const below = lines.slice(lines.indexOf(video) + 1);
  const ownLines = [];
  for (const l of below) {
    if (/Stream #\d+:\d+/.test(l)) break;
    ownLines.push(l);
  }
  const hasAlpha = (pixFmt !== null && ALPHA_PIXEL.test(pixFmt)) || ownLines.some((l) => /alpha_mode\s*:\s*1/i.test(l));
  return {
    video: {
      codec: /^(\w+)/.exec(after)?.[1] ?? "?",
      pixFmt,
      width: size ? Number(size[1]) : 0,
      height: size ? Number(size[2]) : 0,
      hasAlpha,
    },
    audio: audio ? /Audio: (\w+)/.exec(audio)?.[1] ?? null : null,
  };
}

/** Seconds of "Duration: 00:01:02.50" in what `ffmpeg -i` prints, or null. */
export function parseDuration(text) {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(text);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** The longest video that is turned into an animated picture (a picture holds every frame: a long video would be hundreds of MB). */
export const ANIMATION_MAX_SECONDS = 120;
export const ANIMATION_MAX_BYTES = 80 * 1024 * 1024;

/**
 * Arguments that make an animated WebP (a picture the page draws itself: it keeps its transparency and no app opens a player window for it) from a video.
 * Lossless on purpose: this ffmpeg's lossy animated WebP drops the alpha channel (checked), lossless keeps it. No sound. `loop` false = it plays once (the page starts it again each time the layer is shown).
 */
export function animateArgs(input, output, { fps = 15, maxWidth = 960, loop = false, decoder = null } = {}) {
  const vf = `fps=${fps},scale='min(${maxWidth},iw)':-2:flags=lanczos,format=rgba`;
  // A VP9 with alpha only keeps its alpha through libvpx's decoder: ffmpeg's own VP9 decoder drops it.
  return ["-hide_banner", "-loglevel", "error", "-y", ...(decoder ? ["-c:v", decoder] : []), "-i", input, "-map", "0:v:0", "-an", "-sn", "-dn", "-vf", vf, "-c:v", "libwebp_anim", "-lossless", "1", "-compression_level", "4", "-loop", loop ? "0" : "1", "-f", "webp", output];
}

/**
 * True when an MP4/MOV keeps its index (the "moov" box) AFTER the picture data ("mdat"), which is how many tools write it. A player then has to download
 * the WHOLE file before the first frame: on a phone it shows as a freeze at the start. Reads only the top-level box headers.
 */
export async function moovIsLast(file) {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const head = Buffer.alloc(16);
    let offset = 0;
    let mdat = -1;
    let moov = -1;
    for (let i = 0; i < 64 && offset + 8 <= size; i++) {
      const { bytesRead } = await handle.read(head, 0, 16, offset);
      if (bytesRead < 8) break;
      let length = head.readUInt32BE(0);
      const type = head.toString("latin1", 4, 8);
      if (length === 1 && bytesRead >= 16) length = Number(head.readBigUInt64BE(8));
      else if (length === 0) length = size - offset;
      if (type === "mdat" && mdat < 0) mdat = i;
      if (type === "moov") {
        moov = i;
        break;
      }
      if (length < 8) break;
      offset += length;
    }
    return mdat >= 0 && moov > mdat;
  } finally {
    await handle.close();
  }
}

/** The arguments that move the index to the front without touching the picture or the sound (a copy: fast, nothing is re-encoded). */
export function faststartArgs(input, output, container) {
  return ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-map", "0", "-c", "copy", "-movflags", "+faststart", "-f", container, output];
}

/** Frames per second of the video stream in what `ffmpeg -i` prints ("25 fps", "29.97 fps"), or null. */
export function parseFps(text) {
  const line = text.split("\n").find((l) => /Stream #\d+:\d+.*Video:/.test(l) && !/attached pic/.test(l));
  const m = line ? /,\s*(\d+(?:\.\d+)?)\s*fps/.exec(line) : null;
  return m ? Number(m[1]) : null;
}

/**
 * A light copy of a video for a phone that has to decode it, draw a page and encode a broadcast at the same time: at most 720 p and 30 fps, H.264 main profile
 * at about 2.5 Mbit/s, AAC, the index first. `fps` is the source's rate: the filter only lowers a rate, it never makes frames up.
 */
export function lightArgs(input, output, { fps = null, height = 720 } = {}) {
  const filters = [`scale=-2:'min(${height},ih)'`];
  if (fps !== null && fps > 30.5) filters.push("fps=30");
  filters.push("format=yuv420p");
  return ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-vf", filters.join(","), "-c:v", "libx264", "-profile:v", "main", "-preset", "veryfast", "-b:v", "2500k", "-maxrate", "3000k", "-bufsize", "5000k", "-c:a", "aac", "-b:a", "128k", "-af", "aresample=async=1:first_pts=0", "-movflags", "+faststart", "-f", "mp4", output];
}

/** True when a browser can show the picture. */
export function isWebSafe(streams) {
  const v = streams.video;
  return !!v && WEB_VIDEO.has(v.codec) && v.pixFmt !== null && WEB_PIXEL.test(v.pixFmt);
}

/** The ffmpeg arguments of the conversion (exported for the tests): H.264 8-bit, even sides, AAC (resampled so the sound starts with the picture and stays with it), the index at the front of the file. */
export function convertArgs(input, output, { alpha = false } = {}) {
  // With transparency: VP9 in WebM keeps the alpha plane (`-auto-alt-ref 0` is what lets libvpx write it).
  if (alpha) return ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", "-b:v", "0", "-crf", "28", "-row-mt", "1", "-deadline", "good", "-cpu-used", "4", "-c:a", "libopus", "-b:a", "128k", "-f", "webm", output];
  return ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:a", "aac", "-b:a", "160k", "-af", "aresample=async=1:first_pts=0", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", "-f", "mp4", output];
}

export function createConverter({ db, ffmpegPath = "ffmpeg", commit, spawn = nodeSpawn, timeoutMs = 30 * 60_000 }) {
  let chain = Promise.resolve();
  const running = new Set();

  const run = (args, { keepStderr = false } = {}) =>
    new Promise((resolve) => {
      let child;
      try {
        child = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
      } catch (e) {
        return resolve({ code: -1, stderr: String(e.message) });
      }
      let stderr = "";
      child.stderr?.on("data", (d) => {
        stderr = (stderr + d).slice(-4000);
      });
      const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
      child.on("error", (e) => {
        clearTimeout(timer);
        resolve({ code: -1, stderr: String(e.message) });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, stderr: keepStderr || code !== 0 ? stderr : "" });
      });
    });

  const fileOf = (media) => join(db.mediaDir, `${media.id}${extensionOf(media.filename)}`);

  /** Streams of a stored video, or null when ffmpeg is missing. */
  async function inspect(media) {
    const r = await run(["-hide_banner", "-i", fileOf(media)], { keepStderr: true });
    if (r.code === -1 && /ENOENT/.test(r.stderr)) return null;
    return parseStreams(r.stderr);
  }

  const hashOf = (file) =>
    new Promise((resolve, reject) => {
      const h = createHash("sha256");
      createReadStream(file).on("data", (c) => h.update(c)).on("error", reject).on("end", () => resolve(h.digest("hex")));
    });

  let vp9 = null;
  /** Does this ffmpeg have the VP9 encoder (libvpx), the one that writes transparency? */
  async function canWriteAlpha() {
    if (vp9 === null) {
      let out = "";
      await new Promise((resolve) => {
        try {
          const c = spawn(ffmpegPath, ["-hide_banner", "-encoders"], { stdio: ["ignore", "pipe", "ignore"] });
          c.stdout.on("data", (d) => (out += d));
          c.on("error", resolve);
          c.on("close", resolve);
        } catch {
          resolve();
        }
      });
      vp9 = /libvpx-vp9/.test(out);
    }
    return vp9;
  }

  /** A web-safe MP4/MOV whose index is at the end is rewritten (copy, no re-encoding) so it starts playing at once. Failing is harmless: the file stays as it was. */
  async function faststart(media) {
    const ext = extensionOf(media.filename).toLowerCase();
    if (![".mp4", ".m4v", ".mov"].includes(ext) || media.faststart === true) return;
    const input = fileOf(media);
    try {
      if (!(await moovIsLast(input))) {
        media.faststart = true;
        await commit();
        return;
      }
      const partial = `${input}.converting`;
      media.processing = "converting";
      media.processingNote = null;
      await commit();
      const r = await run(faststartArgs(input, partial, ext === ".mov" ? "mov" : "mp4"));
      if (r.code !== 0) {
        await rm(partial, { force: true });
        media.processing = null;
        await commit();
        return;
      }
      if (!db.media.includes(media)) return void (await rm(partial, { force: true }));
      await rename(partial, input);
      const { size } = await stat(input);
      media.size = size;
      media.sha256 = await hashOf(input);
      media.faststart = true;
      media.processing = null;
      await commit();
    } catch {
      /* the file is as it was */
      if (media.processing === "converting") {
        media.processing = null;
        await commit().catch(() => {});
      }
    }
  }

  async function convertNow(media, streams) {
    const input = fileOf(media);
    const wantsAlpha = streams?.video?.hasAlpha === true;
    const alpha = wantsAlpha && (await canWriteAlpha());
    const extension = alpha ? "webm" : "mp4";
    const target = `${media.id}.${extension}`;
    const partial = join(db.mediaDir, `${target}.converting`);
    media.processing = "converting";
    media.processingNote = null;
    await commit();
    const r = await run(convertArgs(input, partial, { alpha }));
    if (r.code !== 0) {
      await rm(partial, { force: true });
      media.processing = "failed";
      media.processingNote = (r.stderr.trim().split("\n").pop() || "ffmpeg failed").slice(0, 200);
      await commit();
      return;
    }
    if (!db.media.includes(media)) {
      // Deleted while it was converting: nothing to keep.
      await rm(partial, { force: true });
      return;
    }
    const finalPath = join(db.mediaDir, target);
    await rename(partial, finalPath);
    const { size } = await stat(finalPath);
    const sha256 = await hashOf(finalPath);
    const old = input;
    media.filename = media.filename.replace(/\.[^.]+$/, "") + `.${extension}`;
    media.size = size;
    media.sha256 = sha256;
    media.processing = null;
    // An animation with transparency that this ffmpeg cannot write as VP9 loses it (H.264 has none): say so instead of hiding it.
    media.processingNote = wantsAlpha && !alpha ? "Se perdió la transparencia: este ffmpeg no puede escribir VP9 con alfa (libvpx)." : null;
    media.alpha = alpha;
    media.convertedFrom = streams?.video?.codec ?? "?";
    media.faststart = true; // the conversion writes the index first
    await commit();
    if (old !== finalPath) await rm(old, { force: true });
  }

  /**
   * Looks at a video and, if a browser could not show it, converts it. `force` converts even a file that looks fine (a retry by hand).
   * Returns once it has been queued; the work happens one at a time in the background and the media record says how it is going.
   */
  function consider(mediaId, { force = false } = {}) {
    const job = chain.then(async () => {
      const media = db.media.find((m) => m.id === mediaId);
      if (!media || media.type !== "video" || running.has(mediaId)) return;
      running.add(mediaId);
      try {
        const streams = await inspect(media);
        if (streams === null) {
          media.processing = "unavailable";
          await commit();
          return;
        }
        media.codec = streams.video?.codec ?? null;
        media.alpha = streams.video?.hasAlpha === true;
        if (!streams.video) {
          media.processing = "failed";
          media.processingNote = "no video stream";
          await commit();
          return;
        }
        if (!force && isWebSafe(streams)) {
          media.processing = null; // looked at, and fine as it is
          await commit();
          await faststart(media);
          return;
        }
        await convertNow(media, streams);
      } catch (e) {
        const m = db.media.find((x) => x.id === mediaId);
        if (m) {
          m.processing = "failed";
          m.processingNote = String(e.message).slice(0, 200);
          await commit().catch(() => {});
        }
      } finally {
        running.delete(mediaId);
      }
    });
    chain = job.catch(() => {});
    return job;
  }

  /** At start: a conversion that was running when the server stopped did not finish; its original is still there. */
  async function recover() {
    let changed = false;
    for (const m of db.media) {
      if (m.liteOf && m.processing === "converting") {
        m.processing = "failed";
        m.processingNote = "the server stopped before it finished";
        changed = true;
        await rm(join(db.mediaDir, `${m.id}.mp4.converting`), { force: true });
      } else if (m.animated && m.processing === "converting") {
        m.processing = "failed";
        m.processingNote = "the server stopped before it finished";
        changed = true;
        await rm(join(db.mediaDir, `${m.id}.webp.converting`), { force: true });
      } else if (m.processing === "converting" || m.processing === "checking") {
        m.processing = null;
        changed = true;
        await rm(join(db.mediaDir, `${m.id}.mp4.converting`), { force: true });
      }
    }
    if (changed) await commit();
  }

  /**
   * Makes an animated picture from a video, as a NEW file of the library (the video stays). Returns the new record at once (`processing: "converting"`);
   * the work runs in the background, one at a time like the conversions. Throws an `Error` with a reason fit to show when it cannot be done.
   */
  async function animate(mediaId, actor, { fps = 15, maxWidth = 960, loop = false } = {}) {
    const source = db.media.find((m) => m.id === mediaId);
    if (!source || source.type !== "video") throw new Error("only a video can become an animation");
    fps = Math.min(30, Math.max(5, Math.round(fps)));
    maxWidth = Math.min(1920, Math.max(120, Math.round(maxWidth)));
    const streams = await inspectText(source);
    if (streams === null) throw new Error("ffmpeg is not available on this server");
    if (!streams.parsed.video) throw new Error("the file has no video stream");
    if (streams.duration !== null && streams.duration > ANIMATION_MAX_SECONDS) throw new Error(`the video lasts ${Math.round(streams.duration)} s: an animation is limited to ${ANIMATION_MAX_SECONDS} s`);
    const id = Db.newId();
    const base = source.name || source.filename.replace(/\.[^.]+$/, "");
    const entry = {
      id,
      filename: `${base}-animacion.webp`,
      name: `${base} (animación)`,
      type: "image",
      size: 0,
      sha256: "",
      uploadedAt: new Date().toISOString(),
      ownerId: actor.id,
      categoryId: source.ownerId === actor.id ? source.categoryId : null,
      groupIds: [],
      processing: "converting",
      animatedFrom: source.id,
      animated: true,
    };
    db.addMedia(entry);
    await commit();
    const job = chain.then(async () => {
      const partial = join(db.mediaDir, `${id}.webp.converting`);
      const final = join(db.mediaDir, `${id}.webp`);
      const fail = async (note) => {
        await rm(partial, { force: true });
        if (db.media.includes(entry)) {
          entry.processing = "failed";
          entry.processingNote = String(note).slice(0, 200);
          await commit();
        }
      };
      try {
        const r = await run(animateArgs(fileOf(source), partial, { fps, maxWidth, loop, decoder: streams.parsed.video.codec === "vp9" ? "libvpx-vp9" : null }));
        if (r.code !== 0) return await fail(r.stderr.trim().split("\n").pop() || "ffmpeg failed");
        if (!db.media.includes(entry)) return void (await rm(partial, { force: true })); // deleted meanwhile
        const { size } = await stat(partial);
        if (size > ANIMATION_MAX_BYTES) return await fail(`the animation would weigh ${Math.round(size / 1048576)} MB: try a shorter video`);
        await rename(partial, final);
        entry.size = size;
        entry.sha256 = await hashOf(final);
        entry.processing = null;
        entry.processingNote = null;
        await commit();
      } catch (e) {
        await fail(e.message);
      }
    });
    chain = job.catch(() => {});
    return entry;
  }

  /**
   * Makes a light copy of a video (see lightArgs) as a NEW video of the library; the original stays. Returns the new record at once (`processing: "converting"`).
   */
  async function makeLight(mediaId, actor) {
    const source = db.media.find((m) => m.id === mediaId);
    if (!source || source.type !== "video") throw new Error("only a video can get a light copy");
    const r0 = await run(["-hide_banner", "-i", fileOf(source)], { keepStderr: true });
    if (r0.code === -1 && /ENOENT/.test(r0.stderr)) throw new Error("ffmpeg is not available on this server");
    const parsed = parseStreams(r0.stderr);
    if (!parsed.video) throw new Error("the file has no video stream");
    const fps = parseFps(r0.stderr);
    const id = Db.newId();
    const base = source.name || source.filename.replace(/\.[^.]+$/, "");
    const entry = {
      id,
      filename: `${base}-ligero.mp4`,
      name: `${base} (ligero)`,
      type: "video",
      size: 0,
      sha256: "",
      uploadedAt: new Date().toISOString(),
      ownerId: actor.id,
      categoryId: source.ownerId === actor.id ? source.categoryId : null,
      groupIds: [],
      processing: "converting",
      liteOf: source.id,
      codec: "h264",
      alpha: false,
    };
    db.addMedia(entry);
    await commit();
    const job = chain.then(async () => {
      const partial = join(db.mediaDir, `${id}.mp4.converting`);
      const final = join(db.mediaDir, `${id}.mp4`);
      const fail = async (note) => {
        await rm(partial, { force: true });
        if (db.media.includes(entry)) {
          entry.processing = "failed";
          entry.processingNote = String(note).slice(0, 200);
          await commit();
        }
      };
      try {
        const r = await run(lightArgs(fileOf(source), partial, { fps }));
        if (r.code !== 0) return await fail(r.stderr.trim().split("\n").pop() || "ffmpeg failed");
        if (!db.media.includes(entry)) return void (await rm(partial, { force: true }));
        await rename(partial, final);
        const { size } = await stat(final);
        entry.size = size;
        entry.sha256 = await hashOf(final);
        entry.processing = null;
        entry.processingNote = null;
        entry.faststart = true;
        await commit();
      } catch (e) {
        await fail(e.message);
      }
    });
    chain = job.catch(() => {});
    return entry;
  }

  /** Streams and duration of a stored video, or null when ffmpeg is missing. */
  async function inspectText(media) {
    const r = await run(["-hide_banner", "-i", fileOf(media)], { keepStderr: true });
    if (r.code === -1 && /ENOENT/.test(r.stderr)) return null;
    return { parsed: parseStreams(r.stderr), duration: parseDuration(r.stderr) };
  }

  return { consider, animate, makeLight, inspect, recover, idle: () => chain };
}
