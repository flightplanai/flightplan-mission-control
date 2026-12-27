import { describe, expect, it } from "vitest";
import {
  layoutKnowledgeGraph,
  nodeColor,
  parseTagsInput,
  shortLabel,
  wrapGraphLabel,
  type KnowledgeGraphEdge,
  type KnowledgeGraphNode,
} from "./knowledge";

function sampleGraph(): { nodes: KnowledgeGraphNode[]; edges: KnowledgeGraphEdge[] } {
  const nodes: KnowledgeGraphNode[] = [
    { id: "project:p1", kind: "project", label: "Apollo", project_id: "p1" },
    { id: "project:p2", kind: "project", label: "Gemini", project_id: "p2" },
    { id: "project:p3", kind: "project", label: "Artemis", project_id: "p3" },
    { id: "doc:d1", kind: "doc", label: "Runbook" },
    { id: "doc:d2", kind: "doc", label: "Architecture" },
    { id: "doc:d3", kind: "doc", label: "Onboarding" },
    { id: "mem:m1", kind: "memory", label: "Use pnpm" },
    { id: "mem:m2", kind: "memory", label: "Deploy Fridays" },
    { id: "skill:s1", kind: "skill", label: "release-helper" },
  ];
  const edges: KnowledgeGraphEdge[] = [
    { source: "doc:d1", target: "project:p1", kind: "in_project" },
    { source: "doc:d2", target: "project:p1", kind: "in_project" },
    { source: "doc:d3", target: "project:p2", kind: "in_project" },
    { source: "mem:m1", target: "project:p2", kind: "in_project" },
    { source: "mem:m2", target: "project:p3", kind: "in_project" },
  ];
  return { nodes, edges };
}

describe("layoutKnowledgeGraph", () => {
  it("is deterministic across repeated calls", () => {
    const { nodes, edges } = sampleGraph();
    const first = layoutKnowledgeGraph(nodes, edges);
    const second = layoutKnowledgeGraph(nodes, edges);
    expect(first).toEqual(second);

    // Also deterministic when node input order is shuffled.
    const shuffled = [...nodes].reverse();
    expect(layoutKnowledgeGraph(shuffled, edges)).toEqual(first);
  });

  it("keeps all coordinates inside margins and groups projects in the inner ring", () => {
    const { nodes, edges } = sampleGraph();
    const width = 1000;
    const height = 620;
    const layout = layoutKnowledgeGraph(nodes, edges, width, height);
    expect(layout.nodes).toHaveLength(nodes.length);

    const byId = new Map(layout.nodes.map((n) => [n.id, n]));
    const innerBase = 170;
    for (const n of layout.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(40);
      expect(n.x).toBeLessThanOrEqual(width - 40);
      expect(n.y).toBeGreaterThanOrEqual(40);
      expect(n.y).toBeLessThanOrEqual(height - 40);
      const r = Math.hypot(n.x - width / 2, n.y - height / 2);
      if (n.kind === "project") {
        expect(Math.abs(r - innerBase)).toBeLessThanOrEqual(2);
      }
    }
    // Project nodes are strictly closer to center than non-project ring.
    const projectR = Math.hypot(byId.get("project:p1")!.x - 500, byId.get("project:p1")!.y - 310);
    const docR = Math.hypot(byId.get("doc:d1")!.x - 500, byId.get("doc:d1")!.y - 310);
    expect(projectR).toBeLessThan(docR);
  });

  it("maintains min pairwise node distance >= 30 for typical and large graphs", () => {
    const { nodes, edges } = sampleGraph();
    const typical = layoutKnowledgeGraph(nodes, edges).nodes;
    for (let i = 0; i < typical.length; i += 1) {
      for (let j = i + 1; j < typical.length; j += 1) {
        const d = Math.hypot(typical[i].x - typical[j].x, typical[i].y - typical[j].y);
        expect(d).toBeGreaterThanOrEqual(30);
      }
    }

    // Larger generated graph stays non-overlapping and in bounds.
    const many: KnowledgeGraphNode[] = [];
    for (let i = 0; i < 6; i += 1) many.push({ id: `project:${i}`, kind: "project", label: `P${i}` });
    for (let i = 0; i < 30; i += 1) many.push({ id: `doc:${i}`, kind: "doc", label: `D${i}` });
    const large = layoutKnowledgeGraph(many, []).nodes;
    for (let i = 0; i < large.length; i += 1) {
      expect(large[i].x).toBeGreaterThanOrEqual(40);
      expect(large[i].x).toBeLessThanOrEqual(960);
      expect(large[i].y).toBeGreaterThanOrEqual(40);
      expect(large[i].y).toBeLessThanOrEqual(580);
      for (let j = i + 1; j < large.length; j += 1) {
        const d = Math.hypot(large[i].x - large[j].x, large[i].y - large[j].y);
        expect(d).toBeGreaterThanOrEqual(30);
      }
    }
  });

  it("only returns edges referencing existing node ids", () => {
    const { nodes, edges } = sampleGraph();
    edges.push({ source: "doc:missing", target: "project:p1" });
    const layout = layoutKnowledgeGraph(nodes, edges);
    const ids = new Set(layout.nodes.map((n) => n.id));
    expect(layout.edges).toHaveLength(edges.length - 1);
    for (const edge of layout.edges) {
      expect(ids.has(edge.source)).toBe(true);
      expect(ids.has(edge.target)).toBe(true);
    }
  });

  it("handles empty graph and small canvas bounds", () => {
    expect(layoutKnowledgeGraph([], [], 1000, 620)).toEqual({ nodes: [], edges: [] });
    const small = layoutKnowledgeGraph(
      [{ id: "project:1", kind: "project", label: "One" }],
      [],
      300,
      200,
    );
    expect(small.nodes[0].x).toBeGreaterThanOrEqual(40);
    expect(small.nodes[0].x).toBeLessThanOrEqual(260);
    expect(small.nodes[0].y).toBeGreaterThanOrEqual(40);
    expect(small.nodes[0].y).toBeLessThanOrEqual(160);
  });
});

describe("knowledge helpers", () => {
  it("parses comma-separated tags safely", () => {
    expect(parseTagsInput(" ops, deploy ,ops, ,infra ")).toEqual(["ops", "deploy", "infra"]);
    expect(parseTagsInput("")).toEqual([]);
    expect(parseTagsInput("x".repeat(41))).toEqual([]);
  });

  it("produces short labels and on-theme node colors", () => {
    expect(shortLabel("  Short   title  ")).toBe("Short title");
    expect(shortLabel("abcdefghijklmnopqrstuvwxyz", 10)).toBe("abcdefghi…");
    for (const kind of ["project", "doc", "memory", "skill", "other"]) {
      expect(nodeColor(kind)).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe("wrapGraphLabel", () => {
  it("keeps short labels on one line and wraps long labels into at most two bounded lines", () => {
    expect(wrapGraphLabel("Alpha", 14)).toEqual(["Alpha"]);
    const wrapped = wrapGraphLabel("Super long runbook title about canary rollouts", 14);
    expect(wrapped.length).toBe(2);
    for (const line of wrapped) expect(line.length).toBeLessThanOrEqual(14);
    expect(wrapGraphLabel("Release Quality Gate", 14)).toEqual(["Release", "Quality Gate"]);
    expect(wrapGraphLabel("oss-release-checklist", 14)).toEqual(["oss-release", "checklist"]);
  });
});
