import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { canDeleteTask } from "./taskLifecycle";

const webRoot = resolve(__dirname, "..");
const read = (rel: string) => readFileSync(resolve(webRoot, rel), "utf8");

describe("task lifecycle audit", () => {
  it("allows deletion only for terminal task statuses", () => {
    for (const status of ["done", "completed", "cancelled", "failed"]) {
      expect(canDeleteTask(status)).toBe(true);
    }
    for (const status of ["queued", "in_progress", "blocked", "pending", ""]) {
      expect(canDeleteTask(status)).toBe(false);
    }
  });

  it("project detail gates task deletion on terminal statuses and rolls back failed updates", () => {
    const source = read("app/projects/[id]/page.tsx");
    expect(source).toContain("canDeleteTask(activeTask.status)");
    expect(source).toContain("!canDeleteTask(activeTask.status)");
    expect(source).toContain("setTasks((prev) => prev.map((t) => (t.id === taskId ? previous : t)))");
  });

  it("board links to real task detail and project routes", () => {
    const source = read("app/board/page.tsx");
    expect(existsSync(resolve(webRoot, "app/tasks/[id]/page.tsx"))).toBe(true);
    expect(source).toContain("/tasks/${task.id}");
    expect(source).toContain("/projects/${task.project_id}");
    expect(source).toContain("prefetch={false}");
    expect(source).toContain("canDeleteTask(task.status)");
  });
});
