/** Pure helpers and shared types for Spend Budgets & Caps (W32). */

export interface PolicyStatusInfo {
  policy_id?: string;
  name?: string;
  scope_type?: string;
  scope_id?: string;
  scope_name?: string | null;
  enabled?: boolean;
  action_on_exceed?: string;
  daily_limit_usd?: number | null;
  monthly_limit_usd?: number | null;
  daily_token_limit?: number | null;
  monthly_token_limit?: number | null;
  daily_used_usd?: number;
  monthly_used_usd?: number;
  daily_tokens?: number;
  monthly_tokens?: number;
  usage_ratio?: number;
  max_ratio?: number;
  exceeded?: boolean;
  warning?: boolean;
  status?: string;
  projected_monthly_usd?: number;
  daily_burn_rate_usd_per_hour?: number;
  projected_exhaust_hours?: number | null;
}

export interface BudgetPolicyItem {
  id: string;
  name: string;
  scope_type: string;
  scope_id: string;
  scope_name?: string | null;
  daily_limit_usd: number | null;
  monthly_limit_usd: number | null;
  daily_token_limit: number | null;
  monthly_token_limit: number | null;
  action_on_exceed: string;
  alert_webhook_url?: string | null;
  notify_on_exceed?: boolean;
  last_alerted_at?: string | null;
  enabled: boolean;
  created_at?: string;
  updated_at?: string;
  status?: PolicyStatusInfo;
  daily_used_usd?: number;
  monthly_used_usd?: number;
  daily_tokens?: number;
  monthly_tokens?: number;
  exceeded?: boolean;
  warning?: boolean;
}

export interface SpendPoint {
  date: string;
  cost_usd: number;
  tokens: number;
}

export interface BudgetOverall {
  daily_spent_usd: number;
  monthly_spent_usd: number;
  daily_tokens: number;
  monthly_tokens: number;
  active_policies: number;
  exceeded_policies: number;
}

export interface BudgetStatusPayload {
  overall: BudgetOverall;
  series: SpendPoint[];
  policies: PolicyStatusInfo[];
}

export interface BudgetFormValues {
  name: string;
  scope_type: string;
  scope_id: string;
  daily_limit_usd: string | number | null;
  monthly_limit_usd: string | number | null;
  daily_token_limit: string | number | null;
  monthly_token_limit: string | number | null;
  action_on_exceed: string;
  alert_webhook_url: string;
}

export interface LimitUtilization {
  ratio: number;
  percent: number;
  label: string;
  used: number | null;
  limit: number | null;
}

/**
 * Format USD with smart precision: >= $0.01 uses 2 decimals; tiny non-zero
 * amounts (< $0.01) use up to 4 decimals so small real spend never renders as $0.00.
 */
export function formatUsd(value: number | null | undefined): string {
  const n = value === null || value === undefined ? Number.NaN : Number(value);
  if (!Number.isFinite(n)) return "$0.00";
  const tiny = Math.abs(n) > 0 && Math.abs(n) < 0.01;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: tiny ? 4 : 2,
  }).format(n);
}

/** Grouped integer formatting for token counts. */
export function formatTokens(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "0";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Number(value));
}

/** Highest utilized limit ratio (used/limit) and binding limit label. */
function nestedStatus(policy: BudgetPolicyItem | PolicyStatusInfo): PolicyStatusInfo | undefined {
  const candidate = (policy as BudgetPolicyItem).status;
  return candidate && typeof candidate === "object" ? candidate : undefined;
}

export function limitUtilization(policy: BudgetPolicyItem | PolicyStatusInfo): LimitUtilization {
  const status = nestedStatus(policy);
  const pick = <T,>(primary: T | undefined, fallback: T | undefined): T | undefined =>
    primary !== undefined && primary !== null ? primary : fallback;

  const candidates: Array<{
    label: string;
    used: number | null;
    limit: number | null;
    ratio: number;
  }> = [
    {
      label: "Daily spend",
      used: pick(policy.daily_used_usd, status?.daily_used_usd) ?? 0,
      limit: policy.daily_limit_usd ?? null,
      ratio: 0,
    },
    {
      label: "Monthly spend",
      used: pick(policy.monthly_used_usd, status?.monthly_used_usd) ?? 0,
      limit: policy.monthly_limit_usd ?? null,
      ratio: 0,
    },
    {
      label: "Daily tokens",
      used: pick(policy.daily_tokens, status?.daily_tokens) ?? 0,
      limit: policy.daily_token_limit ?? null,
      ratio: 0,
    },
    {
      label: "Monthly tokens",
      used: pick(policy.monthly_tokens, status?.monthly_tokens) ?? 0,
      limit: policy.monthly_token_limit ?? null,
      ratio: 0,
    },
  ];

  let best: LimitUtilization = { ratio: 0, percent: 0, label: "No limit configured", used: null, limit: null };
  for (const c of candidates) {
    const limit = c.limit === undefined || c.limit === null ? null : Number(c.limit);
    if (limit === null || !Number.isFinite(limit) || limit <= 0) continue;
    const used = Number(c.used ?? 0);
    const ratio = used / limit;
    if (best.limit === null || ratio > best.ratio) {
      best = {
        ratio,
        percent: Math.round(ratio * 1000) / 10,
        label: c.label,
        used,
        limit,
      };
    }
  }
  return best;
}

