import { useBackToClose } from "../hooks/useBackToClose";
import { Brand } from "./Brand";
import { useEffect, useSyncExternalStore, type ComponentType } from "react";
import { Button, Chip, Drawer, useOverlayState } from "@heroui/react";
import { Film, GalleryHorizontal, Shield, Sparkles, LayoutDashboard, Layers, LogOut, MonitorPlay, Menu, Radio, UserCog, UserRound, Users } from "lucide-react";
import { api } from "../api";
import { HueBadge, type Hue } from "./rs/HueBadge";
import { Island } from "./rs/Island";
import { t } from "../i18n/es";
import { AccountPage } from "../pages/AccountPage";
import { CarouselsPage } from "../pages/CarouselsPage";
import { GroupsPage } from "../pages/GroupsPage";
import { MediaPage } from "../pages/MediaPage";
import { OverlaysPage } from "../pages/OverlaysPage";
import { AnimationsPage } from "../pages/AnimationsPage";
import { TeamsPage } from "../pages/TeamsPage";
import { ScreensPage } from "../pages/ScreensPage";
import { StatusPage } from "../pages/StatusPage";
import { StreamsPage } from "../pages/StreamsPage";
import { UsersPage } from "../pages/UsersPage";
import { useSession } from "../store/session";
import { ThemeToggle } from "./ThemeToggle";

export type Route = "status" | "media" | "carousels" | "streams" | "overlays" | "animations" | "teams" | "screens" | "groups" | "users" | "account";

interface NavItem {
  route: Route;
  hash: string;
  label: string;
  icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
  adminOnly?: boolean;
}

const ITEMS: Record<Route, NavItem> = {
  status: { route: "status", hash: "#/", label: t.nav.status, icon: LayoutDashboard },
  media: { route: "media", hash: "#/media", label: t.nav.media, icon: Film },
  carousels: { route: "carousels", hash: "#/carousels", label: t.nav.carousels, icon: GalleryHorizontal },
  streams: { route: "streams", hash: "#/streams", label: t.nav.streams, icon: Radio },
  overlays: { route: "overlays", hash: "#/overlays", label: t.nav.overlays, icon: Layers },
  animations: { route: "animations", hash: "#/animations", label: t.nav.animations, icon: Sparkles },
  teams: { route: "teams", hash: "#/teams", label: t.nav.teams, icon: Shield },
  screens: { route: "screens", hash: "#/screens", label: t.nav.screensPage, icon: MonitorPlay },
  groups: { route: "groups", hash: "#/groups", label: t.nav.groups, icon: Users },
  users: { route: "users", hash: "#/users", label: t.nav.users, icon: UserCog, adminOnly: true },
  account: { route: "account", hash: "#/account", label: t.nav.account, icon: UserRound },
};

/** Each page has its own hue (icon colour and soft background), so the sidebar can be read at a glance. */
const HUE: Record<Route, Hue> = {
  status: "estado",
  media: "contenido",
  carousels: "conexion",
  streams: "reproduccion",
  overlays: "emision",
  animations: "emision",
  teams: "emision",
  screens: "dispositivo",
  groups: "seguridad",
  users: "seguridad",
  account: "conexion",
};

/** The sidebar, grouped by what people are doing: look around, manage content, manage screens, manage the team. */
const SECTIONS: { title: string; routes: Route[] }[] = [
  { title: t.nav.overview, routes: ["status"] },
  { title: t.nav.content, routes: ["media", "streams", "carousels", "overlays", "animations", "teams"] },
  { title: t.nav.screens, routes: ["screens"] },
  { title: "Equipo", routes: ["groups", "users"] },
];

/** The four most used pages stay one tap away on a phone; the rest live under "Más". */
const TABS: Route[] = ["status", "media", "carousels", "screens"];
const MORE: Route[] = ["streams", "overlays", "animations", "teams", "groups", "users", "account"];

const ROUTE_BY_PREFIX: [string, Route][] = [
  ["#/media", "media"],
  ["#/carousels", "carousels"],
  ["#/streams", "streams"],
  ["#/overlays", "overlays"],
  ["#/animations", "animations"],
  ["#/teams", "teams"],
  ["#/screens", "screens"],
  ["#/groups", "groups"],
  ["#/users", "users"],
  ["#/account", "account"],
];

export function routeFromHash(hash: string): Route {
  return ROUTE_BY_PREFIX.find(([prefix]) => hash.startsWith(prefix))?.[1] ?? "status";
}

function useRoute(): Route {
  return useSyncExternalStore(
    (cb) => {
      addEventListener("hashchange", cb);
      return () => removeEventListener("hashchange", cb);
    },
    () => routeFromHash(location.hash),
  );
}

function Page({ route }: { route: Route }) {
  switch (route) {
    case "media":
      return <MediaPage />;
    case "carousels":
      return <CarouselsPage />;
    case "streams":
      return <StreamsPage />;
    case "overlays":
      return <OverlaysPage />;
    case "animations":
      return <AnimationsPage />;
    case "teams":
      return <TeamsPage />;
    case "screens":
      return <ScreensPage />;
    case "groups":
      return <GroupsPage />;
    case "users":
      return <UsersPage />;
    case "account":
      return <AccountPage />;
    default:
      return <StatusPage />;
  }
}

