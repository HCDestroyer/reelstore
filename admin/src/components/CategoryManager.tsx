import { useBackToClose } from "../hooks/useBackToClose";
import { useState } from "react";
import { AlertDialog, Button, Input, Label, TextField, toast, useOverlayState, type UseOverlayStateReturn } from "@heroui/react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { api, ApiError } from "../api";
import { fmt, t } from "../i18n/es";
import type { Category } from "../types";
import { ResponsiveOverlay } from "./ResponsiveOverlay";

interface Props {
  state: UseOverlayStateReturn;
  categories: readonly Category[];
  /** Called after any change so the library can reload. */
  onChanged: () => void;
}

const detail = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

/** Create, rename and delete library categories. Deleting one keeps its files, now uncategorised. */
export function CategoryManager({ state, categories, onChanged }: Props) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [target, setTarget] = useState<Category | null>(null);
  const del = useOverlayState();
  useBackToClose(del.isOpen, del.close);

  const run = async (action: () => Promise<unknown>, after?: () => void) => {
    try {
      await action();
      onChanged();
      after?.();
    } catch (e) {
      toast.danger(fmt(t.categories.failed, { detail: detail(e) }));
    }
  };

  const add = () => {
    const clean = name.trim();
    if (!clean) return;
    void run(() => api.createCategory(clean), () => setName(""));
  };

  return (
    <>
      <ResponsiveOverlay state={state} title={t.categories.title} footer={<Button variant="primary" onPress={state.close}>{t.categories.close}</Button>}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-[var(--muted)]">{t.categories.help}</p>

          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <TextField value={name} onChange={setName} className="min-w-0 flex-1">
              <Label>{t.categories.new}</Label>
              <Input placeholder={t.categories.placeholder} maxLength={40} />
            </TextField>
            <Button type="submit" variant="primary" isDisabled={!name.trim()}>
              <Plus size={18} aria-hidden />
              {t.categories.add}
            </Button>
          </form>

          {categories.length === 0 ? <p className="text-sm text-[var(--muted)]">{t.categories.empty}</p> : null}
          <ul className="flex flex-col gap-2">
            {categories.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2">
                {editing?.id === c.id ? (
                  <>
                    <TextField value={editing.name} onChange={(v) => setEditing({ id: c.id, name: v })} aria-label={t.categories.rename} className="min-w-0 flex-1" autoFocus>
                      <Input maxLength={40} />
                    </TextField>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="secondary"
                      aria-label={t.categories.save}
                      isDisabled={!editing.name.trim()}
                      onPress={() => void run(() => api.renameCategory(c.id, editing.name.trim()), () => setEditing(null))}
                    >
                      <Check size={16} aria-hidden />
                    </Button>
                    <Button isIconOnly size="sm" variant="secondary" aria-label={t.categories.cancel} onPress={() => setEditing(null)}>
                      <X size={16} aria-hidden />
                    </Button>
                  </>
                ) : (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{c.name}</span>
                      <span className="block text-xs text-[var(--muted)]">
                        {fmt(t.categories.count, { n: c.media ?? 0 })}
                        {c.ownerName ? ` · ${c.ownerName}` : ""}
                      </span>
                    </span>
                    <Button isIconOnly size="sm" variant="secondary" aria-label={`${t.categories.rename}: ${c.name}`} onPress={() => setEditing({ id: c.id, name: c.name })}>
                      <Pencil size={16} aria-hidden />
                    </Button>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="danger-soft"
                      aria-label={`${t.categories.delete}: ${c.name}`}
                      onPress={() => {
                        setTarget(c);
                        del.open();
                      }}
                    >
                      <Trash2 size={16} aria-hidden />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      </ResponsiveOverlay>

      <AlertDialog isOpen={del.isOpen} onOpenChange={del.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.categories.delete}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{target ? fmt(t.categories.deleteBody, { name: target.name }) : null}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={del.close}>{t.categories.cancel}</Button>
                <Button
                  variant="danger"
                  onPress={() => target && void run(() => api.deleteCategory(target.id), del.close)}
                >
                  {t.categories.delete}
                </Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </>
  );
}
