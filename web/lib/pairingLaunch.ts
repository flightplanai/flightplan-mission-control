import { apiFetch, qs } from "./api";
import type { TaskInput } from "./types";

export const DEFAULT_RUNTIME_SCOPES: string[] = [
  "tasks:read",
  "tasks:write",
  "messages:read",
  "messages:write",
  "approvals:request",
] as const;

export const AVAILABLE_AGENT_SCOPES = [
  ...DEFAULT_RUNTIME_SCOPES,
  "approvals:read",
  "directives:read",
  "directives:write",
] as const;

export type EnrollmentCodeStatus = "active" | "claimed" | "expired" | "revoked";

export interface EnrollmentCodeItem {
  id: string;
  code_prefix: string;
  label: string;
  agent_id: string | null;
  scopes: string[];
  expires_at: string;
  claimed_at?: string | null;
  revoked_at?: string | null;
  created_at: string;
  status: EnrollmentCodeStatus | string;
}

export interface EnrollmentCodeCreated {
  id: string;
  code: string;
  code_prefix: string;
  label: string;
  agent_id: string | null;
  scopes: string[];
  expires_at: string;
  created_at: string;
  status: string;
}

export interface EnrollmentCodeCreateInput {
  label?: string;
  agent_id?: string;
  name?: string;
  scopes?: string[];
  ttl_minutes?: number;
  project_ids?: string[];
}

export interface EnrollmentCodeList {
  items: EnrollmentCodeItem[];
  total: number;
}

export interface LaunchState {
  step: number;
  state: Record<string, unknown>;
  completed: boolean;
  updated_at: string | null;
}

export interface LaunchStateInput {
  step: number;
  state: Record<string, unknown>;
  completed?: boolean;
}

export const pairingClient = {
  createEnrollmentCode: (input: EnrollmentCodeCreateInput) =>
    apiFetch<EnrollmentCodeCreated>("/api/mc/enrollment-codes", { method: "POST", body: input }),
  listEnrollmentCodes: (params?: { limit?: number; offset?: number }) =>
    apiFetch<EnrollmentCodeList>(
      `/api/mc/enrollment-codes${qs({
        limit: params?.limit,
        offset: params?.offset,
      })}`,
    ),
  revokeEnrollmentCode: (codeId: string) =>
    apiFetch<EnrollmentCodeItem>(
      `/api/mc/enrollment-codes/${encodeURIComponent(codeId)}/revoke`,
      { method: "POST" },
    ),
  getLaunchState: () => apiFetch<LaunchState>("/api/mc/launch-state"),
  saveLaunchState: (input: LaunchStateInput) =>
    apiFetch<LaunchState>("/api/mc/launch-state", { method: "PUT", body: input }),
};

export function pairingCommand(code: string, apiOrigin: string): string {
  const cleanOrigin = apiOrigin.trim().replace(/\/+$/, "");
  return `fmc agent pair --code ${shellArg(code.trim())} --api-url ${shellArg(cleanOrigin)}`;
}

