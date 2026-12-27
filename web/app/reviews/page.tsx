"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ClipboardCheck, RefreshCw, ReceiptText } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { cx, errorMessage, formatDateTime, formatNumber } from "@/lib/format";
import type { Project, Task } from "@/lib/types";
import {
  canSubmitReview,
  filterReviewItems,
  formatReviewCost,
  type CompletionReceipt,
  type CompletionReceiptListResponse,
  type ReviewDecision,
  type ReviewDecisionResponse,
  type ReviewQueueResponse,
} from "@/lib/reviews";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
} from "@/components/ui";

type ReviewsTab = "queue" | "receipts";

export default function ReviewsPage() {
  const [tab, setTab] = useState<ReviewsTab>("queue");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectFilter, setProjectFilter] = useState("");
  const [query, setQuery] = useState("");

  const [queue, setQueue] = useState<Task[]>([]);
  const [queueLoading, setQueueLoading] = useState(true);
  const [queueError, setQueueError] = useState<string | null>(null);

  const [receipts, setReceipts] = useState<CompletionReceipt[]>([]);
  const [receiptsLoading, setReceiptsLoading] = useState(true);
  const [receiptsError, setReceiptsError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [submitting, setSubmitting] = useState<ReviewDecision | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const projectQuery = projectFilter ? `?project_id=${encodeURIComponent(projectFilter)}` : "";

  const loadQueue = useCallback(async () => {
    try {
      const data = await apiFetch<ReviewQueueResponse>(`/api/mc/reviews/queue${projectQuery}`);
      const items = Array.isArray(data?.items) ? data.items : [];
      setQueue(items);
      setQueueError(null);
      setSelectedId((prev) =>
        prev && items.some((t) => t.id === prev) ? prev : items[0]?.id ?? null,
      );
    } catch (err) {
      setQueueError(errorMessage(err, "Could not load the review queue."));
      throw err;
    } finally {
      setQueueLoading(false);
    }
  }, [projectQuery]);

  const loadReceipts = useCallback(async () => {
    try {
      const data = await apiFetch<CompletionReceiptListResponse>(
        `/api/mc/completion-receipts${projectQuery}`,
      );
      setReceipts(Array.isArray(data?.items) ? data.items : []);
      setReceiptsError(null);
    } catch (err) {
      setReceiptsError(errorMessage(err, "Could not load completion receipts."));
    } finally {
      setReceiptsLoading(false);
    }
  }, [projectQuery]);

  const refreshAll = useCallback(async () => {
    setQueueLoading(true);
    await Promise.allSettled([loadQueue(), loadReceipts()]);
  }, [loadQueue, loadReceipts]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    apiFetch<{ items?: Project[] } | Project[]>("/api/mc/projects")
      .then((data) => {
        const list = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
        setProjects(list);
      })
      .catch(() => {
        // Project filter is an optional convenience; review lists already enforce scope.
      });
  }, []);

  const projectNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of projects) map[p.id] = p.name;
    return map;
  }, [projects]);

  const filteredQueue = useMemo(() => filterReviewItems(queue, query), [queue, query]);
  const filteredReceipts = useMemo(() => filterReviewItems(receipts, query), [receipts, query]);
  const selectedTask = useMemo(
    () => queue.find((t) => t.id === selectedId) ?? null,
    [queue, selectedId],
  );

  const submitDecision = async (decision: ReviewDecision) => {
    if (!selectedTask || submitting) return;
    setSubmitting(decision);
    setActionError(null);
    setNotice(null);
    try {
      const result = await apiFetch<ReviewDecisionResponse>(
        `/api/mc/tasks/${encodeURIComponent(selectedTask.id)}/review`,
        {
          method: "POST",
          body: { decision, feedback },
        },
      );
      setFeedback("");
      setNotice(
        decision === "approve"
          ? `Approved “${result.task.title}” and recorded a completion receipt.`
          : `Returned “${result.task.title}” to the queue with feedback.`,
      );
      await Promise.allSettled([loadQueue(), loadReceipts()]);
    } catch (err) {
      setActionError(errorMessage(err, "Review decision failed."));
      // Stale status (409) or validation change (422): reload queue so UI matches server truth.
      await loadQueue().catch(() => undefined);
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div data-testid="reviews-page" className="space-y-6">
      <PageHeader
        eyebrow="Quality gate"
        title="Reviews"
        description="Approve or reject agent work awaiting review, and inspect immutable completion receipts."
        actions={
          <Button variant="secondary" onClick={() => void refreshAll()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Refresh
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Reviews views">
          <Button
            role="tab"
            aria-selected={tab === "queue"}
            data-testid="reviews-tab-queue"
            variant={tab === "queue" ? "primary" : "secondary"}
            onClick={() => setTab("queue")}
          >
            Needs review
          </Button>
          <Button
            role="tab"
            aria-selected={tab === "receipts"}
            data-testid="reviews-tab-receipts"
            variant={tab === "receipts" ? "primary" : "secondary"}
            onClick={() => setTab("receipts")}
          >
            Completion receipts
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Filter reviews"
            placeholder="Filter by title, result or summary…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-64"
          />
          <Select
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            wrapperClassName="w-52"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {notice && <Alert tone="success">{notice}</Alert>}

      {tab === "queue" ? (
        <section aria-label="Needs review queue" className="space-y-4">
          {actionError && (
            <Alert tone="error" data-testid="review-action-error">
              {actionError}
            </Alert>
          )}
          {queueLoading ? (
            <LoadingState label="Loading review queue" />
          ) : queueError ? (
            <ErrorState
              message={queueError}
              onRetry={() => {
                setQueueLoading(true);
                void loadQueue().catch(() => undefined);
              }}
            />
          ) : queue.length === 0 ? (
            <EmptyState
              icon={<ClipboardCheck className="h-5 w-5" aria-hidden />}
              title="No tasks need review"
              description="Tasks awaiting quality review will appear here."
            />
          ) : filteredQueue.length === 0 ? (
            <EmptyState title="No matching review tasks" description="Try a different search term." />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredQueue.map((task) => {
                const selected = task.id === selectedId;
                return (
                  <Card
                    key={task.id}
                    data-testid={`review-card-${task.id}`}
                    onClick={() => {
                      setSelectedId(task.id);
                      setActionError(null);
                    }}
                    className={cx(
                      "cursor-pointer transition-colors",
                      selected ? "border-accent/50 ring-1 ring-accent/30" : "hover:border-line/30",
                    )}
                  >
                    <CardHeader
                      title={task.title}
                      description={
                        projectNames[task.project_id]
                          ? `Project: ${projectNames[task.project_id]}`
                          : `Project ID: ${task.project_id}`
                      }
                      action={<StatusBadge status={task.status} />}
                    />
                    <CardBody className="space-y-3">
                      <div>
                        <p className="mc-label mb-1.5">Submitted result</p>
                        <div className="max-h-56 overflow-y-auto rounded-lg border border-line/10 bg-bg/50 px-3 py-2.5 text-sm text-ink whitespace-pre-wrap">
                          {task.result || "No result text submitted."}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                        <span>
                          Assignee: {task.assignee_agent_id || "unassigned"} · Updated{" "}
                          {formatDateTime(task.updated_at)}
                        </span>
                        <Link
                          href={`/tasks/${task.id}`}
                          className="text-accent hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          Open task
                        </Link>
                      </div>
                    </CardBody>
                  </Card>
                );
              })}
            </div>
          )}

          {selectedTask && (
            <Card data-testid="review-editor">
              <CardHeader
                title={`Reviewing: ${selectedTask.title}`}
                description="Approve to complete the task and generate a receipt, or reject with feedback to requeue."
              />
              <CardBody className="space-y-4">
                <Field
                  label="Feedback"
                  htmlFor="review-feedback"
                  hint="Required when rejecting; included on the completion receipt when approving."
                >
                  <Textarea
                    id="review-feedback"
                    data-testid="review-feedback"
                    rows={4}
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    placeholder="Add review notes or concrete retry instructions…"
                  />
                </Field>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="primary"
                    loading={submitting === "approve"}
                    disabled={submitting !== null}
                    onClick={() => void submitDecision("approve")}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="danger"
                    loading={submitting === "reject"}
                    disabled={submitting !== null}
                    onClick={() => void submitDecision("reject")}
                  >
                    Reject
                  </Button>
                  {!canSubmitReview("reject", feedback) && (
                    <span className="text-xs text-muted">Feedback is required to reject.</span>
                  )}
                </div>
              </CardBody>
            </Card>
          )}
        </section>
      ) : (
        <section aria-label="Completion receipts" className="space-y-4">
          {receiptsError && <Alert tone="error">{receiptsError}</Alert>}
          {receiptsLoading ? (
            <LoadingState label="Loading completion receipts" />
          ) : receipts.length === 0 ? (
            <EmptyState
              icon={<ReceiptText className="h-5 w-5" aria-hidden />}
              title="No completion receipts yet"
              description="Approved reviews create permanent completion receipts with usage totals."
            />
          ) : filteredReceipts.length === 0 ? (
            <EmptyState title="No matching receipts" description="Try a different search term." />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredReceipts.map((receipt) => (
                <Card key={receipt.id} data-testid="receipt-card">
                  <CardHeader
                    title={receipt.task_title || "Completed task"}
                    description={formatDateTime(receipt.created_at)}
                    action={<Badge tone="accent">Approved</Badge>}
                  />
                  <CardBody className="space-y-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="rounded-full border border-accent/20 bg-accent/5 px-2.5 py-0.5 text-accent">
                        {projects.find((p) => p.id === receipt.project_id)?.name || "Project"}
                      </span>
                      {receipt.summary && <span className="text-muted">Note: {receipt.summary}</span>}
                    </div>
                    {receipt.result_excerpt && (
                      <div className="max-h-32 overflow-y-auto rounded-lg border border-line/10 bg-bg/40 px-3 py-2 text-xs text-muted whitespace-pre-wrap">
                        {receipt.result_excerpt}
                      </div>
                    )}
                    <dl className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <dt className="text-muted">Tokens in</dt>
                        <dd className="mt-0.5 font-medium text-ink">{formatNumber(receipt.tokens_in)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted">Tokens out</dt>
                        <dd className="mt-0.5 font-medium text-ink">{formatNumber(receipt.tokens_out)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted">Cost</dt>
                        <dd className="mt-0.5 font-medium text-ink">{formatReviewCost(receipt.cost_usd)}</dd>
                      </div>
                    </dl>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                      <span>
                        Reviewer: {receipt.reviewer_type === "agent" ? `Agent ${receipt.reviewer_id.slice(0, 8)}` : "Operator"}
                      </span>
                      <Link href={`/tasks/${receipt.task_id}`} className="font-medium text-accent hover:underline">
                        View task
                      </Link>
                    </div>
                  </CardBody>
                </Card>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
