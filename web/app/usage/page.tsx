"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, ArrowDownToLine, ArrowUpFromLine, BarChart3, Coins, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatNumber, formatUsd } from "@/lib/format";
import type { UsageRow, UsageSummary } from "@/lib/types";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonBlock,
  StatCard,
} from "@/components/ui";

function num(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function rowCost(row: UsageRow): number {
  return num(row.cost_usd);
}

function rowName(row: UsageRow, kind: "agent" | "model"): string {
  if (kind === "agent") {
    return String(row.agent_name ?? row.name ?? row.agent_id ?? "Unknown agent");
  }
  const providerValue = (typeof row.model_provider === "string" ? row.model_provider : undefined) ?? row.provider;
  const provider = providerValue ? `${providerValue} / ` : "";
  return `${provider}${row.model_id ?? row.model ?? row.name ?? "Unknown model"}`;
}

function BreakdownTable({
  title,
  description,
  rows,
  kind,
  testId,
}: {
  title: string;
  description: string;
  rows: UsageRow[];
  kind: "agent" | "model";
  testId: string;
}) {
  const rowsWithTotals = useMemo(() => {
    const mapped = rows.map((row, index) => ({
      key: `${rowName(row, kind)}-${row.agent_id ?? row.model_id ?? row.model ?? index}`,
      name: rowName(row, kind),
      requests: num(row.requests),
      tokensIn: num(row.tokens_in),
      tokensOut: num(row.tokens_out),
      cost: rowCost(row),
    }));
    const totalCost = mapped.reduce((sum, r) => sum + r.cost, 0);
    const totalRequests = mapped.reduce((sum, r) => sum + r.requests, 0);
    const useCost = totalCost > 0;
    const denominator = useCost ? totalCost : totalRequests;
    return mapped.map((row) => ({
      ...row,
      share: denominator > 0 ? (useCost ? row.cost / denominator : row.requests / denominator) : 0,
      shareBasis: useCost ? "cost" : "requests",
      totalCost,
      totalRequests,
    }));
  }, [rows, kind]);

  return (
    <Card className="overflow-hidden" data-testid={testId}>
      <div className="border-b border-line/10 px-5 py-4">
        <h2 className="text-sm font-semibold tracking-tight text-ink">{title}</h2>
        <p className="mt-0.5 text-xs text-faint">{description}</p>
      </div>
      {rowsWithTotals.length === 0 ? (
        <div className="p-5">
          <EmptyState
            icon={<BarChart3 className="h-5 w-5" aria-hidden />}
            title={`No ${kind} usage recorded yet`}
            description="Totals appear once agents or connected providers report token usage to the API."
            className="py-8"
          />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-left text-sm">
            <thead>
              <tr className="border-b border-line/10 text-[11px] uppercase tracking-[0.12em] text-faint">
                <th scope="col" className="px-5 py-2.5 font-medium">{kind === "agent" ? "Agent" : "Model"}</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Requests</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Tokens in</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Tokens out</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Cost</th>
                <th scope="col" className="hidden px-5 py-2.5 font-medium sm:table-cell">Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/10">
              {rowsWithTotals.map((row) => (
                <tr key={row.key} className="transition-colors hover:bg-raised/25">
                  <td className="max-w-[240px] px-5 py-3">
                    <span className={kind === "model" ? "break-words font-mono text-xs text-ink" : "break-words text-sm font-medium text-ink"}>
                      {row.name}
                    </span>
                  </td>
                  <td className="tabular px-3 py-3 text-right text-sm text-muted">{formatNumber(row.requests)}</td>
                  <td className="tabular px-3 py-3 text-right text-sm text-muted">{formatNumber(row.tokensIn)}</td>
                  <td className="tabular px-3 py-3 text-right text-sm text-muted">{formatNumber(row.tokensOut)}</td>
                  <td className="tabular px-3 py-3 text-right text-sm text-ink">{formatUsd(row.cost)}</td>
                  <td className="hidden w-[150px] px-5 py-3 sm:table-cell">
                    <div className="flex items-center gap-2">
                      <div
                        className="h-1.5 min-w-[48px] flex-1 overflow-hidden rounded-full bg-raised"
                        role="img"
                        aria-label={`${Math.round(row.share * 100)} percent of ${row.shareBasis}`}
                      >
                        <div
                          className="h-full rounded-full bg-accent/80"
                          style={{ width: `${Math.max(2, Math.round(row.share * 100))}%` }}
                        />
                      </div>
                      <span className="tabular w-9 text-right text-[11px] text-faint">
                        {Math.round(row.share * 100)}%
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-line/15 bg-bg/30 text-xs">
                <td className="px-5 py-2.5 font-medium text-muted">Total</td>
                <td className="tabular px-3 py-2.5 text-right text-muted">
                  {formatNumber(rowsWithTotals[0].totalRequests)}
                </td>
                <td className="px-3 py-2.5" />
                <td className="px-3 py-2.5" />
                <td className="tabular px-3 py-2.5 text-right text-ink">{formatUsd(rowsWithTotals[0].totalCost)}</td>
                <td className="hidden px-5 py-2.5 sm:table-cell" />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Card>
  );
}

export default function UsagePage() {
  const [data, setData] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const summary = await api.usage.summary();
      setData(summary);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load usage."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totalTokens = data ? num(data.tokens_in) + num(data.tokens_out) : 0;

  return (
    <div data-testid="usage-page">
      <PageHeader
        eyebrow="Metering"
        title="Usage"
        description="Requests, tokens and estimated cost for the current period. Figures come from the API's usage summary."
        actions={
          <>
            {data?.period && (
              <span
                className="rounded-full border border-line/15 bg-raised/50 px-3 py-1 font-mono text-[11px] text-muted"
                data-testid="usage-period"
              >
                {data.period}
              </span>
            )}
            <Button
              variant="secondary"
              onClick={() => void load()}
              disabled={refreshing}
              data-testid="usage-refresh"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden
              />
              Refresh
            </Button>
          </>
        }
      />

      {error && (
        <Alert tone="error" className="mb-4" data-testid="usage-error">
          {error}
        </Alert>
      )}

      {loading && !data ? (
        <div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <SkeletonBlock key={i} className="h-[118px]" />
            ))}
          </div>
          <SkeletonBlock className="mt-4 h-72" />
        </div>
      ) : !data ? (
        <ErrorState message={error ?? "Could not load usage."} onRetry={() => void load()} />
      ) : (
        <div className="space-y-4">
          <section aria-label="Usage totals" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Requests"
              value={formatNumber(num(data.requests))}
              testId="usage-requests"
              icon={<Activity className="h-3.5 w-3.5" />}
              hint="Model and API calls in this period"
            />
            <StatCard
              label="Tokens in"
              value={formatNumber(num(data.tokens_in))}
              testId="usage-tokens-in"
              icon={<ArrowDownToLine className="h-3.5 w-3.5" />}
              hint="Prompt and input tokens"
            />
            <StatCard
              label="Tokens out"
              value={formatNumber(num(data.tokens_out))}
              testId="usage-tokens-out"
              icon={<ArrowUpFromLine className="h-3.5 w-3.5" />}
              hint="Completion and output tokens"
            />
            <StatCard
              label="Estimated cost"
              value={formatUsd(data.cost_usd)}
              testId="usage-cost"
              tone="accent"
              icon={<Coins className="h-3.5 w-3.5" />}
              hint="As reported by the API; may lag provider billing"
            />
          </section>

          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint">
            <span>
              Combined tokens: <span className="tabular text-muted">{formatNumber(totalTokens)}</span>
            </span>
            {data.period && (
              <>
                <span aria-hidden>·</span>
                <span>
                  Period: <span className="font-mono text-muted">{data.period}</span>
                </span>
              </>
            )}
          </p>

          <div className="grid gap-4">
            <BreakdownTable
              title="By agent"
              description="Which agents consumed the most requests, tokens and budget."
              rows={Array.isArray(data.by_agent) ? data.by_agent : []}
              kind="agent"
              testId="usage-by-agent"
            />
            <BreakdownTable
              title="By model"
              description="Which providers and models the fleet called."
              rows={Array.isArray(data.by_model) ? data.by_model : []}
              kind="model"
              testId="usage-by-model"
            />
          </div>

          <p className="text-xs leading-relaxed text-faint">
            Cost is an estimate based on reported token counts and configured model pricing. Local models often report
            zero cost. Check your provider dashboard for billed totals.
          </p>
        </div>
      )}
    </div>
  );
}
