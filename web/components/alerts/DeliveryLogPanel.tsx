"use client";

import { BellRing, RefreshCw } from "lucide-react";
import type { AlertDelivery, AlertRule } from "@/lib/alerts";
import { deliveryStatusLabel, deliveryTone } from "@/lib/alerts";
import { Badge, Button, Card, EmptyState, LoadingState, Select } from "@/components/ui";
import { formatDateTime, formatRelative } from "@/lib/format";

export const DELIVERY_PAGE_SIZE = 50;

export function DeliveryLogPanel({
  deliveries,
  total,
  rules,
  ruleFilter,
  offset,
  loading,
  error,
  onFilterChange,
  onOffsetChange,
  onRefresh,
}: {
  deliveries: AlertDelivery[] | null;
  total: number;
  rules: AlertRule[];
  ruleFilter: string;
  offset: number;
  loading: boolean;
  error: string | null;
  onFilterChange: (ruleId: string) => void;
  onOffsetChange: (offset: number) => void;
  onRefresh: () => void;
}) {
  const ruleNames = new Map(rules.map((rule) => [rule.id, rule.name]));
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(total, offset + (deliveries?.length ?? 0));

  return (
    <Card className="min-w-0 overflow-hidden" data-testid="delivery-log-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/10 px-4 py-4 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-ink">Delivery log</h2>
          <p className="mt-0.5 text-xs text-muted">
            Recorded webhook sends, log-only alerts, failures and cooldown suppressions. Dry-runs never write entries here.
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="min-w-0 flex-1 sm:w-48 sm:flex-none">
            <Select
              aria-label="Filter deliveries by rule"
              value={ruleFilter}
              onChange={(e) => onFilterChange(e.target.value)}
            >
              <option value="">All rules</option>
              {rules.map((rule) => (
                <option key={rule.id} value={rule.id}>
                  {rule.name}
                </option>
              ))}
            </Select>
          </div>
          <Button variant="secondary" size="sm" onClick={onRefresh} loading={loading}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Refresh log
          </Button>
        </div>
      </div>

      {error && <p className="border-b border-line/10 px-4 py-2.5 text-xs text-rose-200">{error}</p>}

      {deliveries === null && loading ? (
        <LoadingState label="Loading delivery log" />
      ) : !deliveries || deliveries.length === 0 ? (
        <div className="p-4">
          <EmptyState
            icon={<BellRing className="h-5 w-5" aria-hidden />}
            title={ruleFilter ? "No deliveries for this rule" : "No alert deliveries yet"}
            description="When an alert fires and leaves cooldown, its delivery is recorded here. Click Dry-run on any rule to preview without creating log entries."
          />
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line/10">
            {deliveries.map((item) => (
              <li key={item.id} className="min-w-0 px-4 py-3.5 sm:px-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge tone={deliveryTone(item.status)}>{deliveryStatusLabel(item.status)}</Badge>
                    <span className="min-w-0 break-words text-sm font-medium text-ink">
                      {ruleNames.get(item.rule_id) ?? `Rule ${item.rule_id.slice(0, 8)}`}
                    </span>
                    <span className="text-xs text-muted">· {item.matched_count} matched</span>
                    {item.http_status !== null && (
                      <span className="font-mono text-[11px] text-faint">HTTP {item.http_status}</span>
                    )}
                  </div>
                  <span className="text-xs text-faint" title={formatDateTime(item.created_at)}>
                    {formatRelative(item.created_at)}
                  </span>
                </div>
                <p className="mt-1.5 break-words text-xs leading-relaxed text-muted">{item.summary}</p>
                {item.error && <p className="mt-1 break-words text-xs text-rose-200">Error: {item.error}</p>}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/10 px-4 py-3 text-xs text-muted sm:px-5">
            <span>
              Showing {pageStart}–{pageEnd} of {total}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={offset === 0 || loading}
                onClick={() => onOffsetChange(Math.max(0, offset - DELIVERY_PAGE_SIZE))}
              >
                Previous
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={offset + DELIVERY_PAGE_SIZE >= total || loading}
                onClick={() => onOffsetChange(offset + DELIVERY_PAGE_SIZE)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
