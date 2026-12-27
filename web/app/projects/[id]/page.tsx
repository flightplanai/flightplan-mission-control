"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  ListChecks,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import {
  errorMessage,
  formatDateTime,
  formatRelative,
  shortId,
  titleCase,
} from "@/lib/format";
import { TASK_STATUSES, type Agent, type Message, type Project, type Task } from "@/lib/types";
import { canDeleteTask } from "@/lib/taskLifecycle";
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LiveRegion,
  MetaItem,
  Modal,
  PageHeader,
  Select,
  SkeletonBlock,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { ChatPanel } from "@/components/ChatPanel";
import { ProjectModal } from "@/components/ProjectModal";

export default function ProjectDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const rawId = params?.id;
  const projectId = Array.isArray(rawId) ? rawId[0] : (rawId ?? "");

  const [project, setProject] = useState<Project | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const [statusFilter, setStatusFilter] = useState("all");
  const [taskQuery, setTaskQuery] = useState("");

  const [editProjectOpen, setEditProjectOpen] = useState(false);
  const [deleteProjectOpen, setDeleteProjectOpen] = useState(false);
  const [deleteProjectBusy, setDeleteProjectBusy] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newAssignee, setNewAssignee] = useState("");
  const [newStatus, setNewStatus] = useState("queued");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [taskMessages, setTaskMessages] = useState<Message[] | null>(null);
  const [taskMessagesError, setTaskMessagesError] = useState<string | null>(null);
  const [taskMessagesLoading, setTaskMessagesLoading] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editResult, setEditResult] = useState("");
  const [editStatus, setEditStatus] = useState("queued");
  const [editAssignee, setEditAssignee] = useState("");
  const [savingTask, setSavingTask] = useState(false);
  const [taskEditError, setTaskEditError] = useState<string | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);
  const [confirmDeleteTask, setConfirmDeleteTask] = useState(false);
  const [updatingIds, setUpdatingIds] = useState<Set<string>>(new Set());

  const activeTask = useMemo(
    () => (activeTaskId ? tasks.find((t) => t.id === activeTaskId) ?? null : null),
    [tasks, activeTaskId],
  );

  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const agentNames = useMemo(() => new Map(agents.map((a) => [a.id, a.name])), [agents]);

  const loadAll = useCallback(
    async (initial = false) => {
      if (!projectId) return;
      if (initial) setLoading(true);
      else setRefreshing(true);
      setPageError(null);
      try {
        const [proj, agentResult, taskResult, messageResult] = await Promise.all([
          api.projects.get(projectId),
          api.agents.list().catch(() => ({ items: [] as Agent[], total: 0 })),
          api.tasks.list({ project_id: projectId }),
          api.messages.list({ project_id: projectId }),
        ]);
        setProject(proj);
        setAgents(agentResult.items);
        setTasks(taskResult.items);
        // Project chat shows project-level messages; task comments live in the task drawer.
        setMessages(messageResult.items.filter((m) => !m.task_id));
        setNotFound(false);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else if (initial) {
          setPageError(errorMessage(err, "Could not load this project."));
        } else {
          setError(errorMessage(err, "Could not refresh the project."));
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(tick);
  }, []);

  const refreshMessages = useCallback(async () => {
    if (!projectId) return;
    try {
      const result = await api.messages.list({ project_id: projectId });
      setMessages(result.items.filter((m) => !m.task_id));
    } catch {
      // Polling failure keeps the current transcript; manual refresh surfaces errors.
    }
  }, [projectId]);

  // Poll project chat as the fallback when SSE is unavailable.
  useEffect(() => {
    if (!project || activeTaskId) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshMessages();
    }, 5000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshMessages();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [project, refreshMessages, activeTaskId]);

  /* ----------------------------- task create ----------------------------- */

  const openCreate = () => {
    setNewTitle("");
    setNewDescription("");
    setNewAssignee("");
    setNewStatus("queued");
    setCreateError(null);
    setCreateOpen(true);
  };

  const submitCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (creating) return;
    const title = newTitle.trim();
    if (!title) {
      setCreateError("A task title is required.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api.tasks.create({
        project_id: projectId,
        title,
        description: newDescription.trim() || undefined,
        assignee_agent_id: newAssignee || undefined,
        status: newStatus,
      });
      setTasks((prev) => [created, ...prev]);
      setCreateOpen(false);
      setStatus(`Task “${created.title}” created.`);
    } catch (err) {
      setCreateError(errorMessage(err, "Could not create the task."));
    } finally {
      setCreating(false);
    }
  };

  /* --------------------------- inline task update -------------------------- */

  const applyTaskUpdate = useCallback(
    async (taskId: string, patch: { status?: string; assignee_agent_id?: string | null }) => {
    const previous = tasks.find((t) => t.id === taskId);
    if (!previous) return;
    setError(null);
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t)));
    setUpdatingIds((prev) => new Set(prev).add(taskId));
    try {
      const updated = await api.tasks.update(taskId, patch);
      if (updated && typeof updated === "object" && "id" in updated) {
        setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...updated } : t)));
      }
      setStatus("Task updated.");
    } catch (err) {
      setTasks((prev) => prev.map((t) => (t.id === taskId ? previous : t)));
      setError(errorMessage(err, "Could not update the task."));
    } finally {
      setUpdatingIds((prev) => {
        const next = new Set(prev);
        next.delete(taskId);
        return next;
      });
    }
    },
    [tasks],
  );

  /* ------------------------------ task drawer ------------------------------ */

  const openTask = (task: Task) => {
    setActiveTaskId(task.id);
    setEditTitle(task.title);
    setEditDescription(task.description ?? "");
    setEditResult(task.result ?? "");
    setEditStatus(String(task.status));
    setEditAssignee(task.assignee_agent_id ?? "");
    setTaskEditError(null);
    setConfirmDeleteTask(false);
    setDeletingTask(false);
  };

  const closeTask = () => {
    if (savingTask || deletingTask) return;
    setActiveTaskId(null);
    setTaskMessages(null);
    setTaskMessagesError(null);
    setConfirmDeleteTask(false);
  };

  const taskIdRef = useRef<string | null>(null);
  taskIdRef.current = activeTaskId;

  const loadTaskMessages = useCallback(async (taskId: string, showLoading = false) => {
    if (showLoading) setTaskMessagesLoading(true);
    try {
      const result = await api.tasks.messages.list(taskId);
      if (taskIdRef.current !== taskId) return;
      setTaskMessages(result.items);
      setTaskMessagesError(null);
    } catch (err) {
      if (taskIdRef.current !== taskId) return;
      setTaskMessagesError(errorMessage(err, "Could not load task messages."));
      setTaskMessages((prev) => prev ?? []);
    } finally {
      if (taskIdRef.current === taskId) setTaskMessagesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!activeTaskId) return;
    setTaskMessages(null);
    setTaskMessagesError(null);
    void loadTaskMessages(activeTaskId, true);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadTaskMessages(activeTaskId);
    }, 5000);
    return () => window.clearInterval(id);
  }, [activeTaskId, loadTaskMessages]);

  const sendTaskMessage = async (body: string) => {
    if (!activeTaskId) return;
    await api.tasks.messages.create(activeTaskId, body);
    await loadTaskMessages(activeTaskId);
  };

  const sendProjectMessage = async (body: string) => {
    await api.messages.create({ project_id: projectId, body });
    const result = await api.messages.list({ project_id: projectId });
    setMessages(result.items.filter((m) => !m.task_id));
  };

  const saveTask = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeTask || savingTask) return;
    const title = editTitle.trim();
    if (!title) {
      setTaskEditError("A task title is required.");
      return;
    }
    setSavingTask(true);
    setTaskEditError(null);
    try {
      const updated = await api.tasks.update(activeTask.id, {
        title,
        description: editDescription.trim(),
        result: editResult.trim() || null,
        status: editStatus,
        assignee_agent_id: editAssignee || null,
      });
      setTasks((prev) =>
        prev.map((t) =>
          t.id === activeTask.id
            ? {
                ...t,
                ...(updated && typeof updated === "object" && "id" in updated ? updated : {}),
                title,
                description: editDescription.trim(),
                result: editResult.trim() || null,
                status: editStatus,
                assignee_agent_id: editAssignee || null,
              }
            : t,
        ),
      );
      setStatus("Task updated.");
    } catch (err) {
      setTaskEditError(errorMessage(err, "Could not save the task."));
    } finally {
      setSavingTask(false);
    }
  };

  const deleteActiveTask = async () => {
    if (!activeTask || deletingTask || !canDeleteTask(activeTask.status)) return;
    setDeletingTask(true);
    setTaskEditError(null);
    try {
      await api.tasks.remove(activeTask.id);
      const removedTitle = activeTask.title;
      setTasks((prev) => prev.filter((t) => t.id !== activeTask.id));
      setActiveTaskId(null);
      setTaskMessages(null);
      setStatus(`Task “${removedTitle}” deleted.`);
    } catch (err) {
      setTaskEditError(errorMessage(err, "Could not delete the task."));
    } finally {
      setDeletingTask(false);
      setConfirmDeleteTask(false);
    }
  };

  /* ----------------------------- project actions ---------------------------- */

  const confirmDeleteProject = async () => {
    if (!project || deleteProjectBusy) return;
    setDeleteProjectBusy(true);
    try {
      await api.projects.remove(project.id);
      router.push("/projects");
    } catch (err) {
      setError(errorMessage(err, "Could not delete the project."));
      setDeleteProjectOpen(false);
    } finally {
      setDeleteProjectBusy(false);
    }
  };

  const onProjectSaved = async (saved: Project) => {
    setProject((prev) => ({ ...(prev ?? saved), ...saved }));
    setStatus("Project updated.");
    await loadAll(false);
  };

  /* -------------------------------- filtering ------------------------------- */

  const statusOptions = useMemo(
    () => Array.from(new Set([...TASK_STATUSES, ...tasks.map((t) => String(t.status))])),
    [tasks],
  );

  const filteredTasks = useMemo(() => {
    const q = taskQuery.trim().toLowerCase();
    return tasks.filter((task) => {
      if (statusFilter !== "all" && String(task.status) !== statusFilter) return false;
      if (!q) return true;
      return (
        task.title.toLowerCase().includes(q) ||
        (task.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [tasks, statusFilter, taskQuery]);

  const taskCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const task of tasks) {
      const key = String(task.status);
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }, [tasks]);

  /* --------------------------------- render --------------------------------- */

  if (loading) {
    return (
      <div data-testid="project-detail-loading">
        <SkeletonBlock className="mb-4 h-4 w-32" />
        <SkeletonBlock className="mb-2 h-8 w-72" />
        <SkeletonBlock className="mb-8 h-4 w-full max-w-xl" />
        <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
          <SkeletonBlock className="h-96" />
          <SkeletonBlock className="h-96" />
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div data-testid="project-not-found">
        <EmptyState
          title="Project not found"
          description="This project may have been deleted, or the link is wrong."
          action={
            <Link href="/projects" className="mc-link inline-flex items-center gap-1.5 text-sm">
              <ArrowLeft className="h-4 w-4" aria-hidden />
              Back to projects
            </Link>
          }
          className="py-16"
        />
      </div>
    );
  }

  if (pageError || !project) {
    return (
      <div>
        <ErrorState
          message={pageError ?? "Could not load this project."}
          onRetry={() => void loadAll(true)}
        />
        <Link href="/projects" className="mc-link mt-4 inline-flex items-center gap-1.5 text-sm">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to projects
        </Link>
      </div>
    );
  }

  const assignedAgents = (project.agent_ids ?? [])
    .map((id) => agentById.get(id))
    .filter((a): a is Agent => Boolean(a));

  return (
    <div data-testid="project-detail">
      <LiveRegion message={status} />

      <div className="mb-4">
        <Link
          href="/projects"
          className="inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          All projects
        </Link>
      </div>

      <PageHeader
        eyebrow="Project"
        title={project.name}
        description={project.description?.trim() || "No description for this project yet."}
        actions={
          <>
            <Link
              href={`/projects/${project.id}/models`}
              className="inline-flex items-center justify-center rounded-md border border-line/20 bg-raised/60 px-3 py-2 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent"
            >
              Model policy
            </Link>
            <Button
              variant="secondary"
              onClick={() => void loadAll(false)}
              disabled={refreshing}
              aria-label="Refresh project"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden
              />
              Refresh
            </Button>
            <Button
              variant="secondary"
              onClick={() => setEditProjectOpen(true)}
              data-testid="project-edit-button"
            >
              <Pencil className="h-4 w-4" aria-hidden />
              Edit
            </Button>
            <Button
              variant="danger"
              onClick={() => setDeleteProjectOpen(true)}
              data-testid="project-delete-button"
            >
              <Trash2 className="h-4 w-4" aria-hidden />
              Delete
            </Button>
            <Button onClick={openCreate} data-testid="new-task-button">
              <Plus className="h-4 w-4" aria-hidden />
              New task
            </Button>
          </>
        }
      />

      {error && (
        <Alert tone="error" className="mb-4" data-testid="project-error">
          {error}
        </Alert>
      )}

      <div className="mb-6 flex flex-wrap items-center gap-2.5">
        <h2 className="sr-only">Project details</h2>
        <StatusBadge status={project.status} />
        {project.slug && (
          <span className="rounded-full border border-line/15 bg-raised/50 px-2.5 py-0.5 font-mono text-[11px] text-muted">
            {project.slug}
          </span>
        )}
        <span className="text-xs text-faint">
          Created {formatDateTime(project.created_at)}
          {project.updated_at ? ` · Updated ${formatRelative(project.updated_at, now)}` : ""}
        </span>
        <span className="hidden text-xs text-faint sm:inline">·</span>
        <span className="text-xs text-faint">
          {assignedAgents.length === 0
            ? "No agents assigned"
            : `${assignedAgents.length} agent${assignedAgents.length === 1 ? "" : "s"}: ${assignedAgents.map((a) => a.name).join(", ")}`}
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
        {/* Tasks */}
        <Card className="min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/10 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-ink">
                Tasks <span className="ml-1 font-mono text-xs font-normal text-faint">{tasks.length}</span>
              </h2>
              <p className="mt-0.5 text-xs text-faint">
                Change status or assignee inline; open a task to read details and chat.
              </p>
            </div>
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" aria-hidden />
              New task
            </Button>
          </div>

          <div className="flex flex-wrap gap-1.5 border-b border-line/10 px-5 py-3" role="group" aria-label="Filter tasks by status">
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              aria-pressed={statusFilter === "all"}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                statusFilter === "all"
                  ? "border-accent/30 bg-accent/10 text-accent"
                  : "border-line/15 bg-raised/40 text-muted hover:text-ink"
              }`}
            >
              All {tasks.length}
            </button>
            {statusOptions
              .filter((s) => (taskCounts[s] ?? 0) > 0 || (TASK_STATUSES as string[]).includes(s))
              .map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  aria-pressed={statusFilter === s}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium capitalize transition-colors ${
                    statusFilter === s
                      ? "border-accent/30 bg-accent/10 text-accent"
                      : "border-line/15 bg-raised/40 text-muted hover:text-ink"
                  }`}
                >
                  {titleCase(s)} {taskCounts[s] ?? 0}
                </button>
              ))}
          </div>

          {tasks.length === 0 ? (
            <div className="p-5">
              <EmptyState
                icon={<ListChecks className="h-5 w-5" aria-hidden />}
                title="No tasks yet"
                description="Create the first task. You can assign it to an agent now or leave it queued for triage."
                action={
                  <Button size="sm" onClick={openCreate}>
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    New task
                  </Button>
                }
              />
            </div>
          ) : filteredTasks.length === 0 ? (
            <div className="p-5">
              <EmptyState
                icon={<Search className="h-5 w-5" aria-hidden />}
                title="No tasks match the current filters"
                description="Adjust the status filter or clear the search."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setStatusFilter("all");
                      setTaskQuery("");
                    }}
                  >
                    Clear filters
                  </Button>
                }
                className="py-9"
              />
            </div>
          ) : (
            <>
              <div className="border-b border-line/10 px-5 py-3 xl:hidden">
                <Input
                  type="search"
                  value={taskQuery}
                  onChange={(event) => setTaskQuery(event.target.value)}
                  placeholder="Search tasks"
                  aria-label="Search tasks"
                />
              </div>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto xl:block">
                <table className="w-full min-w-[560px] text-left text-sm" data-testid="task-list">
                  <thead>
                    <tr className="border-b border-line/10 text-[11px] uppercase tracking-[0.12em] text-faint">
                      <th scope="col" className="px-5 py-2.5 font-medium">Task</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Assignee</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/10">
                    {filteredTasks.map((task) => (
                      <tr
                        key={task.id}
                        data-testid={`task-row-${task.id}`}
                        className="align-top transition-colors hover:bg-raised/25"
                      >
                        <td className="max-w-[260px] px-5 py-3">
                          <button
                            type="button"
                            onClick={() => openTask(task)}
                            data-testid={`task-open-${task.id}`}
                            className="block max-w-full truncate rounded text-left font-medium text-ink hover:text-accent"
                            title={task.title}
                          >
                            {task.title}
                          </button>
                          <p className="mt-0.5 line-clamp-1 text-xs text-faint">
                            {task.description?.trim() || "No description"} · {shortId(task.id, 6)}
                          </p>
                        </td>
                        <td className="w-[150px] px-3 py-3">
                          <label htmlFor={`task-status-${task.id}`} className="sr-only">
                            Status for {task.title}
                          </label>
                          <Select
                            id={`task-status-${task.id}`}
                            data-testid={`task-status-select-${task.id}`}
                            value={String(task.status)}
                            disabled={updatingIds.has(task.id)}
                            onChange={(event) => void applyTaskUpdate(task.id, { status: event.target.value })}
                            wrapperClassName="min-w-[130px]"
                            className="h-8 pl-2.5 pr-8 text-xs capitalize"
                          >
                            {statusOptions.map((s) => (
                              <option key={s} value={s}>
                                {titleCase(s)}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="w-[170px] px-3 py-3">
                          <label htmlFor={`task-assignee-${task.id}`} className="sr-only">
                            Assignee for {task.title}
                          </label>
                          <Select
                            id={`task-assignee-${task.id}`}
                            data-testid={`task-assignee-select-${task.id}`}
                            value={task.assignee_agent_id ?? ""}
                            disabled={updatingIds.has(task.id)}
                            onChange={(event) =>
                              void applyTaskUpdate(task.id, { assignee_agent_id: event.target.value || null })
                            }
                            wrapperClassName="min-w-[140px]"
                            className="h-8 pl-2.5 pr-8 text-xs"
                          >
                            <option value="">Unassigned</option>
                            {agents.map((agent) => (
                              <option key={agent.id} value={agent.id}>
                                {agent.name}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => openTask(task)}
                              aria-label={`Open task ${task.title}`}
                              title="Open task & chat"
                              data-testid={`task-chat-${task.id}`}
                            >
                              <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => openTask(task)}
                              aria-label={`View details for ${task.title}`}
                              title="View details"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Compact cards below xl */}
              <ul className="divide-y divide-line/10 xl:hidden" data-testid="task-list-mobile">
                {filteredTasks.map((task) => (
                  <li key={task.id} data-testid={`task-card-${task.id}`} className="space-y-3 px-4 py-4 sm:px-5">
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => openTask(task)}
                        className="min-w-0 break-words rounded text-left text-sm font-medium text-ink hover:text-accent"
                      >
                        {task.title}
                      </button>
                      <StatusBadge status={String(task.status)} />
                    </div>
                    {task.description?.trim() && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-muted">{task.description}</p>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor={`m-task-status-${task.id}`} className="mc-label mb-1 block">
                          Status
                        </label>
                        <Select
                          id={`m-task-status-${task.id}`}
                          value={String(task.status)}
                          disabled={updatingIds.has(task.id)}
                          onChange={(event) => void applyTaskUpdate(task.id, { status: event.target.value })}
                          className="h-9 text-xs capitalize"
                        >
                          {statusOptions.map((s) => (
                            <option key={s} value={s}>
                              {titleCase(s)}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <label htmlFor={`m-task-assignee-${task.id}`} className="mc-label mb-1 block">
                          Assignee
                        </label>
                        <Select
                          id={`m-task-assignee-${task.id}`}
                          value={task.assignee_agent_id ?? ""}
                          disabled={updatingIds.has(task.id)}
                          onChange={(event) =>
                            void applyTaskUpdate(task.id, { assignee_agent_id: event.target.value || null })
                          }
                          className="h-9 text-xs"
                        >
                          <option value="">Unassigned</option>
                          {agents.map((agent) => (
                            <option key={agent.id} value={agent.id}>
                              {agent.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => openTask(task)}>
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                      Details &amp; chat
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="hidden border-t border-line/10 px-5 py-3 xl:block">
            <label htmlFor="task-search-desktop" className="sr-only">
              Search tasks
            </label>
            <Input
              id="task-search-desktop"
              type="search"
              value={taskQuery}
              onChange={(event) => setTaskQuery(event.target.value)}
              placeholder="Search tasks in this project"
              className="h-9 max-w-xs text-xs"
            />
          </div>
        </Card>

        {/* Project chat */}
        <Card className="flex min-w-0 flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-line/10 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-ink">Project chat</h2>
              <p className="mt-0.5 text-xs text-faint">Shared channel with every agent on this project.</p>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => void refreshMessages()}
              aria-label="Refresh project chat"
              title="Refresh messages"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            </Button>
          </div>
          <div className="px-4 py-4 sm:px-5">
            <ChatPanel
              testIdPrefix="project-chat"
              messages={messages}
              onSend={sendProjectMessage}
              placeholder="Message the project…"
              emptyTitle="No project messages yet"
              emptyDescription="Say hello, post context or ask an agent for a status update."
              agentNames={agentNames}
              listClassName="max-h-[380px] min-h-[300px]"
              note="Messages refresh every 5 seconds while this tab is visible."
            />
          </div>
        </Card>
      </div>

      {/* Create task modal */}
      <Modal
        open={createOpen}
        onClose={() => (creating ? undefined : setCreateOpen(false))}
        title="New task"
        description={`Add a task to “${project.name}”. Tasks start queued unless you say otherwise.`}
        busy={creating}
        testId="task-create-modal"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button type="submit" form="create-task-form" loading={creating} data-testid="task-submit">
              Create task
            </Button>
          </>
        }
      >
        <form id="create-task-form" onSubmit={submitCreate} className="space-y-4" data-testid="task-form">
          {createError && <Alert tone="error">{createError}</Alert>}
          <Field label="Title" htmlFor="new-task-title" required>
            <Input
              id="new-task-title"
              data-testid="task-title-input"
              value={newTitle}
              onChange={(event) => setNewTitle(event.target.value)}
              placeholder="Draft the launch checklist"
              maxLength={200}
              required
              autoFocus
            />
          </Field>
          <Field label="Description" htmlFor="new-task-description" optional>
            <Textarea
              id="new-task-description"
              data-testid="task-description-input"
              value={newDescription}
              onChange={(event) => setNewDescription(event.target.value)}
              placeholder="Context, acceptance criteria, links…"
              maxLength={4000}
              className="min-h-[96px]"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Assignee" htmlFor="new-task-assignee" optional>
              <Select
                id="new-task-assignee"
                data-testid="task-assignee-select"
                value={newAssignee}
                onChange={(event) => setNewAssignee(event.target.value)}
              >
                <option value="">Unassigned</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Status" htmlFor="new-task-status">
              <Select
                id="new-task-status"
                data-testid="task-status-select"
                value={newStatus}
                onChange={(event) => setNewStatus(event.target.value)}
              >
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {titleCase(s)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </form>
      </Modal>

      {/* Task detail drawer */}
      <Modal
        open={activeTask !== null}
        onClose={closeTask}
        title={activeTask ? activeTask.title : "Task"}
        description={activeTask ? `Task ${shortId(activeTask.id, 8)} · created ${formatDateTime(activeTask.created_at)}` : undefined}
        size="xl"
        busy={savingTask || deletingTask}
        testId="task-detail"
      >
        {activeTask && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={String(activeTask.status)} />
              {activeTask.assignee_agent_id && (
                <Badge tone="neutral">
                  <Bot className="h-3 w-3" aria-hidden />
                  {agentById.get(activeTask.assignee_agent_id)?.name ?? shortId(activeTask.assignee_agent_id)}
                </Badge>
              )}
              {activeTask.created_by && (
                <span className="text-[11px] text-faint">created by {shortId(activeTask.created_by)}</span>
              )}
              {activeTask.updated_at && (
                <span className="text-[11px] text-faint">updated {formatRelative(activeTask.updated_at, now)}</span>
              )}
              <Link href={`/tasks/${activeTask.id}`} className="ml-auto text-xs font-medium text-accent hover:underline">
                Open full task page
              </Link>
            </div>

            {activeTask.result && (
              <div className="rounded-xl border border-accent/20 bg-accent/[0.05] p-4">
                <p className="mc-label flex items-center gap-1.5 text-accent">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                  Result
                </p>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
                  {activeTask.result}
                </p>
              </div>
            )}

            <form onSubmit={saveTask} className="space-y-4" data-testid="task-edit-form">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold tracking-tight text-ink">Details</h3>
                <span className="text-[11px] text-faint">Saved to the API on submit</span>
              </div>
              {taskEditError && <Alert tone="error">{taskEditError}</Alert>}
              <Field label="Title" htmlFor="edit-task-title" required>
                <Input
                  id="edit-task-title"
                  data-testid="task-edit-title"
                  value={editTitle}
                  onChange={(event) => setEditTitle(event.target.value)}
                  maxLength={300}
                  required
                />
              </Field>
              <Field label="Description" htmlFor="edit-task-description">
                <Textarea
                  id="edit-task-description"
                  data-testid="task-edit-description"
                  value={editDescription}
                  onChange={(event) => setEditDescription(event.target.value)}
                  placeholder="No description yet."
                  maxLength={4000}
                  className="min-h-[90px]"
                />
              </Field>
              <Field label="Result" htmlFor="edit-task-result">
                <Textarea
                  id="edit-task-result"
                  data-testid="task-edit-result"
                  value={editResult}
                  onChange={(event) => setEditResult(event.target.value)}
                  placeholder="Record the outcome or handoff notes for this task."
                  className="min-h-[90px]"
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Status" htmlFor="edit-task-status">
                  <Select
                    id="edit-task-status"
                    data-testid="task-edit-status"
                    value={editStatus}
                    onChange={(event) => setEditStatus(event.target.value)}
                  >
                    {Array.from(new Set([...TASK_STATUSES, editStatus])).map((s) => (
                      <option key={s} value={s}>
                        {titleCase(s)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Assignee" htmlFor="edit-task-assignee">
                  <Select
                    id="edit-task-assignee"
                    data-testid="task-edit-assignee"
                    value={editAssignee}
                    onChange={(event) => setEditAssignee(event.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name}
                      </option>
                    ))}
                    {editAssignee && !agents.some((a) => a.id === editAssignee) && (
                      <option value={editAssignee}>{shortId(editAssignee)} (unknown)</option>
                    )}
                  </Select>
                </Field>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" loading={savingTask} data-testid="task-save-button">
                    Save changes
                  </Button>
                </div>
                {canDeleteTask(activeTask.status) ? (
                  !confirmDeleteTask ? (
                  <Button
                    variant="danger"
                    onClick={() => setConfirmDeleteTask(true)}
                    disabled={savingTask || deletingTask}
                    data-testid="task-delete-button"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    Delete task
                  </Button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-400/25 bg-rose-500/[0.07] px-3 py-2">
                    <span className="text-xs text-rose-100">Delete this task?</span>
                    <Button variant="secondary" size="sm" onClick={() => setConfirmDeleteTask(false)} disabled={deletingTask}>
                      Cancel
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      loading={deletingTask}
                      onClick={() => void deleteActiveTask()}
                      data-testid="task-delete-confirm-button"
                    >
                      Delete
                    </Button>
                  </div>
                )
                ) : (
                  <span className="text-xs text-faint" data-testid="task-delete-terminal-hint">
                    Cancel open tasks before deleting them.
                  </span>
                )}
              </div>
            </form>

            <dl className="grid gap-4 border-t border-line/10 pt-5 sm:grid-cols-3">
              <MetaItem label="Task ID">
                <span className="font-mono text-xs">{activeTask.id}</span>
              </MetaItem>
              <MetaItem label="Created">{formatAbsoluteSafe(activeTask.created_at)}</MetaItem>
              <MetaItem label="Updated">{formatAbsoluteSafe(activeTask.updated_at)}</MetaItem>
            </dl>

            <div className="border-t border-line/10 pt-5">
              <div className="mb-3">
                <h3 className="text-sm font-semibold tracking-tight text-ink">Task messages</h3>
                <p className="mt-0.5 text-xs text-faint">
                  Comments and agent updates for this task. Refreshes every 5 seconds while open.
                </p>
              </div>
              <ChatPanel
                testIdPrefix="task-message"
                messages={taskMessages ?? []}
                loading={taskMessagesLoading && taskMessages === null}
                error={taskMessagesError}
                onSend={sendTaskMessage}
                emptyTitle="No comments on this task yet"
                emptyDescription="Leave context, ask the assignee for an update or paste a result."
                placeholder="Write a comment…"
                agentNames={agentNames}
                listClassName="max-h-[300px]"
              />
            </div>
          </div>
        )}
      </Modal>

      <ProjectModal
        open={editProjectOpen}
        onClose={() => setEditProjectOpen(false)}
        onSaved={(saved) => onProjectSaved(saved)}
        project={project}
        agents={agents}
      />

      <ConfirmDialog
        open={deleteProjectOpen}
        onClose={() => (deleteProjectBusy ? undefined : setDeleteProjectOpen(false))}
        title={`Delete “${project.name}”?`}
        description={
          <>
            <p>
              The project, its tasks and their messages are permanently deleted from Mission Control. Approval
              records are kept but unlinked from this project.
            </p>
            <p className="mt-2 text-faint">This action cannot be undone.</p>
          </>
        }
        confirmLabel="Delete project"
        loading={deleteProjectBusy}
        onConfirm={() => void confirmDeleteProject()}
        testId="project-delete-confirm"
        confirmTestId="project-delete-confirm-button"
      />
    </div>
  );
}

function formatAbsoluteSafe(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
}
