import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_BASE,
  ApiError,
  api,
  apiFetch,
  apiUrl,
  asItems,
  extractDetail,
  qs,
  unwrapList,
} from "./api";
import { safeNextPath } from "./auth";

describe("list normalization", () => {
  it("accepts bare arrays", () => {
    const result = unwrapList([{ id: "1" }, { id: "2" }]);
    expect(result.items).toHaveLength(2);
    expect(result.total).toBe(2);
  });

  it("accepts { items, total } envelopes", () => {
    const result = unwrapList({ items: [{ id: "a" }], total: 41 });
    expect(result.items).toEqual([{ id: "a" }]);
    expect(result.total).toBe(41);
  });

  it("defaults total to the number of items and tolerates null", () => {
    expect(unwrapList({ items: [{ id: "a" }, { id: "b" }] }).total).toBe(2);
    expect(unwrapList({})).toEqual({ items: [], total: 0 });
    expect(unwrapList(null)).toEqual({ items: [], total: 0 });
    expect(unwrapList(undefined)).toEqual({ items: [], total: 0 });
  });

  it("asItems returns just the rows", () => {
    expect(asItems({ items: [1, 2], total: 9 })).toEqual([1, 2]);
    expect(asItems([3])).toEqual([3]);
  });
});

describe("query strings and URLs", () => {
  it("skips empty values", () => {
    expect(qs({ project_id: "p1", limit: 10, offset: 0, action: "", actor: undefined })).toBe(
      "?project_id=p1&limit=10&offset=0",
    );
    expect(qs({})).toBe("");
  });

  it("builds API URLs from the configured base", () => {
    expect(API_BASE.endsWith("/")).toBe(false);
    expect(apiUrl("/api/mc/projects")).toBe(`${API_BASE}/api/mc/projects`);
    expect(apiUrl("api/mc/projects")).toBe(`${API_BASE}/api/mc/projects`);
    expect(apiUrl("https://example.test/api")).toBe("https://example.test/api");
  });
});

describe("error detail extraction", () => {
  it("reads string details", () => {
    expect(extractDetail({ detail: "Not found" }, 404)).toBe("Not found");
    expect(extractDetail(JSON.stringify({ detail: "Nope" }), 400)).toBe('{"detail":"Nope"}');
  });

  it("reads validation error lists", () => {
    const detail = {
      detail: [
        { loc: ["body", "email"], msg: "field required" },
        { msg: "bad value" },
      ],
    };
    expect(extractDetail(detail, 422)).toBe("email: field required; bad value");
  });

  it("reads object details and falls back sensibly", () => {
    expect(extractDetail({ detail: { message: "Nested message" } }, 400)).toBe("Nested message");
    expect(extractDetail({ message: "Plain message" }, 500)).toBe("Plain message");
    expect(extractDetail(null, 500)).toBe("Request failed with status 500");
    expect(extractDetail("", 502)).toBe("Request failed with status 502");
  });
});

describe("apiFetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses JSON responses", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await apiFetch<{ ok: boolean }>("/api/health", { auth: false });
    expect(result).toEqual({ ok: true });
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe(`${API_BASE}/api/health`);
    expect((call[1].headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("returns undefined for 204 responses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
    await expect(apiFetch("/api/mc/projects/x", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("throws ApiError with the server detail", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ detail: "Project not found" }), { status: 404 })),
    );
    await expect(apiFetch("/api/mc/projects/missing")).rejects.toMatchObject({
      name: "ApiError",
      status: 404,
      message: "Project not found",
    });
  });

  it("wraps network failures with an actionable message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    await expect(apiFetch("/api/mc/overview")).rejects.toSatisfy(
      (err: unknown) => err instanceof ApiError && err.status === 0 && err.message.includes(API_BASE),
    );
  });

  it("calls directive endpoints and direct-thread message query", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Response(JSON.stringify({ id: "d1", status: "pending", ...JSON.parse(String(init.body)) }), { status: 201 });
      }
      return new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const listed = await api.directives.list({ agent_id: "a 1" });
    expect(listed).toEqual({ items: [], total: 0 });
    const created = await api.directives.create({ agent_id: "a1", body: "Do the thing" });
    expect(created.id).toBe("d1");
    await api.messages.directThread("a1");

    const urls = fetchMock.mock.calls.map((call) => call[0]);
    expect(urls[0]).toBe(`${API_BASE}/api/mc/directives?agent_id=a+1`);
    expect(urls[1]).toBe(`${API_BASE}/api/mc/directives`);
    expect(urls[2]).toBe(`${API_BASE}/api/mc/messages?agent_id=a1&limit=200`);
    const postInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(JSON.parse(String(postInit.body))).toEqual({ agent_id: "a1", body: "Do the thing" });
  });
});

describe("safeNextPath", () => {
  it("allows local paths only", () => {
    expect(safeNextPath("/projects/p1")).toBe("/projects/p1");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath("https://evil.test")).toBe("/");
    expect(safeNextPath("//evil.test")).toBe("/");
    expect(safeNextPath("/login")).toBe("/");
    expect(safeNextPath("/setup")).toBe("/");
    expect(safeNextPath("/settings/mcp", "/fallback")).toBe("/settings/mcp");
  });
});
