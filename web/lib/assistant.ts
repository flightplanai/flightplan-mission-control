/**
 * Client library for the self-hosted FlightPlan Assistant.
 *
 * Follows the pinned contract in `/api/mc/assistant`:
 * - Reuses API base URL (`NEXT_PUBLIC_API_URL` via `api.ts`) and `fmc_token` Bearer token.
 * - Never echoes or persists full token secrets beyond the write-only save request.
 * - Non-OK responses throw `AssistantApiError` with `.status` (e.g. 409 when unconfigured).
 */
import { TOKEN_STORAGE_KEY, apiUrl, extractDetail } from "./api";

export const ASSISTANT_BASE_PATH = "/api/mc/assistant";

export interface AssistantSettings {
  configured: boolean;
  mode: "flightplan_token" | "byok" | null;
  provider: string | null;
  base_url: string | null;
  model: string | null;
  token_preview: string | null;
  updated_at: string | null;
}

export interface TokenRequestResponse {
  request_id: string;
  token_url: string;
  docs_url: string;
  expires_in: number;
  instructions: string[];
}

export interface AssistantModelsResponse {
  models: string[];
  default_model: string;
  provider: string;
  base_url: string;
}

export interface AssistantModelsInput {
  mode: "flightplan_token" | "byok";
  token?: string;
  provider?: string;
  base_url?: string | null;
}

export interface AssistantToolAction {
  tool: string;
  summary: string;
  status: "ok" | "error";
}

export interface AssistantChatResponse {
  reply: string;
  actions: AssistantToolAction[];
  model: string;
}

export interface AssistantChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AssistantMessageInput {
  message: string;
  history?: AssistantChatMessage[];
  conversation_id?: string | null;
}

export type SaveAssistantSettingsInput =
  | {
      mode: "flightplan_token";
      token: string;
      provider?: string;
      base_url?: string | null;
      model?: string | null;
    }
  | {
      mode: "byok";
      token: string;
      provider?: string;
      base_url?: string | null;
      model?: string | null;
    };

export class AssistantApiError extends Error {
  status: number;
  detail: string;
  body: unknown;

  constructor(status: number, detail: string, body?: unknown) {
    const cleanDetail = detail && detail.trim() ? detail.trim() : `Request failed with status ${status}`;
    super(status > 0 ? `${cleanDetail} (HTTP ${status})` : cleanDetail);
    this.name = "AssistantApiError";
    this.status = status;
    this.detail = cleanDetail;
    this.body = body;
  }
}

function readBearerToken(): string | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage.getItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Fall through to global localStorage (e.g. non-browser runtimes).
  }
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      return localStorage.getItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Storage unavailable.
  }
  return null;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  try {
    if (typeof response.text === "function") {
      const text = await response.text();
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    }
    if (typeof response.json === "function") {
      return await response.json();
    }
  } catch {
    return null;
  }
  return null;
}

async function assistantRequest<T>(path: string, method: "GET" | "PUT" | "POST" | "DELETE", body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = readBearerToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let payload: string | undefined;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method,
      headers,
      body: payload,
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    throw new AssistantApiError(0, "Could not reach the local Mission Control server. Check your connection and try again.");
  }

  const parsed = await parseResponseBody(response);
  if (!response.ok) {
    throw new AssistantApiError(response.status, extractDetail(parsed, response.status), parsed);
  }
  return parsed as T;
}

export function getAssistantSettings(): Promise<AssistantSettings> {
  return assistantRequest<AssistantSettings>(`${ASSISTANT_BASE_PATH}/settings`, "GET");
}

export function saveAssistantSettings(input: {
  mode: "flightplan_token" | "byok";
  token: string;
  provider?: string;
  base_url?: string | null;
  model?: string | null;
}): Promise<AssistantSettings> {
  const body: Record<string, unknown> = { mode: input.mode, token: input.token };
  if (input.provider !== undefined) body.provider = input.provider;
  if (input.base_url !== undefined) body.base_url = input.base_url;
  if (input.model !== undefined) body.model = input.model;
  return assistantRequest<AssistantSettings>(`${ASSISTANT_BASE_PATH}/settings`, "PUT", body);
}

export function disconnectAssistant(): Promise<{ ok: boolean; configured: boolean }> {
  return assistantRequest<{ ok: boolean; configured: boolean }>(`${ASSISTANT_BASE_PATH}/settings`, "DELETE");
}

export function requestFlightPlanToken(flightplan_base_url?: string): Promise<TokenRequestResponse> {
  const body = flightplan_base_url ? { flightplan_base_url } : {};
  return assistantRequest<TokenRequestResponse>(`${ASSISTANT_BASE_PATH}/token-request`, "POST", body);
}

export function sendAssistantChat(input: AssistantMessageInput): Promise<AssistantChatResponse> {
  const body: Record<string, unknown> = { message: input.message };
  if (input.history !== undefined) body.history = input.history;
  if (input.conversation_id !== undefined) body.conversation_id = input.conversation_id;
  return assistantRequest<AssistantChatResponse>(`${ASSISTANT_BASE_PATH}/chat`, "POST", body);
}

export function listAssistantModels(input: AssistantModelsInput): Promise<AssistantModelsResponse> {
  const body: Record<string, unknown> = { mode: input.mode };
  if (input.token && input.token.trim()) body.token = input.token.trim();
  if (input.provider !== undefined && input.provider !== null) body.provider = input.provider;
  if (input.base_url !== undefined) body.base_url = input.base_url;
  return assistantRequest<AssistantModelsResponse>(`${ASSISTANT_BASE_PATH}/models`, "POST", body);
}
