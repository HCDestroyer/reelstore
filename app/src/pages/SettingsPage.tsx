import { useEffect, useMemo, useRef, useState } from "react";
import { AlertDialog, Button, Checkbox, CheckboxGroup, Chip, Input, Label, TextField, useOverlayState } from "@heroui/react";
import { ArrowLeft, Plug, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { PinSheet } from "../components/rs/PinSheet";
import { PinPad, type PinStatus } from "../components/rs/PinPad";
import { RsAlert } from "../components/rs/RsAlert";
import { changedKeys, changedSections, type Draft, type SettingsSection } from "../core/draft";
import { getJson, HttpError, isValidServerUrl, normalizeServerUrl, resolveUrl } from "../core/http";
import { autostartStatus, getKioskState, requestOverlayPermission, setAutostart, type KioskState } from "../core/kiosk";
import { parseManifest } from "../core/manifest";
import { mediaStore } from "../core/media";
import { pinLengthOk } from "../core/pin";
import { fetchPlaylists, manifestQuery, type PlaylistInfo } from "../core/playlists";
import { ORIENTATIONS, TRANSITION_TYPES, type Orientation, type TransitionType } from "../core/types";
import { fmt, t } from "../i18n/es";
import { usePlayer } from "../store/player";
import { DEFAULT_SETTINGS, useSettings, type Settings, type ThemePref } from "../store/settings";
import { Choice, ChangedTag, Confirm, Group, NumberField, Toggle } from "./settings/ui";
import { ActionIsland, Nav } from "./settings/Shell";
import { SectionBadge } from "../components/rs/SectionBadge";

const draftOf = (s: Settings, autostart: boolean): Draft => ({
  serverUrl: s.serverUrl,
  token: s.token,
  orientation: s.orientation,
  carouselIds: s.carouselIds,
  acceptPriority: s.acceptPriority,
  pollSeconds: s.pollSeconds,
  showControls: s.showControls,
  muted: s.muted,
  showDots: s.showDots,
  transitionMode: s.transitionMode,
  forcedTransitionMs: s.forcedTransitionMs,
  imageSeconds: s.imageSeconds,
  pin: s.pin,
  theme: s.theme,
  autostart,
});

type TestResult = { ok: boolean; text: string } | null;

/** Sets a new PIN with the on-screen pad. Nothing is stored until "Guardar cambios". */
function PinEditor({ onUse, onCancel }: { onUse: (pin: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState("");
  const status: PinStatus = "idle";
  return (
    <PinSheet
      label={t.pin.newTitle}
      header={
        <div className="text-center short:text-left">
          <h2 className="text-xl font-bold tracking-tight">{t.pin.newTitle}</h2>
          <p className="text-[13px] text-[var(--muted)]">{t.pin.newHelp}</p>
        </div>
      }
      pad={<PinPad value={value} onChange={setValue} onSubmit={() => pinLengthOk(value) && onUse(value)} onCancel={onCancel} status={status} />}
      actions={
        <>
          <Button variant="secondary" className="h-12 flex-1 rounded-3xl" onPress={onCancel}>{t.pin.cancel}</Button>
          <Button variant="primary" className="h-12 flex-[2] rounded-3xl font-bold" style={{ backgroundImage: "var(--rs-save-gradient)" }} isDisabled={!pinLengthOk(value)} onPress={() => onUse(value)}>
            {t.pin.confirmNew}
          </Button>
        </>
      }
    />
  );
}

export default function SettingsPage({ onBack }: { onBack: () => void }) {
  const settings = useSettings();
  const player = usePlayer();

  // The device's own options (start on boot, display over other apps): only exist inside the Android app.
  const [kiosk, setKiosk] = useState<KioskState | null>(null);
  useEffect(() => {
    const read = () => void getKioskState().then(setKiosk);
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, []);

  const saved = useMemo(() => draftOf(settings, kiosk?.autostart ?? false), [settings, kiosk?.autostart]);
  const [draft, setDraft] = useState<Draft>(saved);
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const kioskSynced = useRef(false);
  useEffect(() => {
    if (kiosk && !kioskSynced.current) {
      kioskSynced.current = true;
      setDraft((d) => ({ ...d, autostart: kiosk.autostart }));
    }
  }, [kiosk]);

  const keys = changedKeys(saved, draft);
  const dirtySections = useMemo(() => changedSections(keys), [keys.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const has = (k: keyof Draft) => keys.includes(k);
  const urlValid = draft.serverUrl === "" || isValidServerUrl(draft.serverUrl);
  const canSave = urlValid && keys.length > 0;

  const [page, setPage] = useState<SettingsSection>(settings.serverUrl ? "estado" : "conexion");
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => {
    if (!justSaved) return;
    const timer = setTimeout(() => setJustSaved(false), 2200);
    return () => clearTimeout(timer);
  }, [justSaved]);

  const save = async () => {
    if (!canSave) return;
    const { autostart, ...rest } = draft;
    const url = normalizeServerUrl(rest.serverUrl);
    settings.update({ ...rest, serverUrl: url, token: rest.token.trim() });
    let nextAutostart = saved.autostart;
    if (autostart !== saved.autostart) {
      const next = await setAutostart(autostart);
      if (next) {
        setKiosk(next);
        nextAutostart = next.autostart;
      }
    }
    setDraft({ ...draft, serverUrl: url, token: rest.token.trim(), autostart: nextAutostart });
    setJustSaved(true);
  };
  const discard = () => setDraft(saved);

  // Leaving with unsaved changes asks first.
  const leave = useOverlayState();
  const requestBack = () => (keys.length > 0 ? leave.open() : onBack());

  // ---- Conexión: test with what is typed now
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult>(null);
  const test = async () => {
    if (!isValidServerUrl(draft.serverUrl)) return;
    setTesting(true);
    setResult(null);
    try {
      const manifest = parseManifest(
        await getJson(resolveUrl(normalizeServerUrl(draft.serverUrl), `/api/v1/manifest?${manifestQuery(draft.orientation, draft.carouselIds)}`), { token: draft.token.trim() }),
      );
      const items = manifest.carousels.reduce((n, c) => n + c.items.length, 0);
      setResult({ ok: true, text: fmt(t.settings.testOk, { carousels: manifest.carousels.length, items }) });
    } catch (error) {
      const auth = error instanceof HttpError && error.status === 401;
      setResult({ ok: false, text: auth ? t.settings.testAuth : fmt(t.settings.testFail, { detail: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setTesting(false);
    }
  };

  // ---- Contenido: the playlists this screen may choose from (loaded with the SAVED address, token and format)
  const [playlists, setPlaylists] = useState<PlaylistInfo[] | null>(null);
  const [playlistState, setPlaylistState] = useState<"idle" | "loading" | { error: string }>("idle");
  const loadPlaylists = async (signal?: AbortSignal) => {
    if (!settings.serverUrl) return;
    setPlaylistState("loading");
    try {
      setPlaylists(await fetchPlaylists(settings.serverUrl, settings.token, settings.orientation, signal));
      setPlaylistState("idle");
    } catch (error) {
      if (signal?.aborted) return;
      setPlaylistState({ error: error instanceof Error ? error.message : String(error) });
    }
  };
  useEffect(() => {
    const controller = new AbortController();
    void loadPlaylists(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.serverUrl, settings.token, settings.orientation]);

  // ---- Seguridad
  const [pinEditor, setPinEditor] = useState(false);
  const confirmClear = useOverlayState();
  const confirmReset = useOverlayState();
  const clearContent = async () => {
    if (mediaStore) for (const sha of await mediaStore.keys()) await mediaStore.delete(sha);
    usePlayer.getState().set({ ready: new Set() });
    window.location.reload();
  };
  const resetSettings = () => {
    useSettings.setState({ ...DEFAULT_SETTINGS });
    setDraft(draftOf(DEFAULT_SETTINGS, saved.autostart));
    setResult(null);
  };

  const wanted = new Set(player.manifest?.carousels.flatMap((c) => c.items.flatMap((i) => (i.type === "stream" ? [] : [i.sha256]))));
  const statusLabel = { idle: t.settings.statusIdle, syncing: t.settings.statusSyncing, online: t.settings.statusOnline, offline: t.settings.statusOffline }[player.status];

  return (
    <div className="min-h-dvh pt-safe pb-safe lg:flex lg:gap-4 lg:p-4">
      <Nav page={page} onPage={setPage} dirty={dirtySections} onBack={requestBack} />

      <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 pb-52 pt-5 lg:px-6 lg:pb-32">
        {/* The header stays put while the page scrolls (negative margins let its background reach the screen edges). */}
        <header className="sticky top-0 z-10 -mx-4 flex items-start gap-3 border-b border-[var(--border)] bg-[var(--background)] px-4 pb-3 pt-3 lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:px-0 lg:pb-0 lg:pt-0">
          <SectionBadge section={page} size={40} />
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold tracking-tight">{t.settings.sections[page]}</h1>
            <p className="text-sm text-[var(--muted)]">{t.settings.sectionHelp[page]}</p>
          </div>
          <Button variant="secondary" className="lg:hidden" onPress={requestBack} isDisabled={!settings.serverUrl} aria-label={t.settings.back}>
            <ArrowLeft size={18} aria-hidden />
          </Button>
        </header>
        {!settings.serverUrl ? <RsAlert kind="info" title={t.settings.backNeedsServer} /> : null}

        {page === "estado" ? (
          <Group>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-sm">
              <dt className="text-[var(--muted)]">{t.settings.sections.estado}</dt>
              <dd><Chip size="sm" color={player.status === "online" ? "success" : player.status === "offline" ? "danger" : "default"}>{statusLabel}</Chip></dd>
              <dt className="text-[var(--muted)]">{t.settings.live}</dt>
              <dd>{player.live ? t.settings.yes : t.settings.no}</dd>
              <dt className="text-[var(--muted)]">{t.settings.lastSync}</dt>
              <dd className="tabular">{player.lastSyncAt ? new Date(player.lastSyncAt).toLocaleString() : t.settings.never}</dd>
              <dt className="text-[var(--muted)]">{t.settings.stored}</dt>
              <dd className="tabular">{player.ready.size} / {wanted.size}</dd>
              {player.error ? (
                <>
                  <dt className="text-[var(--muted)]">{t.settings.lastError}</dt>
                  <dd className="min-w-0 break-words font-mono text-xs">{player.error}</dd>
                </>
              ) : null}
            </dl>
          </Group>
        ) : null}

        {page === "conexion" ? (
          <Group>
            <TextField value={draft.serverUrl} onChange={(serverUrl) => patch({ serverUrl })} isInvalid={!urlValid} autoComplete="off">
              <Label className="flex items-center gap-2">{t.settings.serverUrl}<ChangedTag show={has("serverUrl")} /></Label>
              <Input placeholder={t.settings.serverUrlPlaceholder} inputMode="url" />
              {!urlValid ? <p className="text-xs text-[var(--danger)]">{t.settings.serverUrlInvalid}</p> : null}
            </TextField>
            <TextField value={draft.token} onChange={(token) => patch({ token })} autoComplete="off">
              <Label className="flex items-center gap-2">{t.settings.token}<ChangedTag show={has("token")} /></Label>
              <Input type="password" />
            </TextField>
            <div>
              <Button variant="secondary" onPress={() => void test()} isDisabled={!isValidServerUrl(draft.serverUrl) || draft.serverUrl === "" || testing}>
                <Plug size={18} aria-hidden />
                {testing ? t.settings.testing : t.settings.test}
              </Button>
            </div>
            {result ? <RsAlert kind={result.ok ? "success" : "danger"} title={result.ok ? t.settings.statusOnline : t.settings.statusOffline}>{result.text}</RsAlert> : null}
          </Group>
        ) : null}

        {page === "contenido" ? (
          <>
            <Group>
              <Choice<Orientation>
                label={t.settings.orientation}
                help={t.settings.orientationHelp}
                value={draft.orientation}
                options={ORIENTATIONS.map((o) => ({ value: o, label: t.settings[o] }))}
                onChange={(orientation) => patch({ orientation })}
                changed={has("orientation")}
              />
              <Toggle label={t.settings.acceptPriority} help={t.settings.acceptPriorityHelp} checked={draft.acceptPriority} onChange={(acceptPriority) => patch({ acceptPriority })} changed={has("acceptPriority")} />
              <NumberField label={t.settings.pollSeconds} help={t.settings.pollHelp} value={draft.pollSeconds} min={10} max={3600} onChange={(pollSeconds) => patch({ pollSeconds })} changed={has("pollSeconds")} />
            </Group>
            <Group title={t.settings.playlist}>
              <p className="text-xs text-[var(--muted)]">{t.settings.playlistHelp}</p>
              {playlistState !== "idle" && playlistState !== "loading" ? <RsAlert kind="danger" title={fmt(t.settings.playlistFailed, { detail: playlistState.error })} /> : null}
              {playlists && playlists.length === 0 && playlistState === "idle" ? <p className="text-sm text-[var(--muted)]">{t.settings.playlistNone}</p> : null}
              {playlists && playlists.length > 0 ? (
                <CheckboxGroup value={draft.carouselIds} onChange={(carouselIds) => patch({ carouselIds })} aria-label={t.settings.playlist}>
                  {[
                    ...playlists,
                    // A saved choice the server no longer offers stays visible so it can be unticked.
                    ...draft.carouselIds.filter((id) => !playlists.some((p) => p.id === id)).map((id): PlaylistInfo => ({ id, name: id, orientation: "any", items: 0 })),
                  ].map((p) => {
                    const missing = !playlists.some((x) => x.id === p.id);
                    return (
                      <Checkbox key={p.id} value={p.id}>
                        <Checkbox.Content>
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                          <span className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium">{p.name}</span>
                            {missing ? (
                              <Chip size="sm" color="danger">{t.settings.playlistMissing}</Chip>
                            ) : (
                              <>
                                <Chip size="sm">{p.orientation === "any" ? t.settings.playlistAny : t.settings[p.orientation]}</Chip>
                                <span className="text-xs text-[var(--muted)]">{fmt(t.settings.playlistItems, { n: p.items })}</span>
                              </>
                            )}
                          </span>
                        </Checkbox.Content>
                      </Checkbox>
                    );
                  })}
                </CheckboxGroup>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" onPress={() => void loadPlaylists()} isDisabled={!settings.serverUrl || playlistState === "loading"}>
                  <RefreshCw size={18} aria-hidden />
                  {playlistState === "loading" ? t.settings.playlistLoading : t.settings.playlistLoad}
                </Button>
                <Button variant="tertiary" onPress={() => patch({ carouselIds: [] })} isDisabled={draft.carouselIds.length === 0}>
                  {t.settings.playlistAll}
                </Button>
                <ChangedTag show={has("carouselIds")} />
              </div>
            </Group>
          </>
        ) : null}

        {page === "reproduccion" ? (
          <Group>
            <Toggle label={t.settings.showControls} help={t.settings.showControlsHelp} checked={draft.showControls} onChange={(showControls) => patch({ showControls })} changed={has("showControls")} />
            <Toggle label={t.settings.sound} help={t.settings.soundHelp} checked={!draft.muted} onChange={(sound) => patch({ muted: !sound })} changed={has("muted")} />
            <Toggle label={t.settings.showDots} help={t.settings.showDotsHelp} checked={draft.showDots} onChange={(showDots) => patch({ showDots })} changed={has("showDots")} />
            <Choice<"server" | TransitionType>
              label={t.settings.transition}
              help={t.settings.transitionHelp}
              value={draft.transitionMode}
              options={[{ value: "server", label: t.settings.transitionServer }, ...TRANSITION_TYPES.map((v) => ({ value: v, label: t.settings.transitions[v] }))]}
              onChange={(transitionMode) => patch({ transitionMode })}
              changed={has("transitionMode")}
            />
            {draft.transitionMode !== "server" && draft.transitionMode !== "none" ? (
              <NumberField label={t.settings.transitionMs} value={draft.forcedTransitionMs} min={100} max={5000} onChange={(forcedTransitionMs) => patch({ forcedTransitionMs })} changed={has("forcedTransitionMs")} />
            ) : null}
            <NumberField label={t.settings.imageSeconds} help={t.settings.imageSecondsHelp} value={draft.imageSeconds} min={1} max={600} onChange={(imageSeconds) => patch({ imageSeconds })} changed={has("imageSeconds")} />
          </Group>
        ) : null}

        {page === "dispositivo" ? (
          kiosk ? (
            <Group>
              <Toggle label={t.settings.autostart} help={t.settings.autostartHelp} checked={draft.autostart} onChange={(autostart) => patch({ autostart })} changed={has("autostart")} />
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm font-medium">{t.settings.overlay}</span>
                  <Chip size="sm" color={!kiosk.overlayRequired || kiosk.overlayGranted ? "success" : "danger"}>
                    {!kiosk.overlayRequired ? t.settings.overlayNotNeeded : kiosk.overlayGranted ? t.settings.overlayGranted : t.settings.overlayMissing}
                  </Chip>
                  {kiosk.overlayRequired && !kiosk.overlayGranted ? (
                    <Button size="sm" variant="secondary" onPress={() => void requestOverlayPermission()}>
                      {t.settings.overlayGrant}
                    </Button>
                  ) : null}
                </div>
                <p className="text-xs text-[var(--muted)]">{t.settings.overlayHelp}</p>
              </div>
              {autostartStatus({ ...kiosk, autostart: draft.autostart }) === "needs-permission" ? <RsAlert kind="warning" title={t.settings.overlay}>{t.settings.overlayWarning}</RsAlert> : null}
            </Group>
          ) : (
            <RsAlert kind="info" title={t.settings.sections.dispositivo}>{t.settings.deviceWebOnly}</RsAlert>
          )
        ) : null}

        {page === "seguridad" ? (
          <>
            <Group>
              <div className="flex flex-col gap-2">
                <span className="flex items-center gap-2 text-sm font-medium">{t.settings.pin}<ChangedTag show={has("pin")} /></span>
                <div className="flex flex-wrap items-center gap-2">
                  <Chip size="sm" color={draft.pin ? "success" : "default"}>{draft.pin ? t.settings.pinOn : t.settings.pinOff}</Chip>
                  <Button variant="secondary" onPress={() => setPinEditor(true)}>{draft.pin ? t.settings.changePin : t.settings.setPin}</Button>
                  {draft.pin ? <Button variant="tertiary" onPress={() => patch({ pin: "" })}>{t.settings.removePin}</Button> : null}
                </div>
                <p className="text-xs text-[var(--muted)]">{t.settings.pinHelp}</p>
              </div>
              <Choice<ThemePref>
                label={t.settings.theme}
                value={draft.theme}
                options={[
                  { value: "system", label: t.settings.themeSystem },
                  { value: "light", label: t.settings.themeLight },
                  { value: "dark", label: t.settings.themeDark },
                ]}
                onChange={(theme) => patch({ theme })}
                changed={has("theme")}
              />
            </Group>
            <section className="flex flex-col gap-4 rounded-3xl border border-[var(--rs-seguridad)] bg-[var(--surface)] p-5">
              <div>
                <h2 className="text-base font-semibold text-[var(--rs-seguridad)]">{t.settings.danger}</h2>
                <p className="text-xs text-[var(--muted)]">{t.settings.dangerApplies}</p>
              </div>
              <div className="flex flex-col gap-1">
                <div>
                  <Button variant="danger-soft" onPress={() => confirmClear.open()}>
                    <Trash2 size={18} aria-hidden />
                    {t.settings.clearContent}
                  </Button>
                </div>
                <p className="text-xs text-[var(--muted)]">{t.settings.clearContentHelp}</p>
              </div>
              <div className="flex flex-col gap-1">
                <div>
                  <Button variant="danger-soft" onPress={() => confirmReset.open()}>
                    <RotateCcw size={18} aria-hidden />
                    {t.settings.resetSettings}
                  </Button>
                </div>
                <p className="text-xs text-[var(--muted)]">{t.settings.resetSettingsHelp}</p>
              </div>
            </section>
          </>
        ) : null}
      </main>

      <ActionIsland count={keys.length} saved={justSaved} canSave={canSave} onDiscard={discard} onSave={() => void save()} />

      {pinEditor ? <PinEditor onUse={(pin) => { patch({ pin }); setPinEditor(false); }} onCancel={() => setPinEditor(false)} /> : null}

      <Confirm state={confirmClear} title={t.settings.clearContent} body={t.settings.clearContentConfirm} action={t.settings.clearContent} onConfirm={() => void clearContent()} />
      <Confirm state={confirmReset} title={t.settings.resetSettings} body={t.settings.resetSettingsConfirm} action={t.settings.resetSettings} onConfirm={resetSettings} />

      <AlertDialog isOpen={leave.isOpen} onOpenChange={leave.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="warning" />
                <AlertDialog.Heading>{t.settings.leaveTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{t.settings.leaveBody}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={leave.close}>{t.settings.leaveStay}</Button>
                <Button variant="danger-soft" onPress={() => { leave.close(); onBack(); }}>{t.settings.leaveDiscard}</Button>
                <Button variant="primary" isDisabled={!canSave} onPress={() => { leave.close(); void save().then(onBack); }}>{t.settings.leaveSave}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}
