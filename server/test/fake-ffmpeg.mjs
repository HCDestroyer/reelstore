#!/usr/bin/env node
// A stand-in for ffmpeg used by the live-stream tests: it records how it was called, produces an HLS playlist with
// segments like the real one, and can be told to fail. Behaviour is chosen by the source address and by environment.
import { appendFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
if (process.env.FAKE_FFMPEG_LOG) appendFileSync(process.env.FAKE_FFMPEG_LOG, `${JSON.stringify(args)}\n`);

if (args.includes("-version")) {
  console.log("ffmpeg version 9.9-fake Copyright (c) the tests");
  process.exit(0);
}
if (args.includes("-protocols")) {
  console.log("Supported file protocols:\nInput:\n  http\n  https\n  rtmp\n  rtsp\n  srt\n  udp\nOutput:\n  file\n  pipe");
  process.exit(0);
}

const input = args[args.indexOf("-i") + 1] ?? "";

// A short test read ("Probar" in the panel): -t is only used by it.
if (args.includes("-t")) {
  if (input.includes("bad")) {
    console.error("Connection refused");
    process.exit(1);
  }
  process.exit(0);
}

if (input.includes("fail")) {
  console.error("Server returned 404 Not Found");
  process.exit(1);
}

const playlist = args[args.length - 1];
const dir = dirname(playlist);
const pad = (n) => String(n).padStart(5, "0");
let n = 0;
const write = () => {
  // 0x47 is the MPEG-TS sync byte, what a real segment starts with.
  writeFileSync(join(dir, `seg_${pad(n)}.ts`), Buffer.concat([Buffer.from([0x47]), Buffer.alloc(187)]));
  const first = Math.max(0, n - 2);
  let text = `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:${first}\n`;
  for (let i = first; i <= n; i++) text += `#EXTINF:2.0,\nseg_${pad(i)}.ts\n`;
  writeFileSync(playlist, text);
  n++;
};
write();
setInterval(write, 300);
process.on("SIGTERM", () => process.exit(0));
if (process.env.FAKE_FFMPEG_EXIT_AFTER_MS) {
  // A source that drops after a while.
  setTimeout(() => {
    console.error("Connection reset by peer");
    process.exit(1);
  }, Number(process.env.FAKE_FFMPEG_EXIT_AFTER_MS));
}
