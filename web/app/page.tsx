"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bot,
  CheckCircle2,
  FolderKanban,
  KeyRound,
  ListChecks,
  MessageSquare,
  RefreshCw,
  ScrollText,
  Settings2,
  ShieldCheck,
  UserRound,
  Waypoints,
} from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatRelative, formatDateTime, shortId, titleCase } from "@/lib/format";
import type { AuditEvent, Overview } from "@/lib/types";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonBlock,
  StatCard,
  StatusBadge,
} from "@/components/ui";

const REFRESH_MS = 20_000;

function eventIcon(action: string) {
  const a = action.toLowerCase();
  if (a.includes("approval")) return ShieldCheck;
  if (a.includes("task")) return ListChecks;
  if (a.includes("token")) return KeyRound;
  if (a.includes("agent")) return Bot;
  if (a.includes("project")) return FolderKanban;
  if (a.includes("message")) return MessageSquare;
  if (a.includes("setting")) return Settings2;
  if (a.includes("usage")) return BarChart3;
  if (a.includes("auth") || a.includes("user") || a.includes("login")) return UserRound;
  return Activity;
}

function AuditRow({ event, now }: { event: AuditEvent; now: number }) {
  const Icon = eventIcon(event.action);
  return (
    <li
      data-testid={`audit-item-${event.id}`}
      className="flex items-start gap-3 px-5 py-3.5 transition-colors hover:bg-raised/30"
    >
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line/10 bg-raised/60 text-muted">
        <Icon className="h-3.5 w-3.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-medium text-ink">{event.summary || titleCase(event.action)}</p>
          <time
            dateTime={event.created_at}
            title={formatDateTime(event.created_at)}
            className="shrink-0 text-[11px] text-faint"
          >
            {formatRelative(event.created_at, now)}
          </time>
        </div>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-faint">
          <span className="text-muted">{event.action}</span>
          <span aria-hidden>·</span>
          <span>
            {event.actor_type}
            {event.actor_id ? ` ${shortId(event.actor_id)}` : ""}
          </span>
          {event.target_type && (
            <>
              <span aria-hidden>·</span>
              <span>
                {event.target_type}
                {event.target_id ? ` ${shortId(event.target_id)}` : ""}
              </span>
            </>
          )}
        </p>
      </div>
    </li>
  );
}

const QUICK_LINKS = [
  { href: "/projects", label: "Create a project", hint: "Group tasks and chat", icon: FolderKanban },
  { href: "/agents", label: "Register an agent", hint: "Issue a scoped token", icon: Bot },
  { href: "/approvals", label: "Request approval", hint: "Keep a human in the loop", icon: ShieldCheck },
  { href: "/settings/mcp", label: "Connect via MCP", hint: "Tools, tokens, endpoint", icon: Waypoints },
];

