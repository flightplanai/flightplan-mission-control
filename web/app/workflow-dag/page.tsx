"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  GitBranch,
  LayoutGrid,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
  Input,
  PageHeader,
  Select,
} from "@/components/ui";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  NODE_HEIGHT,
  NODE_WIDTH,
  bezierPath,
  buildDagSavePayload,
  clientSideValidate,
  computeAutoLayout,
  isActiveRunStatus,
  removeNode,
  runStepStatusBadgeClass,
  slugifyNodeKey,
  type DagCanvasNode,
  type DagConditionOperator,
  type DagNodeKind,
  type DagRunInfo,
  type DagSaveResponse,
  type DagTemplateDetail,
  type DagTemplateSummary,
  type DagValidationResponse,
} from "@/lib/workflowDag";

interface ProjectOption {
  id: string;
  name: string;
}

interface DragState {
  key: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  moved: boolean;
}

export default function WorkflowDagPage() {
  const [templates, setTemplates] = useState<DagTemplateSummary[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [selectedTemplateOption, setSelectedTemplateOption] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [nodes, setNodes] = useState<DagCanvasNode[]>([]);
  const [projectId, setProjectId] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const [nodeTitle, setNodeTitle] = useState("");
  const [nodeDesc, setNodeDesc] = useState("");

  const [validation, setValidation] = useState<DagValidationResponse | null>(null);
  const [savedInfo, setSavedInfo] = useState<{ name: string; id: string } | null>(null);
  const [run, setRun] = useState<DagRunInfo | null>(null);

  const [loadingTemplates, setLoadingTemplates] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dragRef = useRef<DragState | null>(null);

  const loadTemplates = useCallback(async () => {
    try {
      const res = await apiFetch<{ items: DagTemplateSummary[]; total: number }>(
        "/api/mc/workflow-dag/templates",
      );
      setTemplates(res.items || []);
    } catch (err) {
      setError(errorMessage(err, "Could not load workflow templates."));
    } finally {
      setLoadingTemplates(false);
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
    apiFetch<{ items?: ProjectOption[] } | ProjectOption[]>("/api/mc/projects")
      .then((res) => {
        const list = Array.isArray(res) ? res : res.items || [];
        setProjects(list.map((p) => ({ id: p.id, name: p.name })));
        if (list.length > 0) {
          setProjectId((prev) => prev || list[0].id);
        }
      })
      .catch(() => {
        // Project selector simply stays empty; Run remains disabled.
      });
  }, [loadTemplates]);

  // Window-level pointer listeners for smooth node dragging with full cleanup.
  useEffect(() => {
    function onPointerMove(e: PointerEvent) {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) drag.moved = true;
      const nextX = Math.max(0, Math.min(CANVAS_WIDTH - NODE_WIDTH, drag.originX + dx));
      const nextY = Math.max(0, Math.min(CANVAS_HEIGHT - NODE_HEIGHT, drag.originY + dy));
      setNodes((prev) =>
        prev.map((n) => (n.key === drag.key ? { ...n, x: Math.round(nextX), y: Math.round(nextY) } : n)),
      );
    }
    function endDrag(e: PointerEvent) {
      const drag = dragRef.current;
      if (drag && e.pointerId === drag.pointerId) {
        dragRef.current = null;
      }
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
    };
  }, []);

  // Poll live run status every 3s while active.
  useEffect(() => {
    if (!run || run.status !== "active") return;
    const runId = run.run_id;
    const timer = window.setInterval(() => {
      apiFetch<DagRunInfo>(`/api/mc/workflow-dag/runs/${encodeURIComponent(runId)}`)
        .then((fresh) => setRun(fresh))
        .catch(() => {
          // Keep last known run state on transient polling errors.
        });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [run]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.key === selectedKey) || null,
    [nodes, selectedKey],
  );

  const loadTemplateById = useCallback(async (id: string) => {
    setError(null);
    try {
      const detail = await apiFetch<DagTemplateDetail>(
        `/api/mc/workflow-dag/templates/${encodeURIComponent(id)}`,
      );
      setTemplateId(detail.template_id);
      setSelectedTemplateOption(detail.template_id);
      setName(detail.name);
      setDescription(detail.description || "");
      setNodes(detail.nodes || []);
      setSelectedKey(detail.nodes?.[0]?.key ?? null);
      setValidation(null);
      setSavedInfo(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load the selected template."));
    }
  }, []);

  function startNewWorkflow() {
    setTemplateId(null);
    setSelectedTemplateOption("");
    setName("");
    setDescription("");
    setNodes([]);
    setSelectedKey(null);
    setValidation(null);
    setSavedInfo(null);
    setError(null);
  }

  function addNode() {
    const title = nodeTitle.trim();
    if (!title) {
      setError("Enter a node title before adding a node.");
      return;
    }
    setError(null);
    const key = slugifyNodeKey(title, nodes.map((n) => n.key));
    const fresh: DagCanvasNode = {
      key,
      title,
      description: nodeDesc.trim(),
      depends_on: [],
      kind: "task",
      condition: null,
      x: 80 + (nodes.length % 4) * 260,
      y: 80 + Math.floor(nodes.length / 4) * 150,
    };
    const next = computeAutoLayout([...nodes, fresh]);
    setNodes(next);
    setSelectedKey(key);
    setNodeTitle("");
    setNodeDesc("");
    setValidation(null);
  }

  function updateSelected(patch: Partial<DagCanvasNode>) {
    if (!selectedKey) return;
    setNodes((prev) => prev.map((n) => (n.key === selectedKey ? { ...n, ...patch } : n)));
    setValidation(null);
  }

  function toggleDependency(depKey: string, checked: boolean) {
    if (!selectedNode) return;
    const current = new Set(selectedNode.depends_on);
    if (checked) current.add(depKey);
    else current.delete(depKey);
    updateSelected({ depends_on: Array.from(current) });
  }

  function nudgeSelected(dx: number, dy: number) {
    if (!selectedNode) return;
    updateSelected({
      x: Math.max(0, Math.min(CANVAS_WIDTH - NODE_WIDTH, selectedNode.x + dx)),
      y: Math.max(0, Math.min(CANVAS_HEIGHT - NODE_HEIGHT, selectedNode.y + dy)),
    });
  }

  async function handleValidate() {
    setError(null);
    const localErrors = clientSideValidate(nodes);
    setBusy("validate");
    try {
      const remote = await apiFetch<DagValidationResponse>("/api/mc/workflow-dag/validate", {
        method: "POST",
        body: {
          nodes: nodes.map((n) => ({
            key: n.key,
            title: n.title,
            description: n.description,
            depends_on: [...n.depends_on],
            kind: n.kind,
            condition: n.condition,
          })),
        },
      });
      const mergedErrors = Array.from(new Set([...localErrors, ...(remote.errors || [])]));
      setValidation({ ...remote, valid: mergedErrors.length === 0, errors: mergedErrors });
    } catch (err) {
      setValidation({
        valid: false,
        errors: localErrors.length > 0 ? localErrors : [errorMessage(err, "Validation failed")],
        warnings: [],
        topological_order: [],
        levels: [],
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSave(silent = false): Promise<DagSaveResponse | null> {
    if (!silent) setError(null);
    const localErrors = clientSideValidate(nodes);
    if (localErrors.length > 0) {
      setValidation({
        valid: false,
        errors: localErrors,
        warnings: [],
        topological_order: [],
        levels: [],
      });
      if (!silent) setError("Fix validation errors before saving.");
      return null;
    }
    setBusy("save");
    try {
      const saved = await apiFetch<DagSaveResponse>("/api/mc/workflow-dag/save", {
        method: "POST",
        body: buildDagSavePayload(name, description, nodes, templateId),
      });
      setTemplateId(saved.template_id);
      setSelectedTemplateOption(saved.template_id);
      setNodes(saved.nodes);
      setSavedInfo({ name: saved.name, id: saved.template_id });
      await loadTemplates();
      return saved;
    } catch (err) {
      setError(errorMessage(err, "Could not save workflow DAG."));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function handleRun() {
    setError(null);
    if (!projectId || nodes.length === 0) return;
    setBusy("run");
    try {
      const saved = await handleSave(true);
      if (!saved) {
        setError("Could not save DAG before running. Check validation errors.");
        return;
      }
      const started = await apiFetch<DagRunInfo>("/api/mc/workflow-dag/run", {
        method: "POST",
        body: { template_id: saved.template_id, project_id: projectId },
      });
      // Normalize initial response into run detail shape via immediate GET.
      const detail = await apiFetch<DagRunInfo>(
        `/api/mc/workflow-dag/runs/${encodeURIComponent(started.run_id)}`,
      );
      setRun(detail);
    } catch (err) {
      setError(errorMessage(err, "Could not start workflow DAG run."));
    } finally {
      setBusy(null);
    }
  }

  async function handleLoadLatestRun() {
    setError(null);
    setBusy("runs");
    try {
      const query = templateId ? `?template_id=${encodeURIComponent(templateId)}` : "";
      const res = await apiFetch<{ items: DagRunInfo[]; total: number }>(
        `/api/mc/workflow-dag/runs${query}`,
      );
      const items = res.items || [];
      if (items.length === 0) {
        setError("No saved runs found for this workflow yet.");
        return;
      }
      const detail = await apiFetch<DagRunInfo>(
        `/api/mc/workflow-dag/runs/${encodeURIComponent(items[0].run_id)}`,
      );
      setRun(detail);
    } catch (err) {
      setError(errorMessage(err, "Could not load recent runs."));
    } finally {
      setBusy(null);
    }
  }

  const edges = useMemo(() => {
    const byKey = new Map(nodes.map((n) => [n.key, n]));
    const pairs: Array<{ from: string; to: string; path: string }> = [];
    for (const n of nodes) {
      for (const dep of n.depends_on) {
        const src = byKey.get(dep);
        if (!src || src.key === n.key) continue;
        pairs.push({
          from: src.key,
          to: n.key,
          path: bezierPath(
            src.x + NODE_WIDTH,
            src.y + NODE_HEIGHT / 2,
            n.x,
            n.y + NODE_HEIGHT / 2,
          ),
        });
      }
    }
    return pairs;
  }, [nodes]);

  const isRunActive = isActiveRunStatus(run?.status) && run?.status === "active";

  return (
    <div data-testid="workflow-dag-page" className="min-w-0 space-y-6">
      <PageHeader
        eyebrow="Pipelines"
        title="Workflow DAG builder"
        description="Design parallel fan-out/fan-in workflows on a live canvas with human approval gates and upstream result conditions. Runs execute through the shared pipeline engine."
      />

      {error && (
        <Alert tone="error" role="alert">
          <div className="flex items-start justify-between gap-3">
            <span className="break-words">{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="shrink-0 text-xs text-rose-200 underline"
            >
              Dismiss
            </button>
          </div>
        </Alert>
      )}

      {/* Toolbar */}
      <Card className="min-w-0">
        <CardBody className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[180px] flex-1">
              <Field label="Workflow template" htmlFor="dag-template-select">
                <Select
                  id="dag-template-select"
                  data-testid="dag-template-select"
                  value={selectedTemplateOption}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedTemplateOption(val);
                    if (!val) startNewWorkflow();
                    else void loadTemplateById(val);
                  }}
                >
                  <option value="">New workflow</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.step_count} steps)
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="min-w-[180px] flex-1">
              <Field label="Template name" htmlFor="dag-name-input">
                <Input
                  id="dag-name-input"
                  data-testid="dag-name-input"
                  placeholder="e.g. Parallel release pipeline"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
            </div>
            <Button
              type="button"
              variant="secondary"
              data-testid="dag-new-button"
              onClick={startNewWorkflow}
            >
              <Plus className="h-4 w-4" aria-hidden /> New
            </Button>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="dag-autolayout-button"
              onClick={() => setNodes((prev) => computeAutoLayout(prev))}
              disabled={nodes.length === 0}
            >
              <LayoutGrid className="h-4 w-4" aria-hidden /> Auto-layout
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="dag-validate-button"
              loading={busy === "validate"}
              onClick={() => void handleValidate()}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden /> Validate
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="dag-save-button"
              loading={busy === "save"}
              onClick={() => void handleSave()}
            >
              <Save className="h-4 w-4" aria-hidden /> Save
            </Button>

            <div className="ml-auto flex flex-wrap items-end gap-2">
              <div className="w-44 max-w-full">
                <Select
                  data-testid="dag-project-select"
                  aria-label="Project for DAG runs"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                >
                  <option value="">Select project…</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                type="button"
                size="sm"
                data-testid="dag-run-button"
                loading={busy === "run"}
                disabled={!projectId || nodes.length === 0}
                onClick={() => void handleRun()}
              >
                <Play className="h-4 w-4" aria-hidden /> Run
              </Button>
            </div>
          </div>
          {loadingTemplates && (
            <p className="text-xs text-muted">Loading saved workflow templates…</p>
          )}
        </CardBody>
      </Card>

      {/* Main canvas + inspector */}
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Card className="min-w-0">
            <CardHeader
              title="DAG canvas"
              description="Drag cards to arrange, or focus a card and use arrow keys to nudge. Edit dependencies and conditions in the inspector."
            />
            <CardBody className="min-w-0">
              <div className="w-full overflow-x-auto">
                <div
                  data-testid="dag-canvas"
                  className="relative h-[520px] min-w-[700px] overflow-hidden rounded-xl border border-sky-500/20 bg-slate-950"
                  style={{
                    backgroundImage:
                      "radial-gradient(rgba(56, 189, 248, 0.16) 1px, transparent 1px)",
                    backgroundSize: "24px 24px",
                  }}
                >
                  <svg
                    className="pointer-events-none absolute inset-0"
                    width={CANVAS_WIDTH}
                    height={CANVAS_HEIGHT}
                  >
                    <defs>
                      <marker
                        id="dag-arrowhead"
                        viewBox="0 0 10 10"
                        refX="9"
                        refY="5"
                        markerWidth="7"
                        markerHeight="7"
                        orient="auto-start-reverse"
                      >
                        <path d="M 0 1 L 9 5 L 0 9 z" fill="#38bdf8" />
                      </marker>
                    </defs>
                    {edges.map((edge) => (
                      <path
                        key={`${edge.from}->${edge.to}`}
                        data-testid="dag-edge-path"
                        d={edge.path}
                        fill="none"
                        stroke="#38bdf8"
                        strokeOpacity={0.75}
                        strokeWidth={2}
                        markerEnd="url(#dag-arrowhead)"
                      />
                    ))}
                  </svg>

                  {nodes.length === 0 && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-sm text-slate-400">
                      <GitBranch className="h-8 w-8 text-sky-400/60" aria-hidden />
                      <p>No nodes yet — add a task in the inspector to start your DAG.</p>
                    </div>
                  )}

                  {nodes.map((node) => {
                    const isSelected = node.key === selectedKey;
                    return (
                      <div
                        key={node.key}
                        data-testid={`dag-node-${node.key}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`DAG node ${node.title}`}
                        style={{ left: node.x, top: node.y, width: NODE_WIDTH }}
                        onPointerDown={(e) => {
                          setSelectedKey(node.key);
                          dragRef.current = {
                            key: node.key,
                            pointerId: e.pointerId,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            originX: node.x,
                            originY: node.y,
                            moved: false,
                          };
                        }}
                        onClick={() => setSelectedKey(node.key)}
                        onKeyDown={(e) => {
                          const step = 20;
                          if (e.key === "ArrowLeft") {
                            e.preventDefault();
                            setNodes((prev) =>
                              prev.map((n) =>
                                n.key === node.key ? { ...n, x: Math.max(0, n.x - step) } : n,
                              ),
                            );
                          } else if (e.key === "ArrowRight") {
                            e.preventDefault();
                            setNodes((prev) =>
                              prev.map((n) =>
                                n.key === node.key
                                  ? { ...n, x: Math.min(CANVAS_WIDTH - NODE_WIDTH, n.x + step) }
                                  : n,
                              ),
                            );
                          } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setNodes((prev) =>
                              prev.map((n) =>
                                n.key === node.key ? { ...n, y: Math.max(0, n.y - step) } : n,
                              ),
                            );
                          } else if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setNodes((prev) =>
                              prev.map((n) =>
                                n.key === node.key
                                  ? { ...n, y: Math.min(CANVAS_HEIGHT - NODE_HEIGHT, n.y + step) }
                                  : n,
                              ),
                            );
                          } else if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedKey(node.key);
                          }
                        }}
                        className={`absolute cursor-grab select-none rounded-xl border p-3 shadow-lg transition-colors active:cursor-grabbing ${
                          isSelected
                            ? "border-sky-400 bg-sky-950/90 ring-2 ring-sky-400/40"
                            : node.kind === "approval"
                              ? "border-cyan-500/40 bg-slate-900/95 hover:border-cyan-400/70"
                              : "border-sky-500/30 bg-slate-900/95 hover:border-sky-400/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-mono text-sky-300">{node.key}</span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] ${
                              node.kind === "approval"
                                ? "border-cyan-400/40 bg-cyan-500/10 text-cyan-200"
                                : "border-sky-400/30 bg-sky-500/10 text-sky-200"
                            }`}
                          >
                            {node.kind === "approval" ? "Approval" : "Task"}
                          </span>
                        </div>
                        <p className="mt-1.5 break-words text-sm font-semibold text-slate-100">
                          {node.title}
                        </p>
                        <p className="mt-1 text-[11px] text-slate-400">
                          {node.depends_on.length === 0
                            ? "Parallel root (no deps)"
                            : `After: ${node.depends_on.join(", ")}`}
                        </p>
                        {node.condition && (
                          <p className="mt-1 truncate text-[10px] text-cyan-300">
                            If {node.condition.from_step} {node.condition.operator}{" "}
                            &ldquo;{node.condition.value}&rdquo;
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </CardBody>
          </Card>

          {/* Status panels */}
          {validation && (
            <Card data-testid="dag-validation-result" className="min-w-0">
              <CardBody className="space-y-2">
                {validation.valid ? (
                  <p className="flex items-center gap-2 text-sm font-medium text-sky-300">
                    <CheckCircle2 className="h-4 w-4" aria-hidden />
                    Valid DAG — {nodes.length} nodes, {validation.levels.length} levels
                  </p>
                ) : (
                  <>
                    <p className="text-sm font-medium text-rose-300">DAG has validation errors:</p>
                    <ul className="list-disc space-y-1 pl-5">
                      {validation.errors.map((errMsg, idx) => (
                        <li
                          key={`${idx}-${errMsg}`}
                          data-testid="dag-validation-error"
                          className="text-xs text-rose-300"
                        >
                          {errMsg}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </CardBody>
            </Card>
          )}

          {savedInfo && (
            <div
              data-testid="dag-save-result"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/30 bg-sky-500/10 px-4 py-3 text-sm text-sky-100"
            >
              <span>
                Saved template <strong>{savedInfo.name}</strong> — ready to run on the pipeline engine.
              </span>
              <Link href="/pipelines" className="font-medium text-sky-300 underline hover:text-sky-200">
                Open in Pipelines →
              </Link>
            </div>
          )}

          <Card data-testid="dag-run-status" className="min-w-0">
            <CardHeader
              title="Live run status"
              description={
                run
                  ? `Run ${run.run_id.slice(0, 8)}… · ${run.status}${
                      isRunActive ? " (polling every 3s)" : ""
                    }`
                  : "Start a run or load the latest run to watch step progress."
              }
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  data-testid="dag-load-runs-button"
                  loading={busy === "runs"}
                  onClick={() => void handleLoadLatestRun()}
                >
                  Load latest run
                </Button>
              }
            />
            <CardBody>
              {run ? (
                <ul className="space-y-2">
                  {run.steps.map((step) => (
                    <li
                      key={step.step_key}
                      data-testid="dag-run-step"
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-500/15 bg-slate-950/60 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="break-words text-sm font-medium text-slate-100">
                          <span className="font-mono text-xs text-sky-300">{step.step_key}</span>{" "}
                          · {step.title}
                        </p>
                        {step.kind === "approval" && (
                          <span className="text-[11px] text-cyan-300">Human approval gate</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${runStepStatusBadgeClass(step.status)}`}
                        >
                          {step.status}
                        </span>
                        {step.task_id && (
                          <Link
                            href={`/tasks/${step.task_id}`}
                            className="text-xs font-medium text-sky-300 underline hover:text-sky-200"
                          >
                            Task →
                          </Link>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">
                  No run loaded. Press Run in the toolbar (auto-saves first) or Load latest run.
                </p>
              )}
            </CardBody>
          </Card>
        </div>

        {/* Inspector */}
        <aside className="min-w-0 lg:col-span-1" data-testid="dag-inspector">
          <Card className="min-w-0">
            <CardHeader title="Inspector" description="Add nodes and configure the selected node." />
            <CardBody className="space-y-5">
              <div className="space-y-3 rounded-xl border border-sky-500/15 bg-slate-950/40 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-sky-300">Add node</p>
                <Field label="Title" htmlFor="dag-node-title-input">
                  <Input
                    id="dag-node-title-input"
                    data-testid="dag-node-title-input"
                    placeholder="e.g. Build artifact"
                    value={nodeTitle}
                    onChange={(e) => setNodeTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addNode();
                      }
                    }}
                  />
                </Field>
                <Field label="Description" htmlFor="dag-node-desc-input">
                  <Input
                    id="dag-node-desc-input"
                    data-testid="dag-node-desc-input"
                    placeholder="Optional instructions"
                    value={nodeDesc}
                    onChange={(e) => setNodeDesc(e.target.value)}
                  />
                </Field>
                <Button
                  type="button"
                  size="sm"
                  data-testid="dag-add-node-button"
                  onClick={addNode}
                >
                  <Plus className="h-4 w-4" aria-hidden /> Add node
                </Button>
              </div>

              {selectedNode ? (
                <div
                  data-testid="dag-selected-node"
                  className="space-y-3 rounded-xl border border-sky-400/25 bg-sky-950/20 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-sky-300">
                      Selected node
                    </p>
                    <Badge tone="sky">{selectedNode.key}</Badge>
                  </div>

                  <Field label="Node title" htmlFor="dag-edit-title-input">
                    <Input
                      id="dag-edit-title-input"
                      data-testid="dag-edit-title-input"
                      value={selectedNode.title}
                      onChange={(e) => updateSelected({ title: e.target.value })}
                    />
                  </Field>
                  <Field label="Node description" htmlFor="dag-edit-desc-input">
                    <Input
                      id="dag-edit-desc-input"
                      data-testid="dag-edit-desc-input"
                      value={selectedNode.description}
                      onChange={(e) => updateSelected({ description: e.target.value })}
                    />
                  </Field>
                  <Field label="Node kind" htmlFor="dag-kind-select">
                    <Select
                      id="dag-kind-select"
                      data-testid="dag-kind-select"
                      value={selectedNode.kind}
                      onChange={(e) =>
                        updateSelected({ kind: e.target.value as DagNodeKind })
                      }
                    >
                      <option value="task">Task (agent execution)</option>
                      <option value="approval">Approval (human review gate)</option>
                    </Select>
                  </Field>

                  <div className="space-y-2 border-t border-sky-500/15 pt-3">
                    <p className="text-xs font-semibold text-slate-200">
                      Condition on upstream result
                    </p>
                    <Field label="Source step (from_step)" htmlFor="dag-condition-from">
                      <Select
                        id="dag-condition-from"
                        data-testid="dag-condition-from"
                        value={selectedNode.condition?.from_step || ""}
                        onChange={(e) => {
                          const fromStep = e.target.value;
                          if (!fromStep) updateSelected({ condition: null });
                          else {
                            updateSelected({
                              condition: {
                                from_step: fromStep,
                                operator: selectedNode.condition?.operator || "contains",
                                value: selectedNode.condition?.value || "",
                              },
                            });
                          }
                        }}
                      >
                        <option value="">No condition (always run)</option>
                        {nodes
                          .filter((n) => n.key !== selectedNode.key)
                          .map((n) => (
                            <option key={n.key} value={n.key}>
                              {n.key} — {n.title}
                            </option>
                          ))}
                      </Select>
                    </Field>
                    <Field label="Operator" htmlFor="dag-condition-op">
                      <Select
                        id="dag-condition-op"
                        data-testid="dag-condition-op"
                        value={selectedNode.condition?.operator || "contains"}
                        disabled={!selectedNode.condition}
                        onChange={(e) => {
                          const op = e.target.value as DagConditionOperator;
                          if (selectedNode.condition) {
                            updateSelected({
                              condition: { ...selectedNode.condition, operator: op },
                            });
                          }
                        }}
                      >
                        <option value="contains">contains</option>
                        <option value="equals">equals</option>
                        <option value="not_contains">not_contains</option>
                      </Select>
                    </Field>
                    <Field label="Compare value" htmlFor="dag-condition-value">
                      <Input
                        id="dag-condition-value"
                        data-testid="dag-condition-value"
                        placeholder="e.g. APPROVED"
                        value={selectedNode.condition?.value || ""}
                        disabled={!selectedNode.condition}
                        onChange={(e) => {
                          if (selectedNode.condition) {
                            updateSelected({
                              condition: { ...selectedNode.condition, value: e.target.value },
                            });
                          }
                        }}
                      />
                    </Field>
                  </div>

                  <div className="space-y-1.5 border-t border-sky-500/15 pt-3">
                    <p className="text-xs font-semibold text-slate-200">Depends on</p>
                    {nodes.filter((n) => n.key !== selectedNode.key).length === 0 ? (
                      <p className="text-xs text-muted">No other nodes to depend on.</p>
                    ) : (
                      nodes
                        .filter((n) => n.key !== selectedNode.key)
                        .map((other) => (
                          <label
                            key={other.key}
                            className="flex cursor-pointer items-center gap-2 text-xs text-slate-200"
                          >
                            <input
                              type="checkbox"
                              data-testid="dag-dep-checkbox"
                              value={other.key}
                              checked={selectedNode.depends_on.includes(other.key)}
                              onChange={(e) => toggleDependency(other.key, e.target.checked)}
                              className="h-3.5 w-3.5 accent-sky-400"
                            />
                            <span className="break-words">
                              {other.key} ({other.title})
                            </span>
                          </label>
                        ))
                    )}
                  </div>

                  <div className="space-y-2 border-t border-sky-500/15 pt-3">
                    <p className="text-xs text-muted">Keyboard position nudge (or arrow keys on card)</p>
                    <div className="flex flex-wrap gap-1.5">
                      <Button type="button" size="sm" variant="ghost" onClick={() => nudgeSelected(-20, 0)}>
                        ← Move left
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => nudgeSelected(20, 0)}>
                        Move right →
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => nudgeSelected(0, -20)}>
                        ↑ Up
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => nudgeSelected(0, 20)}>
                        ↓ Down
                      </Button>
                    </div>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    data-testid="dag-remove-node-button"
                    onClick={() => {
                      setNodes((prev) => removeNode(prev, selectedNode.key));
                      setSelectedKey(null);
                      setValidation(null);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden /> Remove node
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted">
                  Select a node card on the canvas (or add a new node above) to edit its dependencies,
                  kind and conditions.
                </p>
              )}
            </CardBody>
          </Card>
        </aside>
      </div>
    </div>
  );
}
