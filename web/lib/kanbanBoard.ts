import type { Task, TaskStatus } from "./types";

export const UNASSIGNED_ASSIGNEE = "__unassigned__";

export interface KanbanColumn {
  status: TaskStatus;
  label: string;
  /** Left accent border class used on cards and column headers. */
  accent: string;
  /** Top accent border class for the column shell. */
  topBorder: string;
  /** Solid accent bar class for the small header marker. */
  barClass: string;
  /** Count badge styling classes. */
  badgeClass: string;
  /** Highlight classes applied while a card is dragged over the column. */
  dropClass: string;
}

export const KANBAN_COLUMNS: KanbanColumn[] = [
  {
    status: "queued",
    label: "Queued",
    accent: "border-l-blue-400",
    topBorder: "border-t-blue-400",
    barClass: "bg-blue-400",
    badgeClass: "border-blue-400/25 bg-blue-400/10 text-blue-300",
    dropClass: "border-blue-400/60 bg-blue-400/[0.06] ring-blue-400/30",
  },
  {
    status: "in_progress",
    label: "In progress",
    accent: "border-l-cyan-400",
    topBorder: "border-t-cyan-400",
    barClass: "bg-cyan-400",
    badgeClass: "border-cyan-400/25 bg-cyan-400/10 text-cyan-300",
    dropClass: "border-cyan-400/60 bg-cyan-400/[0.06] ring-cyan-400/30",
  },
  {
    status: "review",
    label: "Review",
    accent: "border-l-sky-400",
    topBorder: "border-t-sky-400",
    barClass: "bg-sky-400",
    badgeClass: "border-sky-400/25 bg-sky-400/10 text-sky-300",
    dropClass: "border-sky-400/60 bg-sky-400/[0.06] ring-sky-400/30",
  },
  {
    status: "blocked",
    label: "Blocked",
    accent: "border-l-amber-400",
    topBorder: "border-t-amber-400",
    barClass: "bg-amber-400",
    badgeClass: "border-amber-400/25 bg-amber-400/10 text-amber-300",
    dropClass: "border-amber-400/60 bg-amber-400/[0.06] ring-amber-400/30",
  },
  {
    status: "done",
    label: "Done",
    accent: "border-l-sky-400",
    topBorder: "border-t-sky-400",
    barClass: "bg-sky-400",
    badgeClass: "border-sky-400/25 bg-sky-400/10 text-sky-300",
    dropClass: "border-sky-400/60 bg-sky-400/[0.06] ring-sky-400/30",
  },
  {
    status: "failed",
    label: "Failed",
    accent: "border-l-rose-400",
    topBorder: "border-t-rose-400",
    barClass: "bg-rose-400",
    badgeClass: "border-rose-400/25 bg-rose-400/10 text-rose-300",
    dropClass: "border-rose-400/60 bg-rose-400/[0.06] ring-rose-400/30",
  },
  {
    status: "cancelled",
    label: "Cancelled",
    accent: "border-l-slate-400",
    topBorder: "border-t-slate-400",
    barClass: "bg-slate-400",
    badgeClass: "border-slate-400/25 bg-slate-400/10 text-slate-300",
    dropClass: "border-slate-400/60 bg-slate-400/[0.06] ring-slate-400/30",
  },
];

/** Group tasks by column status, preserving input order within each column. */
export function groupTasksByStatus(
  tasks: Task[],
  columns: KanbanColumn[] = KANBAN_COLUMNS,
): Record<string, Task[]> {
  const grouped: Record<string, Task[]> = {};
  for (const column of columns) {
    grouped[column.status] = [];
  }
  for (const task of tasks) {
    const bucket = grouped[task.status];
    if (bucket) bucket.push(task);
  }
  return grouped;
}

/** Return the status `delta` columns away, or null at bounds / unknown status. */
export function adjacentColumnStatus(status: string, delta: number): TaskStatus | null {
  const index = KANBAN_COLUMNS.findIndex((column) => column.status === status);
  if (index === -1 || !Number.isFinite(delta)) return null;
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= KANBAN_COLUMNS.length) return null;
  return KANBAN_COLUMNS[targetIndex].status;
}

export interface BoardFilter {
  projectId?: string | null;
  query?: string | null;
  assigneeId?: string | null;
  priority?: string | null;
}

/** Human-readable label for a task priority (defaults to Normal). */
export function priorityLabel(priority?: string): string {
  switch (priority?.toLowerCase()) {
    case "urgent":
      return "Urgent";
    case "high":
      return "High";
    case "low":
      return "Low";
    default:
      return "Normal";
  }
}

/** Theme-safe badge classes for a task priority chip (defaults to Normal). */
export function priorityChipClasses(priority?: string): string {
  switch (priority?.toLowerCase()) {
    case "urgent":
      return "text-rose-300 border-rose-400/30 bg-rose-500/10";
    case "high":
      return "text-amber-300 border-amber-400/30 bg-amber-500/10";
    case "low":
      return "text-slate-300 border-slate-500/30 bg-slate-500/10";
    default:
      return "text-sky-300 border-sky-400/25 bg-sky-500/10";
  }
}

export function filterBoardTasks(tasks: Task[], filters: BoardFilter): Task[] {
  const projectId = filters.projectId && filters.projectId !== "all" ? filters.projectId : null;
  const query = filters.query?.trim().toLowerCase() || "";
  const assigneeId = filters.assigneeId && filters.assigneeId !== "all" ? filters.assigneeId : null;
  const priority = filters.priority && filters.priority !== "all" ? filters.priority.toLowerCase() : null;

  return tasks.filter((task) => {
    if (projectId && task.project_id !== projectId) return false;
    if (priority && (task.priority || "normal").toLowerCase() !== priority) return false;
    if (assigneeId === UNASSIGNED_ASSIGNEE) {
      if (task.assignee_agent_id) return false;
    } else if (assigneeId && task.assignee_agent_id !== assigneeId) {
      return false;
    }
    if (query) {
      const haystack = `${task.title} ${task.description ?? ""}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

/** Compact relative time such as "just now", "5m ago", "3h ago" or "2d ago". */
export function relativeTimeLabel(
  iso: string | null | undefined,
  now: number | Date = Date.now(),
): string {
  if (!iso) return "—";
  const timestamp = new Date(iso).getTime();
  if (Number.isNaN(timestamp)) return "—";
  const nowMs = now instanceof Date ? now.getTime() : now;
  const diffSeconds = Math.round((nowMs - timestamp) / 1000);

  if (diffSeconds < 0) {
    const future = Math.abs(diffSeconds);
    if (future < 45) return "in a moment";
    if (future < 3600) return `in ${Math.max(1, Math.floor(future / 60))}m`;
    if (future < 86400) return `in ${Math.max(1, Math.floor(future / 3600))}h`;
    return `in ${Math.max(1, Math.floor(future / 86400))}d`;
  }

  if (diffSeconds < 45) return "just now";
  if (diffSeconds < 3600) return `${Math.max(1, Math.floor(diffSeconds / 60))}m ago`;
  if (diffSeconds < 86400) return `${Math.floor(diffSeconds / 3600)}h ago`;
  return `${Math.max(1, Math.floor(diffSeconds / 86400))}d ago`;
}
