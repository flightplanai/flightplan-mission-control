import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canDeleteTask } from "./taskLifecycle";

const board = readFileSync(new URL("../app/board/page.tsx", import.meta.url), "utf8");

describe("task board lifecycle controls", () => {
  it("allows deletion only after a task reaches a terminal state", () => {
    expect(canDeleteTask("done")).toBe(true);
    expect(canDeleteTask("completed")).toBe(true);
    expect(canDeleteTask("cancelled")).toBe(true);
    expect(canDeleteTask("failed")).toBe(true);
    expect(canDeleteTask("queued")).toBe(false);
    expect(canDeleteTask("in_progress")).toBe(false);
    expect(canDeleteTask("blocked")).toBe(false);
  });

  it("creates a queued task in a selected project with optional assignment", () => {
    expect(board).toContain('title="Create task"');
    expect(board).toContain('id="new-task-project"');
    expect(board).toContain('id="new-task-title"');
    expect(board).toContain('id="new-task-description"');
    expect(board).toContain('id="new-task-assignee"');
    expect(board).toContain("api.tasks.create({");
    expect(board).toContain('status: "queued"');
    expect(board).toContain("setTasks((current) => [created, ...current])");
  });

  it("confirms terminal task deletion with an accessible mobile target", () => {
    expect(board).toContain("canDeleteTask(task.status)");
    expect(board).toContain("aria-label={`Delete ${task.title}`}");
    expect(board).toContain("h-11 w-11");
    expect(board).toContain("ConfirmDialog");
    expect(board).toContain("await api.tasks.remove(deleteTask.id)");
    expect(board).toContain("current.filter((task) => task.id !== deletedId)");
    expect(board).toContain("prefetch={false}");
    expect(board).toContain("Cancel open tasks before deleting them.");
  });
});