export default function DashboardPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());
  const inflight = useRef(false);

  const load = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    setRefreshing(true);
    try {
      const overview = await api.overview();
      setData(overview);
      setErr(null);
      const stamp = Date.now();
      setUpdatedAt(stamp);
      setNow(stamp);
    } catch (e) {
      setErr(errorMessage(e, "Could not load the overview."));
    } finally {
      inflight.current = false;
      setRefreshing(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && updatedAt !== null && Date.now() - updatedAt >= REFRESH_MS) {
        void load();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, updatedAt]);

  const recent = data?.recent_audit ?? [];
  const freshStart = data?.projects === 0 && data?.agents === 0;

  return (
    <div data-testid="dashboard">
      <PageHeader
        eyebrow="Workspace overview"
        title="Overview"
        description="Your projects, agents, open tasks and pending approvals at a glance. Refreshes automatically while this tab is visible."
        actions={
          <>
            <span className="mr-1 text-xs text-faint" aria-live="polite">
              {loading ? "Loading…" : updatedAt ? `Updated ${formatRelative(new Date(updatedAt).toISOString(), now)}` : "Not loaded"}
            </span>
            <Button
              variant="secondary"
              onClick={() => void load()}
              disabled={refreshing}
              data-testid="dashboard-refresh"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden
              />
              Refresh
            </Button>
          </>
        }
      />

      {err && data && (
        <Alert tone="warning" className="mb-4">
          Could not refresh: {err} Showing the last loaded data.
        </Alert>
      )}

      {loading && !data ? (
        <div aria-busy="true" aria-label="Loading overview">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <SkeletonBlock key={i} className="h-[118px]" />
            ))}
          </div>
          <div className="mt-6 grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            <SkeletonBlock className="h-80" />
            <SkeletonBlock className="h-80" />
          </div>
        </div>
      ) : err && !data ? (
        <ErrorState message={err} onRetry={() => void load()} />
      ) : data ? (
        <div className="space-y-6">
          <section aria-label="Key figures" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            <StatCard
              label="Projects"
              value={data.projects}
              testId="stat-projects"
              href="/projects"
              icon={<FolderKanban className="h-3.5 w-3.5" />}
              hint="Active mission workspaces"
            />
            <StatCard
              label="Agents"
              value={data.agents}
              testId="stat-agents"
              href="/agents"
              icon={<Bot className="h-3.5 w-3.5" />}
              hint="Registered workers"
            />
            <StatCard
              label="Open tasks"
              value={data.tasks_open}
              testId="stat-tasks"
              href="/projects"
              icon={<ListChecks className="h-3.5 w-3.5" />}
              hint="Not done, failed or cancelled"
            />
            <StatCard
              label="Pending approvals"
              value={data.approvals_pending}
              testId="stat-approvals"
              href="/approvals"
              tone={data.approvals_pending > 0 ? "amber" : "default"}
              icon={<ShieldCheck className="h-3.5 w-3.5" />}
              hint={data.approvals_pending > 0 ? "Waiting on a human decision" : "Nothing waiting"}
            />
            <StatCard
              label="Unread messages"
              value={data.unread_messages}
              testId="stat-messages"
              icon={<MessageSquare className="h-3.5 w-3.5" />}
              hint="Across project and task chat"
              className="col-span-2 md:col-span-1"
            />
          </section>

          {freshStart && (
            <Card data-testid="getting-started" className="overflow-hidden">
              <div className="border-b border-line/10 px-5 py-4">
                <p className="mc-label">Getting started</p>
                <h2 className="mt-1.5 text-base font-semibold tracking-tight text-ink">
                  Bring your first agent online
                </h2>
                <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
                  Four steps take you from an empty instance to an agent that can pick up tasks and talk to you.
                </p>
              </div>
              <ol className="grid gap-px bg-line/10 sm:grid-cols-2">
                {[
                  {
                    title: "Create a project",
                    body: "Projects hold tasks, chat and approvals for one mission.",
                    href: "/projects",
                    cta: "Go to projects",
                  },
                  {
                    title: "Register an agent and issue a token",
                    body: "Tokens are shown once. Set FMC_AGENT_TOKEN when you run the agent.",
                    href: "/agents",
                    cta: "Go to agents",
                  },
                  {
                    title: "Connect through MCP",
                    body: "Let an MCP client create tasks, post messages and request approvals.",
                    href: "/settings/mcp",
                    cta: "MCP access",
                  },
                  {
                    title: "Review audit and usage",
                    body: "Every action is recorded. Token and cost totals roll up under Usage.",
                    href: "/audit",
                    cta: "Open audit log",
                  },
                ].map((step, index) => (
                  <li key={step.title} className="bg-surface px-5 py-4">
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5 font-mono text-[11px] text-accent">{String(index + 1).padStart(2, "0")}</span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">{step.title}</p>
                        <p className="mt-1 text-sm leading-relaxed text-muted">{step.body}</p>
                        <Link
                          href={step.href}
                          className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
                        >
                          {step.cta}
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </Card>
          )}

          <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between gap-3 border-b border-line/10 px-5 py-4">
                <div>
                  <h2 className="text-sm font-semibold tracking-tight text-ink">Recent audit activity</h2>
                  <p className="mt-0.5 text-xs text-faint">The latest recorded events across this instance.</p>
                </div>
                <Link
                  href="/audit"
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                >
                  Audit log
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
              </div>
              {recent.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    icon={<ScrollText className="h-5 w-5" aria-hidden />}
                    title="No activity yet"
                    description="Creating projects, issuing tokens and deciding approvals will show up here."
                    className="py-9"
                  />
                </div>
              ) : (
                <ul data-testid="recent-audit" className="divide-y divide-line/10">
                  {recent.slice(0, 10).map((event) => (
                    <AuditRow key={event.id} event={event} now={now} />
                  ))}
                </ul>
              )}
              {recent.length > 0 && (
                <div className="flex items-center justify-between border-t border-line/10 px-5 py-3 text-xs text-faint">
                  <span>Showing {Math.min(recent.length, 10)} of {recent.length} recent events</span>
                  {data.approvals_pending > 0 && (
                    <Link href="/approvals" className="inline-flex items-center gap-1.5 text-amber-200 hover:underline">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                      {data.approvals_pending} approval{data.approvals_pending === 1 ? "" : "s"} waiting
                    </Link>
                  )}
                </div>
              )}
            </Card>

            <div className="space-y-4">
              <Card>
                <div className="border-b border-line/10 px-5 py-4">
                  <h2 className="text-sm font-semibold tracking-tight text-ink">Quick actions</h2>
                  <p className="mt-0.5 text-xs text-faint">Common next steps in this workspace.</p>
                </div>
                <ul className="divide-y divide-line/10">
                  {QUICK_LINKS.map((link) => {
                    const Icon = link.icon;
                    return (
                      <li key={link.href}>
                        <Link
                          href={link.href}
                          className="group flex items-center gap-3 px-5 py-3 transition-colors hover:bg-raised/40"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line/10 bg-raised/60 text-muted group-hover:text-accent">
                            <Icon className="h-4 w-4" aria-hidden />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium text-ink">{link.label}</span>
                            <span className="block text-xs text-faint">{link.hint}</span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent" aria-hidden />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </Card>

              {data.approvals_pending > 0 && (
                <Card className="p-5">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-amber-200" aria-hidden />
                    <p className="text-sm font-medium text-ink">Needs a decision</p>
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">
                    {data.approvals_pending} approval{data.approvals_pending === 1 ? " is" : "s are"} waiting for a
                    human. Approvals block nothing on their own, but agents may wait for the answer.
                  </p>
                  <Link href="/approvals" className="mc-link mt-3 inline-flex items-center gap-1.5 text-sm">
                    Review approvals
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </Card>
              )}
            </div>
          </div>

          <p className="text-xs text-faint">
            Status badges such as <StatusBadge status="online" /> reflect the latest server state. Last loaded{" "}
            {updatedAt ? formatDateTime(new Date(updatedAt).toISOString()) : "—"}.
          </p>
        </div>
      ) : null}
    </div>
  );
}
