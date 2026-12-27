import { describe, expect, it } from "vitest";
import {
  KANBAN_COLUMNS,
  UNASSIGNED_ASSIGNEE,
  adjacentColumnStatus,
  filterBoardTasks,
  groupTasksByStatus,
  priorityChipClasses,
  priorityLabel,
  relativeTimeLabel,
} from "./kanbanBoard";
import type { Task } from "./types";

function makeTask(overrides: Partial<Task> & { id: string }): Task {
  return {
    project_id: "proj-1",
    title: "Default title",
    description: "",
    status: "queued",
    assignee_agent_id: null,
    created_at: "2026-12-24T11:00:00.000Z",
    updated_at: "2026-12-24T11:55:00.000Z",
    ...overrides,
  };
}

describe("KANBAN_COLUMNS", () => {
  it("defines all 7 backend statuses in canonical order with labels and accents", () => {
    expect(KANBAN_COLUMNS.map((col) => col.status)).toEqual([
      "queued",
      "in_progress",
      "review",
      "blocked",
      "done",
      "failed",
      "cancelled",
    ]);
    expect(KANBAN_COLUMNS.map((col) => col.label)).toEqual([
      "Queued",
      "In progress",
      "Review",
      "Blocked",
      "Done",
      "Failed",
      "Cancelled",
    ]);
    for (const col of KANBAN_COLUMNS) {
      expect(col.accent).toMatch(/^border-l-/);
      expect(col.badgeClass).toBeTruthy();
    }
  });
});

describe("groupTasksByStatus", () => {
  it("groups tasks into all 7 statuses preserving order", () => {
    const tasks = [
      makeTask({ id: "t1", status: "done" }),
      makeTask({ id: "t2", status: "queued" }),
      makeTask({ id: "t3", status: "in_progress" }),
      makeTask({ id: "t4", status: "blocked" }),
      makeTask({ id: "t5", status: "failed" }),
      makeTask({ id: "t6", status: "cancelled" }),
      makeTask({ id: "t7", status: "queued" }),
      makeTask({ id: "t8", status: "review" }),
    ];
    const grouped = groupTasksByStatus(tasks);
    expect(Object.keys(grouped)).toEqual(KANBAN_COLUMNS.map((col) => col.status));
    expect(grouped.queued.map((t) => t.id)).toEqual(["t2", "t7"]);
    expect(grouped.in_progress.map((t) => t.id)).toEqual(["t3"]);
    expect(grouped.review.map((t) => t.id)).toEqual(["t8"]);
    expect(grouped.blocked.map((t) => t.id)).toEqual(["t4"]);
    expect(grouped.done.map((t) => t.id)).toEqual(["t1"]);
    expect(grouped.failed.map((t) => t.id)).toEqual(["t5"]);
    expect(grouped.cancelled.map((t) => t.id)).toEqual(["t6"]);
  });

  it("initializes empty arrays for empty input and ignores unknown statuses", () => {
    const grouped = groupTasksByStatus([]);
    for (const col of KANBAN_COLUMNS) {
      expect(grouped[col.status]).toEqual([]);
    }
    const withUnknown = groupTasksByStatus([makeTask({ id: "x", status: "legacy_status" })]);
    expect(Object.values(withUnknown).every((list) => list.length === 0)).toBe(true);
  });

  it("supports custom column subsets", () => {
    const subset = KANBAN_COLUMNS.filter((col) => col.status === "done" || col.status === "queued");
    const grouped = groupTasksByStatus(
      [makeTask({ id: "a", status: "done" }), makeTask({ id: "b", status: "blocked" })],
      subset,
    );
    expect(Object.keys(grouped)).toEqual(["queued", "done"]);
    expect(grouped.done.map((t) => t.id)).toEqual(["a"]);
  });
});

