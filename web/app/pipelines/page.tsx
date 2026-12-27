"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  ArrowRight,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Workflow,
} from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatRelative, pluralize } from "@/lib/format";
import {
  pipelinesApi,
  progressPercent,
  runStatusLabel,
  runStatusTone,
  type PipelineRunSummary,
  type PipelineTemplate,
} from "@/lib/pipelines";
import type { Agent, Project } from "@/lib/types";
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
  LoadingState,
  PageHeader,
} from "@/components/ui";
import { LaunchRunModal } from "@/components/pipelines/LaunchRunModal";
import { TemplateFormModal } from "@/components/pipelines/TemplateFormModal";

const ARCHIVE_EXPLANATION =
  "This removes the template from the active library and prevents new runs. Existing runs keep their snapshots and task history.";

export default function PipelinesPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const router = useRouter();

  const [templates, setTemplates] = useState<PipelineTemplate[]>([]);
  const [runs, setRuns] = useState<PipelineRunSummary[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [section, setSection] = useState<"templates" | "runs">("templates");
  const [showArchived, setShowArchived] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<PipelineTemplate | null>(null);
  const [launchOpen, setLaunchOpen] = useState(false);
  const [launchTemplateId, setLaunchTemplateId] = useState<string | undefined>(undefined);
  const [archiving, setArchiving] = useState<PipelineTemplate | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    try {
      const [active, archived, runList, projectList, agentList] = await Promise.all([
        pipelinesApi.listTemplates({ archived: false, limit: 500 }),
        pipelinesApi.listTemplates({ archived: true, limit: 500 }),
        pipelinesApi.listRuns({ limit: 50 }),
        api.projects.list(),
        api.agents.list(),
      ]);
      setTemplates([...active.items, ...archived.items]);
      setRuns(runList.items);
      setProjects(projectList.items);
      setAgents(agentList.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load pipelines."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const projectNames = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects],
  );

  const visibleTemplates = useMemo(
    () => templates.filter((t) => t.archived === showArchived),
    [templates, showArchived],
  );
  const activeCount = templates.filter((t) => !t.archived).length;
  const archivedCount = templates.filter((t) => t.archived).length;

  const openCreate = () => {
    setEditingTemplate(null);
    setFormOpen(true);
  };

  const openEdit = (tpl: PipelineTemplate) => {
    setEditingTemplate(tpl);
    setFormOpen(true);
  };

  const openLaunch = (templateId?: string) => {
    setLaunchTemplateId(templateId);
    setLaunchOpen(true);
  };

  const confirmArchive = async () => {
    if (!archiving) return;
    setArchiveBusy(true);
    try {
      await pipelinesApi.archiveTemplate(archiving.id);
      setNotice(`Archived template “${archiving.name}”.`);
      setArchiving(null);
      await load(false);
    } catch (err) {
      setError(errorMessage(err, "Could not archive template."));
      setArchiving(null);
    } finally {
      setArchiveBusy(false);
    }
  };

  const unarchive = async (tpl: PipelineTemplate) => {
    try {
      await pipelinesApi.unarchiveTemplate(tpl.id);
      setNotice(`Restored template “${tpl.name}” to the active library.`);
      await load(false);
    } catch (err) {
      setError(errorMessage(err, "Could not unarchive template."));
    }
  };

  if (loading) {
    return <LoadingState label="Loading pipelines" />;
  }

  return (
    <div data-testid="pipelines-page">
      <PageHeader
        eyebrow="Workflows"
        title="Pipelines"
        description="Reusable workflows become ordinary tasks, one ready step at a time."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => void load()}
              aria-label="Refresh pipelines"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </Button>
            {isAdmin && (
              <Button variant="secondary" onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden />
                New pipeline
              </Button>
            )}
            <Button variant="primary" onClick={() => openLaunch(undefined)}>
              <Play className="h-4 w-4" aria-hidden />
              New run
            </Button>
          </>
        }
      />

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={() => void load()} />
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-line/15 bg-raised/40 p-1">
          <button
            type="button"
            onClick={() => setSection("templates")}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              section === "templates" ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"
            }`}
          >
            Templates
          </button>
          <button
            type="button"
            onClick={() => setSection("runs")}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              section === "runs" ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"
            }`}
          >
            Recent runs
          </button>
        </div>

        {section === "templates" && (
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setShowArchived(false)}
              className={`rounded-lg px-3 py-1.5 font-medium ${
                !showArchived ? "bg-raised text-ink" : "text-muted hover:text-ink"
              }`}
            >
              Active ({activeCount})
            </button>
            <button
              type="button"
              onClick={() => setShowArchived(true)}
              className={`rounded-lg px-3 py-1.5 font-medium ${
                showArchived ? "bg-raised text-ink" : "text-muted hover:text-ink"
              }`}
            >
              Archived ({archivedCount})
            </button>
          </div>
        )}
      </div>

      {section === "templates" && (
        <>
          {visibleTemplates.length === 0 ? (
            <Card>
              <EmptyState
                title={showArchived ? "No archived templates" : "No active pipeline templates"}
                description={
                  isAdmin
                    ? "Create a reusable template to turn repeatable workflows into ordinary tasks."
                    : "An admin can create a pipeline template for your team."
                }
                action={
                  isAdmin && !showArchived ? (
                    <Button variant="primary" size="sm" onClick={openCreate}>
                      <Plus className="h-4 w-4" aria-hidden />
                      New pipeline
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {visibleTemplates.map((tpl) => (
                <Card key={tpl.id} className="flex flex-col">
                  <CardHeader
                    title={tpl.name}
                    description={tpl.description || "No description provided."}
                    action={
                      <div className="flex items-center gap-2">
                        {tpl.archived && <Badge tone="neutral">Archived</Badge>}
                        <Badge tone="sky">
                          {pluralize(tpl.steps.length, "step")}
                        </Badge>
                      </div>
                    }
                  />
                  <CardBody className="flex-1 space-y-4">
                    <ol className="flex flex-wrap items-center gap-2 text-xs">
                      {tpl.steps.map((step, idx) => (
                        <li key={step.key} className="flex items-center gap-2">
                          {idx > 0 && (
                            <ArrowRight className="h-3.5 w-3.5 text-faint" aria-hidden />
                          )}
                          <span
                            className="inline-flex flex-col rounded-lg border border-line/15 bg-raised/60 px-2.5 py-1.5"
                            title={
                              step.depends_on.length > 0
                                ? `Depends on: ${step.depends_on.join(", ")}`
                                : "Parallel root step"
                            }
                          >
                            <span className="font-medium text-ink">{step.title}</span>
                            <span className="text-[10px] text-faint">
                              {step.key}
                              {step.depends_on.length > 0
                                ? ` · after ${step.depends_on.join(", ")}`
                                : " · root"}
                              {step.role_hint ? ` · ${step.role_hint}` : ""}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ol>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/10 pt-3">
                      <span className="text-xs text-faint">
                        Updated {formatRelative(tpl.updated_at)}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={tpl.archived}
                          onClick={() => openLaunch(tpl.id)}
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden />
                          Run
                        </Button>
                        {isAdmin && !tpl.archived && (
                          <>
                            <Button variant="secondary" size="sm" onClick={() => openEdit(tpl)}>
                              <Pencil className="h-3.5 w-3.5" aria-hidden />
                              Edit
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setArchiving(tpl)}
                            >
                              <Archive className="h-3.5 w-3.5" aria-hidden />
                              Archive
                            </Button>
                          </>
                        )}
                        {isAdmin && tpl.archived && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void unarchive(tpl)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                            Unarchive
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardBody>
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {section === "runs" && (
        <Card>
          <CardHeader
            title="Recent runs"
            description="Click a run to inspect its steps, linked tasks, and frozen snapshot."
            action={
              <Workflow className="h-4 w-4 text-faint" aria-hidden />
            }
          />
          {runs.length === 0 ? (
            <CardBody>
              <EmptyState
                title="No pipeline runs yet"
                description="Launch a run from any active template to start creating tasks."
                action={
                  <Button variant="primary" size="sm" onClick={() => openLaunch(undefined)}>
                    New run
                  </Button>
                }
              />
            </CardBody>
          ) : (
            <ul className="divide-y divide-line/10">
              {runs.map((run) => {
                const pct = progressPercent(run.progress);
                return (
                  <li key={run.id}>
                    <Link
                      href={`/pipelines/runs/${run.id}`}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-raised/50"
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-ink">{run.template_name}</span>
                          <Badge tone={runStatusTone(run.status)}>
                            {runStatusLabel(run.status)}
                          </Badge>
                          <span className="text-xs text-faint">
                            {projectNames.get(run.project_id) ?? `Project ${run.project_id.slice(0, 8)}`}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="h-1.5 w-40 overflow-hidden rounded-full bg-raised">
                            <div
                              className="h-full rounded-full bg-accent transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-xs text-muted">
                            {run.progress.done_steps}/{run.progress.total_steps} steps
                          </span>
                          {run.current_step_title && (
                            <span className="truncate text-xs text-faint">
                              · Current: {run.current_step_title}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted">
                        <span>{formatRelative(run.created_at)}</span>
                        <ArrowRight className="h-4 w-4 text-faint" aria-hidden />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}

      <TemplateFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        template={editingTemplate}
        onSaved={(saved) => {
          setNotice(`Template “${saved.name}” saved.`);
          void load(false);
        }}
      />

      <LaunchRunModal
        open={launchOpen}
        onClose={() => setLaunchOpen(false)}
        templates={templates}
        projects={projects}
        agents={agents}
        initialTemplateId={launchTemplateId}
        onLaunched={(run) => {
          router.push(`/pipelines/runs/${run.id}`);
        }}
      />

      <ConfirmDialog
        open={archiving !== null}
        title={archiving ? `Archive ${archiving.name}?` : "Archive template?"}
        description={ARCHIVE_EXPLANATION}
        confirmLabel="Archive template"
        tone="danger"
        loading={archiveBusy}
        onConfirm={() => void confirmArchive()}
        onClose={() => {
          if (!archiveBusy) setArchiving(null);
        }}
      />
    </div>
  );
}
