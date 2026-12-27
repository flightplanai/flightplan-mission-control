import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import type { Message } from "./types";
import {
  buildRunEventsQuery,
  filterLiveSessions,
  filterRunEvents,
  formatRunEventType,
  isRunEvent,
  isRunEventType,
  liveSessionTimestamp,
  mergeActivityTimeline,
  mergeRunEvents,
  mergeRunEventsDesc,
  normalizeLiveResponse,
  normalizeRunEvent,
  runEventFromStreamPayload,
  runEventTone,
  runEventsApi,
  summarizeRunEvent,
  summarizeSessionActivity,
  type LiveSessionItem,
  type RunEvent,
} from "./runEvents";

function makeEvent(overrides: Partial<RunEvent> = {}): RunEvent {
  return {
    id: "ev-1",
    task_id: "task-1",
    agent_id: "agent-1",
    project_id: "proj-1",
    event_type: "progress",
    body: "working",
    metadata: {},
    tokens_in: 0,
    tokens_out: 0,
    cost_usd: 0,
    created_at: "2026-12-24T12:00:00.000Z",
    ...overrides,
  };
}

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: "msg-1",
    agent_id: "agent-1",
    sender_type: "user",
    body: "hello",
    created_at: "2026-12-24T12:01:00.000Z",
    ...overrides,
  };
}

