import { apiFetch } from "./api";

export type AlertOperator = "gt" | "gte" | "lt" | "lte" | "eq";

export type DeliveryStatus = "sent" | "dry_run" | "suppressed_cooldown" | "failed" | "logged";

export interface ConditionDescriptor {
  key: string;
  label: string;
  unit: string;
  default_operator: AlertOperator;
  default_threshold: number;
  needs_agent: boolean;
  fields_help: string;
}

export interface AlertRule {
  id: string;
  name: string;
  condition: string;
  operator: AlertOperator;
  threshold: number;
  target_agent_id: string | null;
  enabled: boolean;
  webhook_url: string;
  cooldown_minutes: number;
  last_triggered_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface AlertRuleInput {
  name: string;
  condition: string;
  operator?: AlertOperator;
  threshold?: number;
  target_agent_id?: string | null;
  enabled?: boolean;
  webhook_url?: string;
  cooldown_minutes?: number;
}

export interface AlertRulePatch {
  name?: string;
  condition?: string;
  operator?: AlertOperator;
  threshold?: number;
  target_agent_id?: string | null;
  enabled?: boolean;
  webhook_url?: string;
  cooldown_minutes?: number;
}

export interface AlertDryRunRequest {
  condition: string;
  operator?: AlertOperator;
  threshold?: number;
  target_agent_id?: string | null;
}

export interface AlertMatchItem {
  id: string;
  label: string;
  detail: string;
}

export interface AlertDryRunResult {
  matched: boolean;
  observed_value: number;
  threshold: number;
  operator: string;
  matched_count: number;
  items: AlertMatchItem[];
  explanation: string;
  would_deliver_webhook: boolean;
  generated_at: string;
}

export interface AlertDelivery {
  id: string;
  rule_id: string;
  status: DeliveryStatus | string;
  matched_count: number;
  summary: string;
  detail: Array<Record<string, unknown>>;
  http_status: number | null;
  error: string | null;
  dry_run: boolean;
  created_at: string;
}

export interface AlertEvaluateResult {
  evaluated: number;
  fired: number;
  delivered: number;
  suppressed: number;
  failed: number;
  results: Array<{
    rule_id: string;
    name: string;
    fired: boolean;
    delivery_status: string | null;
    observed_value: number;
  }>;
}

export interface AlertWebhookTestResult {
  ok: boolean;
  http_status?: number | null;
  error?: string | null;
}

export interface ListResult<T> {
  items: T[];
  total: number;
}

export const ALERT_OPERATORS: AlertOperator[] = ["gt", "gte", "lt", "lte", "eq"];

export const OPERATOR_LABELS: Record<AlertOperator, string> = {
  gt: "Greater than (>)",
  gte: "Greater than or equal (>=)",
  lt: "Less than (<)",
  lte: "Less than or equal (<=)",
  eq: "Equal to (=)",
};

const OPERATOR_SYMBOLS: Record<AlertOperator, string> = {
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  eq: "=",
};

/** Static mirror of backend CONDITIONS for instant selects and offline/error fallback. */
export const DEFAULT_CONDITIONS: ConditionDescriptor[] = [
  {
    key: "agent_offline_count",
    label: "Offline agents",
    unit: "agents",
    default_operator: "gte",
    default_threshold: 1.0,
    needs_agent: false,
    fields_help: "Counts non-disabled agents whose computed liveness is offline or never_connected.",
  },
  {
    key: "stale_agent_count",
    label: "Stale agents",
    unit: "agents",
    default_operator: "gte",
    default_threshold: 1.0,
    needs_agent: false,
    fields_help: "Counts non-disabled agents whose liveness status is stale.",
  },
  {
    key: "directive_pending_count",
    label: "Pending directives",
    unit: "directives",
    default_operator: "gte",
    default_threshold: 3.0,
    needs_agent: false,
    fields_help: "Counts directives still in status pending (optionally for a target agent).",
  },
  {
    key: "directive_oldest_wait_minutes",
    label: "Oldest pending directive wait",
    unit: "minutes",
    default_operator: "gt",
    default_threshold: 15.0,
    needs_agent: false,
    fields_help: "Minutes since the oldest pending directive was created (0 when none).",
  },
  {
    key: "task_stuck_count",
    label: "Stuck in-progress tasks",
    unit: "tasks",
    default_operator: "gte",
    default_threshold: 1.0,
    needs_agent: false,
    fields_help: "Counts tasks in_progress for over 2 hours; threshold compares that count.",
  },
  {
    key: "approval_pending_count",
    label: "Pending approvals",
    unit: "approvals",
    default_operator: "gte",
    default_threshold: 3.0,
    needs_agent: false,
    fields_help: "Total approvals currently in status pending.",
  },
  {
    key: "approval_oldest_wait_hours",
    label: "Oldest pending approval wait",
    unit: "hours",
    default_operator: "gt",
    default_threshold: 4.0,
    needs_agent: false,
    fields_help: "Hours since the oldest pending approval was requested (0 when none).",
  },
  {
    key: "unassigned_queued_tasks",
    label: "Unassigned queued tasks",
    unit: "tasks",
    default_operator: "gt",
    default_threshold: 5.0,
    needs_agent: false,
    fields_help: "Counts queued tasks with no assigned agent.",
  },
];

export const FALLBACK_CONDITIONS = DEFAULT_CONDITIONS;

export function conditionByKey(
  key: string | null | undefined,
  descriptors?: ConditionDescriptor[],
): ConditionDescriptor | undefined {
  const list = descriptors && descriptors.length ? descriptors : DEFAULT_CONDITIONS;
  return list.find((item) => item.key === key) ?? DEFAULT_CONDITIONS.find((item) => item.key === key);
}

export function operatorSymbol(operator: string | null | undefined): string {
  return OPERATOR_SYMBOLS[operator as AlertOperator] ?? String(operator || "?");
}

export function operatorLabel(operator: string | null | undefined): string {
  return OPERATOR_LABELS[operator as AlertOperator] ?? String(operator || "Unknown operator");
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

export function formatThresholdExpression(
  condition: string,
  operator: string,
  threshold: number,
  descriptors?: ConditionDescriptor[],
): string {
  const symbol = operatorSymbol(operator);
  const thresholdText = Number.isFinite(threshold) ? formatNumber(threshold) : "—";
  const spec = conditionByKey(condition, descriptors);
  const unit = spec?.unit ?? "items";
  return `${symbol} ${thresholdText} ${unit}`;
}

export function isValidFiniteThreshold(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "string" || !value.trim()) return false;
  const parsed = Number(value);
  return Number.isFinite(parsed);
}

export function isValidWebhookUrlInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.username || url.password || trimmed.includes("@")) return false;
    if (url.hash || trimmed.includes("#")) return false;
    const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
    if (!host || host === "metadata.google.internal" || host.endsWith(".metadata.google.internal")) return false;
    if (/^169\.254\./.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

export function formatDryRunSummary(
  result?: Partial<Pick<AlertDryRunResult, "explanation" | "observed_value" | "operator" | "threshold" | "matched">> | null,
): string {
  if (!result) return "No dry-run result yet.";
  if (typeof result.explanation === "string" && result.explanation.trim()) {
    return result.explanation.trim();
  }
  const hasNumbers = Number.isFinite(result.observed_value) && Number.isFinite(result.threshold);
  if (hasNumbers) {
    const outcome = result.matched === false ? "condition would not fire" : "condition would fire";
    return `Observed ${result.observed_value} (operator ${operatorSymbol(result.operator)} threshold ${result.threshold}); ${outcome}.`;
  }
  if (typeof result.matched === "boolean") {
    return `Dry-run finished: condition would ${result.matched ? "" : "not "}fire.`;
  }
  return "No dry-run result yet.";
}

export function deliveryTone(status: string | null | undefined): "accent" | "amber" | "rose" | "neutral" {
  if (status === "sent" || status === "logged") return "accent";
  if (status === "suppressed_cooldown") return "amber";
  if (status === "failed") return "rose";
  return "neutral";
}

export function deliveryStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "sent":
      return "Sent";
    case "logged":
      return "Logged";
    case "suppressed_cooldown":
      return "Suppressed (cooldown)";
    case "failed":
      return "Failed";
    case "dry_run":
      return "Dry-run";
    default:
      return status ? status.replace(/_/g, " ") : "Unknown";
  }
}

