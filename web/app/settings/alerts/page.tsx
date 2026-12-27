"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BellRing, Play, Plus, ShieldCheck } from "lucide-react";
import type { Agent } from "@/lib/types";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useAuth } from "@/components/AppShell";
import {
  DEFAULT_CONDITIONS,
  alertsApi,
  type AlertDryRunResult,
  type AlertDelivery,
  type AlertRule,
  type ConditionDescriptor,
} from "@/lib/alerts";
import { Alert, Button, ConfirmDialog, EmptyState, ErrorState, LiveRegion, LoadingState, PageHeader } from "@/components/ui";
import { AlertRuleCard } from "@/components/alerts/AlertRuleCard";
import { AlertRuleFormModal } from "@/components/alerts/AlertRuleFormModal";
import { DELIVERY_PAGE_SIZE, DeliveryLogPanel } from "@/components/alerts/DeliveryLogPanel";
import { DryRunPanel } from "@/components/alerts/DryRunPanel";

type Banner = { tone: "success" | "info" | "warning" | "error"; text: string } | null;

type DryRunEntry = {
  loading: boolean;
  result: AlertDryRunResult | null;
  error: string | null;
};

export default function AlertSettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const [rules, setRules] = useState<AlertRule[] | null>(null);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [loadingRules, setLoadingRules] = useState(true);
  const [conditions, setConditions] = useState<ConditionDescriptor[]>(DEFAULT_CONDITIONS);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [conditionsSourceNote, setConditionsSourceNote] = useState(false);

  const [deliveries, setDeliveries] = useState<AlertDelivery[] | null>(null);
  const [deliveriesTotal, setDeliveriesTotal] = useState(0);
  const [deliveriesLoading, setDeliveriesLoading] = useState(true);
  const [deliveriesError, setDeliveriesError] = useState<string | null>(null);
  const [ruleFilter, setRuleFilter] = useState("");
  const [deliveryOffset, setDeliveryOffset] = useState(0);

  const [banner, setBanner] = useState<Banner>(null);
  const [modal, setModal] = useState<{ rule: AlertRule | null } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AlertRule | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [dryRuns, setDryRuns] = useState<Record<string, DryRunEntry>>({});
  const [enabledOnly, setEnabledOnly] = useState(false);

  const loadRules = useCallback(async () => {
    setLoadingRules(true);
    try {
      const result = await alertsApi.listRules({ limit: 500 });
      setRules(result.items);
      setRulesError(null);
    } catch (err) {
      setRulesError(errorMessage(err, "Could not load alert rules."));
      setRules((prev) => prev ?? []);
    } finally {
      setLoadingRules(false);
    }
  }, []);

  const loadAuxiliary = useCallback(async () => {
    try {
      const result = await alertsApi.conditions();
      if (result.items.length) {
        setConditions(result.items);
        setConditionsSourceNote(false);
      } else {
        setConditions(DEFAULT_CONDITIONS);
      }
    } catch {
      setConditions(DEFAULT_CONDITIONS);
      setConditionsSourceNote(true);
    }
    try {
      const agentsResult = await api.agents.list();
      setAgents(agentsResult.items ?? []);
    } catch {
      setAgents([]);
    }
  }, []);

  const loadDeliveries = useCallback(async () => {
    setDeliveriesLoading(true);
    try {
      const result = await alertsApi.deliveries({
        rule_id: ruleFilter || null,
        limit: DELIVERY_PAGE_SIZE,
        offset: deliveryOffset,
      });
      setDeliveries(result.items);
      setDeliveriesTotal(result.total);
      setDeliveriesError(null);
    } catch (err) {
      setDeliveriesError(errorMessage(err, "Could not load the delivery log."));
      setDeliveries((prev) => prev ?? []);
    } finally {
      setDeliveriesLoading(false);
    }
  }, [ruleFilter, deliveryOffset]);

  useEffect(() => {
    void loadRules();
    void loadAuxiliary();
  }, [loadRules, loadAuxiliary]);

  useEffect(() => {
    void loadDeliveries();
  }, [loadDeliveries]);

  const agentNameById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent.name])), [agents]);

  const runEvaluate = async (ruleIds?: string[]) => {
    if (!isAdmin || evaluating) return;
    setEvaluating(true);
    setBanner(null);
    try {
      const result = await alertsApi.evaluate(ruleIds);
      setBanner({
        tone: result.failed > 0 ? "warning" : "success",
        text: `Evaluated ${result.evaluated} enabled rule${result.evaluated === 1 ? "" : "s"}: ${result.fired} fired (${result.delivered} delivered/logged, ${result.failed} failed), ${result.suppressed} suppressed by cooldown.`,
      });
      await Promise.all([loadRules(), loadDeliveries()]);
    } catch (err) {
      setBanner({ tone: "error", text: errorMessage(err, "Could not evaluate alert rules.") });
    } finally {
      setEvaluating(false);
    }
  };

  const toggleEnabled = async (rule: AlertRule, enabled: boolean) => {
    if (!isAdmin) return;
    setBusyRuleId(rule.id);
    setBanner(null);
    try {
      const updated = await alertsApi.updateRule(rule.id, { enabled });
      setRules((prev) => (prev ?? []).map((item) => (item.id === updated.id ? updated : item)));
      setBanner({ tone: "info", text: `Rule “${updated.name}” ${enabled ? "enabled" : "disabled"}.` });
    } catch (err) {
      setBanner({ tone: "error", text: errorMessage(err, "Could not update rule.") });
    } finally {
      setBusyRuleId(null);
    }
  };

  const runSavedDryRun = async (rule: AlertRule) => {
    setDryRuns((prev) => ({ ...prev, [rule.id]: { loading: true, result: prev[rule.id]?.result ?? null, error: null } }));
    try {
      const result = await alertsApi.dryRunRule(rule.id);
      setDryRuns((prev) => ({ ...prev, [rule.id]: { loading: false, result, error: null } }));
    } catch (err) {
      setDryRuns((prev) => ({
        ...prev,
        [rule.id]: { loading: false, result: null, error: errorMessage(err, "Dry-run failed.") },
      }));
    }
  };

  const testWebhook = async (rule: AlertRule) => {
    if (!isAdmin) return;
    setBusyRuleId(rule.id);
    setBanner(null);
    try {
      const result = await alertsApi.testWebhook(rule.id);
      setBanner({
        tone: result.ok ? "success" : "warning",
        text: result.ok
          ? `Test webhook delivered for “${rule.name}” (HTTP ${result.http_status ?? 200}).`
          : `Test webhook for “${rule.name}” failed (${result.error || "receiver returned an error"}).`,
      });
      await loadDeliveries();
    } catch (err) {
      setBanner({ tone: "error", text: errorMessage(err, "Could not send test webhook.") });
    } finally {
      setBusyRuleId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await alertsApi.deleteRule(deleteTarget.id);
      setBanner({ tone: "info", text: `Deleted alert rule “${deleteTarget.name}”.` });
      setDeleteTarget(null);
      setDryRuns((prev) => {
        const next = { ...prev };
        delete next[deleteTarget.id];
        return next;
      });
      await Promise.all([loadRules(), loadDeliveries()]);
    } catch (err) {
      setBanner({ tone: "error", text: errorMessage(err, "Could not delete rule.") });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="min-w-0 max-w-full space-y-6" data-testid="alerts-page">
      <PageHeader
        eyebrow="Operations"
        title="Alert rules"
        description="Workspace conditions on allowlisted fields. Dry-run explains matches without sending."
        actions={
          isAdmin ? (
            <>
              <Button variant="secondary" onClick={() => void runEvaluate()} loading={evaluating} data-testid="run-all-enabled">
                <Play className="h-3.5 w-3.5" aria-hidden />
                Run all enabled
              </Button>
              <Button onClick={() => setModal({ rule: null })} data-testid="new-alert-rule">
                <Plus className="h-4 w-4" aria-hidden />
                New alert rule
              </Button>
            </>
          ) : undefined
        }
      />

      <LiveRegion message={banner?.text ?? null} />

      {!isAdmin && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-line/15 bg-raised/30 px-3.5 py-2.5 text-xs text-muted">
          <ShieldCheck className="h-4 w-4 shrink-0 text-accent" aria-hidden />
          <span>
            Read-only workspace view — members can inspect rules, run non-sending Dry-runs and read the delivery log. Only admins can change rules or trigger webhook sends.
          </span>
        </div>
      )}

      {banner && (
        <Alert tone={banner.tone} className="mb-4" data-testid="alerts-banner">
          {banner.text}
        </Alert>
      )}
      {rulesError && rules !== null && <Alert tone="error" className="mb-4">{rulesError}</Alert>}
      {conditionsSourceNote && (
        <p className="mb-4 text-xs text-faint">
          Using the built-in condition catalog while the live condition endpoint is unreachable; Dry-run still checks the server allowlist.
        </p>
      )}

      <section aria-labelledby="alert-rules-list-heading" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="alert-rules-list-heading" className="text-sm font-semibold text-ink">
            Configured rules {rules !== null && <span className="ml-1 font-normal text-muted">({rules.length})</span>}
          </h2>
          {rules && rules.length > 0 && (
            <button
              type="button"
              onClick={() => setEnabledOnly((prev) => !prev)}
              className="text-xs text-muted underline-offset-4 hover:text-accent hover:underline"
            >
              {enabledOnly ? "Show all statuses" : "Show enabled only"}
            </button>
          )}
        </div>

        {rules === null && loadingRules ? (
          <LoadingState label="Loading alert rules" />
        ) : rulesError && (rules === null || rules.length === 0) ? (
          <ErrorState message={rulesError} onRetry={() => void loadRules()} />
        ) : !rules || rules.length === 0 ? (
          <EmptyState
            icon={<BellRing className="h-5 w-5" aria-hidden />}
            title="No alert rules yet"
            description={
              isAdmin
                ? "Create a rule on an allowlisted workspace condition, then use Dry-run to verify it matches what you expect."
                : "No alert rules have been configured by an admin yet. Delivery history will appear below once rules fire."
            }
            action={
              isAdmin ? (
                <Button size="sm" onClick={() => setModal({ rule: null })}>
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  New alert rule
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="space-y-3" data-testid="alert-rules-list">
            {rules
              .filter((rule) => (enabledOnly ? rule.enabled : true))
              .map((rule) => {
                const entry = dryRuns[rule.id];
                return (
                  <li key={rule.id} className="min-w-0">
                    <AlertRuleCard
                      rule={rule}
                      descriptors={conditions}
                      targetAgentName={rule.target_agent_id ? agentNameById.get(rule.target_agent_id) : undefined}
                      isAdmin={isAdmin}
                      busy={busyRuleId === rule.id || evaluating}
                      dryRunActive={Boolean(entry?.result || entry?.loading)}
                      onDryRun={() => void runSavedDryRun(rule)}
                      onToggleEnabled={(enabled) => void toggleEnabled(rule, enabled)}
                      onEdit={() => setModal({ rule })}
                      onDelete={() => setDeleteTarget(rule)}
                      onTestWebhook={() => void testWebhook(rule)}
                      onRunNow={() => void runEvaluate([rule.id])}
                      dryRunContent={
                        <>
                          {entry?.error && (
                            <Alert tone="error" className="mt-3">
                              {entry.error}
                            </Alert>
                          )}
                          <DryRunPanel
                            result={entry?.result ?? null}
                            loading={entry?.loading ?? false}
                            conditionKey={rule.condition}
                            descriptors={conditions}
                            onDismiss={() =>
                              setDryRuns((prev) => {
                                const next = { ...prev };
                                delete next[rule.id];
                                return next;
                              })
                            }
                          />
                        </>
                      }
                    />
                  </li>
                );
              })}
          </ul>
        )}
      </section>

      <DeliveryLogPanel
        deliveries={deliveries}
        total={deliveriesTotal}
        rules={rules ?? []}
        ruleFilter={ruleFilter}
        offset={deliveryOffset}
        loading={deliveriesLoading}
        error={deliveriesError}
        onFilterChange={(nextRuleId) => {
          setRuleFilter(nextRuleId);
          setDeliveryOffset(0);
        }}
        onOffsetChange={setDeliveryOffset}
        onRefresh={() => void loadDeliveries()}
      />

      <AlertRuleFormModal
        open={modal !== null && isAdmin}
        rule={modal?.rule ?? null}
        conditions={conditions}
        agents={agents}
        onClose={() => setModal(null)}
        onSaved={(saved, mode) => {
          setModal(null);
          setBanner({
            tone: "success",
            text: mode === "create" ? `Created alert rule “${saved.name}”.` : `Saved changes to “${saved.name}”.`,
          });
          void loadRules();
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`Delete alert rule “${deleteTarget?.name ?? ""}”?`}
        description="The rule and its recorded delivery history entries will be permanently deleted. This cannot be undone."
        confirmLabel="Delete rule"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
