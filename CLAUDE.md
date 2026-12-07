# ReelStore

Digital-signage system. Four parts in one repository:

- `server/` — content server (Node 20+, one dependency: `ws`). Holds the media library, the carousels, serves a per-player
  **manifest**, serves the files (with HTTP Range), and tells connected players over WebSocket when something changed.
  Installed with a single command: `server/install.sh`. It also serves the admin panel at `/admin/`.
- `admin/` — the web admin panel (React 19 + Vite + Tailwind v4 + HeroUI v3): login, dashboard, media library with
  uploads, carousel editor. **It builds into `server/public/admin/`, which is committed** so the installer needs no build
  step on the server. After changing anything in `admin/`, run `npm run build` there and commit the result (CI fails if stale).
- `native/` — the **native Android player** (Kotlin, Media3 ExoPlayer, OkHttp, AndroidX Preference; no WebView). Same server contract
  and behaviour as `app/`; see "Native player" below.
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
  `MainActivity.java`: keep-awake, immersive mode, show over the lock screen, orientation lock, Back button swallowed;
  `KioskPlugin.java` + `BootReceiver.java` + `core/kiosk.ts`: start on boot and the "display over other apps" permission).
  The autostart choice is stored natively (SharedPreferences) because the boot receiver runs before any WebView exists. Android
  10+ blocks background activity starts unless the app holds `SYSTEM_ALERT_WINDOW`; the settings screen shows and requests it.
  The Java is only compiled by CI (no Android SDK in the dev container) and has not been run on a device: say so.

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

## Users, groups and permissions (server)

- **Users live in `db.json`** (`users`: id, username, name, role `admin|user`, `passHash` scrypt, `pwv`, disabled). The first
  start creates the first administrator from `REELSTORE_ADMIN_USER/PASSWORD`; after that the database wins and that setting is
  ignored (`createApp` in `server/src/app.js`). Data from before users existed is adopted by that administrator (`Db.migrate`).
- **Sessions** are stateless signed tokens carrying the user id and `pwv` (`server/src/auth.js`). Changing a password bumps `pwv`
  and so ends every session of that user; the change endpoint returns a fresh session for the caller. Disabling or deleting a
  user ends theirs too. Failed logins are throttled per address (5 free tries, then 1 s doubling to 60 s → 429 + `Retry-After`);
  a missing user still costs a hash (`dummyHash`), so timing does not reveal user names.
- **The static admin token** (`REELSTORE_ADMIN_TOKEN`, for scripts and the `reelstore-admin` CLI) acts as the first active
  administrator (`actorFromToken`). It has no password to change.
- **Ownership and sharing**: media, carousels (playlists), tokens and categories have an `ownerId`; media and carousels also have
  `groupIds` (shared with those groups). All the rules are in `server/src/access.js`: `canSee` (owner, group member, admin),
  `canManage` (owner or admin: delete, rename, move, change sharing), `canViewMedia` (also files inside a playlist you can see).
  Every list endpoint filters with `canSee`; never return a resource without checking. A new endpoint needs a test in
  `server/test/users.test.js` that a second user cannot see or touch it.
- Members of a shared playlist may edit its items but not its sharing nor delete it. A playlist may only use media the editor
  can see **or that were already in it**, so editing never breaks a playlist that contains the owner's private files, and a
  copy (`/duplicate`) keeps only what the copier can see. Un-sharing, group changes and role changes call `pruneTokens()`, so a
  screen token never keeps a playlist its owner can no longer see. Deleting a user passes everything they owned to the
  administrator who deletes them. There is always at least one active administrator.
- `GET /api/admin/status` is filtered per user (counts, connected screens); only administrators get `playerToken`.
- Categories belong to a person; sharing a file shows its owner's category name only to the owner.
- Lost passwords: `reelstore passwd <user>` (`server/src/cli.js` through the `reelstore` command) talks to the running server
  with the admin token. Never edit `db.json` while the server runs: it holds the state in memory and would overwrite it.

## The `reelstore` command (server management)

- `server/bin/reelstore` is a bash script the installer puts in `/usr/local/bin` (and a thin `reelstore-admin` alias). It does
  status, start/stop/restart, logs, doctor, check-update, **upgrade/rollback, backup/restore, config, token rotate**, and
  delegates users/passwd/status counters to `src/cli.js`. User-facing text is Spanish; installer text is English (existing).
- The installer writes `/opt/reelstore/VERSION` (ref, commit, installedAt, app) and `/etc/reelstore/install.conf` (repo, ref, node,
  paths). `upgrade` follows the installed ref, so keep these two files' formats in step with the script (`version_field` reads
  `"field": "value"` one per line). Local checkouts install as ref `local`.
- **Upgrade must stay safe**: pre-upgrade backup (`/var/backups/reelstore`) → copy the code to `/opt/reelstore.prev` → run the
  new ref's installer with `REELSTORE_QUIET=1` → wait for `/health` → on any failure `revert_upgrade` restores code and
  `db.json`. The script file itself is replaced during an upgrade, so the installer moves a new file over it (never overwrites
  in place) and `main` ends with `exit`. `REELSTORE_INSTALLER_URL` can point at another installer (tests use `file://`).
- `restore` only accepts archives whose entries are `data/...` and `config/...` without `..`; it makes a safety backup first and
  keeps the current config unless `--config`. Never use `die` inside a function that is called from `doctor` without a subshell.
- The panel (Resumen, administrators only) shows the installed version from `GET /api/admin/status` (`version`); updating is only
  done on the server, never from the panel (the service runs unprivileged and must not be able to replace itself).

## Admin panel rules

- "Playlist" is the word people see; the server and the code say carousel. Keep the UI strings in `admin/src/i18n/es.ts`.
- Navigation: grouped sidebar (General, Contenido, Pantallas, Equipo), account/theme/logout at the bottom; on a phone four tabs
  plus **Más** (a drawer with the rest). Admin-only pages (`Usuarios`) are hidden for users, and their address falls back to the
  overview. The role comes from `/api/admin/me` (the server is the authority; the UI only hides things).
- A 401 from any call signs the user out; expired stored sessions never reach the network. Destructive actions (delete media,
  playlist, token, group, user, category) always ask first and say what else changes.
- **Overlays and Back** (`hooks/useBackToClose.ts`): every menu, sheet and dialog adds one history entry while open, and the phone's Back closes it (only the top
  one) instead of leaving the page; closing it any other way takes the entry out again. Links in the phone menu use `location.replace`. New overlays call the hook
  (`ResponsiveOverlay` already does; an `AlertDialog` needs the one line after its `useOverlayState`). Bottom sheets stay above the keyboard (`hooks/useKeyboardInset.ts`:
  `--rs-kb`, `--rs-vvh`, and the typed field is scrolled to the middle) - only seen with Chromium here, not with a real keyboard. `PageHeader` keeps the title >= 14 rem so
  buttons wrap below it (tested at 390 px).
- The session token is also the credential for previews: `<img>`/`<video>` cannot send headers, so `/media/*` accepts it in
  `?token=` (and only serves what that user may see).
- Uploads send the raw file with `PUT /api/admin/media?name=[&category=]` (XHR for progress), one at a time.
- Library: pure filtering/sorting/counting lives in `admin/src/library.ts` (tested); bulk actions only touch files the person
  can manage and say how many were skipped. Playlist preview (`PlaylistPreview.tsx`) plays inside the panel, in a frame shaped
  like the target screen.
- The same design rules as the player's settings apply: HeroUI only, CSS variables, responsive, all network in
  `admin/src/api.ts`, pure logic in `admin/src/*.ts` with tests.

## Behind a reverse proxy

- `REELSTORE_TRUST_PROXY=1` (option `trustProxy`) makes `clientAddress()` in `server/src/app.js` use the **last** `X-Forwarded-For`
  entry (the one the single trusted proxy appended; earlier ones are client-forged). It feeds the login throttle and the
  player addresses in `/api/admin/status`. Off by default: with it off the header is ignored, so nobody can dodge the throttle.
  Never enable it if clients can reach the port directly. Proxies need Websockets on and `client_max_body_size 0` (uploads).

## HeroUI v3 pitfalls found by testing (keep these)

- `Switch` only renders its `<input role="switch">` inside `Switch.Content` (the `<label>`). Put the knob **inside** it:
  `<Switch.Content><Switch.Control><Switch.Thumb/></Switch.Control>Label</Switch.Content>`. With the knob outside, tapping the
  knob does nothing (only the text toggles) and a switch without `Content` is invisible to keyboards and screen readers.
  This bit us on the Android settings screen: always test a switch by clicking the knob itself.
- `Checkbox` is the same: put `Checkbox.Control` **inside** `Checkbox.Content`, and drive groups with `CheckboxGroup`.
- Do not leave `isInvalid` set on fields of a `<form>`: native validation then silently blocks the next submit. Clear the error
  as soon as the user edits a field.
- Toasts go at `top end` so they never cover the bottom tabs on a phone.

## Live streams

- A **stream** (`db.streams`: name, url, `mode` auto|direct|server, `transcode`, owner, `groupIds`) is a playlist item: items are
  `{ mediaId }` **or** `{ streamId }`, never both (`parseCarousel` in `server/src/model.js`). Same sharing rules as media
  (`canSee`, `canViewStream`); **only administrators create or edit streams** (the server opens the addresses it is given).
- **`via`** (`viaOf`): HLS and plain http(s) video are `direct` (the screen opens the source); RTMP, SRT, RTSP and UDP are always
  `server` (`server/src/live.js` converts them to HLS with ffmpeg); `mode: "server"` can force it for HLS too. Screens get
  `/live/<id>/index.m3u8` for `server` streams and never learn the source address or its password.
- **Address safety is the point of `parseStream`**: only the schemes in `STREAM_SCHEMES` and a host are accepted, no whitespace or
  control characters, and ffmpeg is always started with an argument array (never a shell) and `-protocol_whitelist` listing no
  `file`/`concat`/`pipe`/`subfile`/`data`. Tests: `live.test.js` ("addresses ffmpeg could abuse" and the whitelist test) fail if you
  weaken either; mutate them to check after touching this code. Whoever can use but not manage a stream sees its URL with the
  credentials masked (`maskUrl`), and the panel's list masks them for everyone (the editor shows them complete).
