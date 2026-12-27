/**
 * Pure helpers for the Hybrid retrieval page (W36).
 * No network or React dependencies so Vitest can exercise them directly.
 */

export type RetrievalMode = "hybrid" | "fts" | "vector";
export type RetrievalSource = "all" | "memory" | "knowledge";

export interface VectorSearchForm {
  query: string;
  mode: RetrievalMode;
  vectorWeight: number;
  projectId: string;
  source: RetrievalSource;
}

export interface VectorSearchResult {
  source_type: string;
  id: string;
  title: string;
  excerpt: string;
  project_id: string | null;
  project_name: string;
  score: number;
  fts_score: number;
  vector_score: number;
  kind: string;
}

export interface VectorSearchResponse {
  query: string;
  mode: string;
  vector_weight: number;
  total: number;
  results: VectorSearchResult[];
}

export interface VectorIndexStatus {
  indexed_count: number;
  backend: string;
  dim: number;
  mode_weights: { fts: number; vector: number };
}

export interface VectorReindexResponse {
  indexed: number;
  updated: number;
  unchanged: number;
  removed: number;
  backend: string;
  dim: number;
}

export interface ScoreDistribution {
  min: number;
  max: number;
  avg: number;
  count: number;
}

export function clampVectorWeight(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

/**
 * Serialize search form to a URL query string for /api/mc/memory/vector/search.
 * Omits `project_id` when blank and omits `vector_weight` outside hybrid mode.
 */
export function buildSearchParams(form: VectorSearchForm): string {
  const params = new URLSearchParams();
  params.set("q", form.query.trim());
  params.set("mode", form.mode);
  params.set("source", form.source);
  const pid = form.projectId.trim();
  if (pid) {
    params.set("project_id", pid);
  }
  if (form.mode === "hybrid") {
    params.set("vector_weight", String(clampVectorWeight(form.vectorWeight)));
  }
  return params.toString();
}

export function buildSearchPath(form: VectorSearchForm): string {
  return `/api/mc/memory/vector/search?${buildSearchParams(form)}`;
}

export function normalizeScoreForBar(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.min(1, Math.max(0, score));
}

export function scoreDistribution(results: VectorSearchResult[]): ScoreDistribution {
  if (!results.length) return { min: 0, max: 0, avg: 0, count: 0 };
  const scores = results.map((r) => (Number.isFinite(r.score) ? r.score : 0));
  const sum = scores.reduce((acc, s) => acc + s, 0);
  return {
    min: Math.min(...scores),
    max: Math.max(...scores),
    avg: sum / scores.length,
    count: scores.length,
  };
}

export function sourceBadgeLabel(sourceType: string): string {
  if (sourceType === "memory") return "Memory";
  if (sourceType === "knowledge") return "Knowledge";
  return sourceType || "Source";
}

export function modeDescription(mode: string): string {
  switch (mode) {
    case "fts":
      return "Keyword FTS5";
    case "vector":
      return "Vector";
    case "hybrid":
    default:
      return "Hybrid";
  }
}
