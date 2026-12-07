import { useEffect, useState } from "react";
import { Button, toast } from "@heroui/react";
import { Link2, Trash2 } from "lucide-react";
import { api, ApiError } from "../api";
import { fmt, t } from "../i18n/es";
import { expiryMinutes, SHARE_EXPIRIES, shareStatus, shareUrl } from "../shares";
import type { Media } from "../types";
import { LinkRow, readBase } from "./LinkRow";
import { SelectField } from "./SelectField";

/** Share one library file with a link anyone can open (only for whoever manages the file). */
export function ShareLink({ media, onChanged }: { media: Media; onChanged: () => void }) {
  const [share, setShare] = useState(media.share ?? null);
  const [expiry, setExpiry] = useState("never");
  const [pending, setPending] = useState(false);
  const [sure, setSure] = useState(false);
  // The second press has to come soon, or the question is forgotten (taking a link away breaks what people were sent).
  useEffect(() => {
    if (!sure) return;
    const timer = setTimeout(() => setSure(false), 5000);
    return () => clearTimeout(timer);
  }, [sure]);

  const run = async (work: () => Promise<Media>, message: string) => {
    setPending(true);
    try {
      const next = await work();
      setShare(next.share ?? null);
      setSure(false);
      toast.success(message);
      onChanged();
    } catch (e) {
      toast.danger(e instanceof ApiError ? e.message : String(e));
    } finally {
      setPending(false);
    }
  };

  const status = share ? shareStatus(share, Date.now()) : null;
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-[var(--surface-secondary)] p-3" data-share>
      <div>
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Link2 size={16} aria-hidden />
          {t.media.shareTitle}
        </p>
        <p className="text-xs text-[var(--muted)]">{t.media.shareHelp}</p>
      </div>
      {share ? (
        <>
          <LinkRow label={t.media.shareLabel} help={t.media.shareCopyHelp} value={shareUrl(readBase(), share)} testId="share-link" />
          <p className="text-xs text-[var(--muted)]" data-testid="share-status">
            {status?.kind === "expired" ? t.media.shareExpired : status?.kind === "until" ? fmt(t.media.shareUntil, { date: new Date(status.at).toLocaleString("es") }) : t.media.shareNever}
          </p>
        </>
      ) : null}
      <SelectField<string>
        label={t.media.shareExpiry}
        value={expiry}
        options={SHARE_EXPIRIES.map((e) => ({ value: e.value, label: t.media.shareExpiries[e.value as keyof typeof t.media.shareExpiries] }))}
        onChange={setExpiry}
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" isPending={pending} onPress={() => void run(() => api.shareMedia(media.id, expiryMinutes(expiry)), t.media.shareCreated)}>
          {share ? t.media.shareReplace : t.media.shareCreate}
        </Button>
        {share ? (
          <Button
            variant={sure ? "danger" : "danger-soft"}
            isPending={pending}
            onPress={() => (sure ? void run(() => api.unshareMedia(media.id), t.media.shareRemoved) : setSure(true))}
          >
            <Trash2 size={16} aria-hidden />
            {sure ? t.media.shareRemoveSure : t.media.shareRemove}
          </Button>
        ) : null}
      </div>
      {share ? <p className="text-xs text-[var(--muted)]">{t.media.shareReplaceHelp}</p> : null}
    </div>
  );
}
