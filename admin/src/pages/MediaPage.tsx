import { useBackToClose } from "../hooks/useBackToClose";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { AlertDialog, Button, Card, Checkbox, Chip, ProgressBar, SearchField, toast, useOverlayState } from "@heroui/react";
import { FolderCog, ListChecks, Share2, Trash2, UploadCloud, X } from "lucide-react";
import { api, ApiError, uploadMedia } from "../api";
import { CategoryManager } from "../components/CategoryManager";
import { MediaDetail } from "../components/MediaDetail";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { ResponsiveOverlay } from "../components/ResponsiveOverlay";
import { SelectField } from "../components/SelectField";
import { ShareGroups } from "../components/ShareGroups";
import { Thumb } from "../components/Thumb";
import { ACCEPTED_EXTENSIONS, formatBytes, isAccepted } from "../format";
import { useAsync } from "../hooks/useAsync";
import { countViews, filterMedia, splitManageable, type CategoryView, type MediaSort, type TypeFilter, anyConverting, mediaNotice } from "../library";
import { fmt, t } from "../i18n/es";
import { useSession } from "../store/session";
import type { Media } from "../types";

interface UploadJob {
  id: number;
  file: File;
  progress: number;
  error?: string;
  done: boolean;
}

let nextJob = 1;
const NONE = "__none__";
const detail = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

