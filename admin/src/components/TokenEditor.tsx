import { useEffect, useState } from "react";
import { Button, Checkbox, CheckboxGroup, Chip, Input, Label, Switch, TextField, toast, type UseOverlayStateReturn } from "@heroui/react";
import { api, ApiError } from "../api";
import { fmt, t } from "../i18n/es";
import { formatCode, isCompleteCode, digitsOf } from "../pairing";
import type { Carousel, DeviceToken } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { useUnsavedGuard } from "./UnsavedGuard";

interface Props {
  state: UseOverlayStateReturn;
  /** Token being edited, or undefined to create one. */
  token?: DeviceToken;
  /** Create the token by linking the screen that shows a code, instead of copying a token by hand. */
  link?: boolean;
  carousels: readonly Carousel[];
  onSaved: (token: DeviceToken, created: boolean) => void;
}

export function TokenEditor({ state, token, link, carousels, onSaved }: Props) {
  // Mounted only while open, so every open starts from fresh fields.
  return state.isOpen ? <EditorBody key={token?.id ?? (link ? "link" : "new")} state={state} token={token} link={link} carousels={carousels} onSaved={onSaved} /> : null;
}

type Lookup = { state: "idle" } | { state: "searching" } | { state: "found"; name: string; address: string } | { state: "missing" } | { state: "locked" };

function EditorBody({ state, token, link, carousels, onSaved }: Props) {
  const [code, setCode] = useState("");
  const [lookup, setLookup] = useState<Lookup>({ state: "idle" });
  const [name, setName] = useState(token?.name ?? "");
  const [all, setAll] = useState(token ? token.carouselIds === null : true);
  const [ids, setIds] = useState<string[]>(token?.carouselIds ?? []);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const nameBad = name.trim() === "";

  // The code is checked as soon as it is complete, so the person sees which screen it is before linking.
  useEffect(() => {
    if (!link) return;
    if (!isCompleteCode(code)) {
      setLookup({ state: "idle" });
      return;
    }
    let live = true;
    setLookup({ state: "searching" });
    api
      .pairingInfo(digitsOf(code))
      .then((info) => {
        if (!live) return;
        setLookup({ state: "found", ...info });
        setName((n) => n || info.name);
      })
      .catch((e) => live && setLookup({ state: e instanceof ApiError && e.status === 429 ? "locked" : "missing" }));
    return () => {
      live = false;
    };
  }, [code, link]);
  const dirty =
    code !== "" ||
    name !== (token?.name ?? "") ||
    all !== (token ? token.carouselIds === null : true) ||
    (!all && JSON.stringify([...ids].sort()) !== JSON.stringify([...(token?.carouselIds ?? [])].sort()));
  const guard = useUnsavedGuard(state, dirty);

  const save = async () => {
    setSubmitted(true);
    if (nameBad || (link && lookup.state !== "found")) return;
    setPending(true);
    try {
      const draft = { name: name.trim(), carouselIds: all ? null : ids };
      const saved = link ? await api.linkScreen({ ...draft, code: digitsOf(code) }) : token ? await api.updateToken(token.id, draft) : await api.createToken(draft);
      toast.success(link ? t.tokenEditor.linked : t.screens.saved);
      onSaved(saved, !token);
      state.close();
    } catch (e) {
      toast.danger(fmt(t.screens.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
    <ResponsiveOverlay
      state={guard.state}
      title={link ? t.tokenEditor.linkTitle : token ? t.tokenEditor.editTitle : t.tokenEditor.newTitle}
      footer={
        <>
          <Button variant="tertiary" onPress={guard.state.close}>{t.tokenEditor.cancel}</Button>
          <Button variant="primary" onPress={() => void save()} isPending={pending}>{link ? t.tokenEditor.link : t.tokenEditor.save}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {link ? (
          <div className="flex flex-col gap-2">
            <TextField value={formatCode(code)} onChange={(v) => { setCode(digitsOf(v)); setSubmitted(false); }} isInvalid={lookup.state === "missing" || lookup.state === "locked" || (submitted && lookup.state !== "found")} autoFocus>
              <Label>{t.tokenEditor.code}</Label>
              <Input inputMode="numeric" autoComplete="off" placeholder={t.tokenEditor.codePlaceholder} className="font-mono text-2xl tracking-widest tabular" />
            </TextField>
            <p className="text-xs text-[var(--muted)]">{t.tokenEditor.codeHelp}</p>
            <div aria-live="polite" className="min-h-5 text-sm">
              {lookup.state === "searching" ? <span className="text-[var(--muted)]">{t.tokenEditor.codeSearching}</span> : null}
              {lookup.state === "found" ? (
                <Chip color="success">{lookup.name ? fmt(t.tokenEditor.codeFound, { name: lookup.name, address: lookup.address }) : fmt(t.tokenEditor.codeFoundNoName, { address: lookup.address })}</Chip>
              ) : null}
              {lookup.state === "missing" ? <span className="text-[var(--danger)]">{t.tokenEditor.codeNotFound}</span> : null}
              {lookup.state === "locked" ? <span className="text-[var(--danger)]">{t.tokenEditor.codeLocked}</span> : null}
              {submitted && lookup.state === "idle" ? <span className="text-[var(--danger)]">{t.tokenEditor.codeRequired}</span> : null}
            </div>
          </div>
        ) : null}
        <TextField value={name} onChange={(v) => { setName(v); setSubmitted(false); }} isInvalid={submitted && nameBad} autoFocus>
          <Label>{t.tokenEditor.name}</Label>
          <Input placeholder={t.tokenEditor.namePlaceholder} />
          {submitted && nameBad ? <p className="text-xs text-[var(--danger)]">{t.tokenEditor.nameRequired}</p> : null}
        </TextField>

        <div className="flex flex-col gap-1">
          <Switch isSelected={all} onChange={setAll} aria-label={t.tokenEditor.all}>
            <Switch.Content className="flex items-center gap-3">
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
              <span className="text-sm font-medium">{t.tokenEditor.all}</span>
            </Switch.Content>
          </Switch>
          <p className="text-xs text-[var(--muted)]">{t.tokenEditor.allHelp}</p>
        </div>

        {all ? null : (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">{t.tokenEditor.only}</span>
            {carousels.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">{t.tokenEditor.noCarousels}</p>
            ) : (
              <CheckboxGroup value={ids} onChange={setIds} aria-label={t.tokenEditor.only}>
                {carousels.map((c) => (
                  <Checkbox key={c.id} value={c.id}>
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <span className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium">{c.name}</span>
                        <Chip size="sm">{t.carousels[c.orientation]}</Chip>
                        {c.active ? null : <Chip size="sm" color="warning">{t.tokenEditor.inactive}</Chip>}
                      </span>
                    </Checkbox.Content>
                  </Checkbox>
                ))}
              </CheckboxGroup>
            )}
            <p className="text-xs text-[var(--muted)]">{ids.length === 0 ? t.tokenEditor.nothingSelected : t.tokenEditor.onlyHelp}</p>
          </div>
        )}
      </div>
    </ResponsiveOverlay>
    {guard.dialog}
    </>
  );
}
