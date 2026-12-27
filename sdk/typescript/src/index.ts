/** FlightPlan Mission Control TypeScript SDK (zero runtime dependencies). */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface FMCClientOptions {
  fetchImpl?: FetchLike;
}

export interface FMCConnectOptions extends FMCClientOptions {
  framework?: string;
  name?: string;
}

export interface ConnectResponse {
  token: string;
  agent_id: string;
  name: string;
  scopes: string[];
  project_ids: string[];
  framework: string;
  urls: Record<string, string>;
}

export class FMCApiError extends Error {
  readonly statusCode: number;
  readonly detail: string;

  constructor(statusCode: number, detail: string) {
    super(`Mission Control API error ${statusCode}: ${detail}`);
    this.name = "FMCApiError";
    this.statusCode = statusCode;
    this.detail = detail;
  }
}

export class FMCClient {
  serverUrl: string;
  token: string | null;
  fetchImpl: FetchLike;

  constructor(serverUrl: string, token: string | null = null, options: FMCClientOptions = {}) {
    this.serverUrl = serverUrl.replace(/\/+$/, "");
    this.token = token;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  async request<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<T> {
    const url =
      path.startsWith("http://") || path.startsWith("https://")
        ? path
        : `${this.serverUrl}/${path.replace(/^\/+/, "")}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.token) headers["Authorization"] = `Bearer ${this.token}`;

    const response = await this.fetchImpl(url, {
      method: method.toUpperCase(),
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed: unknown = {};
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { detail: text };
      }
    }
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      if (parsed && typeof parsed === "object" && "detail" in parsed) {
        const raw = (parsed as { detail: unknown }).detail;
        detail = typeof raw === "string" ? raw : JSON.stringify(raw);
      }
      throw new FMCApiError(response.status, detail);
    }
    return parsed as T;
  }

  static async connect(
    serverUrl: string,
    code: string,
    options: FMCConnectOptions = {},
  ): Promise<ConnectResponse> {
    const client = new FMCClient(serverUrl, null, options);
    const body: Record<string, unknown> = { code, framework: options.framework ?? "custom" };
    if (options.name !== undefined) body.name = options.name;
    return client.request<ConnectResponse>("POST", "/api/mc/connect", body);
  }
}

export class FMCAdapter {
  client: FMCClient;
  agentId: string;
  name: string;
  projectIds: string[];
  framework: string;
  urls: Record<string, string>;

  constructor(
    client: FMCClient,
    agentId: string,
    name = "",
    projectIds: string[] = [],
    framework = "custom",
    urls: Record<string, string> = {},
  ) {
    this.client = client;
    this.agentId = agentId;
    this.name = name;
    this.projectIds = [...projectIds];
    this.framework = framework;
    this.urls = {
      heartbeat: "/api/mc/agents/{agent_id}/heartbeat",
      claim_next: "/api/mc/tasks/claim-next",
      tasks: "/api/mc/tasks",
      mcp: "/api/mc/mcp",
      ...urls,
    };
  }

  static async connect(
    serverUrl: string,
    code: string,
    options: FMCConnectOptions = {},
  ): Promise<FMCAdapter> {
    const data = await FMCClient.connect(serverUrl, code, options);
    const client = new FMCClient(serverUrl, data.token, { fetchImpl: options.fetchImpl });
    return new FMCAdapter(
      client,
      data.agent_id,
      data.name,
      data.project_ids,
      data.framework,
      data.urls,
    );
  }

  heartbeatPath(): string {
    const template = this.urls.heartbeat || "/api/mc/agents/{agent_id}/heartbeat";
    return template.replace("{agent_id}", this.agentId);
  }

  async heartbeat(): Promise<Record<string, unknown>> {
    return this.client.request("POST", this.heartbeatPath());
  }

  async claimNextTask(projectId?: string | null): Promise<Record<string, unknown> | null> {
    const body = projectId != null ? { project_id: projectId } : {};
    try {
      return await this.client.request("POST", this.urls.claim_next || "/api/mc/tasks/claim-next", body);
    } catch (err) {
      if (err instanceof FMCApiError && err.statusCode === 404) return null;
      throw err;
    }
  }

  async reportResult(
    taskId: string,
    result: string,
    status = "done",
  ): Promise<Record<string, unknown>> {
    const base = (this.urls.tasks || "/api/mc/tasks").replace(/\/+$/, "");
    return this.client.request("PATCH", `${base}/${taskId}`, { status, result });
  }

  async reportProgress(taskId: string, message: string): Promise<Record<string, unknown>> {
    const base = (this.urls.tasks || "/api/mc/tasks").replace(/\/+$/, "");
    return this.client.request("POST", `${base}/${taskId}/messages`, { body: message });
  }

  async createTask(
    title: string,
    description = "",
    projectId?: string | null,
    priority = "normal",
  ): Promise<Record<string, unknown>> {
    const body: Record<string, unknown> = { title, description, priority };
    const resolved = projectId ?? this.projectIds[0];
    if (resolved) body.project_id = resolved;
    return this.client.request("POST", this.urls.tasks || "/api/mc/tasks", body);
  }
}

export {
  createLangGraphNode,
  createCrewAICallback,
  AutoGenBridge,
  OpenClawBridge,
} from "./adapters.ts";
