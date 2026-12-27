"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Activity,
  BarChart3,
  Bell,
  BellRing,
  BookOpen,
  Bot,
  Brain,
  FileBox,
  GitBranch,
  Link2,
  ListChecks,
  LockKeyhole,
  Megaphone,
  Mic,
  Package,
  Rocket,
  Radio,
  ShieldAlert,
  Users,
  Workflow,
  KeyRound,
  FolderKanban,
  KanbanSquare,
  LayoutDashboard,
  LogOut,
  ClipboardCheck,
  CalendarClock,
  Sunrise,
  Building2,
  Library,
  Cpu,
  Download,
  Menu,
  MessagesSquare,
  Plug,
  RadioTower,
  ScrollText,
  Search,
  Settings2,
  ShieldCheck,
  Waypoints,
  X,
  Sparkles,
  DollarSign,
  GitPullRequest,
  Network,} from "lucide-react";
import { API_BASE, ApiError, UNAUTHORIZED_EVENT, api, apiFetch } from "@/lib/api";
import CommandPalette from "./CommandPalette";
import { FlightPlanAssistant } from "@/components/assistant/FlightPlanAssistant";
import LocaleSwitcher from "./LocaleSwitcher";
import { t, useLocale } from "@/lib/i18n";
import { NAV_GROUP_ORDER, NAV_ITEMS, type NavItemDefinition } from "@/lib/navigation";
import {
  clearSession,
  getAuthStatus,
  getToken,
  logout,
  redirectToLogin,
} from "@/lib/auth";
import type { User } from "@/lib/types";
import { cx, errorMessage, initials } from "@/lib/format";
import { Button } from "@/components/ui/Button";
import Logo, { FlightPlanMark } from "@/components/Logo";

/* -------------------------------------------------------------------------- */
/* Auth context                                                               */
/* -------------------------------------------------------------------------- */

const AuthContext = createContext<{ user: User | null }>({ user: null });

export function useAuth(): { user: User | null } {
  return useContext(AuthContext);
}

/* -------------------------------------------------------------------------- */
/* Navigation                                                                 */
/* -------------------------------------------------------------------------- */

type IconComponent = React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
type NavItem = NavItemDefinition & { icon: IconComponent };
type NavItemHref = (typeof NAV_ITEMS)[number]["href"];

const NAV_ICONS: Record<NavItemHref, IconComponent> = {
  "/": LayoutDashboard,
  "/launch": Rocket,
  "/coordinator": RadioTower,
  "/projects": FolderKanban,
  "/board": KanbanSquare,
  "/queue": ListChecks,
  "/pipelines": Workflow,
  "/approvals": ShieldCheck,
  "/messages": MessagesSquare,
  "/directives": Megaphone,
  "/reviews": ClipboardCheck,
  "/schedules": CalendarClock,
  "/standup": Sunrise,
  "/blueprints": Sparkles,
  "/budgets": DollarSign,
  "/git-workflows": GitPullRequest,
  "/workflow-dag": Network,
  "/reports": BarChart3,
  "/agents": Bot,
  "/live": Radio,
  "/workers": Users,
  "/leases": LockKeyhole,
  "/artifacts": FileBox,
  "/memory": Brain,
  "/retrieval": Search,
  "/knowledge": Library,
  "/skills": Package,
  "/voice": Mic,
  "/office": Building2,
  "/notifications": Bell,
  "/search": Search,
  "/refusals": ShieldAlert,
  "/git": GitBranch,
  "/audit": ScrollText,
  "/usage": BarChart3,
  "/settings": Settings2,
  "/settings/alerts": BellRing,
  "/settings/providers": KeyRound,
  "/settings/integrations": Plug,
  "/settings/integrations/issues": Download,
  "/security": ShieldAlert,
  "/system": Cpu,
  "/settings/mcp": Waypoints,
  "/settings/coordinator-integrations": RadioTower,
  "/connect": Link2,
  "/docs": BookOpen,
};

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = NAV_GROUP_ORDER.map((group) => ({
  label: group,
  items: NAV_ITEMS.filter((item) => item.group === group).map((item) => ({ ...item, icon: NAV_ICONS[item.href] })),
}));

const BARE_ROUTES = new Set(["/login", "/setup"]);

