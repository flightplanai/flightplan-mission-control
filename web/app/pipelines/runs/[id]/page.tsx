"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Clock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { ApiError, api } from "@/lib/api";
import {
  errorMessage,
  formatDateTime,
  formatRelative,
  shortId,
} from "@/lib/format";
import {
  pipelinesApi,
  progressPercent,
  runStatusLabel,
  runStatusTone,
  sortStepsForDisplay,
  stepStatusLabel,
  stepStatusTone,
  type PipelineRunDetail,
  type PipelineRunStep,
} from "@/lib/pipelines";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from "@/components/ui";

function StepStatusIcon({ status }: { status: string }) {
  switch (status) {
    case "done":
      return <CheckCircle2 className="h-5 w-5 text-accent" aria-hidden />;
    case "running":
      return <RefreshCw className="h-5 w-5 text-sky-300" aria-hidden />;
    case "ready":
      return <Clock className="h-5 w-5 text-amber-300" aria-hidden />;
    case "failed":
      return <AlertTriangle className="h-5 w-5 text-rose-300" aria-hidden />;
    default:
      return <Circle className="h-5 w-5 text-muted" aria-hidden />;
  }
}

export default function PipelineRunDetailPage() {
  const params = useParams<{ id: string }>();
  const runId = typeof params?.id === "string" ? params.id : "";

  const [run, setRun] = useState<PipelineRunDetail | null>(null);
  const [projectName, setProjectName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmPause, setConfirmPause] = useState(false);
  const inFlightRef = useRef(false);

  const load = useCallback(
    async (initial = false) => {
      if (!runId || inFlightRef.current) return;
      inFlightRef.current = true;
      if (initial) setLoading(true);
      try {
        const detail = await pipelinesApi.getRun(runId);
        setRun(detail);
        setNotFound(false);
        setError(null);
        try {
          const project = await api.projects.get(detail.project_id);
          setProjectName(project.name);
        } catch {
          setProjectName(null);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setError(errorMessage(err, "Could not load pipeline run."));
        }
      } finally {
        inFlightRef.current = false;
        setLoading(false);
      }
    },
    [runId],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  // Poll every 4s while the run is active so task-hook promotions show up promptly.
  useEffect(() => {
    if (run?.status !== "active") return;
    const timer = window.setInterval(() => {
      void load(false);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [run?.status, load]);

  async function runAction(action: "pause" | "resume" | "cancel") {
    if (!run) return;
    setActionBusy(action);
    setError(null);
    try {
      const updated =
        action === "pause"
          ? await pipelinesApi.pauseRun(run.id)
          : action === "resume"
            ? await pipelinesApi.resumeRun(run.id)
            : await pipelinesApi.cancelRun(run.id);
      setRun(updated);
      setConfirmCancel(false);
      setConfirmPause(false);
      setNotice(
        action === "pause"
          ? "Run paused. New steps will not materialize until resumed."
          : action === "resume"
            ? "Run resumed. Ready steps have been materialized."
            : "Run cancelled. Existing linked tasks were left untouched.",
      );
    } catch (err) {
      setError(errorMessage(err, `Could not ${action} run.`));
      await load(false);
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRetry(step: PipelineRunStep) {
    if (!run) return;
    setActionBusy(`retry-${step.id}`);
    setError(null);
    try {
      const updated = await pipelinesApi.retryStep(run.id, step.id);
      setRun(updated);
      setNotice(`Retrying “${step.title}” with a fresh task.`);
    } catch (err) {
      setError(errorMessage(err, "Could not retry failed step."));
    } finally {
      setActionBusy(null);
    }
  }

  async function handleSync() {
    if (!run) return;
    setActionBusy("sync");
    setError(null);
    try {
      const updated = await pipelinesApi.syncRun(run.id);
      setRun(updated);
      setNotice("Reconciled step states from linked tasks.");
    } catch (err) {
      setError(errorMessage(err, "Could not sync run."));
    } finally {
      setActionBusy(null);
    }
  }

  if (loading) return <LoadingState label="Loading pipeline run" />;

  if (notFound || !run) {
    return (
      <div className="space-y-4">
        <Link
          href="/pipelines"
          className="inline-flex items-center gap-2 text-sm text-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to pipelines
        </Link>
        <Card>
          <EmptyState
            title="Pipeline run not found"
            description="This run may have been removed or you may not have access to its project."
            action={
              <Link href="/pipelines" className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line/20 bg-raised/60 px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent">
                  Back to pipelines
                </Link>
            }
          />
        </Card>
      </div>
    );
  }

  const pct = progressPercent(run.progress);
  const canPause = run.status === "active";
  const canResume = run.status === "paused";
  const canCancel = run.status === "active" || run.status === "paused" || run.status === "failed";

  return (
    <div data-testid="pipeline-run-detail-page" className="space-y-5">
      <Link
        href="/pipelines"
        className="inline-flex items-center gap-2 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to pipelines
      </Link>

      <PageHeader
        eyebrow="Pipeline run"
        title={run.template_name}
        description={`Started ${formatRelative(run.created_at)} · ${run.progress.done_steps}/${run.progress.total_steps} steps done`}
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => void handleSync()}
              loading={actionBusy === "sync"}
              disabled={actionBusy !== null}
            >
              Sync
            </Button>
            <Button
              variant="secondary"
              onClick={() => void load(false)}
              disabled={actionBusy !== null}
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </Button>
            {canResume && (
              <Button
                variant="primary"
                onClick={() => void runAction("resume")}
                loading={actionBusy === "resume"}
                disabled={actionBusy !== null}
              >
                <Play className="h-4 w-4" aria-hidden />
                Resume
              </Button>
            )}
            {canPause && (
              <Button
                variant="secondary"
                onClick={() => setConfirmPause(true)}
                disabled={actionBusy !== null}
              >
                <Pause className="h-4 w-4" aria-hidden />
                Pause
              </Button>
            )}
            {canCancel && (
              <Button
                variant="danger"
                onClick={() => setConfirmCancel(true)}
                disabled={actionBusy !== null}
              >
                <XCircle className="h-4 w-4" aria-hidden />
                Cancel
              </Button>
            )}
          </>
        }
      />

      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}

      <Card>
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone={runStatusTone(run.status)}>{runStatusLabel(run.status)}</Badge>
              {projectName ? (
                <Link href={`/projects/${run.project_id}`} className="text-sm text-accent hover:underline">
                  Project: {projectName}
                </Link>
              ) : (
                <Link href="/projects" className="text-sm text-muted hover:text-ink">
                  Project: {shortId(run.project_id, 10)}
                </Link>
              )}
            </div>
            <div className="flex flex-wrap gap-4 text-xs text-muted">
              <span>Started: {formatDateTime(run.created_at)}</span>
              <span>Completed: {run.completed_at ? formatDateTime(run.completed_at) : "—"}</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="h-2 overflow-hidden rounded-full bg-raised">
              <div
                className="h-full rounded-full bg-accent transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="text-xs text-faint">
              {run.progress.done_steps} of {run.progress.total_steps} steps done ({pct}%)
            </p>
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Step timeline"
            description="Steps become tasks when all dependencies are done and the run is active."
          />
          <CardBody>
            <ol className="space-y-4">
              {sortStepsForDisplay(run.steps).map((step, idx) => (
                <li
                  key={step.id}
                  data-testid={`run-step-${step.position}`}
                  className="relative rounded-xl border border-line/15 bg-raised/40 p-4"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="flex flex-col items-center gap-1">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full border border-line/20 bg-bg text-xs font-semibold text-muted">
                          {idx + 1}
                        </span>
                        <StepStatusIcon status={step.status} />
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-medium text-ink">{step.title}</h3>
                          <Badge tone={stepStatusTone(step.status)}>
                            {stepStatusLabel(step.status)}
                          </Badge>
                          {step.role_hint && (
                            <span className="rounded bg-bg px-2 py-0.5 text-[11px] text-muted">
                              {step.role_hint}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-faint">
                          Key <span className="font-mono text-muted">{step.step_key}</span>
                          {step.depends_on.length > 0
                            ? ` · Depends on: ${step.depends_on.join(", ")}`
                            : " · Root step (no dependencies)"}
                        </p>
                        {step.description && (
                          <p className="text-xs leading-relaxed text-muted">{step.description}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                          {step.task_id ? (
                            <>
                              <span className="inline-flex items-center gap-2">
                                <span className="text-faint">Task:</span>
                                <StatusBadge status={step.task_status} showDot={false} />
                              </span>
                              <Link
                                href={`/tasks/${step.task_id}`}
                                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                              >
                                Open task
                                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                              </Link>
                            </>
                          ) : (
                            <span className="text-faint">
                              {step.status === "skipped"
                                ? "Skipped — no task created"
                                : "Waiting for dependencies — no task yet"}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {step.status === "failed" &&
                      run.status !== "cancelled" &&
                      run.status !== "completed" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleRetry(step)}
                          loading={actionBusy === `retry-${step.id}`}
                          disabled={actionBusy !== null}
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                          Retry
                        </Button>
                      )}
                  </div>
                </li>
              ))}
            </ol>
          </CardBody>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Run summary" />
            <CardBody className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted">Template</span>
                <span className="text-ink">{run.snapshot.name || run.template_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Template ID</span>
                <Link
                  href="/pipelines"
                  className="font-mono text-xs text-accent hover:underline"
                >
                  {shortId(run.template_id, 12)}
                </Link>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Done</span>
                <span className="text-ink">{run.progress.done_steps}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Total steps</span>
                <span className="text-ink">{run.progress.total_steps}</span>
              </div>
            </CardBody>
          </Card>

          <Card>
            <details className="group">
              <summary className="cursor-pointer px-5 py-4 text-sm font-semibold text-ink">
                Frozen template snapshot
              </summary>
              <CardBody className="pt-0">
                <p className="mb-3 text-xs text-muted">
                  Immutable copy captured at run start. Later template edits never change this run.
                </p>
                <pre className="max-h-96 overflow-auto rounded-lg border border-line/15 bg-bg/70 p-3 text-xs leading-relaxed text-muted">
                  {JSON.stringify(run.snapshot, null, 2)}
                </pre>
              </CardBody>
            </details>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmPause}
        title="Pause this pipeline run?"
        description="Steps already materialized keep their tasks, but no new tasks are created when they finish until you resume."
        confirmLabel="Pause run"
        tone="primary"
        loading={actionBusy === "pause"}
        onConfirm={() => void runAction("pause")}
        onClose={() => {
          if (!actionBusy) setConfirmPause(false);
        }}
      />

      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this pipeline run?"
        description="Unstarted steps become skipped. Tasks already created are left untouched and no new tasks will be promoted."
        confirmLabel="Cancel run"
        tone="danger"
        loading={actionBusy === "cancel"}
        onConfirm={() => void runAction("cancel")}
        onClose={() => {
          if (!actionBusy) setConfirmCancel(false);
        }}
      />
    </div>
  );
}
