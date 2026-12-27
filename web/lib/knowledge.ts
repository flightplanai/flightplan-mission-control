/** Types, pure graph-layout helpers, and API client for the knowledge base. */

import { apiFetch } from "@/lib/api";

export interface KnowledgeDoc {
  id: string;
  project_id: string | null;
  title: string;
  body_markdown: string;
  tags: string[];
  created_by_type: string;
  created_by_id: string;
  created_at: string;
  updated_at: string;
  snippet?: string;
}

export interface KnowledgeDocInput {
  project_id?: string | null;
  title: string;
  body_markdown: string;
  tags?: string[];
}

export type KnowledgeGraphNodeKind = "project" | "doc" | "memory" | "skill";

export interface KnowledgeGraphNode {
  id: string;
  kind: string;
  label: string;
  project_id?: string | null;
}

export interface KnowledgeGraphEdge {
  id?: string;
  source: string;
  target: string;
  kind?: string;
}

export interface KnowledgeGraphData {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
}

export interface PositionedKnowledgeNode extends KnowledgeGraphNode {
  x: number;
  y: number;
}

export interface KnowledgeGraphLayout {
  nodes: PositionedKnowledgeNode[];
  edges: KnowledgeGraphEdge[];
}

const MARGIN = 40;
const MIN_CHORD = 34;
const RING_GAP = 42;

function ringCapacity(radius: number): number {
  if (radius <= 0) return 1;
  const ratio = Math.min(1, MIN_CHORD / (2 * radius));
  const maxN = Math.floor(Math.PI / Math.asin(ratio));
  return Math.max(1, maxN);
}

/**
 * Deterministic concentric-ring layout:
 * - project nodes sit on inner ring(s) near radius 170 around the canvas center;
 * - non-project nodes sit on outer ring(s) near radius 250 ordered by cluster
 *   (primary connected project index, then node id) with evenly spaced angles;
 * - coordinates are clamped inside [40, width-40] x [40, height-40];
 * - concentric ring separation keeps pairwise node distance >= 30 for typical graphs.
 */
export function layoutKnowledgeGraph(
  nodes: KnowledgeGraphNode[],
  edges: KnowledgeGraphEdge[],
  width = 1000,
  height = 620,
): KnowledgeGraphLayout {
  const cx = width / 2;
  const cy = height / 2;
  const nodeById = new Map<string, KnowledgeGraphNode>();
  for (const node of nodes) {
    if (!nodeById.has(node.id)) nodeById.set(node.id, node);
  }
  const uniqueNodes = Array.from(nodeById.values());

  const validEdges = edges.filter(
    (edge) => nodeById.has(edge.source) && nodeById.has(edge.target),
  );

  const adjacency = new Map<string, Set<string>>();
  for (const edge of validEdges) {
    if (!adjacency.has(edge.source)) adjacency.set(edge.source, new Set());
    if (!adjacency.has(edge.target)) adjacency.set(edge.target, new Set());
    adjacency.get(edge.source)!.add(edge.target);
    adjacency.get(edge.target)!.add(edge.source);
  }

  const maxRingRadius = Math.max(
    20,
    Math.min(250, width / 2 - MARGIN - 4, height / 2 - MARGIN - 4),
  );
  const innerBase = Math.min(170, maxRingRadius);
  const outerBase = Math.min(250, maxRingRadius);

  const projects = uniqueNodes
    .filter((node) => node.kind === "project")
    .sort((a, b) => a.id.localeCompare(b.id));
  const projectRank = new Map<string, number>();
  projects.forEach((node, index) => projectRank.set(node.id, index));

  const clusterIndexFor = (node: KnowledgeGraphNode): number => {
    const neighbors = adjacency.get(node.id);
    let best = projects.length;
    if (neighbors) {
      for (const neighborId of neighbors) {
        const rank = projectRank.get(neighborId);
        if (rank !== undefined && rank < best) best = rank;
      }
    }
    if (best === projects.length && node.project_id) {
      const explicit = projects.findIndex((p) => p.id === node.project_id || p.project_id === node.project_id);
      if (explicit >= 0) best = explicit;
    }
    return best;
  };

  const outer = uniqueNodes
    .filter((node) => node.kind !== "project")
    .sort((a, b) => {
      const ca = clusterIndexFor(a);
      const cb = clusterIndexFor(b);
      if (ca !== cb) return ca - cb;
      return a.id.localeCompare(b.id);
    });

  const innerRadii: number[] = [];
  for (let r = innerBase; r >= 34; r -= RING_GAP) {
    innerRadii.push(r);
  }
  if (innerRadii.length === 0) innerRadii.push(Math.max(20, innerBase));

  const outerFloor = innerRadii.length > 0 ? innerBase + RING_GAP : MARGIN;
  const outerRadii: number[] = [];
  for (let r = outerBase; r >= outerFloor; r -= RING_GAP) {
    outerRadii.push(r);
  }
  if (outerRadii.length === 0) {
    outerRadii.push(Math.max(outerBase, outerFloor));
  }

  const placeGroup = (
    group: KnowledgeGraphNode[],
    radii: number[],
    phaseSeed: number,
  ): PositionedKnowledgeNode[] => {
    if (group.length === 0) return [];
    const capacityFirst = ringCapacity(radii[0]);
    const ringCount = Math.min(
      radii.length,
      Math.max(1, Math.ceil(group.length / capacityFirst)),
    );
    const activeRadii = radii.slice(0, ringCount);
    const baseCount = Math.floor(group.length / ringCount);
    const remainder = group.length % ringCount;

    const placed: PositionedKnowledgeNode[] = [];
    let cursor = 0;
    activeRadii.forEach((radius, ringIdx) => {
      const count = baseCount + (ringIdx < remainder ? 1 : 0);
      const phase = -Math.PI / 2 + (phaseSeed + ringIdx) * (Math.PI / Math.max(1, count));
      for (let j = 0; j < count; j += 1) {
        const angle = phase + (2 * Math.PI * j) / count;
        const rawX = cx + radius * Math.cos(angle);
        const rawY = cy + radius * Math.sin(angle);
        placed.push({
          ...group[cursor],
          x: Math.min(width - MARGIN, Math.max(MARGIN, rawX)),
          y: Math.min(height - MARGIN, Math.max(MARGIN, rawY)),
        });
        cursor += 1;
      }
    });
    return placed;
  };

  const positioned = [...placeGroup(projects, innerRadii, 0), ...placeGroup(outer, outerRadii, 0.5)];
  return { nodes: positioned, edges: validEdges };
}

