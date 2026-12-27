"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  Ban,
  Check,
  Clock,
  FolderKanban,
  History,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { cx, errorMessage, formatDateTime, formatRelative, shortId } from "@/lib/format";
import type { Approval, Project } from "@/lib/types";
import { approvalLifecycle, type ApprovalWithLifecycle } from "@/lib/directivesApprovals";
import {
  Alert,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LiveRegion,
  LoadingState,
  Modal,
  PageHeader,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { ApprovalModal } from "@/components/ApprovalModal";

type Filter = "pending" | "approved" | "rejected" | "expired" | "cancelled" | "all";
const FILTERS: Filter[] = ["pending", "approved", "rejected", "expired", "cancelled", "all"];

export default function ApprovalsPage() {
  const prefix = useId().replace(/:/g, "");
  const [approvals, setApprovals] = useState<ApprovalWithLifecycle[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<Filter>("pending");
  const [createOpen, setCreateOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const [decision, setDecision] = useState<{ approval: Approval; kind: "approve" | "reject" } | null>(null);
  const [note, setNote] = useState("");
  const [deciding, setDeciding] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const [cancelTarget, setCancelTarget] = useState<ApprovalWithLifecycle | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [expiryTarget, setExpiryTarget] = useState<ApprovalWithLifecycle | null>(null);
  const [expiryTtl, setExpiryTtl] = useState("60");
  const [expiryBusy, setExpiryBusy] = useState(false);
  const [expiryError, setExpiryError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      // Sweep on load so past-due or task-closed approvals do not linger as pending.
      await approvalLifecycle.sweep().catch(() => null);
      const [approvalResult, projectResult] = await Promise.all([api.approvals.list(), api.projects.list()]);
      setApprovals(approvalResult.items);
      setProjects(projectResult.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load approvals."));
      setApprovals((prev) => prev ?? []);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(tick);
  }, []);

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const counts = useMemo(() => {
    const result: Record<Filter, number> = {
      pending: 0,
      approved: 0,
      rejected: 0,
      expired: 0,
      cancelled: 0,
      all: 0,
    };
    for (const approval of approvals ?? []) {
      result.all += 1;
      const key = String(approval.status) as Filter;
      if (key in result && key !== "all") result[key] += 1;
    }
    return result;
  }, [approvals]);

  const filtered = useMemo(() => {
    const list = approvals ?? [];
    const sorted = [...list].sort((a, b) => {
      const ta = new Date(a.created_at).getTime() || 0;
      const tb = new Date(b.created_at).getTime() || 0;
      return tb - ta;
    });
    return filter === "all" ? sorted : sorted.filter((a) => String(a.status) === filter);
  }, [approvals, filter]);

  const openDecision = (approval: Approval, kind: "approve" | "reject") => {
    setDecision({ approval, kind });
    setNote("");
    setDecisionError(null);
    setDeciding(false);
  };

  const submitDecision = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!decision || deciding) return;
    setDeciding(true);
    setDecisionError(null);
    try {
      const updated = await api.approvals.decide(decision.approval.id, {
        decision: decision.kind,
        note: note.trim() || undefined,
      });
      const serverUpdated = updated && typeof updated === "object" && "id" in updated ? updated : null;
      const patched: Approval = {
        ...decision.approval,
        ...(serverUpdated ?? {}),
        status: serverUpdated?.status ?? (decision.kind === "approve" ? "approved" : "rejected"),
        decision_note: serverUpdated ? (serverUpdated.decision_note ?? null) : note.trim() || null,
      };
      setApprovals((prev) => (prev ?? []).map((a) => (a.id === patched.id ? patched : a)));
      setStatus(`Approval “${patched.title}” ${patched.status === "rejected" ? "rejected" : "approved"}.`);
      setDecision(null);
      await load();
    } catch (err) {
      setDecisionError(errorMessage(err, "Could not record the decision."));
      if (err instanceof ApiError && err.status === 409) {
        await load();
      }
    } finally {
      setDeciding(false);
    }
  };

  const onCreated = async (created: Approval) => {
    setStatus(`Approval “${created.title}” requested.`);
    setFilter("pending");
    await load();
  };

  const openCancel = (approval: ApprovalWithLifecycle) => {
    setCancelTarget(approval);
    setCancelReason("");
    setCancelError(null);
    setCancelling(false);
  };

  const submitCancel = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const updated = await approvalLifecycle.cancel(cancelTarget.id, cancelReason);
      setApprovals((prev) =>
        (prev ?? []).map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      setStatus(`Approval “${cancelTarget.title}” cancelled.`);
      setCancelTarget(null);
      await load();
    } catch (err) {
      setCancelError(errorMessage(err, "Could not cancel the approval."));
      if (err instanceof ApiError && err.status === 409) {
        await load();
      }
    } finally {
      setCancelling(false);
    }
  };

  const openExpiry = (approval: ApprovalWithLifecycle) => {
    setExpiryTarget(approval);
    setExpiryTtl("60");
    setExpiryError(null);
    setExpiryBusy(false);
  };

  const submitExpiry = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!expiryTarget || expiryBusy) return;
    const minutes = Number(expiryTtl);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 43200) {
      setExpiryError("Enter whole minutes between 1 and 43200 (30 days).");
      return;
    }
    setExpiryBusy(true);
    setExpiryError(null);
    try {
      const updated = await approvalLifecycle.setExpiry(expiryTarget.id, { ttl_minutes: minutes });
      setApprovals((prev) =>
        (prev ?? []).map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      setStatus(`Expiry set on “${expiryTarget.title}”.`);
      setExpiryTarget(null);
      await load();
    } catch (err) {
      setExpiryError(errorMessage(err, "Could not set expiry."));
      if (err instanceof ApiError && err.status === 409) {
        await load();
      }
    } finally {
      setExpiryBusy(false);
    }
  };

  const closeId = `${prefix}-note`;

  return (
    <div data-testid="approvals-page">
      <PageHeader
        eyebrow="Human in the loop"
        title="Approvals"
        description="Requests from agents and operators that need a human decision. Every decision is recorded in the audit log."
        actions={
          <>
            <Link
              href="/approvals/history"
              className="inline-flex items-center gap-2 rounded-lg border border-line/20 bg-raised/60 px-3.5 py-2 text-xs font-medium text-ink transition-colors hover:border-accent/30"
            >
              <History className="h-3.5 w-3.5" aria-hidden />
              Decision history
            </Link>
            <Button
              variant="secondary"
              onClick={() => void load()}
              disabled={refreshing}
              aria-label="Refresh approvals"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden
              />
              Refresh
            </Button>
            <Button onClick={() => setCreateOpen(true)} data-testid="new-approval-button">
              <Plus className="h-4 w-4" aria-hidden />
              Request approval
            </Button>
          </>
        }
      />

      <LiveRegion message={status} />

      {error && (
        <Alert tone="error" className="mb-4" data-testid="approvals-error">
          {error}
        </Alert>
      )}

      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Filter approvals by status">
        {FILTERS.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={filter === value}
            onClick={() => setFilter(value)}
            data-testid={`approval-filter-${value}`}
            className={cx(
              "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium capitalize transition-colors",
              filter === value
                ? "border-accent/30 bg-accent/10 text-accent"
                : "border-line/15 bg-raised/40 text-muted hover:text-ink",
            )}
          >
            {value}
            <span className="tabular rounded-full bg-bg/60 px-1.5 py-0.5 font-mono text-[10px] text-muted">
              {counts[value]}
            </span>
          </button>
        ))}
      </div>

      {approvals === null ? (
        error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <LoadingState label="Loading approvals" />
        )
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-5 w-5" aria-hidden />}
          title={filter === "pending" ? "Nothing waiting for approval" : `No ${filter === "all" ? "" : `${filter} `}approvals`}
          description={
            filter === "pending"
              ? "When an agent requests approval, it lands here with the context you need to decide."
              : "Approvals you create or decide will show up under this filter."
          }
          action={
            filter === "pending" && counts.all > 0 ? (
              <Button variant="secondary" size="sm" onClick={() => setFilter("all")}>
                Show all approvals
              </Button>
            ) : (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden />
                Request approval
              </Button>
            )
          }
          className="py-14"
        />
      ) : (
        <ul className="space-y-3" data-testid="approval-list">
          {filtered.map((approval) => {
            const project = approval.project_id ? projectById.get(approval.project_id) : undefined;
            const pending = String(approval.status) === "pending";
            return (
              <li key={approval.id}>
                <article
                  data-testid={`approval-card-${approval.id}`}
                  className={cx(
                    "mc-card p-5 transition-colors",
                    pending && "border-amber-400/20",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="break-words text-[15px] font-semibold tracking-tight text-ink">{approval.title}</h2>
                        <StatusBadge status={String(approval.status)} />
                      </div>
                      {approval.description?.trim() && (
                        <p className="mt-2 max-w-3xl whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">
                          {approval.description}
                        </p>
                      )}
                    </div>
                    {pending && (
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Button
                          variant="subtle"
                          size="sm"
                          onClick={() => openDecision(approval, "approve")}
                          data-testid={`approval-approve-${approval.id}`}
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden />
                          Approve
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => openDecision(approval, "reject")}
                          data-testid={`approval-reject-${approval.id}`}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                          Reject
                        </Button>
                        <Button
                          variant="subtle"
                          size="sm"
                          onClick={() => openCancel(approval)}
                          data-testid={`approval-cancel-${approval.id}`}
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden />
                          Cancel
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openExpiry(approval)}
                          title="Set an expiry time after which this request automatically expires"
                          data-testid={`approval-expiry-${approval.id}`}
                        >
                          <Clock className="h-3.5 w-3.5" aria-hidden />
                          Expiry
                        </Button>
                      </div>
                    )}
                  </div>

                  <dl className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line/10 pt-3 text-[11px] text-faint">
                    {approval.requested_by && (
                      <div className="flex items-center gap-1.5">
                        <dt className="flex items-center gap-1">
                          <UserRound className="h-3 w-3" aria-hidden />
                          Requested by
                        </dt>
                        <dd className="font-mono text-muted">{shortId(approval.requested_by, 12)}</dd>
                      </div>
                    )}
                    <div className="flex items-center gap-1.5">
                      <dt className="flex items-center gap-1">
                        <Clock className="h-3 w-3" aria-hidden />
                        Created
                      </dt>
                      <dd className="text-muted" title={formatDateTime(approval.created_at)}>
                        {formatRelative(approval.created_at, now)}
                      </dd>
                    </div>
                    {approval.project_id && (
                      <div className="flex items-center gap-1.5">
                        <dt className="flex items-center gap-1">
                          <FolderKanban className="h-3 w-3" aria-hidden />
                          Project
                        </dt>
                        <dd>
                          {project ? (
                            <Link href={`/projects/${project.id}`} className="text-muted hover:text-accent">
                              {project.name}
                            </Link>
                          ) : (
                            <span className="font-mono text-muted">{shortId(approval.project_id)}</span>
                          )}
                        </dd>
                      </div>
                    )}
                    {approval.task_id && (
                      <div className="flex items-center gap-1.5">
                        <dt>Task</dt>
                        <dd className="font-mono text-muted">
                          {approval.project_id ? (
                            <Link href={`/projects/${approval.project_id}`} className="hover:text-accent">
                              {shortId(approval.task_id)}
                            </Link>
                          ) : (
                            shortId(approval.task_id)
                          )}
                        </dd>
                      </div>
                    )}
                    {approval.decided_at && (
                      <div className="flex items-center gap-1.5">
                        <dt>Decided</dt>
                        <dd className="text-muted" title={formatDateTime(approval.decided_at)}>
                          {formatRelative(approval.decided_at, now)}
                          {approval.decided_by ? ` by ${shortId(approval.decided_by, 10)}` : ""}
                        </dd>
                      </div>
                    )}
                    {approval.expires_at && (
                      <div className="flex items-center gap-1.5">
                        <dt className="flex items-center gap-1">
                          <Clock className="h-3 w-3" aria-hidden />
                          Expires
                        </dt>
                        <dd
                          className={cx(
                            "text-muted",
                            pending && Date.parse(approval.expires_at) <= now && "text-amber-200",
                          )}
                          title={formatDateTime(approval.expires_at)}
                        >
                          {formatRelative(approval.expires_at, now)}
                        </dd>
                      </div>
                    )}
                  </dl>

                  {approval.decision_note?.trim() && (
                    <div className="mt-3 rounded-lg border border-line/15 bg-bg/40 px-3.5 py-2.5">
                      <p className="mc-label">
                        {approval.status === "cancelled" ? "Cancel reason" : "Decision note"}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
                        {approval.decision_note}
                      </p>
                    </div>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}

      <ApprovalModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={onCreated}
        projects={projects}
      />

      <Modal
        open={decision !== null}
        onClose={() => (deciding ? undefined : setDecision(null))}
        title={
          decision
            ? decision.kind === "approve"
              ? `Approve “${decision.approval.title}”?`
              : `Reject “${decision.approval.title}”?`
            : "Decision"
        }
        description={
          decision?.kind === "approve"
            ? "Approving lets the requester proceed. An optional note is stored on the approval."
            : "Rejecting stops the request. An optional note explains why."
        }
        size="sm"
        busy={deciding}
        testId="approval-decision-modal"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDecision(null)} disabled={deciding}>
              Cancel
            </Button>
            <Button
              type="submit"
              form={`${prefix}-decision-form`}
              variant={decision?.kind === "reject" ? "danger" : "primary"}
              loading={deciding}
              data-testid="approval-decision-submit"
            >
              {decision?.kind === "approve" ? "Approve request" : "Reject request"}
            </Button>
          </>
        }
      >
        <form id={`${prefix}-decision-form`} onSubmit={submitDecision} className="space-y-4">
          {decisionError && <Alert tone="error">{decisionError}</Alert>}
          {decision?.approval.description?.trim() && (
            <div className="rounded-lg border border-line/15 bg-bg/40 px-3.5 py-2.5">
              <p className="mc-label">Request context</p>
              <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">
                {decision.approval.description}
              </p>
            </div>
          )}
          <Field
            label={decision?.kind === "approve" ? "Approval note" : "Reason for rejection"}
            htmlFor={closeId}
            optional
            hint="Stored on the approval. The decision outcome is recorded in the audit log."
          >
            <Textarea
              id={closeId}
              data-testid="approval-decision-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={decision?.kind === "approve" ? "Looks good — go ahead." : "Missing rollback plan."}
              maxLength={2000}
              className="min-h-[90px]"
              autoFocus
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={cancelTarget !== null}
        onClose={() => (cancelling ? undefined : setCancelTarget(null))}
        title={cancelTarget ? `Cancel “${cancelTarget.title}”?` : "Cancel approval"}
        description="Cancelling removes the request from pending counts. A cancelled approval cannot be approved or rejected later."
        size="sm"
        busy={cancelling}
        testId="approval-cancel-modal"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelTarget(null)} disabled={cancelling}>
              Keep request
            </Button>
            <Button
              type="submit"
              form={`${prefix}-cancel-form`}
              variant="danger"
              loading={cancelling}
              data-testid="approval-cancel-submit"
            >
              Cancel approval
            </Button>
          </>
        }
      >
        <form id={`${prefix}-cancel-form`} onSubmit={submitCancel} className="space-y-4">
          {cancelError && <Alert tone="error">{cancelError}</Alert>}
          <Field label="Cancel reason" htmlFor={`${prefix}-cancel-reason`} optional>
            <Textarea
              id={`${prefix}-cancel-reason`}
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
              maxLength={500}
              placeholder="Superseded by another request."
              className="min-h-[90px]"
              autoFocus
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={expiryTarget !== null}
        onClose={() => (expiryBusy ? undefined : setExpiryTarget(null))}
        title={expiryTarget ? `Set expiry for “${expiryTarget.title}”` : "Set approval expiry"}
        description="The approval stays pending until the lifetime elapses; the next sweep or refresh then marks it expired."
        size="sm"
        busy={expiryBusy}
        testId="approval-expiry-modal"
        footer={
          <>
            <Button variant="secondary" onClick={() => setExpiryTarget(null)} disabled={expiryBusy}>
              Cancel
            </Button>
            <Button
              type="submit"
              form={`${prefix}-expiry-form`}
              loading={expiryBusy}
              data-testid="approval-expiry-submit"
            >
              Set expiry
            </Button>
          </>
        }
      >
        <form id={`${prefix}-expiry-form`} onSubmit={submitExpiry} className="space-y-4">
          {expiryError && <Alert tone="error">{expiryError}</Alert>}
          <Field label="Time to live (minutes)" htmlFor={`${prefix}-expiry-ttl`} required hint="Between 1 minute and 43200 minutes (30 days).">
            <Input
              id={`${prefix}-expiry-ttl`}
              type="number"
              min={1}
              max={43200}
              step={1}
              value={expiryTtl}
              onChange={(event) => setExpiryTtl(event.target.value)}
              required
              autoFocus
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
