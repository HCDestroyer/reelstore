import { useCallback, useRef, useState, type DragEvent } from "react";
import { AlertDialog, Button, Card, Chip, Modal, ProgressBar, toast, useOverlayState } from "@heroui/react";
import { Play, Trash2, UploadCloud, X } from "lucide-react";
import { api, ApiError, mediaUrl, uploadMedia } from "../api";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { Thumb } from "../components/Thumb";
import { ACCEPTED_EXTENSIONS, formatBytes, isAccepted } from "../format";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import type { Media } from "../types";

interface UploadJob {
  id: number;
  file: File;
  progress: number;
  error?: string;
  done: boolean;
}

let nextJob = 1;

export function MediaPage() {
  const media = useAsync(api.listMedia);
  const carousels = useAsync(api.listCarousels);
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const [dragging, setDragging] = useState(false);
  const [toDelete, setToDelete] = useState<Media | null>(null);
  const [preview, setPreview] = useState<Media | null>(null);
  const deleteDialog = useOverlayState();
  const previewDialog = useOverlayState();
  const input = useRef<HTMLInputElement>(null);
  const reloadMedia = media.reload;

  const patch = (id: number, change: Partial<UploadJob>) => setJobs((all) => all.map((j) => (j.id === id ? { ...j, ...change } : j)));

  const upload = useCallback(
    async (files: File[]) => {
      const fresh = files.map((file): UploadJob =>
        isAccepted(file.name)
          ? { id: nextJob++, file, progress: 0, done: false }
          : { id: nextJob++, file, progress: 0, done: false, error: t.media.unsupported },
      );
      setJobs((all) => [...all, ...fresh]);
      // One at a time: a big video should not starve the others of bandwidth, and failures stay attributable.
      for (const job of fresh) {
        if (job.error) continue;
        try {
          await uploadMedia(job.file, (progress) => patch(job.id, { progress }));
          patch(job.id, { progress: 1, done: true });
          await reloadMedia();
          // Finished uploads fade out of the queue; failures stay until dismissed.
          setTimeout(() => setJobs((all) => all.filter((j) => j.id !== job.id)), 2500);
        } catch (e) {
          patch(job.id, { error: fmt(t.media.failed, { detail: e instanceof ApiError ? e.message : String(e) }) });
        }
      }
    },
    [reloadMedia],
  );

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void upload([...event.dataTransfer.files]);
  };

  const usage = (id: string) => (carousels.data ?? []).filter((c) => c.items.some((i) => i.mediaId === id));

  const remove = async () => {
    if (!toDelete) return;
    try {
      await api.deleteMedia(toDelete.id);
      toast.success(t.media.deleted);
      deleteDialog.close();
      await Promise.all([media.reload(), carousels.reload()]);
    } catch (e) {
      toast.danger(e instanceof Error ? e.message : String(e));
    }
  };

  const list = media.data ?? [];
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t.media.title} subtitle={t.media.subtitle} />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
          dragging ? "border-[var(--accent)] bg-[var(--surface-secondary)]" : "border-[var(--border)]"
        }`}
      >
        <UploadCloud size={28} aria-hidden className="text-[var(--muted)]" />
        <p className="text-sm">
          {t.media.drop}{" "}
          <button type="button" className="font-semibold text-[var(--accent)] underline" onClick={() => input.current?.click()}>
            {t.media.choose}
          </button>
        </p>
        <p className="text-xs text-[var(--muted)]">{t.media.accepted}</p>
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
                  <Button isIconOnly size="sm" variant="ghost" aria-label={t.media.retryUpload} onPress={() => setJobs((all) => all.filter((j) => j.id !== job.id))}>
                    <X size={16} aria-hidden />
                  </Button>
                ) : null}
              </div>
            ))}
          </Card.Content>
        </Card>
      ) : null}

      {media.loading && !media.data ? <Loading /> : null}
      {media.error && !media.data ? <LoadError error={media.error} onRetry={() => void media.reload()} /> : null}
      {media.data && list.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.media.empty}</p> : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {[...list].reverse().map((m) => {
          const used = usage(m.id);
          return (
            <Card key={m.id}>
              <Card.Content className="flex flex-col gap-2">
                <button
                  type="button"
                  className="group relative aspect-video w-full cursor-pointer"
                  aria-label={`${t.media.preview}: ${m.filename}`}
                  onClick={() => {
                    setPreview(m);
                    previewDialog.open();
                  }}
                >
                  <Thumb media={m} className="h-full w-full" />
                  {m.type === "video" ? (
                    <span className="absolute inset-0 grid place-items-center opacity-0 transition-opacity group-hover:opacity-100">
                      <Play size={28} aria-hidden className="rounded-full bg-black/60 p-1.5 text-white" />
                    </span>
                  ) : null}
                </button>
                <p className="truncate text-sm font-medium" title={m.filename}>{m.filename}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Chip size="sm">{m.type === "video" ? t.media.video : t.media.image}</Chip>
                  <span className="tabular text-xs text-[var(--muted)]">{formatBytes(m.size)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Chip size="sm" color={used.length ? "success" : "default"} className="min-w-0 flex-1">
                    {used.length ? fmt(t.media.usedIn, { n: used.length }) : t.media.unused}
                  </Chip>
                  <Button
                    isIconOnly
                    size="sm"
                    variant="ghost"
                    aria-label={`${t.media.delete}: ${m.filename}`}
                    onPress={() => {
                      setToDelete(m);
                      deleteDialog.open();
                    }}
                  >
                    <Trash2 size={16} aria-hidden />
                  </Button>
                </div>
              </Card.Content>
            </Card>
          );
        })}
      </div>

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
                  {toDelete
                    ? usage(toDelete.id).length
                      ? fmt(t.media.deleteBody, { name: toDelete.filename, n: usage(toDelete.id).length })
                      : fmt(t.media.deleteBodyUnused, { name: toDelete.filename })
                    : null}
                </p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={deleteDialog.close}>{t.media.cancel}</Button>
                <Button variant="danger" onPress={() => void remove()}>{t.media.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>

      <Modal state={previewDialog}>
        <Modal.Backdrop>
          <Modal.Container size="lg">
            <Modal.Dialog>
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>{preview?.filename ?? t.media.preview}</Modal.Heading>
              </Modal.Header>
              <Modal.Body>
                {preview?.type === "video" ? (
                  <video src={mediaUrl(preview)} controls autoPlay muted playsInline className="max-h-[70dvh] w-full rounded-lg bg-black" />
                ) : preview ? (
                  <img src={mediaUrl(preview)} alt={preview.filename} className="max-h-[70dvh] w-full rounded-lg bg-black object-contain" />
                ) : null}
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  );
}
