import { ArrowLeft, Check, Play } from "lucide-react";
import { Button } from "@heroui/react";
import { Island } from "../../components/rs/Island";
import { SectionBadge } from "../../components/rs/SectionBadge";
import { SECTIONS, type SettingsSection } from "../../core/draft";
import { fmt, t } from "../../i18n/es";

/** Section navigation as an island: a column beside the content on wide screens, a floating bar of icons on a phone. */
export function Nav({ page, onPage, dirty, onBack }: { page: SettingsSection; onPage: (s: SettingsSection) => void; dirty: ReadonlySet<SettingsSection>; onBack: () => void }) {
  return (
    <>
      <Island className="sticky top-4 hidden h-[calc(100dvh-2rem)] w-64 shrink-0 flex-col gap-5 p-3.5 bg-[var(--surface)] lg:flex">
        <div className="flex items-center gap-2.5 px-2 pt-1.5">
          <span className="grid size-7 place-items-center rounded-[9px] text-[var(--rs-on-solid)]" style={{ backgroundImage: "var(--rs-brand-gradient)" }} aria-hidden>
            <Play size={14} fill="currentColor" />
          </span>
          <div className="flex flex-col leading-tight">
            <span className="text-base font-bold tracking-tight">{t.brand}</span>
            <span className="text-xs text-[var(--muted)]">{t.settings.title}</span>
          </div>
        </div>
        <nav aria-label={t.settings.navLabel} className="flex flex-col gap-1">
          {SECTIONS.map((s) => {
            const active = s === page;
            return (
              <button
                key={s}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onPage(s)}
                className={`flex h-[46px] w-full items-center gap-3 rounded-2xl px-2.5 text-left text-sm ${active ? "bg-[var(--rs-vivid-tint)] font-bold shadow-[inset_0_0_0_1px_var(--rs-vivid)]" : "font-medium hover:bg-[var(--default)]"}`}
              >
                <SectionBadge section={s} />
                <span className="flex-1">{t.settings.sections[s]}</span>
                {dirty.has(s) ? <span role="img" aria-label={t.settings.unsavedOne} className="size-2 rounded-full bg-[var(--rs-vivid)]" /> : null}
              </button>
            );
          })}
        </nav>
        <Button variant="secondary" className="mt-auto h-10 rounded-2xl" onPress={onBack}>
          <ArrowLeft size={18} aria-hidden />
          {t.settings.back}
        </Button>
      </Island>

      <Island className="fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom,0px)+12px)] z-20 flex h-16 items-center justify-between rounded-[32px] p-2 lg:hidden">
        <nav aria-label={t.settings.navLabel} className="flex w-full items-center justify-between">
          {SECTIONS.map((s) => {
            const active = s === page;
            return (
              <button
                key={s}
                type="button"
                aria-label={t.settings.sections[s]}
                aria-current={active ? "page" : undefined}
                onClick={() => onPage(s)}
                className={`relative grid size-12 place-items-center rounded-full ${active ? "bg-[var(--rs-vivid-tint)] shadow-[inset_0_0_0_1px_var(--rs-vivid)]" : ""}`}
              >
                <SectionBadge section={s} size={32} />
                {dirty.has(s) ? <span role="img" aria-label={t.settings.unsavedOne} className="absolute right-2 top-2 size-2 rounded-full border-2 border-[var(--surface)] bg-[var(--rs-vivid)]" /> : null}
              </button>
            );
          })}
        </nav>
      </Island>
    </>
  );
}

/** Save / discard in an island of their own, only while there is something to save. */
export function ActionIsland({ count, saved, canSave, onDiscard, onSave }: { count: number; saved: boolean; canSave: boolean; onDiscard: () => void; onSave: () => void }) {
  if (count === 0 && !saved) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+92px)] z-30 flex justify-center px-4 lg:bottom-6 lg:pl-[17rem]">
      {count === 0 ? (
        <Island role="status" className="pointer-events-auto flex items-center gap-2 px-5 py-3 text-sm font-semibold">
          <Check size={18} aria-hidden style={{ color: "var(--rs-success-solid)" }} />
          {t.settings.saved}
        </Island>
      ) : (
        <Island role="region" aria-label={t.settings.unsavedHelp} className="pointer-events-auto flex w-full max-w-md items-center gap-2.5 py-2 pl-4 pr-2 lg:w-auto lg:max-w-none lg:gap-3.5 lg:py-2.5 lg:pl-5 lg:pr-2.5">
          <span className="size-2.5 shrink-0 rounded-full bg-[var(--rs-vivid)] shadow-[0_0_0_4px_var(--rs-vivid-tint)]" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-col leading-tight lg:min-w-[9rem] lg:flex-none">
            <span className="truncate text-sm font-bold">
              <span className="sm:hidden">{count === 1 ? t.settings.changeOne : fmt(t.settings.changeMany, { n: count })}</span>
              <span className="hidden sm:inline">{count === 1 ? t.settings.unsavedOne : fmt(t.settings.unsavedMany, { n: count })}</span>
            </span>
            <span className="hidden text-xs text-[var(--muted)] sm:block">{t.settings.unsavedHelp}</span>
          </div>
          <Button variant="secondary" className="h-11 shrink-0 rounded-[20px] text-[var(--foreground)]" onPress={onDiscard}>{t.settings.discard}</Button>
          <Button variant="primary" className="h-11 shrink-0 rounded-[20px] font-bold" style={{ backgroundImage: "var(--rs-save-gradient)" }} isDisabled={!canSave} onPress={onSave}>
            <Check size={18} aria-hidden />
            <span className="sm:hidden">{t.settings.save}</span>
            <span className="hidden sm:inline">{t.settings.saveChanges}</span>
          </Button>
        </Island>
      )}
    </div>
  );
}
