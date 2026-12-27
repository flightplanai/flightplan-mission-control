export type DagNodeKind = "task" | "approval";
export type DagConditionOperator = "contains" | "equals" | "not_contains";

export interface DagCondition {
  from_step: string;
  operator: DagConditionOperator;
  value: string;
}

export interface DagCanvasNode {
  key: string;
  title: string;
  description: string;
  depends_on: string[];
  kind: DagNodeKind;
  condition: DagCondition | null;
  x: number;
  y: number;
}

export interface DagTemplateSummary {
  id: string;
  name: string;
  description: string;
  mode: string;
  steps: Array<Record<string, unknown>>;
  step_count: number;
  has_dag_spec: boolean;
  updated_at: string | null;
}

export interface DagTemplateDetail {
  template_id: string;
  name: string;
  description: string;
  mode: string;
  nodes: DagCanvasNode[];
  created_at: string | null;
  updated_at: string | null;
}

export interface DagValidationResponse {
  valid: boolean;
  errors: string[];
  warnings: string[];
  topological_order: string[];
  levels: string[][];
}

export interface DagSaveResponse {
  template_id: string;
  name: string;
  description: string;
  mode: string;
  steps: Array<Record<string, unknown>>;
  nodes: DagCanvasNode[];
  created: boolean;
}

export interface DagRunStepInfo {
  step_id?: string;
  step_key: string;
  title: string;
  status: string;
  task_id: string | null;
  kind: string;
  position?: number;
}

export interface DagRunInfo {
  run_id: string;
  template_id: string;
  status: string;
  project_id: string;
  steps: DagRunStepInfo[];
  edges: Array<{ from: string; to: string }>;
  created_at?: string | null;
}

export const NODE_WIDTH = 204;
export const NODE_HEIGHT = 108;
export const CANVAS_WIDTH = 1200;
export const CANVAS_HEIGHT = 700;

/**
 * Generate a regex-safe kebab-case node key (`^[a-z0-9][a-z0-9-]*`) with a
 * numeric `-2`, `-3` suffix when already taken by `existingKeys`.
 */