describe("adjacentColumnStatus", () => {
  it("moves left and right across every adjacent column", () => {
    expect(adjacentColumnStatus("queued", 1)).toBe("in_progress");
    expect(adjacentColumnStatus("in_progress", -1)).toBe("queued");
    expect(adjacentColumnStatus("in_progress", 1)).toBe("review");
    expect(adjacentColumnStatus("review", -1)).toBe("in_progress");
    expect(adjacentColumnStatus("review", 1)).toBe("blocked");
    expect(adjacentColumnStatus("blocked", -1)).toBe("review");
    expect(adjacentColumnStatus("blocked", 1)).toBe("done");
    expect(adjacentColumnStatus("done", 1)).toBe("failed");
    expect(adjacentColumnStatus("failed", 1)).toBe("cancelled");
    expect(adjacentColumnStatus("cancelled", -1)).toBe("failed");
  });

  it("returns null at leftmost/rightmost bounds and for unknown statuses", () => {
    expect(adjacentColumnStatus("queued", -1)).toBeNull();
    expect(adjacentColumnStatus("cancelled", 1)).toBeNull();
    expect(adjacentColumnStatus("done", 10)).toBeNull();
    expect(adjacentColumnStatus("done", -10)).toBeNull();
    expect(adjacentColumnStatus("not_a_status", 1)).toBeNull();
    expect(adjacentColumnStatus("done", Number.NaN)).toBeNull();
  });
});

describe("filterBoardTasks", () => {
  const tasks = [
    makeTask({
      id: "1",
      project_id: "p1",
      title: "Fix Login Bug",
      description: "OAuth callback fails",
      assignee_agent_id: "agent-a",
    }),
    makeTask({
      id: "2",
      project_id: "p1",
      title: "Write docs",
      description: "Document deploy pipeline",
      assignee_agent_id: null,
    }),
    makeTask({
      id: "3",
      project_id: "p2",
      title: "Deploy service",
      description: "Rollback plan for login",
      assignee_agent_id: "agent-b",
    }),
  ];

  it("filters by project and ignores 'all', null, undefined, or empty project", () => {
    expect(filterBoardTasks(tasks, { projectId: "p1" }).map((t) => t.id)).toEqual(["1", "2"]);
    expect(filterBoardTasks(tasks, { projectId: "p2" }).map((t) => t.id)).toEqual(["3"]);
    expect(filterBoardTasks(tasks, { projectId: "all" })).toHaveLength(3);
    expect(filterBoardTasks(tasks, { projectId: null })).toHaveLength(3);
    expect(filterBoardTasks(tasks, {})).toHaveLength(3);
  });

  it("filters query case-insensitively across title and description", () => {
    expect(filterBoardTasks(tasks, { query: "login" }).map((t) => t.id)).toEqual(["1", "3"]);
    expect(filterBoardTasks(tasks, { query: "  OAUTH  " }).map((t) => t.id)).toEqual(["1"]);
    expect(filterBoardTasks(tasks, { query: "Deploy Pipeline" }).map((t) => t.id)).toEqual(["2"]);
    expect(filterBoardTasks(tasks, { query: "   " })).toHaveLength(3);
  });

  it("filters by assignee, unassigned sentinel, and all-agents values", () => {
    expect(filterBoardTasks(tasks, { assigneeId: "agent-a" }).map((t) => t.id)).toEqual(["1"]);
    expect(filterBoardTasks(tasks, { assigneeId: UNASSIGNED_ASSIGNEE }).map((t) => t.id)).toEqual(["2"]);
    expect(filterBoardTasks(tasks, { assigneeId: "__unassigned__" }).map((t) => t.id)).toEqual(["2"]);
    expect(filterBoardTasks(tasks, { assigneeId: "all" })).toHaveLength(3);
    expect(filterBoardTasks(tasks, { assigneeId: null })).toHaveLength(3);
  });

  it("combines project, query, and assignee filters", () => {
    expect(
      filterBoardTasks(tasks, { projectId: "p2", query: "LOGIN", assigneeId: "agent-b" }).map((t) => t.id),
    ).toEqual(["3"]);
    expect(
      filterBoardTasks(tasks, { projectId: "p1", assigneeId: UNASSIGNED_ASSIGNEE, query: "deploy" }).map(
        (t) => t.id,
      ),
    ).toEqual(["2"]);
    expect(filterBoardTasks(tasks, { projectId: "p1", assigneeId: "agent-b" })).toEqual([]);
  });
  it("filters by priority, treating missing priority as normal and ignoring all/null", () => {
    const prioritized = [
      makeTask({ id: "p1", priority: "urgent" }),
      makeTask({ id: "p2", priority: "high" }),
      makeTask({ id: "p3", priority: "normal" }),
      makeTask({ id: "p4" }),
      makeTask({ id: "p5", priority: "low" }),
    ];
    expect(filterBoardTasks(prioritized, { priority: "urgent" }).map((t) => t.id)).toEqual(["p1"]);
    expect(filterBoardTasks(prioritized, { priority: "low" }).map((t) => t.id)).toEqual(["p5"]);
    expect(filterBoardTasks(prioritized, { priority: "normal" }).map((t) => t.id)).toEqual(["p3", "p4"]);
    expect(filterBoardTasks(prioritized, { priority: "all" })).toHaveLength(5);
    expect(filterBoardTasks(prioritized, { priority: null })).toHaveLength(5);
    expect(filterBoardTasks(prioritized, {})).toHaveLength(5);
    expect(
      filterBoardTasks(prioritized, { priority: "urgent", projectId: "other-project" }),
    ).toEqual([]);
  });
});

