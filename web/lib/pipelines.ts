import { apiFetch, qs } from "./api";

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export interface PipelineStepInput {
  key?: string;
  title: string;
  description?: string;
  role_hint?: string;
  depends_on?: string[] | null;
}

export interface PipelineStep {
  key: string;
  title: string;
  description: string;
  role_hint: string;
  depends_on: string[];
}

export type PipelineRunStatus =
  | "active"
  | "paused"
  | "completed"
  | "cancelled"
  | "failed";

export type PipelineStepStatus =
  | "waiting"
  | "ready"
  | "running"
  | "done"
  | "failed"
  | "skipped";

export type PipelineBadgeTone =
  | "neutral"
  | "accent"
  | "amber"
  | "rose"
  | "sky"
  | "violet";

export interface PipelineTemplate {
  id: string;
  name: string;
  description: string;
  steps: PipelineStep[];
  mode: string;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface PipelineTemplateInput {
  name: string;
  description?: string;
  steps: PipelineStepInput[];
  mode?: "sequential" | "parallel";
}

export interface PipelineProgress {
  done_steps: number;
  total_steps: number;
}

export interface PipelineRunStep {
  id: string;
  step_key: string;
  title: string;
  description: string;
  role_hint: string;
  position: number;
  depends_on: string[];
  status: PipelineStepStatus;
  task_id: string | null;
  task_status: string | null;
  task_assignee_agent_id: string | null;
  started_at: string | null;
  completed_at: string | null;
}

export interface PipelineRunSummary {
  id: string;
  template_id: string;
  template_name: string;
  project_id: string;
  status: PipelineRunStatus;
  progress: PipelineProgress;
  current_step_title: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface PipelineRunDetail {
  id: string;
  template_id: string;
  template_name: string;
  project_id: string;
  status: PipelineRunStatus;
  created_at: string;
  completed_at: string | null;
  progress: PipelineProgress;
  steps: PipelineRunStep[];
  snapshot: {
    name: string;
    description: string;
    steps: PipelineStep[];
    [key: string]: unknown;
  };
}

export interface PipelineRunCreateInput {
  template_id: string;
  project_id: string;
  assignee_agent_id?: string | null;
  assignee_by_step?: Record<string, string>;
}

export interface ListEnvelope<T> {
  items: T[];
  total: number;
}

export interface StepValidationResult {
  ok: boolean;
  errors: string[];
  steps: PipelineStep[];
}

/* -------------------------------------------------------------------------- */
/* Pure validation & DAG helpers (mirror backend semantics)                   */
/* -------------------------------------------------------------------------- */

export const STEP_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

export function validatePipelineSteps(steps: PipelineStepInput[]): StepValidationResult {
  const errors: string[] = [];
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 50) {
    return {
      ok: false,
      errors: ["Pipeline steps must contain between 1 and 50 steps."],
      steps: [],
    };
  }

  const keys: string[] = [];
  const seen = new Set<string>();

  steps.forEach((raw, idx) => {
    const item: PipelineStepInput =
      raw && typeof raw === "object" ? raw : { title: "" };
    const rawKey = typeof item.key === "string" ? item.key.trim() : "";
    const key = rawKey || `step-${idx + 1}`;
    if (rawKey && !STEP_KEY_PATTERN.test(rawKey)) {
      errors.push(
        `Step ${idx + 1} key "${rawKey}" is invalid (use letters, numbers, - or _).`,
      );
    }
    if (seen.has(key)) {
      errors.push(`Duplicate step key "${key}".`);
    }
    seen.add(key);
    keys.push(key);
  });

