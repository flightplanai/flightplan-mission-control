import { describe, expect, it } from "vitest";
import {
  buildDeployPayload,
  extractProjectOptions,
  filterBlueprints,
  formatDemoSeedStatus,
  formatScopeList,
  type Blueprint,
  type DemoSeedStatus,
} from "./blueprints";

const SAMPLE: Blueprint[] = [
  {
    key: "release-manager",
    name: "Release Manager",
    tagline: "Coordinates launch readiness and release notes",
    description: "Plans go/no-go checks",
    role: "worker",
    scopes: ["tasks:read", "tasks:write", "approvals:request"],
    model_provider: "openai_compatible",
    model_id: "TEE/deepseek-v4.1-flash",
    sample_tasks: [],
    starter_schedule: { name: "Weekly", cron_expr: "0 9 * * 1", timezone: "UTC", prompt: "Check" },
  },
  {
    key: "security-auditor",
    name: "Security Auditor",
    tagline: "Reviews scopes and secrets handling",
    description: "Least privilege reviews",
    role: "worker",
    scopes: ["tasks:read", "tasks:write"],
    model_provider: "openai_compatible",
    model_id: "TEE/deepseek-v4.1-flash",
    sample_tasks: [],
    starter_schedule: { name: "Audit", cron_expr: "0 10 * * 3", timezone: "UTC", prompt: "Audit" },
  },
];

const PROJECTS = [
  { id: "p-1", name: "Northstar" },
  { id: "p-2", name: "Reliability" },
];

describe("buildDeployPayload", () => {
  it("builds new_project_name payload with trimmed name and never sends project_id", () => {
    const payload = buildDeployPayload(
      {
        projectId: "   ",
        newProjectName: "  Blueprint Fleet  ",
        agentNameOverride: "  Lead Writer ",
        withStarterTasks: true,
        withSchedule: false,
      },
      PROJECTS,
    );
    expect(payload).toEqual({
      new_project_name: "Blueprint Fleet",
      name_override: "Lead Writer",
      with_starter_tasks: true,
      with_schedule: false,
      seed_instructions_memory: true,
    });
    expect(payload).not.toHaveProperty("project_id");
  });

  it("builds project_id payload for existing project and never sends new_project_name", () => {
    const payload = buildDeployPayload(
      {
        projectId: " p-1 ",
        newProjectName: "Should be ignored",
        withStarterTasks: false,
        withSchedule: true,
      },
      PROJECTS,
    );
    expect(payload).toEqual({
      project_id: "p-1",
      with_starter_tasks: false,
      with_schedule: true,
      seed_instructions_memory: true,
    });
    expect(payload).not.toHaveProperty("new_project_name");
    expect(payload).not.toHaveProperty("name_override");
  });

  it("throws on empty or whitespace-only new project name and unknown project id", () => {
    expect(() =>
      buildDeployPayload(
        { projectId: "", newProjectName: "   ", withStarterTasks: true, withSchedule: false },
        PROJECTS,
      ),
    ).toThrow(/project name/i);
    expect(() =>
      buildDeployPayload(
        { projectId: "missing-id", newProjectName: "Fallback", withStarterTasks: true, withSchedule: false },
        PROJECTS,
      ),
    ).toThrow(/no longer available/i);
  });
});

describe("filterBlueprints and format helpers", () => {
  it("filters by name, tagline and scope case-insensitively", () => {
    expect(filterBlueprints(SAMPLE, "release")).toHaveLength(1);
    expect(filterBlueprints(SAMPLE, "SECRETS")).toHaveLength(1);
    expect(filterBlueprints(SAMPLE, "approvals:request")).toHaveLength(1);
    expect(filterBlueprints(SAMPLE, "  ")).toHaveLength(2);
    expect(filterBlueprints(SAMPLE, "nonexistent-xyz")).toHaveLength(0);
  });

  it("formats scope lists and demo status lines", () => {
    expect(formatScopeList(["tasks:read", "tasks:write"])).toBe("tasks:read, tasks:write");
    expect(formatScopeList([])).toBe("No scopes");
    expect(formatDemoSeedStatus(null)).toBe("Not loaded");
    const status: DemoSeedStatus = {
      seeded: true,
      demo_project_ids: ["a", "b"],
      counts: { projects: 2, agents: 4, tasks: 14, docs: 4, memories: 3, schedules: 1 },
    };
    expect(formatDemoSeedStatus(status)).toBe("Demo fleet active — 2 projects, 4 agents, 14 tasks");
  });

  it("normalizes project list payloads safely", () => {
    expect(extractProjectOptions({ items: PROJECTS, total: 2 })).toEqual(PROJECTS);
    expect(extractProjectOptions(PROJECTS)).toEqual(PROJECTS);
    expect(extractProjectOptions(null)).toEqual([]);
  });
});
