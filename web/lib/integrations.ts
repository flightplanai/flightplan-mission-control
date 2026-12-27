/**
 * Client helpers for Mission Control integrations, artifact files and hosting.
 *
 * All calls go through the shared `apiFetch` helper from `@/lib/api` when it is
 * available; otherwise they fall back to a standard `fetch` against
 * `NEXT_PUBLIC_API_URL` (default http://localhost:4100) using the `fmc_token`
 * bearer token persisted in localStorage. Secrets are write-only: nothing in
 * this module ever expects a secret value back from the API.
 */

import * as apiModule from "@/lib/api";

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export const INTEGRATION_TYPES = [
  "flightplan",
  "local_models",
  "s3",
  "hosting",
  "agentic_hosting",
] as const;

export type IntegrationType = (typeof INTEGRATION_TYPES)[number];

export type IntegrationStatus = "ok" | "error" | "unconfigured" | "disabled";

export interface IntegrationField {
  name?: string;
  key?: string;
  label?: string;
  value?: unknown;
  secret?: boolean;
  configured?: boolean;
  [k: string]: unknown;
}

export interface IntegrationRecord {
  type: string;
  label?: string;
  enabled?: boolean;
  configured?: boolean;
  status?: IntegrationStatus | string;
  message?: string | null;
  last_checked_at?: string | null;
  fields?: IntegrationField[] | Record<string, unknown>;
  [k: string]: unknown;
}

export interface IntegrationTestResult {
  ok: boolean;
  message: string;
  details?: unknown;
}

export interface ArtifactFile {
  id: string;
  name?: string;
  filename?: string;
  key?: string | null;
  size?: number | null;
  content_type?: string | null;
  created_at?: string | null;
  [k: string]: unknown;
}

export interface HostingProduct {
  id?: string;
  slug?: string;
  name?: string;
  description?: string;
  tagline?: string;
  image?: string;
  status?: string;
  [k: string]: unknown;
}

export interface HostingInstance {
  id: string;
  name?: string;
  status?: string;
  product_id?: string | null;
  product_name?: string | null;
  image?: string | null;
  url?: string | null;
  endpoint_url?: string | null;
  created_at?: string | null;
  [k: string]: unknown;
}

export interface CreateInstanceInput {
  name?: string;
  product_id?: string;
  image?: string;
  [k: string]: unknown;
}

/** Error carrying the HTTP status plus the API's `{ detail }` message. */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/* -------------------------------------------------------------------------- */
/* Transport                                                                   */
/* -------------------------------------------------------------------------- */

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4100").replace(/\/+$/, "");
const TOKEN_KEY = "fmc_token";

interface ApiModuleShape {
  apiFetch?: (path: string, init?: RequestInit) => unknown;
  getToken?: () => string | null | undefined;
}

const core = apiModule as unknown as ApiModuleShape;

/** Read the bearer token from `@/lib/api` when exported, else localStorage. */
export function getStoredToken(): string | null {
  try {
    if (typeof core.getToken === "function") {
      const token = core.getToken();
      if (typeof token === "string" && token) return token;
    }
  } catch {
    /* fall through to localStorage */
  }
  try {
    if (typeof window !== "undefined") {
      return window.localStorage.getItem(TOKEN_KEY);
    }
  } catch {
    /* storage unavailable (private mode, SSR) */
  }
  return null;
}

function buildUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE}${path.startsWith("/") ? "" : "/"}${path}`;
}

function authHeaders(init?: RequestInit): Headers {
  const headers = new Headers(init?.headers || {});
  const token = getStoredToken();
  if (token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
  const body = init?.body;
  if (body != null && !(body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return headers;
}

/** Standard fetch with API base URL + bearer token. Used for binary downloads. */
export async function fetchWithAuth(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(buildUrl(path), { ...init, headers: authHeaders(init) });
}

/** Raw fetch for JSON endpoints: shared `apiFetch` first, standard fetch last. */
async function rawFetch(path: string, init?: RequestInit): Promise<Response> {
  if (typeof core.apiFetch === "function") {
    const result = await core.apiFetch(path, init);
    if (result && typeof result === "object") {
      const maybe = result as Partial<Response>;
      if (typeof maybe.ok === "boolean" && typeof maybe.text === "function") {
        return result as Response;
      }
      // Helper returned parsed data: wrap it so callers see a uniform Response.
      return new Response(result === undefined ? null : JSON.stringify(result), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (result === undefined || result === null) {
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  return fetchWithAuth(path, init);
}

async function readBody(res: Response): Promise<unknown> {
  if (res.status === 204 || res.status === 205) return null;
  let text = "";
  try {
    text = await res.text();
  } catch {
    return null;
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof Error) {
    const status = (err as { status?: unknown }).status;
    return new ApiError(err.message || "Request failed", typeof status === "number" ? status : 0);
  }
  return new ApiError(typeof err === "string" && err ? err : "Request failed", 0);
}

/** Pull a human-readable message out of an error payload. */
export function extractErrorMessage(data: unknown, fallback: string): string {
  if (typeof data === "string" && data.trim() && data.length < 500) return data.trim();
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    const detail = obj.detail ?? obj.message ?? obj.error;
    if (typeof detail === "string" && detail.trim()) return detail.trim();
    if (Array.isArray(detail)) {
      const parts = detail
        .map((entry) => {
          if (typeof entry === "string") return entry;
          if (entry && typeof entry === "object") {
            const record = entry as Record<string, unknown>;
            const msg = record.msg ?? record.message;
            const loc = record.loc;
            const where = Array.isArray(loc) ? loc.filter((p) => p !== "body").join(".") : "";
            if (typeof msg === "string") return where ? `${where}: ${msg}` : msg;
          }
          return null;
        })
        .filter((x): x is string => Boolean(x));
      if (parts.length) return parts.join("; ");
    }
  }
  return fallback;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  const headers: Record<string, string> = {};
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
  }
  const hasContentType = Object.keys(headers).some((key) => key.toLowerCase() === "content-type");
  if (typeof init?.body === "string" && !hasContentType) {
    headers["Content-Type"] = "application/json";
  }
  const preparedInit = init ? { ...init, headers } : undefined;
  try {
    res = await rawFetch(path, preparedInit);
  } catch (err) {
    throw toApiError(err);
  }
  const data = await readBody(res);
  if (!res.ok) {
    throw new ApiError(
      extractErrorMessage(data, `Request failed (HTTP ${res.status})`),
      res.status,
    );
  }
  return data as T;
}

/* -------------------------------------------------------------------------- */
/* Normalizers                                                                 */
/* -------------------------------------------------------------------------- */

/** Accept plain arrays or `{ items }` / `{ files }` / `{ data }` collections. */
export function normalizeItems<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    for (const key of ["items", "files", "data", "results"]) {
      if (Array.isArray(obj[key])) return obj[key] as T[];
    }
  }
  return [];
}

function readConfigSource(record: IntegrationRecord | null | undefined): Record<string, unknown> {
  if (!record) return {};
  const out: Record<string, unknown> = {};
  const fields = record.fields;
  if (Array.isArray(fields)) {
    for (const field of fields) {
      if (!field || typeof field !== "object") continue;
      const name = typeof field.name === "string" ? field.name : typeof field.key === "string" ? field.key : null;
      if (name && field.value !== undefined) out[name] = field.value;
    }
  } else if (fields && typeof fields === "object") {
    Object.assign(out, fields);
  }
  // Top-level non-secret keys win only when not already present in `fields`.
  for (const [key, value] of Object.entries(record)) {
    if (key === "fields" || key === "message" || key === "last_checked_at") continue;
    if (!(key in out)) out[key] = value;
  }
  return out;
}

/** Read a non-secret config value from an integration record (either shape). */
export function getConfigValue(
  record: IntegrationRecord | null | undefined,
  key: string,
): string | number | boolean | null | undefined {
  const source = readConfigSource(record);
  const value = source[key];
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  return undefined;
}

export function getConfigString(record: IntegrationRecord | null | undefined, key: string): string {
  const value = getConfigValue(record, key);
  if (value === null || value === undefined) return "";
  return String(value);
}

/**
 * Whether a write-only secret field has a stored value. The API never returns
 * the secret itself, so this checks the various "configured" flag conventions.
 */
export function isSecretConfigured(
  record: IntegrationRecord | null | undefined,
  key: string,
): boolean {
  if (!record) return false;
  const fields = record.fields;
  if (Array.isArray(fields)) {
    const field = fields.find(
      (f) => f && typeof f === "object" && (f.name === key || f.key === key),
    );
    if (field && typeof field.configured === "boolean") return field.configured;
  } else if (fields && typeof fields === "object") {
    const map = fields as Record<string, unknown>;
    for (const flag of [`${key}_configured`, `has_${key}`, `${key}_set`]) {
      if (typeof map[flag] === "boolean") return map[flag] as boolean;
    }
  }
  for (const flag of [`${key}_configured`, `has_${key}`, `${key}_set`]) {
    if (typeof record[flag] === "boolean") return record[flag] as boolean;
  }
  return Boolean(record.configured);
}

export function normalizeTestResult(data: unknown): IntegrationTestResult {
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    const ok = typeof obj.ok === "boolean" ? obj.ok : Boolean(obj.success);
    const messageRaw = obj.message ?? obj.detail;
    const message =
      typeof messageRaw === "string" && messageRaw.trim()
        ? messageRaw.trim()
        : ok
          ? "Connection succeeded."
          : "Connection failed.";
    return { ok, message, details: obj.details };
  }
  return {
    ok: false,
    message: typeof data === "string" && data ? data : "Unexpected response from test endpoint.",
  };
}

/* -------------------------------------------------------------------------- */
/* Formatting helpers                                                          */
/* -------------------------------------------------------------------------- */

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

export function formatWhen(value: string | null | undefined): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString();
}

export function fileDisplayName(file: ArtifactFile): string {
  const candidates = [file.name, file.filename, file.key, file.id];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return "unnamed";
}

/* -------------------------------------------------------------------------- */
/* API surface                                                                 */
/* -------------------------------------------------------------------------- */

export interface SaveOptions {
  /** Secret field names the user explicitly asked to clear. */
  clearSecrets?: string[];
}

export const integrationsApi = {
  /** `GET /api/mc/integrations` */
  async list(): Promise<IntegrationRecord[]> {
    const data = await requestJson<unknown>("/api/mc/integrations");
    return normalizeItems<IntegrationRecord>(data);
  },

  /** `GET /api/mc/integrations/{type}` */
  async get(type: IntegrationType | string): Promise<IntegrationRecord> {
    return requestJson<IntegrationRecord>(`/api/mc/integrations/${encodeURIComponent(type)}`);
  },

  /**
   * `PATCH /api/mc/integrations/{type}`
   * Body is a flat map of config fields. Secret values are only included when
   * the user typed a replacement; empty secrets are omitted so existing values
   * are kept. `clear_secret` lists secret field names to erase.
   */
  async update(
    type: IntegrationType | string,
    body: Record<string, unknown>,
    options?: SaveOptions,
  ): Promise<IntegrationRecord | null> {
    const payload: Record<string, unknown> = { ...body };
    const clears = (options?.clearSecrets || []).filter((name) => typeof name === "string" && name);
    if (clears.length) payload.clear_secret = clears;
    return requestJson<IntegrationRecord | null>(
      `/api/mc/integrations/${encodeURIComponent(type)}`,
      { method: "PATCH", body: JSON.stringify(payload) },
    );
  },

  /** `POST /api/mc/integrations/{type}/test` */
  async test(type: IntegrationType | string): Promise<IntegrationTestResult> {
    const data = await requestJson<unknown>(
      `/api/mc/integrations/${encodeURIComponent(type)}/test`,
      { method: "POST" },
    );
    return normalizeTestResult(data);
  },
};

export const filesApi = {
  /** `GET /api/mc/files` */
  async list(): Promise<ArtifactFile[]> {
    const data = await requestJson<unknown>("/api/mc/files");
    return normalizeItems<ArtifactFile>(data);
  },

  /** `POST /api/mc/files` (multipart: `file`, optional `prefix`) */
  async upload(file: File, prefix?: string): Promise<ArtifactFile | null> {
    const form = new FormData();
    form.append("file", file, file.name);
    const trimmed = (prefix || "").trim();
    if (trimmed) form.append("prefix", trimmed);
    const query = trimmed ? `?prefix=${encodeURIComponent(trimmed)}` : "";
    return requestJson<ArtifactFile | null>(`/api/mc/files${query}`, {
      method: "POST",
      body: form,
    });
  },

  /** `GET /api/mc/files/{id}/download` — returns the raw blob. */
  async download(id: string): Promise<Blob> {
    let res: Response;
    try {
      res = await fetchWithAuth(`/api/mc/files/${encodeURIComponent(id)}/download`);
    } catch (err) {
      throw toApiError(err);
    }
    if (!res.ok) {
      const data = await readBody(res);
      throw new ApiError(
        extractErrorMessage(data, `Download failed (HTTP ${res.status})`),
        res.status,
      );
    }
    return res.blob();
  },

  /** `DELETE /api/mc/files/{id}` */
  async remove(id: string): Promise<void> {
    await requestJson<unknown>(`/api/mc/files/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
};

