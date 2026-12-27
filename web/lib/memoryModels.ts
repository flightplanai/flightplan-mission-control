/** Types, pure helpers, and API client for workspace memory, BYOK provider profiles, and model policy. */

import { apiFetch, qs } from "./api";

export type MemoryKind = "fact" | "preference" | "decision" | "context";

export interface MemoryItem {
  id: string;
  kind: MemoryKind | string;
  project_id: string | null;
  content: string;
  tags: string[];
  pinned: boolean;
  archived: boolean;
  source: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface MemoryContext {
  context_text: string;
  items: MemoryItem[];
  count: number;
}

export interface MemoryInput {
  kind: MemoryKind;
  content: string;
  project_id?: string | null;
  tags?: string[];
  pinned?: boolean;
  archived?: boolean;
}

export type ProviderName = "openai" | "anthropic" | "kimi" | "openrouter" | "local_models" | "custom";

export interface ProviderProfile {
  id: string;
  label: string;
  provider: ProviderName | string;
  base_url: string;
  model_id: string;
  has_secret: boolean;
  secret_last_four: string;
  created_at: string;
  updated_at: string;
}

export interface ProviderProfileInput {
  label: string;
  provider: ProviderName;
  secret?: string;
  base_url?: string | null;
  model_id?: string | null;
}

export interface ProviderProfilePatch {
  label?: string;
  provider?: ProviderName;
  base_url?: string | null;
  model_id?: string | null;
  secret?: string | null;
  clear_secret?: boolean;
}

export interface RoleOverride {
  provider?: string | null;
  model?: string | null;
  base_url?: string | null;
  credential_profile_id?: string | null;
}

export interface ProjectModelPolicy {
  project_id: string;
  default_provider: string | null;
  default_model: string | null;
  credential_profile_id: string | null;
  role_overrides: Record<string, RoleOverride>;
  updated_at: string | null;
  updated_by: string | null;
}

export type EffectiveSource =
  | "role_override"
  | "project_default"
  | "agent_model"
  | "instance_default"
  | "none";

export interface EffectiveModelPolicy {
  provider: string | null;
  model: string | null;
  base_url: string | null;
  credential_profile_id: string | null;
  role: string;
  source: EffectiveSource | string;
}

export type BadgeToneName = "neutral" | "accent" | "amber" | "rose" | "sky" | "violet";

export const MEMORY_KINDS: MemoryKind[] = ["preference", "decision", "fact", "context"];

export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  preference: "Preference",
  decision: "Decision",
  fact: "Fact",
  context: "Context",
};

export const MEMORY_KIND_PLURAL_LABELS: Record<MemoryKind, string> = {
  preference: "Preferences",
  decision: "Decisions",
  fact: "Facts",
  context: "Context",
};

export const MEMORY_KIND_DESCRIPTIONS: Record<MemoryKind, string> = {
  preference: "Standing rules and style preferences agents should follow (e.g. concise replies, TypeScript strictness).",
  decision: "Settled decisions agents must respect and not relitigate unless asked.",
  fact: "Verified facts about the project, architecture, environment, or constraints.",
  context: "Background context such as goals, stakeholders, or terminology.",
};

const KIND_TONES: Record<MemoryKind, BadgeToneName> = {
  preference: "violet",
  decision: "accent",
  fact: "sky",
  context: "neutral",
};

export function isMemoryKind(value: string): value is MemoryKind {
  return (MEMORY_KINDS as string[]).includes(value);
}

export function memoryKindLabel(kind: string | null | undefined): string {
  if (kind && isMemoryKind(kind)) return MEMORY_KIND_LABELS[kind];
  return kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : "Context";
}

export function memoryKindBadgeTone(kind: string | null | undefined): BadgeToneName {
  if (kind && isMemoryKind(kind)) return KIND_TONES[kind];
  return "neutral";
}

export const PROVIDER_NAMES: ProviderName[] = [
  "openai",
  "anthropic",
  "kimi",
  "openrouter",
  "local_models",
  "custom",
];

