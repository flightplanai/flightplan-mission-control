"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Network, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import {
  layoutKnowledgeGraph,
  wrapGraphLabel,
  nodeColor,
  parseTagsInput,
  shortLabel,
  type KnowledgeDoc,
  type KnowledgeGraphData,
  type KnowledgeGraphNode,
} from "@/lib/knowledge";
import type { Project } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Field,
  Input,
  LoadingState,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";

type Tab = "docs" | "graph";
type EditorMode = "view" | "create" | "edit";

export default function KnowledgePage() {
  const [tab, setTab] = useState<Tab>("docs");
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectFilter, setProjectFilter] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  const [docs, setDocs] = useState<KnowledgeDoc[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<EditorMode>("view");
  const [formTitle, setFormTitle] = useState("");
  const [formTags, setFormTags] = useState("");
  const [formBody, setFormBody] = useState("");
  const [formProjectId, setFormProjectId] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [graph, setGraph] = useState<KnowledgeGraphData | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const requestSeq = useRef(0);

  // 250ms debounce for search input.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchInput), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    apiFetch<{ items?: Project[]; total?: number } | Project[]>("/api/mc/projects")
      .then((data) => {
        if (!active) return;
        const rows = Array.isArray(data) ? data : data.items ?? [];
        setProjects(rows);
      })
      .catch(() => {
        // Project filter is optional; leave list empty on failure.
      });
    return () => {
      active = false;
    };
  }, []);

  const loadDocs = useCallback(async () => {
    const seq = ++requestSeq.current;
    setDocsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (debouncedQuery.trim()) params.set("q", debouncedQuery.trim());
      if (projectFilter) params.set("project_id", projectFilter);
      params.set("limit", "50");
      const suffix = params.toString() ? `?${params.toString()}` : "";
      const endpoint = debouncedQuery.trim() ? "/api/mc/knowledge/search" : "/api/mc/knowledge";
      const data = await apiFetch<{ items: KnowledgeDoc[]; total: number }>(`${endpoint}${suffix}`);
      if (seq !== requestSeq.current) return;
      const items = data.items ?? [];
      setDocs(items);
      setSelectedId((prev) => (prev && items.some((d) => d.id === prev) ? prev : items[0]?.id ?? null));
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setError(errorMessage(err, "Could not load knowledge documents."));
    } finally {
      if (seq === requestSeq.current) setDocsLoading(false);
    }
  }, [debouncedQuery, projectFilter]);

  useEffect(() => {
    if (tab === "docs") void loadDocs();
  }, [tab, loadDocs]);

  const loadGraph = useCallback(async () => {
    setGraphLoading(true);
    setGraphError(null);
    try {
      const data = await apiFetch<KnowledgeGraphData>("/api/mc/knowledge-graph");
      setGraph({ nodes: data.nodes ?? [], edges: data.edges ?? [] });
    } catch (err) {
      setGraphError(errorMessage(err, "Could not load relationship graph."));
    } finally {
      setGraphLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "graph") void loadGraph();
  }, [tab, loadGraph]);

  const selectedDoc = useMemo(
    () => docs.find((d) => d.id === selectedId) ?? null,
    [docs, selectedId],
  );

  const startCreate = () => {
    setFormTitle("");
    setFormTags("");
    setFormBody("");
    setFormProjectId(projectFilter || "");
    setMode("create");
    setTab("docs");
  };

  const startEdit = (doc: KnowledgeDoc) => {
    setFormTitle(doc.title);
    setFormTags((doc.tags ?? []).join(", "));
    setFormBody(doc.body_markdown);
    setFormProjectId(doc.project_id ?? "");
    setMode("edit");
  };

  const selectDoc = (doc: KnowledgeDoc) => {
    setSelectedId(doc.id);
    setMode("view");
  };

  const saveDoc = async () => {
    if (!formTitle.trim() || !formBody.trim()) {
      setError("Title and body are required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const tags = parseTagsInput(formTags);
      let saved: KnowledgeDoc;
      if (mode === "create") {
        saved = await apiFetch<KnowledgeDoc>("/api/mc/knowledge", {
          method: "POST",
          body: {
            title: formTitle.trim(),
            body_markdown: formBody,
            tags,
            project_id: formProjectId || null,
          },
        });
        setDocs((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)]);
      } else if (selectedId) {
        saved = await apiFetch<KnowledgeDoc>(
          `/api/mc/knowledge/${encodeURIComponent(selectedId)}`,
          {
            method: "PATCH",
            body: { title: formTitle.trim(), body_markdown: formBody, tags },
          },
        );
        setDocs((prev) => prev.map((d) => (d.id === saved.id ? saved : d)));
      } else {
        return;
      }
      setSelectedId(saved.id);
      setMode("view");
    } catch (err) {
      setError(errorMessage(err, "Could not save document."));
    } finally {
      setSaving(false);
    }
  };

  const deleteDoc = async (doc: KnowledgeDoc) => {
    setDeleting(true);
    setError(null);
    try {
      await apiFetch<void>(`/api/mc/knowledge/${encodeURIComponent(doc.id)}`, { method: "DELETE" });
      setDocs((prev) => {
        const next = prev.filter((d) => d.id !== doc.id);
        setSelectedId(next[0]?.id ?? null);
        return next;
      });
      if (mode === "edit") setMode("view");
    } catch (err) {
      setError(errorMessage(err, "Could not delete document."));
    } finally {
      setDeleting(false);
    }
  };

  const graphLayout = useMemo(() => {
    if (!graph) return { nodes: [], edges: [] };
    return layoutKnowledgeGraph(graph.nodes, graph.edges, 1000, 620);
  }, [graph]);

  const positionedById = useMemo(
    () => new Map(graphLayout.nodes.map((n) => [n.id, n])),
    [graphLayout.nodes],
  );

  const selectedNode: KnowledgeGraphNode | null = useMemo(
    () => graphLayout.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graphLayout.nodes, selectedNodeId],
  );

  const openGraphDoc = (node: KnowledgeGraphNode) => {
    const docId = node.id.startsWith("doc:") ? node.id.slice(4) : node.id;
    setTab("docs");
    setMode("view");
    setSelectedId(docId);
    if (!docs.some((d) => d.id === docId)) {
      void loadDocs().then(() => setSelectedId(docId));
    }
  };

  return (
    <div data-testid="knowledge-page" className="space-y-6">
      <PageHeader
        eyebrow="Workspace intelligence"
        title="Knowledge"
        description="Search project and global knowledge documents, or explore how docs, memories, projects, and skills connect."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => (tab === "docs" ? void loadDocs() : void loadGraph())}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              Refresh
            </Button>
            <Button size="sm" data-testid="knowledge-new-doc" onClick={startCreate}>
              <Plus className="h-4 w-4" aria-hidden />
              New document
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-b border-line/15 pb-3">
        <Button
          variant={tab === "docs" ? "subtle" : "ghost"}
          size="sm"
          data-testid="knowledge-tab-docs"
          onClick={() => setTab("docs")}
        >
          <BookOpen className="h-4 w-4" aria-hidden />
          Documents
        </Button>
        <Button
          variant={tab === "graph" ? "subtle" : "ghost"}
          size="sm"
          data-testid="knowledge-tab-graph"
          onClick={() => setTab("graph")}
        >
          <Network className="h-4 w-4" aria-hidden />
          Relationship graph
        </Button>
      </div>

      {tab === "docs" && (
        <div className="space-y-4">
          {error && <Alert tone="error">{error}</Alert>}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
            <Card className="min-w-0 self-start">
              <CardHeader
                title="Documents"
                description={`${docs.length} visible`}
              />
              <CardBody className="space-y-3">
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={startCreate}>
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    New document
                  </Button>
                </div>
                <Select
                  aria-label="Filter by project"
                  value={projectFilter}
                  onChange={(e) => setProjectFilter(e.target.value)}
                >
                  <option value="">All projects</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
                <Input
                  data-testid="knowledge-search-input"
                  type="search"
                  placeholder="Search titles and body…"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />

                {docsLoading ? (
                  <LoadingState label="Loading documents" />
                ) : docs.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-line/15 px-3 py-6 text-center text-xs text-muted">
                    No knowledge documents found.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {docs.map((doc) => {
                      const active = mode === "view" && doc.id === selectedId;
                      return (
                        <li key={doc.id}>
                          <button
                            type="button"
                            onClick={() => selectDoc(doc)}
                            className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors ${
                              active
                                ? "border-accent/40 bg-accent/10"
                                : "border-line/10 bg-surface/40 hover:border-line/25 hover:bg-raised/60"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-medium text-ink">{doc.title}</span>
                              <Badge tone={doc.project_id ? "sky" : "neutral"}>
                                {doc.project_id
                                  ? projects.find((p) => p.id === doc.project_id)?.name ?? "Project"
                                  : "Global"}
                              </Badge>
                            </div>
                            {(doc.snippet || doc.body_markdown) && (
                              <p className="mt-1 line-clamp-2 text-xs text-muted">
                                {doc.snippet || doc.body_markdown.slice(0, 120)}
                              </p>
                            )}
                            {doc.tags?.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {doc.tags.map((tag) => (
                                  <Badge key={tag} tone="accent">
                                    {tag}
                                  </Badge>
                                ))}
                              </div>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardBody>
            </Card>

            <Card className="min-w-0">
              {mode === "create" || mode === "edit" ? (
                <>
                  <CardHeader
                    title={mode === "create" ? "New knowledge document" : "Edit knowledge document"}
                    action={
                      <Button variant="ghost" size="sm" onClick={() => setMode("view")}>
                        <X className="h-4 w-4" aria-hidden />
                        Close
                      </Button>
                    }
                  />
                  <CardBody className="space-y-4">
                    <Field label="Title" htmlFor="knowledge-title" required>
                      <Input
                        id="knowledge-title"
                        data-testid="knowledge-title-input"
                        value={formTitle}
                        maxLength={200}
                        onChange={(e) => setFormTitle(e.target.value)}
                        placeholder="Document title"
                      />
                    </Field>
                    {mode === "create" && (
                      <Field label="Project scope" htmlFor="knowledge-project" hint="Global documents are visible to human users only.">
                        <Select
                          id="knowledge-project"
                          value={formProjectId}
                          onChange={(e) => setFormProjectId(e.target.value)}
                        >
                          <option value="">Global (all users)</option>
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    )}
                    <Field label="Tags" htmlFor="knowledge-tags" hint="Comma-separated, up to 10 tags (40 chars each).">
                      <Input
                        id="knowledge-tags"
                        value={formTags}
                        onChange={(e) => setFormTags(e.target.value)}
                        placeholder="ops, architecture, runbook"
                      />
                    </Field>
                    <Field label="Body (Markdown)" htmlFor="knowledge-body" required>
                      <Textarea
                        id="knowledge-body"
                        data-testid="knowledge-body-input"
                        rows={16}
                        value={formBody}
                        onChange={(e) => setFormBody(e.target.value)}
                        placeholder="Write plain Markdown content…"
                        className="font-mono text-xs"
                      />
                    </Field>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button onClick={() => void saveDoc()} loading={saving}>
                        <Save className="h-4 w-4" aria-hidden />
                        Save
                      </Button>
                      <Button variant="secondary" onClick={() => setMode("view")}>
                        Cancel
                      </Button>
                      {mode === "edit" && selectedDoc && (
                        <Button
                          variant="danger"
                          className="ml-auto"
                          loading={deleting}
                          onClick={() => void deleteDoc(selectedDoc)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                          Delete
                        </Button>
                      )}
                    </div>
                  </CardBody>
                </>
              ) : selectedDoc ? (
                <>
                  <CardHeader
                    title={selectedDoc.title}
                    description={`Updated ${new Date(selectedDoc.updated_at).toLocaleString()} · by ${selectedDoc.created_by_type}`}
                    action={
                      <>
                        <Button variant="secondary" size="sm" onClick={() => startEdit(selectedDoc)}>
                          Edit
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          loading={deleting}
                          onClick={() => void deleteDoc(selectedDoc)}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          Delete
                        </Button>
                      </>
                    }
                  />
                  <CardBody className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={selectedDoc.project_id ? "sky" : "neutral"}>
                        {selectedDoc.project_id
                          ? projects.find((p) => p.id === selectedDoc.project_id)?.name ?? "Project doc"
                          : "Global"}
                      </Badge>
                      {selectedDoc.tags?.map((tag) => (
                        <Badge key={tag} tone="accent">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                    <pre className="whitespace-pre-wrap break-words rounded-xl border border-line/10 bg-bg/40 p-4 font-mono text-xs leading-relaxed text-ink">
                      {selectedDoc.body_markdown}
                    </pre>
                  </CardBody>
                </>
              ) : (
                <CardBody>
                  <EmptyState
                    title="Select a document"
                    description="Pick a document from the sidebar or create a new one to get started."
                    action={
                      <Button size="sm" onClick={startCreate}>
                        New document
                      </Button>
                    }
                  />
                </CardBody>
              )}
            </Card>
          </div>
        </div>
      )}

      {tab === "graph" && (
        <div className="space-y-4">
          {graphError && <Alert tone="error">{graphError}</Alert>}
          <Card className="min-w-0">
            <CardHeader
              title="Relationship graph"
              description="Click any node to inspect it and highlight its connections."
              action={
                <Button variant="secondary" size="sm" onClick={() => void loadGraph()}>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  Reload graph
                </Button>
              }
            />
            <CardBody>
              {graphLoading ? (
                <LoadingState label="Loading graph" />
              ) : graphLayout.nodes.length === 0 ? (
                <EmptyState
                  title="No graph nodes"
                  description="Projects, documents, memories, and published skills will appear here."
                />
              ) : (
                <>
                  <div className="mb-3 flex flex-wrap items-center gap-4 text-xs text-muted">
                    {[
                      { label: "Projects", kind: "project" },
                      { label: "Documents", kind: "doc" },
                      { label: "Memories", kind: "memory" },
                      { label: "Skills", kind: "skill" },
                    ].map((item) => (
                      <span key={item.kind} className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: nodeColor(item.kind) }} />
                        {item.label}
                      </span>
                    ))}
                  </div>
                  <svg
                  viewBox="0 0 1000 620"
                  role="img"
                  aria-label="Knowledge relationship graph"
                  className="w-full h-auto rounded-xl border border-line/10 bg-bg/40"
                >
                  {graphLayout.edges.map((edge) => {
                    const source = positionedById.get(edge.source);
                    const target = positionedById.get(edge.target);
                    if (!source || !target) return null;
                    const incident =
                      selectedNodeId !== null &&
                      (edge.source === selectedNodeId || edge.target === selectedNodeId);
                    return (
                      <line
                        key={edge.id ?? `${edge.source}-${edge.target}`}
                        x1={source.x}
                        y1={source.y}
                        x2={target.x}
                        y2={target.y}
                        stroke={incident ? "#3fd8f2" : "#64748b"}
                        strokeOpacity={selectedNodeId ? (incident ? 0.95 : 0.2) : 0.45}
                        strokeWidth={incident ? 2.4 : 1.2}
                      />
                    );
                  })}
                  {graphLayout.nodes.map((node) => {
                    const isSelected = node.id === selectedNodeId;
                    const radius = node.kind === "project" ? 11 : isSelected ? 11 : 7.5;
                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        onClick={() => setSelectedNodeId(node.id)}
                        className="cursor-pointer"
                      >
                        <circle
                          r={radius + 5}
                          fill="transparent"
                        />
                        <circle
                          r={radius}
                          fill={nodeColor(node.kind)}
                          stroke={isSelected ? "#f8fafc" : "#0b0f1d"}
                          strokeWidth={isSelected ? 3 : 1.5}
                        />
                        {wrapGraphLabel(node.label, 14).map((line, lineIdx) => (
                          <text
                            key={lineIdx}
                            x={0}
                            y={radius + 14 + lineIdx * 13}
                            textAnchor="middle"
                            fontSize={10.5}
                            fill={isSelected ? "#f8fafc" : "#cbd5e1"}
                            stroke="#070b14"
                            strokeWidth={3.5}
                            paintOrder="stroke"
                          >
                            {line}
                          </text>
                        ))}
                      </g>
                    );
                  })}
                </svg>
                  </>
              )}
            </CardBody>
          </Card>

          {selectedNode && (
            <Card>
              <CardBody className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="inline-block h-3 w-3 rounded-full"
                      style={{ backgroundColor: nodeColor(selectedNode.kind) }}
                      aria-hidden
                    />
                    <p className="text-sm font-semibold text-ink">{selectedNode.label}</p>
                    <Badge tone="sky">{selectedNode.kind}</Badge>
                  </div>
                  <p className="text-xs text-muted">Node ID: {selectedNode.id}</p>
                  {selectedNode.project_id && (
                    <p className="text-xs text-muted">Project: {selectedNode.project_id}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {selectedNode.kind === "doc" && (
                    <Button size="sm" variant="secondary" onClick={() => openGraphDoc(selectedNode)}>
                      Open document
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setSelectedNodeId(null)}>
                    Clear selection
                  </Button>
                </div>
              </CardBody>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