export function slugifyNodeKey(title: string, existingKeys: Iterable<string>): string {
  const taken = new Set(Array.from(existingKeys, (k) => k.toLowerCase()));
  const baseRaw = (title || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = (baseRaw || "node").slice(0, 72).replace(/-+$/g, "") || "node";
  if (!taken.has(base)) return base;
  for (let suffix = 2; suffix < 10000; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

/** Remove a node and strip its key from every remaining node's depends_on. */
export function removeNode(nodes: DagCanvasNode[], key: string): DagCanvasNode[] {
  return nodes
    .filter((n) => n.key !== key)
    .map((n) => ({
      ...n,
      depends_on: (n.depends_on || []).filter((dep) => dep !== key),
    }));
}

/**
 * Pure Kahn wave layout. Level 0 = roots, level k = nodes whose deps are in
 * earlier waves. x = 60 + level * 225, y = 70 + idxInLevel * 140.
 * Cycle-safe: unvisited nodes after Kahn are placed in a trailing column.
 */
export function computeAutoLayout(nodes: DagCanvasNode[]): DagCanvasNode[] {
  const keys = Array.from(new Set(nodes.map((n) => n.key)));
  const keySet = new Set(keys);
  const indegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const k of keys) {
    indegree.set(k, 0);
    children.set(k, []);
  }
  for (const node of nodes) {
    const seenDeps = new Set<string>();
    for (const dep of node.depends_on || []) {
      if (!keySet.has(dep) || dep === node.key || seenDeps.has(dep)) continue;
      seenDeps.add(dep);
      indegree.set(node.key, (indegree.get(node.key) ?? 0) + 1);
      children.get(dep)!.push(node.key);
    }
  }

  const waves: string[][] = [];
  let wave = keys.filter((k) => indegree.get(k) === 0).sort();
  const seen = new Set<string>();
  while (wave.length > 0) {
    waves.push(wave);
    const nextWave: string[] = [];
    for (const key of wave) {
      seen.add(key);
      for (const child of children.get(key) || []) {
        const remaining = (indegree.get(child) ?? 0) - 1;
        indegree.set(child, remaining);
        if (remaining === 0) nextWave.push(child);
      }
    }
    wave = nextWave.sort();
  }

  // Cycle-safe fallback: place any unvisited nodes in one trailing wave.
  const unplaced = keys.filter((k) => !seen.has(k)).sort();
  if (unplaced.length > 0) waves.push(unplaced);

  const maxCount = Math.max(...waves.map((w) => w.length), 1);
  const maxSpan = (maxCount - 1) * 140;
  const positions = new Map<string, { x: number; y: number }>();
  waves.forEach((w, levelIdx) => {
    const waveSpan = (w.length - 1) * 140;
    const startY = (maxSpan - waveSpan) / 2 + 64;
    const x = 24 + levelIdx * 228;
    w.forEach((key, idx) => {
      positions.set(key, { x, y: startY + idx * 140 });
    });
  });

  return nodes.map((n) => ({
    ...n,
    ...(positions.get(n.key) || { x: 24, y: 64 }),
  }));
}

/** Instant client-side graph validation (mirrors backend structural rules). */
export function clientSideValidate(nodes: DagCanvasNode[]): string[] {
  const errors: string[] = [];
  if (nodes.length === 0) {
    errors.push("Graph must have at least 1 node");
    return errors;
  }
  if (nodes.length > 50) errors.push("Graph must have at most 50 nodes");

  const seen = new Set<string>();
  for (const n of nodes) {
    if (!n.key || !n.key.trim()) {
      errors.push("Node key must not be empty");
      continue;
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(n.key)) {
      errors.push(`Invalid node key '${n.key}'`);
    }
    if (seen.has(n.key)) errors.push(`Duplicate node key '${n.key}'`);
    seen.add(n.key);
    if (!n.title || !n.title.trim()) errors.push(`Node '${n.key}' title must not be empty`);
    if (n.title && n.title.length > 300) errors.push(`Node '${n.key}' title must be at most 300 characters`);
    for (const dep of n.depends_on || []) {
      if (dep === n.key) errors.push(`Node '${n.key}' cannot depend on itself`);
    }
  }

  for (const n of nodes) {
    for (const dep of n.depends_on || []) {
      if (dep !== n.key && !seen.has(dep)) {
        errors.push(`Node '${n.key}' depends on unknown step key '${dep}'`);
      }
    }
  }

  // Kahn cycle check on deduplicated unique keys.
  const uniqueKeys = Array.from(seen);
  const keySet = new Set(uniqueKeys);
  const depsOf = new Map<string, string[]>();
  for (const k of uniqueKeys) {
    const node = nodes.find((n) => n.key === k);
    const clean: string[] = [];
    for (const d of node?.depends_on || []) {
      if (keySet.has(d) && d !== k && !clean.includes(d)) clean.push(d);
    }
    depsOf.set(k, clean);
  }
  const indegree = new Map<string, number>(uniqueKeys.map((k) => [k, depsOf.get(k)!.length]));
  const queue = uniqueKeys.filter((k) => indegree.get(k) === 0).sort();
  const placed: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    placed.push(cur);
    for (const k of uniqueKeys) {
      if (depsOf.get(k)!.includes(cur)) {
        indegree.set(k, indegree.get(k)! - 1);
        if (indegree.get(k) === 0) queue.push(k);
      }
    }
  }
  const remaining = uniqueKeys.filter((k) => !placed.includes(k)).sort();
  if (remaining.length > 0) {
    errors.push(`Dependency cycle detected involving nodes: ${remaining.join(", ")}`);
  }

  // Condition ancestor sanity (non-ancestor condition sources).
  for (const n of nodes) {
    if (!n.condition) continue;
    const ancestors = new Set<string>();
    const stack = [...(depsOf.get(n.key) || [])];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (ancestors.has(cur)) continue;
      ancestors.add(cur);
      stack.push(...(depsOf.get(cur) || []));
    }
    if (!ancestors.has(n.condition.from_step)) {
      errors.push(
        `Node '${n.key}' condition from_step '${n.condition.from_step}' must be an upstream ancestor`,
      );
    }
  }
  return errors;
}

/** Build `/workflow-dag/save` body with explicit depends_on arrays and positions. */
export function buildDagSavePayload(
  name: string,
  description: string,
  nodes: DagCanvasNode[],
  templateId?: string | null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: (name || "").trim() || "Untitled workflow",
    description: description ?? "",
    nodes: nodes.map((n) => ({
      key: n.key,
      title: n.title,
      description: n.description || "",
      depends_on: [...(n.depends_on || [])],
      kind: n.kind || "task",
      condition: n.condition
        ? { from_step: n.condition.from_step, operator: n.condition.operator, value: n.condition.value }
        : null,
    })),
    nodes_meta: nodes.map((n) => ({ key: n.key, x: n.x, y: n.y })),
  };
  if (templateId) payload.template_id = templateId;
  return payload;
}

/** Smooth horizontal cubic bezier SVG path from (x1,y1) to (x2,y2). */
export function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dist = Math.abs(x2 - x1);
  const offset = Math.min(Math.max(12, dist * 0.45), Math.max(8, dist * 0.8));
  const cx1 = x1 + offset;
  const cx2 = x2 - offset;
  return `M ${x1} ${y1} C ${cx1} ${y1} ${cx2} ${y2} ${x2} ${y2}`;
}

export function isActiveRunStatus(status: string | undefined): boolean {
  return status === "active" || status === "paused" || status === "queued";
}

export function runStepStatusBadgeClass(status: string): string {
  switch (status) {
    case "done":
      return "border-sky-400/30 bg-sky-500/10 text-sky-200";
    case "running":
    case "ready":
      return "border-cyan-400/30 bg-cyan-500/10 text-cyan-200";
    case "failed":
      return "border-rose-400/30 bg-rose-500/10 text-rose-200";
    case "skipped":
      return "border-slate-400/25 bg-slate-500/10 text-slate-300";
    default:
      return "border-amber-400/25 bg-amber-400/10 text-amber-200";
  }
}
