/**
 * Client types, pure helpers and API wrappers for:
 * - Governed skills (/skills)
 * - Refusals log (/refusals)
 * - Project Git overview (/git)
 */
import { apiFetch, qs } from "./api";

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export type ReviewState = "unreviewed" | "clean" | "warn" | "reject";
export type FindingSeverity = "info" | "warn" | "reject";
export type BadgeToneName = "neutral" | "accent" | "amber" | "rose" | "sky" | "violet";
export type SkillDecisionKind = "approve" | "reject" | "publish" | "unpublish";

export interface SkillFinding {
  id: string;
  rule_id: string;
  severity: FindingSeverity | string;
  line: number | null;
  snippet: string;
  explanation: string;
  created_at: string;
}

export interface SkillVersionSummary {
  id: string;
  version: string;
  review_state: ReviewState | string;
  published: boolean;
  review_summary: string;
  privileged_override: boolean;
  created_at: string;
}

export interface SkillVersionDetail {
  id: string;
  package_id: string;
  name: string;
  description: string;
  version: string;
  body: string | null;
  review_state: ReviewState | string;
  published: boolean;
  privileged_override: boolean;
  override_note: string;
  review_summary: string;
  findings: SkillFinding[];
  created_at: string;
}

export interface SkillPackageListItem {
  id: string;
  name: string;
  description: string;
  published_version: SkillVersionSummary | null;
  latest_version: SkillVersionSummary | null;
  version_count: number;
  created_at: string;
}

export interface SkillAssignment {
  assignment_id: string;
  agent_id: string;
  agent_name: string | null;
  version_id: string;
  skill_name: string;
  version: string;
  body: string | null;
  review_state: string;
  created_at: string | null;
}

export interface SkillPackageDetail {
  id: string;
  name: string;
  description: string;
  version_count: number;
  latest_version: SkillVersionSummary | null;
  published_version: SkillVersionSummary | null;
  versions: SkillVersionSummary[];
  assignments: SkillAssignment[];
  created_at: string;
}

export interface SkillListResponse {
  items: SkillPackageListItem[];
  total: number;
}

export interface SkillAssignmentListResponse {
  items: SkillAssignment[];
  total: number;
}

export interface RefusalEvent {
  id: string;
  actor_type: "user" | "agent" | string;
  actor_id: string;
  agent_id: string | null;
  action: string;
  reason: string;
  detail: string;
  target_type: string | null;
  target_id: string | null;
  created_at: string;
}

export interface RefusalListResponse {
  items: RefusalEvent[];
  total: number;
}

export interface GitBinding {
  project_id: string;
  project_name?: string | null;
  configured: boolean;
  repo_name: string;
  repo_url: string;
  default_branch: string;
  last_branch: string | null;
  last_commit_sha: string | null;
  last_commit_subject: string | null;
  dirty: boolean | null;
  last_reported_at: string | null;
  status: "configured" | "reporting" | "stale" | "unconfigured" | string;
}

export interface GitOverviewResponse {
  items: GitBinding[];
  total: number;
}

/* -------------------------------------------------------------------------- */
/* Presentation helpers (pure)                                                */
/* -------------------------------------------------------------------------- */

export function reviewStateTone(state: string | null | undefined): BadgeToneName {
  switch (String(state || "").toLowerCase()) {
    case "clean":
      return "accent";
    case "warn":
    case "warned":
      return "amber";
    case "reject":
    case "rejected":
      return "rose";
    default:
      return "neutral";
  }
}

export function reviewStateLabel(state: string | null | undefined): string {
  switch (String(state || "").toLowerCase()) {
    case "clean":
      return "Clean";
    case "warn":
      return "Warned";
    case "reject":
      return "Rejected";
    case "unreviewed":
      return "Unreviewed";
    default:
      return state ? String(state) : "Unknown";
  }
}

export function severityTone(severity: string | null | undefined): BadgeToneName {
  switch (String(severity || "").toLowerCase()) {
    case "reject":
      return "rose";
    case "warn":
      return "amber";
    case "info":
      return "sky";
    default:
      return "neutral";
  }
}

export function gitStatusTone(status: string | null | undefined): BadgeToneName {
  switch (String(status || "").toLowerCase()) {
    case "reporting":
      return "accent";
    case "stale":
      return "amber";
    default:
      return "neutral";
  }
}

