/** Client types, pure helpers and API calls for queue, worker roster and leases. */
import { apiFetch } from "./api";
import type { BadgeTone } from "@/components/ui";

export type WorkerAvailability = "free" | "busy" | "offline" | "disabled";
export type LeaseEffectiveStatus = "active" | "released" | "expired";
export type LeaseStatusFilter = "active" | "all" | "expired" | "released";
export type WorkerAvailabilityFilter = "all" | WorkerAvailability;
export type QueueAssignmentFilter = "all" | "unassigned" | "assigned";

export interface TaskLease {
  id: string;
  task_id: string;
  agent_id: string;
  project_id: string;
  leased_at: string;
  heartbeat_at: string;
  expires_at: string;
  released_at?: string | null;
  status: string;
  effective_status: LeaseEffectiveStatus | string;
  remaining_seconds: number;
  created_at: string;
  task_title?: string | null;
  task_status?: string | null;
  agent_name?: string | null;
}

export interface ResourceLease {
  id: string;
  resource_key: string;
  label: string;
  agent_id: string;
  project_id?: string | null;
  acquired_at: string;
  expires_at: string;
  released_at?: string | null;
  status: string;
  effective_status: LeaseEffectiveStatus | string;
  remaining_seconds: number;
  created_at: string;
  agent_name?: string | null;
}

export interface ListResponse<T> {
  items: T[];
  total: number;
}

export interface TaskReleaseResult {
  released: boolean;
  lease: TaskLease | null;
  task_id: string;
  task_status?: string | null;
}

export interface ResourceReleaseResult {
  released: boolean;
  lease: ResourceLease;
}

export interface QueueTask {
  id: string;
  project_id: string;
  project_name?: string | null;
  title: string;
  description?: string;
  status: string;
  assignee_agent_id?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface AgentWorkload {
  agent_id: string;
  agent_name: string;
  status: string;
  queued_count: number;
  in_progress_count: number;
  blocked_count: number;
  leased_task_count: number;
}

export interface QueueAvailabilitySummary {
  agents_total: number;
  online: number;
  stale: number;
  offline: number;
  never_connected?: number;
  disabled: number;
  free_agents: number;
  ready_unassigned_count: number;
  active_leases_count: number;
}

export interface QueueOverview {
  ready_unassigned: QueueTask[];
  total_ready_unassigned: number;
  workloads: AgentWorkload[];
  availability: QueueAvailabilitySummary;
  generated_at: string;
}

export interface WorkerTaskRef {
  id: string;
  title: string;
  status: string;
}

export interface WorkerAvailabilityItem {
  agent_id: string;
  agent_name: string;
  role?: string | null;
  status: string;
  availability: WorkerAvailability | string;
  in_progress_tasks: WorkerTaskRef[];
  queued_tasks_count: number;
  active_leases_count: number;
  last_seen_at?: string | null;
  last_heartbeat_age_seconds?: number | null;
}

export interface ListQueryOptions {
  status?: LeaseStatusFilter;
  agentId?: string | null;
  limit?: number;
  offset?: number;
}

export interface FilterWorkersOptions {
  availability?: WorkerAvailabilityFilter;
  query?: string;
}

export interface FilterQueueTasksOptions {
  projectId?: string;
  assignment?: QueueAssignmentFilter;
}

/* -------------------------------------------------------------------------- */
/* Pure formatting and derivation helpers                                     */
/* -------------------------------------------------------------------------- */

/** Human duration: `0s`, `45s`, `1m 05s`, `1h 2m` (clamps negatives to 0). */
export function formatCountdown(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0s";
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return `${total}s`;
  if (total < 3600) {
    const mins = Math.floor(total / 60);
    const rem = total % 60;
    return `${mins}m ${String(rem).padStart(2, "0")}s`;
  }
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  return `${hours}h ${mins}m`;
}

/** Fixed-width `mm:ss` or `hh:mm:ss` countdown clock for ticking lease rows. */
export function formatClockDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "00:00";
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(
      secs,
    ).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Remaining whole seconds until `expiresAtIso`, corrected by `clockSkewMs`
 * (`serverNow - clientNow`). Never returns negative or NaN values.
 */
export function remainingSecondsFromIso(
  expiresAtIso: string,
  nowMs: number = Date.now(),
  clockSkewMs = 0,
): number {
  const expiryMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiryMs)) return 0;
  const skew = Number.isFinite(clockSkewMs) ? clockSkewMs : 0;
  return Math.max(0, Math.floor((expiryMs - (nowMs + skew)) / 1000));
}