export function Shell() {
  const route = useRoute();
  const user = useSession((s) => s.user);
  const setUser = useSession((s) => s.setUser);
  const signOut = useSession((s) => s.signOut);
  const more = useOverlayState();
  useBackToClose(more.isOpen, more.close);
  const isAdmin = user?.role === "admin";

  // The role may have changed since the last visit; the server is the source of truth.
  useEffect(() => {
    api.me().then(setUser).catch(() => {});
  }, [setUser]);

  const visible = (r: Route) => !ITEMS[r].adminOnly || isAdmin;
  // A normal user who opens an admin address lands on the overview instead of an error.
  const current: Route = visible(route) ? route : "status";

  /** `replace`: from the phone menu the link takes the place of the history entry the menu added, so Back does not return to the open menu. */
  const link = (r: Route, className: string, onClick?: () => void, badge = 28, replace = false) => {
    const item = ITEMS[r];
    return (
      <a
        key={r}
        href={item.hash}
        aria-current={current === r ? "page" : undefined}
        onClick={(e) => {
          onClick?.();
          if (replace) {
            e.preventDefault();
            location.replace(item.hash);
          }
        }}
        className={className}
      >
        <HueBadge hue={HUE[r]} icon={item.icon} size={badge} />
        {item.label}
      </a>
    );
  };
  const activeRing = "bg-[var(--rs-vivid-tint)] font-bold shadow-[inset_0_0_0_1px_var(--rs-vivid)]";

  const roleChip = (
    <Chip size="sm" color={isAdmin ? "accent" : "default"}>
      {isAdmin ? t.nav.admin_badge : t.nav.user_badge}
    </Chip>
  );

  return (
    <div className="flex min-h-dvh bg-[var(--background)] lg:gap-4 lg:p-4">
      <aside className="sticky top-4 hidden h-[calc(100dvh-2rem)] w-64 shrink-0 lg:block">
      <Island className="flex h-full flex-col gap-4 bg-[var(--surface)] p-3.5">
        <p className="px-2 pt-1 text-lg font-bold tracking-tight">
          <Brand size={32} />
        </p>
        <nav aria-label="Principal" className="flex flex-1 flex-col gap-4 overflow-y-auto">
          {SECTIONS.map((section) => {
            const routes = section.routes.filter(visible);
            if (routes.length === 0) return null;
            return (
              <div key={section.title} className="flex flex-col gap-1">
                <p className="px-3 text-xs font-semibold tracking-wide text-[var(--muted)] uppercase">{section.title}</p>
                {routes.map((r) =>
                  link(
                    r,
                    `flex items-center gap-3 rounded-2xl px-2.5 py-2 text-sm font-medium ${
                      current === r ? activeRing : "text-[var(--muted)] hover:bg-[var(--surface-secondary)]"
                    }`,
                  ),
                )}
              </div>
            );
          })}
        </nav>

        <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-3">
          <a
            href={ITEMS.account.hash}
            aria-label={t.nav.account}
            aria-current={current === "account" ? "page" : undefined}
            className={`flex items-center gap-3 rounded-2xl px-2.5 py-2 ${current === "account" ? activeRing : "hover:bg-[var(--surface-secondary)]"}`}
          >
            <HueBadge hue={HUE.account} icon={UserRound} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{user?.name ?? "…"}</span>
              <span className="block truncate text-xs text-[var(--muted)]">{user?.username}</span>
            </span>
            {roleChip}
          </a>
          <div className="flex items-center justify-between px-1">
            <ThemeToggle />
            <Button size="sm" variant="secondary" onPress={signOut}>
              <LogOut size={16} aria-hidden />
              {t.nav.logout}
            </Button>
          </div>
        </div>
      </Island>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] lg:hidden">
          <p className="flex-1 text-lg font-bold tracking-tight"><Brand size={28} /></p>
          <span className="max-w-32 truncate text-sm text-[var(--muted)]">{user?.name}</span>
          <ThemeToggle />
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 pb-28 lg:px-6 lg:pb-10">
          {/* A short fade/slide when the page changes (switched off for people who prefer less motion). */}
          <div key={current} className="page-in">
            <Page route={current} />
          </div>
        </main>
      </div>

      <Island className="fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom,0px)+12px)] z-20 rounded-[32px] p-2 lg:hidden">
        <nav aria-label="Principal" className="grid grid-cols-5">
          {TABS.map((r) =>
            link(
              r,
              `flex flex-col items-center gap-0.5 mx-0.5 rounded-2xl py-1.5 text-[11px] font-medium ${current === r ? activeRing : "text-[var(--muted)]"}`,
              undefined,
              30,
            ),
          )}
          <button
            type="button"
            onClick={more.open}
            aria-label={t.nav.more}
            className={`flex cursor-pointer flex-col items-center gap-0.5 mx-0.5 rounded-2xl py-1.5 text-[11px] font-medium ${MORE.includes(current) ? activeRing : "text-[var(--muted)]"}`}
          >
            <HueBadge hue="conexion" icon={Menu} size={30} />
            {t.nav.more}
          </button>
        </nav>
      </Island>

      <Drawer state={more}>
        <Drawer.Backdrop>
          <Drawer.Content placement="bottom">
            <Drawer.Dialog>
              <Drawer.Handle />
              <Drawer.Header>
                <Drawer.Heading>{t.nav.menu}</Drawer.Heading>
              </Drawer.Header>
              <Drawer.Body>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 px-3 pb-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{user?.name}</span>
                      <span className="block truncate text-xs text-[var(--muted)]">{user?.username}</span>
                    </span>
                    {roleChip}
                  </div>
                  {MORE.filter(visible).map((r) =>
                    link(r, "flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium hover:bg-[var(--surface-secondary)]", more.close, 32, true),
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      more.close();
                      signOut();
                    }}
                    className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-[var(--danger)] hover:bg-[var(--surface-secondary)]"
                  >
                    <LogOut size={18} aria-hidden />
                    {t.nav.logout}
                  </button>
                </div>
              </Drawer.Body>
            </Drawer.Dialog>
          </Drawer.Content>
        </Drawer.Backdrop>
      </Drawer>
    </div>
  );
}
