const TERMINAL_TASK_STATUSES = new Set(["done", "completed", "cancelled", "failed"]);

/** Open work must be cancelled before a destructive delete is offered. */
export function canDeleteTask(status: string): boolean {
  return TERMINAL_TASK_STATUSES.has(status);
}
