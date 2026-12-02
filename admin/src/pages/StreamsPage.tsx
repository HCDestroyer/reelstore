import { useState } from "react";
import { AlertDialog, Alert, Button, Card, Chip, toast, useOverlayState } from "@heroui/react";
import { Eye, Pencil, Plus, Radio, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { StreamEditor } from "../components/StreamEditor";
import { StreamPreview } from "../components/StreamPreview";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import { useSession } from "../store/session";
import { priorityBadge } from "../priority";
import { maskUrl } from "../streams";
import type { Stream } from "../types";

export function StreamsPage() {
  const isAdmin = useSession((s) => s.user?.role === "admin");
  // The list refreshes by itself so the "converting now" mark follows what the screens are doing.
  const streams = useAsync(api.listStreams, 5000);
  const groups = useAsync(api.listGroups);
  const capabilities = useAsync(() => (isAdmin ? api.streamCapabilities() : Promise.resolve(undefined)));
  const editor = useOverlayState();
  const preview = useOverlayState();
  const del = useOverlayState();
  const [editing, setEditing] = useState<Stream | undefined>();
  const [previewing, setPreviewing] = useState<Stream | null>(null);
  const [target, setTarget] = useState<Stream | null>(null);

  const remove = async () => {
    if (!target) return;
    try {
      await api.deleteStream(target.id);
      toast.success(t.streams.deleted);
      del.close();
      await streams.reload();
    } catch (e) {
      toast.danger(e instanceof ApiError ? e.message : String(e));
    }
  };

  const list = streams.data ?? [];
  const caps = capabilities.data;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.streams.title}
        subtitle={isAdmin ? t.streams.subtitle : t.streams.adminsOnly}
        actions={
          isAdmin ? (
            <Button variant="primary" onPress={() => { setEditing(undefined); editor.open(); }}>
              <Plus size={18} aria-hidden />
              {t.streams.new}
            </Button>
          ) : null
        }
      />

      {caps && !caps.ffmpeg ? (
        <Alert status="warning">
          <Alert.Content>
            <Alert.Title>{t.streams.noFfmpeg}</Alert.Title>
            <Alert.Description>{t.streams.noFfmpegHelp}</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}
      {caps?.ffmpeg && !caps.protocols.srt ? (
        <Alert status="warning">
          <Alert.Content>
            <Alert.Description>{t.streams.noSrt}</Alert.Description>
          </Alert.Content>
        </Alert>
      ) : null}

      {streams.loading && !streams.data ? <Loading /> : null}
      {streams.error && !streams.data ? <LoadError error={streams.error} onRetry={() => void streams.reload()} /> : null}
      {streams.data && list.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{isAdmin ? t.streams.empty : t.streams.emptyUser}</p> : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {list.map((s) => (
          <Card key={s.id}>
            <Card.Content className="flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <Radio size={20} aria-hidden className="mt-0.5 text-[var(--accent)]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold">{s.name}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Chip size="sm">{s.protocol ? t.streams.proto[s.protocol] : "?"}</Chip>
                    <Chip size="sm" color={s.via === "server" ? "accent" : "default"}>{t.streams.via[s.via]}</Chip>
                    {s.via === "server" ? (
                      <Chip size="sm" color={s.live.running ? "success" : "default"} title={t.streams.runningHelp}>
                        {s.live.running ? t.streams.running : t.streams.idle}
                      </Chip>
                    ) : null}
                    {(() => {
                      const badge = priorityBadge(s);
                      if (badge === "off") return null;
                      return (
                        <Chip size="sm" color={badge === "waiting" ? "default" : "success"} title={badge === "waiting" ? t.priority.waitingHelp : badge === "live" ? t.priority.liveHelp : undefined}>
                          {badge === "always" ? t.priority.chipAlways : badge === "live" ? t.priority.chipLive : t.priority.chipWaiting}
                        </Chip>
                      );
                    })()}
                    {!s.mine ? <Chip size="sm" color="warning">{fmt(t.streams.owner, { owner: s.ownerName })}</Chip> : null}
                    <Chip size="sm" color={s.usedIn > 0 ? "success" : "default"}>{s.usedIn > 0 ? fmt(t.streams.usedIn, { n: s.usedIn }) : t.streams.unused}</Chip>
                  </div>
                </div>
              </div>
              <code className="truncate rounded-lg bg-[var(--surface-secondary)] px-3 py-2 font-mono text-xs" title={maskUrl(s.url)}>{maskUrl(s.url)}</code>
              {s.live.error ? <p className="text-xs text-[var(--danger)]">{s.live.error}</p> : null}
              <div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="secondary" onPress={() => { setPreviewing(s); preview.open(); }}>
                  <Eye size={16} aria-hidden />
                  {t.streams.preview}
                </Button>
                {s.canManage ? (
                  <>
                    <Button size="sm" variant="secondary" onPress={() => { setEditing(s); editor.open(); }}>
                      <Pencil size={16} aria-hidden />
                      {t.streams.edit}
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={`${t.streams.delete}: ${s.name}`} onPress={() => { setTarget(s); del.open(); }}>
                      <Trash2 size={16} aria-hidden />
                    </Button>
                  </>
                ) : null}
              </div>
            </Card.Content>
          </Card>
        ))}
      </div>
      {caps?.ffmpeg ? <p className="text-xs text-[var(--muted)]">{fmt(t.streams.maxHelp, { n: caps.maxStreams })}</p> : null}

      <StreamEditor state={editor} stream={editing} groups={groups.data ?? []} capabilities={caps} onSaved={() => void streams.reload()} />
      <StreamPreview state={preview} stream={previewing} />

      <AlertDialog isOpen={del.isOpen} onOpenChange={del.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.streams.deleteTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{target ? (target.usedIn > 0 ? fmt(t.streams.deleteBody, { name: target.name, n: target.usedIn }) : fmt(t.streams.deleteBodyUnused, { name: target.name })) : null}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={del.close}>{t.streams.cancel}</Button>
                <Button variant="danger" onPress={() => void remove()}>{t.streams.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}
