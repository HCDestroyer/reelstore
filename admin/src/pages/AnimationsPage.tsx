import { useMemo, useState, useSyncExternalStore } from "react";
import { AlertDialog, Button, Card, Chip, Input, Label, TextField, toast, useOverlayState } from "@heroui/react";
import { Copy, Pencil, Plus, Search, Share2, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import { AnimationEditor } from "../components/AnimationEditor";
import { AnimationPreview } from "../components/AnimationPreview";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { ResponsiveOverlay } from "../components/ResponsiveOverlay";
import { ShareGroups } from "../components/ShareGroups";
import { categoryCounts, filterAnimations, type CategoryFilter } from "../animations";
import { useAsync } from "../hooks/useAsync";
import { useBackToClose } from "../hooks/useBackToClose";
import { fmt, t } from "../i18n/es";
import type { Animation, AnimationBody, GalleryAnimation } from "../types";

type Tab = "gallery" | "mine";

const subscribeHash = (cb: () => void) => {
  addEventListener("hashchange", cb);
  return () => removeEventListener("hashchange", cb);
};

function Meta({ a }: { a: AnimationBody }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Chip size="sm">{t.animations.category[a.category]}</Chip>
      <Chip size="sm" color={a.weight === "light" ? "success" : a.weight === "medium" ? "warning" : "danger"}>{t.animations.weight[a.weight]}</Chip>
    </div>
  );
}

