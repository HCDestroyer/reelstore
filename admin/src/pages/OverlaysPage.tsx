import { useState, useSyncExternalStore } from "react";
import { AlertDialog, Button, Card, Chip, toast, useOverlayState } from "@heroui/react";
import { BarChart3, Copy, Link2, Pencil, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { api, ApiError, mediaUrl } from "../api";
import { Loading, LoadError, PageHeader } from "../components/PageHeader";
import { OverlayReport } from "../components/OverlayReport";
import { OverlayControl } from "../components/OverlayControl";
import { OverlayControlPage } from "../components/OverlayControlPage";
import { OverlayEditor } from "../components/OverlayEditor";
import { OverlayLinks } from "../components/OverlayLinks";
import { SponsorEditor } from "../components/SponsorEditor";
import { useAsync } from "../hooks/useAsync";
import { useBackToClose } from "../hooks/useBackToClose";
import { fmt, t } from "../i18n/es";
import { controlHash, designerHash } from "../overlays";
import type { Overlay, Sponsor } from "../types";

type Tab = "overlays" | "sponsors";

const subscribeHash = (cb: () => void) => {
  addEventListener("hashchange", cb);
  return () => removeEventListener("hashchange", cb);
};

export function OverlaysPage() {
  // `#/overlays/edit/<id>` (or `/new`) is the designer: a page of its own, which also opens in a new window.
  const hash = useSyncExternalStore(subscribeHash, () => location.hash);
  const designing = /^#\/overlays\/edit\/([^/?]+)/.exec(hash)?.[1];
  const controlling = /^#\/overlays\/control\/([^/?]+)/.exec(hash)?.[1];
  const [tab, setTab] = useState<Tab>("overlays");
  const overlays = useAsync(api.listOverlays);
  const sponsors = useAsync(api.listSponsors);
  const animations = useAsync(api.listAnimations);
  const teams = useAsync(api.listTeams);
  const media = useAsync(api.listMedia);
  const groups = useAsync(api.listGroups);

  const links = useOverlayState();
  const control = useOverlayState();
  const report = useOverlayState();
  const sponsorEditor = useOverlayState();
  const del = useOverlayState();
  const delSponsor = useOverlayState();
  useBackToClose(del.isOpen, del.close);
  useBackToClose(delSponsor.isOpen, delSponsor.close);
  const [selected, setSelected] = useState<Overlay | null>(null);
  const [editingSponsor, setEditingSponsor] = useState<Sponsor | undefined>();
  const [toDelete, setToDelete] = useState<Overlay | null>(null);
  const [sponsorToDelete, setSponsorToDelete] = useState<Sponsor | null>(null);

  const fail = (e: unknown) => toast.danger(e instanceof ApiError ? e.message : String(e));
  const duplicateOverlay = async (o: Overlay) => {
    try {
      const copy = await api.duplicateOverlay(o.id);
      await overlays.reload();
      const n = copy.droppedContent ?? 0;
      toast.success(n === 0 ? t.overlays.duplicated : fmt(n === 1 ? t.overlays.duplicatedDropped : t.overlays.duplicatedDroppedMany, { n }));
      location.hash = designerHash(copy.id); // straight into the copy: the next thing anyone does is rename and change it
    } catch (e) {
      toast.danger(fmt(t.overlays.duplicateFailed, { detail: e instanceof ApiError ? e.message : String(e) }));
    }
  };
  const removeOverlay = async () => {
    if (!toDelete) return;
    try {
      await api.deleteOverlay(toDelete.id);
      toast.success(t.overlays.deleted);
      del.close();
      await overlays.reload();
    } catch (e) {
      fail(e);
    }
  };
  const removeSponsor = async () => {
    if (!sponsorToDelete) return;
    try {
      await api.deleteSponsor(sponsorToDelete.id);
      toast.success(t.overlays.sponsorDeleted);
      delSponsor.close();
      await Promise.all([sponsors.reload(), overlays.reload()]);
    } catch (e) {
      fail(e);
    }
  };

  const mediaList = media.data ?? [];
  const sponsorList = sponsors.data ?? [];
  const mediaById = new Map(mediaList.map((m) => [m.id, m]));

  const tabButton = (value: Tab, label: string) => (
    <button
      key={value}
      type="button"
      aria-pressed={tab === value}
      onClick={() => setTab(value)}
      className={`cursor-pointer rounded-full px-4 py-1.5 text-sm font-medium ${tab === value ? "bg-[var(--accent)] text-[var(--accent-foreground)]" : "bg-[var(--surface-secondary)] text-[var(--muted)]"}`}
    >
      {label}
    </button>
  );

  if (controlling) {
    if (overlays.loading && !overlays.data) return <Loading />;
    if (overlays.error && !overlays.data) return <LoadError error={overlays.error} onRetry={() => void overlays.reload()} />;
    const target = overlays.data?.find((o) => o.id === controlling);
    if (!target || !target.ctlKey) {
      return (
        <div className="flex flex-col items-start gap-3 py-8">
          <p className="text-sm text-[var(--muted)]">{t.overlays.designerNotFound}</p>
          <Button variant="secondary" onPress={() => { location.hash = "#/overlays"; }}>{t.overlays.designerBack}</Button>
        </div>
      );
    }
    return <OverlayControlPage overlay={target} />;
  }

  if (designing) {
    if (overlays.loading && !overlays.data) return <Loading />;
    if (overlays.error && !overlays.data) return <LoadError error={overlays.error} onRetry={() => void overlays.reload()} />;
    const target = designing === "new" ? undefined : overlays.data?.find((o) => o.id === designing);
    if (designing !== "new" && !target) {
      return (
        <div className="flex flex-col items-start gap-3 py-8">
          <p className="text-sm text-[var(--muted)]">{t.overlays.designerNotFound}</p>
          <Button variant="secondary" onPress={() => { location.hash = "#/overlays"; }}>{t.overlays.designerBack}</Button>
        </div>
      );
    }
    return <OverlayEditor overlay={target} media={mediaList} sponsors={sponsorList} animations={animations.data ?? []} teams={teams.data ?? []} groups={groups.data ?? []} onSaved={() => void overlays.reload()} />;
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t.overlays.title}
        subtitle={tab === "overlays" ? t.overlays.subtitle : t.overlays.sponsorsSubtitle}
        actions={
          tab === "overlays" ? (
            <Button variant="primary" onPress={() => { location.hash = designerHash("new"); }}>
              <Plus size={18} aria-hidden />
              {t.overlays.new}
            </Button>
          ) : (
            <Button variant="primary" onPress={() => { setEditingSponsor(undefined); sponsorEditor.open(); }}>
              <Plus size={18} aria-hidden />
              {t.overlays.newSponsor}
            </Button>
          )
        }
      />

      <div className="flex flex-wrap gap-2">
        {tabButton("overlays", t.overlays.tabOverlays)}
        {tabButton("sponsors", t.overlays.tabSponsors)}
      </div>

      {tab === "overlays" ? (
        <>
          {overlays.loading && !overlays.data ? <Loading /> : null}
          {overlays.error && !overlays.data ? <LoadError error={overlays.error} onRetry={() => void overlays.reload()} /> : null}
          {overlays.data && overlays.data.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.overlays.empty}</p> : null}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {(overlays.data ?? []).map((o) => (
              <Card key={o.id} data-overlay={o.name}>
                <Card.Content className="flex flex-col gap-3">
                  <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold">{o.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <Chip size="sm">{fmt(t.overlays.layers, { n: o.layers.length })}</Chip>
                      {o.scenes.length > 0 ? <Chip size="sm">{fmt(t.overlays.scenes, { n: o.scenes.length })}</Chip> : null}
                      <Chip size="sm">{o.canvas.w} × {o.canvas.h}</Chip>
                      {!o.mine ? <Chip size="sm" color="warning">{fmt(t.overlays.byOwner, { owner: o.ownerName })}</Chip> : null}
                    </div>
                  </div>
                    {o.canManage ? (
                      <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.overlays.delete}: ${o.name}`} onPress={() => { setToDelete(o); del.open(); }}>
                        <Trash2 size={16} aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" onPress={() => { setSelected(o); links.open(); }}>
                      <Link2 size={16} aria-hidden />
                      {t.overlays.links}
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => { if (o.ctlKey) location.hash = controlHash(o.id); else { setSelected(o); control.open(); } }}>
                      <SlidersHorizontal size={16} aria-hidden />
                      {t.overlays.control}
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => { setSelected(o); report.open(); }}>
                      <BarChart3 size={16} aria-hidden />
                      {t.overlays.report}
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => { location.hash = designerHash(o.id); }}>
                      <Pencil size={16} aria-hidden />
                      {t.overlays.edit}
                    </Button>
                    <Button size="sm" variant="secondary" aria-label={`${t.overlays.duplicate}: ${o.name}`} onPress={() => void duplicateOverlay(o)}>
                      <Copy size={16} aria-hidden />
                      {t.overlays.duplicate}
                    </Button>
                  </div>
                </Card.Content>
              </Card>
            ))}
          </div>
        </>
      ) : (
        <>
          {sponsors.loading && !sponsors.data ? <Loading /> : null}
          {sponsors.error && !sponsors.data ? <LoadError error={sponsors.error} onRetry={() => void sponsors.reload()} /> : null}
          {sponsors.data && sponsorList.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{t.overlays.sponsorsEmpty}</p> : null}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {sponsorList.map((s) => {
              const logo = mediaById.get(s.logoMediaIds[0] ?? "");
              return (
                <Card key={s.id} data-sponsor={s.name}>
                  <Card.Content className="flex flex-col gap-3">
                    <div className="flex items-center gap-3">
                      <span className="grid h-14 w-20 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--surface-secondary)]">
                        {logo ? <img src={mediaUrl(logo)} alt="" className="max-h-full max-w-full object-contain" /> : null}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-semibold">{s.name}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Chip size="sm">{fmt(t.overlays.logoCount, { n: s.logoMediaIds.length })}</Chip>
                          <Chip size="sm" color={s.usedIn > 0 ? "success" : "default"}>{s.usedIn > 0 ? fmt(t.overlays.usedIn, { n: s.usedIn }) : t.overlays.unused}</Chip>
                          {!s.mine ? <Chip size="sm" color="warning">{fmt(t.overlays.byOwner, { owner: s.ownerName })}</Chip> : null}
                        </div>
                      </div>
                      {s.color ? <span className="h-6 w-6 shrink-0 rounded-full border border-[var(--border)]" style={{ background: s.color }} aria-hidden /> : null}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button size="sm" variant="secondary" onPress={() => { setEditingSponsor(s); sponsorEditor.open(); }}>
                        <Pencil size={16} aria-hidden />
                        {t.overlays.edit}
                      </Button>
                      {s.canManage ? (
                        <Button size="sm" variant="danger-soft" isIconOnly aria-label={`${t.overlays.delete}: ${s.name}`} onPress={() => { setSponsorToDelete(s); delSponsor.open(); }}>
                          <Trash2 size={16} aria-hidden />
                        </Button>
                      ) : null}
                    </div>
                  </Card.Content>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {selected ? <OverlayLinks state={links} overlay={selected} onChanged={() => void overlays.reload()} /> : null}
      {selected ? <OverlayControl state={control} overlay={selected} /> : null}
      {selected ? <OverlayReport state={report} overlay={selected} /> : null}
      <SponsorEditor state={sponsorEditor} sponsor={editingSponsor} media={mediaList} groups={groups.data ?? []} onSaved={() => void Promise.all([sponsors.reload(), overlays.reload()])} />

      <AlertDialog isOpen={del.isOpen} onOpenChange={del.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.overlays.deleteTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{t.overlays.deleteBody}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={del.close}>{t.common.cancel}</Button>
                <Button variant="danger" onPress={() => void removeOverlay()}>{t.overlays.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>

      <AlertDialog isOpen={delSponsor.isOpen} onOpenChange={delSponsor.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container>
            <AlertDialog.Dialog>
              <AlertDialog.Header>
                <AlertDialog.Icon status="danger" />
                <AlertDialog.Heading>{t.overlays.sponsorDeleteTitle}</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p>{t.overlays.sponsorDeleteBody}</p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button variant="tertiary" onPress={delSponsor.close}>{t.common.cancel}</Button>
                <Button variant="danger" onPress={() => void removeSponsor()}>{t.overlays.delete}</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>
    </div>
  );
}
