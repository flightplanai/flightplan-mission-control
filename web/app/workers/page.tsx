"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  Bot,
  ListTodo,
  LockKeyhole,
  MessageSquare,
  RefreshCw,
  Search,
} from "lucide-react";
import { cx, errorMessage, formatRelative, initials } from "@/lib/format";
import {
  filterWorkers,
  getWorkersAvailability,
  type WorkerAvailabilityFilter,
  type WorkerAvailabilityItem,
} from "@/lib/leasesQueue";
import { AvailabilityBadge } from "@/components/fleetops/AvailabilityBadge";
import { useAuth } from "@/components/AppShell";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  PageHeader,
} from "@/components/ui";

const TABS: Array<{ value: WorkerAvailabilityFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "free", label: "Free" },
  { value: "busy", label: "Busy" },
  { value: "offline", label: "Offline" },
  { value: "disabled", label: "Disabled" },
];

function isWorkerAvailabilityFilter(value: string | null): value is WorkerAvailabilityFilter {
  return value === "all" || value === "free" || value === "busy" || value === "offline" || value === "disabled";
}

function WorkersInner() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const initialFilter = searchParams.get("availability");

  const [workers, setWorkers] = useState<WorkerAvailabilityItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<WorkerAvailabilityFilter>(
    isWorkerAvailabilityFilter(initialFilter) ? initialFilter : "all",
  );
  const [query, setQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const res = await getWorkersAvailability();
      setWorkers(res.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load worker availability."));
      setWorkers((prev) => prev ?? []);
    } finally {
      if (!silent) setRefreshing(false);
    }
  }, [setRefreshing, setWorkers, setError]);

  useEffect(() => {
    void load(false);
    const poll = window.setInterval(() => void load(true), 8_000);
    const clock = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(clock);
    };
  }, [load]);

  const counts = useMemo(() => {
    const c: Record<WorkerAvailabilityFilter, number> = {
      all: workers?.length ?? 0,
      free: 0,
      busy: 0,
      offline: 0,
      disabled: 0,
    };
    for (const worker of workers ?? []) {
      if (worker.availability in c) {
        c[worker.availability as WorkerAvailabilityFilter] += 1;
      }
    }
    return c;
  }, [workers]);

  const visible = useMemo(
    () => filterWorkers(workers ?? [], { availability: tab, query }),
    [workers, tab, query],
  );

  return (
    <div data-testid="workers-page">
      <PageHeader
        eyebrow="Fleet operations"
        title="Worker roster"
        description={`Who is free and who does what. Live availability for ${user?.name || "your"} agents, refreshed every 8 seconds.`}
        actions={
          <Button variant="secondary" onClick={() => void load(false)} disabled={refreshing}>
            <RefreshCw
              className={cx("h-4 w-4", refreshing && "animate-spin motion-reduce:animate-none")}
              aria-hidden
            />
            Refresh
          </Button>
        }
      />

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={() => void load(false)} />
        </div>
      )}

      {workers === null && !error ? (
        <LoadingState label="Loading worker roster" />
      ) : (
        <>
          <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Availability filter">
              {TABS.map((item) => {
                const active = tab === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.value)}
                    className={cx(
                      "inline-flex h-9 items-center gap-2 rounded-lg border px-3.5 text-sm font-medium transition-colors",
                      active
                        ? "border-accent/40 bg-accent/10 text-accent"
                        : "border-line/20 bg-surface/60 text-muted hover:border-line/40 hover:text-ink",
                    )}
                  >
                    {item.label}
                    <span
                      className={cx(
                        "rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums",
                        active ? "bg-accent/15 text-accent" : "bg-raised text-faint",
                      )}
                    >
                      {counts[item.value]}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="relative w-full lg:w-72">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                aria-hidden
              />
              <label htmlFor="worker-search" className="sr-only">
                Search workers by name or role
              </label>
              <Input
                id="worker-search"
                type="search"
                placeholder="Search name or role…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-9"
              />
            </div>
          </div>

          {workers && workers.length === 0 ? (
            <EmptyState
              icon={<Bot className="h-5 w-5" />}
              title="No agents in your fleet yet"
              description="Connect your first agent to start delegating tasks and tracking its availability here."
              action={
                <Link
                  href="/connect"
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-ink transition-colors hover:bg-accent/90"
                >
                  Connect an agent
                </Link>
              }
            />
          ) : visible.length === 0 ? (
            <EmptyState
              title="No workers match this filter"
              description="Try another availability tab or clear your search query."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setTab("all");
                    setQuery("");
                  }}
                >
                  Reset filters
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {visible.map((worker) => (
                <Card key={worker.agent_id} className="flex flex-col">
                  <CardBody className="flex flex-1 flex-col space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-sm font-semibold tracking-wide text-accent"
                          aria-hidden
                        >
                          {initials(worker.agent_name)}
                        </div>
                        <div className="min-w-0">
                          <Link
                            href={`/agents/${worker.agent_id}`}
                            className="block truncate font-semibold text-ink hover:text-accent"
                          >
                            {worker.agent_name}
                          </Link>
                          <p className="truncate text-xs text-muted">
                            {worker.role || "Worker agent"}
                          </p>
                        </div>
                      </div>
                      <AvailabilityBadge availability={worker.availability} />
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-xl border border-line/10 bg-bg/30 p-3 text-center">
                      <div>
                        <p className="text-lg font-semibold tabular-nums text-ink">
                          {worker.in_progress_tasks.length}
                        </p>
                        <p className="text-[11px] text-faint">In progress</p>
                      </div>
                      <div>
                        <p className="text-lg font-semibold tabular-nums text-ink">
                          {worker.queued_tasks_count}
                        </p>
                        <p className="text-[11px] text-faint">Queued</p>
                      </div>
                      <div>
                        <p className="text-lg font-semibold tabular-nums text-ink">
                          {worker.active_leases_count}
                        </p>
                        <p className="text-[11px] text-faint">Leases</p>
                      </div>
                    </div>

                    <div className="min-h-[4.5rem] space-y-1.5">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
                        <ListTodo className="h-3.5 w-3.5 text-faint" aria-hidden />
                        Current tasks
                      </p>
                      {worker.in_progress_tasks.length === 0 ? (
                        <p className="text-xs text-faint">
                          {worker.availability === "disabled"
                            ? "Agent is disabled and cannot take work."
                            : worker.availability === "offline"
                              ? "Agent is offline; no active work reported."
                              : "No active tasks right now."}
                        </p>
                      ) : (
                        <ul className="space-y-1">
                          {worker.in_progress_tasks.map((task) => (
                            <li key={task.id}>
                              <Link
                                href={`/tasks/${task.id}`}
                                className="group flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs text-ink transition-colors hover:bg-raised/60"
                              >
                                <span className="truncate">{task.title}</span>
                                <ArrowUpRight
                                  className="h-3.5 w-3.5 shrink-0 text-faint group-hover:text-accent"
                                  aria-hidden
                                />
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/10 pt-3 text-xs text-faint">
                      <span>Last seen {formatRelative(worker.last_seen_at, now)}</span>
                      {worker.active_leases_count > 0 && (
                        <Link
                          href="/leases"
                          className="inline-flex items-center gap-1 text-accent hover:underline"
                        >
                          <LockKeyhole className="h-3 w-3" aria-hidden />
                          <Badge tone="accent">{worker.active_leases_count} lease</Badge>
                        </Link>
                      )}
                    </div>

                    <div className="mt-auto flex items-center gap-2 pt-1">
                      <Link
                        href={`/messages?agent_id=${encodeURIComponent(worker.agent_id)}`}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-2 rounded-lg border border-line/25 bg-raised/60 px-3 text-xs font-medium text-ink transition-colors hover:border-line/40 hover:bg-raised"
                      >
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                        Chat
                      </Link>
                      <Link
                        href={`/agents/${worker.agent_id}`}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-2 rounded-lg border border-line/25 bg-raised/60 px-3 text-xs font-medium text-ink transition-colors hover:border-line/40 hover:bg-raised"
                      >
                        View agent
                      </Link>
                    </div>
                  </CardBody>
                </Card>
              ))}
            </div>
          )}

          {workers && workers.length > 0 && (
            <p className="mt-4 text-xs text-faint">
              Showing {visible.length} of {workers.length} agents.
            </p>
          )}
          {error && workers && workers.length > 0 && (
            <Alert tone="warning">Showing last known worker data — background refresh failed.</Alert>
          )}
        </>
      )}
    </div>
  );
}

export default function WorkersPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading worker roster" />}>
      <WorkersInner />
    </Suspense>
  );
}