function shellArg(value: string): string {
  if (/^[A-Za-z0-9_.:/=-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

export function enrollmentStatusMeta(status: string): {
  label: string;
  tone: "accent" | "sky" | "amber" | "rose" | "neutral";
} {
  switch (status) {
    case "active":
      return { label: "Active", tone: "accent" };
    case "claimed":
      return { label: "Claimed", tone: "sky" };
    case "expired":
      return { label: "Expired", tone: "amber" };
    case "revoked":
      return { label: "Revoked", tone: "rose" };
    default:
      return { label: status || "Unknown", tone: "neutral" };
  }
}

export type WizardStep = 1 | 2 | 3 | 4;

export interface WizardDraft {
  projectId: string;
  newProjectName: string;
  agentId: string;
  taskTitle: string;
  taskDescription: string;
  taskId: string;
}

export const DEFAULT_WIZARD_DRAFT: WizardDraft = {
  projectId: "",
  newProjectName: "",
  agentId: "",
  taskTitle: "",
  taskDescription: "",
  taskId: "",
};

function textValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function clampStep(value: number): WizardStep {
  if (!Number.isFinite(value)) return 1;
  const rounded = Math.trunc(value);
  return Math.min(4, Math.max(1, rounded)) as WizardStep;
}

export function draftFromLaunchState(progress: LaunchState | null | undefined): {
  step: WizardStep;
  draft: WizardDraft;
  completed: boolean;
} {
  const state = progress && progress.state && typeof progress.state === "object" ? progress.state : {};
  return {
    step: clampStep(progress?.step ?? 1),
    completed: Boolean(progress?.completed),
    draft: {
      projectId: textValue(state.project_id),
      newProjectName: textValue(state.new_project_name),
      agentId: textValue(state.agent_id),
      taskTitle: textValue(state.task_title),
      taskDescription: textValue(state.task_description),
      taskId: textValue(state.task_id),
    },
  };
}

export function launchStatePayload(
  step: WizardStep,
  draft: WizardDraft,
  completed = false,
): LaunchStateInput {
  // Whitelist non-secret wizard identifiers/labels only. Never spread arbitrary
  // server or form state (which could contain tokens or pairing codes).
  return {
    step,
    completed: Boolean(completed),
    state: {
      project_id: draft.projectId,
      agent_id: draft.agentId,
      task_id: draft.taskId,
      task_title: draft.taskTitle,
      task_description: draft.taskDescription,
    },
  };
}

export function validateWizardStep(
  step: number,
  draft: WizardDraft,
): { valid: boolean; error: string | null } {
  if (step === 1) {
    if (!draft.projectId.trim() && !draft.newProjectName.trim()) {
      return { valid: false, error: "Choose an existing project or enter a name for a new project." };
    }
    if (draft.newProjectName.trim().length > 200) {
      return { valid: false, error: "Project names must be 200 characters or fewer." };
    }
  }
  if (step === 2 && !draft.agentId.trim()) {
    return { valid: false, error: "Choose or pair an agent before continuing." };
  }
  if (step === 3) {
    if (!draft.projectId.trim()) {
      return { valid: false, error: "A project is required before creating a task." };
    }
    if (!draft.agentId.trim()) {
      return { valid: false, error: "Assign the first task to an agent." };
    }
    const title = draft.taskTitle.trim();
    if (!title) return { valid: false, error: "Enter a title for the first task." };
    if (title.length > 300) {
      return { valid: false, error: "Task titles must be 300 characters or fewer." };
    }
  }
  return { valid: true, error: null };
}

export function advanceWizard(
  step: WizardStep,
  draft: WizardDraft,
): { step: WizardStep; error: string | null } {
  const check = validateWizardStep(step, draft);
  if (!check.valid) return { step, error: check.error };
  return { step: clampStep(step + 1), error: null };
}

export function backWizardStep(step: WizardStep): WizardStep {
  return clampStep(step - 1);
}

export function buildFirstTaskInput(draft: WizardDraft): TaskInput {
  return {
    project_id: draft.projectId,
    title: draft.taskTitle.trim(),
    description: draft.taskDescription,
    status: "queued",
    assignee_agent_id: draft.agentId,
  };
}

function safeSummaryText(value: string): string {
  return value
    .replace(/(?:fmc|fpair)_[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 300);
}

export function buildLaunchSummary(draft: WizardDraft): {
  projectId: string;
  agentId: string;
  taskId: string;
  lines: string[];
} {
  return {
    projectId: draft.projectId,
    agentId: draft.agentId,
    taskId: draft.taskId,
    lines: [
      `Project: ${safeSummaryText(draft.projectId)}`,
      `Agent: ${safeSummaryText(draft.agentId)}`,
      `Task: ${safeSummaryText(draft.taskTitle)}${draft.taskId ? ` (${safeSummaryText(draft.taskId)})` : ""}`,
      "Status: queued",
    ],
  };
}
