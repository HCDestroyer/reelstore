import { useSyncExternalStore, type ComponentType } from "react";
import { Button } from "@heroui/react";
import { Film, GalleryHorizontal, LayoutDashboard, LogOut, MonitorPlay } from "lucide-react";
import { t } from "../i18n/es";
import { CarouselsPage } from "../pages/CarouselsPage";
import { MediaPage } from "../pages/MediaPage";
import { ScreensPage } from "../pages/ScreensPage";
import { StatusPage } from "../pages/StatusPage";
import { useSession } from "../store/session";
import { ThemeToggle } from "./ThemeToggle";

type Route = "status" | "media" | "carousels" | "screens";

const NAV: { route: Route; hash: string; label: string; icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }> }[] = [
  { route: "status", hash: "#/", label: t.nav.status, icon: LayoutDashboard },
  { route: "media", hash: "#/media", label: t.nav.media, icon: Film },
  { route: "carousels", hash: "#/carousels", label: t.nav.carousels, icon: GalleryHorizontal },
  { route: "screens", hash: "#/screens", label: t.nav.screens, icon: MonitorPlay },
];

function currentRoute(): Route {
  const hash = location.hash;
  return hash.startsWith("#/media") ? "media" : hash.startsWith("#/carousels") ? "carousels" : hash.startsWith("#/screens") ? "screens" : "status";
}

function useRoute(): Route {
  return useSyncExternalStore(
    (cb) => {
      addEventListener("hashchange", cb);
      return () => removeEventListener("hashchange", cb);
    },
    currentRoute,
  );
}

/** Sidebar on desktop, bottom tabs on mobile. */
export function Shell() {
  const route = useRoute();
  const user = useSession((s) => s.user);
  const signOut = useSession((s) => s.signOut);

  return (
    <div className="flex min-h-dvh bg-[var(--background)]">
      <aside className="hidden w-60 shrink-0 flex-col gap-5 border-r border-[var(--border)] bg-[var(--surface)] p-4 pt-[calc(env(safe-area-inset-top,0px)+1rem)] lg:flex">
        <p className="px-2 text-lg font-bold tracking-tight text-[var(--accent)]">{t.brand}</p>
        <nav aria-label="Principal" className="flex flex-col gap-1">
          {NAV.map((item) => (
            <a
              key={item.route}
              href={item.hash}
              aria-current={route === item.route ? "page" : undefined}
              className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium ${
                route === item.route ? "bg-[var(--accent)] text-[var(--accent-foreground)]" : "text-[var(--muted)] hover:bg-[var(--surface-secondary)]"
              }`}
            >
              <item.icon size={18} aria-hidden />
              {item.label}
            </a>
          ))}
        </nav>
        <div className="mt-auto flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate px-2 text-sm text-[var(--muted)]">{user}</span>
          <ThemeToggle />
          <Button isIconOnly variant="ghost" size="sm" aria-label={t.nav.logout} onPress={signOut}>
            <LogOut size={18} aria-hidden />
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] lg:hidden">
          <p className="flex-1 text-lg font-bold tracking-tight text-[var(--accent)]">{t.brand}</p>
          <ThemeToggle />
          <Button isIconOnly variant="ghost" size="sm" aria-label={t.nav.logout} onPress={signOut}>
            <LogOut size={18} aria-hidden />
          </Button>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 pb-28 lg:px-6 lg:pb-10">
          {route === "status" ? <StatusPage /> : route === "media" ? <MediaPage /> : route === "carousels" ? <CarouselsPage /> : <ScreensPage />}
        </main>
      </div>

      <nav aria-label="Principal" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-[var(--border)] bg-[var(--surface)] px-1 pt-2 pb-safe lg:hidden">
        {NAV.map((item) => (
          <a
            key={item.route}
            href={item.hash}
            aria-current={route === item.route ? "page" : undefined}
            className={`flex flex-col items-center gap-0.5 pb-2 text-[11px] font-medium ${route === item.route ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}
          >
            <item.icon size={22} aria-hidden />
            {item.label}
          </a>
        ))}
      </nav>
    </div>
  );
}