export const PROVIDER_LABELS: Record<ProviderName, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  kimi: "Kimi / Moonshot",
  openrouter: "OpenRouter",
  local_models: "Local models",
  custom: "Custom OpenAI-compatible",
};

export const DEFAULT_PROVIDER_BASE_URLS: Record<ProviderName, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  kimi: "https://api.moonshot.ai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  local_models: "http://127.0.0.1:11434/v1",
  custom: "http://127.0.0.1:8000/v1",
};

export function providerLabel(provider: string | null | undefined): string {
  if (provider && (PROVIDER_NAMES as string[]).includes(provider)) {
    return PROVIDER_LABELS[provider as ProviderName];
  }
  return provider || "Provider";
}

export const STANDARD_ROLES = ["coordinator", "worker", "reviewer"] as const;

export const SOURCE_LABELS: Record<string, string> = {
  role_override: "Role override",
  project_default: "Project default",
  agent_model: "Agent model",
  instance_default: "Instance default",
  none: "No default configured",
};

export function effectiveSourceLabel(source: string | null | undefined): string {
  if (source && SOURCE_LABELS[source]) return SOURCE_LABELS[source];
  return source || "Unknown";
}

export function effectiveSourceTone(source: string | null | undefined): BadgeToneName {
  switch (source) {
    case "role_override":
      return "violet";
    case "project_default":
      return "accent";
    case "agent_model":
      return "sky";
    case "instance_default":
      return "neutral";
    default:
      return "amber";
  }
}

export function formatEffectivePreview(eff: Pick<EffectiveModelPolicy, "provider" | "model"> | null | undefined): string {
  const provider = eff?.provider?.trim() || "—";
  const model = eff?.model?.trim() || "—";
  return `${provider} / ${model}`;
}

export function parseTags(input: string | null | undefined): string[] {
  if (!input) return [];
  const out: string[] = [];
  for (const part of input.split(",")) {
    const tag = part.trim();
    if (!tag || tag.length > 40 || out.includes(tag)) continue;
    out.push(tag);
    if (out.length === 10) break;
  }
  return out;
}

export function formatTags(tags: string[] | null | undefined): string {
  if (!Array.isArray(tags)) return "";
  return tags.map((t) => String(t).trim()).filter(Boolean).join(", ");
}

/**
 * Render a masked key hint. Even if a caller mistakenly passes a full secret,
 * only its final 4 characters can ever appear in the result.
 */
export function maskSecretHint(lastFour: string | null | undefined): string {
  const cleaned = String(lastFour ?? "").replace(/[^A-Za-z0-9]/g, "").slice(-4);
  return cleaned ? `•••• ${cleaned}` : "•••• ••••";
}

export function validateRoleName(role: string | null | undefined): boolean {
  return typeof role === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(role);
}

/** Validate optional http/https base URL (no userinfo, no whitespace/control chars). */
export function baseUrlError(value: string | null | undefined): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  if (/\s/.test(raw) || /[\u0000-\u001f\u007f]/.test(raw)) {
    return "Base URL must not contain spaces or control characters.";
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "Base URL must start with http:// or https://";
    }
    if (parsed.username || parsed.password || raw.includes("@")) {
      return "Base URL must not include user:pass@ credentials.";
    }
    if (!parsed.hostname) return "Base URL must include a hostname.";
    return null;
  } catch {
    return "Enter a valid http(s) URL.";
  }
}

export interface ModelPolicyDraft {
  default_provider?: string | null;
  default_model?: string | null;
  credential_profile_id?: string | null;
  role_overrides?: Record<string, RoleOverride>;
}

const OVERRIDE_KEYS = ["provider", "model", "base_url", "credential_profile_id"] as const;

function cleanStr(value: string | null | undefined): string | null {
  if (value == null) return null;
  const t = String(value).trim();
  return t ? t : null;
}