function isActive(pathname: string, item: NavItem): boolean {
  if (item.exact) return pathname === item.href;
  if (item.href === "/") return pathname === "/";
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function sectionTitle(pathname: string): string {
  if (pathname === "/settings/coordinator-integrations") return "ChatGPT Secure MCP Tunnel";
  if (pathname === "/settings/integrations") return "Integrations";
  if (pathname === "/settings/mcp") return "MCP access";
  if (pathname === "/settings") return "Settings";
  if (pathname.startsWith("/projects/")) return "Project";
  if (pathname.startsWith("/projects")) return "Projects";
  if (pathname.startsWith("/agents/")) return "Agent";
  if (pathname.startsWith("/agents")) return "Agents";
  if (pathname.startsWith("/coordinator")) return "Coordinator";
  if (pathname.startsWith("/board")) return "Task board";
  if (pathname.startsWith("/reviews")) return "Reviews";
  if (pathname.startsWith("/schedules")) return "Schedules";
  if (pathname.startsWith("/standup")) return "Standup";
  if (pathname.startsWith("/blueprints")) return "Blueprints";
  if (pathname.startsWith("/budgets")) return "Budgets";
  if (pathname.startsWith("/git-workflows")) return "Git workflows";
  if (pathname.startsWith("/workflow-dag")) return "Workflow builder";
  if (pathname.startsWith("/retrieval")) return "Hybrid search";
  if (pathname.startsWith("/reports")) return "Reports";
  if (pathname.startsWith("/knowledge")) return "Knowledge";
  if (pathname.startsWith("/office")) return "Fleet office";
  if (pathname.startsWith("/security")) return "Security";
  if (pathname.startsWith("/system")) return "System";
  if (pathname.startsWith("/messages")) return "Chat";
  if (pathname.startsWith("/notifications")) return "Notifications";
  if (pathname.startsWith("/search")) return "Search";
  if (pathname.startsWith("/approvals")) return "Approvals";
  if (pathname.startsWith("/audit")) return "Audit log";
  if (pathname.startsWith("/usage")) return "Usage";
  if (pathname.startsWith("/docs")) return "Docs";
  return "Overview";
}

/* -------------------------------------------------------------------------- */
/* Brand                                                                      */
/* -------------------------------------------------------------------------- */

export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10",
        className,
      )}
      aria-hidden
    >
      <FlightPlanMark size={15} />
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Shell                                                                      */
/* -------------------------------------------------------------------------- */

type Phase = "checking" | "ready" | "error";
type ApiHealth = "checking" | "online" | "offline";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const bare = BARE_ROUTES.has(pathname);

  return bare ? <>{children}</> : <ProtectedShell pathname={pathname}>{children}</ProtectedShell>;
}

