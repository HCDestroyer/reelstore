import { useBackToClose } from "../hooks/useBackToClose";
import { useMemo, useState } from "react";
import { AlertDialog, Button, Card, Chip, SearchField, Switch, toast, useOverlayState } from "@heroui/react";
import { Copy, Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import { formFrom, toDraft } from "../carousel";
import { CarouselEditor } from "../components/CarouselEditor";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { PlaylistPreview } from "../components/PlaylistPreview";
import { SelectField } from "../components/SelectField";
import { StreamThumb } from "../components/StreamThumb";
import { Thumb } from "../components/Thumb";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import { useSession } from "../store/session";
import { briefPreviewUrl } from "../streams";
import type { Carousel } from "../types";

type Filter = "all" | "mine" | "shared";
const detail = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

export function CarouselsPage() {
  const carousels = useAsync(api.listCarousels);
  const media = useAsync(api.listMedia);
  const streams = useAsync(api.listStreams);
  const sessionToken = useSession((s) => s.token);
  const categories = useAsync(api.listCategories);
  const groups = useAsync(api.listGroups);
  const editor = useOverlayState();
  const preview = useOverlayState();
  const deleteDialog = useOverlayState();
  useBackToClose(deleteDialog.isOpen, deleteDialog.close);
  const [editing, setEditing] = useState<Carousel | undefined>();
  const [previewing, setPreviewing] = useState<Carousel | null>(null);
  const [toDelete, setToDelete] = useState<Carousel | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const groupName = useMemo(() => new Map((groups.data ?? []).map((g) => [g.id, g.name])), [groups.data]);
  const all = carousels.data ?? [];
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return all.filter((c) => (filter === "all" || (filter === "mine" ? c.mine : !c.mine)) && (!needle || c.name.toLowerCase().includes(needle)));
  }, [all, search, filter]);

  const toggle = async (carousel: Carousel, active: boolean) => {
    try {
      await api.updateCarousel(carousel.id, { ...toDraft(formFrom(carousel)), active });
      await carousels.reload();
    } catch (e) {
      toast.danger(fmt(t.carousels.saveFailed, { detail: detail(e) }));
    }
  };

  const duplicate = async (carousel: Carousel) => {
    try {
      await api.duplicateCarousel(carousel.id, `${carousel.name} (copia)`);
      toast.success(t.carousels.duplicated);
      await carousels.reload();
    } catch (e) {
      toast.danger(fmt(t.carousels.duplicateFailed, { detail: detail(e) }));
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
      toast.danger(detail(e));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.carousels.title}
        subtitle={t.carousels.subtitle}
        actions={
          <Button variant="primary" onPress={() => { setEditing(undefined); editor.open(); }}>
            <Plus size={18} aria-hidden />
            {t.carousels.new}
          </Button>
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <SearchField value={search} onChange={setSearch} aria-label={t.carousels.search} className="min-w-56 flex-1">
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder={t.carousels.search} />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
        <SelectField<Filter>
          label={t.carousels.filter}
          hideLabel
          className="w-52"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: t.carousels.filterAll },
            { value: "mine", label: t.carousels.filterMine },
            { value: "shared", label: t.carousels.filterShared },
          ]}
        />
      </div>

      {carousels.loading && !carousels.data ? <Loading /> : null}
      {carousels.error && !carousels.data ? <LoadError error={carousels.error} onRetry={() => void carousels.reload()} /> : null}
      {carousels.data && all.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.carousels.empty}</p> : null}
      {carousels.data && all.length > 0 && shown.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.carousels.noResults}</p> : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {shown.map((c) => (
          <Card key={c.id}>
            <Card.Content className="flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold">{c.name}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Chip size="sm">{t.carousels[c.orientation]}</Chip>
                    <Chip size="sm">{fmt(t.carousels.items, { n: c.items.length })}</Chip>
                    <Chip size="sm">{t.editor.transitions[c.transition.type]}</Chip>
                    {!c.mine ? <Chip size="sm" color="warning">{fmt(t.share.byOwner, { owner: c.ownerName })}</Chip> : null}
                    {c.mine && c.groupIds.length > 0 ? (
                      <Chip size="sm" color="accent">{c.groupIds.map((id) => groupName.get(id) ?? id).join(", ")}</Chip>
                    ) : null}
                  </div>
                </div>
                <Switch isSelected={c.active} onChange={(v) => void toggle(c, v)} aria-label={`${t.carousels.active}: ${c.name}`}>
                  <Switch.Content className="flex items-center gap-2">
                    <Switch.Control>
                      <Switch.Thumb />
                    </Switch.Control>
                    <span className="text-sm">{c.active ? t.carousels.active : t.carousels.inactive}</span>
                  </Switch.Content>
                </Switch>
              </div>

              <div className="flex gap-1.5 overflow-hidden">
                {c.items.slice(0, 6).map((item, i) =>
                  item.stream ? <StreamThumb key={i} stream={item.stream} className="h-12 w-20 shrink-0" /> : item.media ? <Thumb key={i} media={item.media} className="h-12 w-20 shrink-0" /> : null,
                )}
                {c.items.length > 6 ? <span className="grid h-12 place-items-center px-2 text-xs text-[var(--muted)]">+{c.items.length - 6}</span> : null}
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="secondary" isDisabled={c.items.length === 0} onPress={() => { setPreviewing(c); preview.open(); }}>
                  <Eye size={16} aria-hidden />
                  {t.carousels.preview}
                </Button>
                <Button size="sm" variant="secondary" onPress={() => { setEditing(c); editor.open(); }}>
                  <Pencil size={16} aria-hidden />
                  {c.canManage ? t.carousels.edit : t.carousels.view}
                </Button>
                <Button size="sm" variant="secondary" aria-label={`${t.carousels.duplicate}: ${c.name}`} onPress={() => void duplicate(c)}>
                  <Copy size={16} aria-hidden />
                </Button>
                {c.canManage ? (
                  <Button size="sm" variant="danger-soft" aria-label={`${t.carousels.delete}: ${c.name}`} onPress={() => { setToDelete(c); deleteDialog.open(); }}>
                    <Trash2 size={16} aria-hidden />
                  </Button>
                ) : null}
              </div>
            </Card.Content>
          </Card>
        ))}
      </div>

      <CarouselEditor
        state={editor}
        carousel={editing}
        media={media.data ?? []}
        streams={streams.data ?? []}
        categories={(categories.data ?? []).filter((c) => (media.data ?? []).some((m) => m.categoryId === c.id))}
        groups={groups.data ?? []}
        onSaved={() => {
          void carousels.reload();
          void media.reload();
        }}
      />

      <PlaylistPreview state={preview} name={previewing?.name ?? ""} orientation={previewing?.orientation ?? "landscape"} items={(previewing?.items ?? []).map((item) => ({
          media: item.media,
          stream: item.stream,
          playUrl: item.stream ? briefPreviewUrl(item.stream, new Map((streams.data ?? []).map((s) => [s.id, s])), sessionToken) : null,
          ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
        }))} />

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
                <Button variant="tertiary" onPress={deleteDialog.close}>{t.carousels.cancel}</Button>
                <Button variant="danger" onPress={() => void remove()}>{t.carousels.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}
