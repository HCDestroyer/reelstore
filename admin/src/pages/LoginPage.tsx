import { Brand } from "../components/Brand";
import { useState, type FormEvent } from "react";
import { Button, Card, Input, Label, TextField } from "@heroui/react";
import { LogIn } from "lucide-react";
import { ApiError, login } from "../api";
import { ThemeToggle } from "../components/ThemeToggle";
import { fmt, t } from "../i18n/es";
import { useSession } from "../store/session";

export function LoginPage() {
  const signIn = useSession((s) => s.signIn);
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      signIn(await login(user.trim(), password));
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) setError(fmt(t.login.locked, { seconds: e.retryAfter || 30 }));
      else if (e instanceof ApiError && e.status === 401) setError(t.login.wrong);
      else setError(t.login.network);
      setPassword("");
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="relative grid min-h-dvh place-items-center bg-[var(--background)] px-4 py-8 pt-safe pb-safe">
      <div className="absolute top-3 right-3">
        <ThemeToggle />
      </div>
      <Card className="w-full max-w-sm">
        <Card.Content>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <div>
              <p className="mb-2 text-base font-bold tracking-tight"><Brand size={44} /></p>
              <h1 className="text-2xl font-bold tracking-tight">{t.login.title}</h1>
              <p className="text-sm text-[var(--muted)]">{t.login.subtitle}</p>
            </div>
            <TextField value={user} onChange={(v) => { setUser(v); setError(""); }} autoFocus isInvalid={!!error}>
              <Label>{t.login.user}</Label>
              <Input autoComplete="username" autoCapitalize="none" />
            </TextField>
            <TextField value={password} onChange={(v) => { setPassword(v); setError(""); }} isInvalid={!!error}>
              <Label>{t.login.password}</Label>
              <Input type="password" autoComplete="current-password" />
              {error ? <p role="alert" className="text-xs text-[var(--danger)]">{error}</p> : null}
            </TextField>
            <Button type="submit" variant="primary" isPending={pending} isDisabled={!user.trim() || !password}>
              <LogIn size={18} aria-hidden />
              {t.login.submit}
            </Button>
          </form>
        </Card.Content>
      </Card>
    </main>
  );
}