export function MediaPage() {
  // While a video is being converted the list is looked at again every few seconds, so its state changes by itself.
  const [polling, setPolling] = useState(false);
  const media = useAsync(api.listMedia, polling ? 3000 : 0);
  const converting = anyConverting(media.data ?? []);
  useEffect(() => setPolling(converting), [converting]);
  const categories = useAsync(api.listCategories);
  const groups = useAsync(api.listGroups);

  const [search, setSearch] = useState("");
  const [type, setType] = useState<TypeFilter>("all");
  const [sort, setSort] = useState<MediaSort>("new");
  const [view, setView] = useState<CategoryView>("all");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const [dragging, setDragging] = useState(false);
  const [detailMedia, setDetailMedia] = useState<Media | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Media[]>([]);
  const [bulkGroups, setBulkGroups] = useState<string[]>([]);

  const detailDialog = useOverlayState();
  const categoryDialog = useOverlayState();
  const deleteDialog = useOverlayState();
  useBackToClose(deleteDialog.isOpen, deleteDialog.close);
  const shareDialog = useOverlayState();
  const input = useRef<HTMLInputElement>(null);
  const reloadMedia = media.reload;

  const all = media.data ?? [];
  const meId = useSession((s) => s.user?.id);
  // Categories are per person; an administrator's list also carries other people's, which are not theirs to pick from.
  const ownCategories = (categories.data ?? []).filter((c) => c.ownerId === meId);
  const counts = useMemo(() => countViews(all), [all]);
  const shown = useMemo(() => filterMedia(all, { search, type, view, sort }), [all, search, type, view, sort]);
  const uploadCategory = typeof view === "object" ? view.category : null;
  const uploadCategoryName = uploadCategory ? ownCategories.find((c) => c.id === uploadCategory)?.name : undefined;

  const patchJob = (id: number, change: Partial<UploadJob>) => setJobs((list) => list.map((j) => (j.id === id ? { ...j, ...change } : j)));

  const upload = useCallback(
    async (files: File[]) => {
      const fresh = files.map((file): UploadJob =>
        isAccepted(file.name) ? { id: nextJob++, file, progress: 0, done: false } : { id: nextJob++, file, progress: 0, done: false, error: t.media.unsupported },
      );
      setJobs((list) => [...list, ...fresh]);
      // One at a time: a big video should not starve the others of bandwidth, and failures stay attributable.
      for (const job of fresh) {
        if (job.error) continue;
        try {
          await uploadMedia(job.file, (progress) => patchJob(job.id, { progress }), { categoryId: uploadCategory });
          patchJob(job.id, { progress: 1, done: true });
          await Promise.all([reloadMedia(), categories.reload()]);
          // Finished uploads fade out of the queue; failures stay until dismissed.
          setTimeout(() => setJobs((list) => list.filter((j) => j.id !== job.id)), 2500);
        } catch (e) {
          patchJob(job.id, { error: fmt(t.media.failed, { detail: detail(e) }) });
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reloadMedia, uploadCategory],
  );

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void upload([...event.dataTransfer.files]);
  };

  const refresh = () => Promise.all([media.reload(), categories.reload()]);
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const confirmDelete = (items: Media[]) => {
    setPendingDelete(items);
    deleteDialog.open();
  };

  const runDelete = async () => {
    const targets = pendingDelete;
    let done = 0;
    for (const m of targets) {
      try {
        await api.deleteMedia(m.id);
        done++;
      } catch (e) {
        toast.danger(`${m.name}: ${detail(e)}`);
      }
    }
    toast.success(targets.length === 1 ? t.media.deleted : fmt(t.media.deletedMany, { count: done }));
    deleteDialog.close();
    setSelected(new Set());
    await refresh();
  };

  const bulk = splitManageable(all, selected);
  const moveSelected = async (categoryId: string) => {
    const target = categoryId === NONE ? null : categoryId;
    // A category belongs to its owner, so only the person's own files can be moved into theirs.
    const own = bulk.mine.filter((m) => m.mine);
    let moved = 0;
    for (const m of own) {
      try {
        await api.updateMedia(m.id, { categoryId: target });
        moved++;
      } catch (e) {
        toast.danger(`${m.name}: ${detail(e)}`);
      }
    }
    toast.success(`${t.media.moved}: ${moved}`);
    await refresh();
  };

  const shareSelected = async () => {
    let shared = 0;
    for (const m of bulk.mine) {
      try {
        // Adds the chosen groups to the ones it already has; nothing is un-shared in bulk.
        await api.updateMedia(m.id, { groupIds: [...new Set([...m.groupIds, ...bulkGroups])] });
        shared++;
      } catch (e) {
        toast.danger(`${m.name}: ${detail(e)}`);
      }
    }
    toast.success(`${t.media.bulkShareDone}: ${shared}`);
    shareDialog.close();
    await refresh();
  };

  const chip = (label: string, count: number, value: CategoryView) => {
    const active = JSON.stringify(view) === JSON.stringify(value);
    return (
      <button
        key={label + JSON.stringify(value)}
        type="button"
        aria-pressed={active}
        onClick={() => setView(value)}
        className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap ${
          active ? "bg-[var(--accent)] text-[var(--accent-foreground)]" : "bg-[var(--surface)] text-[var(--muted)] hover:bg-[var(--surface-secondary)]"
        }`}
      >
        {label}
        <span className="tabular text-xs opacity-80">{count}</span>
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.media.title}
        subtitle={t.media.subtitle}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onPress={categoryDialog.open}>
              <FolderCog size={18} aria-hidden />
              {t.media.manageCategories}
            </Button>
            <Button variant={selecting ? "primary" : "secondary"} onPress={() => (selecting ? stopSelecting() : setSelecting(true))}>
              <ListChecks size={18} aria-hidden />
              {selecting ? t.media.done : t.media.select}
            </Button>
          </div>
        }
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center gap-1.5 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-colors ${
          dragging ? "border-[var(--accent)] bg-[var(--surface-secondary)]" : "border-[var(--border)]"
        }`}
      >
        <UploadCloud size={26} aria-hidden className="text-[var(--muted)]" />
        <p className="text-sm">
          {t.media.drop}{" "}
          <button type="button" className="cursor-pointer font-semibold text-[var(--accent)] underline" onClick={() => input.current?.click()}>
            {t.media.choose}
          </button>
        </p>
        <p className="text-xs text-[var(--muted)]">{t.media.accepted}</p>
        {uploadCategoryName ? <p className="text-xs font-medium text-[var(--accent)]">{fmt(t.media.uploadInto, { category: uploadCategoryName })}</p> : null}
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept={ACCEPTED_EXTENSIONS.join(",")}
          onChange={(e) => {
            void upload([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </div>

      {jobs.length > 0 ? (
        <Card>
          <Card.Content className="flex flex-col gap-3">
            {jobs.map((job) => (
              <div key={job.id} className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{job.file.name}</p>
                  {job.error ? (
                    <p role="alert" className="text-xs text-[var(--danger)]">{job.error}</p>
                  ) : (
                    <ProgressBar aria-label={job.file.name} value={Math.round(job.progress * 100)} size="sm">
                      <ProgressBar.Track>
                        <ProgressBar.Fill />
                      </ProgressBar.Track>
                    </ProgressBar>
                  )}
                </div>
                <span className="tabular text-xs text-[var(--muted)]">{job.done ? t.media.uploaded : formatBytes(job.file.size)}</span>
                {job.error ? (
                  <Button isIconOnly size="sm" variant="secondary" aria-label={t.media.retryUpload} onPress={() => setJobs((list) => list.filter((j) => j.id !== job.id))}>
                    <X size={16} aria-hidden />
                  </Button>
                ) : null}
              </div>
            ))}
          </Card.Content>
        </Card>
      ) : null}

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <SearchField value={search} onChange={setSearch} aria-label={t.media.search} className="min-w-56 flex-1">
            <SearchField.Group>
              <SearchField.SearchIcon />
              <SearchField.Input placeholder={t.media.search} />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>
          <SelectField<TypeFilter>
            label={t.media.type}
            hideLabel
            className="w-36"
            value={type}
            onChange={setType}
            options={[
              { value: "all", label: t.media.typeAll },
              { value: "video", label: t.media.video },
              { value: "image", label: t.media.image },
            ]}
          />
          <SelectField<MediaSort>
            label={t.media.sort}
            hideLabel
            className="w-44"
            value={sort}
            onChange={setSort}
            options={[
              { value: "new", label: t.media.sortNew },
              { value: "name", label: t.media.sortName },
              { value: "size", label: t.media.sortSize },
            ]}
          />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label={t.media.view}>
          {chip(t.media.all, counts.all, "all")}
          {chip(t.media.uncategorized, counts.uncategorized, "uncategorized")}
          {ownCategories.map((c) => chip(c.name, counts.perCategory.get(c.id) ?? 0, { category: c.id }))}
          {counts.shared > 0 ? chip(t.media.shared, counts.shared, "shared") : null}
        </div>
      </div>

      {selecting ? (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 lg:top-0">
          <span className="tabular text-sm font-medium">{fmt(t.media.selected, { n: selected.size })}</span>
          <Button size="sm" variant="secondary" onPress={() => setSelected(new Set(shown.map((m) => m.id)))}>{t.media.selectAll}</Button>
          <Button size="sm" variant="secondary" onPress={() => setSelected(new Set())} isDisabled={selected.size === 0}>{t.media.clear}</Button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <SelectField
              label={t.media.moveTo}
              hideLabel
              className="w-48"
              value={NONE + "-placeholder"}
              onChange={(v) => void moveSelected(v)}
              options={[
                { value: NONE + "-placeholder", label: t.media.moveTo },
                { value: NONE, label: t.media.moveNone },
                ...ownCategories.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            <Button size="sm" variant="secondary" isDisabled={bulk.mine.length === 0} onPress={() => { setBulkGroups([]); shareDialog.open(); }}>
              <Share2 size={16} aria-hidden />
              {t.media.bulkShare}
            </Button>
            <Button size="sm" variant="danger" isDisabled={bulk.mine.length === 0} onPress={() => confirmDelete(bulk.mine)}>
              <Trash2 size={16} aria-hidden />
              {t.media.delete}
            </Button>
          </div>
          {bulk.skipped > 0 ? <p className="w-full text-xs text-[var(--muted)]">{t.media.bulkOnlyMine}</p> : null}
        </div>
      ) : null}

      {media.loading && !media.data ? <Loading /> : null}
      {media.error && !media.data ? <LoadError error={media.error} onRetry={() => void media.reload()} /> : null}
      {media.data && all.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.media.empty}</p> : null}
      {media.data && all.length > 0 && shown.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.media.noResults}</p> : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {shown.map((m) => {
          const isSelected = selected.has(m.id);
          return (
            <Card key={m.id} className={isSelected ? "ring-2 ring-[var(--accent)]" : undefined}>
              <Card.Content className="flex flex-col gap-2">
                <div className="relative">
                  <button
                    type="button"
                    className="block aspect-video w-full cursor-pointer"
                    aria-label={`${selecting ? "" : `${t.media.preview}: `}${m.name}`}
                    onClick={() => {
                      if (selecting) return toggle(m.id);
                      setDetailMedia(m);
                      detailDialog.open();
                    }}
                  >
                    <Thumb media={m} className="h-full w-full" />
                  </button>
                  {selecting ? (
                    <div className="absolute top-1.5 left-1.5 rounded-md bg-[var(--surface)] p-1">
                      <Checkbox isSelected={isSelected} onChange={() => toggle(m.id)} aria-label={m.name}>
                        <Checkbox.Content>
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                        </Checkbox.Content>
                      </Checkbox>
                    </div>
                  ) : null}
                </div>
                <p className="truncate text-sm font-medium" title={m.filename}>{m.name}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Chip size="sm">{m.type === "video" ? t.media.video : t.media.image}</Chip>
                  <span className="tabular text-xs text-[var(--muted)]">{formatBytes(m.size)}</span>
                  {(() => {
                    const notice = mediaNotice(m);
                    if (!notice) return null;
                    if (notice.kind === "checking") return <Chip size="sm">{t.media.checking}</Chip>;
                    if (notice.kind === "converting") return <Chip size="sm" color="warning">{t.media.converting}</Chip>;
                    if (notice.kind === "failed") return <Chip size="sm" color="danger">{t.media.convertFailed}</Chip>;
                    if (notice.kind === "unavailable") return <Chip size="sm" color="warning">{t.media.convertUnavailable}</Chip>;
                    if (notice.kind === "alpha") return <Chip size="sm" color="accent">{t.media.alphaChip}</Chip>;
                    return <Chip size="sm">{t.media.converted}</Chip>;
                  })()}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {m.mine && m.categoryName ? <Chip size="sm" color="accent">{m.categoryName}</Chip> : null}
                  {!m.mine ? <Chip size="sm" color="warning">{fmt(t.share.byOwner, { owner: m.ownerName })}</Chip> : null}
                  {m.mine && m.groupIds.length > 0 ? <Chip size="sm">{fmt(t.share.sharedWith, { n: m.groupIds.length })}</Chip> : null}
                  <Chip size="sm" color={m.usedIn > 0 ? "success" : "default"}>
                    {m.usedIn > 0 ? fmt(t.media.usedIn, { n: m.usedIn }) : t.media.unused}
                  </Chip>
                </div>
              </Card.Content>
            </Card>
          );
        })}
      </div>

      <MediaDetail
        state={detailDialog}
        media={detailMedia}
        categories={ownCategories}
        groups={groups.data ?? []}
        onSaved={() => void refresh()}
        onDelete={(m) => confirmDelete([m])}
      />
      <CategoryManager state={categoryDialog} categories={ownCategories} onChanged={() => void refresh()} />

      <ResponsiveOverlay
        state={shareDialog}
        title={t.media.bulkShare}
        footer={
          <>
            <Button variant="tertiary" onPress={shareDialog.close}>{t.media.cancel}</Button>
            <Button variant="primary" isDisabled={bulkGroups.length === 0} onPress={() => void shareSelected()}>{t.media.bulkShare}</Button>
          </>
        }
      >
        <ShareGroups groups={groups.data ?? []} value={bulkGroups} onChange={setBulkGroups} />
      </ResponsiveOverlay>

      <AlertDialog isOpen={deleteDialog.isOpen} onOpenChange={deleteDialog.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.media.deleteTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>
                  {pendingDelete.length === 1
                    ? pendingDelete[0]!.usedIn > 0
                      ? fmt(t.media.deleteBody, { name: pendingDelete[0]!.name, n: pendingDelete[0]!.usedIn })
                      : fmt(t.media.deleteBodyUnused, { name: pendingDelete[0]!.name })
                    : fmt(t.media.deleteMany, { count: pendingDelete.length })}
                </p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={deleteDialog.close}>{t.media.cancel}</Button>
                <Button variant="danger" onPress={() => void runDelete()}>{t.media.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}
