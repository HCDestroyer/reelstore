import { useBackToClose } from "../hooks/useBackToClose";
import { useState } from "react";
import { AlertDialog, Button, Card, Chip, toast, useOverlayState } from "@heroui/react";
import { ChevronDown, Copy, Eye, EyeOff, Gamepad2, Link2, MonitorPlay, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import { TokenEditor } from "../components/TokenEditor";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { formatDuration } from "../format";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import { useSession } from "../store/session";
import { assignment, connectedCount, connectionText, sortScreens } from "../tokens";
import type { DeviceToken } from "../types";

function TokenValue({ value, startShown }: { value: string; startShown: boolean }) {
  const [shown, setShown] = useState(startShown);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t.screens.copied);
    } catch {
      // Clipboard needs https or localhost; the value is selectable on screen as a fallback.
    }
  };
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-lg bg-[var(--surface-secondary)] px-3 py-2 font-mono text-xs select-all">
        {shown ? value : "•".repeat(24)}
      </code>
      <Button isIconOnly size="sm" variant="secondary" aria-label={shown ? t.screens.hide : t.screens.show} onPress={() => setShown((s) => !s)}>
        {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
      </Button>
      <Button isIconOnly size="sm" variant="secondary" aria-label={t.screens.copy} onPress={() => void copy()}>
        <Copy size={16} aria-hidden />
      </Button>
    </div>
  );
}

function ControlsHelp() {
  const h = t.screens.help;
  const list = (items: readonly string[]) => (
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
      {items.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
  return (
    <details className="group rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <summary className="flex cursor-pointer list-none items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--surface-secondary)]">
          <Gamepad2 size={18} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold">{h.title}</span>
          <span className="block text-xs text-[var(--muted)]">{h.subtitle}</span>
        </span>
        <ChevronDown size={18} aria-hidden className="shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-4 flex flex-col gap-4">
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{h.pairTitle}</h3>
          {list(h.pair)}
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{h.tvTitle}</h3>
          {list(h.tv)}
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">{h.touchTitle}</h3>
          {list(h.touch)}
        </section>
        <p className="text-xs text-[var(--muted)]">{h.pinNote}</p>
      </div>
    </details>
  );
}

export function ScreensPage() {
  const isAdmin = useSession((s) => s.user?.role === "admin");
  const tokens = useAsync(api.listTokens);
  const carousels = useAsync(api.listCarousels);
  // Who is connected right now; refreshed on its own so the "Conectada" chips follow reality.
  const status = useAsync(api.status, 5000);
  const editor = useOverlayState();
  const linker = useOverlayState();
  const deleteDialog = useOverlayState();
  useBackToClose(deleteDialog.isOpen, deleteDialog.close);
  const [editing, setEditing] = useState<DeviceToken | undefined>();
  const [toDelete, setToDelete] = useState<DeviceToken | null>(null);
  /** A token made a moment ago is shown in clear, ready to copy. */
  const [justCreated, setJustCreated] = useState<string | null>(null);

  const remove = async () => {
    if (!toDelete) return;
    try {
      await api.deleteToken(toDelete.id);
      toast.success(t.screens.deleted);
      deleteDialog.close();
      await Promise.all([tokens.reload(), status.reload()]);
    } catch (e) {
      toast.danger(e instanceof Error ? e.message : String(e));
    }
  };

  const players = status.data?.players ?? [];
  // Connected screens first, so what is working is not mixed with what needs attention.
  const list = sortScreens(tokens.data ?? [], players);

  const copyConnection = async (token: DeviceToken) => {
    try {
      await navigator.clipboard.writeText(connectionText(location.origin, token.token));
      toast.success(t.screens.connectionCopied);
    } catch {
      // Clipboard needs https or localhost; the token stays selectable on screen as a fallback.
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.screens.title}
        subtitle={t.screens.subtitle}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onPress={linker.open}>
              <Link2 size={18} aria-hidden />
              {t.screens.link}
            </Button>
            <Button
              variant="secondary"
              onPress={() => {
                setEditing(undefined);
                editor.open();
              }}
            >
              <Plus size={18} aria-hidden />
              {t.screens.new}
            </Button>
          </div>
        }
      />

      {tokens.loading && !tokens.data ? <Loading /> : null}
      {tokens.error && !tokens.data ? <LoadError error={tokens.error} onRetry={() => void tokens.reload()} /> : null}
      {tokens.data && list.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{isAdmin ? t.screens.empty : t.screens.emptyUser}</p> : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {list.map((token) => {
          const a = assignment(token, carousels.data ?? []);
          const online = connectedCount(token.id, players);
          const live = players.filter((p) => p.tokenId === token.id);
          return (
            <Card key={token.id}>
              <Card.Content className="flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <MonitorPlay size={20} aria-hidden className="mt-0.5 text-[var(--muted)]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold">{token.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Chip size="sm" color={online > 0 ? "success" : "default"}>
                        {online > 0 ? t.screens.online : t.screens.offline}
                      </Chip>
                      {online > 0 ? (
                        <span className="tabular text-xs text-[var(--muted)]">
                          {fmt(t.screens.onlineDetail, { n: online })} · {formatDuration(Math.round((Date.now() - Math.min(...live.map((p) => p.since))) / 1000))}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {a.all ? <Chip size="sm" color="accent">{t.screens.allPlaylists}</Chip> : null}
                  {a.names.map((name) => (
                    <Chip key={name} size="sm">{name}</Chip>
                  ))}
                  {a.missing > 0 ? <Chip size="sm" color="danger">{fmt(t.screens.missing, { n: a.missing })}</Chip> : null}
                  {!a.all && a.names.length === 0 && a.missing === 0 ? <span className="text-xs text-[var(--danger)]">{t.screens.nonePlaylists}</span> : null}
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-[var(--muted)]">{t.screens.token}</span>
                  <TokenValue value={token.token} startShown={justCreated === token.id} />
                  {justCreated === token.id ? <p className="text-xs text-[var(--muted)]">{t.screens.createdHint}</p> : null}
                </div>

                <div className="flex flex-wrap justify-end gap-2">
                  <Button size="sm" variant="tertiary" onPress={() => void copyConnection(token)}>
                    <Copy size={16} aria-hidden />
                    {t.screens.copyConnection}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      setEditing(token);
                      editor.open();
                    }}
                  >
                    <Pencil size={16} aria-hidden />
                    {t.screens.edit}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger-soft"
                    aria-label={`${t.screens.delete}: ${token.name}`}
                    onPress={() => {
                      setToDelete(token);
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

      <ControlsHelp />

      <TokenEditor
        state={linker}
        link
        carousels={carousels.data ?? []}
        onSaved={(saved) => {
          setJustCreated(saved.id);
          void tokens.reload();
        }}
      />

      <TokenEditor
        state={editor}
        token={editing}
        carousels={carousels.data ?? []}
        onSaved={(saved, created) => {
          if (created) setJustCreated(saved.id);
          void tokens.reload();
        }}
      />

      <AlertDialog isOpen={deleteDialog.isOpen} onOpenChange={deleteDialog.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.screens.deleteTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{toDelete ? fmt(t.screens.deleteBody, { name: toDelete.name }) : null}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={deleteDialog.close}>{t.screens.cancel}</Button>
                <Button variant="danger" onPress={() => void remove()}>{t.screens.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}
