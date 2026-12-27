/**
 * Mission Control API client.
 *
 * - Base URL: NEXT_PUBLIC_API_URL, default http://localhost:4100.
 * - Bearer token persisted in localStorage under `fmc_token`.
 * - All /api/mc/* calls carry `Authorization: Bearer <token>`.
 * - 401 responses clear the session and notify/redirect to `/login`.
 */
import type {
  Agent,
  AgentInput,
  AgentToken,
  AgentTokenCreated,
  AgentTokenInput,
  ApiErrorBody,
  Approval,
  ApprovalDecision,
  ApprovalInput,
  AuditEvent,
  AuthResponse,
  Directive,
  DirectiveInput,
  AuthStatus,
  JsonRpcRequest,
  JsonRpcResponse,
  ListResponse,
  ListResult,
  LoginInput,
  McpInfo,
  Message,
  MessageInput,
  NotificationItem,
  Overview,
  Project,
  ProjectInput,
  SearchResults,
  Settings,
  SettingsInput,
  SetupInput,
  Task,
  TaskInput,
  UsageSummary,
  User,
  WorkspaceExport,
} from "./types";

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4100").replace(
  /\/+$/,
  "",
);
/** Alias kept for callers that prefer an explicit API_URL name. */
export const API_URL = API_BASE;
export const getApiBase = (): string => API_BASE;
export const TOKEN_STORAGE_KEY = "fmc_token";
export const UNAUTHORIZED_EVENT = "fmc:unauthorized";

export class ApiError extends Error {
  status: number;
  detail: string;
  body: unknown;

  constructor(status: number, detail: string, body?: unknown) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.body = body;
  }
}

/* -------------------------------------------------------------------------- */
/* Token storage                                                              */
/* -------------------------------------------------------------------------- */

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Storage can be unavailable in private modes; callers still hold state in memory.
  }
}

export function clearToken(): void {
  setToken(null);
}

/* -------------------------------------------------------------------------- */
/* Request plumbing                                                           */
/* -------------------------------------------------------------------------- */

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  /** Attach bearer token. Defaults to true. */
  auth?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Skip automatic 401 redirect (caller handles it). */
  noRedirectOn401?: boolean;
  /** Allow the browser to finish this request across page navigation. */
  keepalive?: boolean;
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
}

