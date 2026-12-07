import { useState } from "react";
import { AlertDialog, Button, Card, Chip, toast, useOverlayState } from "@heroui/react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { api, ApiError, mediaUrl } from "../api";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { TeamEditor } from "../components/TeamEditor";
import { useAsync } from "../hooks/useAsync";
import { useBackToClose } from "../hooks/useBackToClose";
import { fmt, t } from "../i18n/es";
import type { Team } from "../types";

/** Equipos: the library of teams (crest, colours, players) that scoreboards and line-ups are filled from. */
export function TeamsPage() {
  const teams = useAsync(api.listTeams);
  const media = useAsync(api.listMedia);
  const groups = useAsync(api.listGroups);
  const editor = useOverlayState();
  const del = useOverlayState();
  useBackToClose(del.isOpen, del.close);
  const [editing, setEditing] = useState<Team | undefined>();
  const [toDelete, setToDelete] = useState<Team | null>(null);
  const list = teams.data ?? [];
  const mediaById = new Map((media.data ?? []).map((m) => [m.id, m]));

  const remove = async () => {
    if (!toDelete) return;
    try {
      await api.deleteTeam(toDelete.id);
      toast.success(t.teams.removed);
      del.close();
      await teams.reload();
    } catch (e) {
      toast.danger(e instanceof ApiError ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.teams.title}
        subtitle={t.teams.subtitle}
        actions={
          <Button variant="primary" onPress={() => { setEditing(undefined); editor.open(); }}>
            <Plus size={18} aria-hidden />
            {t.teams.new}
          </Button>
        }
      />
      {teams.loading && !teams.data ? <Loading /> : null}
      {teams.error && !teams.data ? <LoadError error={teams.error} onRetry={() => void teams.reload()} /> : null}
      {teams.data && list.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.teams.empty}</p> : null}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {list.map((team) => {
          const logo = team.logoMediaId ? mediaById.get(team.logoMediaId) : undefined;
          return (
            <Card key={team.id} data-team={team.name}>
              <Card.Content className="flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-[var(--surface-secondary)]">
                    {logo ? <img src={mediaUrl(logo)} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-sm font-bold">{team.short}</span>}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold">{team.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Chip size="sm">{team.short}</Chip>
                      <Chip size="sm">{fmt(t.teams.playerCount, { n: team.players.length })}</Chip>
                      <Chip size="sm" color={team.usedIn > 0 ? "success" : "default"}>{team.usedIn > 0 ? fmt(t.teams.usedIn, { n: team.usedIn }) : t.teams.unused}</Chip>
                      {!team.mine ? <Chip size="sm" color="warning">{fmt(t.teams.byOwner, { owner: team.ownerName })}</Chip> : null}
                    </div>
                  </div>
                  <span className="flex shrink-0 gap-1" aria-hidden>
                    <span className="h-6 w-6 rounded-full border border-[var(--border)]" style={{ background: team.color }} />
                    <span className="h-6 w-6 rounded-full border border-[var(--border)]" style={{ background: team.color2 }} />
                  </span>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button size="sm" variant="secondary" onPress={() => { setEditing(team); editor.open(); }}>
                    <Pencil size={16} aria-hidden />
                    {t.teams.edit}
                  </Button>
                  {team.canManage ? (
                    <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.teams.removeConfirm}: ${team.name}`} onPress={() => { setToDelete(team); del.open(); }}>
                      <Trash2 size={16} aria-hidden />
                    </Button>
                  ) : null}
                </div>
              </Card.Content>
            </Card>
          );
        })}
      </div>

      <TeamEditor state={editor} team={editing} media={media.data ?? []} groups={groups.data ?? []} onSaved={() => void teams.reload()} />

      <AlertDialog isOpen={del.isOpen} onOpenChange={del.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.teams.removeTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{t.teams.removeBody}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={del.close}>{t.common.cancel}</Button>
                <Button variant="danger" onPress={() => void remove()}>{t.teams.removeConfirm}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}