function ProtectedShell({ pathname, children }: { pathname: string; children: React.ReactNode }) {
  const locale = useLocale();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  const [phase, setPhase] = useState<Phase>("checking");
  const [user, setUser] = useState<User | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [health, setHealth] = useState<ApiHealth>("checking");
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const verify = useCallback(async () => {
    setPhase("checking");
    setBootError(null);
    const token = getToken();
    try {
      if (!token) {
        const status = await getAuthStatus();
        if (status.setup_required) {
          window.location.replace("/setup");
          return;
        }
        redirectToLogin(pathnameRef.current === "/" ? undefined : pathnameRef.current);
        return;
      }
      try {
        const { user: me } = await api.auth.me({ noRedirectOn401: true });
        setUser(me);
        setPhase("ready");
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          clearSession();
          const status = await getAuthStatus().catch(() => null);
          if (status?.setup_required) {
            window.location.replace("/setup");
          } else {
            redirectToLogin(pathnameRef.current === "/" ? undefined : pathnameRef.current);
          }
          return;
        }
        throw err;
      }
    } catch (err) {
      setBootError(errorMessage(err, "Could not reach the Mission Control API."));
      setPhase("error");
    }
  }, []);

  // Verify the session whenever we enter a protected route from a bare route.
  useEffect(() => {
    void verify();
  }, [verify]);

  // Close the mobile drawer on navigation and on Escape.
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  // Reset main page scroll on route change and center active sidebar link inside nav only.
  // Never use Element.scrollIntoView here: it also scrolls window and hides page headings under sticky header.
  useEffect(() => {
    window.scrollTo(0, 0);
    const timer = window.setTimeout(() => {
      const sidebar = document.getElementById("app-sidebar");
      const nav = sidebar?.querySelector("nav");
      const link = nav?.querySelector('a[aria-current="page"]') as HTMLElement | null;
      if (nav && link) {
        const navRect = nav.getBoundingClientRect();
        const linkRect = link.getBoundingClientRect();
        const target = nav.scrollTop + (linkRect.top - navRect.top) - (navRect.height - linkRect.height) / 2;
        nav.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  useEffect(() => {
    if (!navOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setNavOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [navOpen]);

  // React to token revocation in other tabs or 401s from any page.
  useEffect(() => {
    const onUnauthorized = () => {
      if (BARE_ROUTES.has(pathnameRef.current)) return;
      clearSession();
      redirectToLogin(pathnameRef.current === "/" ? undefined : pathnameRef.current);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "fmc_token" && event.newValue === null) onUnauthorized();
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Lightweight API health indicator in the top bar.
  useEffect(() => {
    if (phase !== "ready") return;
    let cancelled = false;
    const controller = new AbortController();
    const ping = async () => {
      try {
        await apiFetch("/api/health", {
          auth: false,
          noRedirectOn401: true,
          signal: controller.signal,
        });
        if (!cancelled) setHealth("online");
      } catch {
        if (!cancelled) setHealth("offline");
      }
    };
    void ping();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void ping();
    }, 30_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void ping();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [phase]);

  // Keep the tab title in sync with the active section.
  useEffect(() => {
    document.title = `${sectionTitle(pathname)} · FlightPlan Mission Control`;
  }, [pathname]);

  const apiHost = useMemo(() => API_BASE.replace(/^https?:\/\//, ""), []);
  const authValue = useMemo(() => ({ user }), [user]);

  if (phase !== "ready") {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        {phase === "checking" ? (
          <div role="status" aria-live="polite" className="flex flex-col items-center gap-4 text-center">
            <div className="flex items-center gap-3">
              <BrandMark />
              <div className="text-left">
                <p className="text-sm font-semibold tracking-tight text-ink">Mission Control</p>
                <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-faint">Local workspace</p>
              </div>
            </div>
            <p className="flex items-center gap-2 text-sm text-muted">
              <Activity className="h-4 w-4 animate-pulse text-accent motion-reduce:animate-none" aria-hidden />
              Checking your session…
            </p>
          </div>
        ) : (
          <div className="mc-card w-full max-w-md p-6 text-center">
            <BrandMark className="mx-auto" />
            <h1 className="mt-4 text-lg font-semibold tracking-tight text-ink">Can&apos;t reach Mission Control</h1>
            <p role="alert" className="mt-2 text-sm leading-relaxed text-muted text-pretty">
              {bootError}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => void verify()}>Try again</Button>
              <Button
                variant="secondary"
                onClick={() => {
                  clearSession();
                  window.location.replace("/login");
                }}
              >
                Go to sign in
              </Button>
            </div>
            <p className="mt-4 font-mono text-[11px] text-faint">{API_BASE}</p>
          </div>
        )}
      </div>
    );
  }

  const title = sectionTitle(pathname);

  return (
    <AuthContext.Provider value={authValue}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-3.5 focus:py-2 focus:text-sm focus:font-semibold focus:text-accent-ink"
      >
        Skip to main content
      </a>

      <div className="flex min-h-screen">
        {/* Mobile backdrop */}
        <button
          type="button"
          tabIndex={-1}
          aria-label="Close navigation overlay"
          aria-hidden={!navOpen}
          data-testid="sidebar-backdrop"
          onClick={() => setNavOpen(false)}
          className={cx(
            "fixed inset-0 z-40 bg-black/65 backdrop-blur-sm transition-opacity lg:hidden",
            navOpen ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        />

        {/* Sidebar */}
        <aside
          id="app-sidebar"
          data-testid="sidebar"
          aria-label="Primary navigation"
          className={cx(
            "fixed inset-y-0 left-0 z-50 flex w-[272px] flex-col border-r border-line/10 bg-surface/95 backdrop-blur-xl transition-transform duration-200 lg:visible lg:sticky lg:top-0 lg:z-30 lg:h-screen lg:translate-x-0 lg:bg-surface/60",
            navOpen ? "visible translate-x-0" : "invisible -translate-x-full",
          )}
        >
          <div className="flex min-h-16 items-center justify-between gap-2 border-b border-line/10 px-4 py-3">
            <Link href="/" className="flex min-w-0 flex-col items-start gap-1.5 rounded-lg py-1 pr-2" aria-label="FlightPlan Mission Control overview">
              <Logo size={19} animate="once" />
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-faint">
                Mission Control · OSS
              </span>
            </Link>
            <button
              type="button"
              onClick={() => {
                setNavOpen(false);
                menuButtonRef.current?.focus();
              }}
              aria-label="Close navigation"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink lg:hidden"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          <nav className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3 py-4" aria-label="Sections">
            {NAV_GROUPS.map((group) => (
              <div key={group.label}>
                <p className="mc-label px-3 pb-2">{t(group.label, group.label, locale)}</p>
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const active = isActive(pathname, item);
                    const Icon = item.icon;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          data-testid={item.testId}
                          aria-current={active ? "page" : undefined}
                          className={cx(
                            "group flex min-h-[40px] items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors",
                            active
                              ? "border-accent/30 bg-gradient-to-r from-accent/[0.14] to-accent/[0.03] font-medium text-ink shadow-[inset_2px_0_0_rgb(var(--accent))]"
                              : "border-transparent text-muted hover:bg-raised/60 hover:text-ink",
                          )}
                        >
                          <Icon
                            className={cx("h-4 w-4 shrink-0", active ? "text-accent" : "text-faint group-hover:text-muted")}
                            aria-hidden
                          />
                          <span className="truncate">{t(item.label, item.label, locale)}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>

          <div className="border-t border-line/10 px-5 py-4">
            <p className="mc-label">API endpoint</p>
            <p className="mt-1 break-all font-mono text-[11px] leading-relaxed text-muted">{apiHost}</p>
            <p className="mt-2 text-[11px] text-faint">Local-first · v0.1</p>
          </div>
        </aside>

        {/* Content column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 border-b border-line/10 bg-bg/80 backdrop-blur-xl">
            <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
              <button
                ref={menuButtonRef}
                type="button"
                onClick={() => setNavOpen(true)}
                aria-label="Open navigation"
                aria-controls="app-sidebar"
                aria-expanded={navOpen}
                data-testid="mobile-menu-button"
                className="-ml-1 flex h-10 w-10 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink lg:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden />
              </button>

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold leading-tight text-ink">Mission Control</p>
                <p className="mt-0.5 truncate font-mono text-[10px] uppercase tracking-[0.18em] text-faint">
                  {title === "Overview" ? "Personal workspace" : title}
                </p>
              </div>

              <div
                className="hidden items-center gap-2 rounded-full border border-line/15 bg-surface/70 px-3 py-1.5 md:flex"
                title={`API health at ${API_BASE}`}
                data-testid="api-status"
                data-status={health}
              >
                <span
                  className={cx(
                    "h-1.5 w-1.5 rounded-full",
                    health === "online" && "bg-accent shadow-[0_0_0_3px_rgb(var(--accent)/0.15)]",
                    health === "offline" && "bg-rose-400",
                    health === "checking" && "bg-amber-300 animate-pulse motion-reduce:animate-none",
                  )}
                  aria-hidden
                />
                <span className="font-mono text-[11px] text-muted">{apiHost}</span>
                <span className="sr-only">
                  {health === "online" ? "API online" : health === "offline" ? "API unreachable" : "Checking API"}
                </span>
              </div>

              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent("fmc:open-palette"))}
                aria-label="Open command palette"
                data-testid="open-command-palette"
                className="flex h-9 items-center gap-2 rounded-lg border border-line/20 bg-raised/50 px-2.5 text-xs font-medium text-muted transition-colors hover:border-accent/35 hover:text-ink"
              >
                <Search className="h-3.5 w-3.5" aria-hidden />
                <kbd className="hidden font-mono text-[10px] text-faint sm:inline">⌘K</kbd>
              </button>

              <LocaleSwitcher />

              {user && (
                <div className="hidden items-center gap-2.5 sm:flex" data-testid="current-user">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-line/20 bg-raised text-[11px] font-semibold text-ink">
                    {initials(user.name || user.email)}
                  </span>
                  <span className="hidden min-w-0 leading-tight lg:block">
                    <span className="block max-w-[160px] truncate text-xs font-medium text-ink">
                      {user.name || user.email}
                    </span>
                    <span className="block text-[11px] capitalize text-faint">{user.role}</span>
                  </span>
                </div>
              )}

              <button
                type="button"
                onClick={() => logout()}
                data-testid="logout-button"
                aria-label="Sign out"
                title="Sign out"
                className="flex h-9 items-center gap-2 rounded-lg border border-line/20 bg-raised/50 px-2.5 text-xs font-medium text-muted transition-colors hover:border-line/35 hover:text-ink"
              >
                <LogOut className="h-4 w-4" aria-hidden />
                <span className="hidden md:inline">Sign out</span>
              </button>
            </div>
          </header>

          <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
            <div className={cx("mx-auto w-full px-4 py-6 sm:px-6 sm:py-8 lg:px-8", pathname.startsWith("/board") ? "max-w-[1860px]" : "max-w-[1200px]")}>{children}</div>
          </main>

          <footer className="border-t border-line/10 px-4 py-4 text-[11px] text-faint sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-2">
              <span>FlightPlan Mission Control · local-first</span>
              <span className="font-mono">{apiHost}</span>
            </div>
          </footer>
        </div>
      </div>
      <CommandPalette />
      <FlightPlanAssistant />
    </AuthContext.Provider>
  );
}

export default AppShell;
