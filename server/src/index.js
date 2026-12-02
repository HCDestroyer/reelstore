import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? "0.0.0.0";

const app = await createApp({
  dataDir: process.env.DATA_DIR ?? "./data",
  playerToken: process.env.REELSTORE_TOKEN ?? "",
  adminToken: process.env.REELSTORE_ADMIN_TOKEN ?? "",
  adminUser: process.env.REELSTORE_ADMIN_USER || "admin",
  adminPassword: process.env.REELSTORE_ADMIN_PASSWORD ?? "",
  trustProxy: ["1", "true", "yes"].includes((process.env.REELSTORE_TRUST_PROXY ?? "").toLowerCase()),
  ffmpegPath: process.env.FFMPEG_PATH || "ffmpeg",
  priorityCheckSeconds: process.env.PRIORITY_CHECK_SECONDS ? Number(process.env.PRIORITY_CHECK_SECONDS) : undefined,
  liveMaxStreams: process.env.LIVE_MAX_STREAMS ? Number(process.env.LIVE_MAX_STREAMS) : undefined,
  liveIdleSeconds: process.env.LIVE_IDLE_SECONDS ? Number(process.env.LIVE_IDLE_SECONDS) : undefined,
  maxUploadBytes: process.env.MAX_UPLOAD_MB ? Number(process.env.MAX_UPLOAD_MB) * 1024 * 1024 : undefined,
});
const address = await app.listen(port, host);
console.log(`ReelStore server listening on ${address.address}:${address.port}`);
if (!process.env.REELSTORE_ADMIN_TOKEN) {
  console.log(`REELSTORE_ADMIN_TOKEN not set; this run uses: ${app.adminToken}`);
}
if (app.bootstrapped) {
  console.log(`First start: created the administrator "${app.adminUser}"${process.env.REELSTORE_ADMIN_PASSWORD ? "" : ` with password ${app.adminPassword}`}.`);
  console.log("Change the password in the panel (Mi cuenta); this setting is not read again.");
}
console.log(`Admin panel: http://localhost:${address.port}/admin/`);
if (!process.env.REELSTORE_TOKEN) console.log("REELSTORE_TOKEN not set: players can read content without a token.");

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => app.close().then(() => process.exit(0)));
}
