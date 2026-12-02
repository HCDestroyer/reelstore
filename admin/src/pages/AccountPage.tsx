import { useState, type FormEvent } from "react";
import { Button, Card, Chip, Input, Label, TextField, toast } from "@heroui/react";
import { KeyRound } from "lucide-react";
import { api, ApiError } from "../api";
import { PageHeader } from "../components/PageHeader";
import { useAsync } from "../hooks/useAsync";
import { passwordFormProblem } from "../password";
import { fmt, t } from "../i18n/es";
import { useSession } from "../store/session";

export function AccountPage() {
  const user = useSession((s) => s.user);
  const renew = useSession((s) => s.renew);
  const groups = useAsync(api.listGroups);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string>("");
  const [pending, setPending] = useState(false);
  const [touched, setTouched] = useState(false);

  const problem = passwordFormProblem(current, next, repeat);
  const message = problem === "short" ? t.account.tooShort : problem === "mismatch" ? t.account.mismatch : problem === "same" ? t.account.same : "";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    setError("");
    if (problem) return;
    setPending(true);
    try {
      // The server answers with a new session: changing the password ends the others, including this device's old one.
      renew(await api.changePassword(current, next));
      toast.success(t.account.changed);
      setCurrent("");
      setNext("");
      setRepeat("");
      setTouched(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setError(t.account.wrongCurrent);
      else if (e instanceof ApiError && e.status === 401) return; // the session ended: the login takes over
      else setError(fmt(t.account.failed, { detail: e instanceof Error ? e.message : String(e) }));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <PageHeader title={t.account.title} subtitle={t.account.subtitle} />

      <Card>
        <Card.Content className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">{t.account.profile}</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-[var(--muted)]">{t.account.name}</dt>
            <dd>{user?.name}</dd>
            <dt className="text-[var(--muted)]">{t.account.username}</dt>
            <dd className="font-mono text-xs">{user?.username}</dd>
            <dt className="text-[var(--muted)]">{t.account.role}</dt>
            <dd>
              <Chip size="sm" color={user?.role === "admin" ? "accent" : "default"}>
                {user?.role === "admin" ? t.users.roleAdmin : t.users.roleUser}
              </Chip>
            </dd>
            <dt className="text-[var(--muted)]">{t.account.groups}</dt>
            <dd className="flex flex-wrap gap-1.5">
              {(groups.data ?? []).length === 0 ? (
                <span className="text-[var(--muted)]">{t.account.noGroups}</span>
              ) : (
                (groups.data ?? []).map((g) => (
                  <Chip key={g.id} size="sm">{g.name}</Chip>
                ))
              )}
            </dd>
          </dl>
        </Card.Content>
      </Card>

      <Card>
        <Card.Content>
          <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
            <div>
              <h2 className="text-base font-semibold">{t.account.passwordTitle}</h2>
              <p className="text-xs text-[var(--muted)]">{t.account.passwordHelp}</p>
            </div>
            {/* The username lets password managers file the new password under the right account. */}
            <input type="text" name="username" autoComplete="username" value={user?.username ?? ""} readOnly hidden />
            <TextField value={current} onChange={(v) => { setCurrent(v); setError(""); }} isInvalid={!!error && error === t.account.wrongCurrent}>
              <Label>{t.account.current}</Label>
              <Input type="password" autoComplete="current-password" />
              {error === t.account.wrongCurrent ? <p role="alert" className="text-xs text-[var(--danger)]">{error}</p> : null}
            </TextField>
            <TextField value={next} onChange={(v) => { setNext(v); setError(""); }} isInvalid={touched && (problem === "short" || problem === "same")}>
              <Label>{t.account.newPassword}</Label>
              <Input type="password" autoComplete="new-password" />
            </TextField>
            <TextField value={repeat} onChange={(v) => { setRepeat(v); setError(""); }} isInvalid={touched && problem === "mismatch"}>
              <Label>{t.account.repeat}</Label>
              <Input type="password" autoComplete="new-password" />
              {touched && message ? <p role="alert" className="text-xs text-[var(--danger)]">{message}</p> : null}
            </TextField>
            {error && error !== t.account.wrongCurrent ? <p role="alert" className="text-xs text-[var(--danger)]">{error}</p> : null}
            <div>
              <Button type="submit" variant="primary" isPending={pending} isDisabled={!current || !next || !repeat}>
                <KeyRound size={18} aria-hidden />
                {t.account.submit}
              </Button>
            </div>
          </form>
        </Card.Content>
      </Card>
    </div>
  );
}
