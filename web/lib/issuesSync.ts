/**
 * Pure helpers and typed API client for the opt-in external issue import connector.
 *
 * Tokens are NEVER accepted or sent from the browser: the API reads GITHUB_TOKEN
 * (or GH_TOKEN) from its own environment.
 */
import { apiFetch } from "@/lib/api";
import type { BadgeTone } from "@/components/ui";

export type IssuePriority = "urgent" | "high" | "low" | "normal";

export interface IssueSyncStatus {
  enabled: boolean;
  token_configured: boolean;
  provider: string;
  host: string;
  dry_run_default: boolean;
}

export interface IssueProposal {
  external_number: number;
  title: string;
  priority: string;
  labels: string[];
  already_exists: boolean;
  assignee_agent_id?: string | null;
  url?: string;
  marker?: string;
}

export interface ImportedTaskSummary {
  id: string;
  title: string;
  status?: string;
  priority?: string;
  description?: string;
}

export interface IssuesSyncResult {
  dry_run: boolean;
  fetched: number;
  created_count: number;
  skipped_count: number;
  proposed: IssueProposal[];
  tasks?: ImportedTaskSummary[];
}

export interface IssuesSyncFormValues {
  owner: string;
  repo: string;
  project_id: string;
  state: "open" | "all";
  labels?: string[];
  limit: number;
  assignee_agent_id?: string | null;
  dry_run: boolean;
}

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;

export function validateOwner(owner: string): string | null {
  if (typeof owner !== "string" || !owner) {
    return "Owner is required (GitHub user or organization).";
  }
  if (owner.includes("..") || owner.includes("/") || owner.includes("\\") || !OWNER_PATTERN.test(owner)) {
    return "Owner must start with a letter or digit and contain only letters, digits, or single hyphens (max 39 chars).";
  }
  return null;
}

export function validateRepo(repo: string): string | null {
  if (typeof repo !== "string" || !repo) {
    return "Repository name is required.";
  }
  if (
    repo.includes("..") ||
    repo.includes("/") ||
    repo.includes("\\") ||
    !REPO_PATTERN.test(repo)
  ) {
    return "Repository name must be 1–100 characters of letters, digits, '.', '_' or '-', without '..' or slashes.";
  }
  return null;
}

/** Client-side pre-validation mirroring the server regexes; returns error string or null. */
export function validateOwnerRepo(owner: string, repo: string): string | null {
  return validateOwner(owner) ?? validateRepo(repo);
}

function labelName(item: string | { name?: string | null } | null | undefined): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object" && typeof item.name === "string") return item.name;
  return "";
}

export function priorityFromLabels(
  labels: Array<string | { name?: string | null } | null | undefined> | null | undefined,
): IssuePriority {
  const names = (Array.isArray(labels) ? labels : []).map((l) => labelName(l).toLowerCase());
  if (names.some((n) => n.includes("urgent") || n.includes("critical") || n.includes("p0"))) {
    return "urgent";
  }
  if (names.some((n) => n.includes("high") || n.includes("p1"))) {
    return "high";
  }
  if (names.some((n) => n.includes("low") || n.includes("p3"))) {
    return "low";
  }
  return "normal";
}

export function priorityBadgeTone(priority: string | null | undefined): BadgeTone {
  switch ((priority ?? "").toLowerCase()) {
    case "urgent":
      return "rose";
    case "high":
      return "amber";
    case "normal":
      return "sky";
    default:
      return "neutral";
  }
}

export function formatImportSummary(res: IssuesSyncResult | null | undefined): string {
  if (!res) return "No preview or import run yet.";
  const fetched = Number.isFinite(res.fetched) ? res.fetched : 0;
  const skipped = Number.isFinite(res.skipped_count) ? res.skipped_count : 0;
  const created = Number.isFinite(res.created_count) ? res.created_count : 0;
  const proposedCount = Array.isArray(res.proposed) ? res.proposed.length : 0;
  const proposedNew = res.proposed?.filter((p) => !p.already_exists).length ?? proposedCount - skipped;
  if (res.dry_run) {
    return `Dry run: ${fetched} fetched, ${proposedNew} new to import, ${skipped} already exist. No tasks were created.`;
  }
  return `Import complete: ${created} tasks created, ${skipped} skipped (already imported), ${fetched} fetched.`;
}

export function cleanLabels(labels: string[] | undefined): string[] {
  if (!Array.isArray(labels)) return [];
  return labels.map((l) => l.trim()).filter(Boolean).slice(0, 10);
}

export function buildPreviewBody(form: IssuesSyncFormValues): Record<string, unknown> {
  const body: Record<string, unknown> = {
    owner: form.owner,
    repo: form.repo,
    project_id: form.project_id,
    state: form.state,
    limit: form.limit,
  };
  const labels = cleanLabels(form.labels);
  if (labels.length > 0) body.labels = labels;
  if (form.assignee_agent_id) body.assignee_agent_id = form.assignee_agent_id;
  return body;
}

export function buildImportBody(
  form: IssuesSyncFormValues,
  dryRun: boolean,
): Record<string, unknown> {
  return { ...buildPreviewBody(form), dry_run: dryRun };
}

export const issuesSyncApi = {
  status: () => apiFetch<IssueSyncStatus>("/api/mc/integrations/issues/status"),
  preview: (form: IssuesSyncFormValues) =>
    apiFetch<IssuesSyncResult>("/api/mc/integrations/issues/preview", {
      method: "POST",
      body: buildPreviewBody(form),
    }),
  importIssues: (form: IssuesSyncFormValues, dryRun: boolean) =>
    apiFetch<IssuesSyncResult>("/api/mc/integrations/issues/import", {
      method: "POST",
      body: buildImportBody(form, dryRun),
    }),
};
