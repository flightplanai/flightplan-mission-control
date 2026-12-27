"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BellRing, Plus, RefreshCw, Wallet } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import {
  barHeights,
  formatTokens,
  formatUsd,
  limitUtilization,
  policyStatusLabel,
  projectMonthSpend,
  shortDayLabel,
  validateBudgetForm,
  webhookResultText,
  type BudgetFormValues,
  type BudgetPolicyItem,
  type BudgetStatusPayload,
} from "@/lib/budgets";
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
} from "@/components/ui";

interface NamedItem {
  id: string;
  name: string;
}

interface ListEnvelope<T> {
  items?: T[];
  total?: number;
}

interface CheckResult {
  checked: number;
  exceeded: number;
  alerted: number;
  event_deliveries: number;
}

const DEFAULT_FORM: BudgetFormValues = {
  name: "",
  scope_type: "project",
  scope_id: "",
  daily_limit_usd: "",
  monthly_limit_usd: "",
  daily_token_limit: "",
  monthly_token_limit: "",
  action_on_exceed: "pause",
  alert_webhook_url: "",
};

function itemsOf<T>(data: T[] | ListEnvelope<T> | null | undefined): T[] {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  return Array.isArray(data.items) ? data.items : [];
}

function toNumberOrNull(value: string | number | null): number | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function limitText(value: number | null | undefined): string {
  return value === null || value === undefined ? "No cap" : formatUsd(value);
}

function badgeClasses(kind: "exceeded" | "warning" | "ok"): string {
  if (kind === "exceeded") return "border-rose-400/30 bg-rose-400/10 text-rose-200";
  if (kind === "warning") return "border-amber-400/30 bg-amber-400/10 text-amber-200";
  return "border-sky-400/30 bg-sky-400/10 text-sky-200";
}

