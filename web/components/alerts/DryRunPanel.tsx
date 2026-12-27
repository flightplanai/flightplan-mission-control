"use client";

import { CheckCircle2, FlaskConical, X } from "lucide-react";
import type { AlertDryRunResult, ConditionDescriptor } from "@/lib/alerts";
import { conditionByKey, formatDryRunSummary, operatorLabel } from "@/lib/alerts";
import { Badge, Button } from "@/components/ui";
import { cx, formatNumber } from "@/lib/format";

export function DryRunPanel({
  result,
  conditionKey,
  descriptors,
  loading = false,
  onDismiss,
  className,
}: {
  result: AlertDryRunResult | null;
  conditionKey?: string;
  descriptors?: ConditionDescriptor[];
  loading?: boolean;
  onDismiss?: () => void;
  className?: string;
}) {
  if (!result && !loading) return null;
  const spec = conditionByKey(conditionKey, descriptors);
  const items = (result?.items ?? []).slice(0, 25);
  const extra = result ? Math.max(0, result.matched_count - items.length) : 0;

  return (
    <section
      aria-label="Dry-run result"
      data-testid="dry-run-panel"
      className={cx(
        "mt-3 min-w-0 rounded-xl border border-line/15 bg-bg/50 p-3.5 sm:p-4",
        result?.matched ? "border-amber-400/25" : "",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
            <FlaskConical className="h-3.5 w-3.5 text-accent" aria-hidden />
            Dry-run preview
          </span>
          {result && (
            <Badge tone={result.matched ? "amber" : "neutral"} dot>
              {result.matched ? "Would fire" : "No match"}
            </Badge>
          )}
          <span className="text-xs text-faint">Dry-run only — nothing was sent</span>
        </div>
        {onDismiss && (
          <Button variant="ghost" size="icon-sm" onClick={onDismiss} aria-label="Dismiss dry-run result">
            <X className="h-3.5 w-3.5" aria-hidden />
          </Button>
        )}
      </div>

      {loading && !result ? (
        <p role="status" className="mt-3 text-sm text-muted">
          Evaluating condition against current workspace…
        </p>
      ) : result ? (
        <>
          <p className="mt-3 break-words text-sm leading-relaxed text-ink">{formatDryRunSummary(result)}</p>
          <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="min-w-0 rounded-lg border border-line/10 bg-surface/60 px-3 py-2">
              <dt className="text-[11px] uppercase tracking-wide text-faint">Observed</dt>
              <dd className="mt-0.5 break-words font-mono text-sm font-medium text-ink">
                {formatNumber(result.observed_value)}
                {spec?.unit ? <span className="ml-1 font-sans text-xs font-normal text-muted">{spec.unit}</span> : null}
              </dd>
            </div>
            <div className="min-w-0 rounded-lg border border-line/10 bg-surface/60 px-3 py-2">
              <dt className="text-[11px] uppercase tracking-wide text-faint">Threshold</dt>
              <dd className="mt-0.5 break-words font-mono text-sm font-medium text-ink">
                {formatNumber(result.threshold)}
              </dd>
            </div>
            <div className="min-w-0 rounded-lg border border-line/10 bg-surface/60 px-3 py-2">
              <dt className="text-[11px] uppercase tracking-wide text-faint">Operator</dt>
              <dd className="mt-0.5 break-words text-xs text-ink">{operatorLabel(result.operator)}</dd>
            </div>
          </dl>

          {items.length > 0 ? (
            <div className="mt-3">
              <p className="text-xs font-medium text-muted">
                Matching items ({formatNumber(result.matched_count)} matched, showing up to 25)
              </p>
              <ul className="mt-2 divide-y divide-line/10 rounded-lg border border-line/10">
                {items.map((item) => (
                  <li key={item.id} className="min-w-0 px-3 py-2">
                    <p className="flex items-start gap-1.5 break-words text-xs font-medium text-ink">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
                      <span className="min-w-0 break-words">{item.label}</span>
                    </p>
                    {item.detail && <p className="mt-0.5 break-words pl-5 text-[11px] text-muted">{item.detail}</p>}
                  </li>
                ))}
              </ul>
              {extra > 0 && <p className="mt-1.5 text-[11px] text-faint">…and {formatNumber(extra)} more</p>}
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted">No matching entities to list for this rule configuration.</p>
          )}
        </>
      ) : null}
    </section>
  );
}
