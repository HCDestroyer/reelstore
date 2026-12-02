# ReelStore

Digital-signage system. Two parts in one repository:

- `server/` — content server (Node 20+, one dependency: `ws`). Holds the media library, the carousels, serves a per-player
  **manifest**, serves the files (with HTTP Range), and tells connected players over WebSocket when something changed.
  Installed with a single command: `server/install.sh`.
- `app/` — the Android player (React 19 + Vite + Tailwind v4 + HeroUI v3, wrapped with Capacitor 7). It is configured with
  the server address, keeps its own copy of the content, and plays it full screen, in a loop, with configurable transitions.

The same `app/` build also runs in a desktop browser (useful for development and for the e2e test).

## Product rules (do not break these)

1. **The screen never waits for the network.** Playback uses only what is already stored on the device. Sync (manifest,
   downloads, deletes) runs beside it and never interrupts the item on screen. A device that boots offline plays the last
   stored content.
2. **Smooth playback.** Two layers: the item on screen and the next one, already loaded and hidden. A change is only the
   transition. Items whose file is not stored yet are skipped, never shown half-loaded.
3. **The server decides what plays**: which carousels are active, their order, per-item duration and transition, and the
   target orientation (`portrait` | `landscape` | `any`). The player asks for its own orientation (`?orientation=`).
   A player may override the transition type from its settings (`transitionMode`), nothing else.
4. **Updates are pushed, polling is the safety net.** WebSocket `update` means "fetch the manifest again"; it carries no
   content. A timer polls anyway, so a dead socket delays an update and never loses one. Reconnect forever with backoff.
5. **A content update never restarts the loop.** The current item finishes; what comes after it is recomputed
   (`indexAfter`, `relocate` in `app/src/core/playlist.ts`).
6. **Controls are optional and off by default.** The player is a clean screen. With "show controls" on, a tap shows
   previous / pause / next for a few seconds. Settings are reached by five taps in the top-right corner, then the PIN (if set).
7. **Do not trust the server blindly.** The manifest is validated (`core/manifest.ts`); downloads are checked by size and,
   when cheap, sha256; a file that fails is deleted and never played.
8. Media is addressed by sha256 on the device, so the same file is never stored or downloaded twice, and media no longer
   referenced by the manifest is deleted *after* the new content is in place.

## Design rules (carried over from the MediaMTX panel, adapted to a player)

**Stack and components**
- UI uses HeroUI v3 components only (`@heroui/react`, `@heroui/styles`) and `lucide-react` icons, with Tailwind v4 utilities.
  No other component library. Plain elements only where HeroUI has no equivalent (the video/image layers).
- State in zustand, one small store per concern (`store/settings.ts` persisted, `store/player.ts` in memory).
- One codebase for web and Android. Native code is limited to what the WebView cannot do (`core/native.ts`,
  `MainActivity.java`: keep-awake, immersive mode, orientation lock, Back button swallowed).

**Theme and colour**
- Colours come from HeroUI CSS variables (`var(--background)`, `--surface`, `--foreground`, `--muted`, `--border`,
  `--accent`, `--danger`). No hard-coded colours in components. Exception: the player surface itself is black.
- Light, dark and system themes; `index.html` applies the stored theme before first paint. The theme affects the settings
  UI only; the player is always black.

**Layout**
- The player screen is `fixed inset-0`, black, with no chrome: no header, sidebar or tabs. Media is `object-contain`.
- Settings are a normal responsive page: single column, `max-w-2xl`, cards per section, `px-4`, `lg:px-6`.
- Respect notches with `pt-safe` / `pb-safe`; use `100dvh`, never `100vh`. The viewport disables zoom; text selection and
  pull-to-refresh are off (inputs keep selection).
- Touch targets are HeroUI defaults or larger; controls on the player use `size="lg"` icon buttons.

**Typography and detail**
- Page title `text-2xl font-bold tracking-tight` with a `text-sm text-[var(--muted)]` subtitle. Section title `text-base font-semibold`.
- Numbers use `.tabular`. Addresses, tokens and errors use `font-mono text-xs` and `min-w-0 break-words` / `truncate`.
- Every field has a visible label and, when behaviour is not obvious, a one-line `text-xs text-[var(--muted)]` help text.
- Status uses `Chip` (success / danger / default) and `Alert`; empty or waiting states are full-screen centred text on the player.

**Code conventions**
- All code, identifiers, comments and commit messages are in English. The UI is in Spanish and **every string lives in
  `app/src/i18n/es.ts`** (`t`, `fmt`). Documentation for operators (README) is in Spanish.
- All network access goes through `app/src/core/http.ts` (and `core/socket.ts` for WebSocket), so a native transport can be
  swapped in without touching the rest.
- Pure logic (playlist, sync planning, manifest validation, backoff, URL handling) lives in `core/` as small functions with
  unit tests; React components stay thin.
- Initial bundle budget: under 250 KB gzip. The settings page is lazy-loaded.
- Server: no framework; `http` + `ws`. Validate every input (`server/src/model.js`), cap body sizes, constant-time token
  comparison, never write a partial file (temp + rename).

## Contract between server and player

- `GET /api/v1/manifest?orientation=portrait|landscape` → `{ version, orientation, carousels: [{ id, name, transition,
  items: [{ id, type: "video"|"image", url, sha256, size, durationMs?, transition? }] }] }`. `version` is a content hash.
- `GET /media/<id>.<ext>` — immutable, Range-capable, `ETag` = sha256.
- `WS /ws?orientation=…&token=…` → `{type:"hello"|"update", version}`. Only players whose manifest changed are told.
- Auth: players send the player token (`Authorization: Bearer …`, or `?token=` where headers are impossible: `<video src>`,
  WebSocket). `/api/admin/*` needs the admin token. Both are generated by the installer.
- Admin API: `PUT /api/admin/media?name=file.ext` (raw body), `GET|DELETE /api/admin/media[/id]`,
  `GET|POST /api/admin/carousels`, `GET|PUT|DELETE /api/admin/carousels/<id>`.
- Types are mirrored by hand in `server/src/model.js` and `app/src/core/types.ts`; change both together.

## Commands

```bash
# server
cd server && npm install && npm test && npm start     # needs REELSTORE_ADMIN_TOKEN / REELSTORE_TOKEN (optional)
# app
cd app && npm install
npm run dev            # http://localhost:5173
npm run typecheck && npm test && npm run build
npm run e2e            # real server + ffmpeg media + Chromium; needs `npm run build`, Playwright and ffmpeg
npm run android:debug  # needs JDK 17+ and the Android SDK (platform 35); CI does it too
```

## Testing expectations

- Server: `node --test` against a real listening server (uploads, Range, auth, WebSocket).
- App: vitest for `core/`; `app/e2e/smoke.e2e.cjs` drives the real thing (download → local playback → live update →
  offline reboot → controls → hidden settings gesture).
- Not verified here: the APK on a device, and `server/install.sh` under systemd (it was run without systemd).
  Say so when reporting; do not claim them.
