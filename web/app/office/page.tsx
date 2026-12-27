"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, MessageSquare, Radio, RefreshCw, Users } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { Agent, Project, Task } from "@/lib/types";
import { errorMessage, initials } from "@/lib/format";
import { groupAgentsIntoRooms } from "@/lib/office";
import { Alert, Badge, Button, EmptyState, PageHeader } from "@/components/ui";
import { cx } from "@/lib/format";

function normalizeList<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)) {
    return (data as { items: T[] }).items;
  }
  return [];
}

function statusDotClass(status: string | undefined): string {
  if (status === "online") return "bg-cyan-400";
  if (status === "stale") return "bg-amber-400";
  return "bg-slate-500";
}

export default function OfficePage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    const results = await Promise.allSettled([
      apiFetch("/api/mc/agents", { signal, noRedirectOn401: true }),
      apiFetch("/api/mc/projects", { signal, noRedirectOn401: true }),
      apiFetch("/api/mc/tasks?limit=200", { signal, noRedirectOn401: true }),
    ]);
    if (signal?.aborted) return;
    const [aRes, pRes, tRes] = results;
    if (aRes.status === "fulfilled") setAgents(normalizeList<Agent>(aRes.value));
    if (pRes.status === "fulfilled") setProjects(normalizeList<Project>(pRes.value));
    if (tRes.status === "fulfilled") setTasks(normalizeList<Task>(tRes.value));
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (failed) setError(errorMessage(failed.reason, "Could not load fleet office data."));
    setLoading(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const filteredAgents = useMemo(
    () =>
      agents.filter((agent) => {
        if (projectFilter !== "all" && !(agent.project_ids ?? []).includes(projectFilter)) return false;
        if (statusFilter !== "all" && (agent.status ?? "offline") !== statusFilter) return false;
        return true;
      }),
    [agents, projectFilter, statusFilter],
  );

  const rooms = useMemo(
    () => groupAgentsIntoRooms(filteredAgents, projects),
    [filteredAgents, projects],
  );

  const tasksByAgent = useMemo(() => {
    const map = new Map<string, { current?: Task; queuedCount: number }>();
    for (const task of tasks) {
      if (!task.assignee_agent_id) continue;
      const entry = map.get(task.assignee_agent_id) ?? { queuedCount: 0 };
      if (task.status === "in_progress" && !entry.current) entry.current = task;
      if (task.status === "queued") entry.queuedCount += 1;
      map.set(task.assignee_agent_id, entry);
    }
    return map;
  }, [tasks]);

  return (
    <div data-testid="office-page">
      <PageHeader
        eyebrow="Fleet workspace"
        title="Fleet office"
        description="Rooms organized by project, showing where every agent is working right now."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={loading} data-testid="office-refresh">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Refresh
          </Button>
        }
      />

      {error && (
        <div className="mb-5">
          <Alert tone="warning">{error}</Alert>
        </div>
      )}

      <div className="mb-6 flex flex-wrap items-center gap-4">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by project">
          <span className="mc-label mr-1">Project</span>
          {[{ id: "all", name: "All" }, ...projects].map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={projectFilter === p.id}
              onClick={() => setProjectFilter(p.id)}
              className={cx(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                projectFilter === p.id
                  ? "border-accent/40 bg-accent/15 text-accent"
                  : "border-line/20 bg-surface/60 text-muted hover:text-ink",
              )}
            >
              {p.name}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
          <span className="mc-label mr-1">Status</span>
          {[
            { value: "all", label: "All" },
            { value: "online", label: "Online" },
            { value: "stale", label: "Stale" },
            { value: "offline", label: "Offline" },
          ].map((s) => (
            <button
              key={s.value}
              type="button"
              aria-pressed={statusFilter === s.value}
              onClick={() => setStatusFilter(s.value)}
              className={cx(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                statusFilter === s.value
                  ? "border-accent/40 bg-accent/15 text-accent"
                  : "border-line/20 bg-surface/60 text-muted hover:text-ink",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {agents.length === 0 && !loading ? (
        <EmptyState
          icon={<Users className="h-5 w-5" aria-hidden />}
          title="No agents in your fleet yet"
          description="Connect your first agent to give it a desk in the Fleet office."
          action={
            <Link
              href="/connect"
              className="inline-flex h-9 items-center rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-ink hover:bg-accent/90"
            >
              Connect agent
            </Link>
          }
        />
      ) : rooms.length === 0 && !loading ? (
        <EmptyState
          icon={<Building2 className="h-5 w-5" aria-hidden />}
          title="No agents match these filters"
          description="Adjust the project or status filters to see more desks."
        />
      ) : (
        <div className="space-y-8">
          {rooms.map((room) => (
            <section
              key={room.projectId}
              data-testid="office-room"
              aria-label={room.projectName}
              className="rounded-2xl border border-line/15 bg-surface/50 p-4 sm:p-6"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Building2 className="h-4 w-4 text-accent" aria-hidden />
                  <h2 className="text-base font-semibold tracking-tight text-ink">{room.projectName}</h2>
                </div>
                <Badge tone="accent">{room.agents.length} {room.agents.length === 1 ? "agent" : "agents"}</Badge>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {room.agents.map((agent) => {
                  const info = tasksByAgent.get(agent.id);
                  const current = info?.current;
                  const queuedCount = info?.queuedCount ?? 0;
                  const working = Boolean(current);
                  return (
                    <article
                      key={agent.id}
                      data-testid={`office-desk-${agent.id}`}
                      className={cx(
                        "flex flex-col justify-between rounded-xl border bg-slate-900/80 p-4 shadow-card transition-colors",
                        working ? "border-cyan-400/30 shadow-[0_0_28px_-14px_rgba(34,211,238,0.45)]" : "border-line/15",
                      )}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-sm font-semibold text-accent">
                              {initials(agent.name)}
                              <span
                                className={cx(
                                  "absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-slate-900",
                                  statusDotClass(agent.status),
                                  working && "motion-safe:animate-pulse motion-reduce:animate-none",
                                )}
                                aria-hidden
                              />
                            </div>
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-semibold text-ink">{agent.name}</h3>
                              <p className="truncate text-xs text-muted">{agent.role || "Agent"}</p>
                            </div>
                          </div>
                          <Badge
                            tone={agent.status === "online" ? "accent" : agent.status === "stale" ? "amber" : "neutral"}
                            className="capitalize"
                          >
                            {String(agent.status || "offline").replace(/_/g, " ")}
                          </Badge>
                        </div>

                        <div className="mt-4 rounded-lg border border-line/10 bg-slate-950/60 p-3">
                          <p className="mc-label mb-1.5">Current task</p>
                          {current ? (
                            <Link
                              href={`/tasks/${current.id}`}
                              prefetch={false}
                              className="block truncate text-xs font-medium text-sky-200 hover:text-sky-100"
                            >
                              {current.title}
                            </Link>
                          ) : queuedCount > 0 ? (
                            <p className="text-xs font-medium text-amber-200">{queuedCount} queued</p>
                          ) : (
                            <p className="text-xs text-faint">{agent.status === "offline" || agent.status === "never_connected" ? "Offline — runtime not running" : "Idle — ready for work"}</p>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center gap-2">
                        <Link
                          href={`/messages?agent_id=${agent.id}`}
                          prefetch={false}
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-line/20 bg-raised/50 px-3 text-xs font-medium text-ink transition-colors hover:border-accent/35 hover:text-accent"
                        >
                          <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                          Message
                        </Link>
                        <Link
                          href="/live"
                          prefetch={false}
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-line/20 bg-raised/50 px-3 text-xs font-medium text-ink transition-colors hover:border-accent/35 hover:text-accent"
                        >
                          <Radio className="h-3.5 w-3.5" aria-hidden />
                          Open live
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