/** Estimate server-minus-client clock offset from a lease's server `remaining_seconds`. */
export function estimateClockSkewMs(
  expiresAtIso: string,
  remainingSeconds: number,
  clientNowMs: number = Date.now(),
): number {
  const expiryMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiryMs) || !Number.isFinite(remainingSeconds)) return 0;
  return expiryMs - Math.max(0, remainingSeconds) * 1000 - clientNowMs;
}

/** Live client-derived lease status so expired leases never show active badges. */
export function liveLeaseStatus(
  lease: Pick<TaskLease | ResourceLease, "status" | "effective_status" | "expires_at">,
  nowMs: number = Date.now(),
  clockSkewMs = 0,
): LeaseEffectiveStatus {
  if (lease.status === "released" || lease.effective_status === "released") return "released";
  if (remainingSecondsFromIso(lease.expires_at, nowMs, clockSkewMs) <= 0) return "expired";
  if (lease.effective_status === "expired") return "expired";
  return "active";
}

export function availabilityTone(availability: string | null | undefined): BadgeTone {
  switch (availability) {
    case "free":
      return "accent";
    case "busy":
      return "amber";
    case "offline":
      return "neutral";
    case "disabled":
      return "rose";
    default:
      return "neutral";
  }
}

export function availabilityLabel(availability: string | null | undefined): string {
  switch (availability) {
    case "free":
      return "Free";
    case "busy":
      return "Busy";
    case "offline":
      return "Offline";
    case "disabled":
      return "Disabled";
    default:
      return "Unknown";
  }
}

export function leaseStatusTone(status: string | null | undefined): BadgeTone {
  switch (status) {
    case "active":
      return "accent";
    case "expired":
      return "amber";
    case "released":
      return "sky";
    default:
      return "neutral";
  }
}

/* -------------------------------------------------------------------------- */
/* Pure filter & query builders                                               */
/* -------------------------------------------------------------------------- */

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

export function buildTaskLeasesQuery(options: ListQueryOptions = {}): string {
  const status = options.status ?? "active";
  const limit = clampInt(options.limit, 1, 500, 100);
  const offset = clampInt(options.offset, 0, Number.MAX_SAFE_INTEGER, 0);
  const params = new URLSearchParams();
  params.set("status", status);
  if (options.agentId) params.set("agent_id", options.agentId);
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  return `/api/mc/leases?${params.toString()}`;
}

export function buildResourceLeasesQuery(options: ListQueryOptions = {}): string {
  const status = options.status ?? "active";
  const limit = clampInt(options.limit, 1, 500, 100);
  const offset = clampInt(options.offset, 0, Number.MAX_SAFE_INTEGER, 0);
  const params = new URLSearchParams();
  params.set("status", status);
  if (options.agentId) params.set("agent_id", options.agentId);
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  return `/api/mc/resource-leases?${params.toString()}`;
}

export function filterWorkers(
  workers: WorkerAvailabilityItem[],
  options: FilterWorkersOptions = {},
): WorkerAvailabilityItem[] {
  const availability = options.availability ?? "all";
  const q = (options.query ?? "").trim().toLowerCase();
  return workers.filter((worker) => {
    if (availability !== "all" && worker.availability !== availability) return false;
    if (!q) return true;
    return (
      (worker.agent_name ?? "").toLowerCase().includes(q) ||
      (worker.role ?? "").toLowerCase().includes(q)
    );
  });
}

