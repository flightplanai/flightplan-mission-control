"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  GripVertical,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Zap,
} from "lucide-react";
import { ApiError, api, apiFetch } from "@/lib/api";
import { cx, errorMessage, initials } from "@/lib/format";
import {
  KANBAN_COLUMNS,
  UNASSIGNED_ASSIGNEE,
  adjacentColumnStatus,
  filterBoardTasks,
  groupTasksByStatus,
  priorityChipClasses,
  priorityLabel,
  relativeTimeLabel,
} from "@/lib/kanbanBoard";
import { canDeleteTask } from "@/lib/taskLifecycle";
import type { Agent, Project, Task } from "@/lib/types";
import {
  Alert,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
} from "@/components/ui";

const INITIAL_FORM = {
  project_id: "",
  title: "",
  description: "",
  assignee_agent_id: "",
  priority: "normal",
};

function labelForStatus(status: string): string {
  return KANBAN_COLUMNS.find((column) => column.status === status)?.label ?? status;
}

export default function BoardPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const tasksRef = useRef<Task[]>(tasks);
  tasksRef.current = tasks;

  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [viewMode, setViewMode] = useState<"board" | "list">("board");

  const [filterProject, setFilterProject] = useState("all");
  const [filterAssignee, setFilterAssignee] = useState("all");
  const [filterPriority, setFilterPriority] = useState("all");
  const [search, setSearch] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropStatus, setDropStatus] = useState<string | null>(null);
  const [movingIds, setMovingIds] = useState<string[]>([]);
  const inFlightRef = useRef<Set<string>>(new Set());

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [form, setForm] = useState(INITIAL_FORM);
  const [deleteTask, setDeleteTask] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [taskResult, projectResult, agentResult] = await Promise.all([
        api.tasks.list({ limit: 200 }),
        api.projects.list(),
        api.agents.list(),
      ]);
      setTasks(taskResult.items);
      setProjects(projectResult.items);
      setAgents(agentResult.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load the task board."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Read project filter from URL on mount (supporting legacy ?project= too) and
  // sync back via replaceState so CSR bailout / Suspense boundaries aren't needed.
  useEffect(() => {
    const syncFromLocation = () => {
      const params = new URLSearchParams(window.location.search);
      setFilterProject(params.get("project_id") ?? params.get("project") ?? "all");
    };
    syncFromLocation();
    window.addEventListener("popstate", syncFromLocation);
    return () => window.removeEventListener("popstate", syncFromLocation);
  }, []);

  const changeProjectFilter = (value: string) => {
    setFilterProject(value);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.delete("project");
    if (value === "all") {
      url.searchParams.delete("project_id");
    } else {
      url.searchParams.set("project_id", value);
    }
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  };

  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const agentById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
  const availableAgents = useMemo(
    () => agents.filter((agent) => agent.status !== "disabled" && agent.project_ids?.includes(form.project_id)),
    [agents, form.project_id],
  );

  const visible = useMemo(
    () =>
      filterBoardTasks(tasks, {
        projectId: filterProject,
        query: search,
        assigneeId: filterAssignee,
        priority: filterPriority,
      }),
    [tasks, filterProject, search, filterAssignee, filterPriority],
  );
  const grouped = useMemo(() => groupTasksByStatus(visible), [visible]);

  const moveTaskTo = useCallback(async (taskId: string, targetStatus: string) => {
    if (inFlightRef.current.has(taskId)) return;
    const targetLabel = labelForStatus(targetStatus);
    if (!KANBAN_COLUMNS.some((column) => column.status === targetStatus)) return;
    const currentTask = tasksRef.current.find((item) => item.id === taskId);
    if (!currentTask || currentTask.status === targetStatus) return;
    const previousStatus = currentTask.status;
    const taskTitle = currentTask.title;

    inFlightRef.current.add(taskId);
    setMovingIds(Array.from(inFlightRef.current));
    setError(null);
    setTasks((current) =>
      current.map((item) => (item.id === taskId ? { ...item, status: targetStatus } : item)),
    );
    setAnnouncement(`Moved "${taskTitle}" to ${targetLabel}.`);

    try {
      const updated = await api.tasks.update(taskId, { status: targetStatus });
      setTasks((current) =>
        current.map((item) =>
          item.id === taskId ? { ...item, ...updated, status: updated?.status ?? targetStatus } : item,
        ),
      );
    } catch (err) {
      setTasks((current) =>
        current.map((item) => (item.id === taskId ? { ...item, status: previousStatus } : item)),
      );
      setError(`Could not move "${taskTitle}" to ${targetLabel}. ${errorMessage(err, "Update failed.")}`);
      setAnnouncement(`Move failed; restored "${taskTitle}" to ${labelForStatus(previousStatus)}.`);
    } finally {
      inFlightRef.current.delete(taskId);
      setMovingIds(Array.from(inFlightRef.current));
    }
  }, []);

  const openCreate = () => {
    setForm({
      ...INITIAL_FORM,
      project_id: filterProject !== "all" ? filterProject : projects[0]?.id || "",
    });
    setCreateError(null);
    setCreateOpen(true);
  };

  const createTask = async (event: React.FormEvent) => {
    event.preventDefault();
    if (creating || !form.project_id || !form.title.trim()) return;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api.tasks.create({
        project_id: form.project_id,
        title: form.title.trim(),
        description: form.description.trim(),
        assignee_agent_id: form.assignee_agent_id || null,
        priority: form.priority,
        status: "queued",
      });
      setTasks((current) => [created, ...current]);
      setCreateOpen(false);
      setForm({ ...INITIAL_FORM, priority: "normal" });
      setAnnouncement(`Task "${created.title}" created in Queued.`);
    } catch (err) {
      setCreateError(errorMessage(err, "Could not create the task."));
    } finally {
      setCreating(false);
    }
  };

  const runAutoDispatch = async () => {
    if (dispatching) return;
    setDispatching(true);
    setDispatchError(null);
    try {
      const res = await apiFetch<{ assigned?: unknown[]; count?: number }>("/api/mc/dispatch/run", {
        method: "POST",
        body: {},
      });
      const count = typeof res?.count === "number" ? res.count : Array.isArray(res?.assigned) ? res.assigned.length : 0;
      setAnnouncement(`Auto-dispatch assigned ${res?.count ?? count} tasks`);
      const taskResult = await api.tasks.list({ limit: 200 });
      setTasks(taskResult.items);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setDispatchError(`Auto-dispatch is not permitted for your account. ${errorMessage(err, "")}`.trim());
      } else if (err instanceof ApiError && err.status === 409) {
        setDispatchError(errorMessage(err, "Auto-dispatch is unavailable right now (conflict). Try again shortly."));
      } else {
        setDispatchError(errorMessage(err, "Auto-dispatch failed."));
      }
    } finally {
      setDispatching(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTask || deleting) return;
    setDeleting(true);
    setError(null);
    const deletedId = deleteTask.id;
    try {
      await api.tasks.remove(deleteTask.id);
      setTasks((current) => current.filter((task) => task.id !== deletedId));
      setAnnouncement(`Task "${deleteTask.title}" deleted.`);
      setDeleteTask(null);
    } catch (err) {
      setError(errorMessage(err, "Could not delete the task."));
      setDeleteTask(null);
    } finally {
      setDeleting(false);
    }
  };

  const renderAssignee = (task: Task) => {
    const agent = task.assignee_agent_id ? agentById.get(task.assignee_agent_id) : undefined;
    if (!agent) {
      return (
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-faint">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-dashed border-line/30 text-[9px] font-semibold text-faint">
            ?
          </span>
          <span className="truncate">Unassigned</span>
        </span>
      );
    }
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted" title={agent.name}>
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-cyan-400/25 bg-cyan-400/10 text-[10px] font-semibold text-cyan-300">
          {initials(agent.name)}
        </span>
        <span className="truncate text-ink/90">{agent.name}</span>
      </span>
    );
  };

  if (loading) return <LoadingState label="Loading task board" />;

  return (
    <div data-testid="board-page" className="min-w-0 max-w-full">
      <div aria-live="polite" role="status" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      <PageHeader
        eyebrow="Work"
        title="Task board"
        description="Plan, drag, and track tasks across every project from queued to complete."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Board layout"
              className="flex items-center rounded-lg border border-line/25 bg-bg/50 p-0.5"
            >
              <button
                type="button"
                aria-pressed={viewMode === "board"}
                onClick={() => setViewMode("board")}
                className={cx(
                  "flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
                  viewMode === "board" ? "bg-cyan-400/15 text-cyan-200" : "text-muted hover:text-ink",
                )}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden />
                Board
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "list"}
                onClick={() => setViewMode("list")}
                className={cx(
                  "flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors",
                  viewMode === "list" ? "bg-cyan-400/15 text-cyan-200" : "text-muted hover:text-ink",
                )}
              >
                <List className="h-3.5 w-3.5" aria-hidden />
                List
              </button>
            </div>
            <Button
              variant="secondary"
              data-testid="board-auto-dispatch"
              onClick={() => void runAutoDispatch()}
              disabled={dispatching}
              aria-busy={dispatching}
              title="Automatically assign queued tasks to available workers"
            >
              <Zap className="h-4 w-4" aria-hidden />
              {dispatching ? "Dispatching…" : "Auto-dispatch"}
            </Button>
            <Button variant="secondary" onClick={() => void load()} disabled={refreshing}>
              <RefreshCw className={cx("h-4 w-4", refreshing && "animate-spin motion-reduce:animate-none")} aria-hidden />
              Refresh
            </Button>
            <Button
              onClick={openCreate}
              disabled={!projects.length}
              title={projects.length ? "Create a task" : "Create a project first"}
              className="bg-cyan-400 font-semibold text-slate-950 hover:bg-cyan-300"
            >
              <Plus className="h-4 w-4" aria-hidden />
              New task
            </Button>
          </div>
        }
      />

      {error && (
        <div className="mb-4" data-testid="board-error">
          <Alert tone="error">{error}</Alert>
        </div>
      )}
      {dispatchError && (
        <div className="mb-4" data-testid="board-dispatch-error">
          <Alert tone="error">{dispatchError}</Alert>
        </div>
      )}
      {!projects.length && (
        <div className="mb-4">
          <Alert tone="info">Create a project before adding a task.</Alert>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-line/15 bg-surface/60 px-4 py-3">
        <div className="relative min-w-[180px] flex-1">
          <label htmlFor="board-search" className="sr-only">
            Search tasks
          </label>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden />
          <input
            id="board-search"
            type="search"
            aria-label="Search tasks"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search title or description…"
            className="h-10 w-full rounded-lg border border-line/25 bg-bg/50 pl-9 pr-3 text-sm text-ink placeholder:text-faint outline-none focus:border-cyan-400/50 focus:ring-1 focus:ring-cyan-400/20"
          />
        </div>
        <div className="min-w-0">
          <label htmlFor="f-project" className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-faint">
            Project
          </label>
          <select
            id="f-project"
            value={filterProject}
            onChange={(event) => changeProjectFilter(event.target.value)}
            className="h-10 max-w-full rounded-lg border border-line/25 bg-bg/50 px-2.5 text-sm text-ink outline-none focus:border-cyan-400/50"
          >
            <option value="all">All projects</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="f-assignee" className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-faint">
            Assignee
          </label>
          <select
            id="f-assignee"
            value={filterAssignee}
            onChange={(event) => setFilterAssignee(event.target.value)}
            className="h-10 max-w-full rounded-lg border border-line/25 bg-bg/50 px-2.5 text-sm text-ink outline-none focus:border-cyan-400/50"
          >
            <option value="all">All agents</option>
            <option value={UNASSIGNED_ASSIGNEE}>Unassigned</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor="board-priority-filter" className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-faint">
            Priority
          </label>
          <select
            id="board-priority-filter"
            data-testid="board-priority-filter"
            aria-label="Filter by priority"
            value={filterPriority}
            onChange={(event) => setFilterPriority(event.target.value)}
            className="h-10 max-w-full rounded-lg border border-line/25 bg-bg/50 px-2.5 text-sm text-ink outline-none focus:border-cyan-400/50"
          >
            <option value="all">All priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
        </div>
        <p className="w-full text-xs text-faint sm:w-auto sm:flex-1 sm:text-right">
          {visible.length} of {tasks.length} tasks
        </p>
      </div>

      {viewMode === "board" ? (
        <div data-testid="board-kanban" className="w-full max-w-full overflow-x-auto pb-3">
          <div className="flex min-w-full w-max items-start gap-3">
            {KANBAN_COLUMNS.map((column) => {
              const columnTasks = grouped[column.status] ?? [];
              const isDropTarget = dropStatus === column.status && draggedId !== null;
              return (
                <section
                  key={column.status}
                  data-testid={`board-column-${column.status}`}
                  data-status={column.status}
                  aria-label={`${column.label} column`}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    if (dropStatus !== column.status) setDropStatus(column.status);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setDropStatus((current) => (current === column.status ? null : current));
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const droppedId = event.dataTransfer.getData("text/plain") || draggedId;
                    setDropStatus(null);
                    setDraggedId(null);
                    if (droppedId) void moveTaskTo(droppedId, column.status);
                  }}
                  className={cx(
                    "flex min-w-[260px] w-[272px] shrink-0 flex-col rounded-xl border border-line/15 border-t-2 bg-surface/50 transition-colors",
                    column.topBorder,
                    isDropTarget && cx("ring-2", column.dropClass),
                  )}
                >
                  <header className="flex items-center justify-between gap-2 px-3 py-3">
                    <div className="flex items-center gap-2">
                      <span className={cx("h-2.5 w-2.5 rounded-full", column.barClass)} aria-hidden />
                      <h2 className="text-sm font-semibold text-ink">{column.label}</h2>
                    </div>
                    <span
                      data-testid={`board-column-count-${column.status}`}
                      className={cx(
                        "rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums",
                        column.badgeClass,
                      )}
                    >
                      {columnTasks.length}
                    </span>
                  </header>

                  <div className="flex min-h-[180px] flex-col gap-2.5 px-2.5 pb-3">
                    {columnTasks.length === 0 ? (
                      <div
                        className={cx(
                          "rounded-lg border border-dashed px-3 py-6 text-center text-xs text-faint",
                          isDropTarget ? "border-cyan-400/40 text-cyan-200" : "border-line/20",
                        )}
                      >
                        {isDropTarget ? `Drop to move to ${column.label}` : "Drop tasks here"}
                      </div>
                    ) : (
                      columnTasks.map((task) => {
                        const prevStatus = adjacentColumnStatus(task.status, -1);
                        const nextStatus = adjacentColumnStatus(task.status, 1);
                        const prevLabel = prevStatus ? labelForStatus(prevStatus) : labelForStatus("queued");
                        const nextLabel = nextStatus ? labelForStatus(nextStatus) : labelForStatus("cancelled");
                        const isMoving = movingIds.includes(task.id);
                        const project = projectById.get(task.project_id);
                        return (
                          <article
                            key={task.id}
                            data-testid={`board-card-${task.id}`}
                            draggable
                            onDragStart={(event) => {
                              event.dataTransfer.setData("text/plain", task.id);
                              event.dataTransfer.effectAllowed = "move";
                              setDraggedId(task.id);
                            }}
                            onDragEnd={() => {
                              setDraggedId(null);
                              setDropStatus(null);
                            }}
                            className={cx(
                              "group rounded-lg border border-line/15 border-l-2 bg-bg/70 p-3 shadow-sm transition-opacity",
                              column.accent,
                              isMoving && "opacity-60",
                              draggedId === task.id && "opacity-40",
                            )}
                          >
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded border border-line/15 bg-raised/50 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                                  {task.id.slice(0, 8)}
                                </span>
                                <span
                                  data-testid={`board-priority-${task.id}`}
                                  className={cx(
                                    "rounded-full border px-1.5 py-0.5 text-[10px] font-semibold",
                                    priorityChipClasses(task.priority),
                                  )}
                                >
                                  {priorityLabel(task.priority)}
                                </span>
                                {task.status === "review" && (
                                  <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                    Needs review
                                  </span>
                                )}
                              </div>
                              <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-faint" aria-hidden />
                            </div>
                            <Link
                              href={`/tasks/${task.id}`}
                              prefetch={false}
                              className="block text-sm font-bold leading-snug text-ink transition-colors hover:text-cyan-300"
                            >
                              {task.title}
                            </Link>
                            {task.description ? (
                              <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted">{task.description}</p>
                            ) : null}
                            <div className="mt-2.5 flex flex-wrap items-center gap-2">
                              <Link
                                href={`/projects/${task.project_id}`}
                                prefetch={false}
                                title={project?.name ?? "Open project"}
                                className="max-w-full truncate rounded-md border border-sky-400/20 bg-sky-400/[0.07] px-1.5 py-0.5 text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-400/15"
                              >
                                {project?.name ?? "Project"}
                              </Link>
                              {task.status === "review" && (
                                <Link
                                  href="/reviews"
                                  prefetch={false}
                                  className="rounded-md border border-sky-400/25 bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-medium text-sky-300 transition-colors hover:bg-sky-500/20"
                                >
                                  Review
                                </Link>
                              )}
                              <span className="ml-auto text-[11px] text-faint" title={task.updated_at ?? task.created_at}>
                                {relativeTimeLabel(task.updated_at || task.created_at)}
                              </span>
                            </div>
                            <div className="mt-2.5 border-t border-line/10 pt-2">{renderAssignee(task)}</div>
                            <div className="mt-2 flex items-center justify-between gap-1 border-t border-line/10 pt-1.5">
                              <div className="flex items-center gap-1">
                                <span className="mr-1 text-[11px] font-medium text-muted">Move</span>
                                <button
                                  type="button"
                                  data-testid={"board-move-left-" + task.id}
                                  aria-label={`Move ${task.title} to ${prevLabel}`}
                                  title={prevStatus ? `Move to ${prevLabel}` : "Already first column"}
                                  disabled={!prevStatus || isMoving}
                                  onClick={() => {
                                    if (prevStatus) void moveTaskTo(task.id, prevStatus);
                                  }}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-30"
                                >
                                  <ChevronLeft className="h-4 w-4" aria-hidden />
                                </button>
                                <button
                                  type="button"
                                  data-testid={"board-move-right-" + task.id}
                                  aria-label={`Move ${task.title} to ${nextLabel}`}
                                  title={nextStatus ? `Move to ${nextLabel}` : "Already last column"}
                                  disabled={!nextStatus || isMoving}
                                  onClick={() => {
                                    if (nextStatus) void moveTaskTo(task.id, nextStatus);
                                  }}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-30"
                                >
                                  <ChevronRight className="h-4 w-4" aria-hidden />
                                </button>
                              </div>
                              {canDeleteTask(task.status) && (
                                <button
                                  type="button"
                                  aria-label={`Delete ${task.title}`}
                                  title={`Delete ${task.title}`}
                                  onClick={() => setDeleteTask(task)}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-faint transition-colors hover:bg-rose-500/10 hover:text-rose-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
                                >
                                  <Trash2 className="h-4 w-4" aria-hidden />
                                </button>
                              )}
                            </div>
                          </article>
                        );
                      })
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-line/15 bg-surface/60">
          {visible.length === 0 ? (
            <div className="p-6">
              <EmptyState title="No tasks match" description="Create a task or adjust the filters to see other work." />
            </div>
          ) : (
            <ul className="divide-y divide-line/10">
              {visible.map((task) => {
                const project = projectById.get(task.project_id);
                const prevStatus = adjacentColumnStatus(task.status, -1);
                const nextStatus = adjacentColumnStatus(task.status, 1);
                const isMoving = movingIds.includes(task.id);
                return (
                  <li key={task.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <Link href={`/tasks/${task.id}`} prefetch={false} className="font-semibold text-ink hover:text-cyan-300">
                        {task.title}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-faint">
                        <Link href={`/projects/${task.project_id}`} prefetch={false} className="text-sky-300 hover:underline">
                          {project?.name ?? "Project"}
                        </Link>
                        <span>{relativeTimeLabel(task.updated_at || task.created_at)}</span>
                      </div>
                    </div>
                    <span className={cx("rounded-full border px-1.5 py-0.5 text-[10px] font-semibold", priorityChipClasses(task.priority))}>
                      {priorityLabel(task.priority)}
                    </span>
                    {task.status === "review" && (
                      <Link href="/reviews" prefetch={false} className="text-xs font-medium text-sky-300 hover:underline">
                        Review
                      </Link>
                    )}
                    <StatusBadge status={task.status} />
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Move ${task.title} to ${prevStatus ? labelForStatus(prevStatus) : "start"}`}
                        disabled={!prevStatus || isMoving}
                        onClick={() => prevStatus && void moveTaskTo(task.id, prevStatus)}
                        className="flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink disabled:opacity-30"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${task.title} to ${nextStatus ? labelForStatus(nextStatus) : "end"}`}
                        disabled={!nextStatus || isMoving}
                        onClick={() => nextStatus && void moveTaskTo(task.id, nextStatus)}
                        className="flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink disabled:opacity-30"
                      >
                        <ChevronRight className="h-4 w-4" aria-hidden />
                      </button>
                      {canDeleteTask(task.status) && (
                        <button
                          type="button"
                          aria-label={`Delete ${task.title}`}
                          onClick={() => setDeleteTask(task)}
                          className="flex h-11 w-11 items-center justify-center rounded-lg text-faint hover:bg-rose-500/10 hover:text-rose-300"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create task"
        description="Add a queued task to a project and optionally assign a worker. Cancel open tasks before deleting them."
        busy={creating}
        testId="create-task-dialog"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="create-task-form"
              loading={creating}
              disabled={!form.project_id || !form.title.trim()}
              data-testid="submit-create-task"
            >
              <Plus className="h-4 w-4" aria-hidden />
              Create task
            </Button>
          </>
        }
      >
        <form id="create-task-form" className="space-y-4" onSubmit={createTask}>
          {createError && <Alert tone="error">{createError}</Alert>}
          <Field label="Project" htmlFor="new-task-project" required>
            <Select
              id="new-task-project"
              value={form.project_id}
              onChange={(event) =>
                setForm((current) => ({ ...current, project_id: event.target.value, assignee_agent_id: "" }))
              }
              required
            >
              <option value="" disabled>
                Select a project
              </option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Task title" htmlFor="new-task-title" required>
            <Input
              id="new-task-title"
              value={form.title}
              onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
              maxLength={300}
              required
              placeholder="What needs to be accomplished?"
            />
          </Field>
          <Field label="Description" htmlFor="new-task-description" optional>
            <Textarea
              id="new-task-description"
              value={form.description}
              onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
              maxLength={4000}
              placeholder="Context, constraints and expected result…"
            />
          </Field>
          <Field label="Assignee" htmlFor="new-task-assignee" optional hint="Only agents joined to the selected project are listed.">
            <Select
              id="new-task-assignee"
              value={form.assignee_agent_id}
              onChange={(event) => setForm((current) => ({ ...current, assignee_agent_id: event.target.value }))}
            >
              <option value="">Unassigned</option>
              {availableAgents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                  {agent.role ? ` · ${agent.role}` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="new-task-priority">
            <Select
              id="new-task-priority"
              value={form.priority}
              onChange={(event) => setForm((current) => ({ ...current, priority: event.target.value }))}
            >
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </Select>
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteTask !== null}
        onClose={() => setDeleteTask(null)}
        onConfirm={() => void confirmDelete()}
        title="Delete task?"
        description={
          <>
            This permanently deletes <strong className="text-ink">{deleteTask?.title}</strong> and its task messages. This
            action cannot be undone.
          </>
        }
        confirmLabel="Delete task"
        loading={deleting}
        testId="delete-task-dialog"
        confirmTestId="confirm-delete-task"
      />
    </div>
  );
}
