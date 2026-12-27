"use client";

import { useState } from "react";
import { FlaskConical, Save } from "lucide-react";
import type { Agent } from "@/lib/types";
import { errorMessage } from "@/lib/format";
import {
  ALERT_OPERATORS,
  DEFAULT_CONDITIONS,
  alertsApi,
  conditionByKey,
  isValidFiniteThreshold,
  isValidWebhookUrlInput,
  operatorLabel,
  type AlertDryRunResult,
  type AlertRule,
  type ConditionDescriptor,
} from "@/lib/alerts";
import { Alert, Button, Checkbox, Field, Input, Modal, Select } from "@/components/ui";
import { DryRunPanel } from "./DryRunPanel";

interface FormInitial {
  name: string;
  condition: string;
  operator: string;
  threshold: string;
  target_agent_id: string;
  cooldown_minutes: string;
  webhook_url: string;
  enabled: boolean;
}

export function AlertRuleFormModal({
  open,
  rule,
  conditions,
  agents,
  onClose,
  onSaved,
}: {
  open: boolean;
  rule: AlertRule | null;
  conditions: ConditionDescriptor[];
  agents: Agent[];
  onClose: () => void;
  onSaved: (saved: AlertRule, mode: "create" | "edit") => void;
}) {
  if (!open) return null;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={rule ? `Edit alert rule · ${rule.name}` : "New alert rule"}
      description="Pick an allowlisted workspace condition, preview matches with Dry-run, then save. Saving never sends an alert by itself."
      size="lg"
      testId="alert-rule-form-modal"
    >
      <AlertRuleForm
        key={rule?.id ?? "new"}
        rule={rule}
        conditions={conditions}
        agents={agents}
        onClose={onClose}
        onSaved={onSaved}
      />
    </Modal>
  );
}