export const hostingApi = {
  /** `GET /api/mc/hosting/products` */
  async products(type?: "hosting" | "agentic_hosting"): Promise<HostingProduct[]> {
    const query = type ? `?type=${encodeURIComponent(type)}` : "";
    const data = await requestJson<unknown>(`/api/mc/hosting/products${query}`);
    return normalizeItems<HostingProduct>(data);
  },

  /** `GET /api/mc/hosting/instances` */
  async instances(type?: "hosting" | "agentic_hosting"): Promise<HostingInstance[]> {
    const query = type ? `?type=${encodeURIComponent(type)}` : "";
    const data = await requestJson<unknown>(`/api/mc/hosting/instances${query}`);
    return normalizeItems<HostingInstance>(data);
  },

  /** `POST /api/mc/hosting/instances` */
  async createInstance(
    input: CreateInstanceInput,
    type?: "hosting" | "agentic_hosting",
  ): Promise<HostingInstance | null> {
    const query = type ? `?type=${encodeURIComponent(type)}` : "";
    return requestJson<HostingInstance | null>(`/api/mc/hosting/instances${query}`, {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  /** `DELETE /api/mc/hosting/instances/{id}` */
  async deleteInstance(id: string, type?: "hosting" | "agentic_hosting"): Promise<void> {
    const query = type ? `?type=${encodeURIComponent(type)}` : "";
    await requestJson<unknown>(`/api/mc/hosting/instances/${encodeURIComponent(id)}${query}`, {
      method: "DELETE",
    });
  },
};
