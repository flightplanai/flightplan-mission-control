import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";

const mocks = vi.hoisted(() => ({
  getToken: vi.fn(() => "tok-123"),
  clearToken: vi.fn(),
}));

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    getToken: mocks.getToken,
    clearToken: mocks.clearToken,
  };
});

import { logout, safeNextPath } from "./auth";

describe("safeNextPath", () => {
  it("rejects protocol-relative, backslash and post-strip control-character redirects", () => {
    const decodedTab = new URLSearchParams("next=/%09/evil.com").get("next");
    const hostile = [
      "//evil.com",
      "///evil.com",
      String.raw`/\evil.com`,
      String.raw`//\\evil.com`,
      decodedTab,
      "/\t/evil.com",
      "/\n/evil.com",
      "/\r/evil.com",
      "/\u0000/evil.com",
      "/\u007f/evil.com",
      "https://evil.com",
      "http://evil.com",
      "javascript:alert(1)",
      "  /tasks",
      "/login",
      "/login?next=/board",
      "/setup",
    ];

    for (const candidate of hostile) {
      const result = safeNextPath(candidate, "/board");
      expect(result).toBe("/board");
      expect(new URL(result, "https://mc.example").origin).toBe("https://mc.example");
    }
  });

  it("allows same-origin absolute paths and query/hash suffixes", () => {
    expect(safeNextPath("/tasks?view=open#top")).toBe("/tasks?view=open#top");
    expect(safeNextPath("/projects/p1")).toBe("/projects/p1");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath("https://evil.example", "/")).toBe("/");
  });
});

describe("logout and auth users API", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    mocks.clearToken.mockClear();
  });

  it("logout revokes server token via POST /api/auth/logout with keepalive and clears local token", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { location: { replace: vi.fn() }, localStorage: { getItem: () => "tok-live", setItem: vi.fn(), removeItem: vi.fn() } });
    mocks.getToken.mockReturnValue("tok-live");

    logout(false);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.endsWith("/api/auth/logout")).toBe(true);
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);
    expect(mocks.clearToken).toHaveBeenCalled();
  });

  it("logout without a local token does not call the API", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    mocks.getToken.mockReturnValue(null as unknown as string);
    logout(false);
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("auth.users endpoints build the right requests", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [], total: 0 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await api.auth.users.list();
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[0].endsWith("/api/auth/users")).toBe(true);

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: "u1", email: "m@example.com", name: "M", role: "member" }), { status: 201 }));
    await api.auth.users.create({ email: "m@example.com", password: "password-123", role: "member" });
    const [, init] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({ email: "m@example.com", role: "member" });
  });
});