/** Build a clean PUT body: trims strings, drops blanks, skips invalid/empty role overrides. */
export function buildModelPolicyPayload(draft: ModelPolicyDraft): {
  default_provider: string | null;
  default_model: string | null;
  credential_profile_id: string | null;
  role_overrides: Record<string, RoleOverride>;
} {
  const role_overrides: Record<string, RoleOverride> = {};
  for (const [role, raw] of Object.entries(draft.role_overrides ?? {})) {
    if (!validateRoleName(role) || !raw || typeof raw !== "object") continue;
    const cleaned: RoleOverride = {};
    for (const key of OVERRIDE_KEYS) {
      const v = cleanStr(raw[key]);
      if (v !== null) cleaned[key] = v;
    }
    if (Object.keys(cleaned).length > 0) role_overrides[role] = cleaned;
  }
  return {
    default_provider: cleanStr(draft.default_provider),
    default_model: cleanStr(draft.default_model),
    credential_profile_id: cleanStr(draft.credential_profile_id),
    role_overrides,
  };
}

/** Count bullet lines in a context block (matches backend `count`). */
export function countContextBullets(contextText: string | null | undefined): number {
  if (!contextText) return 0;
  return contextText.split("\n").filter((line) => line.startsWith("- ")).length;
}

export function formatContextSummary(count: number, contextText: string | null | undefined): string {
  const chars = (contextText ?? "").length;
  return `${count} ${count === 1 ? "memory" : "memories"} · ${chars.toLocaleString("en-US")} chars`;
}

/* -------------------------------------------------------------------------- */
/* API client                                                                 */
/* -------------------------------------------------------------------------- */

export const memoryModelsApi = {
  memories: {
    list: (params: { kind?: string; project_id?: string; q?: string; archived?: boolean; limit?: number; offset?: number } = {}) =>
      apiFetch<{ items: MemoryItem[]; total: number }>(`/api/mc/memory${qs(params)}`),
    create: (input: MemoryInput) =>
      apiFetch<MemoryItem>("/api/mc/memory", { method: "POST", body: input }),
    update: (id: string, input: Partial<MemoryInput>) =>
      apiFetch<MemoryItem>(`/api/mc/memory/${encodeURIComponent(id)}`, { method: "PATCH", body: input }),
    remove: (id: string) =>
      apiFetch<void>(`/api/mc/memory/${encodeURIComponent(id)}`, { method: "DELETE" }),
    context: (projectId?: string) =>
      apiFetch<MemoryContext>(`/api/mc/memory/context${qs({ project_id: projectId || undefined })}`),
  },

  providerProfiles: {
    list: () => apiFetch<{ items: ProviderProfile[]; total: number }>("/api/mc/provider-profiles"),
    get: (id: string) =>
      apiFetch<ProviderProfile>(`/api/mc/provider-profiles/${encodeURIComponent(id)}`),
    create: (input: ProviderProfileInput) =>
      apiFetch<ProviderProfile>("/api/mc/provider-profiles", { method: "POST", body: input }),
    update: (id: string, input: ProviderProfilePatch) =>
      apiFetch<ProviderProfile>(`/api/mc/provider-profiles/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: input,
      }),
    remove: (id: string) =>
      apiFetch<void>(`/api/mc/provider-profiles/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },

  modelPolicy: {
    get: (projectId: string) =>
      apiFetch<ProjectModelPolicy>(`/api/mc/projects/${encodeURIComponent(projectId)}/model-policy`),
    put: (projectId: string, payload: ReturnType<typeof buildModelPolicyPayload>) =>
      apiFetch<ProjectModelPolicy>(`/api/mc/projects/${encodeURIComponent(projectId)}/model-policy`, {
        method: "PUT",
        body: payload,
      }),
    reset: (projectId: string) =>
      apiFetch<ProjectModelPolicy>(`/api/mc/projects/${encodeURIComponent(projectId)}/model-policy`, {
        method: "DELETE",
      }),
    effective: (projectId: string, params: { role?: string; agent_id?: string } = {}) =>
      apiFetch<EffectiveModelPolicy>(
        `/api/mc/projects/${encodeURIComponent(projectId)}/model-policy/effective${qs(params)}`,
      ),
  },
};
