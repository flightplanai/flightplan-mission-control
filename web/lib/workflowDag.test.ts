import { describe, expect, it } from "vitest";
import {
  bezierPath,
  buildDagSavePayload,
  clientSideValidate,
  computeAutoLayout,
  removeNode,
  slugifyNodeKey,
  type DagCanvasNode,
} from "./workflowDag";

function makeNode(
  key: string,
  depends_on: string[] = [],
  extra: Partial<DagCanvasNode> = {},
): DagCanvasNode {
  return {
    key,
    title: key.toUpperCase(),
    description: "",
    depends_on,
    kind: "task",
    condition: null,
    x: 0,
    y: 0,
    ...extra,
  };
}

describe("slugifyNodeKey", () => {
  it("converts titles to kebab-case safe keys and dedupes with numeric suffixes", () => {
    expect(slugifyNodeKey("Build & Ship!", [])).toBe("build-ship");
    expect(slugifyNodeKey("Build & Ship!", ["build-ship"])).toBe("build-ship-2");
    expect(slugifyNodeKey("Build & Ship!", ["build-ship", "build-ship-2"])).toBe("build-ship-3");
  });

  it("falls back to node for non-alphanumeric titles and stays regex safe", () => {
    const key = slugifyNodeKey("!!!", []);
    expect(key).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    expect(slugifyNodeKey("---", [key])).toBe(`${key}-2`);
  });
});

describe("removeNode", () => {
  it("removes target node and prunes it from other nodes dependencies immutably", () => {
    const nodes = [
      makeNode("root"),
      makeNode("a", ["root"]),
      makeNode("b", ["a", "root"]),
      makeNode("join", ["a", "b"]),
    ];
    const next = removeNode(nodes, "a");
    expect(next.map((n) => n.key)).toEqual(["root", "b", "join"]);
    expect(next.find((n) => n.key === "b")?.depends_on).toEqual(["root"]);
    expect(next.find((n) => n.key === "join")?.depends_on).toEqual(["b"]);
    expect(nodes[1].depends_on).toEqual(["root"]);
  });
});

describe("computeAutoLayout", () => {
  it("lays out a diamond in distinct non-overlapping wave levels", () => {
    const nodes = [
      makeNode("root"),
      makeNode("a", ["root"]),
      makeNode("b", ["root"]),
      makeNode("join", ["a", "b"]),
    ];
    const laid = computeAutoLayout(nodes);
    const byKey = Object.fromEntries(laid.map((n) => [n.key, n]));
    expect(byKey.root.x).toBe(24);
    expect(byKey.a.x).toBe(252);
    expect(byKey.b.x).toBe(252);
    expect(byKey.join.x).toBe(480);
    expect(byKey.root.y).toBe((byKey.a.y + byKey.b.y) / 2);
    expect(byKey.a.y).not.toBe(byKey.b.y);
    const coords = new Set(laid.map((n) => `${n.x},${n.y}`));
    expect(coords.size).toBe(4);
  });

  it("terminates on cycles and places unvisited nodes without overlaps", () => {
    const nodes = [
      makeNode("a", ["c"]),
      makeNode("b", ["a"]),
      makeNode("c", ["b"]),
    ];
    const laid = computeAutoLayout(nodes);
    expect(laid).toHaveLength(3);
    const positions = laid.map((n) => `${n.x},${n.y}`);
    expect(new Set(positions).size).toBe(3);
  });
});

describe("clientSideValidate", () => {
  it("catches cycles and missing dependency keys", () => {
    const cycleErrors = clientSideValidate([
      makeNode("a", ["b"]),
      makeNode("b", ["a"]),
    ]);
    expect(cycleErrors.join(" ")).toMatch(/cycle/i);

    const missingErrors = clientSideValidate([makeNode("a", ["ghost"])]);
    expect(missingErrors.join(" ")).toContain("ghost");
  });

  it("returns empty errors for a valid diamond and flags 0-node graph", () => {
    const ok = clientSideValidate([
      makeNode("root"),
      makeNode("a", ["root"]),
      makeNode("b", ["root"]),
      makeNode("join", ["a", "b"]),
    ]);
    expect(ok).toEqual([]);
    expect(clientSideValidate([]).length).toBeGreaterThan(0);
  });
});

describe("buildDagSavePayload", () => {
  it("always emits explicit depends_on arrays and includes template_id when set", () => {
    const payload = buildDagSavePayload("  My DAG ", "desc", [makeNode("root", [])], "tpl-1") as {
      name: string;
      template_id: string;
      nodes: Array<{ depends_on: unknown }>;
    };
    expect(payload.name).toBe("My DAG");
    expect(payload.template_id).toBe("tpl-1");
    expect(Array.isArray(payload.nodes[0].depends_on)).toBe(true);
    expect(payload.nodes[0].depends_on).toEqual([]);

    const withoutId = buildDagSavePayload("My DAG", "", [makeNode("root")], null);
    expect("template_id" in withoutId).toBe(false);
  });
});

describe("bezierPath", () => {
  it("returns SVG M ... C ... cubic bezier command string", () => {
    const d = bezierPath(304, 134, 600, 184);
    expect(d).toMatch(/^M 304 134 C /);
    expect(d.endsWith(" 600 184")).toBe(true);
    expect(d.split(" C ")).toHaveLength(2);
  });
});
