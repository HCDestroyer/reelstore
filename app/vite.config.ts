import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// base "./" keeps asset URLs relative so the same build works from a static
// web server, from a sub-path and from the Capacitor WebView.
export default defineConfig({
  base: "./",
  // The theme lives in ../design (shared by the player and the panel).
  server: { fs: { allow: [".."] } },
  plugins: [react(), tailwindcss()],
  build: {
    // Android 7 WebViews are Chrome 74: syntax is lowered to what they run (optional chaining, ??, class fields...).
    target: ["chrome74"],
    sourcemap: false,
    chunkSizeWarningLimit: 400,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
