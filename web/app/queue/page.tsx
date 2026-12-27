"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  Clock,
  ListChecks,
  LockKeyhole,
  RefreshCw,
  Users,
  Zap,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { cx, errorMessage, formatRelative } from "@/lib/format";
import type { Agent, Project } from "@/lib/types";
import type { Task } from "@/lib/types";
import {
  assignTaskWithoutStarting,
  claimTask,
  filterQueueTasks,
  getQueueOverview,
  getWorkersAvailability,
  type QueueOverview,
  type QueueTask,
  type WorkerAvailabilityItem,
  type QueueAssignmentFilter,
  formatAge,
} from "@/lib/leasesQueue";
import { AvailabilityBadge } from "@/components/fleetops/AvailabilityBadge";
import { useAuth } from "@/components/AppShell";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  PageHeader,
  Select,
  StatCard,
} from "@/components/ui";

interface QueuePageData {
  overview: QueueOverview;
  availabilityByAgent: Record<string, WorkerAvailabilityItem>;
  agents: Agent[];
  projects: Project[];
  queuedTasks: QueueTask[];
}

async function fetchQueuePageData(): Promise<QueuePageData> {
  const [overview, workers, agentRes, projectRes, taskRes] = await Promise.all([
    getQueueOverview(),
    getWorkersAvailability(),
    apiFetch<{ items: Agent[]; total: number }>("/api/mc/agents?limit=500"),
    apiFetch<{ items: Project[]; total: number }>("/api/mc/projects?limit=500"),
    apiFetch<{ items: Task[]; total: number }>("/api/mc/tasks?status=queued&limit=500"),
  ]);

  const projectById = new Map(projectRes.items.map((p) => [p.id, p.name]));
  const knownIds = new Set(overview.ready_unassigned.map((t) => t.id));
  const extraQueued: QueueTask[] = taskRes.items
    .filter((t) => !knownIds.has(t.id))
    .map((t) => ({
      id: t.id,
      project_id: t.project_id,
      project_name: projectById.get(t.project_id) ?? null,
      title: t.title,
      description: t.description ?? "",
      status: t.status,
      assignee_agent_id: t.assignee_agent_id ?? null,
      created_at: t.created_at,
      updated_at: t.updated_at ?? null,
    }));

  const availabilityByAgent: Record<string, WorkerAvailabilityItem> = {};
  for (const item of workers.items) availabilityByAgent[item.agent_id] = item;

  return {
    overview: {
      ...overview,
      ready_unassigned: overview.ready_unassigned.map((t) => ({
        ...t,
        project_name: t.project_name ?? projectById.get(t.project_id) ?? null,
      })),
    },
    availabilityByAgent,
    agents: agentRes.items,
    projects: projectRes.items,
    queuedTasks: [...overview.ready_unassigned, ...extraQueued],
  };
}

