"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Download, FolderKanban, History, RefreshCw, UserRound } from "lucide-react";
import { api } from "@/lib/api";
import { cx, errorMessage, formatDateTime, shortId } from "@/lib/format";
import type { Project } from "@/lib/types";
import {
  buildApprovalsCsv,
  fetchAllApprovalHistory,
  type ApprovalHistoryItem,
  type ApprovalHistoryOutcome,
} from "@/lib/directivesApprovals";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LiveRegion,
  LoadingState,
  PageHeader,
  Select,
} from "@/components/ui";
import type { BadgeTone } from "@/components/ui";

type OutcomeFilter = "all" | ApprovalHistoryOutcome;

const OUTCOME_TABS: Array<{ value: OutcomeFilter; label: string }> = [
  { value: "all", label: "All outcomes" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "expired", label: "Expired" },
  { value: "cancelled", label: "Cancelled" },
];

function outcomeTone(status: string): BadgeTone {
  switch (status) {
    case "approved":
      return "accent";
    case "rejected":
      return "rose";
    case "expired":
      return "amber";
    default:
      return "neutral";
  }
}

export default function ApprovalHistoryPage() {
  const [items, setItems] = useState<ApprovalHistoryItem[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [outcome, setOutcome] = useState<OutcomeFilter>("all");
  const [projectFilter, setProjectFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      // GET /approvals/history already runs the backend sweep on every request.
      const [rows, projectResult] = await Promise.all([
        fetchAllApprovalHistory({
          status: outcome === "all" ? undefined : outcome,
          project_id: projectFilter || undefined,
        }),
        api.projects.list(),
      ]);
      if (seq !== loadSeqRef.current) return;
      setItems(rows);
      setProjects(projectResult.items);
      setError(null);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(errorMessage(err, "Could not load decision history."));
      setItems((prev) => prev ?? []);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [outcome, projectFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const exportCsv = () => {
    if (!items || items.length === 0) return;
    const csv = buildApprovalsCsv(items);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    anchor.href = url;
    anchor.download = `approval-history-${outcome}-${stamp}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatusMessage(`Exported ${items.length} ${items.length === 1 ? "record" : "records"} to CSV.`);
  };

  return (
    <div data-testid="approval-history-page">
      <PageHeader
        eyebrow="Audit trail"
        title="Decision history"
        description="Approved, rejected, expired and cancelled approvals with decision notes, expiry metadata and actors."
        actions={
          <>
            <Link
              href="/approvals"
              className="inline-flex items-center gap-2 rounded-lg border border-line/20 bg-raised/60 px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:border-accent/30"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              Back to Approvals
            </Link>
            <Button
              variant="secondary"
              onClick={() => void load()}
              disabled={loading}
              aria-label="Refresh decision history"
            >
              <RefreshCw className={cx("h-4 w-4", loading && "animate-spin motion-reduce:animate-none")} aria-hidden />
              Refresh
            </Button>
            <Button onClick={exportCsv} disabled={!items || items.length === 0} data-testid="export-history-csv">
              <Download className="h-4 w-4" aria-hidden />
              Export CSV
            </Button>
          </>
        }
      />

      <LiveRegion message={statusMessage} />

      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}

      <Card className="mb-5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by decision outcome">
            {OUTCOME_TABS.map((tab) => (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={outcome === tab.value}
                onClick={() => setOutcome(tab.value)}
                data-testid={`history-filter-${tab.value}`}
                className={cx(
                  "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  outcome === tab.value
                    ? "border-accent/30 bg-accent/10 text-accent"
                    : "border-line/15 bg-raised/40 text-muted hover:text-ink",
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <Select
            aria-label="Filter history by project"
            value={projectFilter}
            onChange={(event) => setProjectFilter(event.target.value)}
            className="w-auto min-w-[180px]"
          >
            <option value="">All projects</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
        </div>
      </Card>

      {items === null ? (
        error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <LoadingState label="Loading decision history" />
        )
      ) : items.length === 0 ? (
        <EmptyState
          icon={<History className="h-5 w-5" aria-hidden />}
          title="No approvals in this view"
          description={
            outcome === "all" && !projectFilter
              ? "Once an approval is approved, rejected, expired or cancelled it appears here."
              : "Try a different outcome or project filter."
          }
          action={
            outcome !== "all" || projectFilter ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setOutcome("all");
                  setProjectFilter("");
                }}
              >
                Show all outcomes
              </Button>
            ) : undefined
          }
          className="py-14"
        />
      ) : (
        <>
          <p className="mb-3 text-xs text-faint">
            Showing {items.length} {items.length === 1 ? "record" : "records"}
            {loading ? " · refreshing…" : ""}
          </p>
          <ul className="space-y-3" data-testid="approval-history-list">
            {items.map((item) => {
              const project = item.project_id ? projectById.get(item.project_id) : undefined;
              const reason = item.cancel_reason?.trim() || item.decision_note?.trim() || "";
              return (
                <li key={item.id}>
                  <article className="mc-card p-5" data-testid={`history-card-${item.id}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="break-words text-[15px] font-semibold tracking-tight text-ink">
                            {item.title}
                          </h2>
                          <Badge tone={outcomeTone(item.status)} dot>
                            <span className="capitalize">{item.status}</span>
                          </Badge>
                        </div>
                        {item.description?.trim() && (
                          <p className="mt-1.5 max-w-3xl whitespace-pre-wrap break-words text-sm text-muted">
                            {item.description}
                          </p>
                        )}
                      </div>
                      <div className="text-right text-xs text-faint">
                        <p>{item.decided_at ? formatDateTime(item.decided_at) : formatDateTime(item.created_at)}</p>
                        {item.decided_by && (
                          <p className="mt-1 flex items-center justify-end gap-1 text-muted">
                            <UserRound className="h-3 w-3" aria-hidden />
                            {item.decided_by}
                          </p>
                        )}
                      </div>
                    </div>

                    <dl className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/10 pt-3 text-[11px] text-faint">
                      <div>
                        <dt className="inline">Requested by: </dt>
                        <dd className="inline text-muted">{item.requested_by || "Unknown"}</dd>
                      </div>
                      {item.project_id && (
                        <div className="flex items-center gap-1">
                          <dt className="flex items-center gap-1">
                            <FolderKanban className="h-3 w-3" aria-hidden />
                            Project:
                          </dt>
                          <dd>
                            <Link href={`/projects/${item.project_id}`} className="text-muted hover:text-accent">
                              {project?.name ?? shortId(item.project_id)}
                            </Link>
                          </dd>
                        </div>
                      )}
                      {item.task_id && (
                        <div>
                          <dt className="inline">Task: </dt>
                          <dd className="inline font-mono text-muted">{shortId(item.task_id)}</dd>
                        </div>
                      )}
                      {item.expires_at && (
                        <div>
                          <dt className="inline">Expiry set: </dt>
                          <dd className="inline text-muted">{formatDateTime(item.expires_at)}</dd>
                        </div>
                      )}
                    </dl>

                    {reason && (
                      <div className="mt-3 rounded-lg border border-line/15 bg-bg/40 px-3.5 py-2.5">
                        <p className="mc-label">
                          {item.status === "cancelled" || item.cancel_reason ? "Reason" : "Decision note"}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">{reason}</p>
                      </div>
                    )}
                  </article>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
