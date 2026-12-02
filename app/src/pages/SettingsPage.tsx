import { useEffect, useState } from "react";
import { Alert, AlertDialog, Button, Card, Checkbox, CheckboxGroup, Chip, Input, Label, ListBox, Select, Switch, TextField, useOverlayState } from "@heroui/react";
import { ArrowLeft, CheckCircle2, Plug, RefreshCw, RotateCcw, Save, Trash2 } from "lucide-react";
import { getJson, HttpError, isValidServerUrl, normalizeServerUrl, resolveUrl } from "../core/http";
import { parseManifest } from "../core/manifest";
import { mediaStore } from "../core/media";
import { autostartStatus, getKioskState, requestOverlayPermission, setAutostart, type KioskState } from "../core/kiosk";
import { fetchPlaylists, manifestQuery, type PlaylistInfo } from "../core/playlists";
import { ORIENTATIONS, TRANSITION_TYPES, type Orientation, type TransitionType } from "../core/types";
import { fmt, t } from "../i18n/es";
import { usePlayer } from "../store/player";
import { DEFAULT_SETTINGS, useSettings, type ThemePref } from "../store/settings";

interface Option<V extends string> {
  value: V;
  label: string;
}

function Choice<V extends string>({ label, help, value, options, onChange }: {
  label: string;
  help?: string;
  value: V;
  options: readonly Option<V>[];
  onChange: (value: V) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}</span>
      <Select selectedKey={value} onSelectionChange={(key) => onChange(String(key) as V)} aria-label={label} className="w-full">
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {options.map((o) => (
              <ListBox.Item key={o.value} id={o.value} textValue={o.label}>
                {o.label}
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
      {help ? <p className="text-xs text-[var(--muted)]">{help}</p> : null}
    </div>
  );
}

function Toggle({ label, help, checked, onChange }: { label: string; help?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex flex-col gap-1">
      {/* The knob must be inside Switch.Content (the <label>): outside it, tapping the knob does nothing. */}
      <Switch isSelected={checked} onChange={onChange} aria-label={label}>
        <Switch.Content className="flex items-center gap-3">
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <span className="text-sm font-medium">{label}</span>
        </Switch.Content>
      </Switch>
      {help ? <p className="text-xs text-[var(--muted)]">{help}</p> : null}
    </div>
  );
}

function NumberField({ label, help, value, min, max, onChange }: {
  label: string;
  help?: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <TextField
      value={text}
      onChange={(v) => {
        setText(v);
        const n = Number(v);
        if (Number.isInteger(n) && n >= min && n <= max) onChange(n);
      }}
      isInvalid={!(Number.isInteger(Number(text)) && Number(text) >= min && Number(text) <= max)}
      inputMode="numeric"
    >
      <Label>{label}</Label>
      <Input />
      {help ? <p className="text-xs text-[var(--muted)]">{help}</p> : null}
    </TextField>
  );
}

type TestResult = { ok: boolean; text: string } | null;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <Card.Content className="flex flex-col gap-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {children}
      </Card.Content>
    </Card>
  );
}