function QueueInner() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const initialProject = searchParams.get("project_id") ?? "";

  const [data, setData] = useState<QueuePageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const [projectId, setProjectId] = useState(initialProject);
  const [assignment, setAssignment] = useState<QueueAssignmentFilter>("unassigned");
  const [agentSelections, setAgentSelections] = useState<Record<string, string>>({});
  const [busyTaskIds, setBusyTaskIds] = useState<Record<string, boolean>>({});

  const mountedRef = useRef(true);
  const load = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const next = await fetchQueuePageData();
      if (!mountedRef.current) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(errorMessage(err, "Could not load queue."));
    } finally {
      if (mountedRef.current && !silent) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load(false);
    const poll = window.setInterval(() => void load(true), 6_000);
    const clock = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      mountedRef.current = false;
      window.clearInterval(poll);
      window.clearInterval(clock);
    };
  }, [load]);

  const agents = useMemo(() => data?.agents ?? [], [data]);
  const enabledAgents = useMemo(
    () => agents.filter((a) => String(a.status) !== "disabled"),
    [agents],
  );
  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const workloads = useMemo(() => data?.overview.workloads ?? [], [data]);
  const availabilitySummary = data?.overview.availability;
  const inProgressTotal = useMemo(
    () => workloads.reduce((sum, w) => sum + w.in_progress_count, 0),
    [workloads],
  );

  const visibleTasks = useMemo(
    () =>
      filterQueueTasks(data?.queuedTasks ?? [], {
        projectId: projectId || undefined,
        assignment,
      }),
    [data, projectId, assignment],
  );

  const runAssign = async (task: QueueTask, mode: "assign" | "start") => {
    const agentId = agentSelections[task.id];
    if (!agentId || busyTaskIds[task.id]) return;
    setBusyTaskIds((prev) => ({ ...prev, [task.id]: true }));
    setActionError(null);
    setNotice(null);
    try {
      if (mode === "assign") {
        await assignTaskWithoutStarting(task.id, agentId);
      } else {
        await claimTask(task.id, { agent_id: agentId });
      }
      const target = agentById.get(agentId);
      setNotice(
        mode === "assign"
          ? `Assigned “${task.title}” to ${target?.name ?? "agent"}; task stays queued.`
          : `Claimed “${task.title}” for ${target?.name ?? "agent"}; task is now in progress.`,
      );
      await load(true);
    } catch (err) {
      setActionError(errorMessage(err, "Could not assign task."));
    } finally {
      setBusyTaskIds((prev) => ({ ...prev, [task.id]: false }));
    }
  };

  return (
    <div data-testid="queue-page">
      <PageHeader
        eyebrow="Fleet operations"
        title="Task queue"
        description="Ready work waiting for an owner and how much load each agent is carrying. Queue refreshes automatically every 6 seconds."
        actions={
          <>
            <Link
              href="/leases"
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-line/25 bg-raised/60 px-3.5 text-sm font-medium text-ink transition-colors hover:border-line/40 hover:bg-raised"
            >
              <LockKeyhole className="h-4 w-4 text-accent" aria-hidden />
              Live leases
            </Link>
            <Button variant="secondary" onClick={() => void load(false)} disabled={refreshing}>
              <RefreshCw
                className={cx("h-4 w-4", refreshing && "animate-spin motion-reduce:animate-none")}
                aria-hidden
              />
              Refresh
            </Button>
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          label="Ready unassigned"
          value={availabilitySummary ? data?.overview.total_ready_unassigned ?? 0 : "—"}
          hint="Queued tasks with no agent owner"
          icon={<ListChecks className="h-4 w-4" />}
          tone="accent"
        />
        <StatCard
          label="Free agents"
          value={availabilitySummary ? availabilitySummary.free_agents : "—"}
          hint={
            availabilitySummary
              ? `${availabilitySummary.online} online · ${availabilitySummary.stale} stale`
              : "Agents ready to take work"
          }
          icon={<Users className="h-4 w-4" />}
        />
        <StatCard
          label="In progress"
          value={availabilitySummary ? inProgressTotal : "—"}
          hint="Tasks currently being worked"
          icon={<Clock className="h-4 w-4" />}
        />
        <StatCard
          label="Active leases"
          value={availabilitySummary ? availabilitySummary.active_leases_count : "—"}
          hint="Exclusive task leases held"
          icon={<LockKeyhole className="h-4 w-4" />}
          tone={availabilitySummary && availabilitySummary.active_leases_count > 0 ? "amber" : "default"}
        />
      </div>

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={() => void load(false)} />
        </div>
      )}
      {actionError && (
        <div className="mb-4">
          <Alert tone="error">{actionError}</Alert>
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}

      {!data && !error ? (
        <LoadingState label="Loading queue" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Card className="min-w-0">
            <CardHeader
              title="Ready, unassigned tasks"
              description="Assigning sets the owner and keeps the task queued. “Assign & start” claims a lease for the agent and starts the task immediately."
              action={<Badge tone="accent">{visibleTasks.length}</Badge>}
            />
            <CardBody className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Project filter" htmlFor="queue-project-filter">
                  <Select
                    id="queue-project-filter"
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                  >
                    <option value="">All projects</option>
                    {(data?.projects ?? []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Assignment filter" htmlFor="queue-assignment-filter">
                  <Select
                    id="queue-assignment-filter"
                    value={assignment}
                    onChange={(e) => setAssignment(e.target.value as QueueAssignmentFilter)}
                  >
                    <option value="unassigned">Unassigned only</option>
                    <option value="assigned">Assigned (still queued)</option>
                    <option value="all">All queued tasks</option>
                  </Select>
                </Field>
              </div>

              {visibleTasks.length === 0 ? (
                <EmptyState
                  title={assignment === "unassigned" ? "No unassigned ready tasks" : "No matching queued tasks"}
                  description="New unassigned queued work will appear here as soon as it is created."
                  action={
                    (projectId || assignment !== "unassigned") ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setProjectId("");
                          setAssignment("unassigned");
                        }}
                      >
                        Clear filters
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <ul className="divide-y divide-line/10 rounded-xl border border-line/10 bg-bg/20">
                  {visibleTasks.map((task) => {
                    const agentId = agentSelections[task.id] ?? "";
                    const busy = Boolean(busyTaskIds[task.id]);
                    const assignedName = task.assignee_agent_id
                      ? agentById.get(task.assignee_agent_id)?.name
                      : null;
                    return (
                      <li key={task.id} className="p-4 transition-colors hover:bg-raised/30">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <Link
                              href={`/tasks/${task.id}`}
                              className="group inline-flex items-center gap-1.5 font-medium text-ink hover:text-accent"
                            >
                              <span className="truncate">{task.title}</span>
                              <ArrowUpRight
                                className="h-3.5 w-3.5 shrink-0 text-faint group-hover:text-accent"
                                aria-hidden
                              />
                            </Link>
                            <p className="mt-1 text-xs text-muted">
                              {task.project_name ?? "Project"}
                              {assignedName ? ` · Assigned to ${assignedName}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge tone="amber">{formatAge(task.created_at, now)}</Badge>
                            <span className="text-xs text-faint">
                              {formatRelative(task.created_at, now)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <label htmlFor={`assign-agent-${task.id}`} className="sr-only">
                            Assign {task.title} to agent
                          </label>
                          <Select
                            id={`assign-agent-${task.id}`}
                            className="min-w-[10rem] flex-1 sm:max-w-[14rem]"
                            value={agentId}
                            onChange={(e) =>
                              setAgentSelections((prev) => ({
                                ...prev,
                                [task.id]: e.target.value,
                              }))
                            }
                          >
                            <option value="">Select agent…</option>
                            {enabledAgents.map((agent) => (
                              <option key={agent.id} value={agent.id}>
                                {agent.name}
                              </option>
                            ))}
                          </Select>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={!agentId || busy}
                            loading={busy}
                            onClick={() => void runAssign(task, "assign")}
                          >
                            Assign
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!agentId || busy}
                            onClick={() => void runAssign(task, "start")}
                            title="Claim a task lease for this agent and set status to in progress"
                          >
                            <Zap className="h-3.5 w-3.5" aria-hidden />
                            Assign &amp; start
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="text-xs text-faint">
                Signed in as {user?.name || user?.email || "operator"}. All assignments and claims are
                recorded in the audit log.
              </p>
            </CardBody>
          </Card>

          <Card className="min-w-0">
            <CardHeader
              title="Agent workloads"
              description="Queued, active and leased work per agent across your fleet."
              action={
                <Link
                  href="/workers"
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Open full roster →
                </Link>
              }
            />
            <CardBody>
              {workloads.length === 0 ? (
                <EmptyState
                  title="No agents connected yet"
                  description="Connect an agent to see live workload distribution and availability."
                  action={
                    <Link
                      href="/connect"
                      className="inline-flex h-8 items-center rounded-lg border border-line/25 bg-raised/60 px-3 text-xs font-medium text-ink hover:bg-raised"
                    >
                      Connect an agent
                    </Link>
                  }
                />
              ) : (
                <div className="overflow-x-auto rounded-xl border border-line/10">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-raised/40 text-[11px] uppercase tracking-wide text-faint">
                      <tr>
                        <th className="px-4 py-3 font-medium">Agent</th>
                        <th className="px-4 py-3 font-medium">Availability</th>
                        <th className="px-4 py-3 font-medium text-right">Queued</th>
                        <th className="px-4 py-3 font-medium text-right">In prog.</th>
                        <th className="px-4 py-3 font-medium text-right">Leases</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/10">
                      {workloads.map((w) => {
                        const av = data?.availabilityByAgent[w.agent_id];
                        return (
                          <tr key={w.agent_id} className="bg-bg/20 hover:bg-raised/30">
                            <td className="px-4 py-3">
                              <Link
                                href={`/agents/${w.agent_id}`}
                                className="font-medium text-ink hover:text-accent"
                              >
                                {w.agent_name}
                              </Link>
                              <p className="text-xs text-faint">{w.status.replace(/_/g, " ")}</p>
                            </td>
                            <td className="px-4 py-3">
                              <AvailabilityBadge
                                availability={av?.availability ?? "free"}
                              />
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-muted">
                              {w.queued_count}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums font-medium text-ink">
                              {w.in_progress_count}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-muted">
                              {w.leased_task_count}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}
    </div>
  );
}

export default function QueuePage() {
  return (
    <Suspense fallback={<LoadingState label="Loading queue" />}>
      <QueueInner />
    </Suspense>
  );
}