export function nodeColor(kind: string): string {
  switch (kind) {
    case "project":
      return "#38bdf8";
    case "doc":
      return "#3fd8f2";
    case "memory":
      return "#fbbf24";
    case "skill":
      return "#fb7185";
    default:
      return "#94a3b8";
  }
}

export function shortLabel(label: string, max = 20): string {
  const clean = (label || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1))}…`;
}

export function parseTagsInput(raw: string): string[] {
  const tags: string[] = [];
  for (const part of (raw || "").split(",")) {
    const tag = part.trim();
    if (!tag) continue;
    if (tag.length > 40) continue;
    if (!tags.includes(tag)) tags.push(tag);
    if (tags.length >= 10) break;
  }
  return tags;
}

function querySuffix(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const knowledgeApi = {
  list: (params: { project_id?: string; q?: string; limit?: number } = {}) => {
    const trimmed = params.q?.trim();
    const path = trimmed ? "/api/mc/knowledge/search" : "/api/mc/knowledge";
    return apiFetch<{ items: KnowledgeDoc[]; total: number }>(
      `${path}${querySuffix({ q: trimmed, project_id: params.project_id, limit: params.limit })}`,
    );
  },
  get: (id: string) => apiFetch<KnowledgeDoc>(`/api/mc/knowledge/${encodeURIComponent(id)}`),
  create: (input: KnowledgeDocInput) =>
    apiFetch<KnowledgeDoc>("/api/mc/knowledge", { method: "POST", body: input }),
  update: (id: string, input: Partial<Omit<KnowledgeDocInput, "project_id">>) =>
    apiFetch<KnowledgeDoc>(`/api/mc/knowledge/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: input,
    }),
  remove: (id: string) =>
    apiFetch<void>(`/api/mc/knowledge/${encodeURIComponent(id)}`, { method: "DELETE" }),
  graph: () => apiFetch<KnowledgeGraphData>("/api/mc/knowledge-graph"),
};


/** Wrap a graph node label into at most 2 word-safe lines so labels never collide or split words. */
export function wrapGraphLabel(label: string, maxChars = 14): string[] {
  const clean = (label || "Node").trim().replace(/\s+/g, " ") || "Node";
  if (clean.length <= maxChars) return [clean];
  const cutIdx = clean.lastIndexOf(" ", maxChars);
  let line1: string;
  if (cutIdx >= 4) {
    line1 = clean.slice(0, cutIdx);
  } else {
    const hyphen = clean.slice(0, maxChars).lastIndexOf("-");
    line1 = hyphen >= 3 ? clean.slice(0, hyphen) : clean.slice(0, maxChars);
  }
  const rest = clean.slice(line1.length).replace(/^[-\s]+/, "");
  const line2 = rest.length > maxChars ? rest.slice(0, maxChars - 1).trimEnd() + "…" : rest;
  return line2 ? [line1, line2] : [line1];
}
