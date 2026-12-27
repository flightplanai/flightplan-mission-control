import { afterEach, describe, expect, it, vi } from "vitest";

import { API_BASE } from "./api";
import type { Directive } from "./types";
import {
  approvalLifecycle,
  buildApprovalsCsv,
  directiveActions,
  directiveBadgeTone,
  escapeCsvCell,
  fetchAllApprovalHistory,
  filterDirectives,
  formatElapsedWait,
  sortDirectives,
  type ApprovalHistoryItem,
} from "./directivesApprovals";

function directive(overrides: Partial<Directive>): Directive {
  return {
    id: "d-1",
    agent_id: "a-1",
    project_id: null,
    body: "Ship the release",
    status: "pending",
    created_by: "operator@example.com",
    created_at: "2026-12-24T10:00:00Z",
    acknowledged_at: null,
    completed_at: null,
    result: null,
    ...overrides,
  };
}

function historyItem(overrides: Partial<ApprovalHistoryItem> = {}): ApprovalHistoryItem {
  return {
    id: "ap-1",
    project_id: "p-1",
    task_id: "t-1",
    title: "Deploy",
    description: "",
    requested_by: "agent",
    status: "approved",
    decided_by: "admin@example.com",
    decided_at: "2026-12-24T11:00:00Z",
    decision_note: "LGTM",
    created_at: "2026-12-24T10:00:00Z",
    expires_at: null,
    cancelled_at: null,
    cancel_reason: "",
    expired_at: null,
    effective_status: "approved",
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("directive triage helpers", () => {
  it("maps directive statuses to FlightPlan badge tones", () => {
    expect(directiveBadgeTone("pending")).toBe("amber");
    expect(directiveBadgeTone("acknowledged")).toBe("sky");
    expect(directiveBadgeTone("completed")).toBe("accent");
    expect(directiveBadgeTone("unknown")).toBe("neutral");
  });

  it("sorts pending oldest-first, then acknowledged, then completed newest-first without mutating input", () => {
    const input = [
      directive({ id: "c-new", status: "completed", created_at: "2026-12-24T10:00:00Z", completed_at: "2026-12-24T12:00:00Z" }),
      directive({ id: "p-new", status: "pending", created_at: "2026-12-24T10:30:00Z" }),
      directive({ id: "a-1", status: "acknowledged", created_at: "2026-12-24T09:00:00Z" }),
      directive({ id: "p-old", status: "pending", created_at: "2026-12-24T08:00:00Z" }),
      directive({ id: "c-old", status: "completed", created_at: "2026-12-24T08:00:00Z", completed_at: "2026-12-24T11:00:00Z" }),
      directive({ id: "p-tie", status: "pending", created_at: "2026-12-24T08:00:00Z" }),
    ];
    const sorted = sortDirectives(input);
    expect(sorted.map((item) => item.id)).toEqual(["p-old", "p-tie", "p-new", "a-1", "c-new", "c-old"]);
    expect(input[0].id).toBe("c-new");
  });

  it("filters directives by status, agent and case-insensitive query across body and result", () => {
    const list = [
      directive({ id: "1", body: "Rotate TLS CERTIFICATES", agent_id: "a1" }),
      directive({ id: "2", status: "completed", body: "Other task", result: "TLS rotated cleanly", agent_id: "a1" }),
      directive({ id: "3", body: "Unrelated", agent_id: "a2" }),
    ];
    expect(filterDirectives(list, { status: "pending" }).map((d) => d.id)).toEqual(["1", "3"]);
    expect(filterDirectives(list, { status: "all", agentId: "a1" }).map((d) => d.id)).toEqual(["1", "2"]);
    expect(filterDirectives(list, { query: "  tls  " }).map((d) => d.id)).toEqual(["1", "2"]);
    expect(filterDirectives(list, { status: "completed", query: "rotated" }).map((d) => d.id)).toEqual(["2"]);
    expect(filterDirectives(list, {})).toHaveLength(3);
  });

  it("formats elapsed wait time in human units and handles clock skew and bad dates", () => {
    const base = Date.parse("2026-12-24T12:00:00Z");
    expect(formatElapsedWait("2026-12-24T11:55:40Z", base)).toBe("waiting 4m");
    expect(formatElapsedWait("2026-12-24T11:59:30Z", base)).toBe("waiting <1m");
    expect(formatElapsedWait("2026-12-24T12:05:00Z", base)).toBe("waiting <1m");
    expect(formatElapsedWait("2026-12-24T10:00:00Z", base)).toBe("waiting 2h");
    expect(formatElapsedWait("2026-12-24T09:55:00Z", base)).toBe("waiting 2h 5m");
    expect(formatElapsedWait("2026-12-22T10:00:00Z", base)).toBe("waiting 2d 2h");
    expect(formatElapsedWait("not-a-date", base)).toBe("waiting unknown");
  });
});

describe("approval CSV export safety", () => {
  it("escapes quotes, commas, CR/LF newlines and empty values per RFC 4180", () => {
    expect(escapeCsvCell("plain")).toBe("plain");
    expect(escapeCsvCell(null)).toBe("");
    expect(escapeCsvCell(undefined)).toBe("");
    expect(escapeCsvCell('hello, "world"')).toBe('"hello, ""world"""');
    expect(escapeCsvCell("line1\nline2\r\nline3")).toBe('"line1\nline2\r\nline3"');
  });

  it("neutralizes spreadsheet formula injection for =, +, -, @ and leading whitespace variants", () => {
    expect(escapeCsvCell("=SUM(A1:A10)")).toBe("'=SUM(A1:A10)");
    expect(escapeCsvCell("+cmd")).toBe("'+cmd");
    expect(escapeCsvCell("-2+3")).toBe("'-2+3");
    expect(escapeCsvCell("@import")).toBe("'@import");
    expect(escapeCsvCell("   =HYPERLINK(\"http://evil\")")).toBe('"\'   =HYPERLINK(""http://evil"")"');
    expect(escapeCsvCell("\t@payload")).toBe("'\t@payload");
  });

  it("builds a complete CSV document with headers, escaped fields and safe dangerous cells", () => {
    const csv = buildApprovalsCsv([
      historyItem({
        title: '=cmd | calc, "quoted"\nnext',
        cancel_reason: "@evil",
        decision_note: "normal, note",
        status: "cancelled",
        effective_status: "cancelled",
      }),
    ]);
    expect(csv.startsWith("id,title,status,project_id,task_id,requested_by,decided_by,decided_at,created_at,expires_at,cancel_reason,decision_note\r\n")).toBe(true);
    expect(csv).toContain('"\'=cmd | calc, ""quoted""\nnext"');
    expect(csv).toContain(",'@evil,");
    expect(csv).toContain('"normal, note"');
    expect(csv.split("\r\n")).toHaveLength(2);
  });

  it("produces header-only output for empty history", () => {
    expect(buildApprovalsCsv([])).toBe(
      "id,title,status,project_id,task_id,requested_by,decided_by,decided_at,created_at,expires_at,cancel_reason,decision_note",
    );
  });
});

describe("approval lifecycle & directive action API clients", () => {
  function mockFetchJson(payload: unknown, status = 200) {
    const spy = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", spy);
    return spy;
  }

  it("calls cancel endpoint with trimmed optional reason and URL-encoded id", async () => {
    const spy = mockFetchJson(historyItem({ status: "cancelled" }));
    await approvalLifecycle.cancel("ap/1", "  Not needed  ");
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE}/api/mc/approvals/ap%2F1/cancel`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ reason: "Not needed" });

    await approvalLifecycle.cancel("ap/1");
    const secondInit = (spy.mock.calls[1] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(secondInit.body))).toEqual({});
  });

  it("calls expiry, sweep, summary and history endpoints with exact paths and query params", async () => {
    const spy = mockFetchJson({ items: [], total: 0 });
    await approvalLifecycle.setExpiry("ap-9", { ttl_minutes: 45 });
    let [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE}/api/mc/approvals/ap-9/expiry`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ ttl_minutes: 45 });

    await approvalLifecycle.sweep();
    [url, init] = spy.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE}/api/mc/approvals/lifecycle/sweep`);
    expect(init.method).toBe("POST");

    await approvalLifecycle.history({ status: "expired", project_id: "p 1", limit: 100, offset: 200 });
    [url, init] = spy.mock.calls[2] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE}/api/mc/approvals/history?status=expired&project_id=p+1&limit=100&offset=200`);
    expect(init.method).toBe("GET");

    await approvalLifecycle.history({ status: "all" });
    url = (spy.mock.calls[3] as unknown as [string])[0];
    expect(url).toBe(`${API_BASE}/api/mc/approvals/history`);

    await approvalLifecycle.summary();
    url = (spy.mock.calls[4] as unknown as [string])[0];
    expect(url).toBe(`${API_BASE}/api/mc/approvals/summary/lifecycle`);
  });

  it("pages through full history up to total and deduplicates overlapping rows", async () => {
    const rowA = historyItem({ id: "a" });
    const rowB = historyItem({ id: "b" });
    const rowC = historyItem({ id: "c" });
    const spy = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [rowA, rowB], total: 3 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [rowB, rowC], total: 3 }), { status: 200 }));
    vi.stubGlobal("fetch", spy);

    const rows = await fetchAllApprovalHistory({ status: "approved" }, 2);
    expect(rows.map((row) => row.id)).toEqual(["a", "b", "c"]);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(String(spy.mock.calls[1][0])).toContain("limit=2&offset=2");
  });

  it("calls existing directive ack and complete endpoints", async () => {
    const spy = mockFetchJson(directive({ status: "acknowledged" }));
    await directiveActions.ack("d 1");
    let [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE}/api/mc/directives/d%201/ack`);
    expect(init.method).toBe("POST");

    await directiveActions.complete("d-1", "Finished");
    [url, init] = spy.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe(`${API_BASE}/api/mc/directives/d-1/complete`);
    expect(JSON.parse(String(init.body))).toEqual({ result: "Finished" });
  });

  it("throws ApiError on backend conflict so UI can surface/reload", async () => {
    mockFetchJson({ detail: "Approval has already been approved" }, 409);
    await expect(approvalLifecycle.cancel("ap-1", "no")).rejects.toMatchObject({ status: 409 });
  });
});