describe("priorityLabel", () => {
  it("returns title-cased labels and defaults to Normal", () => {
    expect(priorityLabel("urgent")).toBe("Urgent");
    expect(priorityLabel("high")).toBe("High");
    expect(priorityLabel("normal")).toBe("Normal");
    expect(priorityLabel("low")).toBe("Low");
    expect(priorityLabel(undefined)).toBe("Normal");
    expect(priorityLabel("")).toBe("Normal");
    expect(priorityLabel("unexpected")).toBe("Normal");
  });
});

describe("priorityChipClasses", () => {
  it("maps priorities to theme-safe color classes with Normal fallback", () => {
    expect(priorityChipClasses("urgent")).toBe("text-rose-300 border-rose-400/30 bg-rose-500/10");
    expect(priorityChipClasses("high")).toBe("text-amber-300 border-amber-400/30 bg-amber-500/10");
    expect(priorityChipClasses("normal")).toBe("text-sky-300 border-sky-400/25 bg-sky-500/10");
    expect(priorityChipClasses("low")).toBe("text-slate-300 border-slate-500/30 bg-slate-500/10");
    expect(priorityChipClasses(undefined)).toBe(priorityChipClasses("normal"));
    expect(priorityChipClasses("other")).toBe(priorityChipClasses("normal"));
  });
});

describe("relativeTimeLabel", () => {
  const now = Date.parse("2026-12-24T12:00:00.000Z");

  it("formats seconds, minutes, hours, and days ago", () => {
    expect(relativeTimeLabel("2026-12-24T11:59:50.000Z", now)).toBe("just now");
    expect(relativeTimeLabel("2026-12-24T11:59:00.000Z", now)).toBe("1m ago");
    expect(relativeTimeLabel("2026-12-24T11:55:00.000Z", now)).toBe("5m ago");
    expect(relativeTimeLabel("2026-12-24T09:30:00.000Z", now)).toBe("2h ago");
    expect(relativeTimeLabel("2026-12-21T12:00:00.000Z", now)).toBe("3d ago");
  });

  it("accepts a Date object for now and handles future timestamps", () => {
    expect(relativeTimeLabel("2026-12-24T11:55:00.000Z", new Date(now))).toBe("5m ago");
    expect(relativeTimeLabel("2026-12-24T12:00:10.000Z", now)).toBe("in a moment");
    expect(relativeTimeLabel("2026-12-24T12:15:00.000Z", now)).toBe("in 15m");
  });

  it("handles missing or invalid timestamps gracefully", () => {
    expect(relativeTimeLabel(undefined, now)).toBe("—");
    expect(relativeTimeLabel("", now)).toBe("—");
    expect(relativeTimeLabel("not-a-date", now)).toBe("—");
  });
});
