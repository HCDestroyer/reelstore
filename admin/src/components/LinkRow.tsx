import { Button, Input, Label, TextField, toast } from "@heroui/react";
import { Copy } from "lucide-react";
import { t } from "../i18n/es";
import { defaultBase } from "../overlays";

/** Where the public address of the server is remembered: the panel may be open on a LAN address, the links must use the public one. */
export const BASE_KEY = "reelstore.overlayBase";
export const readBase = (): string => {
  try {
    return localStorage.getItem(BASE_KEY) || defaultBase();
  } catch {
    return defaultBase();
  }
};

/** Copies text; where the clipboard API is not available (an http page) it falls back to selecting a hidden field. */
export async function copyText(text: string): Promise<boolean> {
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

export function LinkRow({ label, help, value, testId }: { label: string; help: string; value: string; testId: string }) {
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