/** Status badge text: Exceeded, Warning or OK. */
export function policyStatusLabel(policy: BudgetPolicyItem | PolicyStatusInfo): "Exceeded" | "Warning" | "OK" {
  const nested = nestedStatus(policy);
  const flat = policy as PolicyStatusInfo;
  if (nested?.exceeded || flat.exceeded || nested?.status === "exceeded" || flat.status === "exceeded") return "Exceeded";
  if (nested?.warning || flat.warning || nested?.status === "warning" || flat.status === "warning") return "Warning";
  return "OK";
}

/**
 * Normalize bar heights to `maxHeight` (default 120 SVG units).
 * Zero spend -> 0; non-zero spend gets at least `minHeight` (default 2px).
 */
export function barHeights(
  series: Array<SpendPoint | number>,
  maxHeight = 120,
  minHeight = 2,
): number[] {
  const costs = series.map((item) => {
    const n = typeof item === "number" ? item : Number(item?.cost_usd ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  });
  const max = costs.reduce((acc, c) => Math.max(acc, c), 0);
  if (max <= 0) return costs.map(() => 0);
  return costs.map((cost) => {
    if (cost <= 0) return 0;
    return Math.round(Math.max(minHeight, (cost / max) * maxHeight) * 100) / 100;
  });
}

/** Deterministic "MM/DD" label from YYYY-MM-DD without timezone shifts. */
export function shortDayLabel(isoDate: string): string {
  const parts = String(isoDate || "").split("-");
  if (parts.length !== 3) return String(isoDate || "");
  return `${parts[1]}/${parts[2]}`;
}

/** Project full-month USD spend from month-to-date spend at a given UTC instant. */
export function projectMonthSpend(monthlySpentUsd: number, now: Date = new Date()): number {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const monthStartMs = Date.UTC(year, month, 1, 0, 0, 0, 0);
  const elapsedDays = Math.max((now.getTime() - monthStartMs) / 86400000, 1 / 1440);
  const projected = (Number(monthlySpentUsd) || 0) / elapsedDays * daysInMonth;
  return Math.round(projected * 1e6) / 1e6;
}

/** Validate budget form values; returns error message string or null when valid. */
export function validateBudgetForm(form: Partial<BudgetFormValues>): string | null {
  if (!form.name || !String(form.name).trim()) return "Budget name is required";
  if (!form.scope_id || !String(form.scope_id).trim()) return "Select a project or agent for this budget";

  const limitSpecs: Array<{ key: keyof BudgetFormValues; label: string; integer?: boolean }> = [
    { key: "daily_limit_usd", label: "Daily USD limit" },
    { key: "monthly_limit_usd", label: "Monthly USD limit" },
    { key: "daily_token_limit", label: "Daily token limit", integer: true },
    { key: "monthly_token_limit", label: "Monthly token limit", integer: true },
  ];

  let hasPositive = false;
  for (const spec of limitSpecs) {
    const raw = form[spec.key];
    if (raw === null || raw === undefined || String(raw).trim() === "") continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return `${spec.label} must be a non-negative number`;
    if (spec.integer && !Number.isInteger(n)) return `${spec.label} must be a whole number`;
    if (n > 0) hasPositive = true;
  }
  if (!hasPositive) return "At least one positive budget limit is required";

  const webhook = form.alert_webhook_url ? String(form.alert_webhook_url).trim() : "";
  if (webhook && !/^https?:\/\/[^\s]+$/i.test(webhook)) {
    return "Webhook URL must start with http:// or https://";
  }
  return null;
}

/** Human-friendly dry-run/test result text that never echoes URL query secrets. */
export function webhookResultText(result: Record<string, unknown> | null | undefined): string {
  if (!result || typeof result !== "object") return "No webhook result returned";
  if (result.dry_run === true) {
    if (result.would_send) {
      const host = typeof result.url_host === "string" && result.url_host ? result.url_host : "configured host";
      return `Dry run: would send alert webhook to ${host}`;
    }
    return typeof result.message === "string" ? result.message : "No alert webhook configured on this budget";
  }
  if (result.ok === true) {
    return `Webhook delivered (HTTP ${result.status_code ?? 200})`;
  }
  return `Webhook delivery failed${result.status_code ? ` (HTTP ${result.status_code})` : ""}`;
}
