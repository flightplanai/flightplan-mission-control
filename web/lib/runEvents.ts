/**
 * Typed client and pure timeline helpers for task run events, Live sessions and
 * unified agent session activity. Pure helpers are vitest-tested in node env.
 */
import { apiFetch, qs, unwrapList } from "./api";
import type { ListResponse } from "./types";
import type { Message } from "./types";

export const RUN_EVENT_TYPES = [
  "progress",
  "status",
  "output",
  "usage",
  "error",
  "started",
  "completed",
] as const;

export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

export interface RunEvent {
  id: string;
  task_id: string;
  agent_id: string | null;
  project_id: string;
  event_type: string;
  body: string;
  metadata: Record<string, unknown>;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  created_at: string;
}

export interface RunEventCreateInput {
  event_type: RunEventType | string;
  body?: string;
  metadata?: Record<string, unknown>;
  tokens_in?: number;
  tokens_out?: number;
  cost_usd?: number;
  agent_id?: string | null;
}

export interface RunEventListResult {
  items: RunEvent[];
  total: number;
}

export interface LiveCurrentTask {
  id: string;
  title: string;
  status: string;
}

export interface LiveLastMessage {
  id: string;
  body: string;
  sender_type: string;
  agent_id?: string | null;
  created_at: string;
}

export interface LiveSessionItem {
  agent_id: string;
  agent_name: string;
  status: string;
  current_task: LiveCurrentTask | null;
  active_task_count: number;
  last_event: RunEvent | null;
  last_message: LiveLastMessage | null;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
}

export interface LiveResponse {
  items: LiveSessionItem[];
  total: number;
  generated_at: string;
}

export type RunEventBadgeTone =
  | "neutral"
  | "accent"
  | "amber"
  | "rose"
  | "sky"
  | "violet";

export type ActivityTimelineItem =
  | { kind: "run_event"; id: string; created_at: string; event: RunEvent }
  | { kind: "message"; id: string; created_at: string; message: Message };

/* -------------------------------------------------------------------------- */
/* Guards & normalization                                                     */
/* -------------------------------------------------------------------------- */

export function isRunEventType(value: unknown): value is RunEventType {
  return typeof value === "string" && (RUN_EVENT_TYPES as readonly string[]).includes(value);
}

export function isRunEvent(value: unknown): value is RunEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    obj.id.length > 0 &&
    typeof obj.task_id === "string" &&
    obj.task_id.length > 0 &&
    typeof obj.created_at === "string" &&
    typeof obj.event_type === "string"
  );
}

/** Tolerant normalizer for API/SSE payloads; returns null when identity fields are missing. */
export function normalizeRunEvent(value: unknown): RunEvent | null {
  if (!isRunEvent(value)) return null;
  const obj = value as unknown as Record<string, unknown>;
  const num = (v: unknown): number => {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const metadata =
    obj.metadata && typeof obj.metadata === "object" && !Array.isArray(obj.metadata)
      ? (obj.metadata as Record<string, unknown>)
      : {};
  return {
    id: obj.id as string,
    task_id: obj.task_id as string,
    agent_id: typeof obj.agent_id === "string" && obj.agent_id ? obj.agent_id : null,
    project_id: typeof obj.project_id === "string" ? obj.project_id : "",
    event_type: String(obj.event_type),
    body: typeof obj.body === "string" ? obj.body : "",
    metadata,
    tokens_in: num(obj.tokens_in),
    tokens_out: num(obj.tokens_out),
    cost_usd: num(obj.cost_usd),
    created_at: obj.created_at as string,
  };
}

/** Validate and coerce an SSE `run_event.created` payload into a RunEvent. */
export function runEventFromStreamPayload(data: unknown): RunEvent | null {
  return normalizeRunEvent(data);
}

export function normalizeLiveSession(value: unknown): LiveSessionItem | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  if (typeof obj.agent_id !== "string" || !obj.agent_id) return null;
  const num = (v: unknown): number => {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const rawCurrent = obj.current_task;
  const current_task: LiveCurrentTask | null =
    rawCurrent &&
    typeof rawCurrent === "object" &&
    typeof (rawCurrent as Record<string, unknown>).id === "string"
      ? {
          id: (rawCurrent as Record<string, unknown>).id as string,
          title: String((rawCurrent as Record<string, unknown>).title ?? ""),
          status: String((rawCurrent as Record<string, unknown>).status ?? ""),
        }
      : null;
  const rawMessage = obj.last_message;
  const last_message: LiveLastMessage | null =
    rawMessage &&
    typeof rawMessage === "object" &&
    typeof (rawMessage as Record<string, unknown>).id === "string"
      ? (rawMessage as unknown as LiveLastMessage)
      : null;
  return {
    agent_id: obj.agent_id,
    agent_name: typeof obj.agent_name === "string" && obj.agent_name ? obj.agent_name : obj.agent_id,
    status: typeof obj.status === "string" ? obj.status : "unknown",
    current_task,
    active_task_count: num(obj.active_task_count),
    last_event: normalizeRunEvent(obj.last_event),
    last_message,
    tokens_in: num(obj.tokens_in),
    tokens_out: num(obj.tokens_out),
    cost_usd: num(obj.cost_usd),
  };
}

export function normalizeLiveResponse(value: unknown): LiveResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { items: [], total: 0, generated_at: "" };
  }
  const obj = value as Record<string, unknown>;
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items = rawItems
    .map(normalizeLiveSession)
    .filter((item): item is LiveSessionItem => item !== null);
  return {
    items,
    total: typeof obj.total === "number" ? obj.total : items.length,
    generated_at: typeof obj.generated_at === "string" ? obj.generated_at : "",
  };
}

