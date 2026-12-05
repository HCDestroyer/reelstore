import { useState } from "react";
import { Button, Chip, toast, type UseOverlayStateReturn } from "@heroui/react";
import { Download } from "lucide-react";
import { api, ApiError } from "../api";
import { useAsync } from "../hooks/useAsync";
import { fmt, t } from "../i18n/es";
import { longDuration, REPORT_RANGES } from "../overlays";
import type { Overlay, OverlayReportRow } from "../types";
import { LoadError } from "./PageHeader";
import { ResponsiveOverlay } from "./ResponsiveOverlay";
import { SelectField } from "./SelectField";

interface Props {
  state: UseOverlayStateReturn;
  overlay: Overlay;
}

export function OverlayReport(props: Props) {
  return props.state.isOpen ? <ReportBody key={props.overlay.id} {...props} /> : null;
}

function Table({ title, rows, empty }: { title: string; rows: OverlayReportRow[]; empty: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-[var(--muted)]">{empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
          <table className="w-full min-w-[320px] text-sm">
            <thead>
              <tr className="text-left text-xs text-[var(--muted)]">
                <th className="px-3 py-2 font-medium">{t.overlays.reportName}</th>
                <th className="px-3 py-2 text-right font-medium">{t.overlays.reportTime}</th>
                <th className="px-3 py-2 text-right font-medium">{t.overlays.reportTimes}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-[var(--border)]">
                  <td className="min-w-0 break-words px-3 py-2">{r.name}</td>
                  <td className="tabular px-3 py-2 text-right">{longDuration(r.ms)}</td>
                  <td className="tabular px-3 py-2 text-right">{r.showings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** How long and how many times each layer and sponsor were on screen while an output was connected: replayed by the server from its history. */
function ReportBody({ state, overlay }: Props) {
  const [range, setRange] = useState<(typeof REPORT_RANGES)[number]["key"]>("24h");
  // The end is fixed when the range is chosen, so the figures do not move while they are read.
  const [now, setNow] = useState(() => Date.now());
  const hours = REPORT_RANGES.find((r) => r.key === range)?.hours ?? 24;
  const from = now - hours * 3_600_000;
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);

  const download = async () => {
    setSaving(true);
    try {
      await api.downloadOverlayReport(overlay.id, from, now);
    } catch (e) {
      toast.danger(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ResponsiveOverlay
      state={state}
      size="lg"
      title={`${t.overlays.reportTitle}: ${overlay.name}`}
      footer={
        <>
          <Button variant="secondary" isDisabled={saving || !ready} onPress={() => void download()}>
            <Download size={16} aria-hidden />
            {t.overlays.reportDownload}
          </Button>
          <Button variant="primary" onPress={state.close}>{t.common.close}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <p className="text-xs text-[var(--muted)]">{t.overlays.reportHelp}</p>
        <SelectField
          label={t.overlays.reportRange}
          value={range}
          options={REPORT_RANGES.map((r) => ({ value: r.key, label: t.overlays.reportRanges[r.key] }))}
          onChange={(key) => {
            setRange(key);
            setNow(Date.now());
            setReady(false);
          }}
        />
        <ReportData key={`${range}-${now}`} overlayId={overlay.id} from={from} to={now} onReady={() => setReady(true)} />
      </div>
    </ResponsiveOverlay>
  );
}

function ReportData({ overlayId, from, to, onReady }: { overlayId: string; from: number; to: number; onReady: () => void }) {
  const report = useAsync(async () => {
    const r = await api.overlayReport(overlayId, from, to);
    onReady();
    return r;
  });
  const data = report.data;
  if (report.error && !data) return <LoadError error={report.error} onRetry={() => void report.reload()} />;
  if (!data) return <p className="text-sm text-[var(--muted)]">{t.common.loading}</p>;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Chip size="sm">{fmt(t.overlays.reportConnected, { time: longDuration(data.connectedMs) })}</Chip>
      </div>
      {data.connectedMs === 0 ? <p className="text-sm text-[var(--muted)]">{t.overlays.reportEmpty}</p> : null}
      <Table title={t.overlays.reportSponsors} rows={data.sponsors} empty={t.overlays.reportNoSponsors} />
      <Table title={t.overlays.reportLayers} rows={data.layers} empty={t.overlays.reportNoLayers} />
    </>
  );
}