export function filterQueueTasks(
  tasks: QueueTask[],
  options: FilterQueueTasksOptions = {},
): QueueTask[] {
  const { projectId, assignment = "all" } = options;
  return tasks.filter((task) => {
    if (projectId && task.project_id !== projectId) return false;
    const unassigned = task.assignee_agent_id == null || task.assignee_agent_id === "";
    if (assignment === "unassigned" && !unassigned) return false;
    if (assignment === "assigned" && unassigned) return false;
    return true;
  });
}

/** Rough relative age label for queue items (e.g. "12m old", "2d old"). */
export function formatAge(iso: string, nowMs: number = Date.now()): string {
  const created = Date.parse(iso);
  if (Number.isNaN(created)) return "unknown age";
  const seconds = Math.max(0, Math.floor((nowMs - created) / 1000));
  if (seconds < 60) return "just queued";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m old`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h old`;
  return `${Math.floor(seconds / 86400)}d old`;
}

/* -------------------------------------------------------------------------- */
/* API client                                                                 */
/* -------------------------------------------------------------------------- */

export function listTaskLeases(options: ListQueryOptions = {}): Promise<ListResponse<TaskLease>> {
  return apiFetch<ListResponse<TaskLease>>(buildTaskLeasesQuery(options));
}

export function listResourceLeases(
  options: ListQueryOptions = {},
): Promise<ListResponse<ResourceLease>> {
  return apiFetch<ListResponse<ResourceLease>>(buildResourceLeasesQuery(options));
}

export function claimTask(
  taskId: string,
  body: { agent_id?: string; ttl_seconds?: number } = {},
): Promise<TaskLease> {
  return apiFetch<TaskLease>(`/api/mc/tasks/${encodeURIComponent(taskId)}/claim`, {
    method: "POST",
    body,
  });
}

export function releaseTask(taskId: string, reason?: string): Promise<TaskReleaseResult> {
  return apiFetch<TaskReleaseResult>(`/api/mc/tasks/${encodeURIComponent(taskId)}/release`, {
    method: "POST",
    body: reason ? { reason } : {},
  });
}

export function reclaimTaskLease(leaseId: string): Promise<TaskLease> {
  return apiFetch<TaskLease>(`/api/mc/leases/${encodeURIComponent(leaseId)}/reclaim`, {
    method: "POST",
  });
}

export function heartbeatTaskLease(leaseId: string, ttlSeconds = 300): Promise<TaskLease> {
  return apiFetch<TaskLease>(`/api/mc/leases/${encodeURIComponent(leaseId)}/heartbeat`, {
    method: "POST",
    body: { ttl_seconds: ttlSeconds },
  });
}

export function acquireResourceLease(body: {
  resource_key: string;
  label?: string;
  agent_id: string;
  project_id?: string;
  ttl_seconds?: number;
}): Promise<ResourceLease> {
  return apiFetch<ResourceLease>("/api/mc/resource-leases", { method: "POST", body });
}

export function releaseResourceLease(leaseId: string): Promise<ResourceReleaseResult> {
  return apiFetch<ResourceReleaseResult>(
    `/api/mc/resource-leases/${encodeURIComponent(leaseId)}/release`,
    { method: "POST" },
  );
}

export function getQueueOverview(): Promise<QueueOverview> {
  return apiFetch<QueueOverview>("/api/mc/queue");
}

export function getWorkersAvailability(): Promise<ListResponse<WorkerAvailabilityItem>> {
  return apiFetch<ListResponse<WorkerAvailabilityItem>>("/api/mc/workers/availability");
}

/** Assign a task to an agent WITHOUT starting it (status stays `queued`). */
export function assignTaskWithoutStarting(
  taskId: string,
  agentId: string | null,
): Promise<QueueTask> {
  return apiFetch<QueueTask>(`/api/mc/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    body: { assignee_agent_id: agentId },
  });
}

export const leasesQueueApi = {
  listTaskLeases,
  listResourceLeases,
  claimTask,
  releaseTask,
  reclaimTaskLease,
  heartbeatTaskLease,
  acquireResourceLease,
  releaseResourceLease,
  getQueueOverview,
  getWorkersAvailability,
  assignTaskWithoutStarting,
};
