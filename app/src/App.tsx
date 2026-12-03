import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Spinner } from "@heroui/react";
import { startEngine } from "./core/engine";
import { setImmersive } from "./core/kiosk";
import { keepScreenAwake, lockOrientation, unlockOrientation } from "./core/native";
import { buildPlaylist } from "./core/playlist";
import { activePriority, effectivePlaylist, PRIORITY_RETRY_MS, priorityPlayItem, takeoverChange } from "./core/priority";
import { PinGate } from "./pages/PinGate";
import { IdleScreen } from "./player/IdleScreen";
import { Player } from "./player/Player";
import { t } from "./i18n/es";
import { usePlayer } from "./store/player";
import { useSettings } from "./store/settings";

// Settings are rarely opened, so their UI is loaded on demand and stays out of the player's first paint.
const SettingsPage = lazy(() => import("./pages/SettingsPage"));

type Screen = "player" | "pin" | "settings";

const TAPS_TO_OPEN = 5;
const TAP_WINDOW_MS = 3000;

/** Invisible target in the top-right corner: five quick taps ask for the PIN (if any) and open the settings. */
function HotCorner({ onOpen }: { onOpen: () => void }) {
  const taps = useRef<number[]>([]);
  return (
    <button
      type="button"
      aria-label={t.player.settings}
      className="fixed top-0 right-0 z-30 h-24 w-24 cursor-default opacity-0"
      onPointerDown={(event) => {
        event.stopPropagation();
        const now = Date.now();
        taps.current = [...taps.current.filter((at) => now - at < TAP_WINDOW_MS), now];
        if (taps.current.length >= TAPS_TO_OPEN) {
          taps.current = [];
          onOpen();
        }
      }}
    />
  );
}

export default function App() {
  const settings = useSettings();
  const manifest = usePlayer((s) => s.manifest);
  const ready = usePlayer((s) => s.ready);
  const [screen, setScreen] = useState<Screen>(settings.serverUrl ? "player" : "settings");

  useEffect(() => startEngine(), []);
  useEffect(() => keepScreenAwake(), []);
  // The player owns the whole display; the settings and the PIN pad keep the system bars.
  useEffect(() => {
    void setImmersive(screen === "player");
  }, [screen]);
  useEffect(() => {
    if (screen === "player") void lockOrientation(settings.orientation);
    else void unlockOrientation();
  }, [screen, settings.orientation]);

  const playlist = useMemo(
    () =>
      buildPlaylist(manifest, {
        transitionMode: settings.transitionMode,
        forcedTransitionMs: settings.forcedTransitionMs,
        imageMs: settings.imageSeconds * 1000,
        ready,
      }),
    [manifest, ready, settings.transitionMode, settings.forcedTransitionMs, settings.imageSeconds],
  );

  // A priority stream replaces the playlist while the server says so (and until it fails to play).
  const blockedUntil = usePlayer((s) => s.priorityBlockedUntil);
  const [clock, setClock] = useState(0);
  const priority = useMemo(
    () => (settings.acceptPriority ? activePriority(manifest, blockedUntil, Date.now()) : null),
    // `clock` re-evaluates when a block runs out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [manifest, blockedUntil, settings.acceptPriority, clock],
  );
  useEffect(() => {
    const wait = blockedUntil - Date.now();
    if (wait <= 0) return;
    const timer = setTimeout(() => setClock((c) => c + 1), wait + 50);
    return () => clearTimeout(timer);
  }, [blockedUntil]);
  const played = useMemo(
    () => effectivePlaylist(playlist, priority ? priorityPlayItem(priority, settings.transitionMode, settings.forcedTransitionMs) : null),
    [playlist, priority, settings.transitionMode, settings.forcedTransitionMs],
  );
  // The player changes over at once (instead of after the current item) when a takeover starts with "now" or ends.
  const lastPriority = useRef(priority);
  const [switchEpoch, setSwitchEpoch] = useState(0);
  useEffect(() => {
    if (takeoverChange(lastPriority.current, priority)) setSwitchEpoch((n) => n + 1);
    lastPriority.current = priority;
  }, [priority]);
  const failPriority = useCallback(() => usePlayer.getState().set({ priorityBlockedUntil: Date.now() + PRIORITY_RETRY_MS }), []);

  if (screen === "settings") {
    return (
      <Suspense fallback={<div className="grid min-h-dvh place-items-center"><Spinner /></div>}>
        <SettingsPage onBack={() => setScreen("player")} />
      </Suspense>
    );
  }

  const openSettings = () => setScreen(settings.pin ? "pin" : "settings");

  return (
    <>
      {played.length > 0 ? (
        <Player playlist={played} switchEpoch={switchEpoch} onPriorityFailed={failPriority} serverUrl={settings.serverUrl} token={settings.token} muted={settings.muted} showControls={settings.showControls} showDots={settings.showDots} />
      ) : (
        <IdleScreen />
      )}
      <HotCorner onOpen={openSettings} />
      {screen === "pin" ? <PinGate pin={settings.pin} onSuccess={() => setScreen("settings")} onCancel={() => setScreen("player")} /> : null}
    </>
  );
}
