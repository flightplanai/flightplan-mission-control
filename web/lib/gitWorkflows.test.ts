import { describe, expect, it } from "vitest";
import {
  buildPrepareBody,
  canRunActions,
  ciBadgeTone,
  isValidRepoName,
  statusLabel,
  type GitWorkItem,
} from "./gitWorkflows";

const baseItem: Pick<GitWorkItem, "status" | "owner_repo"> = {
  status: "review",
  owner_repo: "acme/widget",
};

describe("ciBadgeTone", () => {
  it("uses sky for passed, rose for failed, amber for running/pending, neutral otherwise", () => {
    expect(ciBadgeTone("passed")).toContain("text-sky-200");
    expect(ciBadgeTone("failed")).toContain("text-rose-200");
    expect(ciBadgeTone("running")).toContain("text-amber-200");
    expect(ciBadgeTone("pending")).toContain("text-amber-200");
    expect(ciBadgeTone("not_configured")).toContain("text-muted");
    for (const s of ["passed", "failed", "running", "pending", "not_configured"]) {
      const cls = ciBadgeTone(s);
      expect(cls).not.toMatch(/emerald|green|mint|indigo/);
    }
  });
});

describe("statusLabel", () => {
  it("formats known and fallback statuses", () => {
    expect(statusLabel("pr_open")).toBe("Draft PR open");
    expect(statusLabel("ci_passed")).toBe("CI passed");
    expect(statusLabel("prepared")).toBe("Prepared");
    expect(statusLabel("custom_state")).toBe("Custom State");
  });
});

describe("buildPrepareBody", () => {
  it("builds clean body and omits owner_repo when blank", () => {
    const res = buildPrepareBody({ taskId: "t-1", repoName: "widget-api", ownerRepo: "   " });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.body).toEqual({ task_id: "t-1", repo_name: "widget-api" });
      expect("owner_repo" in res.body).toBe(false);
    }
  });

  it("includes trimmed owner_repo when provided", () => {
    const res = buildPrepareBody({
      taskId: "t-1",
      repoName: "widget",
      ownerRepo: " acme/widget ",
      baseBranch: "develop",
    });
    expect(res).toEqual({
      ok: true,
      body: { task_id: "t-1", repo_name: "widget", base_branch: "develop", owner_repo: "acme/widget" },
    });
  });

  it("rejects invalid repo_name traversal like ../bad", () => {
    for (const bad of ["../bad", "a/b", "..", ".git", "-evil"]) {
      const res = buildPrepareBody({ taskId: "t-1", repoName: bad });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.length).toBeGreaterThan(5);
      expect(isValidRepoName(bad)).toBe(false);
    }
  });

  it("rejects missing taskId and invalid owner_repo", () => {
    expect(buildPrepareBody({ taskId: "", repoName: "ok" }).ok).toBe(false);
    expect(buildPrepareBody({ taskId: "t", repoName: "ok", ownerRepo: "../x" }).ok).toBe(false);
  });
});

describe("canRunActions", () => {
  it("disables everything when server feature disabled", () => {
    const actions = canRunActions(baseItem, { enabled: false, push_enabled: false });
    expect(actions).toEqual({ execute: false, openPr: false, refreshCi: false });
  });

  it("disables openPr when push_enabled false even if item in review", () => {
    const actions = canRunActions(baseItem, { enabled: true, push_enabled: false });
    expect(actions.execute).toBe(true);
    expect(actions.openPr).toBe(false);
    expect(actions.refreshCi).toBe(true);
  });

  it("allows openPr when push enabled, owner_repo set and status review", () => {
    expect(canRunActions(baseItem, { enabled: true, push_enabled: true })).toEqual({
      execute: true,
      openPr: true,
      refreshCi: true,
    });
  });

  it("disables execute while executing and disables refreshCi/openPr when owner_repo missing", () => {
    expect(canRunActions({ status: "executing", owner_repo: null }, { enabled: true, push_enabled: true })).toEqual({
      execute: false,
      openPr: false,
      refreshCi: false,
    });
  });
});
