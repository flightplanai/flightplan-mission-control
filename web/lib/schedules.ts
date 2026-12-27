/**
 * Shared types and pure helpers for cron schedules and standup (W14).
 * API calls use the canonical `apiFetch` from `@/lib/api`.
 */
import { apiFetch, qs } from "@/lib/api";

export type SchedulePriority = "low" | "normal" | "high" | "urgent";

export interface Schedule {
  id: string;
  project_id: string;
  name: string;
  prompt: string;
  assignee_agent_id?: string | null;
  cron_expr?: string | null;
  interval_minutes?: number | null;
  timezone: string;
  priority: SchedulePriority | string;
  enabled: boolean;
  next_run_at?: string | null;
  last_run_at?: string | null;
  last_task_id?: string | null;
  created_at: string;
}

export interface ScheduleInput {
  name: string;
  project_id: string;
  prompt?: string;
  cron_expr?: string | null;
  interval_minutes?: number | null;
  timezone?: string;
  priority?: SchedulePriority;
  assignee_agent_id?: string | null;
  enabled?: boolean;
}

export interface ScheduleRunResponse {
  schedule: Schedule;
  task: { id: string; title: string; status: string; [key: string]: unknown };
}

export interface StandupTaskItem {
  task_id: string;
  title: string;
  status: string;
  agent_id?: string | null;
  summary?: string | null;
  updated_at?: string | null;
}

export interface StandupDigest {
  project_id?: string | null;
  window_hours?: number;
  window_start?: string;
  generated_at?: string;
  completed: number;
  failed: number;
  review: number;
  in_progress: number;
  blocked: number;
  queued: number;
  open_tasks?: number;
  pending_approvals: number;
  refusals_24h: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  agents_total: number;
  agents_online: number;
  highlights: StandupTaskItem[];
  blockers: StandupTaskItem[];
  [key: string]: unknown;
}

export interface StandupBriefingResponse {
  briefing_markdown: string;
  mode: "model" | "template" | string;
  digest: StandupDigest;
}

export interface CronPreset {
  id: string;
  label: string;
  cron_expr: string;
  /** Alias fields so consumers can treat presets as form values directly. */
  cron: string;
  value: string;
}

export const CRON_PRESETS: CronPreset[] = [
  { id: "hourly", label: "Every hour", cron_expr: "0 * * * *", cron: "0 * * * *", value: "0 * * * *" },
  { id: "daily-9", label: "Daily 09:00", cron_expr: "0 9 * * *", cron: "0 9 * * *", value: "0 9 * * *" },
  { id: "weekdays-9", label: "Weekdays 09:00", cron_expr: "0 9 * * 1-5", cron: "0 9 * * 1-5", value: "0 9 * * 1-5" },
  { id: "monday-9", label: "Weekly Monday", cron_expr: "0 9 * * 1", cron: "0 9 * * 1", value: "0 9 * * 1" },
];

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function pad2(value: number | string): string {
  return String(value).padStart(2, "0");
}

function describeInterval(minutes: number): string {
  if (minutes <= 0 || !Number.isFinite(minutes)) return `Every ${minutes} minutes`;
  if (minutes === 1) return "Every minute";
  if (minutes < 60) return `Every ${minutes} minutes`;
  if (minutes === 60) return "Every hour";
  if (minutes < 1440 && minutes % 60 === 0) return `Every ${minutes / 60} hours`;
  if (minutes === 1440) return "Daily";
  return `Every ${minutes} minutes`;
}

export function describeSchedule(
  scheduleOrCron:
    | { cron_expr?: string | null; interval_minutes?: number | null }
    | string
    | null
    | undefined,
  intervalMinutes?: number | null,
): string {
  const cron =
    typeof scheduleOrCron === "string"
      ? scheduleOrCron
      : scheduleOrCron && typeof scheduleOrCron === "object"
        ? scheduleOrCron.cron_expr
        : undefined;
  const interval =
    typeof scheduleOrCron === "object" && scheduleOrCron !== null
      ? scheduleOrCron.interval_minutes
      : intervalMinutes;

  if (interval !== undefined && interval !== null) {
    return describeInterval(Number(interval));
  }
  const expr = typeof cron === "string" ? cron.trim() : "";
  if (!expr) return "Not scheduled";

  const fields = expr.split(/\s+/);
  if (fields.length !== 5) return `Cron ${expr}`;
  const [minute, hour, dom, month, dow] = fields;

  if (expr === "* * * * *") return "Every minute";
  const stepMin = /^\*\/(\d+)$/.exec(minute);
  if (stepMin && hour === "*" && dom === "*" && month === "*" && dow === "*") {
    return `Every ${Number(stepMin[1])} minutes`;
  }
  if (minute === "0" && hour === "*" && dom === "*" && month === "*" && dow === "*") {
    return "Every hour";
  }
  const stepHour = /^\*\/(\d+)$/.exec(hour);
  if (minute === "0" && stepHour && dom === "*" && month === "*" && dow === "*") {
    return `Every ${Number(stepHour[1])} hours`;
  }

  const isHourMinute = /^\d{1,2}$/.test(minute) && /^\d{1,2}$/.test(hour);
  if (isHourMinute && month === "*") {
    const time = `${pad2(hour)}:${pad2(minute)}`;
    if (dom === "*" && dow === "*") return `Daily at ${time}`;
    if (dom === "*" && (dow === "1-5" || dow === "1,2,3,4,5")) return `Weekdays at ${time}`;
    if (dom === "*" && /^\d$/.test(dow)) {
      const idx = Number(dow) % 7;
      return `Weekly on ${WEEKDAY_NAMES[idx]} at ${time}`;
    }
    if (/^\d{1,2}$/.test(dom) && dow === "*") {
      return `Monthly on day ${Number(dom)} at ${time}`;
    }
  }
  return `Cron ${expr}`;
}

export function formatIsoLocal(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function briefingModeLabel(mode: string | null | undefined): string {
  return mode === "model" ? "FlightPlan model" : "Template summary";
}

/** Optional typed client helpers for callers that prefer a wrapper object. */
export const schedulesApi = {
  list(projectId?: string) {
    return apiFetch<{ items: Schedule[]; total: number }>(
      `/api/mc/schedules${qs({ project_id: projectId })}`,
    );
  },
  create(input: ScheduleInput) {
    return apiFetch<Schedule>("/api/mc/schedules", { method: "POST", body: input });
  },
  update(id: string, input: Partial<ScheduleInput>) {
    return apiFetch<Schedule>(`/api/mc/schedules/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: input,
    });
  },
  remove(id: string) {
    return apiFetch<void>(`/api/mc/schedules/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  preview(body: { cron_expr?: string | null; interval_minutes?: number | null; timezone?: string; count?: number }) {
    return apiFetch<{ runs: string[] }>("/api/mc/schedules/preview", { method: "POST", body });
  },
  runNow(id: string) {
    return apiFetch<ScheduleRunResponse>(`/api/mc/schedules/${encodeURIComponent(id)}/run-now`, {
      method: "POST",
    });
  },
};
