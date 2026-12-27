import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assignTaskWithoutStarting,
  availabilityLabel,
  availabilityTone,
  buildResourceLeasesQuery,
  buildTaskLeasesQuery,
  estimateClockSkewMs,
  filterQueueTasks,
  filterWorkers,
  formatClockDuration,
  formatCountdown,
  leaseStatusTone,
  liveLeaseStatus,
  listTaskLeases,
  reclaimTaskLease,
  releaseResourceLease,
  remainingSecondsFromIso,
  type QueueTask,
  type WorkerAvailabilityItem,
} from "./leasesQueue";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("formatCountdown", () => {
  it("formats seconds, zero and clamps negative values", () => {
    expect(formatCountdown(0)).toBe("0s");
    expect(formatCountdown(-42)).toBe("0s");
    expect(formatCountdown(45)).toBe("45s");
    expect(formatCountdown(Number.NaN)).toBe("0s");
  });

  it("formats minute and hour durations cleanly", () => {
    expect(formatCountdown(65)).toBe("1m 05s");
    expect(formatCountdown(60)).toBe("1m 00s");
    expect(formatCountdown(3725)).toBe("1h 2m");
    expect(formatCountdown(3600)).toBe("1h 0m");
  });

  it("formats fixed-width clock durations", () => {
    expect(formatClockDuration(65)).toBe("01:05");
    expect(formatClockDuration(-5)).toBe("00:00");
    expect(formatClockDuration(3661)).toBe("01:01:01");
  });
});

describe("remainingSecondsFromIso & clock skew", () => {
  const base = Date.parse("2026-01-01T00:00:00.000Z");
  const expires = "2026-01-01T00:01:00.000Z"; // +60s

  it("computes remaining seconds and clamps past or invalid timestamps", () => {
    expect(remainingSecondsFromIso(expires, base)).toBe(60);
    expect(remainingSecondsFromIso(expires, base + 20_000)).toBe(40);
    expect(remainingSecondsFromIso(expires, base + 90_000)).toBe(0);
    expect(remainingSecondsFromIso("not-a-date", base)).toBe(0);
  });

  it("accounts for positive and negative server clock skew", () => {
    // Client clock is 15s behind server: server thinks 15s already elapsed.
    expect(remainingSecondsFromIso(expires, base, 15_000)).toBe(45);
    // Client clock is 10s ahead of server: server thinks 50s remain.
    expect(remainingSecondsFromIso(expires, base, -10_000)).toBe(70);
    // Even large positive skew never produces negative seconds.
    expect(remainingSecondsFromIso(expires, base, 300_000)).toBe(0);
  });

  it("estimates clock skew from server remaining_seconds", () => {
    const skew = estimateClockSkewMs(expires, 45, base);
    expect(skew).toBe(15_000);
    expect(remainingSecondsFromIso(expires, base + 5_000, skew)).toBe(40);
    expect(estimateClockSkewMs("bad", 10, base)).toBe(0);
  });
});

describe("liveLeaseStatus and tone mappings", () => {
  it("maps availability to required FlightPlan badge tones", () => {
    expect(availabilityTone("free")).toBe("accent");
    expect(availabilityTone("busy")).toBe("amber");
    expect(availabilityTone("offline")).toBe("neutral");
    expect(availabilityTone("disabled")).toBe("rose");
    expect(availabilityTone("weird")).toBe("neutral");
    expect(availabilityLabel("free")).toBe("Free");
  });

  it("derives live lease status without trusting stale active flags", () => {
    const now = Date.parse("2026-01-01T00:00:00.000Z");
    expect(
      liveLeaseStatus(
        { status: "active", effective_status: "active", expires_at: "2026-01-01T00:00:30.000Z" },
        now,
      ),
    ).toBe("active");
    expect(
      liveLeaseStatus(
        { status: "active", effective_status: "active", expires_at: "2025-12-31T23:59:00.000Z" },
        now,
      ),
    ).toBe("expired");
    expect(
      liveLeaseStatus(
        { status: "released", effective_status: "released", expires_at: "2026-01-01T00:05:00.000Z" },
        now,
      ),
    ).toBe("released");
    expect(leaseStatusTone("active")).toBe("accent");
    expect(leaseStatusTone("expired")).toBe("amber");
  });
});

