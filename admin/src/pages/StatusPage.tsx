import { useState } from "react";
import { Button, Card, Chip, toast } from "@heroui/react";
import { ArrowRight, Check, Copy, Eye, EyeOff, Film, GalleryHorizontal, MonitorPlay } from "lucide-react";
import { api } from "../api";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { formatBytes, formatDuration } from "../format";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import { nextStep, setupComplete, setupSteps } from "../status";

function Kpi({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint: string }) {
  return (
    <Card>
      <Card.Content className="flex flex-col gap-1">
        <div className="flex items-center gap-1.5 text-sm text-[var(--muted)]">
          {icon}
          {label}
        </div>
        <div className="tabular text-2xl font-bold tracking-tight lg:text-3xl">{value}</div>
        <div className="text-xs text-[var(--muted)]">{hint}</div>
      </Card.Content>
    </Card>
  );
}

function CopyRow({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t.status.copied);
    } catch {
      // Clipboard needs https or localhost; the value is selectable on screen as a fallback.
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-[var(--surface-secondary)] px-3 py-2 font-mono text-xs select-all">
          {shown ? value : "•".repeat(Math.min(value.length, 24))}
        </code>
        {secret ? (
          <Button isIconOnly size="sm" variant="secondary" aria-label={shown ? t.status.hide : t.status.show} onPress={() => setShown((s) => !s)}>
            {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          </Button>
        ) : null}
        <Button isIconOnly size="sm" variant="secondary" aria-label={t.status.copy} onPress={() => void copy()}>
          <Copy size={16} aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/** The first steps, until a screen is playing something: what is done, and a button to the next one. */
function SetupCard({ status }: { status: Parameters<typeof setupSteps>[0] }) {
  const steps = setupSteps(status);
  if (setupComplete(steps)) return null;
  const next = nextStep(steps);
  const text = { media: [t.setup.media, t.setup.mediaHelp], playlist: [t.setup.playlist, t.setup.playlistHelp], screen: [t.setup.screen, t.setup.screenHelp] } as const;
  return (
    <section className="flex flex-col gap-4 rounded-3xl border border-[var(--rs-vivid)] bg-[var(--surface)] p-5" aria-label={t.setup.title}>
      <div>
        <h2 className="text-base font-semibold">{t.setup.title}</h2>
        <p className="text-xs text-[var(--muted)]">{t.setup.subtitle}</p>
      </div>
      <ol className="flex flex-col gap-2">
        {steps.map((step, i) => (
          <li key={step.id}>
            <a
              href={step.hash}
              className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 ${step.id === next?.id ? "bg-[var(--rs-vivid-tint)] shadow-[inset_0_0_0_1px_var(--rs-vivid)]" : "hover:bg-[var(--surface-secondary)]"}`}
            >
              <span
                className="grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold"
                style={step.done ? { background: "var(--rs-success-solid)", color: "var(--rs-on-solid)" } : { boxShadow: "inset 0 0 0 2px var(--border)" }}
              >
                {step.done ? <Check size={16} aria-hidden /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-sm font-medium ${step.done ? "text-[var(--muted)] line-through" : ""}`}>{text[step.id][0]}</span>
                <span className="block text-xs text-[var(--muted)]">{text[step.id][1]}</span>
              </span>
              {step.id === next?.id ? <ArrowRight size={18} aria-hidden style={{ color: "var(--rs-vivid-text)" }} /> : null}
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function StatusPage() {
  const { data, error, loading, reload } = useAsync(api.status, 5000);
  if (loading && !data) return <Loading />;
  if (!data) return <LoadError error={error ?? new Error("")} onRetry={() => void reload()} />;

  const landscape = data.players.filter((p) => p.orientation === "landscape").length;
  const portrait = data.players.length - landscape;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t.status.title} subtitle={`${t.status.subtitle} · ${t.status.uptime}: ${formatDuration(data.uptimeSeconds)}`} />

      <SetupCard status={data} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi icon={<Film size={16} aria-hidden />} label={t.status.media} value={String(data.media.count)} hint={fmt(t.status.mediaHint, { size: formatBytes(data.media.bytes) })} />
        <Kpi icon={<GalleryHorizontal size={16} aria-hidden />} label={t.status.carousels} value={String(data.carousels.active)} hint={fmt(t.status.carouselsHint, { total: data.carousels.total })} />
        <Kpi icon={<MonitorPlay size={16} aria-hidden />} label={t.status.players} value={String(data.players.length)} hint={fmt(t.status.playersHint, { landscape, portrait })} />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card>
          <Card.Content className="flex flex-col gap-4">
            <div>
              <h2 className="text-base font-semibold">{t.status.connect}</h2>
              <p className="text-xs text-[var(--muted)]">{data.playerToken ? t.status.connectHelp : t.status.connectHelpUser}</p>
            </div>
            <CopyRow label={t.status.address} value={location.origin} />
            {data.playerToken ? <CopyRow label={t.status.token} value={data.playerToken} secret /> : null}
          </Card.Content>
        </Card>

        {data.version ? (
          <Card>
            <Card.Content className="flex flex-col gap-2">
              <h2 className="text-base font-semibold">{t.status.server}</h2>
              <p className="text-sm">
                {t.status.version}:{" "}
                <span className="font-mono text-xs">
                  {data.version.ref === "dev" ? t.status.versionDev : `${data.version.ref}${data.version.commit ? ` · ${data.version.commit}` : ""}`}
                </span>
              </p>
              {data.version.installedAt ? (
                <p className="text-xs text-[var(--muted)]">{fmt(t.status.installedAt, { date: new Date(data.version.installedAt).toLocaleString() })}</p>
              ) : null}
              <p className="text-xs text-[var(--muted)]">{t.status.manage}</p>
              <code className="rounded-lg bg-[var(--surface-secondary)] px-3 py-2 font-mono text-xs">{t.status.commands}</code>
              <p className="text-xs text-[var(--muted)]">{t.status.upgradeHint}</p>
            </Card.Content>
          </Card>
        ) : null}

        <Card>
          <Card.Content className="flex flex-col gap-3">
            <h2 className="text-base font-semibold">{t.status.playersTitle}</h2>
            {data.players.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">{t.status.noPlayers}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {data.players.map((p, i) => (
                  <li key={`${p.address}-${p.since}-${i}`} className="flex items-center gap-2 text-sm">
                    <MonitorPlay size={16} aria-hidden className="text-[var(--muted)]" />
                    <code className="min-w-0 flex-1 truncate font-mono text-xs">{p.address.replace(/^::ffff:/, "")}</code>
                    <Chip size="sm">{p.orientation === "landscape" ? t.status.landscape : t.status.portrait}</Chip>
                    <span className="hidden text-xs text-[var(--muted)] sm:inline">{p.tokenName ? fmt(t.status.viaToken, { name: p.tokenName }) : t.status.sharedToken}</span>
                    <span className="tabular text-xs text-[var(--muted)]">{fmt(t.status.since, { time: formatDuration(Math.round((Date.now() - p.since) / 1000)) })}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card.Content>
        </Card>
      </div>
    </div>
  );
}
