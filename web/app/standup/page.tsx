"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertOctagon, CheckCircle2, RefreshCw, Sparkles } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { errorMessage, formatCompact, formatUsd } from "@/lib/format";
import {
  formatIsoLocal,
  type StandupBriefingResponse,
  type StandupDigest,
  type StandupTaskItem,
} from "@/lib/schedules";
import type { Project } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  LoadingState,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
} from "@/components/ui";

function TaskDigestList({
  items,
  emptyLabel,
}: {
  items: StandupTaskItem[];
  emptyLabel: string;
}) {
  if (!items || items.length === 0) {
    return <p className="py-6 text-center text-sm text-muted">{emptyLabel}</p>;
  }
  return (
    <ul className="divide-y divide-line/10">
      {items.map((item) => (
        <li key={item.task_id} className="py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <Link
              href={`/tasks/${item.task_id}`}
              className="text-sm font-medium text-ink hover:text-accent hover:underline"
            >
              {item.title}
            </Link>
            <StatusBadge status={item.status} />
          </div>
          {item.summary && <p className="mt-1 line-clamp-2 text-xs text-muted">{item.summary}</p>}
          {item.updated_at && (
            <p className="mt-1 text-[11px] text-faint">Updated {formatIsoLocal(item.updated_at)}</p>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function StandupPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectFilter, setProjectFilter] = useState("");
  const [digest, setDigest] = useState<StandupDigest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [briefing, setBriefing] = useState<StandupBriefingResponse | null>(null);
  const [briefingBusy, setBriefingBusy] = useState(false);
  const [briefingError, setBriefingError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<{ items?: Project[] } | Project[]>("/api/mc/projects")
      .then((data) => {
        if (!active) return;
        const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
        setProjects(items);
      })
      .catch(() => {
        // Digest itself surfaces connectivity errors; project filter stays optional.
      });
    return () => {
      active = false;
    };
  }, []);

  const loadDigest = useCallback(async (projectId: string) => {
    setLoading(true);
    try {
      const suffix = projectId ? `?project_id=${encodeURIComponent(projectId)}` : "";
      const data = await apiFetch<StandupDigest>(`/api/mc/standup${suffix}`);
      setDigest(data);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load standup digest."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDigest(projectFilter);
  }, [loadDigest, projectFilter]);

  const generateBriefing = async () => {
    setBriefingBusy(true);
    setBriefingError(null);
    try {
      const res = await apiFetch<StandupBriefingResponse>("/api/mc/standup/briefing", {
        method: "POST",
        body: { project_id: projectFilter || null, language: "English" },
      });
      setBriefing(res);
      if (res.digest) setDigest(res.digest);
    } catch (err) {
      setBriefingError(errorMessage(err, "Could not generate standup briefing."));
    } finally {
      setBriefingBusy(false);
    }
  };

  const modeLabel = briefing
    ? briefing.mode === "model"
      ? "FlightPlan model"
      : "Template summary"
    : null;

  return (
    <div data-testid="standup-page" className="space-y-6">
      <PageHeader
        eyebrow="Executive operations"
        title="Standup"
        description="Last-24-hour completion, blocker, approval and model-cost summary across your visible projects."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              wrapperClassName="min-w-[200px]"
            >
              <option value="">All visible projects</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
            <Button variant="secondary" onClick={() => void loadDigest(projectFilter)} disabled={loading}>
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </Button>
          </div>
        }
      />

      {error && <Alert tone="error">{error}</Alert>}

      {loading && !digest ? (
        <LoadingState label="Loading standup digest" />
      ) : digest ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard
              label="Completed (24h)"
              value={digest.completed}
              hint={`${digest.failed} failed in window · ${digest.review} in review`}
              icon={<CheckCircle2 className="h-4 w-4" aria-hidden />}
              tone="accent"
              testId="kpi-completed"
            />
            <StatCard
              label="Blockers"
              value={digest.blockers?.length ?? digest.blocked}
              hint={`${digest.blocked} blocked · ${digest.failed} failed`}
              icon={<AlertOctagon className="h-4 w-4" aria-hidden />}
              tone={digest.blockers?.length ? "amber" : "default"}
              testId="kpi-blockers"
            />
            <StatCard
              label="Pending approvals"
              value={digest.pending_approvals}
              hint={`${digest.refusals_24h} policy refusals (24h)`}
              testId="kpi-approvals"
            />
            <StatCard
              label="Model cost (24h)"
              value={formatUsd(digest.cost_usd)}
              hint={`${formatCompact(digest.tokens_in)} in · ${formatCompact(digest.tokens_out)} out tokens`}
              testId="kpi-cost"
            />
            <StatCard
              label="Agents online"
              value={`${digest.agents_online} / ${digest.agents_total}`}
              hint={`${digest.in_progress} tasks in progress · ${digest.queued} queued`}
              testId="kpi-agents-online"
            />
          </div>

          <Card>
            <CardHeader
              title="Executive briefing"
              description="Factual template summary with optional FlightPlan model polish (automatic fallback on error)."
              action={
                <div className="flex items-center gap-2">
                  {briefing && modeLabel && (
                    <span data-testid="briefing-mode-badge" className="inline-flex">
                      <Badge tone={briefing.mode === "model" ? "accent" : "sky"}>{modeLabel}</Badge>
                    </span>
                  )}
                  <Button
                    onClick={() => void generateBriefing()}
                    loading={briefingBusy}
                    data-testid="generate-briefing"
                  >
                    <Sparkles className="h-4 w-4" aria-hidden />
                    Generate briefing
                  </Button>
                </div>
              }
            />
            <CardBody className="space-y-3">
              {briefingError && <Alert tone="error">{briefingError}</Alert>}
              {briefing ? (
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-ink">
                  {briefing.briefing_markdown}
                </div>
              ) : (
                <p className="text-sm text-muted">
                  Click “Generate briefing” to summarize completions, blockers, pending approvals and model spend.
                </p>
              )}
            </CardBody>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Recent highlights"
                description="Most recently completed visible tasks."
                action={<Badge tone="accent">{digest.highlights?.length ?? 0}</Badge>}
              />
              <CardBody>
                {digest.highlights?.length ? (
                  <TaskDigestList items={digest.highlights} emptyLabel="No completions yet." />
                ) : (
                  <EmptyState title="No highlights yet" description="Completed tasks will appear here." className="py-6" />
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader
                title="Blockers and failures"
                description="Blocked or failed visible tasks needing attention."
                action={<Badge tone={digest.blockers?.length ? "amber" : "neutral"}>{digest.blockers?.length ?? 0}</Badge>}
              />
              <CardBody>
                {digest.blockers?.length ? (
                  <TaskDigestList items={digest.blockers} emptyLabel="No blockers." />
                ) : (
                  <EmptyState title="No blockers" description="No blocked or failed tasks right now." className="py-6" />
                )}
              </CardBody>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
