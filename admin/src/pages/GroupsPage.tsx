import { useBackToClose } from "../hooks/useBackToClose";
import { useState } from "react";
import { AlertDialog, Button, Card, Checkbox, CheckboxGroup, Chip, Input, Label, TextField, toast, useOverlayState, type UseOverlayStateReturn } from "@heroui/react";
import { Pencil, Plus, Trash2, Users } from "lucide-react";
import { api, ApiError } from "../api";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { ResponsiveOverlay } from "../components/ResponsiveOverlay";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import { useSession } from "../store/session";
import type { Group, User } from "../types";

const detail = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

export function GroupsPage() {
  const isAdmin = useSession((s) => s.user?.role === "admin");
  const groups = useAsync(api.listGroups);
  // Only administrators may list users (to pick members); others see their groups read-only.
  const users = useAsync(() => (isAdmin ? api.listUsers() : Promise.resolve([] as User[])));
  const editor = useOverlayState();
  const del = useOverlayState();
  useBackToClose(del.isOpen, del.close);
  const [editing, setEditing] = useState<Group | undefined>();
  const [target, setTarget] = useState<Group | null>(null);

  const remove = async () => {
    if (!target) return;
    try {
      await api.deleteGroup(target.id);
      toast.success(t.groups.deleted);
      del.close();
      await groups.reload();
    } catch (e) {
      toast.danger(detail(e));
    }
  };

  const list = groups.data ?? [];
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.groups.title}
        subtitle={isAdmin ? t.groups.subtitleAdmin : t.groups.subtitleUser}
        actions={
          isAdmin ? (
            <Button variant="primary" onPress={() => { setEditing(undefined); editor.open(); }}>
              <Plus size={18} aria-hidden />
              {t.groups.new}
            </Button>
          ) : null
        }
      />

      {groups.loading && !groups.data ? <Loading /> : null}
      {groups.error && !groups.data ? <LoadError error={groups.error} onRetry={() => void groups.reload()} /> : null}
      {groups.data && list.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{isAdmin ? t.groups.empty : t.groups.emptyUser}</p> : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {list.map((g) => (
          <Card key={g.id}>
            <Card.Content className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <Users size={20} aria-hidden className="text-[var(--muted)]" />
                <p className="min-w-0 flex-1 truncate text-base font-semibold">{g.name}</p>
                <span className="tabular text-xs text-[var(--muted)]">{fmt(t.groups.members, { n: g.members.length })}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {g.members.map((m) => (
                  <Chip key={m.id} size="sm">{m.name}</Chip>
                ))}
              </div>
              {isAdmin ? (
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onPress={() => { setEditing(g); editor.open(); }}>
                    <Pencil size={16} aria-hidden />
                    {t.groups.edit}
                  </Button>
                  <Button size="sm" variant="danger-soft" aria-label={`${t.groups.delete}: ${g.name}`} onPress={() => { setTarget(g); del.open(); }}>
                    <Trash2 size={16} aria-hidden />
                  </Button>
                </div>
              ) : null}
            </Card.Content>
          </Card>
        ))}
      </div>

      <GroupEditor state={editor} group={editing} users={users.data ?? []} onSaved={() => void groups.reload()} />

      <AlertDialog isOpen={del.isOpen} onOpenChange={del.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.groups.deleteTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{target ? fmt(t.groups.deleteBody, { name: target.name }) : null}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={del.close}>{t.groups.cancel}</Button>
                <Button variant="danger" onPress={() => void remove()}>{t.groups.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}

function GroupEditor(props: { state: UseOverlayStateReturn; group?: Group; users: readonly User[]; onSaved: () => void }) {
  return props.state.isOpen ? <GroupForm key={props.group?.id ?? "new"} {...props} /> : null;
}

function GroupForm({ state, group, users, onSaved }: { state: UseOverlayStateReturn; group?: Group; users: readonly User[]; onSaved: () => void }) {
  const [name, setName] = useState(group?.name ?? "");
  const [members, setMembers] = useState<string[]>(group?.memberIds ?? []);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const bad = name.trim() === "";

  const save = async () => {
    setSubmitted(true);
    if (bad) return;
    setPending(true);
    try {
      const draft = { name: name.trim(), memberIds: members };
      if (group) await api.updateGroup(group.id, draft);
      else await api.createGroup(draft);
      toast.success(t.groups.saved);
      onSaved();
      state.close();
    } catch (e) {
      toast.danger(fmt(t.groups.saveFailed, { detail: detail(e) }));
    } finally {
      setPending(false);
    }
  };

  return (
    <ResponsiveOverlay
      state={state}
      title={group ? t.groups.editTitle : t.groups.newTitle}
      footer={
        <>
          <Button variant="tertiary" onPress={state.close}>{t.groups.cancel}</Button>
          <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.groups.save}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <TextField value={name} onChange={setName} isInvalid={submitted && bad} autoFocus>
          <Label>{t.groups.name}</Label>
          <Input placeholder={t.groups.namePlaceholder} />
          {submitted && bad ? <p className="text-xs text-[var(--danger)]">{t.groups.nameRequired}</p> : null}
        </TextField>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">{t.groups.membersLabel}</span>
          {users.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">{t.groups.noUsers}</p>
          ) : (
            <CheckboxGroup value={members} onChange={setMembers} aria-label={t.groups.membersLabel}>
              {users.map((u) => (
                <Checkbox key={u.id} value={u.id}>
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium">{u.name}</span>
                      <span className="font-mono text-xs text-[var(--muted)]">{u.username}</span>
                      {u.disabled ? <Chip size="sm" color="danger">{t.users.disabled}</Chip> : null}
                    </span>
                  </Checkbox.Content>
                </Checkbox>
              ))}
            </CheckboxGroup>
          )}
        </div>
      </div>
    </ResponsiveOverlay>
  );
}