export default function BudgetsPage() {
  const [policies, setPolicies] = useState<BudgetPolicyItem[]>([]);
  const [statusData, setStatusData] = useState<BudgetStatusPayload | null>(null);
  const [projects, setProjects] = useState<NamedItem[]>([]);
  const [agents, setAgents] = useState<NamedItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<BudgetFormValues>(DEFAULT_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notifyOnExceed, setNotifyOnExceed] = useState(true);

  const [webhookResults, setWebhookResults] = useState<Record<string, string>>({});
  const [webhookBusy, setWebhookBusy] = useState<Record<string, boolean>>({});

  const [pendingDelete, setPendingDelete] = useState<BudgetPolicyItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadAll = useCallback(async () => {
    const [listData, status, projData, agentData] = await Promise.all([
      apiFetch<BudgetPolicyItem[] | ListEnvelope<BudgetPolicyItem>>("/api/mc/budgets"),
      apiFetch<BudgetStatusPayload>("/api/mc/budgets/status"),
      apiFetch<NamedItem[] | ListEnvelope<NamedItem>>("/api/mc/projects").catch(() => ({ items: [] })),
      apiFetch<NamedItem[] | ListEnvelope<NamedItem>>("/api/mc/agents").catch(() => ({ items: [] })),
    ]);
    setPolicies(itemsOf(listData));
    setStatusData(status);
    setProjects(itemsOf(projData).map((p) => ({ id: p.id, name: p.name })));
    setAgents(itemsOf(agentData).map((a) => ({ id: a.id, name: a.name })));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadAll()
      .catch((err: unknown) => {
        if (!cancelled) setPageError(errorMessage(err, "Could not load budgets and spend analytics."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadAll]);

  const scopeOptions = form.scope_type === "agent" ? agents : projects;

  const openCreate = () => {
    const defaultScopeId = (form.scope_type === "agent" ? agents : projects)[0]?.id || projects[0]?.id || "";
    const defaultType = projects.length > 0 || agents.length === 0 ? "project" : "agent";
    const finalScopeId =
      defaultType === "project" ? projects[0]?.id || defaultScopeId : agents[0]?.id || defaultScopeId;
    setEditingId(null);
    setForm({
      ...DEFAULT_FORM,
      scope_type: defaultType,
      scope_id: defaultType === form.scope_type ? form.scope_id || defaultScopeId : finalScopeId,
    });
    setNotifyOnExceed(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (policy: BudgetPolicyItem) => {
    const numStr = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
    setEditingId(policy.id);
    setForm({
      name: policy.name,
      scope_type: policy.scope_type === "agent" ? "agent" : "project",
      scope_id: policy.scope_id,
      daily_limit_usd: numStr(policy.daily_limit_usd),
      monthly_limit_usd: numStr(policy.monthly_limit_usd),
      daily_token_limit: numStr(policy.daily_token_limit),
      monthly_token_limit: numStr(policy.monthly_token_limit),
      action_on_exceed: policy.action_on_exceed === "review" ? "review" : "pause",
      alert_webhook_url: policy.alert_webhook_url || "",
    });
    setNotifyOnExceed(policy.notify_on_exceed !== false);
    setFormError(null);
    setModalOpen(true);
  };

  const handleScopeTypeChange = (nextType: string) => {
    const nextList = nextType === "agent" ? agents : projects;
    setForm((prev) => ({
      ...prev,
      scope_type: nextType,
      scope_id: prev.scope_type === nextType && prev.scope_id ? prev.scope_id : nextList[0]?.id || "",
    }));
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationError = validateBudgetForm(form);
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      if (editingId) {
        await apiFetch(`/api/mc/budgets/${encodeURIComponent(editingId)}`, {
          method: "PATCH",
          body: {
            name: form.name.trim(),
            daily_limit_usd: toNumberOrNull(form.daily_limit_usd),
            monthly_limit_usd: toNumberOrNull(form.monthly_limit_usd),
            daily_token_limit: toNumberOrNull(form.daily_token_limit),
            monthly_token_limit: toNumberOrNull(form.monthly_token_limit),
            action_on_exceed: form.action_on_exceed,
            alert_webhook_url: form.alert_webhook_url.trim() || null,
            notify_on_exceed: notifyOnExceed,
          },
        });
      } else {
        await apiFetch("/api/mc/budgets", {
          method: "POST",
          body: {
            name: form.name.trim(),
            scope_type: form.scope_type,
            scope_id: form.scope_id,
            daily_limit_usd: toNumberOrNull(form.daily_limit_usd),
            monthly_limit_usd: toNumberOrNull(form.monthly_limit_usd),
            daily_token_limit: toNumberOrNull(form.daily_token_limit),
            monthly_token_limit: toNumberOrNull(form.monthly_token_limit),
            action_on_exceed: form.action_on_exceed,
            alert_webhook_url: form.alert_webhook_url.trim() || null,
            notify_on_exceed: notifyOnExceed,
          },
        });
      }
      setModalOpen(false);
      await loadAll();
    } catch (err) {
      setFormError(errorMessage(err, "Could not save the budget policy."));
    } finally {
      setSaving(false);
    }
  };

  const handleCheckNow = async () => {
    setChecking(true);
    setPageError(null);
    try {
      const result = await apiFetch<CheckResult>("/api/mc/budgets/check", {
        method: "POST",
        body: {},
      });
      setCheckResult(result);
      await loadAll();
    } catch (err) {
      setPageError(errorMessage(err, "Budget check failed."));
    } finally {
      setChecking(false);
    }
  };

  const handleTestWebhook = async (policy: BudgetPolicyItem) => {
    setWebhookBusy((prev) => ({ ...prev, [policy.id]: true }));
    try {
      const result = await apiFetch<Record<string, unknown>>(
        `/api/mc/budgets/${encodeURIComponent(policy.id)}/test-webhook`,
        { method: "POST", body: { dry_run: true } },
      );
      setWebhookResults((prev) => ({ ...prev, [policy.id]: webhookResultText(result) }));
    } catch (err) {
      setWebhookResults((prev) => ({
        ...prev,
        [policy.id]: errorMessage(err, "Webhook dry-run failed."),
      }));
    } finally {
      setWebhookBusy((prev) => ({ ...prev, [policy.id]: false }));
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/mc/budgets/${encodeURIComponent(pendingDelete.id)}`, {
        method: "DELETE",
      });
      setPendingDelete(null);
      await loadAll();
    } catch (err) {
      setPageError(errorMessage(err, "Could not delete the budget policy."));
    } finally {
      setDeleting(false);
    }
  };

  const overall = statusData?.overall;
  const series = statusData?.series ?? [];
  const heights = barHeights(series, 120);
  const projectedOverall = projectMonthSpend(overall?.monthly_spent_usd ?? 0);

  return (
    <div data-testid="budgets-page" className="min-w-0 space-y-6">
      <PageHeader
        eyebrow="Spend governance"
        title="Budgets & spend caps"
        description="Set daily and monthly USD or token budgets per project or agent from real usage events. Hard pause caps stop new task creation, claims and auto-dispatch on breach; review caps hold new tasks in review."
        actions={
          <>
            <Button
              type="button"
              variant="secondary"
              data-testid="budget-check-now-button"
              onClick={() => void handleCheckNow()}
              disabled={checking}
            >
              <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} aria-hidden />
              {checking ? "Checking…" : "Run budget check"}
            </Button>
            <Button type="button" data-testid="budget-create-open" onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden />
              New budget
            </Button>
          </>
        }
      />

      {checkResult && (
        <div
          data-testid="budget-check-summary"
          className="rounded-xl border border-sky-400/25 bg-sky-400/[0.07] px-4 py-3 text-sm text-sky-100"
          role="status"
        >
          Checked {checkResult.checked} policies — {checkResult.exceeded} exceeded
          {checkResult.alerted > 0 ? ` · ${checkResult.alerted} alert(s) sent` : ""}
        </div>
      )}

      {pageError && <Alert tone="error">{pageError}</Alert>}

      {loading ? (
        <Card>
          <LoadingState label="Loading budgets" />
        </Card>
      ) : (
        <>
          <section data-testid="budget-kpis" aria-label="Spend key metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="mc-card min-w-0 p-4 sm:p-5">
              <p className="mc-label">Today spend</p>
              <p className="mt-2 text-2xl font-semibold text-ink">{formatUsd(overall?.daily_spent_usd ?? 0)}</p>
              <p className="mt-1 text-xs text-faint">{formatTokens(overall?.daily_tokens ?? 0)} tokens today</p>
            </div>
            <div className="mc-card min-w-0 p-4 sm:p-5">
              <p className="mc-label">Month spend</p>
              <p className="mt-2 text-2xl font-semibold text-ink">{formatUsd(overall?.monthly_spent_usd ?? 0)}</p>
              <p className="mt-1 text-xs text-faint">{formatTokens(overall?.monthly_tokens ?? 0)} tokens this month</p>
            </div>
            <div className="mc-card min-w-0 p-4 sm:p-5">
              <p className="mc-label">Projected month spend</p>
              <p className="mt-2 text-2xl font-semibold text-sky-200">{formatUsd(projectedOverall)}</p>
              <p className="mt-1 text-xs text-faint">Linear projection of current month-to-date burn</p>
            </div>
            <div className="mc-card min-w-0 p-4 sm:p-5">
              <p className="mc-label">Active / exceeded budgets</p>
              <p className="mt-2 text-2xl font-semibold text-ink">
                {overall?.active_policies ?? 0} / {overall?.exceeded_policies ?? 0}
              </p>
              <p className="mt-1 text-xs text-faint">Enabled caps compared with breached caps</p>
            </div>
          </section>

          <Card>
            <CardHeader
              title="14-day spend"
              description="Daily USD spend across all reported model usage events over the last 14 UTC days."
              action={<span className="text-xs text-sky-200">{formatUsd(overall?.daily_spent_usd ?? 0)} today</span>}
            />
            <CardBody>
              <div className="w-full min-w-0 overflow-hidden">
                <svg
                  data-testid="budget-spend-chart"
                  role="img"
                  aria-label="14 day spend chart"
                  viewBox="0 0 700 170"
                  className="h-auto w-full"
                >
                  <line x1="42" y1="136" x2="700" y2="136" stroke="rgba(148,163,184,0.2)" strokeWidth="1" />
                  <line x1="42" y1="76" x2="700" y2="76" stroke="rgba(148,163,184,0.08)" strokeWidth="1" strokeDasharray="4 4" />
                  <line x1="42" y1="16" x2="700" y2="16" stroke="rgba(148,163,184,0.08)" strokeWidth="1" strokeDasharray="4 4" />
                  <text x="4" y="20" fontSize="9" fill="#94a3b8">{formatUsd(Math.max(...series.map((s) => s.cost_usd || 0), 0))}</text>
                  <text x="4" y="80" fontSize="9" fill="#64748b">{formatUsd(Math.max(...series.map((s) => s.cost_usd || 0), 0) / 2)}</text>
                  {(series.length > 0
                    ? series
                    : Array.from({ length: 14 }, (_, i) => ({ date: `d${i}`, cost_usd: 0, tokens: 0 }))
                  ).map((point, index) => {
                    const slot = 656 / 14;
                    const barW = 28;
                    const x = 44 + index * slot + (slot - barW) / 2;
                    const h = heights[index] ?? 0;
                    const y = 136 - h;
                    return (
                      <g key={`${point.date}-${index}`}>
                        <rect
                          data-testid="budget-bar"
                          x={x}
                          y={y}
                          width={barW}
                          height={h}
                          rx={4}
                          fill={h >= 120 ? "#38bdf8" : "#0ea5e9"}
                        />
                        <text
                          x={44 + index * slot + slot / 2}
                          y={156}
                          textAnchor="middle"
                          fontSize="10"
                          fill="#94a3b8"
                        >
                          {point.date.length === 10 ? shortDayLabel(point.date) : point.date}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
              {series.every((s) => (s.cost_usd || 0) === 0) && (
                <p className="mt-2 text-xs text-faint">No model spend recorded in the last 14 days.</p>
              )}
            </CardBody>
          </Card>

          <section aria-label="Budget policies" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Budget policies ({policies.length})</h2>
            </div>

            {policies.length === 0 ? (
              <EmptyState
                icon={<Wallet className="h-5 w-5" aria-hidden />}
                title="No budget policies yet"
                description="Create a project or agent budget to cap USD or token spend and alert your team on breach."
                action={
                  <Button type="button" onClick={openCreate}>
                    Create first budget
                  </Button>
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                {policies.map((policy) => {
                  const st = policy.status;
                  const util = limitUtilization(policy);
                  const statusLabel = policyStatusLabel(policy);
                  const badgeKind =
                    statusLabel === "Exceeded" ? "exceeded" : statusLabel === "Warning" ? "warning" : "ok";
                  const barColor =
                    badgeKind === "exceeded"
                      ? "bg-rose-400"
                      : badgeKind === "warning"
                        ? "bg-amber-300"
                        : "bg-sky-400";
                  return (
                    <article
                      key={policy.id}
                      data-testid="budget-policy-card"
                      className="mc-card flex min-w-0 flex-col gap-4 p-4 sm:p-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="break-words text-base font-semibold text-ink">{policy.name}</h3>
                            {!policy.enabled && (
                              <span className="rounded-full border border-line/20 px-2 py-0.5 text-[11px] text-muted">
                                Disabled
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                            <span className="inline-flex items-center rounded-full border border-cyan-400/25 bg-cyan-400/10 px-2 py-0.5 font-medium text-cyan-200">
                              {policy.scope_type === "agent" ? "Agent" : "Project"}
                            </span>
                            <span className="break-words text-ink">
                              {st?.scope_name || policy.scope_name || policy.scope_id}
                            </span>
                          </div>
                        </div>
                        <span
                          data-testid="budget-status-badge"
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${badgeClasses(badgeKind)}`}
                        >
                          {statusLabel === "Exceeded" && <AlertTriangle className="h-3.5 w-3.5" aria-hidden />}
                          {statusLabel}
                        </span>
                      </div>

                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-muted">Highest utilization · {util.label}</span>
                          <span className="font-medium text-ink">
                            {Number.isFinite(util.percent) ? `${util.percent}%` : "0%"}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800/70">
                          <div
                            className={`h-full rounded-full ${barColor}`}
                            style={{ width: `${Math.min(100, Math.max(0, (util.ratio || 0) * 100))}%` }}
                          />
                        </div>
                      </div>

                      <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                        <div className="rounded-lg border border-line/10 bg-surface/50 p-2.5">
                          <dt className="text-faint">Daily spend / cap</dt>
                          <dd className="mt-1 break-words font-medium text-ink">
                            {formatUsd(st?.daily_used_usd ?? 0)} / {limitText(policy.daily_limit_usd)}
                          </dd>
                        </div>
                        <div className="rounded-lg border border-line/10 bg-surface/50 p-2.5">
                          <dt className="text-faint">Monthly spend / cap</dt>
                          <dd className="mt-1 break-words font-medium text-ink">
                            {formatUsd(st?.monthly_used_usd ?? 0)} / {limitText(policy.monthly_limit_usd)}
                          </dd>
                        </div>
                        <div className="rounded-lg border border-line/10 bg-surface/50 p-2.5">
                          <dt className="text-faint">Daily / monthly tokens</dt>
                          <dd className="mt-1 break-words font-medium text-ink">
                            {formatTokens(st?.daily_tokens ?? 0)}
                            {policy.daily_token_limit != null ? ` / ${formatTokens(policy.daily_token_limit)}` : ""}
                            {" · "}
                            {formatTokens(st?.monthly_tokens ?? 0)}
                            {policy.monthly_token_limit != null ? ` / ${formatTokens(policy.monthly_token_limit)}` : ""}
                          </dd>
                        </div>
                        <div className="rounded-lg border border-line/10 bg-surface/50 p-2.5">
                          <dt className="text-faint">Projected monthly spend</dt>
                          <dd className="mt-1 break-words font-medium text-sky-200">
                            {formatUsd(st?.projected_monthly_usd ?? 0)}
                          </dd>
                        </div>
                      </dl>

                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                            policy.action_on_exceed === "review"
                              ? "border-amber-400/30 bg-amber-400/10 text-amber-200"
                              : "border-sky-400/30 bg-sky-400/10 text-sky-200"
                          }`}
                        >
                          {policy.action_on_exceed === "review" ? "Review hold" : "Pause"}
                        </span>
                        <span className="text-xs text-faint">
                          {policy.notify_on_exceed === false ? "Breach notifications off" : "Breach alerts on"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          data-testid="budget-edit-button"
                          onClick={() => openEdit(policy)}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          data-testid="budget-test-webhook-button"
                          onClick={() => void handleTestWebhook(policy)}
                          disabled={Boolean(webhookBusy[policy.id])}
                        >
                          <BellRing className="h-3.5 w-3.5" aria-hidden />
                          {webhookBusy[policy.id] ? "Testing…" : "Test webhook"}
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          data-testid="budget-delete-button"
                          onClick={() => setPendingDelete(policy)}
                        >
                          Delete
                        </Button>
                      </div>

                      {webhookResults[policy.id] && (
                        <div
                          data-testid="budget-webhook-result"
                          className="rounded-lg border border-sky-400/20 bg-sky-400/[0.06] px-3 py-2 text-xs leading-relaxed text-sky-100 break-words"
                          role="status"
                        >
                          {webhookResults[policy.id]}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      <Modal
        open={modalOpen}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
        title={editingId ? "Edit budget" : "New budget"}
        description="Limits left blank are unlimited. At least one positive USD or token limit is required."
        testId="budget-form-modal"
        busy={saving}
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {formError && (
            <div
              data-testid="budget-form-error"
              role="alert"
              className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-100 break-words"
            >
              {formError}
            </div>
          )}

          <Field label="Budget name" htmlFor="budget-name" required>
            <Input
              id="budget-name"
              data-testid="budget-name-input"
              value={form.name}
              maxLength={200}
              placeholder="e.g. Production daily cap"
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Scope type" htmlFor="budget-scope-type" required>
              <Select
                id="budget-scope-type"
                data-testid="budget-scope-type-select"
                value={form.scope_type}
                disabled={Boolean(editingId)}
                onChange={(e) => handleScopeTypeChange(e.target.value)}
              >
                <option value="project">Project</option>
                <option value="agent">Agent</option>
              </Select>
            </Field>
            <Field label={form.scope_type === "agent" ? "Agent" : "Project"} htmlFor="budget-scope-id" required>
              <Select
                id="budget-scope-id"
                data-testid="budget-scope-id-select"
                value={form.scope_id}
                disabled={Boolean(editingId)}
                onChange={(e) => setForm((f) => ({ ...f, scope_id: e.target.value }))}
              >
                {scopeOptions.length === 0 && (
                  <option value="">{form.scope_type === "agent" ? "No agents available" : "No projects available"}</option>
                )}
                {scopeOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Daily USD limit" htmlFor="budget-daily-usd" optional>
              <Input
                id="budget-daily-usd"
                data-testid="budget-daily-usd-input"
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                value={form.daily_limit_usd ?? ""}
                placeholder="e.g. 25.00"
                onChange={(e) => setForm((f) => ({ ...f, daily_limit_usd: e.target.value }))}
              />
            </Field>
            <Field label="Monthly USD limit" htmlFor="budget-monthly-usd" optional>
              <Input
                id="budget-monthly-usd"
                data-testid="budget-monthly-usd-input"
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                value={form.monthly_limit_usd ?? ""}
                placeholder="e.g. 500.00"
                onChange={(e) => setForm((f) => ({ ...f, monthly_limit_usd: e.target.value }))}
              />
            </Field>
            <Field label="Daily token limit" htmlFor="budget-daily-tokens" optional>
              <Input
                id="budget-daily-tokens"
                data-testid="budget-daily-tokens-input"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={form.daily_token_limit ?? ""}
                placeholder="e.g. 1000000"
                onChange={(e) => setForm((f) => ({ ...f, daily_token_limit: e.target.value }))}
              />
            </Field>
            <Field label="Monthly token limit" htmlFor="budget-monthly-tokens" optional>
              <Input
                id="budget-monthly-tokens"
                data-testid="budget-monthly-tokens-input"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={form.monthly_token_limit ?? ""}
                placeholder="e.g. 20000000"
                onChange={(e) => setForm((f) => ({ ...f, monthly_token_limit: e.target.value }))}
              />
            </Field>
          </div>

          <Field
            label="Action on exceed"
            htmlFor="budget-action"
            hint="Pause blocks new tasks, claims and auto-dispatch. Review hold routes new tasks to review status."
          >
            <Select
              id="budget-action"
              data-testid="budget-action-select"
              value={form.action_on_exceed}
              onChange={(e) => setForm((f) => ({ ...f, action_on_exceed: e.target.value }))}
            >
              <option value="pause">Pause</option>
              <option value="review">Review hold</option>
            </Select>
          </Field>

          <Field
            label="Alert webhook URL"
            htmlFor="budget-webhook"
            optional
            hint="Optional SSRF-validated HTTPS/HTTP endpoint notified at most once per hour per policy."
          >
            <Input
              id="budget-webhook"
              data-testid="budget-webhook-input"
              type="url"
              value={form.alert_webhook_url}
              placeholder="https://hooks.example.com/budgets"
              onChange={(e) => setForm((f) => ({ ...f, alert_webhook_url: e.target.value }))}
            />
          </Field>

          <label className="flex items-center gap-2.5 text-sm text-ink">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-line/30 bg-surface"
              checked={notifyOnExceed}
              onChange={(e) => setNotifyOnExceed(e.target.checked)}
            />
            Notify on budget exceed (webhook and event bus, 1-hour cooldown)
          </label>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line/10 pt-4">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" data-testid="budget-create-submit" loading={saving}>
              {editingId ? "Save budget" : "Create budget"}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete budget policy"
        description={
          pendingDelete
            ? `Delete budget "${pendingDelete.name}"? Hard-stop caps and alerts for this policy will stop immediately.`
            : undefined
        }
        confirmLabel="Delete budget"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleting) setPendingDelete(null);
        }}
        testId="budget-delete-dialog"
        confirmTestId="budget-delete-confirm"
      />
    </div>
  );
}
