"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Brain,
  Eye,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatRelative } from "@/lib/format";
import type { Project } from "@/lib/types";
import {
  MEMORY_KIND_DESCRIPTIONS,
  MEMORY_KIND_LABELS,
  MEMORY_KIND_PLURAL_LABELS,
  MEMORY_KINDS,
  formatTags,
  memoryKindBadgeTone,
  memoryModelsApi,
  parseTags,
  type MemoryContext,
  type MemoryItem,
  type MemoryKind,
} from "@/lib/memoryModels";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LiveRegion,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";

type KindFilter = "all" | MemoryKind;

export default function MemoryPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [memories, setMemories] = useState<MemoryItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [scopeFilter, setScopeFilter] = useState<string>("all");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);

  // New / edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MemoryItem | null>(null);
  const [formKind, setFormKind] = useState<MemoryKind>("fact");
  const [formScope, setFormScope] = useState<string>("global");
  const [formContent, setFormContent] = useState("");
  const [formTags, setFormTags] = useState("");
  const [formPinned, setFormPinned] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [deleting, setDeleting] = useState<MemoryItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  // Agent context preview
  const [previewProjectId, setPreviewProjectId] = useState<string>("");
  const [preview, setPreview] = useState<MemoryContext | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const latestListReqRef = useRef(0);
  const loadMemories = useCallback(async (showSpinner = false) => {
    const reqId = ++latestListReqRef.current;
    if (showSpinner) setLoading(true);
    try {
      const projectFilter =
        scopeFilter === "all" || scopeFilter === "global" ? undefined : scopeFilter;
      const result = await memoryModelsApi.memories.list({
        kind: kindFilter === "all" ? undefined : kindFilter,
        project_id: projectFilter,
        q: searchQuery || undefined,
        archived: showArchived,
        limit: 500,
      });
      const items =
        scopeFilter === "global"
          ? result.items.filter((m) => m.project_id === null)
          : result.items;
      if (reqId !== latestListReqRef.current) return;
      setMemories(items);
      setTotal(scopeFilter === "global" ? items.length : result.total);
      setError(null);
    } catch (err) {
      if (reqId !== latestListReqRef.current) return;
      setError(errorMessage(err, "Could not load workspace memories."));
      setMemories((prev) => prev ?? []);
    } finally {
      if (reqId === latestListReqRef.current) setLoading(false);
    }
  }, [kindFilter, scopeFilter, searchQuery, showArchived]);

  useEffect(() => {
    void loadMemories(true);
  }, [loadMemories]);

  useEffect(() => {
    let cancelled = false;
    api.projects
      .list()
      .then((res) => {
        if (!cancelled) setProjects(res.items);
      })
      .catch(() => {
        // Project names fall back to ids if unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setPreviewLoading(true);
    memoryModelsApi.memories
      .context(previewProjectId || undefined)
      .then((data) => {
        if (cancelled) return;
        setPreview(data);
        setPreviewError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setPreviewError(errorMessage(err, "Could not load the context preview."));
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewProjectId, previewNonce]);

  const projectNameById = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects],
  );

  const openCreate = () => {
    setEditing(null);
    setFormKind(kindFilter === "all" ? "fact" : kindFilter);
    setFormScope(scopeFilter !== "all" && scopeFilter !== "global" ? scopeFilter : "global");
    setFormContent("");
    setFormTags("");
    setFormPinned(false);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (mem: MemoryItem) => {
    setEditing(mem);
    setFormKind((MEMORY_KINDS as string[]).includes(mem.kind) ? (mem.kind as MemoryKind) : "fact");
    setFormScope(mem.project_id ?? "global");
    setFormContent(mem.content);
    setFormTags(formatTags(mem.tags));
    setFormPinned(mem.pinned);
    setFormError(null);
    setModalOpen(true);
  };

  const trimmedLength = formContent.trim().length;
  const contentInvalid = trimmedLength === 0 || trimmedLength > 2000;

  const saveForm = async () => {
    if (contentInvalid || formBusy) return;
    setFormBusy(true);
    setFormError(null);
    const projectId = formScope === "global" ? null : formScope;
    try {
      if (editing) {
        await memoryModelsApi.memories.update(editing.id, {
          kind: formKind,
          content: formContent.trim(),
          project_id: projectId,
          tags: parseTags(formTags),
          pinned: formPinned,
        });
        setNotice("Memory updated.");
      } else {
        await memoryModelsApi.memories.create({
          kind: formKind,
          content: formContent.trim(),
          project_id: projectId,
          tags: parseTags(formTags),
          pinned: formPinned,
        });
        setNotice("Memory added to workspace context.");
      }
      setModalOpen(false);
      setPreviewNonce((n) => n + 1);
      await loadMemories(false);
    } catch (err) {
      setFormError(errorMessage(err, "Could not save memory."));
    } finally {
      setFormBusy(false);
    }
  };

  const togglePin = async (mem: MemoryItem) => {
    setRowBusyId(mem.id);
    try {
      await memoryModelsApi.memories.update(mem.id, { pinned: !mem.pinned });
      setPreviewNonce((n) => n + 1);
      await loadMemories(false);
    } catch (err) {
      setError(errorMessage(err, "Could not update pin state."));
    } finally {
      setRowBusyId(null);
    }
  };

  const toggleArchive = async (mem: MemoryItem) => {
    setRowBusyId(mem.id);
    try {
      await memoryModelsApi.memories.update(mem.id, { archived: !mem.archived });
      setNotice(mem.archived ? "Memory restored." : "Memory archived — excluded from agent context.");
      setPreviewNonce((n) => n + 1);
      await loadMemories(false);
    } catch (err) {
      setError(errorMessage(err, "Could not update archive state."));
    } finally {
      setRowBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await memoryModelsApi.memories.remove(deleting.id);
      setNotice("Memory deleted.");
      setDeleting(null);
      setPreviewNonce((n) => n + 1);
      await loadMemories(false);
    } catch (err) {
      setError(errorMessage(err, "Could not delete memory."));
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div data-testid="memory-page">
      <PageHeader
        eyebrow="Workspace"
        title="Memory"
        description="Facts, preferences, decisions and context this workspace keeps for agents."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setPreviewNonce((n) => n + 1);
                void loadMemories(false);
              }}
              aria-label="Refresh memories"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </Button>
            <Button onClick={openCreate} data-testid="new-memory-button">
              <Plus className="h-4 w-4" aria-hidden />
              New memory
            </Button>
          </>
        }
      />

      <LiveRegion message={notice} />
      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={() => void loadMemories(true)} retryLabel="Retry" />
        </div>
      )}

      <Card className="mb-6">
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by memory kind">
            <button
              type="button"
              onClick={() => setKindFilter("all")}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                kindFilter === "all"
                  ? "border-accent/40 bg-accent/10 text-accent"
                  : "border-line/20 bg-bg/40 text-muted hover:text-ink"
              }`}
            >
              All
            </button>
            {MEMORY_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setKindFilter(kind)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  kindFilter === kind
                    ? "border-accent/40 bg-accent/10 text-accent"
                    : "border-line/20 bg-bg/40 text-muted hover:text-ink"
                }`}
              >
                {MEMORY_KIND_PLURAL_LABELS[kind]}
              </button>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <Field label="Scope" htmlFor="memory-scope-filter">
              <Select
                id="memory-scope-filter"
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
              >
                <option value="all">All scopes</option>
                <option value="global">Workspace-wide (global)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    Project: {p.name}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Search content" htmlFor="memory-search-input">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                  aria-hidden
                />
                <Input
                  id="memory-search-input"
                  className="pl-9"
                  placeholder="Search memories…"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      setSearchQuery(searchInput.trim());
                    }
                  }}
                />
              </div>
            </Field>

            <Checkbox
              label="Show archived"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-3">
          <p className="text-xs text-muted">
            Showing {memories?.length ?? 0} {showArchived ? "archived" : "live"} memories ({total} total)
          </p>

          {loading ? (
            <LoadingState label="Loading memories" />
          ) : memories && memories.length === 0 ? (
            <EmptyState
              icon={<Brain className="h-5 w-5" aria-hidden />}
              title="No memories yet"
              description="Add a fact, preference, or decision and Mission Control will include it in agent context blocks."
              action={
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-4 w-4" aria-hidden />
                  New memory
                </Button>
              }
            />
          ) : (
            (memories ?? []).map((mem) => (
              <Card key={mem.id} data-testid={`memory-card-${mem.id}`}>
                <CardBody className="space-y-3 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={memoryKindBadgeTone(mem.kind)}>{mem.kind}</Badge>
                      {mem.pinned && (
                        <Badge tone="amber">
                          <Pin className="h-3 w-3" aria-hidden /> Pinned
                        </Badge>
                      )}
                      {mem.archived && <Badge tone="neutral">Archived</Badge>}
                      <span className="text-xs text-faint">
                        {mem.project_id
                          ? `Project: ${projectNameById.get(mem.project_id) ?? mem.project_id}`
                          : "Workspace-wide"}
                      </span>
                    </div>
                    <span className="text-xs text-faint" title={mem.source}>
                      {mem.source} · {formatRelative(mem.updated_at)}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
                    {mem.content}
                  </p>

                  {mem.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {mem.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md border border-line/15 bg-raised/60 px-1.5 py-0.5 text-[11px] text-muted"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void togglePin(mem)}
                      disabled={rowBusyId === mem.id}
                      aria-label={mem.pinned ? "Unpin memory" : "Pin memory"}
                    >
                      {mem.pinned ? <PinOff className="h-3.5 w-3.5" aria-hidden /> : <Pin className="h-3.5 w-3.5" aria-hidden />}
                      {mem.pinned ? "Unpin" : "Pin"}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => openEdit(mem)}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden />
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void toggleArchive(mem)}
                      disabled={rowBusyId === mem.id}
                    >
                      {mem.archived ? (
                        <ArchiveRestore className="h-3.5 w-3.5" aria-hidden />
                      ) : (
                        <Archive className="h-3.5 w-3.5" aria-hidden />
                      )}
                      {mem.archived ? "Restore" : "Archive"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setDeleting(mem)}
                      className="text-rose-300 hover:text-rose-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Delete
                    </Button>
                  </div>
                </CardBody>
              </Card>
            ))
          )}
        </div>

        <div className="xl:sticky xl:top-6 xl:self-start">
          <Card>
            <CardHeader
              title={
                <span className="inline-flex items-center gap-2">
                  <Eye className="h-4 w-4 text-accent" aria-hidden />
                  Agent context preview
                </span>
              }
              description="Exact context_text injected into agent runs."
            />
            <CardBody className="space-y-3">
              <Field label="Project context" htmlFor="context-preview-project">
                <Select
                  id="context-preview-project"
                  value={previewProjectId}
                  onChange={(e) => setPreviewProjectId(e.target.value)}
                >
                  <option value="">Workspace-wide (global only)</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (global + project)
                    </option>
                  ))}
                </Select>
              </Field>

              {previewError ? (
                <Alert tone="error">{previewError}</Alert>
              ) : previewLoading && !preview ? (
                <LoadingState label="Building context" />
              ) : preview && preview.context_text ? (
                <>
                  <p className="text-xs font-medium text-muted" data-testid="context-char-count">
                    {preview.count} memories · {preview.context_text.length.toLocaleString("en-US")} chars
                  </p>
                  <pre className="max-h-[480px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line/15 bg-bg/80 p-3 font-mono text-xs leading-relaxed text-ink">
                    {preview.context_text}
                  </pre>
                </>
              ) : (
                <EmptyState
                  title="No live memories in the context block"
                  description="Pinned and active memories matching this scope will appear here."
                  className="py-8"
                />
              )}
            </CardBody>
          </Card>
        </div>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit memory" : "New memory"}
        description="Memories are shared with agents in the scope you choose. Archived items stay out of context."
        size="lg"
        busy={formBusy}
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)} disabled={formBusy}>
              Cancel
            </Button>
            <Button onClick={() => void saveForm()} loading={formBusy} disabled={contentInvalid}>
              {editing ? "Save changes" : "Add memory"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Kind"
              htmlFor="memory-form-kind"
              hint={MEMORY_KIND_DESCRIPTIONS[formKind]}
            >
              <Select
                id="memory-form-kind"
                value={formKind}
                onChange={(e) => setFormKind(e.target.value as MemoryKind)}
              >
                {MEMORY_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {MEMORY_KIND_LABELS[kind]}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Scope" htmlFor="memory-form-scope" hint="Global memories are included for every project.">
              <Select
                id="memory-form-scope"
                value={formScope}
                onChange={(e) => setFormScope(e.target.value)}
              >
                <option value="global">Workspace-wide (global)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    Project: {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field
            label="Content"
            htmlFor="memory-form-content"
            required
            error={contentInvalid ? (trimmedLength === 0 ? "Content is required." : "Content must be at most 2,000 characters.") : null}
          >
            <Textarea
              id="memory-form-content"
              rows={5}
              maxLength={2000}
              value={formContent}
              invalid={contentInvalid && formContent.length > 0}
              onChange={(e) => setFormContent(e.target.value)}
              placeholder="Write a clear, self-contained memory…"
            />
            <div className="mt-1 flex justify-end text-xs text-faint">
              {formContent.length.toLocaleString("en-US")} / 2,000
            </div>
          </Field>

          <Field label="Tags" htmlFor="memory-form-tags" optional hint="Comma-separated, up to 10 tags (40 characters each).">
            <Input
              id="memory-form-tags"
              value={formTags}
              onChange={(e) => setFormTags(e.target.value)}
              placeholder="architecture, style, deploy"
            />
          </Field>

          <Checkbox
            label="Pin this memory"
            description="Pinned memories are ordered first within their section."
            checked={formPinned}
            onChange={(e) => setFormPinned(e.target.checked)}
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete memory?"
        description="This permanently removes the memory. To keep the note out of agent runs without deleting it, archive it instead."
        confirmLabel="Delete memory"
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleting(null)}
        loading={deleteBusy}
      />
    </div>
  );
}
