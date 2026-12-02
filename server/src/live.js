import { spawn as nodeSpawn } from "node:child_process";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { streamProtocol } from "./model.js";

export class LiveError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SEGMENT_SECONDS = 2;
/** Only these protocols may be opened by ffmpeg for a stream (never `file`, `concat`, `pipe`, `subfile`, `data`...). */
const PROTOCOL_WHITELIST = "tcp,udp,rtp,rtmp,rtmps,rtsp,srt,http,https,tls,crypto,hls";
const FILE_NAME = /^(index\.m3u8|seg_\d{5}\.ts)$/;

/** Whether this ffmpeg can be used, and which input protocols it has. */
async function probeFfmpeg(ffmpegPath, spawn) {
  const run = (args) =>
    new Promise((resolve) => {
      let out = "";
      let child;
      try {
        child = spawn(ffmpegPath, ["-hide_banner", ...args], { stdio: ["ignore", "pipe", "pipe"] });
      } catch {
        return resolve(null);
      }
      child.stdout?.on("data", (d) => (out += d));
      child.stderr?.on("data", (d) => (out += d));
      child.on("error", () => resolve(null));
      child.on("close", (code) => resolve(code === 0 ? out : null));
    });
  const version = await run(["-version"]);
  if (version === null) return { available: false, version: "", protocols: [] };
  const protocolsText = (await run(["-protocols"])) ?? "";
  // "Input:" lists what can be read; the names are one per line until "Output:".
  const input = protocolsText.split(/Output:/)[0]?.split(/Input:/)[1] ?? "";
  const protocols = input.split(/\s+/).filter(Boolean);
  return { available: true, version: version.split("\n")[0]?.replace(/^ffmpeg version /, "").split(" ")[0] ?? "", protocols };
}

/**
 * Turns live sources a browser cannot play (RTMP, SRT, RTSP, UDP, or HLS the server should fetch itself) into HLS that
 * the players can read, using ffmpeg.
 *
 * A stream is only converted while somebody is watching: the first request for its playlist starts ffmpeg, every request
 * keeps it alive, and it is stopped after `idleMs` without requests. If the source drops, the process ends and the next
 * playlist request starts it again, so the players' own retries reconnect it.
 */
