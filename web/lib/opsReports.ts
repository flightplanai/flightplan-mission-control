/**
 * Pure helpers and shared types for operator report export & notification channels (W37).
 * None of these helpers ever emit raw webhook URLs or bot tokens.
 */

export const CHANNEL_KINDS = ["webhook", "slack", "discord", "ntfy", "telegram"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

export const EVENT_OPTIONS = [
  "*",
  "budget.exceeded",
  "operator.test",
  "task.failed",
  "task.review_needed",
] as const;

export const EVENT_LABELS: Record<string, string> = {
  "*": "All events",
  "budget.exceeded": "Budget exceeded",
  "operator.test": "Operator test",
  "task.failed": "Task failed",
  "task.review_needed": "Task review needed",
};

export interface NotificationChannel {
  id: string;
  name: string;
  kind: ChannelKind | string;
  url_masked: string | null;
  url_configured: boolean;
  chat_id: string | null;
  events: string[];
  project_id: string | null;
  enabled: boolean;
  last_status: string | null;
  last_sent_at: string | null;
  created_at: string | null;
}

export interface NotificationChannelList {
  items: NotificationChannel[];
  total: number;
  telegram_token_configured: boolean;
}

export interface ChannelFormInput {
  name: string;
  kind: ChannelKind | string;
  url?: string;
  chat_id?: string;
  events: string[];
  project_id?: string | null;
  enabled?: boolean;
}

export interface ChannelTestOutcome {
  ok?: boolean;
  dry_run?: boolean;
  would_send?: boolean;
  status_code?: number | null;
  summary?: string;
  message?: string;
  detail?: string;
  preview?: { kind?: string; [key: string]: unknown } | null;
}

export interface EmitChannelResult {
  channel_id: string;
  name: string;
  ok: boolean;
  status_code?: number | null;
  summary?: string;
}

export interface EmitOutcome {
  event: string;
  dry_run: boolean;
  matching_channels?: number;
  delivered?: number;
  attempted?: number;
  results?: EmitChannelResult[];
}

export interface ReportSummary {
  tasks_created: number;
  tasks_done: number;
  tasks_in_review: number;
  tasks_failed: number;
  tasks_cancelled: number;
  open_tasks: number;
  agents_total: number;
  agents_online: number;
  approvals_approved: number;
  approvals_rejected: number;
  approvals_pending: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
}

export interface CostByProjectRow {
  project_id: string;
  project_name: string;
  cost_usd: number;
  tokens: number;
}

export interface ReportReceipt {
  receipt_id: string;
  task_id: string;
  task_title: string;
  cost_usd: number;
  tokens_in: number;
  tokens_out: number;
  reviewer_type: string;
  summary: string;
  created_at: string | null;
}

export interface ReportApproval {
  id: string;
  title: string;
  status: string;
  project_id: string | null;
  decided_at: string | null;
  created_at: string | null;
}

export interface ReportAuditHighlight {
  action: string;
  actor_type: string;
  summary: string;
  created_at: string | null;
}

export interface OperatorReport {
  generated_at: string;
  period_days: number;
  since: string;
  project_id: string | null;
  project_name: string;
  summary: ReportSummary;
  cost_by_project: CostByProjectRow[];
  receipts: ReportReceipt[];
  approvals: ReportApproval[];
  audit_highlights: ReportAuditHighlight[];
}

export type ReportDownloadFormat = "json" | "csv" | "html";

export function channelKindLabel(kind: string): string {
  switch (kind) {
    case "slack":
      return "Slack";
    case "discord":
      return "Discord";
    case "ntfy":
      return "ntfy";
    case "telegram":
      return "Telegram";
    case "webhook":
      return "Webhook";
    default:
      return kind || "Channel";
  }
}

export function eventLabel(event: string): string {
  return EVENT_LABELS[event] ?? event;
}

/**
 * Strip accidental URL paths or bot-token shapes from short human-readable text.
 */
export function scrubNotificationText(text: string): string {
  return text
    .replace(/https?:\/\/[^\s)]+/gi, "[endpoint hidden]")
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, "bot***")
    .trim();
}