export function gitStatusLabel(status: string | null | undefined): string {
  switch (String(status || "").toLowerCase()) {
    case "reporting":
      return "Reporting";
    case "stale":
      return "Stale";
    case "configured":
      return "Configured";
    case "unconfigured":
      return "Not configured";
    default:
      return status || "Unknown";
  }
}

export function dirtyBadge(dirty: boolean | null | undefined): {
  label: string;
  tone: BadgeToneName;
} {
  if (dirty === true) return { label: "Dirty", tone: "amber" };
  if (dirty === false) return { label: "Clean", tone: "accent" };
  return { label: "Unknown", tone: "neutral" };
}

export function refusalReasonTone(reason: string | null | undefined): BadgeToneName {
  if (!reason) return "neutral";
  return reason === "scope_denied" ? "amber" : "rose";
}

export function shortSha(sha: string | null | undefined, length = 8): string {
  if (!sha || typeof sha !== "string") return "—";
  const trimmed = sha.trim();
  if (!trimmed) return "—";
  return trimmed.slice(0, Math.max(1, length));
}

export function formatRefusalTarget(
  targetType: string | null | undefined,
  targetId: string | null | undefined,
  maxIdLength = 12,
): string {
  const type = (targetType || "").trim();
  const id = (targetId || "").trim();
  const shortId = id.length > maxIdLength ? `${id.slice(0, maxIdLength)}…` : id;
  if (type && shortId) return `${type}/${shortId}`;
  return type || shortId || "—";
}

export function shippingGateHint(version: {
  review_state: string;
  published?: boolean;
  privileged_override?: boolean;
} | null | undefined): string | null {
  if (!version) return "Select a version to review its shipping gate.";
  if (version.review_state === "reject") return "Rejected content cannot ship — publish a fixed new version.";
  if (version.review_state === "unreviewed") return "Run review before publishing this version.";
  if (version.review_state === "warn" && !version.privileged_override) {
    return "Warned content requires an explicit privileged Approve decision before shipping.";
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* URL builders and validation (pure)                                         */
/* -------------------------------------------------------------------------- */

export function buildSkillsQuery(params: {
  query?: string;
  limit?: number;
  offset?: number;
} = {}): string {
  const query = params.query?.trim();
  return `/api/mc/skills${qs({
    query: query || undefined,
    limit: params.limit,
    offset: params.offset,
  })}`;
}

export function buildRefusalsQuery(params: {
  agent_id?: string;
  reason?: string;
  limit?: number;
  offset?: number;
} = {}): string {
  const reason = params.reason?.trim();
  return `/api/mc/refusals${qs({
    agent_id: params.agent_id?.trim() || undefined,
    reason: reason || undefined,
    limit: params.limit,
    offset: params.offset,
  })}`;
}

export function skillVersionPath(versionId: string): string {
  return `/api/mc/skills/versions/${encodeURIComponent(versionId)}`;
}

export function skillDecisionPath(versionId: string): string {
  return `${skillVersionPath(versionId)}/decision`;
}

export function projectGitPath(projectId: string): string {
  return `/api/mc/projects/${encodeURIComponent(projectId)}/git`;
}

export function gitOverviewPath(configuredOnly = false): string {
  return `/api/mc/git/overview${configuredOnly ? "?configured_only=true" : ""}`;
}

const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "access_token",
  "access-token",
  "api_key",
  "apikey",
  "api-key",
  "password",
  "secret",
  "key",
  "auth",
  "private_token",
]);

export function validateRepoUrlClient(rawUrl: string): {
  valid: boolean;
  error?: string;
} {
  const url = (rawUrl || "").trim();
  if (!url) return { valid: false, error: "Enter a repository URL." };
  if (/\s/.test(url) || /[\u0000-\u001f\u007f]/.test(url)) {
    return { valid: false, error: "Repository URLs cannot contain spaces or control characters." };
  }

  // SCP-like SSH syntax: git@host:owner/repo.git
  const scp = /^git@[A-Za-z0-9.-]+:([A-Za-z0-9._~/-]+)$/.exec(url);
  if (scp) {
    const repoPath = scp[1];
    if (repoPath.startsWith("/") || repoPath.split("/").includes("..")) {
      return { valid: false, error: "Invalid SSH repository path." };
    }
    return { valid: true };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { valid: false, error: "Enter a valid repository URL (for example https://host/owner/repo.git)." };
  }

  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  if (!["https", "http", "ssh", "git"].includes(scheme)) {
    return { valid: false, error: "Use an https, http or SSH URL. Schemes like ftp:// or file:// are not allowed." };
  }

  if (parsed.password) {
    return {
      valid: false,
      error: "Never enter a password or access token in the repository URL.",
    };
  }
  let username = parsed.username || "";
  try {
    username = decodeURIComponent(username);
  } catch {
    // Malformed percent-escape: treat raw value as non-credential-safe only if non-empty.
  }
  if (username && (scheme === "http" || scheme === "https") && username !== "git") {
    return {
      valid: false,
      error: "Never enter a password or access token in the repository URL.",
    };
  }

  for (const key of parsed.searchParams.keys()) {
    if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
      return {
        valid: false,
        error: "Remove access tokens or credentials from the repository URL query string.",
      };
    }
  }
  if (/[?&](access_token|token|api_key|password)=/i.test(parsed.search)) {
    return {
      valid: false,
      error: "Remove access tokens or credentials from the repository URL query string.",
    };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (!cleanPath || cleanPath === "") {
    return { valid: false, error: "Include the repository path in the URL." };
  }
  return { valid: true };
}

