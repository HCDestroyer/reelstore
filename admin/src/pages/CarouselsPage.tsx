import { useState } from "react";
import { AlertDialog, Button, Card, Chip, Switch, toast, useOverlayState } from "@heroui/react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import { toDraft, formFrom } from "../carousel";
import { CarouselEditor } from "../components/CarouselEditor";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { Thumb } from "../components/Thumb";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import type { Carousel } from "../types";

export function CarouselsPage() {
  const carousels = useAsync(api.listCarousels);
  const media = useAsync(api.listMedia);
  const editor = useOverlayState();
  const deleteDialog = useOverlayState();
  const [editing, setEditing] = useState<Carousel | undefined>();
  const [toDelete, setToDelete] = useState<Carousel | null>(null);

  const mediaById = new Map((media.data ?? []).map((m) => [m.id, m]));

  const toggle = async (carousel: Carousel, active: boolean) => {
    try {
      await api.updateCarousel(carousel.id, { ...toDraft(formFrom(carousel)), active });
      await carousels.reload();
    } catch (e) {
      toast.danger(fmt(t.carousels.saveFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    }
  };

  const remove = async () => {
    if (!toDelete) return;
    try {
      await api.deleteCarousel(toDelete.id);
      toast.success(t.carousels.deleted);
      deleteDialog.close();
      await carousels.reload();
    } catch (e) {
      toast.danger(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.carousels.title}
        subtitle={t.carousels.subtitle}
        actions={
          <Button
            variant="primary"
            onPress={() => {
              setEditing(undefined);
              editor.open();
            }}
          >
            <Plus size={18} aria-hidden />
            {t.carousels.new}
          </Button>
        }
      />

      {carousels.loading && !carousels.data ? <Loading /> : null}
      {carousels.error && !carousels.data ? <LoadError error={carousels.error} onRetry={() => void carousels.reload()} /> : null}
      {carousels.data && carousels.data.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.carousels.empty}</p> : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {(carousels.data ?? []).map((c) => (
          <Card key={c.id}>
            <Card.Content className="flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold">{c.name}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Chip size="sm">{t.carousels[c.orientation]}</Chip>
                    <Chip size="sm">{fmt(t.carousels.items, { n: c.items.length })}</Chip>
                    <Chip size="sm">{t.editor.transitions[c.transition.type]}</Chip>
                  </div>
                </div>
                <Switch isSelected={c.active} onChange={(v) => void toggle(c, v)} aria-label={`${t.carousels.active}: ${c.name}`}>
                  <Switch.Content className="flex items-center gap-2">
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <span className="text-sm">{t.carousels.active}</span>
                  </Switch.Content>
                </Switch>
              </div>

              <div className="flex gap-1.5 overflow-hidden">
                {c.items.slice(0, 6).map((item, i) => {
                  const m = mediaById.get(item.mediaId);
                  return m ? <Thumb key={i} media={m} className="h-12 w-20 shrink-0" /> : null;
                })}
                {c.items.length > 6 ? <span className="grid h-12 place-items-center px-2 text-xs text-[var(--muted)]">+{c.items.length - 6}</span> : null}
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    setEditing(c);
                    editor.open();
                  }}
                >
                  <Pencil size={16} aria-hidden />
                  {t.carousels.edit}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`${t.carousels.delete}: ${c.name}`}
                  onPress={() => {
                    setToDelete(c);
                    deleteDialog.open();
                  }}
                >
                  <Trash2 size={16} aria-hidden />
                </Button>
              </div>
            </Card.Content>
          </Card>
        ))}
      </div>

      <CarouselEditor
        state={editor}
        carousel={editing}
        media={media.data ?? []}
        onSaved={() => {
          void carousels.reload();
          void media.reload();
        }}
      />

      <AlertDialog isOpen={deleteDialog.isOpen} onOpenChange={deleteDialog.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.carousels.deleteTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{toDelete ? fmt(t.carousels.deleteBody, { name: toDelete.name }) : null}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={deleteDialog.close}>{t.media.cancel}</Button>
                <Button variant="danger" onPress={() => void remove()}>{t.carousels.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}
