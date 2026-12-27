/**
 * Typed API clients and pure helpers for Tier 1.2 (Directives triage) and
 * Tier 2.8 (Approval expiry, cancellation and decision history).
 */

import { apiFetch, qs } from "./api";
import type { Approval, Directive } from "./types";

export type DirectiveStatusFilter = "pending" | "acknowledged" | "completed" | "all";
export type ApprovalHistoryOutcome = "approved" | "rejected" | "expired" | "cancelled";
export type ApprovalFilterValue = "pending" | ApprovalHistoryOutcome | "all";

export interface ApprovalLifecycleFields {
  expires_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string;
  expired_at: string | null;
  effective_status: string;
}

export type ApprovalWithLifecycle = Approval & Partial<ApprovalLifecycleFields>;
export type ApprovalHistoryItem = Approval & ApprovalLifecycleFields;

export interface ApprovalHistoryQuery {
  status?: ApprovalHistoryOutcome;
  project_id?: string;
  limit?: number;
  offset?: number;
}

export interface SweepResult {
  expired_count: number;
  auto_cancelled_count: number;
}

export interface LifecycleSummary {
  pending: number;
  expiring_soon: number;
  expired: number;
  cancelled: number;
  approved: number;
  rejected: number;
  total: number;
}

/* -------------------------------------------------------------------------- */
/* Directive pure helpers                                                     */
/* -------------------------------------------------------------------------- */

export function directiveBadgeTone(status: string): "amber" | "sky" | "accent" | "neutral" {
  switch (status) {
    case "pending":
      return "amber";
    case "acknowledged":
      return "sky";
    case "completed":
      return "accent";
    default:
      return "neutral";
  }
}

function parseTime(value: string | null | undefined): number {
  if (!value) return 0;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? 0 : ms;
}

function directiveRank(status: string): number {
  if (status === "pending") return 0;
  if (status === "acknowledged") return 1;
  if (status === "completed") return 2;
  return 3;
}

/**
 * FlightPlan triage order: actionable work first — pending oldest (longest
 * waiting) first, then acknowledged oldest first, then completed most recently
 * finished first. Never mutates the input array.
 */
export function sortDirectives<T extends Pick<Directive, "id" | "status" | "created_at" | "completed_at">>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => {
    const rankDiff = directiveRank(a.status) - directiveRank(b.status);
    if (rankDiff !== 0) return rankDiff;
    if (a.status === "completed") {
      const completedDiff =
        parseTime(b.completed_at || b.created_at) - parseTime(a.completed_at || a.created_at);
      if (completedDiff !== 0) return completedDiff;
    } else {
      const createdDiff = parseTime(a.created_at) - parseTime(b.created_at);
      if (createdDiff !== 0) return createdDiff;
    }
    return a.id.localeCompare(b.id);
  });
}

export function filterDirectives(
  items: readonly Directive[],
  filters: { status?: DirectiveStatusFilter; agentId?: string; query?: string },
): Directive[] {
  const query = (filters.query ?? "").trim().toLowerCase();
  return items.filter((item) => {
    if (filters.status && filters.status !== "all" && item.status !== filters.status) return false;
    if (filters.agentId && item.agent_id !== filters.agentId) return false;
    if (!query) return true;
    return [item.body, item.result ?? "", item.created_by ?? ""].some((field) =>
      field.toLowerCase().includes(query),
    );
  });
}

/** Human-readable wait label such as `waiting 4m`, `waiting 2h 5m`, `waiting <1m`. */
export function formatElapsedWait(createdAt: string, nowMs: number = Date.now()): string {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return "waiting unknown";
  const elapsedMs = Math.max(0, nowMs - created);
  const totalMinutes = Math.floor(elapsedMs / 60_000);
  if (totalMinutes < 1) return "waiting <1m";
  if (totalMinutes < 60) return `waiting ${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours < 24) return minutes ? `waiting ${hours}h ${minutes}m` : `waiting ${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `waiting ${days}d ${remHours}h` : `waiting ${days}d`;
}

/* -------------------------------------------------------------------------- */
/* Approval CSV export                                                        */
/* -------------------------------------------------------------------------- */

const CSV_HEADERS = [
  "id",
  "title",
  "status",
  "project_id",
  "task_id",
  "requested_by",
  "decided_by",
  "decided_at",
  "created_at",
  "expires_at",
  "cancel_reason",
  "decision_note",
] as const;

/**
 * RFC 4180 escaping plus spreadsheet formula-injection protection: cells whose
 * first non-whitespace character is `=`, `+`, `-` or `@` are prefixed with `'`
 * so Excel/Sheets/LibreOffice treat them as text rather than formulas.
 */
export function escapeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^\s*[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildApprovalsCsv(items: readonly ApprovalHistoryItem[]): string {
  const header = CSV_HEADERS.map(escapeCsvCell).join(",");
  const rows = items.map((item) =>
    CSV_HEADERS.map((key) => escapeCsvCell(item[key])).join(","),
  );
  return [header, ...rows].join("\r\n");
}

/* -------------------------------------------------------------------------- */
/* Typed clients                                                              */
/* -------------------------------------------------------------------------- */

function enc(id: string): string {
  return encodeURIComponent(id);
}

export const approvalLifecycle = {
  setExpiry: (id: string, input: { ttl_minutes?: number; expires_at?: string }) =>
    apiFetch<ApprovalWithLifecycle>(`/api/mc/approvals/${enc(id)}/expiry`, {
      method: "POST",
      body: input,
    }),
  cancel: (id: string, reason?: string) =>
    apiFetch<ApprovalWithLifecycle>(`/api/mc/approvals/${enc(id)}/cancel`, {
      method: "POST",
      body: { reason: reason?.trim() || undefined },
    }),
  sweep: () =>
    apiFetch<SweepResult>("/api/mc/approvals/lifecycle/sweep", {
      method: "POST",
    }),
  history: (query: Omit<ApprovalHistoryQuery, "status"> & { status?: ApprovalHistoryOutcome | "all" } = {}) => {
    const status = query.status && query.status !== "all" ? query.status : undefined;
    return apiFetch<{ items: ApprovalHistoryItem[]; total: number }>(
      `/api/mc/approvals/history${qs({
        status,
        project_id: query.project_id || undefined,
        limit: query.limit,
        offset: query.offset,
      })}`,
    );
  },
  summary: () => apiFetch<LifecycleSummary>("/api/mc/approvals/summary/lifecycle"),
};

export const directiveActions = {
  ack: (id: string) =>
    apiFetch<Directive>(`/api/mc/directives/${enc(id)}/ack`, { method: "POST" }),
  complete: (id: string, result: string) =>
    apiFetch<Directive>(`/api/mc/directives/${enc(id)}/complete`, {
      method: "POST",
      body: { result },
    }),
};

/** Fetch all matching history rows across pages (used for CSV export and filtered views). */
export async function fetchAllApprovalHistory(
  query: { status?: ApprovalHistoryOutcome; project_id?: string } = {},
  pageSize = 500,
  maxPages = 40,
): Promise<ApprovalHistoryItem[]> {
  const byId = new Map<string, ApprovalHistoryItem>();
  let total = Number.POSITIVE_INFINITY;
  for (let page = 0; page < maxPages && byId.size < total; page += 1) {
    const response = await approvalLifecycle.history({
      status: query.status,
      project_id: query.project_id,
      limit: pageSize,
      offset: page * pageSize,
    });
    total = response.total;
    for (const item of response.items) byId.set(item.id, item);
    if (response.items.length === 0) break;
  }
  return [...byId.values()];
}
