import { describe, expect, it } from "vitest";
import {
  buildSearchParams,
  buildSearchPath,
  modeDescription,
  normalizeScoreForBar,
  scoreDistribution,
  sourceBadgeLabel,
  type VectorSearchForm,
  type VectorSearchResult,
} from "./vectorSearch";

const baseForm: VectorSearchForm = {
  query: "canary rollout",
  mode: "hybrid",
  vectorWeight: 0.5,
  projectId: "",
  source: "all",
};

function result(partial: Partial<VectorSearchResult>): VectorSearchResult {
  return {
    source_type: "memory",
    id: "m1",
    title: "t",
    excerpt: "e",
    project_id: null,
    project_name: "Workspace",
    score: 0.5,
    fts_score: 0.4,
    vector_score: 0.6,
    kind: "fact",
    ...partial,
  };
}

describe("buildSearchParams", () => {
  it("builds default hybrid query omitting empty project_id and including default weight", () => {
    expect(buildSearchParams(baseForm)).toBe(
      "q=canary+rollout&mode=hybrid&source=all&vector_weight=0.5",
    );
  });

  it("includes explicit project_id and custom weight in hybrid mode", () => {
    const qs = buildSearchParams({
      ...baseForm,
      projectId: " proj-123 ",
      vectorWeight: 0.8,
      source: "knowledge",
    });
    expect(qs).toBe(
      "q=canary+rollout&mode=hybrid&source=knowledge&project_id=proj-123&vector_weight=0.8",
    );
  });

  it("omits vector_weight when mode is fts or vector even with explicit project", () => {
    expect(
      buildSearchParams({ ...baseForm, mode: "fts", projectId: "p1", vectorWeight: 0.9 }),
    ).toBe("q=canary+rollout&mode=fts&source=all&project_id=p1");
    expect(
      buildSearchParams({ ...baseForm, mode: "vector", vectorWeight: 0.1 }),
    ).toBe("q=canary+rollout&mode=vector&source=all");
  });

  it("encodes unicode and special characters safely and trims whitespace", () => {
    const qs = buildSearchParams({
      ...baseForm,
      query: "  café déploiement ☕  ",
      projectId: "",
    });
    expect(qs).toBe(
      "q=caf%C3%A9+d%C3%A9ploiement+%E2%98%95&mode=hybrid&source=all&vector_weight=0.5",
    );
    expect(decodeURIComponent(qs.replace(/\+/g, " "))).toContain("café déploiement ☕");
    expect(buildSearchPath(baseForm)).toBe(
      "/api/mc/memory/vector/search?q=canary+rollout&mode=hybrid&source=all&vector_weight=0.5",
    );
  });
});

describe("score helpers", () => {
  it("clamps bar score to [0, 1] and handles non-finite input", () => {
    expect(normalizeScoreForBar(-0.4)).toBe(0);
    expect(normalizeScoreForBar(1.7)).toBe(1);
    expect(normalizeScoreForBar(0.42)).toBe(0.42);
    expect(normalizeScoreForBar(Number.NaN)).toBe(0);
  });

  it("computes score distribution and handles empty result lists", () => {
    expect(scoreDistribution([])).toEqual({ min: 0, max: 0, avg: 0, count: 0 });
    const dist = scoreDistribution([
      result({ score: 0.2 }),
      result({ id: "m2", score: 0.6 }),
      result({ id: "m3", score: 0.4 }),
    ]);
    expect(dist.count).toBe(3);
    expect(dist.min).toBeCloseTo(0.2);
    expect(dist.max).toBeCloseTo(0.6);
    expect(dist.avg).toBeCloseTo(0.4);
  });
});

describe("labels", () => {
  it("maps source badges and modes to human labels", () => {
    expect(sourceBadgeLabel("memory")).toBe("Memory");
    expect(sourceBadgeLabel("knowledge")).toBe("Knowledge");
    expect(sourceBadgeLabel("file")).toBe("file");
    expect(sourceBadgeLabel("")).toBe("Source");
    expect(modeDescription("hybrid")).toBe("Hybrid");
    expect(modeDescription("fts")).toBe("Keyword FTS5");
    expect(modeDescription("vector")).toBe("Vector");
  });
});
