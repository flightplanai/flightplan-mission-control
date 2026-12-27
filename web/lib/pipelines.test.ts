import { afterEach, describe, expect, it, vi } from "vitest";
import { API_BASE } from "./api";
import {
  computeReadyStepKeys,
  formatDependsOnInput,
  parseDependsOnInput,
  pipelinesApi,
  progressPercent,
  runStatusLabel,
  runStatusTone,
  sortStepsForDisplay,
  stepStatusLabel,
  stepStatusTone,
  validatePipelineSteps,
} from "./pipelines";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("validatePipelineSteps", () => {
  it("assigns sequential dependencies when depends_on is omitted and derives step-N keys", () => {
    const res = validatePipelineSteps([
      { title: "Draft" },
      { title: "  Review  " },
      { key: "  ship-it ", title: "Ship" },
    ]);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.steps.map((s) => s.key)).toEqual(["step-1", "step-2", "ship-it"]);
    expect(res.steps[0].depends_on).toEqual([]);
    expect(res.steps[1].depends_on).toEqual(["step-1"]);
    expect(res.steps[2].depends_on).toEqual(["step-2"]);
    expect(res.steps[1].title).toBe("Review");
  });

  it("treats explicit depends_on: [] as a parallel root and supports fan-in", () => {
    const res = validatePipelineSteps([
      { key: "a", title: "A", depends_on: [] },
      { key: "b", title: "B" },
      { key: "c", title: "C", depends_on: [] },
      { key: "d", title: "D", depends_on: ["b", "c"] },
    ]);
    expect(res.ok).toBe(true);
    expect(res.steps[2].depends_on).toEqual([]);
    expect(res.steps[3].depends_on).toEqual(["b", "c"]);
  });

  it("detects self-dependencies", () => {
    const res = validatePipelineSteps([{ key: "a", title: "A", depends_on: ["a"] }]);
    expect(res.ok).toBe(false);
    expect(res.errors.join(" ")).toContain("cannot depend on itself");
  });

  it("detects duplicate keys (including after trimming)", () => {
    const res = validatePipelineSteps([
      { key: "dup", title: "One" },
      { key: " dup ", title: "Two" },
    ]);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("Duplicate step key"))).toBe(true);
  });

  it("detects unknown dependency keys", () => {
    const res = validatePipelineSteps([
      { key: "a", title: "A", depends_on: ["missing"] },
    ]);
    expect(res.ok).toBe(false);
    expect(res.errors.join(" ")).toContain("unknown step key");
  });

  it("detects 2-node and 3-node dependency cycles", () => {
    const two = validatePipelineSteps([
      { key: "a", title: "A", depends_on: ["b"] },
      { key: "b", title: "B", depends_on: ["a"] },
    ]);
    expect(two.ok).toBe(false);
    expect(two.errors.some((e) => e.includes("cycle"))).toBe(true);

    const three = validatePipelineSteps([
      { key: "a", title: "A", depends_on: ["c"] },
      { key: "b", title: "B", depends_on: ["a"] },
      { key: "c", title: "C", depends_on: ["b"] },
    ]);
    expect(three.ok).toBe(false);
    expect(three.errors.some((e) => e.includes("cycle"))).toBe(true);
  });

  it("rejects empty titles, invalid keys, and out-of-range list sizes", () => {
    expect(validatePipelineSteps([{ title: "   " }]).ok).toBe(false);
    expect(validatePipelineSteps([{ key: "bad key", title: "A" }]).ok).toBe(false);
    expect(validatePipelineSteps([]).ok).toBe(false);
    expect(
      validatePipelineSteps(Array.from({ length: 51 }, (_, i) => ({ title: `S${i}` }))).ok,
    ).toBe(false);
  });
});