  const normalized: PipelineStep[] = steps.map((raw, idx) => {
    const item: PipelineStepInput =
      raw && typeof raw === "object" ? raw : { title: "" };
    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!title) {
      errors.push(`Step ${idx + 1} title must not be empty.`);
    } else if (title.length > 300) {
      errors.push(`Step ${idx + 1} title must be at most 300 characters.`);
    }
    const description = typeof item.description === "string" ? item.description : "";
    if (description.length > 4000) {
      errors.push(`Step ${idx + 1} description must be at most 4000 characters.`);
    }
    const roleHint = typeof item.role_hint === "string" ? item.role_hint.trim() : "";
    if (roleHint.length > 80) {
      errors.push(`Step ${idx + 1} role hint must be at most 80 characters.`);
    }

    let deps: string[] = [];
    if (item.depends_on === undefined || item.depends_on === null) {
      deps = idx === 0 ? [] : [keys[idx - 1]];
    } else if (!Array.isArray(item.depends_on)) {
      errors.push(`Step "${keys[idx]}" depends_on must be a list of step keys.`);
    } else {
      const cleaned: string[] = [];
      for (const depRaw of item.depends_on) {
        const dep = typeof depRaw === "string" ? depRaw.trim() : "";
        if (!dep) {
          errors.push(`Step "${keys[idx]}" has an empty dependency key.`);
          continue;
        }
        if (dep === keys[idx]) {
          errors.push(`Step "${keys[idx]}" cannot depend on itself.`);
        }
        if (!cleaned.includes(dep)) cleaned.push(dep);
      }
      deps = cleaned;
    }

    return { key: keys[idx], title, description, role_hint: roleHint, depends_on: deps };
  });

  // Unknown dependencies (after all keys collected).
  const keySet = new Set(keys);
  for (const s of normalized) {
    for (const dep of s.depends_on) {
      if (!keySet.has(dep)) {
        errors.push(`Step "${s.key}" depends on unknown step key "${dep}".`);
      }
    }
  }

  // Kahn's topological sort for cycle detection.
  const indegree = new Map<string, number>(keys.map((k) => [k, 0]));
  const adjacency = new Map<string, string[]>(keys.map((k) => [k, []]));
  for (const s of normalized) {
    for (const dep of s.depends_on) {
      if (keySet.has(dep) && dep !== s.key) {
        adjacency.get(dep)!.push(s.key);
        indegree.set(s.key, (indegree.get(s.key) ?? 0) + 1);
      }
    }
  }
  const queue = keys.filter((k) => indegree.get(k) === 0);
  let visited = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    visited += 1;
    for (const next of adjacency.get(current) ?? []) {
      const nextDegree = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, nextDegree);
      if (nextDegree === 0) queue.push(next);
    }
  }
  if (visited !== keys.length) {
    errors.push("Pipeline steps contain a dependency cycle.");
  }

  return { ok: errors.length === 0, errors, steps: normalized };
}

/** Parse modal depends_on text: blank -> omit (sequential), []/none -> parallel root, commas -> keys. */
export function parseDependsOnInput(raw: string): string[] | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lowered = trimmed.toLowerCase();
  if (trimmed === "[]" || lowered === "none" || lowered === "root" || lowered === "parallel") {
    return [];
  }
  return trimmed
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function formatDependsOnInput(dependsOn: string[] | undefined): string {
  if (dependsOn === undefined) return "";
  if (dependsOn.length === 0) return "[]";
  return dependsOn.join(", ");
}

export function computeReadyStepKeys(
  steps: Array<Pick<PipelineRunStep, "step_key" | "status" | "depends_on">>,
): string[] {
  const done = new Set(steps.filter((s) => s.status === "done").map((s) => s.step_key));
  return steps
    .filter(
      (s) =>
        s.status === "waiting" && s.depends_on.every((dep) => done.has(dep)),
    )
    .map((s) => s.step_key);
}

export function sortStepsForDisplay<T extends { position: number; step_key?: string }>(
  steps: T[],
): T[] {
  return [...steps].sort((a, b) => {
    if (a.position !== b.position) return a.position - b.position;
    return (a.step_key ?? "").localeCompare(b.step_key ?? "");
  });
}

export function progressPercent(progress: Pick<PipelineProgress, "done_steps" | "total_steps">): number {
  if (!progress || progress.total_steps <= 0) return 0;
  const pct = (Math.max(0, progress.done_steps) / progress.total_steps) * 100;
  return Math.min(100, Math.max(0, Math.round(pct)));
}

export function runStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "active":
      return "Active";
    case "paused":
      return "Paused";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "Failed";
    default:
      return status ? status.replace(/_/g, " ") : "Unknown";
  }
}