function AlertRuleForm({
  rule,
  conditions,
  agents,
  onClose,
  onSaved,
}: {
  rule: AlertRule | null;
  conditions: ConditionDescriptor[];
  agents: Agent[];
  onClose: () => void;
  onSaved: (saved: AlertRule, mode: "create" | "edit") => void;
}) {
  const initialCondition = rule?.condition || conditions[0]?.key || "agent_offline_count";
  const initialSpec = conditionByKey(initialCondition, conditions);
  const [form, setForm] = useState<FormInitial>(() => ({
    name: rule?.name ?? "",
    condition: initialCondition,
    operator: rule?.operator ?? initialSpec?.default_operator ?? "gte",
    threshold: String(rule?.threshold ?? initialSpec?.default_threshold ?? 1),
    target_agent_id: rule?.target_agent_id ?? "",
    cooldown_minutes: String(rule?.cooldown_minutes ?? 60),
    webhook_url: rule?.webhook_url ?? "",
    enabled: rule?.enabled ?? true,
  }));
  const [saving, setSaving] = useState(false);
  const [dryRunning, setDryRunning] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [dryRunError, setDryRunError] = useState<string | null>(null);
  const [dryRunResult, setDryRunResult] = useState<AlertDryRunResult | null>(null);

  const spec = conditionByKey(form.condition, conditions);
  const descriptors = conditions.length ? conditions : spec ? [spec] : DEFAULT_CONDITIONS;

  const update = <K extends keyof FormInitial>(key: K, value: FormInitial[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const onConditionChange = (nextKey: string) => {
    const nextSpec = conditionByKey(nextKey, descriptors);
    setForm((prev) => ({
      ...prev,
      condition: nextKey,
      operator: nextSpec?.default_operator ?? prev.operator,
      threshold: String(nextSpec?.default_threshold ?? prev.threshold),
    }));
    setDryRunResult(null);
  };

  const validateConfig = (requireName: boolean): string | null => {
    if (requireName && !form.name.trim()) return "Rule name is required (1–200 characters).";
    if (form.name.trim().length > 200) return "Rule name must be 200 characters or fewer.";
    if (!isValidFiniteThreshold(form.threshold)) return "Threshold must be a finite number (not NaN or Infinity).";
    const cooldown = Number(form.cooldown_minutes);
    if (
      form.cooldown_minutes.trim() === "" ||
      !Number.isInteger(cooldown) ||
      cooldown < 0 ||
      cooldown > 10080
    ) {
      return "Cooldown must be a whole number between 0 and 10080 minutes (0 disables cooldown).";
    }
    if (!isValidWebhookUrlInput(form.webhook_url)) {
      return "Webhook URL must use http(s), without credentials or fragments, and cannot target cloud metadata or link-local IPs.";
    }
    return null;
  };

  const runDryRun = async () => {
    const invalid = validateConfig(false);
    if (invalid) {
      setDryRunError(invalid);
      setServerError(null);
      return;
    }
    setDryRunning(true);
    setDryRunError(null);
    try {
      const result = await alertsApi.dryRun({
        condition: form.condition,
        operator: form.operator as AlertRule["operator"],
        threshold: Number(form.threshold),
        target_agent_id: form.target_agent_id || null,
      });
      setDryRunResult(result);
    } catch (err) {
      setDryRunResult(null);
      setDryRunError(errorMessage(err, "Dry-run failed."));
    } finally {
      setDryRunning(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const invalid = validateConfig(true);
    if (invalid) {
      setServerError(invalid);
      return;
    }
    setSaving(true);
    setServerError(null);
    try {
      const input = {
        name: form.name.trim(),
        condition: form.condition,
        operator: form.operator as AlertRule["operator"],
        threshold: Number(form.threshold),
        target_agent_id: form.target_agent_id || null,
        enabled: form.enabled,
        webhook_url: form.webhook_url.trim(),
        cooldown_minutes: Number(form.cooldown_minutes),
      };
      const saved = rule
        ? await alertsApi.updateRule(rule.id, input)
        : await alertsApi.createRule(input);
      onSaved(saved, rule ? "edit" : "create");
    } catch (err) {
      setServerError(errorMessage(err, "Could not save the alert rule."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4" data-testid="alert-rule-form">
      {serverError && <Alert tone="error">{serverError}</Alert>}
      {dryRunError && <Alert tone="error">{dryRunError}</Alert>}

      <Field label="Rule name" htmlFor="alert-rule-name" required hint="Use a short operational name, e.g. Stuck tasks on the board.">
        <Input
          id="alert-rule-name"
          value={form.name}
          maxLength={200}
          placeholder="Offline agents in production"
          onChange={(e) => update("name", e.target.value)}
          required
        />
      </Field>

      <Field label="Condition" htmlFor="alert-rule-condition" required hint={spec?.fields_help}>
        <Select id="alert-rule-condition" value={form.condition} onChange={(e) => onConditionChange(e.target.value)}>
          {descriptors.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </Select>
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Operator" htmlFor="alert-rule-operator" required>
          <Select id="alert-rule-operator" value={form.operator} onChange={(e) => update("operator", e.target.value)}>
            {ALERT_OPERATORS.map((op) => (
              <option key={op} value={op}>
                {operatorLabel(op)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Threshold" htmlFor="alert-rule-threshold" required hint={spec?.unit ? `Unit: ${spec.unit}` : undefined}>
          <Input
            id="alert-rule-threshold"
            type="number"
            step="any"
            value={form.threshold}
            onChange={(e) => update("threshold", e.target.value)}
            required
          />
        </Field>
        <Field label="Cooldown (minutes)" htmlFor="alert-rule-cooldown" hint="0 fires every time; max 10080 (7 days).">
          <Input
            id="alert-rule-cooldown"
            type="number"
            step="1"
            min={0}
            max={10080}
            value={form.cooldown_minutes}
            onChange={(e) => update("cooldown_minutes", e.target.value)}
            required
          />
        </Field>
      </div>

      <Field label="Target agent" htmlFor="alert-rule-agent" optional hint="Optional scope filter for agent or directive conditions.">
        <Select
          id="alert-rule-agent"
          value={form.target_agent_id}
          onChange={(e) => update("target_agent_id", e.target.value)}
        >
          <option value="">All agents (no filter)</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </Select>
      </Field>

      <Field
        label="Webhook URL"
        htmlFor="alert-rule-webhook"
        optional
        hint="Leave empty to log alerts internally and emit SSE only. Local and LAN webhooks (like local n8n) are allowed; cloud metadata URLs are blocked."
      >
        <Input
          id="alert-rule-webhook"
          type="url"
          value={form.webhook_url}
          maxLength={1000}
          placeholder="https://hooks.example.com/..."
          onChange={(e) => update("webhook_url", e.target.value)}
        />
      </Field>

      <Checkbox
        label="Enabled"
        description="Enabled rules participate in Run all enabled evaluations."
        checked={form.enabled}
        onChange={(e) => update("enabled", e.target.checked)}
      />

      <DryRunPanel result={dryRunResult} loading={dryRunning} conditionKey={form.condition} descriptors={descriptors} />

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line/10 pt-4">
        <Button variant="secondary" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button variant="subtle" onClick={() => void runDryRun()} loading={dryRunning} disabled={saving}>
          <FlaskConical className="h-3.5 w-3.5" aria-hidden />
          Dry-run this configuration
        </Button>
        <Button type="submit" loading={saving} disabled={dryRunning}>
          <Save className="h-3.5 w-3.5" aria-hidden />
          {rule ? "Save changes" : "Create rule"}
        </Button>
      </div>
    </form>
  );
}