export function deriveRepoNameClient(repoUrl: string): string {
  const trimmed = (repoUrl || "").trim();
  const scp = /^git@[A-Za-z0-9.-]+:([^\s]+)$/.exec(trimmed);
  const pathPart = scp
    ? scp[1]
    : (() => {
        try {
          return new URL(trimmed).pathname;
        } catch {
          return trimmed;
        }
      })();
  const base = pathPart.replace(/\/+$/, "").split("/").pop() || "";
  return base.endsWith(".git") ? base.slice(0, -4) : base;
}

/* -------------------------------------------------------------------------- */
/* API client                                                                 */
/* -------------------------------------------------------------------------- */

export const governanceApi = {
  skills: {
    list: (params: { query?: string; limit?: number; offset?: number } = {}) =>
      apiFetch<SkillListResponse>(buildSkillsQuery(params)),
    get: (packageId: string) =>
      apiFetch<SkillPackageDetail>(`/api/mc/skills/${encodeURIComponent(packageId)}`),
    create: (input: { name: string; description?: string; version?: string; body: string }) =>
      apiFetch<SkillVersionDetail>("/api/mc/skills", { method: "POST", body: input }),
    createVersion: (packageId: string, input: { version: string; body: string }) =>
      apiFetch<SkillVersionDetail>(`/api/mc/skills/${encodeURIComponent(packageId)}/versions`, {
        method: "POST",
        body: input,
      }),
    getVersion: (versionId: string) =>
      apiFetch<SkillVersionDetail>(skillVersionPath(versionId)),
    review: (versionId: string) =>
      apiFetch<SkillVersionDetail>(`${skillVersionPath(versionId)}/review`, { method: "POST" }),
    decide: (versionId: string, decision: SkillDecisionKind, note?: string) =>
      apiFetch<SkillVersionDetail>(skillDecisionPath(versionId), {
        method: "POST",
        body: { decision, ...(note?.trim() ? { note: note.trim() } : {}) },
      }),
    assign: (versionId: string, agentId: string) =>
      apiFetch<SkillAssignment>(`${skillVersionPath(versionId)}/assign`, {
        method: "POST",
        body: { agent_id: agentId },
      }),
    unassign: (versionId: string, agentId: string) =>
      apiFetch<void>(
        `${skillVersionPath(versionId)}/assign/${encodeURIComponent(agentId)}`,
        { method: "DELETE" },
      ),
    assignments: (agentId?: string) =>
      apiFetch<SkillAssignmentListResponse>(
        `/api/mc/skills/assignments${qs({ agent_id: agentId || undefined })}`,
      ),
  },
  refusals: {
    list: (params: { agent_id?: string; reason?: string; limit?: number; offset?: number } = {}) =>
      apiFetch<RefusalListResponse>(buildRefusalsQuery(params)),
  },
  git: {
    overview: (configuredOnly = false) =>
      apiFetch<GitOverviewResponse>(gitOverviewPath(configuredOnly)),
    getProject: (projectId: string) => apiFetch<GitBinding>(projectGitPath(projectId)),
    saveProject: (
      projectId: string,
      input: { repo_url: string; repo_name?: string; default_branch?: string },
    ) => apiFetch<GitBinding>(projectGitPath(projectId), { method: "PUT", body: input }),
    deleteProject: (projectId: string) =>
      apiFetch<void>(projectGitPath(projectId), { method: "DELETE" }),
  },
};