export function runStatusTone(status: string | null | undefined): PipelineBadgeTone {
  switch (status) {
    case "active":
      return "sky";
    case "paused":
      return "amber";
    case "completed":
      return "accent";
    case "failed":
      return "rose";
    case "cancelled":
    default:
      return "neutral";
  }
}

export function stepStatusLabel(status: string | null | undefined): string {
  switch (status) {
    case "done":
      return "Done";
    case "running":
      return "Running";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    case "skipped":
      return "Skipped";
    case "waiting":
    default:
      return "Waiting";
  }
}

export function stepStatusTone(status: string | null | undefined): PipelineBadgeTone {
  switch (status) {
    case "done":
      return "accent";
    case "running":
      return "sky";
    case "ready":
      return "amber";
    case "failed":
      return "rose";
    case "skipped":
    case "waiting":
    default:
      return "neutral";
  }
}

/* -------------------------------------------------------------------------- */
/* Typed API client                                                           */
/* -------------------------------------------------------------------------- */

export const pipelinesApi = {
  listTemplates(params: { archived?: boolean; limit?: number; offset?: number } = {}) {
    return apiFetch<ListEnvelope<PipelineTemplate>>(
      `/api/mc/pipelines/templates${qs(params)}`,
    );
  },
  getTemplate(id: string) {
    return apiFetch<PipelineTemplate>(
      `/api/mc/pipelines/templates/${encodeURIComponent(id)}`,
    );
  },
  createTemplate(input: PipelineTemplateInput) {
    return apiFetch<PipelineTemplate>("/api/mc/pipelines/templates", {
      method: "POST",
      body: input,
    });
  },
  updateTemplate(id: string, input: Partial<PipelineTemplateInput> & { archived?: boolean }) {
    return apiFetch<PipelineTemplate>(
      `/api/mc/pipelines/templates/${encodeURIComponent(id)}`,
      { method: "PATCH", body: input },
    );
  },
  archiveTemplate(id: string) {
    return apiFetch<PipelineTemplate>(
      `/api/mc/pipelines/templates/${encodeURIComponent(id)}/archive`,
      { method: "POST", body: {} },
    );
  },
  unarchiveTemplate(id: string) {
    return apiFetch<PipelineTemplate>(
      `/api/mc/pipelines/templates/${encodeURIComponent(id)}/unarchive`,
      { method: "POST", body: {} },
    );
  },
  deleteTemplate(id: string) {
    return apiFetch<undefined>(`/api/mc/pipelines/templates/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },
  startRun(input: PipelineRunCreateInput) {
    return apiFetch<PipelineRunDetail>("/api/mc/pipelines/runs", {
      method: "POST",
      body: input,
    });
  },
  listRuns(
    params: {
      project_id?: string;
      status?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    return apiFetch<ListEnvelope<PipelineRunSummary>>(`/api/mc/pipeline-runs${qs(params)}`);
  },
  getRun(runId: string) {
    return apiFetch<PipelineRunDetail>(
      `/api/mc/pipeline-runs/${encodeURIComponent(runId)}`,
    );
  },
  pauseRun(runId: string) {
    return apiFetch<PipelineRunDetail>(
      `/api/mc/pipeline-runs/${encodeURIComponent(runId)}/pause`,
      { method: "POST", body: {} },
    );
  },
  resumeRun(runId: string) {
    return apiFetch<PipelineRunDetail>(
      `/api/mc/pipeline-runs/${encodeURIComponent(runId)}/resume`,
      { method: "POST", body: {} },
    );
  },
  cancelRun(runId: string) {
    return apiFetch<PipelineRunDetail>(
      `/api/mc/pipeline-runs/${encodeURIComponent(runId)}/cancel`,
      { method: "POST", body: {} },
    );
  },
  syncRun(runId: string) {
    return apiFetch<PipelineRunDetail>(
      `/api/mc/pipeline-runs/${encodeURIComponent(runId)}/sync`,
      { method: "POST", body: {} },
    );
  },
  retryStep(runId: string, stepId: string) {
    return apiFetch<PipelineRunDetail>(
      `/api/mc/pipeline-runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(stepId)}/retry`,
      { method: "POST", body: {} },
    );
  },
};
