import { useBackToClose } from "../hooks/useBackToClose";
import { useState } from "react";
import { AlertDialog, Button, Card, Chip, Input, Label, ListBox, Select, Switch, TextField, toast, useOverlayState, type UseOverlayStateReturn } from "@heroui/react";
import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { ResponsiveOverlay } from "../components/ResponsiveOverlay";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import { MIN_PASSWORD } from "../password";
import { useSession } from "../store/session";
import type { Group, Role, User } from "../types";

const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;
const detail = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

export function UsersPage() {
  const users = useAsync(api.listUsers);
  const groups = useAsync(api.listGroups);
  const me = useSession((s) => s.user);
  const editor = useOverlayState();
  const reset = useOverlayState();
  const del = useOverlayState();
  useBackToClose(del.isOpen, del.close);
  const [editing, setEditing] = useState<User | undefined>();
  const [target, setTarget] = useState<User | null>(null);

  const remove = async () => {
    if (!target) return;
    try {
      await api.deleteUser(target.id);
      toast.success(t.users.deleted);
      del.close();
      await users.reload();
    } catch (e) {
      toast.danger(detail(e));
    }
  };

  const groupName = new Map((groups.data ?? []).map((g) => [g.id, g.name]));
  const list = users.data ?? [];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.users.title}
        subtitle={t.users.subtitle}
        actions={
          <Button variant="primary" onPress={() => { setEditing(undefined); editor.open(); }}>
            <Plus size={18} aria-hidden />
            {t.users.new}
          </Button>
        }
      />

      {users.loading && !users.data ? <Loading /> : null}
      {users.error && !users.data ? <LoadError error={users.error} onRetry={() => void users.reload()} /> : null}
      {users.data && list.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.users.empty}</p> : null}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {list.map((u) => (
          <Card key={u.id}>
            <Card.Content className="flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold">
                    {u.name}
                    {u.id === me?.id ? <span className="ml-2 text-xs font-normal text-[var(--muted)]">({t.users.you})</span> : null}
                  </p>
                  <p className="truncate font-mono text-xs text-[var(--muted)]">{u.username}</p>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5">
                  <Chip size="sm" color={u.role === "admin" ? "accent" : "default"}>{u.role === "admin" ? t.users.roleAdmin : t.users.roleUser}</Chip>
                  {u.disabled ? <Chip size="sm" color="danger">{t.users.disabled}</Chip> : null}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {u.groupIds.length === 0 ? <span className="text-xs text-[var(--muted)]">—</span> : u.groupIds.map((id) => <Chip key={id} size="sm">{groupName.get(id) ?? id}</Chip>)}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="secondary" onPress={() => { setEditing(u); editor.open(); }}>
                  <Pencil size={16} aria-hidden />
                  {t.users.edit}
                </Button>
                <Button size="sm" variant="secondary" onPress={() => { setTarget(u); reset.open(); }}>
                  <KeyRound size={16} aria-hidden />
                  {t.users.resetPassword}
                </Button>
                {u.id !== me?.id ? (
                  <Button size="sm" variant="danger-soft" aria-label={`${t.users.delete}: ${u.name}`} onPress={() => { setTarget(u); del.open(); }}>
                    <Trash2 size={16} aria-hidden />
                  </Button>
                ) : null}
              </div>
            </Card.Content>
          </Card>
        ))}
      </div>

      <UserEditor state={editor} user={editing} self={editing?.id === me?.id} onSaved={() => { void users.reload(); void groups.reload(); }} />
      <ResetPassword state={reset} user={target} />

      <AlertDialog isOpen={del.isOpen} onOpenChange={del.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.users.deleteTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{target ? fmt(t.users.deleteBody, { name: target.name }) : null}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={del.close}>{t.users.cancel}</Button>
                <Button variant="danger" onPress={() => void remove()}>{t.users.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}

function UserEditor({ state, user, self, onSaved }: { state: UseOverlayStateReturn; user?: User; self: boolean; onSaved: () => void }) {
  return state.isOpen ? <UserForm key={user?.id ?? "new"} state={state} user={user} self={self} onSaved={onSaved} /> : null;
}

function UserForm({ state, user, self, onSaved }: { state: UseOverlayStateReturn; user?: User; self: boolean; onSaved: () => void }) {
  const [username, setUsername] = useState(user?.username ?? "");
  const [name, setName] = useState(user?.name ?? "");
  const [role, setRole] = useState<Role>(user?.role ?? "user");
  const [password, setPassword] = useState("");
  const [disabled, setDisabled] = useState(user?.disabled ?? false);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const creating = !user;
  const bad = {
    username: creating && !USERNAME_RE.test(username.trim()),
    name: name.trim() === "",
    password: creating && password.length < MIN_PASSWORD,
  };

  const save = async () => {
    setSubmitted(true);
    if (bad.username || bad.name || bad.password) return;
    setPending(true);
    try {
      if (user) await api.updateUser(user.id, { name: name.trim(), role, disabled });
      else await api.createUser({ username: username.trim(), name: name.trim(), role, password });
      toast.success(creating ? t.users.created : t.users.saved);
      onSaved();
      state.close();
    } catch (e) {
      toast.danger(fmt(t.users.saveFailed, { detail: detail(e) }));
    } finally {
      setPending(false);
    }
  };

  return (
    <ResponsiveOverlay
      state={state}
      title={creating ? t.users.new : t.users.edit}
      footer={
        <>
          <Button variant="tertiary" onPress={state.close}>{t.users.cancel}</Button>
          <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.users.save}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {creating ? (
          <TextField value={username} onChange={setUsername} isInvalid={submitted && bad.username} autoFocus>
            <Label>{t.users.username}</Label>
            <Input autoComplete="off" autoCapitalize="none" />
            <p className={`text-xs ${submitted && bad.username ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>{submitted && bad.username ? t.users.usernameInvalid : t.users.usernameHelp}</p>
          </TextField>
        ) : null}
        <TextField value={name} onChange={setName} isInvalid={submitted && bad.name}>
          <Label>{t.users.name}</Label>
          <Input autoComplete="off" />
          {submitted && bad.name ? <p className="text-xs text-[var(--danger)]">{t.users.nameRequired}</p> : null}
        </TextField>
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">{t.users.role}</span>
          <Select selectedKey={role} onSelectionChange={(k) => setRole(String(k) as Role)} aria-label={t.users.role} className="w-full">
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id="user" textValue={t.users.roleUser}>{t.users.roleUser}</ListBox.Item>
                <ListBox.Item id="admin" textValue={t.users.roleAdmin}>{t.users.roleAdmin}</ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>
          <p className="text-xs text-[var(--muted)]">{t.users.roleHelp}</p>
        </div>
        {creating ? (
          <TextField value={password} onChange={setPassword} isInvalid={submitted && bad.password}>
            <Label>{t.users.password}</Label>
            <Input type="password" autoComplete="new-password" />
            <p className={`text-xs ${submitted && bad.password ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>{submitted && bad.password ? t.users.passwordShort : t.users.passwordHelp}</p>
          </TextField>
        ) : (
          <div className="flex flex-col gap-1">
            <Switch isSelected={disabled} onChange={setDisabled} isDisabled={self} aria-label={t.users.disabled}>
              <Switch.Content className="flex items-center gap-3">
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <span className="text-sm font-medium">{t.users.disabled}</span>
              </Switch.Content>
            </Switch>
            <p className="text-xs text-[var(--muted)]">{t.users.disabledHelp}</p>
          </div>
        )}
      </div>
    </ResponsiveOverlay>
  );
}

function ResetPassword({ state, user }: { state: UseOverlayStateReturn; user: User | null }) {
  return state.isOpen && user ? <ResetForm key={user.id} state={state} user={user} /> : null;
}

function ResetForm({ state, user }: { state: UseOverlayStateReturn; user: User }) {
  const [password, setPassword] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const bad = password.length < MIN_PASSWORD;

  const save = async () => {
    setSubmitted(true);
    if (bad) return;
    setPending(true);
    try {
      await api.resetPassword(user.id, password);
      toast.success(t.users.resetDone);
      state.close();
    } catch (e) {
      toast.danger(fmt(t.users.saveFailed, { detail: detail(e) }));
    } finally {
      setPending(false);
    }
  };

  return (
    <ResponsiveOverlay
      state={state}
      title={fmt(t.users.resetTitle, { name: user.name })}
      footer={
        <>
          <Button variant="tertiary" onPress={state.close}>{t.users.cancel}</Button>
          <Button variant="primary" onPress={() => void save()} isPending={pending}>{t.users.save}</Button>
        </>
      }
    >
      <TextField value={password} onChange={setPassword} isInvalid={submitted && bad} autoFocus>
        <Label>{t.users.password}</Label>
        <Input type="password" autoComplete="new-password" />
        <p className={`text-xs ${submitted && bad ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>{submitted && bad ? t.users.passwordShort : t.users.passwordHelp}</p>
      </TextField>
    </ResponsiveOverlay>
  );
}

export type { Group };
