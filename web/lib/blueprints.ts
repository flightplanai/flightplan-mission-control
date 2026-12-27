/** Pure types and helpers for the Agent Blueprints & Demo Fleet page (W33). */

export interface BlueprintSampleTask {
  title: string;
  description: string;
  priority: string;
}

export interface BlueprintStarterSchedule {
  name: string;
  cron_expr: string;
  timezone: string;
  prompt: string;
}

export interface Blueprint {
  key: string;
  name: string;
  tagline: string;
  description: string;
  role: string;
  scopes: string[];
  model_provider: string;
  model_id: string;
  instructions?: string;
  sample_tasks: BlueprintSampleTask[];
  starter_schedule: BlueprintStarterSchedule;
}

export interface BlueprintListResponse {
  items: Blueprint[];
  total: number;
}

export interface DemoSeedCounts {
  projects: number;
  agents: number;
  tasks: number;
  docs: number;
  memories: number;
  schedules: number;
}

export interface DemoSeedStatus {
  seeded: boolean;
  demo_project_ids: string[];
  counts: DemoSeedCounts;
}

export interface ProjectOption {
  id: string;
  name: string;
}

export interface BlueprintDeployForm {
  projectId: string;
  newProjectName: string;
  agentNameOverride?: string;
  withStarterTasks: boolean;
  withSchedule: boolean;
  seedInstructionsMemory?: boolean;
}

export interface DeployBlueprintPayload {
  project_id?: string;
  new_project_name?: string;
  name_override?: string;
  with_starter_tasks: boolean;
  with_schedule: boolean;
  seed_instructions_memory: boolean;
}

export interface DeployResult {
  blueprint_key: string;
  agent: {
    id: string;
    name: string;
    role: string;
    scopes: string[];
    model_id: string;
    status: string;
    project_ids: string[];
  };
  project_id: string;
  project_created: boolean;
  tasks_created: number;
  task_ids: string[];
  schedule_created: boolean;
  schedule_id: string | null;
  memory_created: boolean;
}

/**
 * Map modal form state to the exact POST /api/mc/blueprints/{key}/deploy body.
 * Guaranteed to carry EXACTLY ONE of project_id or new_project_name, never both
 * and never neither. Throws on invalid empty project names or unknown project ids.
 */
export function buildDeployPayload(
  form: BlueprintDeployForm,
  projectList: ProjectOption[],
): DeployBlueprintPayload {
  const selectedId = (form.projectId || "").trim();
  const base: DeployBlueprintPayload = {
    with_starter_tasks: Boolean(form.withStarterTasks),
    with_schedule: Boolean(form.withSchedule),
    seed_instructions_memory: form.seedInstructionsMemory !== false,
  };

  const override = (form.agentNameOverride || "").trim();
  if (override) base.name_override = override;

  if (selectedId) {
    if (projectList.length > 0 && !projectList.some((p) => p.id === selectedId)) {
      throw new Error("Selected project is no longer available. Choose another project or create a new one.");
    }
    return { ...base, project_id: selectedId };
  }

  const newName = (form.newProjectName || "").trim();
  if (!newName) {
    throw new Error("Project name is required (or choose an existing project).");
  }
  if (newName.length > 200) {
    throw new Error("Project name must be 200 characters or fewer.");
  }
  return { ...base, new_project_name: newName };
}

/** Live filter across name, tagline, description, key and scopes (case-insensitive). */
export function filterBlueprints(blueprints: Blueprint[], query: string): Blueprint[] {
  const q = (query || "").trim().toLowerCase();
  if (!q) return [...blueprints];
  return blueprints.filter((bp) => {
    const haystack = [
      bp.name,
      bp.tagline,
      bp.description,
      bp.key,
      bp.role,
      (bp.scopes || []).join(" "),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

/** Human-readable comma-separated scope list. */
export function formatScopeList(scopes: string[] | null | undefined): string {
  if (!scopes || scopes.length === 0) return "No scopes";
  return scopes.join(", ");
}

/** Format the demo fleet banner status line. */
export function formatDemoSeedStatus(status: DemoSeedStatus | null | undefined): string {
  if (!status || !status.seeded) return "Not loaded";
  const c = status.counts || ({} as DemoSeedCounts);
  return `Demo fleet active — ${c.projects ?? 0} projects, ${c.agents ?? 0} agents, ${c.tasks ?? 0} tasks`;
}

/** Normalize GET /api/mc/projects responses (either {items,total} or bare array). */
export function extractProjectOptions(data: unknown): ProjectOption[] {
  const raw = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)
      ? ((data as { items: unknown[] }).items)
      : [];
  const out: ProjectOption[] = [];
  for (const row of raw) {
    if (row && typeof row === "object") {
      const id = (row as { id?: unknown }).id;
      const name = (row as { name?: unknown }).name;
      if (typeof id === "string" && id) {
        out.push({ id, name: typeof name === "string" && name ? name : id });
      }
    }
  }
  return out;
}
