"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  FolderKanban,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatRelative, pluralize } from "@/lib/format";
import type { Agent, Project } from "@/lib/types";
import {
  Alert,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  LiveRegion,
  LoadingState,
  PageHeader,
  Select,
  StatusBadge,
} from "@/components/ui";
import { ProjectModal } from "@/components/ProjectModal";

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setRefreshing(true);
    try {
      const [projectResult, agentResult] = await Promise.all([api.projects.list(), api.agents.list()]);
      setProjects(projectResult.items);
      setAgents(agentResult.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load projects."));
      setProjects((prev) => prev ?? []);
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

  const agentById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);

  const statuses = useMemo(
    () => Array.from(new Set((projects ?? []).map((p) => p.status).filter(Boolean))),
    [projects],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (projects ?? []).filter((project) => {
      if (statusFilter !== "all" && project.status !== statusFilter) return false;
      if (!q) return true;
      return (
        project.name.toLowerCase().includes(q) ||
        (project.description ?? "").toLowerCase().includes(q) ||
        (project.slug ?? "").toLowerCase().includes(q)
      );
    });
  }, [projects, query, statusFilter]);

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (project: Project) => {
    setEditing(project);
    setModalOpen(true);
  };

  const onSaved = async (project: Project, mode: "created" | "updated") => {
    setStatus(`Project “${project.name}” ${mode}.`);
    await load(false);
  };

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setError(null);
    try {
      await api.projects.remove(deleting.id);
      setStatus(`Project “${deleting.name}” deleted.`);
      setDeleting(null);
      await load(false);
    } catch (err) {
      setError(errorMessage(err, "Could not delete the project."));
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div data-testid="projects-page">
      <PageHeader
        eyebrow="Workspace"
        title="Projects"
        description="Group tasks, chat and approvals around one mission. Assign the agents that can work on it."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => void load()}
              disabled={refreshing}
              aria-label="Refresh projects"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden
              />
              Refresh
            </Button>
            <Button onClick={openCreate} data-testid="new-project-button">
              <Plus className="h-4 w-4" aria-hidden />
              New project
            </Button>
          </>
        }
      />

      <LiveRegion message={status} />

      {error && (
        <Alert tone="error" className="mb-4" data-testid="projects-error">
          {error}
        </Alert>
      )}

      {projects === null ? (
        error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <LoadingState label="Loading projects" />
        )
      ) : projects.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-5 w-5" aria-hidden />}
          title="No projects yet"
          description="Create your first project to start grouping tasks, chat and approvals. Agents can be assigned now or later."
          action={
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden />
              New project
            </Button>
          }
          className="py-16"
        />
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search projects"
                aria-label="Search projects"
                data-testid="project-search"
                className="pl-9"
              />
            </div>
            <Select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              aria-label="Filter projects by status"
              data-testid="project-status-filter"
              wrapperClassName="sm:w-44"
            >
              <option value="all">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <p className="text-xs text-faint sm:ml-1 sm:whitespace-nowrap" aria-live="polite">
              {filtered.length} of {pluralize(projects.length, "project")}
            </p>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" aria-hidden />}
              title="No projects match these filters"
              description="Try a different search term or clear the status filter."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setQuery("");
                    setStatusFilter("all");
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="project-list">
              {filtered.map((project) => {
                const assigned = (project.agent_ids ?? [])
                  .map((id) => agentById.get(id))
                  .filter((a): a is Agent => Boolean(a));
                const unassignedCount = (project.agent_ids ?? []).length - assigned.length;
                return (
                  <li key={project.id}>
                    <article
                      data-testid={`project-card-${project.id}`}
                      className="mc-card flex h-full flex-col p-5 transition-colors hover:border-line/25"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <Link
                            href={`/projects/${project.id}`}
                            data-testid={`project-open-${project.id}`}
                            className="group inline-flex items-start gap-1.5 rounded-md text-[15px] font-semibold tracking-tight text-ink hover:text-accent"
                          >
                            <span className="break-words">{project.name}</span>
                            <ArrowUpRight
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint transition-colors group-hover:text-accent"
                              aria-hidden
                            />
                          </Link>
                          {project.slug && (
                            <p className="mt-1 font-mono text-[11px] text-faint">{project.slug}</p>
                          )}
                        </div>
                        <StatusBadge status={project.status} />
                      </div>

                      <p className="mt-3 line-clamp-3 min-h-[2.5rem] text-sm leading-relaxed text-muted">
                        {project.description?.trim() || "No description yet."}
                      </p>

                      <div className="mt-4 flex flex-wrap items-center gap-1.5">
                        {assigned.slice(0, 3).map((agent) => (
                          <span
                            key={agent.id}
                            className="inline-flex max-w-[180px] items-center gap-1.5 rounded-full border border-line/15 bg-raised/50 px-2 py-0.5 text-[11px] text-muted"
                            title={`${agent.name} · ${agent.status}`}
                          >
                            <Bot className="h-3 w-3 shrink-0 text-faint" aria-hidden />
                            <span className="truncate">{agent.name}</span>
                          </span>
                        ))}
                        {assigned.length > 3 && (
                          <span className="text-[11px] text-faint">+{assigned.length - 3} more</span>
                        )}
                        {assigned.length === 0 && (project.agent_ids ?? []).length === 0 && (
                          <span className="text-[11px] text-faint">No agents assigned</span>
                        )}
                        {unassignedCount > 0 && (
                          <span className="text-[11px] text-faint">
                            +{unassignedCount} unavailable
                          </span>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/10 pt-3">
                        <span className="text-[11px] text-faint" title={project.updated_at || project.created_at}>
                          Updated {formatRelative(project.updated_at || project.created_at, now)}
                        </span>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => openEdit(project)}
                            aria-label={`Edit ${project.name}`}
                            title="Edit project"
                            data-testid={`project-edit-${project.id}`}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => setDeleting(project)}
                            aria-label={`Delete ${project.name}`}
                            title="Delete project"
                            data-testid={`project-delete-${project.id}`}
                            className="hover:bg-rose-500/10 hover:text-rose-200"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          </Button>
                        </div>
                      </div>
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <ProjectModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSaved={onSaved}
        project={editing}
        agents={agents}
      />

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => (deleteBusy ? undefined : setDeleting(null))}
        title={`Delete “${deleting?.name ?? "project"}”?`}
        description={
          <>
            <p>
              The project is removed from Mission Control. Tasks, messages and approvals linked to it may become
              unreachable.
            </p>
            <p className="mt-2 text-faint">This action cannot be undone.</p>
          </>
        }
        confirmLabel="Delete project"
        loading={deleteBusy}
        onConfirm={() => void confirmDelete()}
        testId="project-delete-confirm"
        confirmTestId="project-delete-confirm-button"
      />
    </div>
  );
}
