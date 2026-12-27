export const REPO_NAME_REGEX = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/;
export const OWNER_REPO_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export type GitTool = "claude" | "codex" | "hermes";
export type CiStatus = "not_configured" | "pending" | "running" | "passed" | "failed" | string;

export interface GitWorkflowStatus {
  enabled: boolean;
  workspace_configured: boolean;
  push_enabled: boolean;
  github_token_configured: boolean;
  allowed_repo_names: string[];
}

export interface GitWorkItem {
  id: string;
  task_id: string;
  task_title: string;
  project_id: string;
  repo_name: string;
  branch_name: string;
  base_branch: string;
  head_sha: string | null;
  external_ref: string | null;
  owner_repo: string | null;
  pr_url: string | null;
  pr_number: number | null;
  ci_status: CiStatus;
  status: string;
  last_output: string;
  error: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface GitPrepareFormInput {
  taskId?: string | null;
  repoName?: string | null;
  baseBranch?: string | null;
  ownerRepo?: string | null;
}

export type PrepareBodyResult =
  | {
      ok: true;
      body: { task_id: string; repo_name: string; base_branch?: string; owner_repo?: string };
    }
  | { ok: false; error: string };

export interface ActionAvailability {
  execute: boolean;
  openPr: boolean;
  refreshCi: boolean;
}

const STATUS_LABELS: Record<string, string> = {
  prepared: "Prepared",
  executing: "Executing",
  review: "In review",
  pr_open: "Draft PR open",
  ci_running: "CI running",
  ci_passed: "CI passed",
  ci_failed: "CI failed",
  error: "Error",
};

const OPEN_PR_ITEM_STATUSES = new Set([
  "review",
  "pr_open",
  "ci_running",
  "ci_passed",
  "ci_failed",
]);

/** Pure badge classes using FlightPlan sky / amber / rose only (never green/emerald). */
export function ciBadgeTone(status: string): string {
  switch (status) {
    case "passed":
      return "border-sky-400/30 bg-sky-400/10 text-sky-200";
    case "failed":
      return "border-rose-400/30 bg-rose-500/10 text-rose-200";
    case "running":
    case "pending":
      return "border-amber-400/30 bg-amber-400/10 text-amber-200";
    default:
      return "border-line/20 bg-line/10 text-muted";
  }
}

export function statusLabel(status: string): string {
  if (!status) return "Unknown";
  if (STATUS_LABELS[status]) return STATUS_LABELS[status];
  return status
    .split("_")
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

export function isValidRepoName(repoName: string): boolean {
  return REPO_NAME_REGEX.test(repoName) && !repoName.includes("..");
}

export function isValidOwnerRepo(value: string): boolean {
  if (!OWNER_REPO_REGEX.test(value) || value.includes("..")) return false;
  const parts = value.split("/");
  return parts.length === 2 && parts.every((p) => p !== "." && p !== ".." && p.length > 0);
}

/**
 * Build POST /api/mc/git-workflow/prepare body.
 * Omits `owner_repo` when blank and rejects invalid repo_name via strict regex.
 */
export function buildPrepareBody(form: GitPrepareFormInput): PrepareBodyResult {
  const taskId = (form.taskId ?? "").trim();
  if (!taskId) {
    return { ok: false, error: "Select a task to prepare." };
  }
  const repoName = (form.repoName ?? "").trim();
  if (!isValidRepoName(repoName)) {
    return { ok: false, error: "Invalid repo_name: use a simple repository name without slashes or '..'" };
  }
  const body: { task_id: string; repo_name: string; base_branch?: string; owner_repo?: string } = {
    task_id: taskId,
    repo_name: repoName,
  };
  const baseBranch = (form.baseBranch ?? "").trim();
  if (baseBranch) body.base_branch = baseBranch;

  const ownerRepo = (form.ownerRepo ?? "").trim();
  if (ownerRepo) {
    if (!isValidOwnerRepo(ownerRepo)) {
      return { ok: false, error: "owner_repo must use owner/repo format without '..'" };
    }
    body.owner_repo = ownerRepo;
  }
  return { ok: true, body };
}

/** Pure action gating logic shared by card buttons. */
export function canRunActions(
  item: Pick<GitWorkItem, "status" | "owner_repo">,
  globalStatus: Pick<GitWorkflowStatus, "enabled" | "push_enabled"> | null | undefined,
): ActionAvailability {
  const enabled = Boolean(globalStatus?.enabled);
  return {
    execute: enabled && item.status !== "executing",
    openPr:
      enabled &&
      Boolean(globalStatus?.push_enabled) &&
      Boolean(item.owner_repo) &&
      OPEN_PR_ITEM_STATUSES.has(item.status),
    refreshCi: enabled && Boolean(item.owner_repo),
  };
}

export const RUN_TOOLS: GitTool[] = ["claude", "codex", "hermes"];
