"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";
import { cx, errorMessage, formatDateTime, formatRelative, shortId } from "@/lib/format";
import {
  formatRefusalTarget,
  governanceApi,
  refusalReasonTone,
  type RefusalEvent,
} from "@/lib/governance";
import type { Agent } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Select,
} from "@/components/ui";

const PAGE_SIZE = 50;

export function RefusalsWorkspace() {
  const [items, setItems] = useState<RefusalEvent[] | null>(null);
  const [total, setTotal] = useState(0);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentFilter, setAgentFilter] = useState("");
  const [reasonDraft, setReasonDraft] = useState("");
  const [reasonFilter, setReasonFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    void api.agents.list().then((r) => setAgents(r.items)).catch(() => undefined);
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await governanceApi.refusals.list({
        agent_id: agentFilter || undefined,
        reason: reasonFilter || undefined,
        limit: PAGE_SIZE,
        offset,
      });
      setItems(res.items);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load refusals."));
      setItems((prev) => prev ?? []);
    } finally {
      setLoading(false);
    }
  }, [agentFilter, reasonFilter, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, load]);

  const agentName = useMemo(() => {
    const map = new Map(agents.map((a) => [a.id, a.name]));
    return (row: RefusalEvent) => {
      if (row.agent_id) return map.get(row.agent_id) || `Agent ${shortId(row.agent_id, 8)}`;
      if (row.actor_type === "user") return `Operator (${shortId(row.actor_id, 8)})`;
      return shortId(row.actor_id, 8);
    };
  }, [agents]);

  const applyFilters = (event: React.FormEvent) => {
    event.preventDefault();
    setOffset(0);
    setReasonFilter(reasonDraft.trim());
  };

  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + PAGE_SIZE, total);

  return (
    <div data-testid="refusals-page">
      <PageHeader
        eyebrow="Governance"
        title="Refusals"
        description="Attempts agents made that the workspace refused, newest first."
        actions={
          <>
            <Button
              variant={autoRefresh ? "subtle" : "secondary"}
              size="sm"
              onClick={() => setAutoRefresh((v) => !v)}
              aria-pressed={autoRefresh}
            >
              Auto-refresh {autoRefresh ? "on (10s)" : "off"}
            </Button>
            <Button variant="secondary" onClick={() => void load()} disabled={loading} aria-label="Refresh refusals">
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />
              Refresh
            </Button>
          </>
        }
      />

      <Card className="mb-5 p-4">
        <form onSubmit={applyFilters} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <label htmlFor="refusal-agent-filter" className="mb-1.5 block text-xs font-medium text-muted">
              Agent
            </label>
            <Select
              id="refusal-agent-filter"
              value={agentFilter}
              onChange={(e) => { setOffset(0); setAgentFilter(e.target.value); }}
            >
              <option value="">All agents</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </Select>
          </div>
          <div className="min-w-[240px] flex-1">
            <label htmlFor="refusal-reason-filter" className="mb-1.5 block text-xs font-medium text-muted">
              Reason (exact match)
            </label>
            <Input
              id="refusal-reason-filter"
              value={reasonDraft}
              onChange={(e) => setReasonDraft(e.target.value)}
              placeholder="scope_denied or permission_denied"
              maxLength={300}
            />
          </div>
          <Button type="submit" variant="secondary" size="sm">Apply filters</Button>
          {(agentFilter || reasonFilter || reasonDraft) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setAgentFilter("");
                setReasonDraft("");
                setReasonFilter("");
                setOffset(0);
              }}
            >
              Clear
            </Button>
          )}
        </form>
        <p className="mt-2 text-xs text-faint">
          Reason filters match exact reason names. Use agent and reason together to narrow the audit view.
        </p>
      </Card>

      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      {items === null ? (
        <ErrorState message={error || "Unable to load refusals"} onRetry={() => void load()} />
      ) : items.length === 0 && !error ? (
        <EmptyState
          icon={<ShieldAlert className="h-5 w-5" aria-hidden />}
          title="No refusals recorded"
          description={
            agentFilter || reasonFilter
              ? "No refused attempts match the current exact-match filters. Clear the filters to see everything."
              : "When an agent attempts an action blocked by workspace policy, scopes or permissions, the refusal appears here with its action, reason and redacted detail."
          }
        />
      ) : (
        <Card>
          <div className="flex items-center justify-between border-b border-line/10 px-4 py-3 text-xs text-muted">
            <span>Showing {from}–{to} of {total} refusals</span>
            {loading && <span className="text-faint">Refreshing…</span>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] text-left text-xs">
              <thead>
                <tr className="border-b border-line/10 text-[11px] uppercase tracking-wide text-faint">
                  <th className="px-4 py-2.5 font-medium">Time</th>
                  <th className="px-4 py-2.5 font-medium">Agent</th>
                  <th className="px-4 py-2.5 font-medium">Action</th>
                  <th className="px-4 py-2.5 font-medium">Reason</th>
                  <th className="px-4 py-2.5 font-medium">Target</th>
                  <th className="px-4 py-2.5 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/10" data-testid="refusals-list">
                {items.map((row) => (
                  <tr key={row.id} className="align-top hover:bg-raised/30">
                    <td className="whitespace-nowrap px-4 py-3 text-muted" title={formatDateTime(row.created_at)}>
                      {formatRelative(row.created_at, now)}
                    </td>
                    <td className="px-4 py-3 text-ink">{agentName(row)}</td>
                    <td className="px-4 py-3">
                      <code className="font-mono text-xs text-ink">{row.action}</code>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={refusalReasonTone(row.reason)}>{row.reason}</Badge>
                    </td>
                    <td className="px-4 py-3 font-mono text-muted">
                      {formatRefusalTarget(row.target_type, row.target_id)}
                    </td>
                    <td className="max-w-md px-4 py-3">
                      {row.detail ? (
                        <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-muted">{row.detail}</p>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-line/10 px-4 py-3">
            <Button
              variant="secondary"
              size="sm"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
            >
              Previous
            </Button>
            <span className={cx("px-2 text-xs text-muted", total === 0 && "hidden")}>
              Page {Math.floor(offset / PAGE_SIZE) + 1}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={offset + PAGE_SIZE >= total || loading}
              onClick={() => setOffset((o) => o + PAGE_SIZE)}
            >
              Next
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
