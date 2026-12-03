import { useState } from "react";
import { Button, Checkbox, CheckboxGroup, Chip, Input, Label, Switch, TextField, toast, type UseOverlayStateReturn } from "@heroui/react";
import { api, ApiError } from "../api";
import { fmt, t } from "../i18n/es";
import type { Carousel, DeviceToken } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { useUnsavedGuard } from "./UnsavedGuard";

interface Props {
  state: UseOverlayStateReturn;
  /** Token being edited, or undefined to create one. */
  token?: DeviceToken;
  carousels: readonly Carousel[];
  onSaved: (token: DeviceToken, created: boolean) => void;
}

export function TokenEditor({ state, token, carousels, onSaved }: Props) {
  // Mounted only while open, so every open starts from fresh fields.
  return state.isOpen ? <EditorBody key={token?.id ?? "new"} state={state} token={token} carousels={carousels} onSaved={onSaved} /> : null;
}

function EditorBody({ state, token, carousels, onSaved }: Props) {
  const [name, setName] = useState(token?.name ?? "");
  const [all, setAll] = useState(token ? token.carouselIds === null : true);
  const [ids, setIds] = useState<string[]>(token?.carouselIds ?? []);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const nameBad = name.trim() === "";
  const dirty =
    name !== (token?.name ?? "") ||
    all !== (token ? token.carouselIds === null : true) ||
    (!all && JSON.stringify([...ids].sort()) !== JSON.stringify([...(token?.carouselIds ?? [])].sort()));
  const guard = useUnsavedGuard(state, dirty);

  const save = async () => {
    setSubmitted(true);
    if (nameBad) return;
    setPending(true);
    try {
      const draft = { name: name.trim(), carouselIds: all ? null : ids };
      const saved = token ? await api.updateToken(token.id, draft) : await api.createToken(draft);
      toast.success(t.screens.saved);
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
      title={token ? t.tokenEditor.editTitle : t.tokenEditor.newTitle}
      footer={
        <>
          <Button variant="tertiary" onPress={guard.state.close}>{t.tokenEditor.cancel}</Button>
          <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.tokenEditor.save}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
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
