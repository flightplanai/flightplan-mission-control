"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileStack, RefreshCw, Search, Upload, X } from "lucide-react";

import { api } from "@/lib/api";
import { type Artifact, type ArtifactPreview, artifactsApi, downloadArtifact, formatBytes } from "@/lib/artifacts";
import { cx, errorMessage, formatRelative, shortId } from "@/lib/format";
import type { Project, Task } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LiveRegion,
  LoadingState,
  PageHeader,
  Select,
} from "@/components/ui";
import { ArtifactKindIcon } from "@/components/artifacts/ArtifactIcon";
import { ArtifactPreviewPane } from "@/components/artifacts/ArtifactPreviewPane";
import { UploadArtifactModal } from "@/components/artifacts/UploadArtifactModal";

const PAGE_LIMIT = 100;

function ArtifactsBrowser() {
  const searchParams = useSearchParams();
  const urlProjectId = searchParams.get("project_id") ?? "";
  const urlTaskId = searchParams.get("task_id") ?? "";

  const [projects, setProjects] = useState<Project[]>([]);
  const [projectFilter, setProjectFilter] = useState(urlProjectId);
  const [taskFilter, setTaskFilter] = useState(urlTaskId);
  const [search, setSearch] = useState("");
  const [filterTasks, setFilterTasks] = useState<Task[]>([]);
  const [allTasks, setAllTasks] = useState<Task[]>([]);

  const [artifacts, setArtifacts] = useState<Artifact[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ArtifactPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Artifact | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const latestListRequestRef = useRef(0);
  const latestPreviewRequestRef = useRef(0);

  // Respond to client-side navigation to ?project_id=... or ?task_id=... deep links.
  useEffect(() => {
    if (urlProjectId) setProjectFilter(urlProjectId);
    if (urlTaskId) setTaskFilter(urlTaskId);
  }, [urlProjectId, urlTaskId]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([api.projects.list(), api.tasks.list({ limit: 500 })])
      .then(([projectResult, taskResult]) => {
        if (cancelled) return;
        setProjects(projectResult.items);
        setAllTasks(taskResult.items);
        setProjectsError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setProjectsError(errorMessage(err, "Could not load project filters."));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void api.tasks
      .list({ ...(projectFilter ? { project_id: projectFilter } : {}), limit: 500 })
      .then((result) => {
        if (cancelled) return;
        const matching = result.items.filter((task) => !projectFilter || task.project_id === projectFilter);
        setFilterTasks(matching);
        // Resolve a task-only deep link into its project so the project Select reflects it.
        if (!projectFilter && urlTaskId) {
          const deepTask = matching.find((task) => task.id === urlTaskId);
          if (deepTask) setProjectFilter(deepTask.project_id);
        }
      })
      .catch(() => {
        if (!cancelled) setFilterTasks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectFilter, urlTaskId]);

  const fetchPage = useCallback(
    async (offset: number, append: boolean) => {
      const requestId = ++latestListRequestRef.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const result = await artifactsApi.list({
          ...(projectFilter ? { project_id: projectFilter } : {}),
          ...(taskFilter ? { task_id: taskFilter } : {}),
          limit: PAGE_LIMIT,
          offset,
        });
        if (requestId !== latestListRequestRef.current) return;
        setArtifacts((previous) => (append && previous ? [...previous, ...result.items] : result.items));
        setTotal(result.total);
        setError(null);
      } catch (err) {
        if (requestId !== latestListRequestRef.current) return;
        setError(errorMessage(err, "Could not load artifacts."));
        if (!append) {
          setArtifacts((previous) => previous ?? []);
          setTotal(0);
        }
      } finally {
        if (requestId === latestListRequestRef.current) {
          setLoading(false);
          setLoadingMore(false);
          setRefreshing(false);
        }
      }
    },
    [projectFilter, taskFilter],
  );

  useEffect(() => {
    void fetchPage(0, false);
  }, [fetchPage]);

  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const taskById = useMemo(() => new Map(allTasks.map((task) => [task.id, task])), [allTasks]);

  const visibleArtifacts = useMemo(() => {
    const items = artifacts ?? [];
    const query = search.trim().toLowerCase();
    return query ? items.filter((item) => item.filename.toLowerCase().includes(query)) : items;
  }, [artifacts, search]);

  useEffect(() => {
    if (visibleArtifacts.length === 0) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (!selectedId || !visibleArtifacts.some((item) => item.id === selectedId)) {
      setSelectedId(visibleArtifacts[0].id);
    }
  }, [visibleArtifacts, selectedId]);

  const selectedArtifact = useMemo(
    () => (artifacts ?? []).find((item) => item.id === selectedId) ?? null,
    [artifacts, selectedId],
  );

  useEffect(() => {
    const requestId = ++latestPreviewRequestRef.current;
    if (!selectedArtifact || selectedArtifact.preview_kind === "none") {
      setPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    artifactsApi
      .preview(selectedArtifact.id)
      .then((result) => {
        if (requestId === latestPreviewRequestRef.current) setPreview(result);
      })
      .catch((err: unknown) => {
        if (requestId !== latestPreviewRequestRef.current) return;
        setPreview(null);
        setPreviewError(errorMessage(err, "Could not load artifact preview."));
      })
      .finally(() => {
        if (requestId === latestPreviewRequestRef.current) setPreviewLoading(false);
      });
  }, [selectedArtifact, previewNonce]);

  const handleRefresh = () => {
    setRefreshing(true);
    void fetchPage(0, false);
  };

  const handleDownload = async (artifact: Artifact) => {
    if (downloadingId) return;
    setDownloadingId(artifact.id);
    try {
      await downloadArtifact(artifact.id, artifact.filename);
      setStatus(`Download started for ${artifact.filename}.`);
    } catch (err) {
      setError(errorMessage(err, `Could not download ${artifact.filename}.`));
    } finally {
      setDownloadingId(null);
    }
  };

  const handleUploaded = async (created: Artifact) => {
    setStatus(`Uploaded ${created.filename}.`);
    setSearch("");
    setSelectedId(created.id);
    if (projectFilter && projectFilter !== created.project_id) {
      setProjectFilter(created.project_id);
      setTaskFilter("");
    } else {
      await fetchPage(0, false);
      setSelectedId(created.id);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const target = deleteTarget;
    try {
      await artifactsApi.remove(target.id);
      setStatus(`Deleted ${target.filename}.`);
      setDeleteTarget(null);
      setSelectedId(null);
      await fetchPage(0, false);
    } catch (err) {
      setDeleteError(errorMessage(err, "Could not delete artifact."));
    } finally {
      setDeleting(false);
    }
  };

  const hasActiveFilters = Boolean(projectFilter || taskFilter || search);
  const initialLoading = artifacts === null && loading;

  return (
    <div data-testid="artifacts-page" className="min-w-0">
      <PageHeader
        eyebrow="Deliverables"
        title="Artifacts"
        description="Browse deliverables uploaded by operators and agents. Preview text safely or download original files with verified hashes."
        actions={
          <>
            <Button variant="secondary" onClick={handleRefresh} disabled={refreshing || loading}>
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />
              Refresh
            </Button>
            <Button onClick={() => setUploadOpen(true)} data-testid="upload-artifact-button">
              <Upload className="h-4 w-4" aria-hidden />
              Upload artifact
            </Button>
          </>
        }
      />

      <LiveRegion message={status} />

      {(error || projectsError) && (
        <Alert tone="error" className="mb-4">
          {error ?? projectsError}
        </Alert>
      )}

      <Card className="mb-4 p-4">
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] xl:items-end">
          <Field label="Project" htmlFor="artifact-filter-project" className="min-w-0">
            <Select
              id="artifact-filter-project"
              value={projectFilter}
              wrapperClassName="min-w-0 w-full"
              onChange={(event) => {
                setProjectFilter(event.target.value);
                setTaskFilter("");
              }}
            >
              <option value="">All projects</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Task" htmlFor="artifact-filter-task" className="min-w-0">
            <Select
              id="artifact-filter-task"
              value={taskFilter}
              wrapperClassName="min-w-0 w-full"
              onChange={(event) => setTaskFilter(event.target.value)}
            >
              <option value="">All tasks</option>
              {filterTasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.title}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Filename" htmlFor="artifact-filter-search" className="min-w-0">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-faint" aria-hidden />
              <Input
                id="artifact-filter-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search filename…"
                className="pl-9"
              />
            </div>
          </Field>
          <div className="flex items-center">
            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setProjectFilter("");
                  setTaskFilter("");
                  setSearch("");
                }}
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                Clear filters
              </Button>
            )}
          </div>
        </div>
      </Card>

      {initialLoading ? (
        <LoadingState label="Loading artifacts" />
      ) : artifacts !== null && artifacts.length === 0 && error ? (
        <ErrorState message={error} onRetry={() => void fetchPage(0, false)} />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]">
          <Card className="min-w-0 self-start overflow-hidden" data-testid="artifact-list-panel">
            <div className="flex items-center justify-between gap-3 border-b border-line/10 px-4 py-3.5">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-ink">Deliverables</h2>
                <Badge tone="neutral">{total}</Badge>
              </div>
              <span className="text-[11px] text-faint">{formatBytes((artifacts ?? []).reduce((sum, a) => sum + a.size_bytes, 0))} loaded</span>
            </div>

            {visibleArtifacts.length === 0 ? (
              <EmptyState
                icon={<FileStack className="h-5 w-5" aria-hidden />}
                title={hasActiveFilters ? "No matching artifacts" : "No artifacts yet"}
                description={
                  hasActiveFilters
                    ? "Try clearing the filters or searching for a different filename."
                    : "Upload a report, log or binary deliverable, or let an agent upload task output here."
                }
                action={
                  hasActiveFilters ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setProjectFilter("");
                        setTaskFilter("");
                        setSearch("");
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setUploadOpen(true)}>
                      <Upload className="h-3.5 w-3.5" aria-hidden />
                      Upload artifact
                    </Button>
                  )
                }
                className="m-4 py-10"
              />
            ) : (
              <ul className="max-h-[38rem] divide-y divide-line/10 overflow-y-auto" data-testid="artifact-list">
                {visibleArtifacts.map((artifact) => {
                  const selected = artifact.id === selectedId;
                  const projectName = projectById.get(artifact.project_id)?.name ?? shortId(artifact.project_id);
                  const taskTitle = artifact.task_id
                    ? taskById.get(artifact.task_id)?.title ?? shortId(artifact.task_id)
                    : null;
                  return (
                    <li key={artifact.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(artifact.id)}
                        aria-pressed={selected}
                        data-testid={`artifact-row-${artifact.id}`}
                        className={cx(
                          "flex w-full min-w-0 items-start gap-3 border-l-2 px-4 py-3.5 text-left transition-colors",
                          selected
                            ? "border-accent bg-accent/10"
                            : "border-transparent hover:bg-raised/50",
                        )}
                      >
                        <span className="mt-0.5 shrink-0 text-muted">
                          <ArtifactKindIcon contentType={artifact.content_type} filename={artifact.filename} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink" title={artifact.filename}>
                            {artifact.filename}
                          </span>
                          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                            <span>{formatBytes(artifact.size_bytes)}</span>
                            <span aria-hidden>·</span>
                            <span>{formatRelative(artifact.created_at)}</span>
                            <Badge tone={artifact.preview_kind === "none" ? "neutral" : "sky"}>
                              {artifact.preview_kind}
                            </Badge>
                          </span>
                          <span className="mt-1 block truncate text-[11px] text-faint" title={taskTitle ? `${projectName} / ${taskTitle}` : projectName}>
                            {taskTitle ? `${projectName} / ${taskTitle}` : projectName}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {(artifacts?.length ?? 0) < total && (
              <div className="border-t border-line/10 p-3 text-center">
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  loading={loadingMore}
                  onClick={() => void fetchPage(artifacts?.length ?? 0, true)}
                >
                  Load more ({artifacts?.length ?? 0} of {total})
                </Button>
              </div>
            )}
          </Card>

          <div className="min-w-0">
            {deleteError && !deleteTarget && (
              <Alert tone="error" className="mb-3">
                {deleteError}
              </Alert>
            )}
            <ArtifactPreviewPane
              artifact={selectedArtifact}
              projectName={selectedArtifact ? projectById.get(selectedArtifact.project_id)?.name : undefined}
              taskTitle={selectedArtifact?.task_id ? taskById.get(selectedArtifact.task_id)?.title : undefined}
              preview={preview}
              previewLoading={previewLoading}
              previewError={previewError}
              onRetryPreview={() => setPreviewNonce((value) => value + 1)}
              onDownload={(artifact) => void handleDownload(artifact)}
              downloadingId={downloadingId}
              onRequestDelete={(artifact) => {
                setDeleteError(null);
                setDeleteTarget(artifact);
              }}
            />
          </div>
        </div>
      )}

      <UploadArtifactModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        projects={projects}
        initialProjectId={projectFilter}
        onUploaded={handleUploaded}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.filename ?? "artifact"}?`}
        description={
          deleteTarget ? (
            <div className="space-y-2">
              {deleteError && <p className="text-rose-300">{deleteError}</p>}
              <p>
                This permanently removes the stored file and its metadata ({formatBytes(deleteTarget.size_bytes)}). The task and project are not affected.
              </p>
            </div>
          ) : undefined
        }
        confirmLabel="Delete artifact"
        loading={deleting}
        onClose={() => {
          if (!deleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

export default function ArtifactsPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading artifacts" />}>
      <ArtifactsBrowser />
    </Suspense>
  );
}
