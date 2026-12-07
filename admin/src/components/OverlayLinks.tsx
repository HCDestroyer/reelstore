import { useState } from "react";
import { RsAlert } from "./rs/RsAlert";
import { AlertDialog, Button, Chip, Input, Label, Switch, TextField, toast, useOverlayState, type UseOverlayStateReturn } from "@heroui/react";
import { Copy, KeyRound } from "lucide-react";
import { api, ApiError } from "../api";
import { useBackToClose } from "../hooks/useBackToClose";
import { t } from "../i18n/es";
import { baseProblem, defaultBase, overlayLinks, triggerLinks } from "../overlays";
import type { Overlay } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { SelectField } from "./SelectField";

const BASE_KEY = "reelstore.overlayBase";
const readBase = (): string => {
  try {
    return localStorage.getItem(BASE_KEY) || defaultBase();
  } catch {
    return defaultBase();
  }
};

/** Copies text; where the clipboard API is not available (an http page) it falls back to selecting a hidden field. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement("textarea");
    field.value = text;
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    const ok = document.execCommand("copy");
    field.remove();
    return ok;
  }
}

interface Props {
  state: UseOverlayStateReturn;
  overlay: Overlay;
  onChanged: () => void;
}

export function OverlayLinks(props: Props) {
  return props.state.isOpen ? <LinksBody key={props.overlay.id} {...props} /> : null;
}

function LinkRow({ label, help, value, testId }: { label: string; help: string; value: string; testId: string }) {
  const copy = async () => {
    if (await copyText(value)) toast.success(t.overlays.copied);
    else toast.danger(t.overlays.copyFailed);
  };
  return (
    <div className="flex flex-col gap-1">
      <TextField value={value} isReadOnly>
        <Label>{label}</Label>
        <div className="flex gap-2">
          <Input readOnly data-testid={testId} className="min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
          <Button variant="secondary" onPress={() => void copy()} aria-label={`${t.overlays.copy}: ${label}`}>
            <Copy size={16} aria-hidden />
            {t.overlays.copy}
          </Button>
        </div>
      </TextField>
      <p className="text-xs text-[var(--muted)]">{help}</p>
    </div>
  );
}

function LinksBody({ state, overlay, onChanged }: Props) {
  const [current, setCurrent] = useState(overlay);
  const [base, setBase] = useState(readBase);
  const [chroma, setChroma] = useState("");
  const [stretch, setStretch] = useState(false);
  const [target, setTarget] = useState<"normal" | "camerafi">("normal");
  const [audioDelay, setAudioDelay] = useState("0");
  const [which, setWhich] = useState<"out" | "ctl" | "both">("both");
  const confirm = useOverlayState();
  useBackToClose(confirm.isOpen, confirm.close);

  const links = overlayLinks(base, current, { chroma, stretch, target, audioDelayMs: Math.round(Number(audioDelay)) || 0 });
  const problem = baseProblem(base);
  const insecure = problem === null && base.trim().startsWith("http://");

  const changeBase = (value: string) => {
    setBase(value);
    try {
      localStorage.setItem(BASE_KEY, value);
    } catch {
      // Private window: the address just is not remembered.
    }
  };

  const regenerate = async () => {
    try {
      setCurrent(await api.regenerateOverlay(current.id, which));
      toast.success(t.overlays.regenerated);
      confirm.close();
      onChanged();
    } catch (e) {
      toast.danger(e instanceof ApiError ? e.message : String(e));
    }
  };

  return (
    <>
      <ResponsiveOverlay state={state} size="lg" title={`${t.overlays.linksTitle}: ${current.name}`} footer={<Button variant="primary" onPress={state.close}>{t.common.close}</Button>}>
        {!current.outKey || !current.ctlKey ? (
          <p className="text-sm text-[var(--muted)]">{t.overlays.linksOnlyOwner}</p>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1">
              <TextField value={base} onChange={changeBase} isInvalid={problem !== null}>
                <Label>{t.overlays.base}</Label>
                <Input placeholder="https://tv.midominio.com" inputMode="url" />
              </TextField>
              <p className="text-xs text-[var(--muted)]">{t.overlays.baseHelp}</p>
              {problem ? <RsAlert kind={problem === "local" ? "warning" : "danger"} className="mt-2" title={problem === "local" ? t.overlays.baseLocal : problem === "empty" ? t.overlays.baseEmpty : t.overlays.baseInvalid} /> : null}
              {insecure ? <RsAlert kind="warning" className="mt-2" title={t.overlays.baseHttp} /> : null}
            </div>

            <LinkRow label={t.overlays.outputLink} help={t.overlays.outputHelp} value={links.output} testId="link-output" />
            <div className="flex flex-col gap-2 rounded-xl bg-[var(--surface-secondary)] p-3" data-testid="link-target">
              <SelectField<"normal" | "camerafi">
                label={t.overlays.target}
                value={target}
                options={[{ value: "normal", label: t.overlays.targetNormal }, { value: "camerafi", label: t.overlays.targetCamerafi }]}
                onChange={setTarget}
              />
              <p className="text-xs text-[var(--muted)]">{target === "camerafi" ? t.overlays.targetCamerafiHelp : t.overlays.targetNormalHelp}</p>
              {target === "camerafi" ? (
                <div className="flex flex-col gap-1">
                  <TextField value={audioDelay} onChange={(v) => setAudioDelay(v.replace(/[^0-9]/g, "").slice(0, 4))} className="w-48">
                    <Label>{t.overlays.videoAudioDelay}</Label>
                    <Input inputMode="numeric" placeholder="0" className="font-mono" />
                  </TextField>
                  <p className="text-xs text-[var(--muted)]">{t.overlays.targetAudioHelp}</p>
                </div>
              ) : null}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField value={chroma} onChange={(v) => setChroma(v.replace(/[^0-9a-fA-F]/g, "").slice(0, 6))}>
                <Label>{t.overlays.chroma}</Label>
                <Input placeholder="00ff00" maxLength={6} className="font-mono" />
              </TextField>
              <div className="self-end pb-2">
                <Switch isSelected={stretch} onChange={setStretch} aria-label={t.overlays.stretch}>
                  <Switch.Content className="flex items-center gap-3">
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <span className="text-sm">{t.overlays.stretch}</span>
                  </Switch.Content>
                </Switch>
              </div>
            </div>
            <p className="-mt-3 text-xs text-[var(--muted)]">{t.overlays.chromaHelp}</p>

            <LinkRow label={t.overlays.controlLink} help={t.overlays.controlHelp} value={links.control} testId="link-control" />

            {current.ctlKey ? (
              <div className="flex flex-col gap-3" data-testid="triggers">
                <div>
                  <p className="text-base font-semibold">{t.overlays.triggersTitle}</p>
                  <p className="text-xs text-[var(--muted)]">{t.overlays.triggersHelp}</p>
                </div>
                {triggerLinks(base, current).map((group) => (
                  <div key={`${group.kind}-${group.id}`} className="flex flex-col gap-1.5">
                    <p className="min-w-0 truncate text-sm font-medium">{group.name}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {group.links.map((l) => (
                        <Button
                          key={l.action}
                          size="sm"
                          variant="secondary"
                          aria-label={`${t.overlays.copy}: ${t.overlays.triggerAction[l.action]} · ${group.name}`}
                          onPress={async () => {
                            if (await copyText(l.url)) toast.success(t.overlays.copied);
                            else toast.danger(t.overlays.copyFailed);
                          }}
                        >
                          <Copy size={14} aria-hidden />
                          {t.overlays.triggerAction[l.action]}
                        </Button>
                      ))}
                    </div>
                  </div>
                ))}
                <p className="text-xs text-[var(--muted)]">{t.overlays.triggerText}</p>
              </div>
            ) : null}

            <div className="flex flex-col gap-2 rounded-lg bg-[var(--surface-secondary)] p-3 text-xs">
              <p className="text-sm font-semibold">{t.overlays.howTitle}</p>
              <p>{t.overlays.howObs}</p>
              <p>{t.overlays.howMobile}</p>
              <p className="text-[var(--muted)]">{t.overlays.howNote}</p>
              <Chip size="sm" className="self-start">{current.canvas.w} × {current.canvas.h}</Chip>
            </div>

            {current.canManage ? (
              <div className="flex flex-wrap gap-2">
                {([["out", t.overlays.regenerateOut], ["ctl", t.overlays.regenerateCtl], ["both", t.overlays.regenerate]] as const).map(([w, label]) => (
                  <Button key={w} size="sm" variant="secondary" onPress={() => { setWhich(w); confirm.open(); }}>
                    <KeyRound size={16} aria-hidden />
                    {label}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </ResponsiveOverlay>

      <AlertDialog isOpen={confirm.isOpen} onOpenChange={confirm.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="warning" />
                <AlertDialog.Heading>{t.overlays.regenerateTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{t.overlays.regenerateBody}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={confirm.close}>{t.common.cancel}</Button>
                <Button variant="danger-soft" onPress={() => void regenerate()}>{t.overlays.regenerate}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </>
  );
}