function Confirm({ state, title, body, action, onConfirm }: {
  state: ReturnType<typeof useOverlayState>;
  title: string;
  body: string;
  action: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog isOpen={state.isOpen} onOpenChange={state.setOpen}>
      <AlertDialog.Backdrop>
        <AlertDialog.Container>
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{title}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{body}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button variant="tertiary" onPress={state.close}>{t.settings.cancel}</Button>
              <Button
                variant="danger"
                onPress={() => {
                  state.close();
                  onConfirm();
                }}
              >
                {action}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}

export default function SettingsPage({ onBack }: { onBack: () => void }) {
  const settings = useSettings();
  const player = usePlayer();
  const confirm = useOverlayState();
  const confirmReset = useOverlayState();

  // Deletes every stored file; the sync downloads what the server still needs right after.
  const clearContent = async () => {
    if (mediaStore) for (const sha of await mediaStore.keys()) await mediaStore.delete(sha);
    usePlayer.getState().set({ ready: new Set() });
    window.location.reload();
  };
  const resetSettings = () => {
    useSettings.setState({ ...DEFAULT_SETTINGS });
    setUrl("");
    setToken("");
  };

  const [url, setUrl] = useState(settings.serverUrl);
  const [token, setToken] = useState(settings.token);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult>(null);
  const urlValid = isValidServerUrl(url);
  const dirty = normalizeServerUrl(url) !== settings.serverUrl || token.trim() !== settings.token;

  const save = () => {
    if (!urlValid) return;
    settings.update({ serverUrl: normalizeServerUrl(url), token: token.trim() });
    setUrl(normalizeServerUrl(url));
  };

  const test = async () => {
    if (!urlValid) return;
    setTesting(true);
    setResult(null);
    try {
      const manifest = parseManifest(
        await getJson(resolveUrl(normalizeServerUrl(url), `/api/v1/manifest?${manifestQuery(settings.orientation, settings.carouselIds)}`), { token: token.trim() }),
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

  // The playlists this screen may choose from, loaded from the server with the SAVED address/token/format.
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

  // The device's own options (start on boot, display over other apps): only exist inside the Android app.
  const [kiosk, setKiosk] = useState<KioskState | null>(null);
  useEffect(() => {
    const read = () => void getKioskState().then(setKiosk);
    read();
    // The permission is granted on a system screen; read it again when the person comes back.
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, []);

  const wanted = new Set(player.manifest?.carousels.flatMap((c) => c.items.flatMap((i) => (i.type === "stream" ? [] : [i.sha256]))));
  const statusLabel = { idle: t.settings.statusIdle, syncing: t.settings.statusSyncing, online: t.settings.statusOnline, offline: t.settings.statusOffline }[player.status];

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-5 pt-safe pb-safe lg:px-6">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight">{t.settings.title}</h1>
          <p className="text-sm text-[var(--muted)]">{t.settings.subtitle}</p>
        </div>
        <Button variant="secondary" onPress={onBack} isDisabled={!settings.serverUrl || dirty} aria-label={t.settings.back}>
          <ArrowLeft size={18} aria-hidden />
          {t.settings.back}
        </Button>
      </div>
      {!settings.serverUrl ? <Alert status="accent"><Alert.Content><Alert.Description>{t.settings.backNeedsServer}</Alert.Description></Alert.Content></Alert> : null}

      <Section title={t.settings.statusTitle}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-[var(--muted)]">{t.settings.status}</dt>
          <dd><Chip size="sm" color={player.status === "online" ? "success" : player.status === "offline" ? "danger" : "default"}>{statusLabel}</Chip></dd>
          <dt className="text-[var(--muted)]">{t.settings.live}</dt>
          <dd className="flex items-center gap-1">{player.live ? <CheckCircle2 size={16} aria-hidden /> : null}{player.live ? t.settings.yes : t.settings.no}</dd>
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
      </Section>

      <Section title={t.settings.connection}>
        <TextField value={url} onChange={setUrl} isInvalid={url !== "" && !urlValid} autoComplete="off">
          <Label>{t.settings.serverUrl}</Label>
          <Input placeholder={t.settings.serverUrlPlaceholder} inputMode="url" />
          {url !== "" && !urlValid ? <p className="text-xs text-[var(--danger)]">{t.settings.serverUrlInvalid}</p> : null}
        </TextField>
        <TextField value={token} onChange={setToken} autoComplete="off">
          <Label>{t.settings.token}</Label>
          <Input type="password" />
        </TextField>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onPress={save} isDisabled={!urlValid || !dirty}>
            <Save size={18} aria-hidden />
            Guardar
          </Button>
          <Button variant="secondary" onPress={() => void test()} isDisabled={!urlValid || testing}>
            <Plug size={18} aria-hidden />
            {testing ? t.settings.testing : t.settings.test}
          </Button>
        </div>
        {result ? (
          <Alert status={result.ok ? "success" : "danger"}>
            <Alert.Content>
              <Alert.Description>{result.text}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}
      </Section>

      <Section title={t.settings.content}>
        <Choice<Orientation>
          label={t.settings.orientation}
          help={t.settings.orientationHelp}
          value={settings.orientation}
          options={ORIENTATIONS.map((o) => ({ value: o, label: t.settings[o] }))}
          onChange={(orientation) => settings.update({ orientation })}
        />
        <Toggle label={t.settings.acceptPriority} help={t.settings.acceptPriorityHelp} checked={settings.acceptPriority} onChange={(acceptPriority) => settings.update({ acceptPriority })} />
        <NumberField label={t.settings.pollSeconds} help={t.settings.pollHelp} value={settings.pollSeconds} min={10} max={3600} onChange={(pollSeconds) => settings.update({ pollSeconds })} />
      </Section>

      <Section title={t.settings.playlist}>
        <p className="text-xs text-[var(--muted)]">{t.settings.playlistHelp}</p>
        {playlistState !== "idle" && playlistState !== "loading" ? (
          <Alert status="danger">
            <Alert.Content>
              <Alert.Description>{fmt(t.settings.playlistFailed, { detail: playlistState.error })}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}
        {playlists && playlists.length === 0 && playlistState === "idle" ? <p className="text-sm text-[var(--muted)]">{t.settings.playlistNone}</p> : null}
        {playlists && playlists.length > 0 ? (
          <CheckboxGroup value={settings.carouselIds} onChange={(carouselIds) => settings.update({ carouselIds })} aria-label={t.settings.playlist}>
            {[
              ...playlists,
              // A saved choice the server no longer offers stays visible so it can be unticked.
              ...settings.carouselIds.filter((id) => !playlists.some((p) => p.id === id)).map((id): PlaylistInfo => ({ id, name: id, orientation: "any", items: 0 })),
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
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onPress={() => void loadPlaylists()} isDisabled={!settings.serverUrl || playlistState === "loading"}>
            <RefreshCw size={18} aria-hidden />
            {playlistState === "loading" ? t.settings.playlistLoading : t.settings.playlistLoad}
          </Button>
          <Button variant="tertiary" onPress={() => settings.update({ carouselIds: [] })} isDisabled={settings.carouselIds.length === 0}>
            {t.settings.playlistAll}
          </Button>
        </div>
      </Section>

      <Section title={t.settings.playback}>
        <Toggle label={t.settings.showControls} help={t.settings.showControlsHelp} checked={settings.showControls} onChange={(showControls) => settings.update({ showControls })} />
        <Toggle label={t.settings.sound} help={t.settings.soundHelp} checked={!settings.muted} onChange={(sound) => settings.update({ muted: !sound })} />
        <Toggle label={t.settings.showDots} help={t.settings.showDotsHelp} checked={settings.showDots} onChange={(showDots) => settings.update({ showDots })} />
        <Choice<"server" | TransitionType>
          label={t.settings.transition}
          help={t.settings.transitionHelp}
          value={settings.transitionMode}
          options={[{ value: "server", label: t.settings.transitionServer }, ...TRANSITION_TYPES.map((v) => ({ value: v, label: t.settings.transitions[v] }))]}
          onChange={(transitionMode) => settings.update({ transitionMode })}
        />
        {settings.transitionMode !== "server" && settings.transitionMode !== "none" ? (
          <NumberField label={t.settings.transitionMs} value={settings.forcedTransitionMs} min={100} max={5000} onChange={(forcedTransitionMs) => settings.update({ forcedTransitionMs })} />
        ) : null}
        <NumberField label={t.settings.imageSeconds} help={t.settings.imageSecondsHelp} value={settings.imageSeconds} min={1} max={600} onChange={(imageSeconds) => settings.update({ imageSeconds })} />
      </Section>

      {kiosk ? (
        <Section title={t.settings.device}>
          <Toggle
            label={t.settings.autostart}
            help={t.settings.autostartHelp}
            checked={kiosk.autostart}
            onChange={(enabled) => void setAutostart(enabled).then((next) => next && setKiosk(next))}
          />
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
          {autostartStatus(kiosk) === "needs-permission" ? (
            <Alert status="warning">
              <Alert.Content>
                <Alert.Description>{t.settings.overlayWarning}</Alert.Description>
              </Alert.Content>
            </Alert>
          ) : null}
        </Section>
      ) : null}

      <Section title={t.settings.security}>
        <TextField value={settings.pin} onChange={(pin) => settings.update({ pin: pin.replace(/\D/g, "").slice(0, 8) })} autoComplete="off">
          <Label>{t.settings.pin}</Label>
          <Input type="password" inputMode="numeric" />
          <p className="text-xs text-[var(--muted)]">{t.settings.pinHelp}</p>
        </TextField>
        <Choice<ThemePref>
          label={t.settings.theme}
          value={settings.theme}
          options={[
            { value: "system", label: t.settings.themeSystem },
            { value: "light", label: t.settings.themeLight },
            { value: "dark", label: t.settings.themeDark },
          ]}
          onChange={(theme) => settings.update({ theme })}
        />
      </Section>


      <Card className="border border-[var(--danger)]">
        <Card.Content className="flex flex-col gap-4">
          <h2 className="text-base font-semibold text-[var(--danger)]">{t.settings.danger}</h2>
          <p className="text-xs text-[var(--muted)]">{t.settings.dangerHelp}</p>
          <div className="flex flex-col gap-1">
            <div>
              <Button variant="danger-soft" onPress={() => confirm.open()}>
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
        </Card.Content>
      </Card>

      <Confirm state={confirm} title={t.settings.clearContent} body={t.settings.clearContentConfirm} action={t.settings.clearContent} onConfirm={() => void clearContent()} />
      <Confirm state={confirmReset} title={t.settings.resetSettings} body={t.settings.resetSettingsConfirm} action={t.settings.resetSettings} onConfirm={resetSettings} />
    </main>
  );
}