describe("depends_on input parsing and ready step helpers", () => {
  it("parses blank as sequential default and []/none as parallel root", () => {
    expect(parseDependsOnInput("   ")).toBeUndefined();
    expect(parseDependsOnInput("[]")).toEqual([]);
    expect(parseDependsOnInput("none")).toEqual([]);
    expect(parseDependsOnInput("root")).toEqual([]);
    expect(parseDependsOnInput(" b, c , a ")).toEqual(["b", "c", "a"]);
    expect(formatDependsOnInput(undefined)).toBe("");
    expect(formatDependsOnInput([])).toBe("[]");
    expect(formatDependsOnInput(["a", "b"])).toBe("a, b");
  });

  it("computes ready waiting steps only when all dependencies are done", () => {
    const ready = computeReadyStepKeys([
      { step_key: "a", status: "done", depends_on: [] },
      { step_key: "b", status: "waiting", depends_on: ["a"] },
      { step_key: "c", status: "waiting", depends_on: ["b"] },
      { step_key: "d", status: "running", depends_on: ["a"] },
    ]);
    expect(ready).toEqual(["b"]);
  });

  it("sorts steps by position without mutating the input", () => {
    const input = [
      { position: 2, step_key: "c" },
      { position: 0, step_key: "a" },
      { position: 1, step_key: "b" },
    ];
    expect(sortStepsForDisplay(input).map((s) => s.step_key)).toEqual(["a", "b", "c"]);
    expect(input[0].step_key).toBe("c");
  });
});

describe("presentation helpers", () => {
  it("computes clamped progress percentages and handles zero totals", () => {
    expect(progressPercent({ done_steps: 0, total_steps: 0 })).toBe(0);
    expect(progressPercent({ done_steps: 1, total_steps: 4 })).toBe(25);
    expect(progressPercent({ done_steps: 1, total_steps: 3 })).toBe(33);
    expect(progressPercent({ done_steps: 10, total_steps: 3 })).toBe(100);
  });

  it("maps run and step statuses to labels and tones", () => {
    expect(runStatusLabel("active")).toBe("Active");
    expect(runStatusLabel("paused")).toBe("Paused");
    expect(runStatusTone("completed")).toBe("accent");
    expect(runStatusTone("failed")).toBe("rose");
    expect(runStatusTone("paused")).toBe("amber");
    expect(runStatusTone("active")).toBe("sky");

    expect(stepStatusLabel("waiting")).toBe("Waiting");
    expect(stepStatusTone("done")).toBe("accent");
    expect(stepStatusTone("ready")).toBe("amber");
    expect(stepStatusTone("running")).toBe("sky");
    expect(stepStatusTone("failed")).toBe("rose");
  });
});

describe("pipelinesApi client", () => {
  it("builds expected URLs and bodies for templates and run actions", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return new Response(
          JSON.stringify(init?.method === "GET" ? { items: [], total: 0 } : { id: "r1" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    await pipelinesApi.listTemplates({ archived: false, limit: 10, offset: 5 });
    expect(calls[0].url).toBe(`${API_BASE}/api/mc/pipelines/templates?archived=false&limit=10&offset=5`);

    await pipelinesApi.listRuns({ project_id: "p1", status: "active" });
    expect(calls[1].url).toBe(`${API_BASE}/api/mc/pipeline-runs?project_id=p1&status=active`);

    await pipelinesApi.createTemplate({
      name: "Flow",
      steps: [{ key: "a", title: "A" }],
    });
    expect(calls[2].url).toBe(`${API_BASE}/api/mc/pipelines/templates`);
    expect(calls[2].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[2].init?.body)).name).toBe("Flow");

    await pipelinesApi.retryStep("run 1", "step 1");
    expect(calls[3].url).toBe(
      `${API_BASE}/api/mc/pipeline-runs/run%201/steps/step%201/retry`,
    );
    expect(calls[3].init?.method).toBe("POST");

    await pipelinesApi.cancelRun("run-1");
    expect(calls[4].url).toBe(`${API_BASE}/api/mc/pipeline-runs/run-1/cancel`);
    await pipelinesApi.archiveTemplate("tpl-1");
    expect(calls[5].url).toBe(`${API_BASE}/api/mc/pipelines/templates/tpl-1/archive`);
  });
});