function makeSession(overrides: Partial<LiveSessionItem> = {}): LiveSessionItem {
  return {
    agent_id: "agent-1",
    agent_name: "Scout",
    status: "online",
    current_task: { id: "task-1", title: "Ship panel", status: "in_progress" },
    active_task_count: 1,
    last_event: null,
    last_message: null,
    tokens_in: 100,
    tokens_out: 50,
    cost_usd: 0.01,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("run event guards and normalization", () => {
  it("recognizes only valid run event types", () => {
    for (const t of ["progress", "status", "output", "usage", "error", "started", "completed"]) {
      expect(isRunEventType(t)).toBe(true);
    }
    for (const bad of ["thinking", "", "PROGRESS", null, undefined, 42, {}]) {
      expect(isRunEventType(bad)).toBe(false);
    }
  });

  it("validates run event identity fields strictly", () => {
    expect(isRunEvent(makeEvent())).toBe(true);
    expect(isRunEvent(null)).toBe(false);
    expect(isRunEvent([])).toBe(false);
    expect(isRunEvent({ id: "", task_id: "t", created_at: "x", event_type: "progress" })).toBe(false);
    expect(isRunEvent({ id: "e", task_id: "t", event_type: "progress" })).toBe(false);
  });

  it("normalizes malformed optional fields safely and rejects non-events", () => {
    expect(normalizeRunEvent(null)).toBeNull();
    expect(normalizeRunEvent({ id: "e" })).toBeNull();
    const normalized = normalizeRunEvent({
      id: "e1",
      task_id: "t1",
      event_type: "output",
      created_at: "2026-12-24T12:00:00Z",
      body: 123,
      metadata: ["not", "dict"],
      agent_id: "",
      tokens_in: "42",
      tokens_out: "NaN-ish",
      cost_usd: "0.25",
    });
    expect(normalized).toEqual({
      id: "e1",
      task_id: "t1",
      agent_id: null,
      project_id: "",
      event_type: "output",
      body: "",
      metadata: {},
      tokens_in: 42,
      tokens_out: 0,
      cost_usd: 0.25,
      created_at: "2026-12-24T12:00:00Z",
    });
  });

  it("decodes SSE run_event.created payloads and ignores junk frames", () => {
    expect(runEventFromStreamPayload({ type: "run_event.created" })).toBeNull();
    expect(runEventFromStreamPayload(makeEvent())).toMatchObject({ id: "ev-1" });
  });

  it("normalizes live responses and tolerates missing/malformed fields", () => {
    expect(normalizeLiveResponse(null)).toEqual({ items: [], total: 0, generated_at: "" });
    expect(normalizeLiveResponse({ items: "bad" }).items).toEqual([]);
    const parsed = normalizeLiveResponse({
      items: [
        { agent_id: "a1", agent_name: "Alpha" },
        { nope: true },
        makeSession({ agent_id: "a2", last_event: makeEvent() }),
      ],
      total: 3,
      generated_at: "2026-12-24T12:00:00Z",
    });
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toMatchObject({ agent_id: "a1", agent_name: "Alpha", active_task_count: 0 });
    expect(parsed.total).toBe(3);
  });
});

describe("merge, dedupe and filter helpers", () => {
  it("merges by id with incoming winning and ascending created_at order", () => {
    const a = makeEvent({ id: "a", body: "old", created_at: "2026-12-24T12:00:01Z" });
    const b = makeEvent({ id: "b", created_at: "2026-12-24T12:00:00Z" });
    const aUpdated = makeEvent({ id: "a", body: "new", created_at: "2026-12-24T12:00:01Z" });
    const merged = mergeRunEvents([a, b], [aUpdated]);
    expect(merged.map((e) => e.id)).toEqual(["b", "a"]);
    expect(merged[1].body).toBe("new");
  });

  it("deduplicates SSE echo and initial fetch overlap and tiebreaks by id", () => {
    const shared = makeEvent({ id: "same", created_at: "2026-12-24T12:00:00Z" });
    const other = makeEvent({ id: "aaa", created_at: "2026-12-24T12:00:00Z" });
    const merged = mergeRunEvents([shared], [shared, other]);
    expect(merged.map((e) => e.id)).toEqual(["aaa", "same"]);
    expect(mergeRunEvents([], [])).toEqual([]);
  });

  it("handles invalid timestamps without NaN ordering crashes and sorts desc", () => {
    const bad = makeEvent({ id: "bad", created_at: "not-a-date" });
    const good = makeEvent({ id: "good", created_at: "2026-12-24T12:00:00Z" });
    expect(mergeRunEvents([bad], [good])).toHaveLength(2);
    const desc = mergeRunEventsDesc([good], [bad]);
    expect(desc.map((e) => e.id)).toEqual(["good", "bad"]);
  });

  it("filters run events by type, task, agent and free-text query", () => {
    const list = [
      makeEvent({ id: "1", event_type: "error", body: "boom", agent_id: "a1" }),
      makeEvent({ id: "2", event_type: "usage", body: "tokens", agent_id: "a2", metadata: { model: "k3" } }),
      makeEvent({ id: "3", event_type: "usage", task_id: "task-2", body: "more tokens", agent_id: "a2" }),
    ];
    expect(filterRunEvents(list, { event_type: "usage" }).map((e) => e.id)).toEqual(["2", "3"]);
    expect(filterRunEvents(list, { event_type: "all" })).toHaveLength(3);
    expect(filterRunEvents(list, { task_id: "task-2" }).map((e) => e.id)).toEqual(["3"]);
    expect(filterRunEvents(list, { agent_id: "a1" }).map((e) => e.id)).toEqual(["1"]);
    expect(filterRunEvents(list, { query: "K3" }).map((e) => e.id)).toEqual(["2"]);
    expect(filterRunEvents(list, { event_type: "error", query: "nomatch" })).toEqual([]);
  });

  it("builds a unified chronological timeline across run events and messages", () => {
    const events = [
      makeEvent({ id: "e1", created_at: "2026-12-24T12:00:05Z" }),
      makeEvent({ id: "e2", created_at: "2026-12-24T12:00:05Z" }),
    ];
    const messages = [
      makeMessage({ id: "m1", created_at: "2026-12-24T12:00:02Z" }),
      makeMessage({ id: "m1", body: "duplicate id", created_at: "2026-12-24T12:00:02Z" }),
    ];
    const asc = mergeActivityTimeline({ events, messages });
    expect(asc.map((i) => i.id)).toEqual(["m1", "e1", "e2"]);

    const desc = mergeActivityTimeline({ events, messages, order: "desc" });
    expect(desc.map((i) => i.id)).toEqual(["e2", "e1", "m1"]);

    const onlyMessages = mergeActivityTimeline({ events, messages, filter: "message" });
    expect(onlyMessages).toHaveLength(1);
    expect(onlyMessages[0].kind).toBe("message");

    const onlyErrors = mergeActivityTimeline({
      events: [...events, makeEvent({ id: "err", event_type: "error" })],
      messages,
      filter: "error",
    });
    expect(onlyErrors.map((i) => i.id)).toEqual(["err"]);
  });

  it("filters live sessions by name, status, task and activity text", () => {
    const sessions = [
      makeSession({ agent_id: "a1", agent_name: "Scout" }),
      makeSession({ agent_id: "a2", agent_name: "Builder", status: "offline", current_task: null, last_message: makeLastMsg("deploying") }),
    ];
    expect(filterLiveSessions(sessions, "scout")).toHaveLength(1);
    expect(filterLiveSessions(sessions, "OFFLINE")).toHaveLength(1);
    expect(filterLiveSessions(sessions, "ship panel")).toHaveLength(1);
    expect(filterLiveSessions(sessions, "deploying")).toHaveLength(1);
    expect(filterLiveSessions(sessions, "   ")).toHaveLength(2);
    expect(filterLiveSessions(sessions, "zzz")).toEqual([]);
  });
});

function makeLastMsg(body: string) {
  return { id: "lm", body, sender_type: "user", agent_id: "a2", created_at: "2026-12-24T12:00:00Z" };
}

describe("labels and summaries", () => {
  it("formats event labels and tones with safe fallbacks", () => {
    expect(formatRunEventType("progress")).toBe("Progress");
    expect(formatRunEventType("custom")).toBe("custom");
    expect(formatRunEventType("")).toBe("Event");
    expect(runEventTone("error")).toBe("rose");
    expect(runEventTone("started")).toBe("sky");
    expect(runEventTone("usage")).toBe("amber");
    expect(runEventTone("mystery")).toBe("neutral");
  });

  it("summarizes empty-body usage events and session activity precedence", () => {
    expect(summarizeRunEvent(makeEvent({ body: "  step  " }))).toBe("step");
    expect(
      summarizeRunEvent(makeEvent({ event_type: "usage", body: "", tokens_in: 12, tokens_out: 4 })),
    ).toBe("Usage: 12 in / 4 out");
    expect(summarizeRunEvent(makeEvent({ event_type: "started", body: "" }))).toBe("Started event");

    const withEvent = makeSession({
      last_event: makeEvent({ body: "run body" }),
      last_message: makeLastMsg("msg body"),
    });
    expect(summarizeSessionActivity(withEvent)).toBe("run body");
    const onlyMsg = makeSession({ last_message: makeLastMsg("msg body") });
    expect(summarizeSessionActivity(onlyMsg)).toBe("msg body");
    expect(summarizeSessionActivity(makeSession())).toBe("Working on Ship panel");
    expect(
      summarizeSessionActivity(makeSession({ current_task: null })),
    ).toBe("No activity recorded yet");
  });

  it("picks the most recent timestamp between last event and last message", () => {
    const session = makeSession({
      last_event: makeEvent({ created_at: "2026-12-24T12:05:00Z" }),
      last_message: makeLastMsg("hi"),
    });
    expect(liveSessionTimestamp(session)).toBe("2026-12-24T12:05:00Z");
    expect(liveSessionTimestamp(makeSession())).toBeNull();
  });
});

describe("API client URL and request helpers", () => {
  it("builds encoded query strings omitting empty/all filters", () => {
    expect(buildRunEventsQuery({})).toBe("");
    expect(
      buildRunEventsQuery({ task_id: "t 1", agent_id: " ", event_type: "all", limit: 50, offset: 10 }),
    ).toBe("?task_id=t+1&limit=50&offset=10");
    expect(buildRunEventsQuery({ event_type: "usage" })).toBe("?event_type=usage");
  });

  it("calls task run-event list/create endpoints with encoded ids and bearer auth", async () => {
    const fetchMock = vi.fn<(input: unknown, init?: RequestInit) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify({ items: [makeEvent()], total: 1 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const list = await runEventsApi.listForTask("task/with/slash", { limit: 20, offset: 5 });
    expect(list.total).toBe(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/api/mc/tasks/task%2Fwith%2Fslash/run-events?limit=20&offset=5",
    );

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(makeEvent({ id: "new" })), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const created = await runEventsApi.createForTask("t1", { event_type: "output", body: "hi" });
    expect(created.id).toBe("new");
    const [url, init] = fetchMock.mock.calls[1] ?? [];
    expect(String(url)).toContain("/api/mc/tasks/t1/run-events");
    expect(init?.method).toBe("POST");
  });

  it("propagates ApiError status from server errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ detail: "Task not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await expect(runEventsApi.listForTask("missing")).rejects.toBeInstanceOf(ApiError);
    await expect(runEventsApi.listForTask("missing")).rejects.toMatchObject({ status: 404 });
  });
});



describe("mergeRunEvents retention cap", () => {
  it("caps retained merged run events at the newest 200", async () => {
    const { mergeRunEvents } = await import("./runEvents");
    const many = Array.from({ length: 260 }, (_, i) => ({
      id: `ev-${i}`,
      task_id: "t1",
      agent_id: "a1",
      project_id: "p1",
      event_type: "progress",
      body: `event ${i}`,
      metadata: {},
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    } as RunEvent));
    const merged = mergeRunEvents(many, many.slice(0, 10));
    expect(merged.length).toBe(200);
    expect(merged[0].body).toBe("event 60");
  });
});