/**
 * Build the POST body for channel creation. Never sends `url` for Telegram and
 * never sends `chat_id` for webhook/Slack/Discord/ntfy channels.
 */
export function buildChannelPayload(form: ChannelFormInput): Record<string, unknown> {
  const events: string[] = [];
  for (const item of form.events || []) {
    if (item && !events.includes(item)) events.push(item);
  }
  const projectId = (form.project_id ?? "").trim();
  const base: Record<string, unknown> = {
    name: (form.name || "").trim(),
    kind: form.kind,
    events,
    project_id: projectId ? projectId : null,
    enabled: form.enabled ?? true,
  };
  if (form.kind === "telegram") {
    return { ...base, chat_id: (form.chat_id || "").trim() };
  }
  return { ...base, url: (form.url || "").trim() };
}

/**
 * Human one-line summary for a dry-run or test result — never exposes URLs or tokens.
 */
export function channelPreviewText(
  result: ChannelTestOutcome | null | undefined,
  kindHint = "channel",
): string {
  if (!result) return "No test result available yet.";
  const kind = result.preview?.kind || kindHint || "channel";
  if (typeof result.detail === "string" && result.detail.trim()) {
    return scrubNotificationText(result.detail);
  }
  if (result.dry_run) {
    if (result.would_send === false) {
      return scrubNotificationText(
        result.message || "Dry run — delivery prerequisites are not configured on the server.",
      );
    }
    return `Dry run — would deliver via ${kind}`;
  }
  if (result.ok) {
    const detail = (result.summary || "ok").trim();
    return `Delivered via ${kind} — ${detail}`;
  }
  if (result.message) {
    return scrubNotificationText(result.message);
  }
  if (result.summary === "network_error") {
    return `Delivery via ${kind} failed — network error reaching endpoint`;
  }
  return `Delivery via ${kind} failed (${result.summary || "error"})`;
}

export function emitResultText(result: EmitOutcome | null | undefined): string {
  if (!result) return "";
  if (result.dry_run) {
    const n = result.matching_channels ?? 0;
    return `Preview — ${n} matching enabled channel${n === 1 ? "" : "s"}. No notifications were sent.`;
  }
  const delivered = result.delivered ?? 0;
  const attempted = result.attempted ?? 0;
  const failures = (result.results ?? [])
    .filter((r) => !r.ok)
    .map((r) => `${r.name}: ${scrubNotificationText(r.summary || "failed")}`);
  const base = `Delivered to ${delivered} of ${attempted} matching channel${attempted === 1 ? "" : "s"}.`;
  return failures.length ? `${base} Issues — ${failures.join("; ")}` : base;
}

/**
 * Format USD spend: up to 4 decimals for small amounts (< $0.01), 2 decimals otherwise.
 */
export function formatReportCurrency(value: number | null | undefined): string {
  const n = typeof value === "number" && Number.isFinite(value) ? value : 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 0.01) {
    return `${sign}$${abs.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (abs === 0) return "$0.00";
  // Strip trailing zeros only down to 2 fractional digits so $0.0004 stays visible.
  let fixed = abs.toFixed(4);
  while (fixed.length > fixed.indexOf(".") + 3 && fixed.endsWith("0")) {
    fixed = fixed.slice(0, -1);
  }
  return `${sign}$${fixed}`;
}

export function formatTokenCount(value: number | null | undefined): string {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0;
  return n.toLocaleString("en-US");
}

function safeDays(days: number): number {
  return Number.isFinite(days) && days > 0 ? Math.floor(days) : 7;
}

export function csvDownloadFilename(days: number): string {
  return `operator-report-${safeDays(days)}d.csv`;
}

export function reportDownloadFilename(days: number, format: ReportDownloadFormat): string {
  if (format === "csv") return csvDownloadFilename(days);
  return `operator-report-${safeDays(days)}d.${format}`;
}