export function createLive({ dir, ffmpegPath = "ffmpeg", maxStreams = 4, idleMs = 30_000, startTimeoutMs = 20_000, spawn = nodeSpawn }) {
  /** streamId -> session */
  const sessions = new Map();
  let capability;
  let capabilityAt = 0;

  const available = async () => {
    // Cached for a minute: installing ffmpeg while the server runs is picked up without a restart.
    if (!capability || Date.now() - capabilityAt > 60_000) {
      capability = await probeFfmpeg(ffmpegPath, spawn);
      capabilityAt = Date.now();
    }
    return capability;
  };

  const streamDir = (id) => join(dir, id);
  const keyOf = (stream) => `${stream.url}|${stream.transcode ? 1 : 0}`;

  function ffmpegArgs(stream, out) {
    const protocol = streamProtocol(stream.url);
    const args = ["-hide_banner", "-loglevel", "warning", "-nostdin", "-protocol_whitelist", PROTOCOL_WHITELIST, "-fflags", "+genpts+discardcorrupt"];
    if (protocol === "rtsp") args.push("-rtsp_transport", "tcp"); // UDP transport loses packets on most networks
    if (protocol === "hls" || protocol === "http") args.push("-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5");
    args.push("-i", stream.url, "-map", "0:v:0?", "-map", "0:a:0?");
    if (stream.transcode) {
      args.push("-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-profile:v", "main", "-pix_fmt", "yuv420p", "-g", "48", "-keyint_min", "48", "-sc_threshold", "0");
    } else {
      args.push("-c:v", "copy");
    }
    // Audio is always re-encoded to AAC: it is cheap, and sources use many codecs HLS cannot carry.
    args.push("-c:a", "aac", "-b:a", "128k", "-ac", "2");
    args.push(
      "-f", "hls", "-hls_time", String(SEGMENT_SECONDS), "-hls_list_size", "6",
      "-hls_flags", "delete_segments+omit_endlist+independent_segments",
      "-hls_segment_filename", join(out, "seg_%05d.ts"), join(out, "index.m3u8"),
    );
    return args;
  }

  async function playlistReady(path) {
    try {
      const text = await readFile(path, "utf8");
      return text.includes("#EXTINF");
    } catch {
      return false;
    }
  }

  async function start(stream) {
    const out = streamDir(stream.id);
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    const session = {
      id: stream.id,
      key: keyOf(stream),
      proc: null,
      dir: out,
      startedAt: Date.now(),
      lastAccess: Date.now(),
      error: "",
      stderr: [],
      alive: true,
      stopping: false,
      ready: null,
    };
    let child;
    try {
      child = spawn(ffmpegPath, ffmpegArgs(stream, out), { stdio: ["ignore", "ignore", "pipe"] });
    } catch (error) {
      throw new LiveError(501, `could not start ffmpeg: ${error.message}`);
    }
    session.proc = child;
    child.stderr?.on("data", (chunk) => {
      session.stderr.push(...String(chunk).split("\n").filter(Boolean));
      session.stderr = session.stderr.slice(-8); // enough to explain a failure
    });
    const exited = new Promise((resolve) => {
      child.on("error", (error) => {
        session.error = error.message;
        session.alive = false;
        resolve();
      });
      child.on("close", (code) => {
        session.alive = false;
        if (!session.stopping && !session.error) session.error = session.stderr.at(-1) ?? `ffmpeg stopped (code ${code})`;
        resolve();
      });
    });
    // Ready when the first segment is listed; failed if ffmpeg ends first or the source never answers.
    session.ready = (async () => {
      const deadline = Date.now() + startTimeoutMs;
      while (Date.now() < deadline) {
        if (await playlistReady(join(out, "index.m3u8"))) return;
        if (!session.alive) break;
        await Promise.race([new Promise((r) => setTimeout(r, 150)), exited]);
      }
      const reason = session.error || session.stderr.at(-1) || "the source did not answer in time";
      await stop(stream.id);
      throw new LiveError(502, `could not read the stream: ${reason}`);
    })();
    // A failed start must not become an unhandled rejection when nobody is awaiting it any more.
    session.ready.catch(() => {});
    sessions.set(stream.id, session);
    return session;
  }

  async function stop(id) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    session.stopping = true;
    if (session.alive) session.proc?.kill("SIGTERM");
    // ffmpeg may need a moment to finish its last segment; do not wait for it.
    setTimeout(() => session.alive && session.proc?.kill("SIGKILL"), 3000).unref();
    await rm(session.dir, { recursive: true, force: true });
  }

  /**
   * Makes sure the stream is being converted and its playlist exists. Rejects with a LiveError (the HTTP status to send).
   */
  async function ensure(stream) {
    const info = await available();
    if (!info.available) throw new LiveError(501, "ffmpeg is not installed on this server");
    let session = sessions.get(stream.id);
    if (session && (session.key !== keyOf(stream) || !session.alive)) {
      // Edited, or the source dropped: start over.
      await stop(stream.id);
      session = undefined;
    }
    if (!session) {
      if (sessions.size >= maxStreams) throw new LiveError(503, `too many live streams at once (limit ${maxStreams})`);
      session = await start(stream);
    }
    session.lastAccess = Date.now();
    await session.ready;
  }

  const touch = (id) => {
    const session = sessions.get(id);
    if (session) session.lastAccess = Date.now();
  };

  /** Absolute path of a file of the stream, or null for anything that is not one of ours (no path tricks). */
  const file = (id, name) => (FILE_NAME.test(name) && sessions.has(id) ? join(streamDir(id), name) : null);

  const sweeper = setInterval(() => {
    for (const [id, session] of sessions) {
      if (Date.now() - session.lastAccess > idleMs) void stop(id);
    }
  }, Math.max(250, Math.min(5000, idleMs / 4)));
  sweeper.unref();

  /** A short test read of a source (used by the panel's "Probar"): connects, decodes a moment, reports why not. */
  async function probe(stream) {
    const info = await available();
    if (!info.available) return { ok: false, error: "ffmpeg is not installed on this server" };
    return new Promise((resolve) => {
      const args = [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", PROTOCOL_WHITELIST,
        ...(streamProtocol(stream.url) === "rtsp" ? ["-rtsp_transport", "tcp"] : []),
        "-i", stream.url, "-t", "1", "-map", "0:v:0?", "-f", "null", "-",
      ];
      let child;
      try {
        child = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
      } catch (error) {
        return resolve({ ok: false, error: error.message });
      }
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve({ ok: false, error: "the source did not answer in 15 s" });
      }, 15_000);
      child.stderr?.on("data", (d) => (stderr = (stderr + d).slice(-600)));
      child.on("error", (error) => {
        clearTimeout(timer);
        resolve({ ok: false, error: error.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve(code === 0 ? { ok: true } : { ok: false, error: stderr.trim().split("\n").at(-1) || `ffmpeg exited with ${code}` });
      });
    });
  }

  const status = (id) => {
    const s = sessions.get(id);
    return s ? { running: s.alive, since: s.startedAt, lastAccess: s.lastAccess, error: s.error || null } : { running: false, since: null, lastAccess: null, error: null };
  };

  return {
    available,
    ensure,
    touch,
    file,
    probe,
    status,
    stop,
    maxStreams,
    /** Stops everything and clears the work folder (also called at start-up, so a crash leaves nothing behind). */
    async reset() {
      for (const id of [...sessions.keys()]) await stop(id);
      await mkdir(dir, { recursive: true });
      for (const name of await readdir(dir).catch(() => [])) await rm(join(dir, name), { recursive: true, force: true });
    },
    async close() {
      clearInterval(sweeper);
      await this.reset();
    },
    /** For tests: how many conversions are running. */
    get running() {
      return sessions.size;
    },
  };
}