export function buildRulesQuery(options: { enabled?: boolean | null; limit?: number; offset?: number } = {}): string {
  const params = new URLSearchParams();
  if (typeof options.enabled === "boolean") params.set("enabled", String(options.enabled));
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  if (options.offset !== undefined) params.set("offset", String(options.offset));
  const query = params.toString();
  return `/api/mc/alerts/rules${query ? `?${query}` : ""}`;
}

export function buildDeliveriesQuery(
  options: { rule_id?: string | null; limit?: number; offset?: number } = {},
): string {
  const parts: string[] = [];
  if (options.rule_id && options.rule_id.trim()) {
    parts.push(`rule_id=${encodeURIComponent(options.rule_id.trim())}`);
  }
  const limit = options.limit !== undefined && options.limit >= 1 ? options.limit : 50;
  const offset = options.offset !== undefined && options.offset >= 0 ? options.offset : 0;
  parts.push(`limit=${limit}`, `offset=${offset}`);
  return `/api/mc/alerts/deliveries?${parts.join("&")}`;
}

const ruleUrl = (id: string) => `/api/mc/alerts/rules/${encodeURIComponent(id)}`;

export const alertsApi = {
  conditions: () => apiFetch<ListResult<ConditionDescriptor>>("/api/mc/alerts/conditions"),
  listRules: (options: { enabled?: boolean | null; limit?: number; offset?: number } = {}) =>
    apiFetch<ListResult<AlertRule>>(buildRulesQuery(options)),
  getRule: (id: string) => apiFetch<AlertRule>(ruleUrl(id)),
  createRule: (input: AlertRuleInput) => apiFetch<AlertRule>("/api/mc/alerts/rules", { method: "POST", body: input }),
  updateRule: (id: string, input: AlertRulePatch) =>
    apiFetch<AlertRule>(ruleUrl(id), { method: "PATCH", body: input }),
  deleteRule: (id: string) => apiFetch<void>(ruleUrl(id), { method: "DELETE" }),
  dryRun: (input: AlertDryRunRequest) =>
    apiFetch<AlertDryRunResult>("/api/mc/alerts/dry-run", { method: "POST", body: input }),
  dryRunRule: (id: string) =>
    apiFetch<AlertDryRunResult>(`${ruleUrl(id)}/dry-run`, { method: "POST" }),
  evaluate: (ruleIds?: string[]) =>
    apiFetch<AlertEvaluateResult>("/api/mc/alerts/evaluate", {
      method: "POST",
      body: ruleIds ? { rule_ids: ruleIds } : {},
    }),
  testWebhook: (id: string) =>
    apiFetch<AlertWebhookTestResult>(`${ruleUrl(id)}/test-webhook`, { method: "POST" }),
  deliveries: (options: { rule_id?: string | null; limit?: number; offset?: number } = {}) =>
    apiFetch<ListResult<AlertDelivery>>(buildDeliveriesQuery(options)),
};
