"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  KeyRound,
  LockKeyhole,
  Plus,
  RefreshCw,
  Unlock,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { cx, errorMessage, formatDateTime } from "@/lib/format";
import type { Agent, Project } from "@/lib/types";
import {
  acquireResourceLease,
  estimateClockSkewMs,
  heartbeatTaskLease,
  leaseStatusTone,
  listResourceLeases,
  listTaskLeases,
  liveLeaseStatus,
  reclaimTaskLease,
  releaseResourceLease,
  releaseTask,
  remainingSecondsFromIso,
  type LeaseStatusFilter,
  type ResourceLease,
  type TaskLease,
} from "@/lib/leasesQueue";
import { LeaseCountdown } from "@/components/fleetops/LeaseCountdown";
import { useAuth } from "@/components/AppShell";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
} from "@/components/ui";

type TabKey = "task" | "resource";

const STATUS_FILTERS: Array<{ value: LeaseStatusFilter; label: string }> = [
  { value: "active", label: "Active" },
  { value: "all", label: "All" },
  { value: "expired", label: "Expired" },
  { value: "released", label: "Released" },
];

const RESOURCE_KEY_RE = /^[A-Za-z0-9._:/-]{1,200}$/;

function LeasesInner() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const initialTab: TabKey = searchParams.get("tab") === "resource" ? "resource" : "task";

  const [tab, setTab] = useState<TabKey>(initialTab);
  const [statusFilter, setStatusFilter] = useState<LeaseStatusFilter>("active");
  const [taskLeases, setTaskLeases] = useState<TaskLease[]>([]);
  const [resourceLeases, setResourceLeases] = useState<ResourceLease[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [now, setNow] = useState(() => Date.now());
  const [skewMs, setSkewMs] = useState(0);

  const [reclaimTarget, setReclaimTarget] = useState<TaskLease | null>(null);
  const [reclaimBusy, setReclaimBusy] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const [acquireOpen, setAcquireOpen] = useState(false);
  const [formKey, setFormKey] = useState("");
  const [formLabel, setFormLabel] = useState("");
  const [formAgentId, setFormAgentId] = useState("");
  const [formProjectId, setFormProjectId] = useState("");
  const [formTtl, setFormTtl] = useState("600");
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const loadSeqRef = useRef(0);

  const load = useCallback(
    async (status: LeaseStatusFilter, silent = false) => {
      const seq = ++loadSeqRef.current;
      if (!silent) setRefreshing(true);
      try {
        const [tRes, rRes] = await Promise.all([
          listTaskLeases({ status, limit: 200 }),
          listResourceLeases({ status, limit: 200 }),
        ]);
        if (seq !== loadSeqRef.current) return;
        setTaskLeases(tRes.items);
        setResourceLeases(rRes.items);
        const anchor = [...tRes.items, ...rRes.items].find((item) => item.effective_status === "active");
        if (anchor) {
          setSkewMs(estimateClockSkewMs(anchor.expires_at, anchor.remaining_seconds, Date.now()));
        } else {
          setSkewMs(0);
        }
        setError(null);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setError(errorMessage(err, "Could not load leases."));
      } finally {
        if (seq === loadSeqRef.current) {
          setLoaded(true);
          if (!silent) setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void load(statusFilter, false);
    const poll = window.setInterval(() => void load(statusFilter, true), 8_000);
    return () => window.clearInterval(poll);
  }, [load, statusFilter]);

  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(clock);
  }, []);

  const loadMetadata = useCallback(async () => {
    try {
      const [aRes, pRes] = await Promise.all([
        apiFetch<{ items: Agent[]; total: number }>("/api/mc/agents?limit=500"),
        apiFetch<{ items: Project[]; total: number }>("/api/mc/projects?limit=500"),
      ]);
      setAgents(aRes.items);
      setProjects(pRes.items);
    } catch {
      // Metadata is optional for rendering existing leases.
    }
  }, []);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  const taskRows = useMemo(
    () =>
      taskLeases.map((lease) => ({
        lease,
        liveStatus: liveLeaseStatus(lease, now, skewMs),
        secondsLeft: remainingSecondsFromIso(lease.expires_at, now, skewMs),
      })),
    [taskLeases, now, skewMs],
  );

  const resourceRows = useMemo(
    () =>
      resourceLeases.map((lease) => ({
        lease,
        liveStatus: liveLeaseStatus(lease, now, skewMs),
        secondsLeft: remainingSecondsFromIso(lease.expires_at, now, skewMs),
      })),
    [resourceLeases, now, skewMs],
  );

  const activeTaskCount = useMemo(
    () => taskLeases.filter((l) => liveLeaseStatus(l, now, skewMs) === "active").length,
    [taskLeases, now, skewMs],
  );
  const activeResourceCount = useMemo(
    () => resourceLeases.filter((l) => liveLeaseStatus(l, now, skewMs) === "active").length,
    [resourceLeases, now, skewMs],
  );

  const refreshCurrent = async () => {
    await load(statusFilter, false);
  };

  const handleReleaseTask = async (lease: TaskLease) => {
    setRowBusyId(lease.id);
    setActionError(null);
    setNotice(null);
    try {
      const res = await releaseTask(lease.task_id, "Released by operator from Leases page");
      setNotice(
        res.released
          ? `Released lease on “${lease.task_title ?? "task"}”; task returned to queued.`
          : `Lease on “${lease.task_title ?? "task"}” was already inactive.`,
      );
      await refreshCurrent();
    } catch (err) {
      setActionError(errorMessage(err, "Could not release task lease."));
    } finally {
      setRowBusyId(null);
    }
  };

  const handleHeartbeat = async (lease: TaskLease) => {
    setRowBusyId(lease.id);
    setActionError(null);
    try {
      await heartbeatTaskLease(lease.id, 300);
      setNotice(`Extended lease on “${lease.task_title ?? "task"}” by 5 minutes.`);
      await refreshCurrent();
    } catch (err) {
      setActionError(errorMessage(err, "Could not extend lease."));
    } finally {
      setRowBusyId(null);
    }
  };

  const handleConfirmReclaim = async () => {
    if (!reclaimTarget) return;
    setReclaimBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await reclaimTaskLease(reclaimTarget.id);
      setNotice(`Reclaimed lease on “${reclaimTarget.task_title ?? "task"}”; task returned to queue.`);
      setReclaimTarget(null);
      await refreshCurrent();
    } catch (err) {
      setActionError(errorMessage(err, "Could not reclaim lease."));
      setReclaimTarget(null);
    } finally {
      setReclaimBusy(false);
    }
  };

  const handleReleaseResource = async (lease: ResourceLease) => {
    setRowBusyId(lease.id);
    setActionError(null);
    setNotice(null);
    try {
      const res = await releaseResourceLease(lease.id);
      setNotice(
        res.released
          ? `Released resource lock “${lease.resource_key}”.`
          : `Resource lock “${lease.resource_key}” was already inactive.`,
      );
      await refreshCurrent();
    } catch (err) {
      setActionError(errorMessage(err, "Could not release resource lease."));
    } finally {
      setRowBusyId(null);
    }
  };

  const openAcquireForm = () => {
    setFormKey("");
    setFormLabel("");
    setFormAgentId("");
    setFormProjectId("");
    setFormTtl("600");
    setFormError(null);
    setAcquireOpen(true);
  };

  const submitAcquire = async (event: React.FormEvent) => {
    event.preventDefault();
    if (formBusy) return;
    if (!RESOURCE_KEY_RE.test(formKey)) {
      setFormError("Resource key must be 1-200 chars: letters, digits, '.', '_', ':', '/', '-' (no spaces).");
      return;
    }
    if (!formAgentId) {
      setFormError("Choose the agent that will hold this resource lease.");
      return;
    }
    const ttl = Number(formTtl);
    if (!Number.isInteger(ttl) || ttl < 15 || ttl > 86400) {
      setFormError("TTL must be a whole number between 15 and 86400 seconds.");
      return;
    }
    setFormBusy(true);
    setFormError(null);
    try {
      const created = await acquireResourceLease({
        resource_key: formKey,
        label: formLabel.trim(),
        agent_id: formAgentId,
        project_id: formProjectId || undefined,
        ttl_seconds: ttl,
      });
      setAcquireOpen(false);
      setTab("resource");
      setStatusFilter("active");
      setNotice(`Acquired resource lease “${created.resource_key}” on ${created.agent_name ?? "agent"}.`);
      await load("active", false);
    } catch (err) {
      setFormError(errorMessage(err, "Could not acquire resource lease (resource may be locked)."));
    } finally {
      setFormBusy(false);
    }
  };

  const emptyTitle =
    statusFilter === "active"
      ? "No active leases right now"
      : statusFilter === "expired"
        ? "No expired leases"
        : statusFilter === "released"
          ? "No released leases"
          : "No leases recorded yet";

  return (
    <div data-testid="leases-page">
      <PageHeader
        eyebrow="Fleet operations"
        title="Leases"
        description="Live task leases and exclusive resource locks. TTL countdowns tick locally every second; list refreshes every 8 seconds."
        actions={
          <>
            <Button variant="primary" onClick={openAcquireForm}>
              <Plus className="h-4 w-4" aria-hidden />
              Acquire resource lease
            </Button>
            <Button variant="secondary" onClick={() => void refreshCurrent()} disabled={refreshing}>
              <RefreshCw
                className={cx("h-4 w-4", refreshing && "animate-spin motion-reduce:animate-none")}
                aria-hidden
              />
              Refresh
            </Button>
          </>
        }
      />

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={() => void refreshCurrent()} />
        </div>
      )}
      {actionError && (
        <div className="mb-4">
          <Alert tone="error">{actionError}</Alert>
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Lease type">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "task"}
            onClick={() => setTab("task")}
            className={cx(
              "inline-flex h-9 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors",
              tab === "task"
                ? "border-accent/40 bg-accent/10 text-accent"
                : "border-line/20 bg-surface/60 text-muted hover:text-ink",
            )}
          >
            <KeyRound className="h-4 w-4" aria-hidden />
            Task leases
            <Badge tone="accent">{activeTaskCount}</Badge>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "resource"}
            onClick={() => setTab("resource")}
            className={cx(
              "inline-flex h-9 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors",
              tab === "resource"
                ? "border-accent/40 bg-accent/10 text-accent"
                : "border-line/20 bg-surface/60 text-muted hover:text-ink",
            )}
          >
            <LockKeyhole className="h-4 w-4" aria-hidden />
            Resource leases
            <Badge tone="accent">{activeResourceCount}</Badge>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" aria-label="Lease status filter">
          {STATUS_FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => setStatusFilter(item.value)}
              className={cx(
                "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                statusFilter === item.value
                  ? "bg-accent/15 text-accent"
                  : "text-muted hover:bg-raised/60 hover:text-ink",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {!loaded && !error ? (
        <LoadingState label="Loading leases" />
      ) : tab === "task" ? (
        <Card>
          <CardHeader
            title="Task leases"
            description="Reclaim or release returns an in-progress task to the queue so another agent can pick it up."
            action={<Badge tone="accent">{taskRows.length}</Badge>}
          />
          <CardBody>
            {taskRows.length === 0 ? (
              <EmptyState
                title={emptyTitle}
                description="Agents claim task leases when they start queued work, or operators can assign work from the Queue page."
                action={
                  <Link
                    href="/queue"
                    className="inline-flex h-8 items-center rounded-lg border border-line/25 bg-raised/60 px-3 text-xs font-medium text-ink hover:bg-raised"
                  >
                    Open queue
                  </Link>
                }
              />
            ) : (
              <ul className="space-y-3">
                {taskRows.map(({ lease, liveStatus, secondsLeft }) => (
                  <li
                    key={lease.id}
                    className="rounded-xl border border-line/15 bg-bg/30 p-4 transition-colors hover:border-line/25"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/tasks/${lease.task_id}`}
                            className="group inline-flex items-center gap-1.5 font-medium text-ink hover:text-accent"
                          >
                            {lease.task_title ?? `Task ${lease.task_id.slice(0, 8)}`}
                            <ArrowUpRight
                              className="h-3.5 w-3.5 text-faint group-hover:text-accent"
                              aria-hidden
                            />
                          </Link>
                          {lease.task_status && <Badge tone="neutral">{lease.task_status.replace(/_/g, " ")}</Badge>}
                        </div>
                        <p className="mt-1 text-xs text-muted">
                          Holder:{" "}
                          <Link href={`/agents/${lease.agent_id}`} className="font-medium text-ink hover:text-accent">
                            {lease.agent_name ?? lease.agent_id.slice(0, 8)}
                          </Link>
                        </p>
                        <p className="mt-1 text-xs text-faint">
                          Leased {formatDateTime(lease.leased_at)} · Expires {formatDateTime(lease.expires_at)}
                        </p>
                      </div>
                      <LeaseCountdown remainingSeconds={secondsLeft} status={liveStatus} />
                    </div>

                    {liveStatus === "active" && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line/10 pt-3">
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={rowBusyId === lease.id}
                          onClick={() => void handleReleaseTask(lease)}
                        >
                          <Unlock className="h-3.5 w-3.5" aria-hidden />
                          Release task
                        </Button>
                        <Button
                          variant="subtle"
                          size="sm"
                          disabled={rowBusyId === lease.id}
                          onClick={() => void handleHeartbeat(lease)}
                        >
                          Extend 5m
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={rowBusyId === lease.id}
                          onClick={() => setReclaimTarget(lease)}
                        >
                          Reclaim
                        </Button>
                        <span className="text-xs text-faint">
                          Reclaim force-releases the lease and returns work to the queue.
                        </span>
                      </div>
                    )}
                    {liveStatus !== "active" && (
                      <div className="mt-2 text-xs text-faint">
                        {lease.released_at
                          ? `Ended ${formatDateTime(lease.released_at)}`
                          : `Lease ${liveStatus}`}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      ) : (
        <Card>
          <CardHeader
            title="Resource leases"
            description="Mutual-exclusion locks on named resources like gpu:0, browser-profile-1 or repo:main."
            action={
              <Button variant="subtle" size="sm" onClick={openAcquireForm}>
                <Plus className="h-3.5 w-3.5" aria-hidden />
                Acquire resource lease
              </Button>
            }
          />
          <CardBody>
            {resourceRows.length === 0 ? (
              <EmptyState
                title={emptyTitle}
                description="Acquire a named resource lock to reserve a GPU, browser profile or repository branch for an agent."
                action={
                  <Button variant="secondary" size="sm" onClick={openAcquireForm}>
                    Acquire resource lease
                  </Button>
                }
              />
            ) : (
              <ul className="space-y-3">
                {resourceRows.map(({ lease, liveStatus, secondsLeft }) => (
                  <li
                    key={lease.id}
                    className="rounded-xl border border-line/15 bg-bg/30 p-4 transition-colors hover:border-line/25"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="font-mono text-sm font-semibold text-ink">
                            {lease.resource_key}
                          </code>
                          {lease.label && <span className="text-sm text-muted">— {lease.label}</span>}
                        </div>
                        <p className="mt-1 text-xs text-muted">
                          Holder:{" "}
                          <Link href={`/agents/${lease.agent_id}`} className="font-medium text-ink hover:text-accent">
                            {lease.agent_name ?? lease.agent_id.slice(0, 8)}
                          </Link>
                        </p>
                        <p className="mt-1 text-xs text-faint">
                          Acquired {formatDateTime(lease.acquired_at)} · Expires {formatDateTime(lease.expires_at)}
                        </p>
                      </div>
                      <LeaseCountdown remainingSeconds={secondsLeft} status={liveStatus} />
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/10 pt-3">
                      <div>
                        {liveStatus === "active" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={rowBusyId === lease.id}
                            onClick={() => void handleReleaseResource(lease)}
                          >
                            <Unlock className="h-3.5 w-3.5" aria-hidden />
                            Release
                          </Button>
                        ) : (
                          <span className="text-xs text-faint">
                            {lease.released_at
                              ? `Released ${formatDateTime(lease.released_at)}`
                              : `Lock is ${liveStatus}`}
                          </span>
                        )}
                      </div>
                      <Badge tone={leaseStatusTone(liveStatus)}>{liveStatus}</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(reclaimTarget)}
        title="Reclaim this task lease?"
        description={
          reclaimTarget
            ? `This immediately revokes the lease held by ${reclaimTarget.agent_name ?? "the current agent"} on “${reclaimTarget.task_title ?? "this task"}” and returns the task to the queue.`
            : undefined
        }
        confirmLabel="Reclaim lease"
        tone="danger"
        loading={reclaimBusy}
        onConfirm={() => void handleConfirmReclaim()}
        onClose={() => {
          if (!reclaimBusy) setReclaimTarget(null);
        }}
      />

      <Modal
        open={acquireOpen}
        onClose={() => {
          if (!formBusy) setAcquireOpen(false);
        }}
        title="Acquire resource lease"
        description="Lock a named resource for an agent. Another agent cannot acquire the same key until it is released or expires."
        busy={formBusy}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAcquireOpen(false)} disabled={formBusy}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="acquire-resource-form" loading={formBusy}>
              Acquire lease
            </Button>
          </>
        }
      >
        <form id="acquire-resource-form" onSubmit={(e) => void submitAcquire(e)} className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}
          <Field
            label="Resource key"
            htmlFor="resource-key-input"
            required
            hint="Allowed: letters, digits and . _ : / - (e.g. gpu:0, browser-profile-1, repo:main)."
          >
            <Input
              id="resource-key-input"
              value={formKey}
              onChange={(e) => setFormKey(e.target.value)}
              placeholder="gpu:0"
              maxLength={200}
              required
            />
          </Field>
          <Field label="Label" htmlFor="resource-label-input" optional>
            <Input
              id="resource-label-input"
              value={formLabel}
              onChange={(e) => setFormLabel(e.target.value)}
              placeholder="Render GPU in lab rack"
              maxLength={200}
            />
          </Field>
          <Field label="Holder agent" htmlFor="resource-agent-select" required>
            <Select
              id="resource-agent-select"
              value={formAgentId}
              onChange={(e) => setFormAgentId(e.target.value)}
              required
            >
              <option value="">Select agent…</option>
              {agents
                .filter((a) => String(a.status) !== "disabled")
                .map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                    {agent.role ? ` (${agent.role})` : ""}
                  </option>
                ))}
            </Select>
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Project" htmlFor="resource-project-select" optional>
              <Select
                id="resource-project-select"
                value={formProjectId}
                onChange={(e) => setFormProjectId(e.target.value)}
              >
                <option value="">No project scope</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="TTL (seconds)" htmlFor="resource-ttl-input" hint="15 – 86400s">
              <Input
                id="resource-ttl-input"
                type="number"
                min={15}
                max={86400}
                step={1}
                value={formTtl}
                onChange={(e) => setFormTtl(e.target.value)}
              />
            </Field>
          </div>
          <p className="text-xs text-faint">
            Operator: {user?.name || user?.email || "signed-in user"}. Same-agent re-acquisition renews the existing lock.
          </p>
        </form>
      </Modal>
    </div>
  );
}

export default function LeasesPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading leases" />}>
      <LeasesInner />
    </Suspense>
  );
}
