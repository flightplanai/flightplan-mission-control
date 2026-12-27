"use client";

import type { ReactNode } from "react";
import { Clock, FlaskConical, Pencil, Play, Send, Trash2, Webhook } from "lucide-react";
import type { AlertRule, ConditionDescriptor } from "@/lib/alerts";
import { formatThresholdExpression } from "@/lib/alerts";
import { Badge, Button, Card } from "@/components/ui";
import { cx, formatRelative } from "@/lib/format";

export function AlertRuleCard({
  rule,
  descriptors,
  targetAgentName,
  isAdmin,
  busy = false,
  dryRunActive = false,
  dryRunContent,
  onDryRun,
  onToggleEnabled,
  onEdit,
  onDelete,
  onTestWebhook,
  onRunNow,
}: {
  rule: AlertRule;
  descriptors: ConditionDescriptor[];
  targetAgentName?: string;
  isAdmin: boolean;
  busy?: boolean;
  dryRunActive?: boolean;
  dryRunContent?: ReactNode;
  onDryRun: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  onTestWebhook: () => void;
  onRunNow: () => void;
}) {
  const spec = descriptors.find((item) => item.key === rule.condition);
  const conditionLabel = spec?.label ?? rule.condition;
  const expression = formatThresholdExpression(rule.condition, rule.operator, rule.threshold, descriptors);

  return (
    <Card className={cx("min-w-0 overflow-hidden p-4 sm:p-5", !rule.enabled && "opacity-80")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 break-words text-[15px] font-semibold tracking-tight text-ink">{rule.name}</h3>
            <Badge tone={rule.enabled ? "accent" : "neutral"} dot>
              {rule.enabled ? "Enabled" : "Disabled"}
            </Badge>
            <Badge tone={rule.webhook_url ? "violet" : "neutral"}>
              <Webhook className="mr-1 h-3 w-3" aria-hidden />
              {rule.webhook_url ? "Webhook" : "Log only"}
            </Badge>
          </div>
          <p className="mt-2 break-words text-sm text-muted">
            <span className="font-medium text-ink">{conditionLabel}</span>
            <span className="mx-2 text-faint" aria-hidden>
              ·
            </span>
            <span className="font-mono text-xs text-accent">{expression}</span>
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-faint">
            <span className="break-words">Scope: {targetAgentName ? targetAgentName : "All matching agents / workspace"}</span>
            <span className="break-words">Cooldown: {rule.cooldown_minutes === 0 ? "Off (every match)" : `${rule.cooldown_minutes}m`}</span>
            <span className="inline-flex items-center gap-1 break-words">
              <Clock className="h-3 w-3" aria-hidden />
              Last triggered: {formatRelative(rule.last_triggered_at)}
            </span>
          </div>
        </div>

        {isAdmin && (
          <div className="inline-flex shrink-0 items-center gap-2 text-xs font-medium text-muted">
            <span>Enabled</span>
            <button
              type="button"
              role="switch"
              aria-checked={rule.enabled}
              aria-label={`Toggle rule ${rule.name}`}
              disabled={busy}
              onClick={() => onToggleEnabled(!rule.enabled)}
              className={cx(
                "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50",
                rule.enabled ? "border-accent/40 bg-accent/30" : "border-line/25 bg-raised",
              )}
            >
              <span
                className={cx(
                  "inline-block h-3.5 w-3.5 transform rounded-full transition-transform",
                  rule.enabled ? "translate-x-4 bg-accent" : "translate-x-0.5 bg-faint",
                )}
              />
            </button>
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="subtle" size="sm" onClick={onDryRun} disabled={busy} aria-pressed={dryRunActive}>
          <FlaskConical className="h-3.5 w-3.5" aria-hidden />
          {dryRunActive ? "Dry-run again" : "Dry-run"}
        </Button>
        {isAdmin && (
          <>
            <Button variant="secondary" size="sm" onClick={onRunNow} loading={busy}>
              <Play className="h-3.5 w-3.5" aria-hidden />
              Run now
            </Button>
            {rule.webhook_url && (
              <Button variant="secondary" size="sm" onClick={onTestWebhook} loading={busy}>
                <Send className="h-3.5 w-3.5" aria-hidden />
                Test webhook
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={onEdit} disabled={busy}>
              <Pencil className="h-3.5 w-3.5" aria-hidden />
              Edit
            </Button>
            <Button variant="danger" size="sm" onClick={onDelete} disabled={busy}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              Delete
            </Button>
          </>
        )}
      </div>

      {dryRunContent}
    </Card>
  );
}
