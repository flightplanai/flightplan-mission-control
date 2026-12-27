import { describe, expect, it } from "vitest";
import {
  buildImportBody,
  buildPreviewBody,
  formatImportSummary,
  priorityBadgeTone,
  priorityFromLabels,
  validateOwner,
  validateOwnerRepo,
  validateRepo,
  type IssuesSyncResult,
} from "./issuesSync";

describe("validateOwner / validateRepo / validateOwnerRepo", () => {
  it("accepts valid GitHub owner and repo names", () => {
    expect(validateOwner("acme")).toBeNull();
    expect(validateOwner("A-1-b")).toBeNull();
    expect(validateRepo("widgets.js")).toBeNull();
    expect(validateRepo("a_b-c.d")).toBeNull();
    expect(validateOwnerRepo("octocat", "hello-world")).toBeNull();
  });

  it("rejects traversal, slashes, and malformed owner/repo values", () => {
    expect(validateOwnerRepo("../evil", "widgets")).not.toBeNull();
    expect(validateOwnerRepo("acme", "a/b")).not.toBeNull();
    expect(validateOwnerRepo("acme", "..")).not.toBeNull();
    expect(validateOwnerRepo("acme", "..repo")).not.toBeNull();
    expect(validateOwnerRepo("", "widgets")).not.toBeNull();
    expect(validateOwnerRepo("acme", "")).not.toBeNull();
    expect(validateOwner("-bad")).toBeTypeOf("string");
    expect(validateOwner("a".repeat(40))).toBeTypeOf("string");
    expect(validateRepo("x".repeat(101))).toBeTypeOf("string");
    expect(validateRepo("repo\\sub")).toBeTypeOf("string");
  });
});

describe("priorityFromLabels", () => {
  it("maps string labels and GitHub label objects like the server", () => {
    expect(priorityFromLabels(["P1", "urgent"])).toBe("urgent");
    expect(priorityFromLabels([{ name: "p0" }])).toBe("urgent");
    expect(priorityFromLabels(["critical"])).toBe("urgent");
    expect(priorityFromLabels([{ name: "P1" }])).toBe("high");
    expect(priorityFromLabels(["High priority"])).toBe("high");
    expect(priorityFromLabels([{ name: "low" }])).toBe("low");
    expect(priorityFromLabels(["P3"])).toBe("low");
    expect(priorityFromLabels(["refactor"])).toBe("normal");
    expect(priorityFromLabels([])).toBe("normal");
    expect(priorityFromLabels(null)).toBe("normal");
    expect(priorityFromLabels(["urgent", "low"])).toBe("urgent");
  });
});

describe("formatImportSummary", () => {
  const base: IssuesSyncResult = {
    dry_run: true,
    fetched: 5,
    created_count: 0,
    skipped_count: 1,
    proposed: [
      { external_number: 1, title: "A", priority: "high", labels: [], already_exists: false },
      { external_number: 2, title: "B", priority: "low", labels: [], already_exists: true },
    ],
  };

  it("summarizes dry runs without implying tasks were created", () => {
    const text = formatImportSummary(base);
    expect(text).toContain("Dry run");
    expect(text).toContain("5 fetched");
    expect(text).toContain("No tasks were created");
  });

  it("summarizes real imports and handles null safely", () => {
    const text = formatImportSummary({ ...base, dry_run: false, created_count: 1 });
    expect(text).toContain("1 tasks created");
    expect(text).toContain("1 skipped");
    expect(formatImportSummary(null)).toBeTypeOf("string");
  });
});

describe("request body builders", () => {
  const form = {
    owner: "acme",
    repo: "widgets",
    project_id: "proj-1",
    state: "open" as const,
    labels: ["bug"],
    limit: 25,
    assignee_agent_id: "agent-1",
    dry_run: true,
  };

  it("never includes tokens and keeps preview body free of dry_run", () => {
    const prev = buildPreviewBody(form);
    expect(prev).not.toHaveProperty("token");
    expect(prev).not.toHaveProperty("base_url");
    expect(prev).not.toHaveProperty("dry_run");

    const imp = buildImportBody(form, false);
    expect(imp.dry_run).toBe(false);
    expect(imp).not.toHaveProperty("token");
    expect(buildImportBody(form, true).dry_run).toBe(true);
  });

  it("omits empty optional fields", () => {
    const prev = buildPreviewBody({
      ...form,
      labels: ["  ", ""],
      assignee_agent_id: "",
    });
    expect(prev).not.toHaveProperty("labels");
    expect(prev).not.toHaveProperty("assignee_agent_id");
  });
});

describe("priorityBadgeTone", () => {
  it("maps priorities onto on-theme badge tones", () => {
    expect(priorityBadgeTone("urgent")).toBe("rose");
    expect(priorityBadgeTone("high")).toBe("amber");
    expect(priorityBadgeTone("normal")).toBe("sky");
    expect(priorityBadgeTone("low")).toBe("neutral");
  });
});