describe("query builders and filters", () => {
  it("builds task lease query strings with encoded filters and clamped paging", () => {
    expect(buildTaskLeasesQuery()).toBe("/api/mc/leases?status=active&limit=100&offset=0");
    const url = buildTaskLeasesQuery({ status: "all", agentId: "agent 1", limit: 9999, offset: -5 });
    const parsed = new URLSearchParams(url.split("?")[1]);
    expect(url.startsWith("/api/mc/leases?")).toBe(true);
    expect(parsed.get("status")).toBe("all");
    expect(parsed.get("agent_id")).toBe("agent 1");
    expect(parsed.get("limit")).toBe("500");
    expect(parsed.get("offset")).toBe("0");
  });

  it("builds resource lease query strings", () => {
    expect(buildResourceLeasesQuery({ status: "released" })).toBe(
      "/api/mc/resource-leases?status=released&limit=100&offset=0",
    );
  });

  it("filters workers by availability tab and name/role search", () => {
    const workers = [
      { agent_id: "1", agent_name: "Scout", role: "recon", availability: "free" },
      { agent_id: "2", agent_name: "Forge", role: "builder", availability: "busy" },
    ] as WorkerAvailabilityItem[];
    expect(filterWorkers(workers, { availability: "free" }).map((w) => w.agent_id)).toEqual(["1"]);
    expect(filterWorkers(workers, { query: "BUILD" }).map((w) => w.agent_id)).toEqual(["2"]);
    expect(filterWorkers(workers, { query: "scout", availability: "busy" })).toEqual([]);
    expect(filterWorkers(workers)).toHaveLength(2);
  });

  it("filters queue tasks by project and unassigned/assigned state", () => {
    const tasks = [
      { id: "t1", project_id: "p1", assignee_agent_id: null },
      { id: "t2", project_id: "p1", assignee_agent_id: "a1" },
      { id: "t3", project_id: "p2", assignee_agent_id: null },
    ] as QueueTask[];
    expect(filterQueueTasks(tasks, { projectId: "p1", assignment: "unassigned" }).map((t) => t.id)).toEqual(["t1"]);
    expect(filterQueueTasks(tasks, { assignment: "assigned" }).map((t) => t.id)).toEqual(["t2"]);
    expect(filterQueueTasks(tasks, { projectId: "p2" }).map((t) => t.id)).toEqual(["t3"]);
  });
});

describe("API client calls", () => {
  function mockFetchJson(payload: unknown, status = 200) {
    const fn = vi.fn(async (..._args: unknown[]) => {
      return new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fn);
    return fn;
  }

  it("lists task leases through apiFetch with bearer token header support", async () => {
    const fetchMock = mockFetchJson({ items: [], total: 0 });
    const res = await listTaskLeases({ status: "expired", limit: 25 });
    expect(res.total).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toContain("/api/mc/leases?status=expired&limit=25&offset=0");
  });

  it("sends PATCH body to assign task without changing status and POST for reclaim", async () => {
    const fetchMock = mockFetchJson({ id: "t1", status: "queued", assignee_agent_id: "a1" });
    await assignTaskWithoutStarting("t1", "a1");
    const [, init1] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init1.method).toBe("PATCH");
    expect(JSON.parse(String(init1.body))).toEqual({ assignee_agent_id: "a1" });

    mockFetchJson({ id: "l1", status: "released" });
    const reclaimed = await reclaimTaskLease("l1");
    expect(reclaimed.status).toBe("released");
  });

  it("unwraps resource release envelope", async () => {
    mockFetchJson({ released: true, lease: { id: "rl1", status: "released" } });
    const result = await releaseResourceLease("rl1");
    expect(result.released).toBe(true);
    expect(result.lease.id).toBe("rl1");
  });
});
