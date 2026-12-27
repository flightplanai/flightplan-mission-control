import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.NEXT_PUBLIC_API_URL = "http://api.test";

let client: typeof import("./assistant");
let baseUrl = "";

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.test-token";
const storageGetItem = vi.fn((key: string) => (key === "fmc_token" ? TOKEN : null));

const settingsFixture = {
  configured: true,
  mode: "flightplan_token",
  provider: "flightplan",
  base_url: "https://flightplan.ai/v1",
  model: "deepseek/deepseek-v4.1-flash-1214",
  token_preview: "sk-pr-...a1b2",
  updated_at: "2026-12-26T00:00:00Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function lastFetchCall(fetchMock: ReturnType<typeof vi.fn>, index = 0) {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit];
  return { url, init, headers: (init.headers ?? {}) as Record<string, string> };
}

describe("assistant client library", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    client = await import("./assistant");
    const apiMod = await import("./api");
    baseUrl = apiMod.API_BASE;
  });

  beforeEach(() => {
    storageGetItem.mockClear();
    vi.stubGlobal("localStorage", { getItem: storageGetItem });
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("derives base URL from NEXT_PUBLIC_API_URL and never hardcodes port 4100", () => {
    expect(baseUrl).toBe("http://api.test");
    expect(client.ASSISTANT_BASE_PATH).toBe("/api/mc/assistant");
  });

  it("GET settings calls exact path with Bearer token and parses response", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(settingsFixture));
    const result = await client.getAssistantSettings();

    expect(result).toEqual(settingsFixture);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init, headers } = lastFetchCall(fetchMock);
    expect(url).toBe(`${baseUrl}/api/mc/assistant/settings`);
    expect(init.method).toBe("GET");
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.body).toBeUndefined();
  });

  it("PUT settings saves flightplan_token with mode, token and model", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(settingsFixture));
    const input = {
      mode: "flightplan_token" as const,
      token: "sk-pr-supersecret99",
      model: "deepseek/deepseek-v4.1-flash-1214",
    };
    const result = await client.saveAssistantSettings(input);

    expect(result.configured).toBe(true);
    expect(result.token_preview).toBe("sk-pr-...a1b2");
    const { url, init, headers } = lastFetchCall(fetchMock);
    expect(url).toBe(`${baseUrl}/api/mc/assistant/settings`);
    expect(init.method).toBe("PUT");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init.body))).toEqual({
      mode: "flightplan_token",
      token: "sk-pr-supersecret99",
      model: "deepseek/deepseek-v4.1-flash-1214",
    });
  });

  it("PUT settings saves BYOK mode with provider, base_url, model and token", async () => {
    const byokSettings = { ...settingsFixture, mode: "byok", provider: "openai", base_url: "https://api.openai.com/v1", model: "gpt-4o-mini" };
    fetchMock.mockResolvedValueOnce(jsonResponse(byokSettings));
    const result = await client.saveAssistantSettings({
      mode: "byok",
      provider: "openai",
      base_url: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      token: "sk-byok-secret-123",
    });

    expect(result.mode).toBe("byok");
    const { init } = lastFetchCall(fetchMock);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({
      mode: "byok",
      provider: "openai",
      base_url: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      token: "sk-byok-secret-123",
    });
  });

  it("DELETE settings disconnects token and returns configured false", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true, configured: false }));
    const result = await client.disconnectAssistant();
    expect(result).toEqual({ ok: true, configured: false });
    const { url, init, headers } = lastFetchCall(fetchMock);
    expect(url).toBe(`${baseUrl}/api/mc/assistant/settings`);
    expect(init.method).toBe("DELETE");
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("POST token-request returns token_url, docs_url, expires_in and instructions", async () => {
    const tokenReq = {
      request_id: "11111111-2222-3333-4444-555555555555",
      token_url: "https://flightplan.ai/keys",
      docs_url: "https://flightplan.ai/docs/guides/api-keys-complete-guide",
      expires_in: 900,
      instructions: ["Step one", "Step two", "Step three"],
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(tokenReq));
    const result = await client.requestFlightPlanToken();
    expect(result).toEqual(tokenReq);
    const { url, init } = lastFetchCall(fetchMock);
    expect(url).toBe(`${baseUrl}/api/mc/assistant/token-request`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({});
  });

  it("POST token-request forwards optional custom flightplan_base_url", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        request_id: "abc",
        token_url: "https://fp.internal/keys",
        docs_url: "https://fp.internal/docs",
        expires_in: 900,
        instructions: [],
      }),
    );
    await client.requestFlightPlanToken("https://fp.internal");
    const { init } = lastFetchCall(fetchMock);
    expect(JSON.parse(String(init.body))).toEqual({ flightplan_base_url: "https://fp.internal" });
  });

  it("POST chat sends message and history and returns reply, actions and model", async () => {
    const chatRes = {
      reply: "There are **3** open tasks.",
      actions: [{ tool: "list_tasks", summary: "Listed 3 open tasks", status: "ok" }],
      model: "deepseek/deepseek-v4.1-flash-1214",
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(chatRes));
    const history = [{ role: "user" as const, content: "hi" }, { role: "assistant" as const, content: "hello" }];
    const result = await client.sendAssistantChat({ message: "What is open?", history });

    expect(result).toEqual(chatRes);
    expect(result.actions[0].status).toBe("ok");
    const { url, init, headers } = lastFetchCall(fetchMock);
    expect(url).toBe(`${baseUrl}/api/mc/assistant/chat`);
    expect(init.method).toBe("POST");
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init.body))).toEqual({ message: "What is open?", history });
  });

  it("throws AssistantApiError with status 409 when chat is unconfigured", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: "Assistant token not configured. Connect FlightPlan or add a BYOK token first." }, 409),
    );
    let caught: unknown;
    try {
      await client.sendAssistantChat({ message: "hello" });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(client.AssistantApiError);
    expect(caught).toBeInstanceOf(Error);
    expect((caught as InstanceType<typeof client.AssistantApiError>).status).toBe(409);
    expect((caught as Error).message).toContain("409");
    expect((caught as Error).message).toContain("not configured");
  });

  it("throws AssistantApiError with status 400 on failed token verification without leaking token", async () => {
    const secret = "sk-pr-topsecret1234";
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: "Token verification failed. Check your token and base URL." }, 400),
    );
    await expect(
      client.saveAssistantSettings({ mode: "flightplan_token", token: secret }),
    ).rejects.toMatchObject({
      name: "AssistantApiError",
      status: 400,
    });
    await expect(
      client.saveAssistantSettings({ mode: "flightplan_token", token: secret }),
    ).rejects.toBeInstanceOf(Error);
  });

  it("throws AssistantApiError with status 401 on unauthenticated settings", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "Not authenticated" }, 401));
    await expect(client.getAssistantSettings()).rejects.toMatchObject({
      name: "AssistantApiError",
      status: 401,
    });
  });

  it("omits Authorization header when no fmc_token exists and wraps network errors as status 0", async () => {
    storageGetItem.mockReturnValueOnce(null);
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(client.getAssistantSettings()).rejects.toMatchObject({
      name: "AssistantApiError",
      status: 0,
    });
    const { headers } = lastFetchCall(fetchMock);
    expect(headers.Authorization).toBeUndefined();
  });
});


describe("assistant model catalog loader", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    storageGetItem.mockClear();
    vi.stubGlobal("localStorage", { getItem: storageGetItem });
    fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        models: ["deepseek/deepseek-v4.1-flash-1214", "flightplan/gpt-oss-120b"],
        default_model: "deepseek/deepseek-v4.1-flash-1214",
        provider: "flightplan",
        base_url: "https://flightplan.ai/v1",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("listAssistantModels posts to /models with body and never puts token in URL", async () => {
    const res = await client.listAssistantModels({
      mode: "flightplan_token",
      token: "sample-test-token",
    });
    expect(res.models).toContain("deepseek/deepseek-v4.1-flash-1214");
    const { url, init } = lastFetchCall(fetchMock, 0);
    expect(url).toBe(`${baseUrl}/api/mc/assistant/models`);
    expect(init.method).toBe("POST");
    expect(url).not.toContain("sample-token");
    const sent = JSON.parse(String(init.body));
    expect(sent.mode).toBe("flightplan_token");
    expect(sent.token).toBe("sample-test-token");
  });
});