/** Animaciones: the ready-made gallery and the person's own list. A design is chosen from an overlay's zone; here they are made, copied and shared. */
export function AnimationsPage() {
  // `#/animations/edit/<id>` (or `/new`) is the editor: a page of its own.
  const hash = useSyncExternalStore(subscribeHash, () => location.hash);
  const editing = /^#\/animations\/edit\/([^/?]+)/.exec(hash)?.[1];
  const [tab, setTab] = useState<Tab>("gallery");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [query, setQuery] = useState("");
  const gallery = useAsync(api.animationGallery);
  const mine = useAsync(api.listAnimations);
  const groups = useAsync(api.listGroups);
  const [busy, setBusy] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<Animation | null>(null);
  const [toShare, setToShare] = useState<Animation | null>(null);
  const [shareIds, setShareIds] = useState<string[]>([]);
  const del = useOverlayState();
  const share = useOverlayState();
  useBackToClose(del.isOpen, del.close);

  const fail = (e: unknown) => toast.danger(e instanceof ApiError ? e.message : String(e));
  const galleryList = gallery.data ?? [];
  const mineList = mine.data ?? [];
  const shown = useMemo(() => filterAnimations<AnimationBody>(tab === "gallery" ? galleryList : mineList, category, query), [tab, galleryList, mineList, category, query]);
  const counts = useMemo(() => categoryCounts(tab === "gallery" ? galleryList : mineList), [tab, galleryList, mineList]);

  const use = async (g: GalleryAnimation, thenEdit = false) => {
    setBusy(g.galleryId);
    try {
      const made = await api.useGalleryAnimation(g.galleryId);
      if (thenEdit) {
        await mine.reload();
        location.hash = `#/animations/edit/${made.id}`;
        return;
      }
      toast.success(t.animations.used);
      await mine.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const duplicate = async (a: Animation) => {
    try {
      await api.duplicateAnimation(a.id);
      toast.success(t.animations.duplicated);
      await mine.reload();
    } catch (e) {
      fail(e);
    }
  };
  const remove = async () => {
    if (!toDelete) return;
    try {
      await api.deleteAnimation(toDelete.id);
      toast.success(t.animations.removed);
      del.close();
      await mine.reload();
    } catch (e) {
      fail(e);
    }
  };
  const saveShare = async () => {
    if (!toShare) return;
    try {
      await api.shareAnimation(toShare, shareIds);
      toast.success(t.animations.shared);
      share.close();
      await mine.reload();
    } catch (e) {
      fail(e);
    }
  };

  if (editing) {
    if (mine.loading && !mine.data) return <Loading />;
    if (mine.error && !mine.data) return <LoadError error={mine.error} onRetry={() => void mine.reload()} />;
    const target = editing === "new" ? undefined : mineList.find((a) => a.id === editing);
    if (editing !== "new" && !target) {
      return (
        <div className="flex flex-col items-start gap-3 py-8">
          <p className="text-sm text-[var(--muted)]">{t.animEditor.notFound}</p>
          <Button variant="secondary" onPress={() => { location.hash = "#/animations"; }}>{t.animEditor.back}</Button>
        </div>
      );
    }
    return <AnimationEditor key={editing} animation={target} onSaved={() => void mine.reload()} />;
  }

  const tabButton = (id: Tab, label: string) => (
    <Button size="sm" variant={tab === id ? "primary" : "secondary"} onPress={() => { setTab(id); setCategory("all"); }} aria-pressed={tab === id}>
      {label}
    </Button>
  );
  const loading = tab === "gallery" ? gallery : mine;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.animations.title}
        subtitle={t.animations.subtitle}
        actions={
          <Button variant="primary" onPress={() => { location.hash = "#/animations/edit/new"; }}>
            <Plus size={18} aria-hidden />
            {t.animEditor.newBlank}
          </Button>
        }
      />
      <div className="flex flex-wrap gap-2">
        {tabButton("gallery", t.animations.tabGallery)}
        {tabButton("mine", `${t.animations.tabMine}${mine.data ? ` (${mine.data.length})` : ""}`)}
      </div>
      {tab === "gallery" ? <p className="text-sm text-[var(--muted)]">{t.animations.galleryHelp}</p> : null}

      <div className="flex flex-wrap items-end gap-3">
        <TextField className="w-full sm:w-72" value={query} onChange={setQuery}>
          <Label className="sr-only">{t.animations.search}</Label>
          <div className="relative">
            <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
            <Input placeholder={t.animations.search} className="pl-9" />
          </div>
        </TextField>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.animations.title}>
          <Button size="sm" variant={category === "all" ? "primary" : "tertiary"} onPress={() => setCategory("all")}>{t.animations.all}</Button>
          {counts.map((c) => (
            <Button key={c.category} size="sm" variant={category === c.category ? "primary" : "tertiary"} onPress={() => setCategory(c.category)}>
              {t.animations.category[c.category]} <span className="tabular opacity-70">{c.count}</span>
            </Button>
          ))}
        </div>
      </div>

      {loading.loading && !loading.data ? <Loading /> : null}
      {loading.error && !loading.data ? <LoadError error={loading.error} onRetry={() => void loading.reload()} /> : null}
      {tab === "mine" && mine.data && mineList.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.animations.mineEmpty}</p> : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-testid="animation-list">
        {tab === "gallery"
          ? (shown as GalleryAnimation[]).map((g) => (
              <Card key={g.galleryId} data-animation={g.galleryId}>
                <Card.Content className="flex flex-col gap-3">
                  <AnimationPreview design={g} />
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold">{g.name}</p>
                    <p className="text-xs text-[var(--muted)]">{g.description}</p>
                  </div>
                  <Meta a={g} />
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="secondary" isDisabled={busy === g.galleryId} onPress={() => void use(g, true)}>
                      <Pencil size={16} aria-hidden />
                      {t.animations.customize}
                    </Button>
                    <Button size="sm" variant="primary" isDisabled={busy === g.galleryId} onPress={() => void use(g)}>
                      <Plus size={16} aria-hidden />
                      {busy === g.galleryId ? t.animations.using : t.animations.use}
                    </Button>
                  </div>
                </Card.Content>
              </Card>
            ))
          : (shown as Animation[]).map((a) => (
              <Card key={a.id} data-animation={a.name}>
                <Card.Content className="flex flex-col gap-3">
                  <AnimationPreview design={a} />
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold">{a.name}</p>
                    <p className="text-xs text-[var(--muted)]">{a.description}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Meta a={a} />
                    {!a.mine ? <Chip size="sm" color="warning">{fmt(t.animations.sharedBy, { name: a.ownerName })}</Chip> : null}
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="secondary" onPress={() => { location.hash = `#/animations/edit/${a.id}`; }}>
                      <Pencil size={16} aria-hidden />
                      {t.animEditor.edit}
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => void duplicate(a)}>
                      <Copy size={16} aria-hidden />
                      {t.animations.duplicate}
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => { setToShare(a); setShareIds(a.groupIds); share.open(); }}>
                      <Share2 size={16} aria-hidden />
                      {t.animations.share}
                    </Button>
                    {a.canManage ? (
                      <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.animations.remove}: ${a.name}`} onPress={() => { setToDelete(a); del.open(); }}>
                        <Trash2 size={16} aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                </Card.Content>
              </Card>
            ))}
      </div>

      <ResponsiveOverlay
        state={share}
        size="md"
        title={t.animations.share}
        footer={
          <>
            <Button variant="tertiary" onPress={share.close}>{t.common.cancel}</Button>
            <Button variant="primary" onPress={() => void saveShare()}>{t.common.save}</Button>
          </>
        }
      >
        {toShare ? <ShareGroups groups={groups.data ?? []} value={shareIds} onChange={setShareIds} readOnlyOwner={toShare.canManage ? undefined : toShare.ownerName} /> : null}
      </ResponsiveOverlay>

      <AlertDialog isOpen={del.isOpen} onOpenChange={del.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.animations.removeTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{t.animations.removeBody}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={del.close}>{t.common.cancel}</Button>
                <Button variant="danger" onPress={() => void remove()}>{t.animations.removeConfirm}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}