- **Gateway lifecycle** (`createLive`): the first playlist request starts ffmpeg and waits for the first segment (502 + `Retry-After`
  with ffmpeg's reason if it never comes); every request touches it; it stops after `liveIdleSeconds` without requests and its
  work folder (`<data>/live/<id>`) is removed (also emptied at start); a dead process is restarted by the next request; editing
  the address restarts it; deleting the stream stops it. `liveMaxStreams` caps concurrent conversions (503). `/live/*` goes
  through `playerAccess` + `streamAllowed`: a screen token can only watch streams in playlists it is allowed.
- A `?token=` on the playlist request is copied onto every segment line (a `<video>`/hls.js cannot add headers to segment requests).
- **Compatibility**: the manifest only includes stream items when the screen sends `caps=stream` (`capsOf`); older apps would reject
  an unknown item type and lose all content. The app's `manifestQuery` always sends it. Keep this gate for any future item type.
- **Player** (`app/src/player`): streams are not downloaded (`wantedItems` is files only; `buildPlaylist` treats streams as always
  ready; `contentKey` replaces sha256 where identity matters). `hls.ts` loads hls.js **lazily** (initial bundle must stay under
  the budget) and falls back to native HLS; a stream is opened while it waits hidden and jumps to the live edge when it appears;
  it fails after a start timeout (15 s) or a 12 s stall, and `Player.advance` skips a stream that is not ready (8 s) and leaves it
  out for 60 s (`DEAD_STREAM_MS`) so one dead camera does not delay every cycle. A lone dead stream ends in the screensaver.
- **Panel**: `StreamsPage`/`StreamEditor` (test, preview, sharing), `StreamPicker` + tabs in the playlist editor, `LiveVideo`
  (hls.js, lazy) for previews; direct streams need their own list entry to be previewed inside a playlist.
- ffmpeg is optional: without it only direct HLS works and the panel says so (`GET /api/admin/streams/capabilities`).
  `reelstore install-ffmpeg`, `doctor` and `config` (`FFMPEG_PATH`, `LIVE_MAX_STREAMS`, `LIVE_IDLE_SECONDS`) cover it. Server tests use
  `test/fake-ffmpeg.mjs` for determinism and `live.real.test.js` (skipped without ffmpeg) for real RTMP/SRT/HLS sources.

## Logo and brand assets

- One source: the shapes in `design/brand/build.py` (an "R" made of a ribbon: film strip, a screen with a play button, a magenta leg; redrawn from the approved concept).
  `python3 design/brand/build.py` (needs `pip install fonttools`, Playwright, Inter) writes `design/brand/*.svg` (symbol, small symbol without film perforations,
  mono, horizontal light/dark with the name as outlines), the launcher icons of `native/` **and** `app/android/` (foreground 108 dp with the symbol inside the 66 dp safe circle,
  legacy square and round tiles on `#F4F3FB`), the Android TV banner, the native screensaver bitmap, the panel favicon, `ic_launcher_monochrome.xml` (themed icons) and
  `design/brand/preview.png`. Generated files are committed; never edit them by hand, change the script and rerun.
- Below 40 px use the small symbol (the perforations become specks). Panel: `components/Brand.tsx` (sidebar, phone header, login), `admin/public/*.svg`.
- Not done: the WebView player's screensaver (`app/src/player/Screensaver.tsx`) still uses an icon, and nothing was seen on a real launcher.

## Linking a screen with a code

- `server/src/pairing.js`: a screen with only the server address asks `POST /api/v1/pair` (no credentials; `{ name }`) and gets `{ id, secret, code, expiresAt }`,
  shows the 6-digit code and polls `GET /api/v1/pair/<id>` with `Authorization: Bearer <secret>` -> `pending | linked {token} | expired`. A panel user
  calls `GET /api/admin/pairing/<code>` (which screen is it?) and `POST /api/admin/pairing { code, name?, carouselIds }`, which makes a normal device
  token owned by that user and hands it to the screen **once**. The code alone gives a screen nothing; only the secret collects the token.
- Safety: codes live 10 min, at most 50 pending (5 per address), wrong codes are throttled per panel user (8 misses -> 429 for 60 s, even with a right
  code). Tests: `server/test/pairing.test.js` (secret, session needed, throttle, caps, expiry); mutate `sameSecret` in `status()` to check it has teeth.
- Panel: `TokenEditor` with `link` (Pantallas -> "Vincular pantalla"), pure helpers in `admin/src/pairing.ts`. Native: `core/Pairing.kt` (+ `PairingTest`),
  `ui/rs/PairDialog.kt` (code shown large, retries by itself, new code when it expires), Conexión has the button above the token field; on success only
  address and token are applied (other drafts stay drafts). The WebView app (`app/`) does not have it yet.

## Priority stream

- A stream can be a **priority** (`stream.priority`: `enabled`, `mode` live|always, `interrupt` now|after-item, `rank` 1-9, `target`
  all|tokens, `tokenIds`; `parsePriority` in `server/src/model.js`, rules in `server/src/priority.js`). It is **not** a playlist
  item: the manifest carries it as `priority` (`null` = none) and the app replaces its playlist by it while it is there
  (`app/src/core/priority.ts`, `effectivePlaylist`). `parseStream` leaves the priority alone when the body has none.
- **Compatibility gate**: `priority` is only in the manifest (and only in its version hash) when `caps` has both `stream` and
  `priority`; the app asks for it only when its setting `acceptPriority` is on. Older apps see exactly the manifest and version
  they always had. Keep this gate for anything new that changes what a screen shows.
- `pickPriority`: applies to the token (`target all`, or its id in `tokenIds`; the shared token only for `all`), `always` or
  currently live, highest `rank`, then oldest. `streamAllowed` lets a screen watch a priority stream that applies to it even when
  it is in none of its playlists; deleting a token strips it from every `tokenIds` (`Db.removeToken`).
- **Live detection** (`priority-watch.js`): only streams with `mode: "live"` are probed (`probe.js`: HLS/http fetched, the rest read
  by ffmpeg), only while screens are connected or asked in the last 90 s, every `PRIORITY_CHECK_SECONDS` (15). One good check =
  live, `priorityFailuresToDrop` (2) bad in a row = not live, so a hiccup does not flip every screen. A source ffmpeg is already
  converting is live without a second connection (many sources accept one reader). A flip calls `broadcast()`, so screens are pushed.
- **Player**: `takeoverChange` decides the immediate change-over (`switchEpoch` in `App.tsx` -> `Player`): `now` and every end are
  immediate; `after-item` only changes the playlist, so the current item finishes (`indexAfter`). A priority that does not become
  ready in 8 s or stalls reports `onPriorityFailed` -> blocked for 60 s (`priorityBlockedUntil`), never a frozen screen. The
  persisted manifest is stored without its priority: an offline boot plays normal content.
- No schedule windows by design (possible extension). Tests: `server/test/priority.test.js`, `app/src/core/priority.test.ts`,
  `admin/src/priority.test.ts`, the priority steps of `app/e2e/live.e2e.cjs` and `admin/e2e/panel.e2e.cjs`.

## Overlays (browser-source graphics for OBS, Camerafi Live, Prism Live, Switcher Studio...)

- **What it is**: an *overlay* is a web page with a transparent background that a streaming app loads as a browser source, controlled live from the panel or from a
  phone. It does **not** touch the players (`app/`, `native/`, `desktop/`) and has no `caps` gate: the manifest is untouched. Branch `claude/overlays`.
- **Two secret links per overlay** (the apps cannot log in, so the link is the credential): output `/o/<outKey>` (`ou_...`, read only) and control `/c/<ctlKey>` (`oc_...`,
  may send commands, no account). Compared in constant time (`sameSecret`), regenerable (`POST /api/admin/overlays/<id>/regenerate`, which also closes the sockets of the old
  link); only whoever *manages* an overlay sees the keys (a member of a shared overlay can operate and edit it, not hand it out). The output data never contains a key or an owner.
- **Model** (`server/src/overlay-model.js`, validated like everything else): `overlay { name, canvas, layers[], scenes[] }`; `layer { id, name, format, zones[], slides[], timing, transition }`;
  a *zone* is a rectangle in percent of the canvas (roles `box|image|video|text|window`); a *slide* gives the content of each zone and its duration (0 = until hidden, only on the
  last slide of a manual layer); `timing.mode` = `always` (fixed, or slides in turns) | `cycle` (each slide, then a gap) | `recurring` (W s every P, one slide per period, after a delay)
  | `manual` (only when shown). The 7 formats of the sales catalogue (recurring logo, bottom banner, L frame, spot, segment sponsor, sponsor break, thanks) + `custom` are starting points
  (`defaultLayer`, `GET /api/admin/overlays/formats`); the **L frame's `window` zone is not drawn**: it is where the programme goes, and the editor shows its pixel size because an
  overlay cannot shrink the video underneath (the streaming app scales it). *Sponsors* (`/api/admin/sponsors`: name, logos, colour) are what the `image` zones point at.
- **The rules** (`server/src/overlay-core.cjs`, ONE file for the server and for the pages: ES2015, no `?.`/`??`/object spread/modules, for the old browsers inside phone apps):
  `layerView` (what is on screen at a time), `nextChange`, `timeline`, and `applyCommand` (toggle, show, hide, next, reset, scene, text). The **server's clock is the authority**: each layer's
  live state holds an `epoch` (and `triggeredAt` for "show now"), every page *computes* what to show from it, so several outputs agree, a reconnecting one resumes in place and a page
  without network keeps its cycle. The tests compare `timeline` against a naive reference (the first version of `cycle` was wrong and only a hand-written oracle caught it: keep it).
- **Bad connections** (control page): every command carries a `cid`; the server remembers the last 64 per overlay and answers a repeat without applying it (also while the first is still saving), so the page can resend freely:
  WebSocket first, plain HTTP after 4 s without an ack, then growing pauses for up to 45 s, flushed when the socket or the network returns; throttled (429) commands wait 2 s and go again. A silent socket is
  probed with `sync` and dropped after 35 s; a revoked link (1008/404) stops everything. The page shows *En vivo* / *Conexión lenta* / *Reconectando…* and counts changes waiting. `hide` on a scheduled
  layer switches it off (otherwise it did nothing). `?fast=1` divides the watchdog times by 10 (tests only). `server/e2e/control-network.e2e.cjs` cuts, slows and mutes the network in Chromium.
- **Trigger links**: `GET|POST /c/<ctlKey>/do/layer/<id|name>/<show|hide|toggle|next|reset|text>[?text=&zone=&slide=&cid=]` and `/do/scene/<id|name>` fire one command (Stream Deck, Companion, phone shortcuts); `overlays.trigger()` builds the command,
  `command()` runs it (same throttle: 429, same `cid` dedupe), never cached, control link only (the output link and HEAD/PUT find nothing). A name is accepted when unique (ignoring case), else the id. Panel: *Disparadores* in Enlaces (`triggerLinks` in `admin/src/overlays.ts`).
- **Repeat** (`timing.repeat`: `once` | `loop`; left out = what the mode always did: a manual layer plays its slides once per Show, the others repeat): a manual layer set to `loop` goes round its slides until it is hidden
  (`loopedView` in `overlay-core.cjs`; a last slide of 0 s stays); an automatic layer set to `once` has a single pass counted from when it was switched on or restarted (`passEnd`; with a calendar, from its first opening; Show now ignores it, and
  `nextChange` has nothing after the pass). A **video zone** has `loop` (repeat inside its element) and, when it is not looping, the page hides the `<video>` once it has ended so the screen is never a black frame (`output.js`). The editor has
  *Repetición*, *Repetir el video* and *Usar la duración del video* (reads the file's metadata: the element lasts exactly as the video). Tests: `test/overlay-repeat.test.js` (written-out sequences, mutate `loopedView` or the `passEnd` cap to see them fail) and the spot checks of `server/e2e/overlay.e2e.cjs` with a real clip.
- **Calendar schedule**: `layer.schedule { from, to, days[], daily { start, end }, utcOffsetMin }` (null = always allowed; `parseSchedule` in `overlay-model.js`) limits when an automatic layer (always / cycle / recurring) may appear; `inSchedule`,
  `nextScheduleFlip` and the cut in `scheduleChangeAfter` live in `overlay-core.cjs`, so the pages, the timeline, the report and the control chip (*Fuera de horario · abre 20:00*) share them. **A person's `show` and manual layers ignore it.**
  Overnight windows (start > end) belong to the day they start; the clock is the server's shifted by a FIXED offset (no daylight saving, said in the editor). `test/overlay-schedule.test.js` compares against the platform's calendar (mutate the overnight
  branch or the `daily.end` candidate to see it fail). Panel: *Calendario* in the layer editor (`ScheduleForm`, helpers and summary in `admin/src/overlays.ts`).
- **Broadcast report**: every command and every output page connecting or leaving appends one line to `<data>/overlay-history/<id>.jsonl` (`overlay-history.js`: serialised appends, cut to its newest half past 20 000 lines, removed with the overlay,
  not written while the server is stopping: the next start closes the open stretch). `overlay-report.js` replays it with the same `overlay-core` rules: time on screen and showings per layer and per sponsor (the sponsor of the slide on screen,
  union of overlapping windows), **only while an output was connected**. `GET /api/admin/overlays/<id>/report?from=&to=[&format=csv]` (anyone who can see the overlay; max 90 days (counted in 30-minute pieces: `core.timeline` gives up after a few thousand steps); CSV neutralises `=+-@` names). Limit: layers are taken as defined now.
  Panel: *Informe* in the card. Tests: `test/overlay-report.test.js` (compared with looking at the screen every 25 ms) and the API tests in `overlays.test.js`.
- **The designer is a page, with a preview**: `#/overlays/edit/<id|new>` (`OverlayEditor.tsx`, rendered by `OverlaysPage`; it opens in a new window by its address; a Back button, the sidebar and reloading ask before losing unsaved changes).
  Two columns on a wide screen: the design (formats chosen as small drawings, layers, zones, calendar, scenes) and a sticky **preview** (`OverlayPreview.tsx`). The preview is the real output page in **preview mode**
  (`/o/assets/preview.html?preview=1` = `output.html`; `output.js` skips the network and takes `postMessage` from the embedding page only: `rs-draft` with the unsaved design from `previewDraft`, `rs-cmd` with the same commands as
  the control page, `rs-speed` x1..x120, `rs-restart`; it answers `rs-state` with what is on air). It runs `OverlayCore` on a simulated clock, so what is seen is what the output will do; media addresses use the panel's session token.
  Tests: `previewDraft`/`previewStatus` in `admin/src/overlays.test.ts`, the preview-mode checks in `server/e2e/overlay.e2e.cjs`, the designer checks in `admin/e2e/overlays.e2e.cjs`.
- **Customising the control** (`pad` command, `layer.pad` / `scene.pad` = `{ label, color, hidden }`, `overlay.controlOrder = { layers, scenes }`; `applyPad` in `overlay-core.cjs`, `parsePad` in the model): rename, recolour (8 fixed colours, `PAD_COLORS`), reorder and
  hide the buttons, from the sheet of each button in the control page (link or panel). **Only looks**: the command cannot change behaviour, and the link still cannot create or edit layers, see the library or change who sees what (that is the panel,
  with a session). The order of the buttons is not the stacking order of `layers`. A hidden button is one tap away (*Mostrar botones ocultos*). The sheet also lists a layer's **elements by name** (sponsor, file or text; `slideLabel` in `overlays.js`):
  tapping one is `show` with that `slide`. Tests: `test/overlay-pads.test.js`, the API tests in `overlays.test.js`, section 10c of `control-network.e2e.cjs`. A wrapper with `opacity` traps its sheet under the backdrop: dim the button, not the wrapper.
- **Control in the panel**: *Controlar* is a page (`#/overlays/control/<id>`, `OverlayControlPage.tsx`) that frames the real control link (`/c/<ctlKey>`): one control, not two; whoever cannot see the link (a member of a shared overlay) still gets the old dialog.
  The control page's theme is **light by default** with a header button (Claro / Oscuro / Automático = follow the phone), remembered in `localStorage` (`rs-control-theme`) and applied by `/o/assets/theme.js` before painting
  (the pages' CSP forbids inline scripts: an inline one was blocked once; `control-network.e2e.cjs` now fails on console errors). `tokens.css` is light unless `data-theme="dark"` or, with no choice (`auto`), the phone asks.
- **The designer stays readable when it grows** (`Fold.tsx` = HeroUI `Disclosure` as a card: title, a one-line summary that is still readable when closed, actions beside the trigger): each layer is a card that holds its own editor (one open at a time), inside it
  *Zonas*, *Cuándo aparece*, *Calendario* (closed), *Elementos* (each element its own card, one open at a time, the new one opens; closed it says its time and what it shows: `slideSummary`/`slidesSummary`) and *Cómo entra y sale* (closed); scenes too.
  Closed content stays mounted (tests use `.first()`), and in Playwright `getByLabel` also matches a card's panel (it is `aria-labelledby` its trigger): use `getByRole("textbox", { name })`.
  **Times are typed like people say them** (`DurationField.tsx`, `parseDuration`/`spokenDuration` in `admin/src/overlays.ts`): 90, 1:30, 2 min, 1 h 30 min, 1,5 min; it says "Entendido: 1 min 30 s" while typing, refuses what it does not understand with examples, brings a value inside its limits and says so, and tidies the text on leaving.
  Playlists (`CarouselEditor`) still use seconds.
- **No border inside a border (tabs)**: only the layer cards (`Fold`) and the scenes have a frame. Inside an open layer the sections are **tabs** (HeroUI `Tabs`: *Zonas · Cuándo · Calendario · Elementos · Animación*, with a count or a dot as badge; all panels stay mounted with `shouldForceMount` and the inactive ones are `data-[inert]:hidden`, so a test must click the tab first) and each element is a `Fold flat` row (a thin separator, a soft background when open, no box). The zone form is a soft background, not a bordered card.
- **The control looks like part of the app**: the panel frames the same control link with `?embed=1&theme=<panel theme>` (`theme.js` sets `data-embed` and the theme before painting; `control.html` has `html[data-embed]` rules: no title, no theme button, no help, full width). Title and buttons are the panel's `PageHeader`; the frame has no border and fills the screen. The standalone link keeps its own header and light-by-default theme.
- **Compatibility check** (`/o/assets/check.html`) also draws a PNG and a WebM VP9 file with a see-through half (`alpha-test.png`, `alpha-test.webm`) on a canvas and reports whether the transparency survives in that engine. Reported by a user: Camerafi Live showed a video with a black background (it did not keep the alpha) and no logo; the fix if the check says "no" would be a packed-alpha H.264 video (colour and matte side by side, drawn on a canvas) - not done, not verified in Camerafi.
- **Reports from real apps** (not reproducible here, so none of this is verified in the apps): *Camerafi Live* opens a `<video>` in its own native player window on top of the page (black when it ends, never transparent), so no video can be an overlay there.
  Two answers: when a non-looping video ends, `output.js` takes the element out of the page (and the next show draws it again), and a video can be turned into an **animated picture** (`POST /api/admin/media/<id>/animation { fps?, maxWidth?, loop? }`,
  `animate` in `media-convert.js`, button *Crear animación* in the media detail): a NEW library image (`animated: true`, `animatedFrom`, `processing: "converting"` while ffmpeg works, one at a time) as a **lossless** animated WebP (this ffmpeg's lossy WebP drops the alpha;
  a VP9 source is decoded with `libvpx-vp9`, ffmpeg's own VP9 decoder drops the alpha too), no sound, at most 120 s and 80 MB (long videos are too heavy as a picture: for those Camerafi has no answer). The output view marks its content `animated` and the page restarts such a picture
  from its first frame each time the layer is shown (`restartAnimations`). Tests: `media-convert.test.js` (arguments, a real clip) and the animated-picture checks of `server/e2e/overlay.e2e.cjs` (alpha of a screenshot in Chromium).
  **Starting freeze** (PRISM, iPhone): an MP4/MOV with its index (`moov`) after the picture data makes a phone download the whole file before the first frame. `moovIsLast`/`faststart` in `media-convert.js` rewrite such a web-safe file with a stream copy (`-movflags +faststart`, same name and codec, `processing: "converting"` meanwhile, `faststart: true` after); the page no longer seeks a video that is already at the start. A hidden "warm-up" play was considered and left out: unmuting afterwards may be refused by the engine and could break the sound that works.
  **Canvas mode** (zone `canvas`, toggle *Dibujar el video en la página*; `drawOnCanvas` in `output.js`): the `<video>` becomes a 1 px, almost invisible element that only plays (it keeps the sound) and its pictures are drawn on a `<canvas>` the size of the zone, so an app that takes a visible video out into a player window of its own (Camerafi) has nothing to take. It is an attempt, **not verified in Camerafi**; no transparency. Also every video gets `disablepictureinpicture`, `disableremoteplayback` and `controlslist="nofullscreen ..."`. The e2e reads the canvas pixels (not a screenshot: a flat colour screenshot is an indexed PNG the small reader of that file does not decode).
  **Camerafi Live result (user test)**: on Android a plain video plays normally; on iPhone it opens the native player window, and canvas mode does NOT help there (the window still opens and the page's own video never plays, so the canvas stays empty). Most likely cause: the iOS app's WKWebView does not allow inline media playback, so any `<video>` that plays goes to the native player; nothing in the page can change that. What can work on iPhone: pictures (an animated WebP) and, for the sound, a separate `<audio>` element (idea, not built). Canvas mode stays as an opt-in and is useless on that app.
  **Close the app's player window** (zone `closePlayer`, toggle *Cerrar la ventana del reproductor al terminar*; `closeNativePlayer` in `output.js`): the user reports that on iPhone the video DOES reach the broadcast but its native window has to be closed by the operator. When such a video ends or is hidden and it says it is in native full screen (`webkitDisplayingFullscreen` / `webkitPresentationMode`), the page calls WebKit's exit functions and, if it is still there 400 ms later, **reloads itself** (the output has no state of its own, so it comes back where it was; never in the panel's preview). The teardown of the video waits for that answer. Not verified on a device: the e2e stubs the full-screen flag.
  **Late sound** (zone `audioDelayMs` 0-5000, field *Retraso del audio (ms)*, only with *Con sonido*; `delayedAudio`/`scheduleAudio` in `output.js`): the user's Camerafi (iPhone, canvas mode) showed the picture about 2 s BEHIND the sound (the app captures the page late). With a delay the `<video>` stays muted and a separate `<audio>` (same file) starts that many ms after the picture and again each time a looping video starts over; an `<audio>` opens no player window. It only fixes a picture that is late; it is a guess that the app lets an `<audio>` play by itself and **not verified in the app**.
  **Stutter in canvas mode** (user: with the delayed audio working, the picture is slow or freezes for seconds on the iPhone): the canvas is now light (a new frame only when the video has one, at most ~25 a second, never wider than 960 px, no device-pixel scaling) and the delayed `<audio>` is not loaded until 1.5 s before it starts (it is the same file the picture is downloading; two downloads at once may be what stalls). Not verified on a device; the way to tell is to compare with delay 0.
  **Per link, not per layer** (user: PRISM plays the video fine, only Camerafi iPhone needs the tricks): the output link can carry `?para=camerafi` (video zones drawn on a canvas + the player window closed) and the explicit switches `?canvas=1|0`, `?cerrar=1|0`, `?sonido=1|0` and `?audio=<ms 0-5000>`, which win over the zone's own settings (`forLink`/`videoOptions` in `output.js`); a zone's toggles stay as the default for every link. Panel: *Enlaces* has "Para qué app es este enlace" (normal | Camerafi Live en iPhone, with the audio delay) and builds the link (`LinkOptions.target/audioDelayMs`). Camerafi iPhone takes its sound from the phone's **microphone** (the user confirmed: through the speaker), not from the overlay, so the picture and that sound are never in step without the delay and the quality is the microphone's.
  **Light copy** (`POST /api/admin/media/<id>/light`, `makeLight`/`lightArgs` in `media-convert.js`, button *Crear versión ligera para teléfono*): PRISM (iPhone) plays the video fine on the phone but the broadcast looks choppy and the user thinks the file's weight is why. A NEW library video (`liteOf`, `processing: "converting"` while ffmpeg works) at most 720 p, at most 30 fps (only lowered, never raised), H.264 main at ~2.5 Mbit/s, AAC, the index first, the original untouched. Whether it cures the stutter is **not verified** (the limit may be the app's capture of the page).
  *Prism Live* plays the video but muted (zones are muted unless `zone.sound`: video zones have **Con sonido**, retried muted if play() is refused) and showed it cropped at the sides (unexplained: the stage keeps the canvas proportion centred; `?debug=1` prints the window and canvas sizes and outlines the canvas so the user can see what the app shows).
- **Share a library file with a link** (`media.share = { key: "sh_…", createdAt, expiresAt|null }`; `POST|DELETE /api/admin/media/<id>/share`, body `{ expiresInMinutes: null | 1..43200 }`): whoever **manages** the file makes, replaces and takes away ONE link; `/s/<key>` is a small page (player or picture + a *Descargar* button, strict CSP, no scripts, name escaped, `noindex`, `no-referrer`) and `/s/<key>/file[?download=1]` the file itself (Range, so a video can be scrubbed). A wrong, replaced, removed or expired key finds nothing (404: they look the same); the key is only in `mediaView` for managers (the `...m` spread must never leak it); deleting the file deletes its link. The panel: `ShareLink.tsx` in the media detail (expiry choice, copy, a second press to remove), `shares.ts`. Tests: `server/test/shares.test.js` (mutate the `canManage` in `mediaView` or the expiry check to see them fail) and the library step of `admin/e2e/panel.e2e.cjs`. Not done: a throttle on wrong keys (the key is 144 random bits).
- **Copy an overlay as a base** (`POST /api/admin/overlays/<id>/duplicate { name? }`, button *Duplicar* on the card, which opens the copy in the designer): same canvas, layers, scenes and order of buttons, new links, a fresh live state, owned by whoever copies, not shared; whoever can SEE the overlay may copy it, and a media file or sponsor the copier cannot see is dropped from its zone (`droppedContent` says how many) instead of kept as a window onto it. Tests in `overlays.test.js`.
- **The media detail on a phone**: the video's actions (light copy, animation, convert) are one card, *Herramientas del video*, one tool per row, full width, with the text wrapping (a long label ran off the edge); each with its own explanation under it.
- **The control link has the brand** (the symbol and "ReelStore" in the gradient, a favicon and the tab title "<overlay> · ReelStore"; `/o/assets/logo-symbol-small.svg` and `favicon.svg` are copies of `admin/public/`), hidden when embedded in the panel (it has its own).
- **Adding a layer**: with no layers the format cards are in plain sight; with some, one *Añadir capa* button opens them in a dialog (the page does not fill up). The library, the media detail and the picker show a video's state
  (*Revisando…*, *Convirtiendo…*, *Convertido para la web*, *Transparencia*, a failure with a retry, *Sin ffmpeg*), and a preview whose picture is 0 x 0 offers *Convertir para la web*.
- **Picture and video picker** (`ContentPicker.tsx`, used by `ContentField`; not the playlist editor's `MediaPicker.tsx`): tiles with real thumbnails (a video shows its first frame), a large preview before using it (transparency on a chessboard, a video with controls),
  search ignoring accents (`filterPickerItems`), sponsors with their logos and a choice of logo, double click to use.
- **Videos a browser cannot show** (`server/src/media-convert.js`): a `.mov` from a phone is HEVC, from a camera ProRes or 10-bit: it loads, the sound plays and the picture is black (the browser reports 0 x 0). On upload ffmpeg inspects every video
  (`parseStreams`/`isWebSafe`) and, if the picture could not be shown, converts it in the background (one at a time, an argument array, never a shell) and **replaces** the file: **H.264 + AAC in an MP4**, or, when the video has
  **transparency** (an alpha pixel format such as ProRes 4444, or the WebM `alpha_mode` flag: motion graphics, animations on no background) **VP9 with alpha in WebM**, never H.264 (it has no alpha: the background would turn black). The media record carries
  `processing` (`checking` = just uploaded | `converting` | `failed` | `unavailable` = no ffmpeg | null; the library polls while any is `checking`/`converting`), `processingNote`, `codec`, `alpha`, `convertedFrom`; its `filename` extension, `size` and `sha256` change when it is done (screens download by hash). A H.264 file is left alone;
  `POST /api/admin/media/<id>/convert` forces it (also for files uploaded before this). Without libvpx the alpha is lost and the note says so; without ffmpeg nothing is converted (`reelstore install-ffmpeg`). Tests: `test/media-convert.test.js` (real clips: HEVC, ProRes,
  ProRes 4444 with the alpha channel read back pixel by pixel), and the phone/alpha checks of `server/e2e/overlay.e2e.cjs` (a see-through part stays see-through in Chromium).
- **Compatibility page**: `/o/assets/check.html` (no link needed) reports what an app's browser engine supports and reaches the server by HTTP and WebSocket; `design/overlays-testing.md` is the checklist for OBS, Camerafi Live, Prism Live and Switcher Studio.
- **Live channel**: WebSocket `/ws/overlay?key=<link>`; the server sends `{type:"state", view}` (full state: output view or control view) on connect and on every change, the control
  link sends `{type:"cmd", id, cmd}` and gets `{type:"ack"}`; commands are throttled per overlay (30 / 10 s). HTTP twins: `GET /o/<key>/state`, `GET /c/<key>/state`, `POST /c/<key>/cmd`.
- **Media for the pages**: `GET /media/<file>?ov=<link>` serves a file **only if that overlay uses it** (directly or as a sponsor's logo); `Referrer-Policy: no-referrer`, private cache.
  A page draws texts with `textContent`, never as markup (a text can be anything a control link typed).
- Tests: `server/test/overlay-core.test.js` (pure rules, oracle), `server/test/overlays.test.js` (API, links, scoping, sockets, second user, restart); mutate `byKey`/`mediaIdsOf`/
  the role checks to see them fail.
- **The pages** (`server/public/overlay/`, served by `serveOverlayPublic` in `app.js`, shared script `/o/assets/core.js` = `overlay-core.cjs`): `output.html/js` and `control.html/js` + `overlay.css`,
  hand-written, no framework, no CDN, ES2015 (they run inside the streaming apps' browsers). The output keeps no state of its own: it **computes** what to show from the server's state and its
  clock offset (a `show` window includes its own transitions: the way out starts `outMs` early; a hidden layer pre-loads its next slide 4 s ahead), reconnects forever with backoff, polls every
  5 s while the socket is down and every 60 s as a safety net, and empties itself when its link stops being valid (close code 1008 / HTTP 404). Options: `?bg=RRGGBB` (chroma colour for apps
  without transparency), `?fit=stretch`, `?debug=1`. The control page is mobile first (switches, scenes, show/hide/next, live text), works through the WebSocket and falls back to HTTP.
  `server/e2e/overlay.e2e.cjs` (`npm run e2e` in `server/`, needs Playwright; ffmpeg optional) checks what is DRAWN in Chromium: real alpha of a screenshot, geometry, schedule, control from a
  phone-sized page, markup shown as text, files only through the link, reconnection, a deleted overlay, a server that goes away. **Not verified**: OBS, Camerafi Live, Prism Live, Switcher
  Studio (only Chromium here); video with transparency (WebM alpha) is not supported by those apps' engines in general.
- **The panel** (`admin/src/pages/OverlaysPage.tsx`, tabs *Overlays* / *Patrocinadores*; route `#/overlays` in the *Contenido* group): `OverlayEditor` (name, canvas, sharing, layers,
  scenes) with `LayerEditor` (the visual canvas `OverlayCanvas`, zone form, slides, timing, transitions) and `ContentField`; `OverlayLinks` (links on an editable base address, chroma colour,
  copy, regenerate with a confirmation, how-to for OBS and the phone apps), `OverlayControl` (the same commands as the control link + a 10-minute timeline from `GET .../timeline`),
  `SponsorEditor`. Pure logic and its tests in `admin/src/overlays.ts` (dragging/resizing, the L window in pixels, links, `draftProblem`, timeline bars). Zones are **percent** of the canvas.
  `admin/e2e/overlays.e2e.cjs` drives it with a real mouse (it found two real bugs: handles covering small zones and handles clipped by the zone's `overflow-hidden`; small zones now show
  only their corners, and the picture is clipped by an inner element, not by the zone). Needs `npm run build` first. UI strings are in `t.overlays` (`admin/src/i18n/es.ts`); the standalone
  control page has its own small Spanish strings object (it is not part of the React bundle). The control page is responsive (one column on a phone with a scrolling scene bar, a grid of layer cards from ~700 px, safe-area insets, landscape phones; checked at 320-1366 px with no horizontal overflow), is a **stream deck**: a grid of big pads (one per scene, one per layer with a drawing of its format), the whole pad is the button (tap to put a layer on air, tap again to take it off) and a lit green pad with a glow is on air; the less used things - schedule switch, next, restart, the live texts (marked *Aa*) - are in a bottom sheet behind each pad's dots; a **dock fixed at the bottom** has *Pausar/Reanudar automáticas* and *Ocultar todo* (both ask twice because they take things off the air); a header line says what is on air; and follows the phone's light/dark setting with the Cine tokens from `/o/assets/tokens.css`
  (generated by `design/generate.cjs`, checked by CI); the page hue is `emision`. Design plan: `design/overlays-plan.md`.

## Animations engine (phase 1 of `design/animations-plan.md`)

- **Only the pure engine exists so far**: `server/src/overlay-anim.cjs` (ES2015, ONE file for the server and the pages, served as `/o/assets/anim.js`, global `OverlayAnim`). No model, API, panel or
  page uses it yet: the Animaciones section, templates, teams and the scoreboard gallery are designs only (the "ReelStore Design" artifact), phases 2-6.
- **What it has**: tracks with keyframes and easing (`sampleTrack`, `sampleAnimation`, `playhead` incl. loop, `cssOf` = only transform/opacity/blur), `validateAnimation` (limits: 64 tracks, 64 keys, 10 min,
  numeric props only, ease names from a fixed table), the **match clock** owned by the server (`clockValue` is a function of the time, so a page does not tick; `clockCommand` start/stop/set/reset returns a NEW
  clock, `clockEndsAt`, `formatClock`: a countdown rounds up and a count-up rounds down), `{{variable}}` texts (`renderText`: result is plain text for `textContent`, inherited names such as `__proto__` are not
  variables, an unknown name is empty) and `eventsFor` (a rule fires `gol` only when `local.goles` goes UP, not on a correction).
- **Tests** `server/test/overlay-anim.test.js`: track values against a naive scan on random tracks; the clock against a millisecond-by-millisecond simulation with random start/stop/set/reset; mutate
  `clockValue` (the clamp or the direction) or `formatClock` (ceil/floor) to see them fail. A file-level test fails on `?.`, `??`, spread, arrows or template literals.
- **Live variables and clocks (wired)**: an overlay's live state has `vars` (`{ name: number|text }`, max 40) and `clocks` (`{ name: clock }`, max 8), set by the control link with
  `{ cmd: "var", name, value | delta }` and `{ cmd: "clock", name, action: start|stop|set|reset|config, ms?, dir?, limitMs? }` (`applyLiveCommand` in `overlay-anim.cjs`, routed in `overlays.js` `apply`, so the same
  `cid` dedupe and throttle apply; names are `[A-Za-z0-9_.-]{1,40}` and not `__proto__`/`constructor`...; a score never goes below 0). Both views carry `vars` and `clocks`; the output page redraws any text zone containing
  `{{...}}` on every tick (`rt.tplEls` in `output.js`, `textContent` only), so a running clock needs no messages. An unset variable or a clock nobody configured draws as empty. The output link cannot write.
  Tests: `overlays.test.js` (API, limits, restart) and section 8 of `server/e2e/overlay.e2e.cjs` (Chromium: markup in a variable stays text, the clock counts and stops).
- **The animation library (phase 2a/2b, server + output page)**: `db.animations` (owner, `groupIds`, `rev`; same `canSee`/`canManage` as everything else, a member of a shared one may edit it but not un-share or delete it),
  `server/src/animation-model.js` (`parseAnimationDoc`: elements box|text in percent of the zone, text `size` = percent of the ZONE's height, motions `in|out|loop|events{}` checked with `validateAnimation` and
  their tracks must point at existing elements, `rules` var->event, `params` text|color|number with defaults, `controls` add|event|clock; names `[A-Za-z0-9_.-]`, never `__proto__`...; limits 40 elements, 12 events, 12 rules,
  20 params, 16 controls), `server/src/animation-gallery.js` (3 ready-made ones: marcador-barra, tercio-barra, etiqueta-pulso; a test round-trips each through the parser). API `GET|POST /api/admin/animations`,
  `GET /animations/gallery`, `POST { galleryId, name? }` copies one into the caller's list, `GET|PUT|DELETE /animations/<id>`, `POST /animations/<id>/duplicate`. Editing one bumps the `rev` of every overlay that uses it.
  An overlay zone has role `animation` with content `{ type: "animation", animationId, params }` (`parseAnimationParams` keeps only declared params of the right kind); an editor may only use animations they can see
  **or that were already in the overlay**; `duplicate` drops one the copier cannot see (counts in `droppedContent`); deleting an animation empties the zones (`Db.removeAnimation`).
- **Output page**: `outputView` resolves the content to `{ type: "animation", rev, weight, elements, motions, rules, params: { "p.<id>": value } }` (no owner, no keys). `public/overlay/anim-draw.js` (`AnimDraw.mount`, served as
  `/o/assets/anim-draw.js`) builds the elements, redraws texts from `{{...}}` every frame (params as `p.<id>` merged over the live variables), plays `in` when the layer is shown (then `loop`), `out` when it is hidden
  (the layer waits for it), rules from changes of variables, and named events: `{ cmd: "event", name }` bumps `live.events[name] = { n, at }`, a page plays it when `n` grows and it is under 10 s old, so an output that
  connects later does not replay old ones. Motions start when THIS page shows the layer (a few hundred ms apart between outputs); what they show always comes from the server state.
  Tests: `server/test/animations.test.js` (permissions with a second user - mutate `canSee` to see them fail - validation, gallery, overlays), section 9 of `server/e2e/overlay.e2e.cjs` (Chromium: the elements, parameters,
  score, entrance, the goal rule enlarging the score and going back, a named event, a late output not replaying; mutate the rule loop in `anim-draw.js` to see it fail).
- **Panel (phase 2c)**: *Animaciones* (`pages/AnimationsPage.tsx`, route `#/animations`, in Contenido): tabs *Galería* (ready-made, search ignoring accents, category chips with counts, *Usar* copies to the person's list) and
  *Mis animaciones* (duplicate, share with groups, delete with a confirmation that says the zones become empty). Cards show a LIVE preview (`AnimationPreview.tsx` loads `/o/assets/anim.js` + `anim-draw.js` - the same code as the
  output page - and loops entrance, an example goal, exit; reduced motion shows a still). In the designer a zone of type *Animación* uses `AnimationField` (choose from the list the person can see, the parameters it declares as
  *Ajustes de este uso* - they are saved with the overlay, never in the animation - and the control buttons it adds); `previewDraft(..., animations)` resolves the content with `drawable` so the designer's preview
  draws it. Pure helpers + tests in `admin/src/animations.ts` (`paramValues`, `drawable`, `filterAnimations`, `categoryCounts`). e2e: `admin/e2e/animations.e2e.cjs` (gallery, use, choose in a zone, setting saved with the overlay, the
  preview drawing it, duplicate, delete, second user, phone width).
- **Control buttons and the sports gallery (phase 3, partly)**: `controlView` gives each layer `widgets` (one block per animation it uses: its `controls`); the control page draws them in the layer's sheet
  (`.widget`/`.wbtn`; a `+1` button shows the value of the variable it drives): `add` -> `{cmd:"var", delta}`, `event` -> `{cmd:"event"}`, `clock` -> `{cmd:"clock", action}`. An animation may declare `vars` (starting values: a score reads 0)
  and `clocks` (names shown as 00:00 until started), `aspect` (`wide`|`tall`, only for the preview), and an element may take its fill from a colour parameter (`bgParam`, validated against the params). A rounded corner (`radius`) is a percent
  of the element's SHORTER side (px, set by `anim-draw.js`), so a pill is a pill. `animation-gallery-sports.js` adds 9 scoreboards (esquina, inferior, vertical, píldora, tv, mínimo, neón, bug, baloncesto) and 8 match-event banners
  (gol, amarillas, roja, cambio, VAR, tiempo añadido, penal, medio tiempo): shapes follow general broadcast conventions and copy no network's logos, colours, fonts or names. Test: the gallery step of
  `overlay.e2e.cjs` draws every gallery animation (all elements, no raw `{{ }}`, no page errors; `SHOTS=<dir>` saves screenshots on a chroma background, which is how the pill/oval and empty-score problems were seen).
  `animation-gallery-lower.js` adds 18 text-only lower thirds (línea, banda, etiqueta, dos colores, cristal, última hora, cita, en vivo+lugar, patrocinio) and the big-event ones (moda, look, ficha de obra, artista y gira, inauguración,
  actividad pública, ahora y luego, premio, etiqueta de redes); the designs that need a photo or a logo (round photo, channel logo, big guest, song cover, sponsor logos, speaker photo) wait for image parameters.
  **Image parameters**: an element `{ type: "image", imageParam }` shows the picture the person chose for a param of type `image` (default always null: a design never names a file or an address). The value is a media id; the
  server only accepts a picture the editor can see (or that was already in the overlay), `outputView` resolves it to `images["p.<id>"]` = the media address with the overlay's link (`mediaIdsOf` includes those pictures so `?ov=`
  serves them and nothing else), `duplicate` takes out pictures the copier cannot see (counted in `droppedContent`), the panel picks it with the library's picker (`ParamField` in `AnimationField.tsx`). Gallery: tercio con foto,
  con logo, invitado grande, ponente, canción en curso (portada), aliados (3 logos). Tests: `animations.test.js` (validation, access through the link, other files not served, the copy), `animations.test.ts`, the picture step of `overlay.e2e.cjs`.
  **Teams (server and panel)**: `db.teams` (`server/src/team-model.js`: name, short (made from the name if missing, max 6), `color`, `color2`, `logoMediaId`, up to 40 players `{ id, number, name, position, photoMediaId }`;
  same owner/group sharing as everything else, `GET|POST /api/admin/teams`, `GET|PUT|DELETE /teams/<id>`, a member may edit but not un-share or delete). An animation param of type `team` (`default` = the name shown when no team is
  chosen, `color` = its colour then) is filled in a use with `<id>` (typed name) and `<id>Team` (team id): `outputView` resolves them to `p.<id>`, `p.<id>.short`, `p.<id>.color`, `p.<id>.color2` and `images["p.<id>.logo"]`;
  elements point at them with `bgParam: "local.color"` / `imageParam: "local.logo"`. The scoreboards of the gallery use them. Same access rules as pictures: an overlay may only use teams the editor can see or that were already in it,
  `duplicate` drops the ones the copier cannot see, editing a team redraws its overlays, deleting one brings the typed name back, a deleted logo leaves the team without crest. Tests: `server/test/teams.test.js`.
  Panel: *Equipos* (`pages/TeamsPage.tsx`, `#/teams`, Contenido; `TeamEditor.tsx`: name, short name, two colours, crest from the library, players with number/name/position, a *pasted list* (`parsePlayerList` in `admin/src/teams.ts`:
  "9 Ana Ruiz, Delantera", "10. Bea Soto", "7 - Cris Paz (Medio)"; lines without a number are counted, not lost silently), sharing, delete with confirmation). A team parameter in an animation's *Ajustes de este uso* is a team
  picker plus the typed name (`TeamParam` in `AnimationField.tsx`, stored as `<id>` and `<id>Team`); `drawable` in `animations.ts` mirrors the server's resolve so the designer's preview shows the team. e2e: the teams step of
  `admin/e2e/animations.e2e.cjs` (a toast sits over the page's top-right button while the pointer is over it, and closing a dialog does `history.back()`: wait before navigating).
  `MORE_BOARDS` adds escudos grandes, dos filas con escudos, torneo, estadísticas (posesión y tiros), sets y juegos, tanda de penales, resultado final, próximo partido, medio tiempo, tabla y baloncesto con reloj de tiro (20 scoreboards in all), then the expanding bug (a goal opens a strip below with the scorer: the `gol` event also shows `drop`/`scorer`, which the entrance holds at 0; `withOpening`) and other results: 22.
  A clock can be declared `{ name, dir: "down", limitMs }` (a countdown that reads its limit until started; the control's `clock` button may carry `dir`/`limitMs` so the FIRST touch creates it as a countdown: the 24 s shot clock).
  **Line-ups** (`animation-gallery-lineups.js`): a team param also resolves its first 18 players as `p.<id>.n<k>` (number), `.p<k>` (name), `.pos<k>` (position); the order of the team's list is the order of the lines
  (goalkeeper, defenders, midfielders, forwards). Gallery: lista de titulares, plantel (16, two columns), campo 4-4-2 and 4-3-3 (markers pop in one by one). Pitfall found by looking at a screenshot: a text's size is a percent of the
  ZONE's height, so in a tall narrow zone a long title overflows: keep titles short in tall designs. Test: the line-up step of `overlay.e2e.cjs` (all eleven names in the pitch and in the list).
  **Bars and set buttons (engine additions)**: a box may have `fill: { var | clock, min, max }` (clock values in SECONDS): `anim-draw.js` scales it from its left edge to the fraction reached (`transform-origin: 0 50%`, `scaleX` appended to the
  motion's transform); a control may be `kind: "set"` (`{ var, value }`, a number or a text up to 100 chars: `{cmd:"var", value}`), used by the play banner (`aviso`). Gallery: marcador-posesion (two bars + banner), marcador-tiempo
  (a bar following the match clock to 90 min), marcador-giro (cards that flip on a goal): 25 scoreboards. **Bug found by the e2e**: a "+1" on a variable nobody had touched started from 0 while the design showed its declared start (a
  quarter at 1 went to 1, not 2): `declaredStart` in `overlays.js` seeds the variable from the animations' `vars` before the first `delta`.
  **Trigger links for scores** (`/c/<ctlKey>/do/...`): `var/<name>?delta=1|value=...` (a number in the link is a number), `clock/<name>/<start|stop|reset|set?seconds=N>` (`&down=SECONDS` makes the first touch a countdown),
  `event/<name>`; GET or POST, control link only, same throttle and `cid` dedupe; the panel's *Disparadores* lists them (a group "Marcador, relojes y eventos", only when the overlay has an animation) with VARIABLE / RELOJ /
  EVENTO to replace. This is the external-data hook (a script, a spreadsheet, a scoreboard device); a webhook or a polled sheet are NOT built. Tests: `overlays.test.js` (trigger links), `animations.test.js` (fill, set, declared start),
  the bars step of `overlay.e2e.cjs`.
- **Cup-style graphics from user references** (`animation-gallery-cup.js`): the user shared broadcast references (a competition-logo block + white clock block + two team blocks with pointed ends and a two-tone team-colour tab + a thin divider
  between the scores; a bar of slanted segments; a full-time card with two crests; a results list). Rebuilt as `marcador-copa`, `marcador-segmentos`, `cartel-final` (tall) and `resultados-jornada` (10 typed results): **only the shapes and layout are reproduced**; the competition
  logo and the crests are pictures the person chooses (image params; team crests and colours come from the team), no broadcaster's mark, typeface or palette is copied. New box looks in the model/drawer/editor: `gradient: { to, angle }` (needs a fill colour),
  `skew` (degrees, -45..45, static `skewX` composed before the motion's transform) and `clip` (`arrowR | arrowL | slantR | slantL | parallelogram`, a fixed table of `clip-path` polygons in `anim-draw.js`: the model accepts only those names, never a CSS string).
  The editor has *Forma y degradado* in a box's properties. Tests: the box-looks test in `animations.test.js`, the gallery step of `overlay.e2e.cjs`; the four designs were looked at in a screenshot with teams, colours and pictures.
- **Editor (phase 4), pure part**: `admin/src/animEditor.ts` (draft in, draft out: add/update/move/remove elements - removing one removes its tracks everywhere -, presets that write the tracks of a motion for one element
  (`PRESETS`: fundido, entrar desde cuatro lados, crecer con rebote, abrirse, salir, encoger, pulso, parpadeo, sacudida, giro), `setDuration` (keys beyond the new end are brought to it), events (removing one removes its rules and
  buttons), params (removing one unbinds its elements) and `problemsOf` with the server's limits). `animEditor.test.ts` runs every preset at several lengths through the SERVER's own `validateAnimation`: the editor can never make
  something the server refuses.
  **Editor page** (`components/AnimationEditor.tsx`, `#/animations/edit/<id|new>`; *Nueva en blanco*, *Editar* on a card of Mis animaciones, and *Personalizar* on a gallery card = copy + open): four tabs so each task is short and a phone never gets one endless page:
  *Elementos* (list; the selected one opens its properties right under it: position/size in %, fill or a colour parameter, a bar that fills with a variable or clock, radius, opacity, text and its style, image from a parameter; add, up/down, duplicate, remove),
  *Movimientos* (Entrada, Salida, Bucle, one pill per event; duration; **a ready-made movement is one tap**: open an element's row and tap a preset chip, or *Poner a todos* for every element; *Puntos clave* in the row edits the tracks by hand),
  *Datos y botones* (parameters, rules, control buttons) and *Ficha* (name, description, kind, weight; a NEW animation opens here). The live preview (`AnimationPreview`, the real drawer) is **pinned to the top on a phone** and sticky beside the editor
  on a wide screen. *Guardar animación* is disabled while `problemsOf` has something to say or nothing changed; leaving with changes asks (beforeunload + hashchange). Mobile rules that bit us: a row of fields must wrap (`flex-wrap`, `min-w-0`,
  `grid-cols-1 sm:...`), never a fixed multi-column grid; the team editor's player row used one and its delete button fell off a 390 px screen (the e2e now checks every field and button of that dialog is inside the screen, and that no tab of the editor scrolls sideways).
  Keyframes: `addTrack`, `setKey`, `addKey`, `removeKey` in `animEditor.ts`, tested through the server's validator (a time is kept inside the motion, keys stay in order); a form, not a draggable timeline; `duplicateElement` copies an element and its movements. e2e: the editor step of `admin/e2e/animations.e2e.cjs` (create from scratch with a parameter, a movement, an event, a rule and a button;
  reopen, remove an element, save).
- **Text fits its box** (`anim-draw.js`, audit of the whole gallery): a text that does not fit its box (a long team name, a tall narrow zone) shrinks to fit (down to 20 % of its size) instead of being cut; it is measured with the text pushed to the left (right-aligned or centred content that overflows to the left is NOT counted by `scrollWidth`) and re-checked twice a second (a late font changes widths). The audit script
  (render every gallery item in Chromium, with normal and with absurdly long names, look for clipped or overlapping text and elements outside the zone, then LOOK at the screenshots: most "text taller than its box" reports are line-height noise) found: a line crossing the vertical scoreboard's clock, the clock chip over the score of the lower bar, names glued to the score of the big-shields board, the headline overlapping the clock of the minimal line, screensaver bars outside their background.
  Not fixed on purpose: designs that need a picture or a logo (*logo-entrada*, sponsor and shield boards) look empty without one; tall designs (line-ups, final poster, results) are made for a zone about 0.4-0.55 as wide as it is tall.
- **Zone fixes found by the user** (designer, blank layer): a background (`zone.bg`) is only drawn for `box`, `text` and `image` zones (`output.js`, `OverlayCanvas`) and `changeRole` clears it, so turning the blank layer's dark box into an animation leaves no fill behind; the last zone of a layer cannot be removed (the server needs 1-`MAX_LAYER_ZONES`), the form says so and what to do instead; an **animation zone has `zoom`** (0.1-5, default 1; *Zoom de la animación (%)*, CSS `scale` around the zone's centre, text still fits through the autofit). Both views of a zone (`outputView` in `overlays.js`, `previewDraft` in `admin/src/overlays.ts`) list zone fields one by one: a new zone field must be added to both or it never reaches the page. Tests: the zoom test in `animations.test.js`, the zone step of `server/e2e/panel.e2e.cjs`.
- **Zones may stick out of the canvas** (user: an animation that stretches and must sit flush against one side): `parseZone` accepts `x`,`y` in -100..100 and `w`,`h` up to 300, only if some of it is inside (`x + w > 0`, `x < 100`, same for y) and no further than 200 (one canvas past the far edge); the output stage has `overflow: hidden`, so what is outside is cut at the edge. The designer (`dragZone`/`resizeZone`, `EDGE_MIN`/`EDGE_MAX` in `admin/src/overlays.ts`, number fields in `LayerEditor`) lets a zone be dragged or resized past the border keeping at least `MIN_ZONE` percent inside, and the canvas of the designer no longer clips (`OverlayCanvas`, margin around it). Tests: `overlays.test.js` (zones completely outside or too far are refused), `overlays.test.ts`, the "flush" step of `panel.e2e.cjs`.
- **Every use of an animation has its own score, clock and events** (user: two scoreboards changed together because they shared the global variables): a use is a zone of a layer, `"<layerId>:<zoneId>"`. Commands `var`, `clock` and `event` carry an optional `scope`; `applyLiveCommand` stores them as `"<scope>|<name>"` (`scopedName`), so `live.vars["A:z|local.goles"]` and `live.vars["B:z|local.goles"]` are different. `scope` is validated against the overlay's real animation zones
  (`useKeysOf`; "unknown animation use" otherwise) and `pruneScoped` drops the values of a removed layer or zone on save. A command **without** scope writes the shared value (`live.vars["local.goles"]`), which every use falls back to when it has none of its own (`OverlayAnim.scopedView(dict, scope)`: shared first, then that use's own over it); a scoreboard's first scoped `+1` continues from the shared value it was showing (overlays made before this), else from its declared start.
  `widgetsOf` now makes one widget per USE (`scope`, `uses: [scope]`, name suffixed *· zona n* when a layer holds several of the same animation); the panel and the control sheet send `scope: widget.scope` and read their own values (`own()` in `panel.js`); the output page gives each mounted animation `animProviderFor(layerId + ":" + zoneId)`. Trigger links accept `?layer=<id|name>` (and `&zone=` when the layer has several animations) on `var`, `clock` and `event`; the panel's *Disparadores* lists one group per scoreboard when there are several. The limits grew (200 variables and events, 40 clocks) because each use has its own. Not scoped on purpose: texts of `text` zones with `{{variables}}` (they read the shared values) and the live `undo` stack (one per overlay, entries remember the scoped key).
  Tests: the two-scoreboards test in `live-panel.test.js`, the trigger-link test in `overlays.test.ts`, the two-scoreboards step of `panel.e2e.cjs` (one reads 2, the other 0, only one clock runs).
- **The control (pads and panel): action LEVELS, one meaning per colour** (user: "the colours no longer read as CTAs" and then "is there only one CTA? it should go by levels according to the action"): `control.html` has classes for the level of a button and `panel.js` / ids give them to every button: **lv1** = THE action of the view (brand gradient `--rs-save-gradient`, big, strong shadow `--sh-cta`: Mostrar, Iniciar, Guardar como predeterminado), **lv2** = a frequent action (solid accent: +1, an event, Poner),
  **lv3** = secondary (neutral with border: -1, minutes, chips, Deshacer, Aplicar), **lv4** = quiet (text only: Cerrar, *Mostrar botones ocultos*), **lvw** = careful, it resets or pauses (amber: Reiniciar, Pausar automáticas), **danger** = takes things off the air (red tint for one layer, **solid red for *Ocultar todo***), plus **selected** (accent tint + ring: the open tab, the chosen length, the active scene: never an action) and **on air** (the green pad: a status). A new button picks its level by what it does, not by where it is. The brand identity is the symbol in the panel header, a thin gradient line on top of each pad and the lv1 gradient; digits and titles are plain text. Shadows are tokens (`--sh-card`, `--sh-btn`, `--sh-cta`, `--sh-pop`) with separate light and dark values.
  Careful: classes set by `control.js` on the dock buttons (`armed`) replace `className`, so the dock levels are by id (`#pauseAll`, `#hideAll`, `#hiddenBtn`), and `panel.js` keeps `lv1` when it rewrites the class of *Mostrar/Ocultar*.
  Behaviour: on screens >= 900 px the panel is a **drawer beside the pads, not a modal** (`.panel:not(.solo)` lets clicks through; `body.paneled main` makes room), so the pads stay usable while it is open; on a phone it is a full sheet and **the phone's Back button closes it** (`history.pushState({rsPanel:1})` + `popstate`, as every sheet of the admin; `close()` takes its own entry out). The admin's frame (`OverlayControlPage`) is sized by script to the rest of the screen (under the header, above the phone's floating tabs: 24 px / 112 px), so the control's dock sits at the bottom of the screen. Tests: the wide-drawer and Back steps of `panel.e2e.cjs`; screenshots in light and dark were looked at.
- **Light mode**: `anim-draw.js` redraws about every 83 ms (instead of every frame) when the output link has `?para=camerafi` or `?ligero=1` (`AnimDraw.stats` = `{ frames, light }`, used by the e2e: 12 against 60 a second).
  Screens gallery (`animation-gallery-screens.js`): waiting screen with a 5-minute countdown (`espera`), loading (three bars; a spinner needs a square and a zone's shape is unknown), be right back, screensaver, big counter, head-to-head
  statistic, logo entrance and corner logo. The README (Spanish, "Overlays y animaciones") is the operator's documentation.
- **Live panel, phase 1 (server; the panel UI is phases 2-3, see `design/live-panel-plan.md`)**: decisions approved by the user: changes made on air STAY (and survive a restart) with *Guardar como predeterminado*; the control picks teams from a short list the
  editor chooses (`overlay.controlTeams`, max 20, only teams the editor can see; the control link has no account and never sees the library; a copy keeps only the ones the copier can see; deleting a team removes it; the list is part of
  the overlay form, `Equipos disponibles en el control`); typed names always work. New commands (control link only, same `cid`/throttle): `{cmd:"param", layerId, zoneId, params:{<param>: value, <param>Team: id|null}, reset?}` writes
  `live.uses["<layer>:<zone>"].params` (validated by `parseAnimationParams` - kind, length, colour -, no pictures, teams only from `controlTeams`; `null` on a team takes it away) and `outputView.resolve` lays those OVER the saved params;
  `{cmd:"paramsave", layerId, zoneId}` folds them into the design (zone and slide contents) and clears the live layer (a config change); `{cmd:"undo"}` pops the last of 10 snapshots (`live.undo`) of variables, clocks and settings (it does not
  undo show/hide); clock action `add` (`{ms}` +/-, kept in [0, limit], a running clock keeps running). The control view carries `uses`, `undo` (labels), `teams` (name, short, colours, crest served with the control link) and, per widget, the
  declared `params`, `clocks`, `vars` and the `uses` keys. **Bugs found on the way**: snapshotting `live.clocks["constructor"]` read an inherited property (a 500): snapshots use own properties only; and **saving from the designer reset
  `controlOrder`** (it does not send it: the order of the control's buttons was lost on every save): `PUT /overlays/<id>` now keeps `controlOrder` and `controlTeams` when the body has none. Tests: `server/test/live-panel.test.js`
  (clock `add` against a ms-by-ms oracle, settings validated and kept over a restart, the short list with a second user and copy, undo, save as default, the control view, PUT keeping what the designer does not send).
- **Live panel, phase 2 (control page)**: `server/public/overlay/panel.js` (`ControlPanel`, ES2015, served as `/o/assets/panel.js`; the control page also loads `anim.js` for `clockValue`/`formatClock`). A layer whose animation has controls or params gets a **Panel ▸** button on its pad (`.panelbtn`, `data-panel=<layerId>`)
  that opens a full-screen sheet on a phone and a 520 px drawer on the right on a wide screen (Escape or a tap outside closes it). It is built from the widget the server sends (controls, params, clocks), so it works for any animation: header with *Deshacer · <last change>* and *Mostrar/Ocultar* of the layer;
  tabs only for what exists: *Marcador* (a cell per score variable with + and the opposite −; a "remove one" twin control is folded into its cell), *Reloj* (big reading from the server clock, start/stop, reset, Sube/Baja, 20/30/45/90 min, ±1 min, ±10 s, *Ampliar +1 min* = config + set + start again, and a microwave-style keypad: 4 5 0 0 -> 45:00),
  *Eventos*, *Ajustes* (text and number fields, a team picker from `view.teams` plus the typed name, a palette of 12 colours plus a free colour input, *Guardar como predeterminado* = `paramsave`). Fields being edited are never overwritten by a refresh. A clock nobody has touched is first `config`ured with the direction and limit it reads, so the first command never creates it with other settings.
  Test: `server/e2e/panel.e2e.cjs` (phone 390 px: every control inside the screen, score, clock, keypad, team, typed name, save as default; wide drawer). Not done: the "Panel" tab of the animation designer and ready-made panels per sport (phase 3), the scorer-only link and keyboard shortcuts (phase 4); the pad button and panel were not looked at with a real phone, only Chromium.
- **Live panel, phase 3 (layout)**: an animation may carry `panel` (`parsePanel` in `animation-model.js`: `presets` = up to 8 lengths in minutes, `periods` = up to 8 `{ label, clock, dir up|down, limitMin, startMin, var?, text? }`; the clock must be one the animation declares; `null` = none). `widgetsOf` sends it, `panel.js` shows the minute presets (default 20/30/45/90) and a *Periodo* row per clock:
  a period configures the clock (direction and limit), puts it at its start (`startMin`, or the limit for a countdown) and may write a text variable. The football scoreboards of the gallery carry `FOOT_PANEL` (1T, 2T from 45:00, Prórroga 1 and 2). Designer: *Panel en vivo* section in the *Datos y botones* tab of `AnimationEditor` (presets as a typed list, periods as rows; `clockNamesOf` and the checks in `problemsOf`).
  Tests: `live-panel.test.js` (validation), `animEditor.test.ts`, the period step of `panel.e2e.cjs`, the designer step of `admin/e2e/animations.e2e.cjs`. Basketball (`BASKET_PANEL`: the two basketball boards; chips 10/12/5 min pick the quarter length and *C1-C4* start a countdown of that length (`keepLimit`) and write the quarter number as a NUMBER into `periodo`; *Prórroga* = 5 min; a clock under 60 s such as the 24 s shot clock shows no minute presets nor added time). The user only wants football and basketball for now: tennis/volleyball, penalties and people lists are NOT planned. Not done: a visual preview of the panel inside the designer.
- **Live panel, phase 4 (scorer's link and shortcuts)**: a third secret link per overlay, `scoreKey` (`os_...`, `/m/<key>`, page = `control.html` with `html[data-score]`): `byKey` gives it role `score`, whose commands are only `var`, `clock`, `event`, `param` and `undo` (`SCORE_COMMANDS` in `overlays.js`: no show/hide/toggle/next/reset/scene/text/pad and no `paramsave`, which writes the design;
  no trigger links either). It sees the control view (`role: "score"`, widgets, short list of teams, crests served with ITS key) and the page is the panel of the first animation with a panel, full screen, with no pads, dock, Mostrar/Ocultar or close button (several animations = a row of buttons). Older overlays get a key at start (`createApp` writes it), a copy gets its own, `regenerate` takes `which: "score"`
  (the others unchanged), only whoever manages the overlay sees it (`overlayView`). Panel: *Enlace del anotador* in Enlaces. Keyboard in the panel (not while typing): space = clock start/stop, left/right arrows = a goal for the first/second score. Tests: `live-panel.test.js` (what the link may and may not send, keys do not cross, regenerate, restart, crests), the scorer step of `panel.e2e.cjs`.
- **Not done / not verified**: the live panel itself (pads' *Panel ▸*, tabs, keypad, team picker, palette: phases 2-3), a draggable timeline (keys are edited in a form), importing Lottie, a webhook or a polled spreadsheet as a data source (only the trigger links above), a text variable shown in the designer's preview (it cannot change variables);
  no OBS/Camerafi/PRISM/Switcher check (Chromium only).

## Screens, tokens and playlists

- A **device token** (`rs_…`, made in the panel's *Pantallas*, stored in `db.json`) limits a screen to its `carouselIds`:
  `null` = every carousel, an array = exactly those, `[]` = none (the screen shows the screensaver). The shared player token
  (`REELSTORE_TOKEN`), the admin token and a panel session see everything. `playerAccess()` in `server/src/app.js` is the single
  place that decides this; media, manifest, carousel list and WebSocket all go through it.
- A screen may also narrow its own playlist with `?carousels=a,b` (manifest and WebSocket). That can only **narrow**: a carousel
  outside the token's set is ignored. `GET /api/v1/carousels?orientation=` lists what the screen may choose from (active ones,
  for its format, within its token).
- Deleting a carousel removes its id from every token, and a limited token never silently becomes "all" (`[]`, not `null`).
- Deleting a token closes its WebSockets (code 1008) and its requests get 401; the app keeps playing what it has stored.
- Changing a token's playlists is pushed to that screen only (the version hash is computed per screen's filter).

## APK signing

- Debug APKs (CI, releases, local) are all signed with the **fixed debug key** `app/android/app/reelstore-debug.keystore`
  (alias `reelstoredebug`, password `android`), committed on purpose and whitelisted in `.gitignore`. Without it every CI run made a
  new random key and Android refused to install a new version over the old one. It is not a secret and must never be used to
  publish in a store; a real release key would go in as a CI secret. Changing this key forces everyone to uninstall once.
- Only compiled by CI (no Android SDK here): not verified on a device.

## Old WebViews (Android 7 = Chrome 74)

- The app must start on Chrome 74 (Android 7 WebViews are often never updated). `vite.config.ts` builds JS with `target: ["chrome74"]`
  (no `?.`/`??` left); `postcss.config.js` runs `postcss-preset-env` (flattens `@layer`, lowers oklch) plus a small plugin that
  adds `vh` before `dvh`. `core/polyfills.ts` (imported first from `main.tsx`) fills `Object.hasOwn`, `replaceAll`, `at`,
  `Promise.allSettled` and `AbortSignal.timeout`, which libraries call unguarded; a missing one is a blank white page.
  `Animation.finished` is not used bare (Player falls back to `onfinish`).
- Known degradation there, accepted: flex `gap`, `color-mix()` in HeroUI colours and `:is()` rules are ignored, so the **settings
  page** can look rough; the player itself (black surface, media, screensaver) does not depend on them.
- Not verified on a real device: checked by inspecting the build (no `@layer`, no `?.`/`??`) and with modern Chromium only.
  When adding a library or a newer API, check the built JS/CSS again.

## Player screens that have nothing to show

- Never a black screen. No playable content (empty playlist, nothing downloaded yet, offline first start) shows
  `player/Screensaver.tsx`; so does content that cannot be decoded, if nothing loads within 4 s of a failure
  (`BROKEN_AFTER_MS` in `Player.tsx`). One bad file among good ones is skipped quietly. The screensaver moves slowly
  (also against OLED burn-in): keep it animated.

## Contract between server and player

- `GET /api/v1/manifest?orientation=portrait|landscape[&carousels=id,id]` → `{ version, orientation, carousels: [{ id, name, transition,
  items: [{ id, type: "video"|"image", url, sha256, size, durationMs?, transition? }] }] }`. `version` is a content hash.
- `GET /api/v1/carousels?orientation=…` → `[{ id, name, orientation, items }]` (what this screen may choose from).
- `GET /media/<id>.<ext>` — immutable, Range-capable, `ETag` = sha256.
- `WS /ws?orientation=…&token=…` → `{type:"hello"|"update", version}`. Only players whose manifest changed are told.
- Auth: players send the player token (`Authorization: Bearer …`, or `?token=` where headers are impossible: `<video src>`,
  WebSocket). `/api/admin/*` needs the admin token or a panel session (a user). Secrets are generated by the installer.
- Admin API: `POST /api/admin/login` → `{ token, expiresAt, user }`; `GET /api/admin/me`; `POST /api/admin/me/password`
  `{ current, password }` → fresh session; `GET|POST /api/admin/users`, `PUT|DELETE /users/<id>`, `POST /users/<id>/password`
  (admins); `GET|POST /api/admin/groups`, `PUT|DELETE /groups/<id>` (admins write, members read their own);
  `GET|POST /api/admin/categories`, `PUT|DELETE /categories/<id>`; `PUT /api/admin/media/<id>` (name, categoryId, groupIds);
  `POST /api/admin/carousels/<id>/duplicate`; `GET /api/admin/status`;
  `PUT /api/admin/media?name=file.ext` (raw body), `GET|DELETE /api/admin/media[/id]`,
  `GET|POST /api/admin/carousels`, `GET|PUT|DELETE /api/admin/carousels/<id>`,
  `GET|POST /api/admin/tokens`, `PUT|DELETE /api/admin/tokens/<id>` (`{ name, carouselIds: null | string[] }`).
- Types are mirrored by hand in `server/src/model.js` and `app/src/core/types.ts`; change both together.

## Commands

```bash
# server
cd server && npm install && npm test && npm start     # prints the admin password/token it generated if you set none
# admin panel
cd admin && npm install && npm run dev                # http://localhost:5173, proxies to a server on :8080
npm run typecheck && npm test && npm run build        # build writes server/public/admin (commit it)
npm run e2e                                           # real server + Chromium + ffmpeg; needs the build
# app
cd app && npm install
npm run dev            # http://localhost:5173
npm run typecheck && npm test && npm run build
npm run e2e            # real server + ffmpeg media + Chromium; needs `npm run build`, Playwright and ffmpeg
npm run android:debug  # needs JDK 17+ and the Android SDK (platform 35); CI does it too
```

## Testing expectations

- Server: `node --test` against a real listening server (uploads, Range, auth, users, permissions, WebSocket). After touching
  `access.js`, sanity-check the tests have teeth: make `canSee` return true and expect failures.
- Admin: vitest for `src/*.ts`; `admin/e2e/panel.e2e.cjs` drives login, changing the password, users and groups, the library
  (categories, bulk move, search, rename), playlists (create, preview, share, duplicate, delete), screen tokens, a second user
  seeing only what is shared with them, the phone layout, logout and an expired session.
- App: vitest for `core/` and `player/hls.ts`; `app/e2e/smoke.e2e.cjs` drives the real thing (download → local playback → live
  update → offline reboot → controls → hidden settings gesture) and `app/e2e/live.e2e.cjs` plays real streams (HLS direct, RTMP
  through the server, a mixed loop, a dead camera skipped, the screensaver for a lone dead one).
- Admin e2e also covers streams (create, test, preview, add to a playlist, a user who cannot manage them and never sees the
  password).
- Release: pushing a tag `v*` builds the debug-signed APK (version from the tag) and attaches it to a draft release.
- Not verified here: live streams on an Android WebView, the APK on a device, and `server/install.sh` under systemd (it was run without systemd).
  Say so when reporting; do not claim them.

## Native player (`native/`)

- Exists because old Android WebViews (Chrome 74) are a constant source of breakage. Application id `net.reelstore.nativeplayer`
  (installs beside the WebView app), minSdk 23, signed with the same fixed debug key as `app/` (`../app/android/app/reelstore-debug.keystore`).
- **Pure logic is in `core/` and mirrors `app/src/core`** (`ManifestParser.kt` = `manifest.ts`, `Playlist.kt` = `playlist.ts`,
  `Priority.kt` = `priority.ts`, `Urls.kt` = `http.ts`/`playlists.ts`/backoff). **Change both sides together** when the contract
  changes; JVM tests in `native/app/src/test` (`CoreTest.kt`) run with `./gradlew testDebugUnitTest` (they use `org.json:json`
  because the JVM has no Android `org.json`).
- Layers: `sync/SyncEngine` (manifest -> download -> sha256/size check -> prune only when all is in place; persisted manifest never
  carries the priority) and `sync/UpdateSocket` (WebSocket `update` = fetch again, reconnect forever); `data/MediaStore` (files named by sha256,
  temp + rename); `ui/LoopController` + `ui/Slot` (two ExoPlayer layers, `TextureView` so they can be animated; 250 ms tick;
  streams: 8 s to become ready, 12 s stall, dead for 60 s; priority failure -> `onPriorityFailed` -> blocked 60 s);
  `ui/PlayerActivity` (kiosk window flags, 5-tap corner gesture, PIN dialog, optional controls); `ui/SettingsActivity` (AndroidX Preference,
  `res/xml/preferences.xml`).
- **Settings order is a rule**: Estado, Conexión, Contenido, Reproducción, Dispositivo, Seguridad, then the "Zona de riesgo"
  (clear stored content, reset, about) last; destructive actions always confirm and say what is lost. The WebView app's page
  follows the same order (`app/src/pages/SettingsPage.tsx`, checked by the smoke e2e).
- **Live streams on ExoPlayer** (`ui/Slot.kt`): HLS is read with our own `HlsMediaSource` whose extractor ignores the SCTE-35 stream (a direct TV channel crashed
  ExoPlayer with `IllegalStateException` in `SampleQueue.sampleMetadata`; media3 is 1.7.1). `DefaultDataSource` must stay (it reads stored `file://` videos), with longer
  HTTP timeouts. A video layer is **ready** when the player is READY and knows the picture size (a paused ExoPlayer may never draw the first frame). Going to the
  background pauses the players and coming back restarts live streams at the live edge (the time away must not count as a stall). The priority stream gets 25 s
  to start; **Estado shows its state** (none / starting / on air with the time it took / failed with the reason and where it was thrown): never a silent failure.
  If a source still cannot be played directly, "Convert on the server" (ffmpeg keeps only video and audio) is the fallback.
- **Settings screen** (`ui/SettingsActivity.kt`): system bars are shown there and the content is laid out between them (the player is immersive: `ui/SystemBars.kt`);
  header fixed; the keyboard hides the navigation island and the field scrolls above the save island; dialogs share the `RsDialog` theme; a view can only have one
  parent (keep the result of an action as data and rebuild the view on every render: a reused view crashed the app).
- **Remote-control details** (`Rs.focusable`, `SettingsActivity.linkActionFocus`): the focus ring is two-tone and the control grows 3 %, so no parent may clip it
  (`island()`/`card()` set `clipToPadding = false`); DOWN from the last control of a page goes to the save island (explicit `nextFocusDown`), not to "Volver";
  the side navigation has elevation above the page (otherwise the page paints over its shadow) and a margin on every side; a switch has a grey track when off and a ring.
- **Android TV**: leanback launcher and banner, remote keys in the player (Menu or long OK opens the settings; with "show controls" the D-pad and media keys drive it),
  focus rings (`Rs.focusable`), overscan margins, orientation not locked.
- **Kiosk lock** (`ui/Kiosk.kt`, `KioskAdminReceiver`, `core/Kiosk.kt`): lock task mode (no Home, Recents or status bar) for a dedicated tablet. Android only allows it when the
  app is the **device owner**, set once over USB: `adb shell dpm set-device-owner net.reelstore.nativeplayer/net.reelstore.player.KioskAdminReceiver` (tablet with no accounts
  added; Dispositivo shows the command and its state). Setting `kioskLock` (a draft key, saved like the rest; **it only counts with a PIN**: `kioskEffective`, so nobody gets locked in) -> `Kiosk.sync` on save and on every `onResume`. While locked, **Back asks the PIN**
  (`PlayerActivity.askExit`, same guard as the settings) and then releases and closes; without a PIN the switch is not offered (the card says why). "Dejar de ser kiosko" gives up ownership.
  Without ownership everything is a no-op. **Not verified on a device** (needs the ZC-328 / an emulator with a fresh device owner).
- **Playback log** (`PlayLog` in `ReelStoreApp.kt`, `LoopHost.onNote`, shown in Estado): the last 12 things the loop did - why each item gave way (video ended at X of Y ms, time up, failed, forced) and what was skipped or failed.
  A TV has no log to read; this is how "each video lasts 2 s" gets diagnosed on a device. **Not compiled here** (no Android SDK): CI compiles it.
- **Version code**: every APK (CI branch builds and releases) uses minutes since 1970, so any build installs over the previous one (run numbers are per workflow).
- Strings are Spanish in `res/values/strings.xml`; code and comments in English.
- **Not verified**: it compiles and its unit tests pass (also in CI: `native.yml`, `release.yml` attaches
  `reelstore-native-<tag>-debug.apk`), but it has **never been run on a device or emulator**. Say so when reporting.

## Desktop player (`desktop/`, branch `claude/desktop-player`)

- Rust (egui/eframe + **libmpv**, loaded at run time with `libloading`: the program starts and says what is missing, and a Windows build needs no import library).
  One crate: `src/core` is the **same pure logic** as `app/src/core` and `native/.../core` (manifest, playlist, priority, URLs, PIN, pairing: change them
  together; all three read `contract/`), `sync` (ureq + tungstenite, verified downloads, prune only when all is in place), `pair`, `store`, `settings`,
  `player/` (`looper` = `LoopController` as a pure state machine with fake layers and simulated time, `director` = what to play incl. the priority,
  `slot` = a real layer: libmpv for videos/streams, a decoded picture for images, `gl`/`transition` = the OpenGL drawing and `contract/transitions.json`),
  `ui/` (the "Cine" look from `design/generated/tokens.rs`, settings pages with the draft, PIN pad, linking dialog), `autostart`.
- **What bit us (keep these)**: libmpv leaves its own framebuffer bound and needs a clean GL state (no blending) before rendering, and its render context
  must be freed BEFORE the player and with the GL context current (otherwise the process aborts at exit); its default scalers drew a black picture on
  software OpenGL, so `profile=fast`; `glFinish` after each new video frame (without it the video showed black for seconds); the video texture comes out
  upside down (the quad flips it); egui may run the UI more than once per frame, so keyboard events must be **consumed**, not just read.
- Closing the app (Ctrl+Q, Alt+F4) asks the PIN when one is set; the settings are opened by 5 clicks in the top-right corner or F10.
- **Window behaviour**: the app opens as a **normal window** (system title bar: move, resize, maximise, close); the setting `fullscreen` ("Iniciar en pantalla completa", Dispositivo, default off) only says how it
  STARTS. Full screen has no title bar, so the player draws its own buttons (leave full screen, minimise, close) in the top-left when the pointer reaches the top edge (`window_bar` in `app.rs`;
  top-left because the top-right corner is the settings gesture; close goes through `request_quit`, so behind the PIN). F11 and those buttons switch for this run only and never save.
  `settings.json` carries `settingsVersion` (2): a file without it saved "full screen" back when that was the default, so it is read as the new default (a window) once (`Settings::from_json`).
  A normal window shows ONLY the system's buttons (two sets side by side confused people): the player's own appear only without a title bar. To go to full screen from a window: F11, the fourth control button, or the setting.
  The logo is embedded in the .exe (`desktop/build.rs` + `assets/reelstore.ico`, made by `assets/make-ico.py`; Windows host only) for Explorer, shortcuts, the taskbar and Alt+Tab; the window icon (`with_icon`) covers the running window.
  The buttons are macOS-style traffic lights (red close, yellow minimise, green back to a window); they show whenever the window has NO title bar (`undecorated`, tracked by us, not what the system reports).
  Some systems ignore the full-screen request (on Windows the window stayed small and borderless), so `keep_fullscreen` asks again once and then covers the monitor by hand (`fs_manual`).
  Never draw an icon with a font symbol (⏮ ⏸ ⏭ ⌫ ...): the fonts egui ships lack them and Windows showed empty squares. The controls, the window buttons and the PIN backspace are drawn with shapes.
  The mpv layers get small read-ahead caches and 2 decoder threads, and pictures are scaled to at most 3840 px, to keep memory down (two libmpv instances are kept alive on purpose).
  A live stream waiting hidden is opened AGAIN when the item on screen has under 9 s left (`STREAM_REFRESH_LEAD_MS`, `Slot::remaining_ms`) and only counts as ready after it has played ~1.5 s
  (`time-pos`; accepted anyway 3 s after its first frame): a source opened long before drifted from the live edge and froze when it appeared. The token field has Mostrar / Copiar (egui cannot copy from a hidden field).
  **Linux packaging** (`desktop/linux/`): the tarball carries `install.sh` (user install into `~/.local`, `--prefix`, `--uninstall`), `net.reelstore.player.desktop` and the hicolor icons
  (`assets/make-linux-icons.py`); the app id `net.reelstore.player` is the X11 `WM_CLASS` / Wayland app id, the `StartupWMClass` and the icon name, so the launcher joins window and icon (the autostart entry has them too).
  A Windows release build uses `windows_subsystem = "windows"` (no console beside it; the logs are only seen in debug builds).
  `REELSTORE_BAR=1` forces the bar (Xvfb has no window manager; `display.e2e.cjs` checks the bar and its Close button).
  **Not verified on Windows**: that leaving full screen restores the title bar there, and the manual cover.
- Tests: `cd desktop && cargo test` (core + contract fixtures, the sync engine against the real Node server, libmpv without a window, the loop with fake layers);
  `node e2e/display.e2e.cjs` runs the player on Xvfb (software OpenGL) and checks what is DRAWN from outside (ffmpeg `x11grab`): video and picture the right way
  up, a picture never cropped, the fade, a change pushed from the panel, the corner gesture + PIN, closing behind the PIN, an offline boot. It was flaky only
  when other processes of mine were competing for the CPU. `REELSTORE_MPV_LOG=1` prints libmpv's messages, `REELSTORE_DEBUG=1` the state of both layers.
- CI: `.github/workflows/desktop.yml` (Linux tests + e2e + tarball, Windows build + zip with `libmpv-2.dll`, attached to the draft release on a tag).
- **Not verified**: Windows (only built in CI), a physical screen, hardware decoding (`hwdec=auto-safe`; software GL was used here), start at login on either
  system, the Windows `libmpv-2.dll` download step of the workflow. The WebView/native Android apps are unchanged.

## Design system ("Cine") and settings behaviour

- The admin panel uses the same theme, an island sidebar (a floating bar on a phone) with one hue per page, and `RsAlert` instead of HeroUI `Alert`.

- **One source for colours**: `design/theme.css` (imported by the player and the panel) overrides HeroUI's variables (light and dark) and defines the brand tokens (`--rs-*`:
  gradients, island shadow, alert colours, one colour per settings section). `design/extract-tokens.cjs` reads the resolved values from the built
  app into `design/tokens.json`; `design/generate.cjs` writes Android resources (`tokens_colors.xml`, `tokens_dimens.xml`) and `design/generated/tokens.rs`.
  Never edit the generated files; `node design/generate.cjs --check` (CI `design.yml`) fails when they are stale. The design catalogue is the
  "ReelStore Design" artifact (concept, components, settings, Android, PIN).
- **Contrast rule**: filled controls use the solid tone (accent `#5b4bf0`, danger) so white text keeps 4.5:1; the vivid tone is for focus, gradients, tints.
- **Reusable components**: shared sources in `design/ui/` (`Island`, `RsAlert`, `HueBadge`), copied by `node design/sync-ui.cjs` into `app/src/components/rs/` and `admin/src/components/rs/` (never edit the copies; CI checks them); player-only: `SectionBadge`, `PinPad`, `PinSheet`; native `ui/rs/Rs.kt` (`Rs` builders) and
  `ui/rs/PinDialog.kt`. A new screen uses these, not ad-hoc styles.
- **Settings are a draft** (web `pages/SettingsPage.tsx` + `core/draft.ts`, native `ui/SettingsActivity.kt` + `core/SettingsDraft.kt`): sections are pages
  (Estado, Conexión, Contenido, Reproducción, Dispositivo, Seguridad); nothing is applied until "Guardar cambios"; "Descartar" restores; leaving with
  changes asks first; a dot marks sections with changes. Risky actions (clear content, reset) are not part of the draft: they apply at once and ask first.
- **PIN**: on-screen number pad (no system keyboard; the physical keyboard also works), 4 to 8 digits, three wrong tries lock it for 30 s, and the lock is
  stored on the device (`core/pin.ts`, `core/PinGuard.kt`, same rules and tests on both sides). Short screens (height <= 640) put the pad beside the text.
- Shared fixtures in `contract/` (playlist cases, manifest validation, transitions) are read by the TypeScript and Kotlin tests.
- Native screens have not been looked at on a device or emulator, and a JVM screenshot test (Robolectric) could not be set up here (its Android jar download is rate-limited): say so when reporting.