export function extractDetail(body: unknown, status: number): string {
  const fallback = status ? `Request failed with status ${status}` : "Request failed";
  if (!body) return fallback;
  if (typeof body === "string") {
    const trimmed = body.trim();
    return trimmed && trimmed.length < 400 ? trimmed : fallback;
  }
  if (typeof body === "object") {
    const detail = (body as ApiErrorBody).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (Array.isArray(detail)) {
      const parts = detail
        .map((item) => {
          if (typeof item === "string") return item;
          if (item && typeof item === "object") {
            const loc = Array.isArray(item.loc) ? item.loc.filter((p) => p !== "body").join(".") : "";
            const msg = item.msg ?? "Invalid value";
            return loc ? `${loc}: ${msg}` : msg;
          }
          return "";
        })
        .filter(Boolean);
      if (parts.length) return parts.join("; ");
    } else if (detail && typeof detail === "object") {
      const obj = detail as { message?: unknown; error?: unknown };
      if (typeof obj.message === "string") return obj.message;
      if (typeof obj.error === "string") return obj.error;
    }
    const message = (body as { message?: unknown; error?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
    const error = (body as { error?: unknown }).error;
    if (typeof error === "string" && error.trim()) return error;
  }
  return fallback;
}

function handleUnauthorized(noRedirect: boolean | undefined): void {
  clearToken();
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
  if (noRedirect) return;
  const path = window.location.pathname;
  if (path === "/login" || path === "/setup") return;
  const next = `${path}${window.location.search}`;
  const suffix = next && next !== "/" ? `?next=${encodeURIComponent(next)}` : "";
  window.location.replace(`/login${suffix}`);
}

/**
 * Low-level fetch wrapper. Throws ApiError for non-2xx responses and returns
 * parsed JSON (or undefined for 204). Network failures surface as ApiError
 * with status 0 and an actionable message.
 */
export async function apiFetch<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, auth = true, signal, headers = {}, noRedirectOn401, keepalive } = options;

  const requestHeaders: Record<string, string> = { Accept: "application/json", ...headers };
  let payload: BodyInit | undefined;

  if (body !== undefined) {
    if (typeof body === "string" || body instanceof FormData || body instanceof URLSearchParams) {
      payload = body;
    } else {
      requestHeaders["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
  }

  const token = auth ? getToken() : null;
  if (token) requestHeaders.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method,
      headers: requestHeaders,
      body: payload,
      signal,
      cache: "no-store",
      keepalive,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(
      0,
      `Cannot reach the Mission Control API at ${API_BASE}. Check that the API is running and NEXT_PUBLIC_API_URL is correct.`,
    );
  }

  if (response.status === 401) {
    if (auth) handleUnauthorized(noRedirectOn401);
    const text = await safeText(response);
    throw new ApiError(401, extractDetail(text, 401) || "Not authenticated", text);
  }

  if (!response.ok) {
    const text = await safeText(response);
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // Keep plain text body.
    }
    throw new ApiError(response.status, extractDetail(parsed, response.status), parsed);
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

/** Generic JSON helper for callers that prefer `request(method, path, body)`. */
export function request<T = unknown>(
  method: RequestOptions["method"],
  path: string,
  body?: unknown,
  options: Omit<RequestOptions, "method" | "body"> = {},
): Promise<T> {
  return apiFetch<T>(path, { ...options, method, body });
}

export const apiGet = <T = unknown>(path: string, options: Omit<RequestOptions, "method"> = {}) =>
  apiFetch<T>(path, { ...options, method: "GET" });

export const apiPost = <T = unknown>(
  path: string,
  body?: unknown,
  options: Omit<RequestOptions, "method" | "body"> = {},
) => apiFetch<T>(path, { ...options, method: "POST", body });

export const apiPatch = <T = unknown>(
  path: string,
  body?: unknown,
  options: Omit<RequestOptions, "method" | "body"> = {},
) => apiFetch<T>(path, { ...options, method: "PATCH", body });

export const apiDelete = <T = void>(path: string, options: Omit<RequestOptions, "method"> = {}) =>
  apiFetch<T>(path, { ...options, method: "DELETE" });

/* -------------------------------------------------------------------------- */
/* List helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Accepts either a bare array or `{ items, total }` and normalizes it. */
export function unwrapList<T>(data: ListResponse<T> | { items?: T[]; total?: number } | null | undefined): ListResult<T> {
  if (!data) return { items: [], total: 0 };
  if (Array.isArray(data)) return { items: data, total: data.length };
  const items = Array.isArray(data.items) ? data.items : [];
  const total = typeof data.total === "number" ? data.total : items.length;
  return { items, total };
}

/** Convenience alias returning just the rows. */
export function asItems<T>(data: ListResponse<T> | { items?: T[]; total?: number } | null | undefined): T[] {
  return unwrapList(data).items;
}

export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

/* -------------------------------------------------------------------------- */
/* Endpoint wrappers                                                          */
/* -------------------------------------------------------------------------- */

export const api = {
  raw: apiFetch,
  request,

  health: () =>
    apiFetch<{ status?: string }>("/api/health", { auth: false, noRedirectOn401: true }),

  auth: {
    status: () => apiFetch<AuthStatus>("/api/auth/status", { auth: false, noRedirectOn401: true }),
    setup: (input: SetupInput) =>
      apiFetch<AuthResponse>("/api/auth/setup", { method: "POST", body: input, auth: false }),
    login: (input: LoginInput) =>
      apiFetch<AuthResponse>("/api/auth/login", { method: "POST", body: input, auth: false }),
    me: (options: { noRedirectOn401?: boolean; signal?: AbortSignal } = {}) =>
      apiFetch<{ user: User }>("/api/auth/me", options),
    logout: () =>
      apiFetch<{ ok: boolean }>("/api/auth/logout", {
        method: "POST",
        noRedirectOn401: true,
        keepalive: true,
      }),
    users: {
      list: () => apiFetch<{ items: User[]; total: number }>("/api/auth/users"),
      create: (input: { email: string; password: string; name?: string; role: "admin" | "member" }) =>
        apiFetch<User>("/api/auth/users", { method: "POST", body: input }),
    },
  },

  overview: () => apiFetch<Overview>("/api/mc/overview"),

  projects: {
    list: async () => unwrapList<Project>(await apiFetch<ListResponse<Project>>("/api/mc/projects")),
    create: (input: ProjectInput) =>
      apiFetch<Project>("/api/mc/projects", { method: "POST", body: input }),
    get: (id: string) => apiFetch<Project>(`/api/mc/projects/${encodeURIComponent(id)}`),
    update: (id: string, input: Partial<ProjectInput>) =>
      apiFetch<Project>(`/api/mc/projects/${encodeURIComponent(id)}`, { method: "PATCH", body: input }),
    remove: (id: string) =>
      apiFetch<void>(`/api/mc/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),
  },

  agents: {
    list: async () => unwrapList<Agent>(await apiFetch<ListResponse<Agent>>("/api/mc/agents")),
    create: (input: AgentInput) => apiFetch<Agent>("/api/mc/agents", { method: "POST", body: input }),
    get: (id: string) => apiFetch<Agent>(`/api/mc/agents/${encodeURIComponent(id)}`),
    update: (id: string, input: Partial<AgentInput>) =>
      apiFetch<Agent>(`/api/mc/agents/${encodeURIComponent(id)}`, { method: "PATCH", body: input }),
    remove: (id: string) =>
      apiFetch<void>(`/api/mc/agents/${encodeURIComponent(id)}`, { method: "DELETE" }),
    tokens: {
      list: async (agentId: string) =>
        unwrapList<AgentToken>(
          await apiFetch<ListResponse<AgentToken>>(
            `/api/mc/agents/${encodeURIComponent(agentId)}/tokens`,
          ),
        ),
      create: (agentId: string, input: AgentTokenInput = {}) =>
        apiFetch<AgentTokenCreated>(`/api/mc/agents/${encodeURIComponent(agentId)}/tokens`, {
          method: "POST",
          body: input,
        }),
      rotate: (agentId: string, tokenId: string) =>
        apiFetch<AgentTokenCreated>(
          `/api/mc/agents/${encodeURIComponent(agentId)}/tokens/${encodeURIComponent(tokenId)}/rotate`,
          { method: "POST" },
        ),
      revoke: (agentId: string, tokenId: string) =>
        apiFetch<void>(
          `/api/mc/agents/${encodeURIComponent(agentId)}/tokens/${encodeURIComponent(tokenId)}`,
          { method: "DELETE" },
        ),
    },
  },

  tasks: {
    list: async (params: { project_id?: string; limit?: number; offset?: number } = {}) =>
      unwrapList<Task>(await apiFetch<ListResponse<Task>>(`/api/mc/tasks${qs(params)}`)),
    create: (input: TaskInput) => apiFetch<Task>("/api/mc/tasks", { method: "POST", body: input }),
    get: (id: string) => apiFetch<Task>(`/api/mc/tasks/${encodeURIComponent(id)}`),
    update: (id: string, input: Partial<TaskInput> & { status?: string; result?: string | null }) =>
      apiFetch<Task>(`/api/mc/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body: input }),
    remove: (id: string) =>
      apiFetch<void>(`/api/mc/tasks/${encodeURIComponent(id)}`, { method: "DELETE" }),
    messages: {
      list: async (taskId: string) =>
        unwrapList<Message>(
          await apiFetch<ListResponse<Message>>(`/api/mc/tasks/${encodeURIComponent(taskId)}/messages`),
        ),
      create: (taskId: string, body: string) =>
        apiFetch<Message>(`/api/mc/tasks/${encodeURIComponent(taskId)}/messages`, {
          method: "POST",
          body: { body },
        }),
    },
  },

  messages: {
    list: async (params: { project_id?: string; agent_id?: string; task_id?: string; after?: string; limit?: number } = {}) =>
      unwrapList<Message>(await apiFetch<ListResponse<Message>>(`/api/mc/messages${qs(params)}`)),
    create: (input: MessageInput) =>
      apiFetch<Message>("/api/mc/messages", { method: "POST", body: input }),
    directThread: async (agentId: string, limit = 200) =>
      unwrapList<Message>(await apiFetch<ListResponse<Message>>(`/api/mc/messages${qs({ agent_id: agentId, limit })}`)),
  },

  directives: {
    list: async (params: { agent_id?: string; status?: string } = {}) =>
      unwrapList<Directive>(await apiFetch<ListResponse<Directive>>(`/api/mc/directives${qs(params)}`)),
    create: (input: DirectiveInput) =>
      apiFetch<Directive>("/api/mc/directives", { method: "POST", body: input }),
  },

  approvals: {
    list: async () =>
      unwrapList<Approval>(await apiFetch<ListResponse<Approval>>("/api/mc/approvals")),
    create: (input: ApprovalInput) =>
      apiFetch<Approval>("/api/mc/approvals", { method: "POST", body: input }),
    get: (id: string) => apiFetch<Approval>(`/api/mc/approvals/${encodeURIComponent(id)}`),
    decide: (id: string, input: ApprovalDecision) =>
      apiFetch<Approval>(`/api/mc/approvals/${encodeURIComponent(id)}/decide`, {
        method: "POST",
        body: input,
      }),
  },

  audit: {
    list: async (params: { limit?: number; offset?: number; action?: string; actor?: string } = {}) => {
      const data = await apiFetch<ListResponse<AuditEvent>>(`/api/mc/audit${qs(params)}`);
      return unwrapList<AuditEvent>(data);
    },
  },

  notifications: {
    list: async () => {
      const data = await apiFetch<ListResponse<NotificationItem>>("/api/mc/notifications");
      return unwrapList<NotificationItem>(data);
    },
  },

  search: {
    query: (q: string, limit = 12) =>
      apiFetch<SearchResults>(`/api/mc/search${qs({ q, limit })}`),
  },

  workspace: {
    export: () => apiFetch<WorkspaceExport>("/api/mc/export"),
  },

  usage: {
    summary: () => apiFetch<UsageSummary>("/api/mc/usage/summary"),
  },

  settings: {
    get: () => apiFetch<Settings>("/api/mc/settings"),
    update: (input: SettingsInput) =>
      apiFetch<Settings>("/api/mc/settings", { method: "PATCH", body: input }),
  },

  mcp: {
    info: () => apiFetch<McpInfo>("/api/mc/mcp/info"),
    rpc: <T = unknown>(payload: JsonRpcRequest) =>
      apiFetch<JsonRpcResponse<T>>("/api/mc/mcp", { method: "POST", body: payload }),
  },
};

export default api;