/* -------------------------------------------------------------------------- */
/* Timeline merge, sort & filter                                              */
/* -------------------------------------------------------------------------- */

function timestampOf(value: string): number {
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
}

export function sortRunEventsAsc(events: readonly RunEvent[]): RunEvent[] {
  return [...events].sort((a, b) => {
    const diff = timestampOf(a.created_at) - timestampOf(b.created_at);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
}

export function sortRunEventsDesc(events: readonly RunEvent[]): RunEvent[] {
  return [...events].sort((a, b) => {
    const diff = timestampOf(b.created_at) - timestampOf(a.created_at);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
}

/**
 * Merge run events by id (incoming wins on update) and return ascending
 * chronological order with deterministic id tiebreak. Invalid rows ignored.
 */
export function mergeRunEvents(
  existing: readonly RunEvent[],
  incoming: readonly RunEvent[],
): RunEvent[] {
  const byId = new Map<string, RunEvent>();
  for (const raw of existing) {
    const item = normalizeRunEvent(raw);
    if (item) byId.set(item.id, item);
  }
  for (const raw of incoming) {
    const item = normalizeRunEvent(raw);
    if (item) byId.set(item.id, item);
  }
  const merged = sortRunEventsAsc([...byId.values()]);
  return merged.length > 200 ? merged.slice(merged.length - 200) : merged;
}

/** Merge newest-first (for desc endpoints while keeping pagination consistent). */
export function mergeRunEventsDesc(
  existing: readonly RunEvent[],
  incoming: readonly RunEvent[],
): RunEvent[] {
  return sortRunEventsDesc(mergeRunEvents(existing, incoming));
}

export interface RunEventFilter {
  event_type?: string | null;
  task_id?: string | null;
  agent_id?: string | null;
  query?: string | null;
}

export function filterRunEvents(
  events: readonly RunEvent[],
  filter: RunEventFilter = {},
): RunEvent[] {
  const type = filter.event_type && filter.event_type !== "all" ? filter.event_type : null;
  const taskId = filter.task_id?.trim() || null;
  const agentId = filter.agent_id?.trim() || null;
  const query = filter.query?.trim().toLowerCase() || null;
  return events.filter((event) => {
    if (type && event.event_type !== type) return false;
    if (taskId && event.task_id !== taskId) return false;
    if (agentId && event.agent_id !== agentId) return false;
    if (query) {
      const haystack = `${event.body} ${event.event_type} ${JSON.stringify(event.metadata)}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

/**
 * Combine run events and direct/task messages into one chronological stream.
 * Activity filter semantics:
 * - "all" (or empty): both run events and messages
 * - "message": messages only
 * - specific run event type: only run events of that type
 */
export function mergeActivityTimeline(options: {
  events?: readonly RunEvent[];
  messages?: readonly Message[];
  filter?: string | null;
  order?: "asc" | "desc";
}): ActivityTimelineItem[] {
  const { events = [], messages = [], filter = "all", order = "asc" } = options;
  const includeMessages = !filter || filter === "all" || filter === "message";
  const includeEvents = !filter || filter === "all" || isRunEventType(filter) || RUN_EVENT_TYPES.includes(filter as RunEventType);

  const items: ActivityTimelineItem[] = [];
  if (includeEvents) {
    const wantedType = filter && filter !== "all" && filter !== "message" ? filter : null;
    for (const event of mergeRunEvents([], events)) {
      if (wantedType && event.event_type !== wantedType) continue;
      items.push({ kind: "run_event", id: event.id, created_at: event.created_at, event });
    }
  }
  if (includeMessages) {
    const byId = new Map<string, Message>();
    for (const message of messages) {
      if (message && typeof message.id === "string") byId.set(message.id, message);
    }
    for (const message of byId.values()) {
      items.push({ kind: "message", id: message.id, created_at: message.created_at, message });
    }
  }
  items.sort((a, b) => {
    const diff = timestampOf(a.created_at) - timestampOf(b.created_at);
    const cmp = diff !== 0 ? diff : a.id.localeCompare(b.id);
    return order === "desc" ? -cmp : cmp;
  });
  return items;
}

export function filterLiveSessions(
  sessions: readonly LiveSessionItem[],
  query: string,
): LiveSessionItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...sessions];
  return sessions.filter((session) => {
    const haystack = [
      session.agent_name,
      session.agent_id,
      session.status,
      session.current_task?.title ?? "",
      session.current_task?.status ?? "",
      session.last_event?.body ?? "",
      session.last_message?.body ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

/* -------------------------------------------------------------------------- */
/* Labels & summaries                                                         */
/* -------------------------------------------------------------------------- */

export function formatRunEventType(type: string | null | undefined): string {
  switch (String(type ?? "").toLowerCase()) {
    case "progress":
      return "Progress";
    case "status":
      return "Status";
    case "output":
      return "Output";
    case "usage":
      return "Usage";
    case "error":
      return "Error";
    case "started":
      return "Started";
    case "completed":
      return "Completed";
    default:
      return type && type.trim() ? type.trim() : "Event";
  }
}

export function runEventTone(type: string | null | undefined): RunEventBadgeTone {
  switch (String(type ?? "").toLowerCase()) {
    case "progress":
      return "accent";
    case "status":
      return "violet";
    case "output":
      return "neutral";
    case "usage":
      return "amber";
    case "error":
      return "rose";
    case "started":
      return "sky";
    case "completed":
      return "accent";
    default:
      return "neutral";
  }
}

export function summarizeRunEvent(event: RunEvent): string {
  const body = event.body.trim();
  if (body) return body;
  if (event.event_type === "usage" && (event.tokens_in || event.tokens_out)) {
    return `Usage: ${event.tokens_in} in / ${event.tokens_out} out`;
  }
  return `${formatRunEventType(event.event_type)} event`;
}

export function summarizeSessionActivity(session: LiveSessionItem): string {
  if (session.last_event) return summarizeRunEvent(session.last_event);
  if (session.last_message) {
    const body = session.last_message.body.trim();
    if (body) return body;
  }
  if (session.current_task) return `Working on ${session.current_task.title}`;
  return "No activity recorded yet";
}

/** Best timestamp to display for a live session card. */
export function liveSessionTimestamp(session: LiveSessionItem): string | null {
  const candidates = [session.last_event?.created_at, session.last_message?.created_at].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  if (!candidates.length) return null;
  return candidates.sort((a, b) => timestampOf(b) - timestampOf(a))[0];
}

/** SSE event types that should trigger a refresh of the Live view. */
export const LIVE_REFRESH_STREAM_TYPES = new Set([
  "run_event.created",
  "message.created",
  "task.updated",
]);

/* -------------------------------------------------------------------------- */
/* Typed API client                                                           */
/* -------------------------------------------------------------------------- */

export interface RunEventListParams {
  task_id?: string;
  agent_id?: string;
  event_type?: string;
  limit?: number;
  offset?: number;
}

export function buildRunEventsQuery(params: RunEventListParams = {}): string {
  const cleaned: Record<string, string | number | undefined> = {
    task_id: params.task_id?.trim() || undefined,
    agent_id: params.agent_id?.trim() || undefined,
    event_type: params.event_type && params.event_type !== "all" ? params.event_type : undefined,
    limit: params.limit,
    offset: params.offset,
  };
  return qs(cleaned);
}

export const runEventsApi = {
  createForTask: (taskId: string, input: RunEventCreateInput) =>
    apiFetch<RunEvent>(`/api/mc/tasks/${encodeURIComponent(taskId)}/run-events`, {
      method: "POST",
      body: input,
    }),

  listForTask: async (
    taskId: string,
    options: { limit?: number; offset?: number } = {},
  ): Promise<RunEventListResult> => {
    const data = await apiFetch<ListResponse<RunEvent>>(
      `/api/mc/tasks/${encodeURIComponent(taskId)}/run-events${qs(options)}`,
    );
    return unwrapList<RunEvent>(data);
  },

  list: async (params: RunEventListParams = {}): Promise<RunEventListResult> => {
    const data = await apiFetch<ListResponse<RunEvent>>(`/api/mc/run-events${buildRunEventsQuery(params)}`);
    return unwrapList<RunEvent>(data);
  },

  live: async (): Promise<LiveResponse> =>
    normalizeLiveResponse(await apiFetch<unknown>("/api/mc/live")),
};
