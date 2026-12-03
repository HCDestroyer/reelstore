import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The built panel is committed under server/public/admin so the installer needs no build step on the server.
// base "./" keeps asset URLs relative: the server mounts the panel at /admin/.
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "../server/public/admin",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 600,
  },
  // `npm run dev` talks to a server started with `cd server && npm start` on :8080.
  // The theme lives in ../design (shared by the player and the panel), so the dev server may read it.
  server: { fs: { allow: [".."] }, proxy: { "/api": "http://127.0.0.1:8080", "/media": "http://127.0.0.1:8080" } },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
