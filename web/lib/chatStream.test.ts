import { describe, expect, it } from "vitest";
import type { Directive, Message } from "./types";
import {
  belongsToAgentThread,
  decodeMcStreamEvent,
  directiveStatusLabel,
  directiveStatusTone,
  foldServerMessage,
  formatDayLabel,
  formatTimeLabel,
  isNearScrollBottom,
  mergeDirectives,
  mergeMessages,
  parseSseChunk,
  senderSide,
} from "./chatStream";

const msg = (over: Partial<Message> & { id: string }): Message => ({
  agent_id: "a1",
  project_id: null,
  task_id: null,
  sender_type: "user",
  sender_id: "u1",
  body: "hello",
  created_at: "2026-12-24T10:00:00Z",
  ...over,
});

const directive = (over: Partial<Directive> & { id: string }): Directive => ({
  agent_id: "a1",
  project_id: null,
  body: "Run checks",
  status: "pending",
  created_by: "u1",
  created_at: "2026-12-24T10:00:00Z",
  acknowledged_at: null,
  completed_at: null,
  result: null,
  ...over,
});

describe("parseSseChunk", () => {
  it("parses complete event/data blocks and ignores : connected / : ping comments", () => {
    const raw =
      ": connected\n\n" +
      ": ping\n\n" +
      "event: message.created\ndata: {\"type\":\"message.created\",\"data\":{\"id\":\"m1\"}}\n\n";
    const result = parseSseChunk("", raw);
    expect(result.rest).toBe("");
    expect(result.comments).toEqual(["connected", "ping"]);
    expect(result.frames).toEqual([
      {
        event: "message.created",
        data: '{"type":"message.created","data":{"id":"m1"}}',
        id: null,
      },
    ]);
  });

  it("handles partial chunks split mid-line and across \\r\\n boundaries", () => {
    const part1 = "event: directive.up";
    const first = parseSseChunk("", part1);
    expect(first.frames).toEqual([]);

    const part2 = "dated\r\ndata: {\"a\":1,\r\n";
    const second = parseSseChunk(first.rest, part2);
    expect(second.frames).toEqual([]);
    expect(second.rest).toBe('event: directive.updated\ndata: {"a":1,\n');

    const third = parseSseChunk(second.rest, "data: \"tail\"}\r\n\r\n");
    expect(third.frames).toHaveLength(1);
    expect(third.frames[0].event).toBe("directive.updated");
    expect(third.frames[0].data).toBe('{"a":1,\n"tail"}');
    expect(third.rest).toBe("");
  });

  it("preserves lone trailing carriage return across chunks", () => {
    const a = parseSseChunk("", "data: hello\r");
    expect(a.frames).toEqual([]);
    const b = parseSseChunk(a.rest, "\n\n");
    expect(b.frames[0]).toEqual({ event: null, data: "hello", id: null });
  });

  it("emits multiple frames from one read and leaves the trailing partial block buffered", () => {
    const out = parseSseChunk(
      "",
      "event: message.created\ndata: {\"id\":1}\n\nevent: directive.created\ndata: {\"id\":2}\n\ndata: {\"id\":3",
    );
    expect(out.frames).toHaveLength(2);
    expect(out.rest).toBe('data: {"id":3');
    const done = parseSseChunk(out.rest, "}\n\n");
    expect(done.frames).toHaveLength(1);
    expect(decodeMcStreamEvent(done.frames[0])).toBeNull();
  });

  it("decodes {type, data} envelopes and falls back to event: field or full object", () => {
    expect(
      decodeMcStreamEvent({
        event: "message.created",
        data: JSON.stringify({ type: "message.created", data: { id: "m9" } }),
        id: null,
      }),
    ).toEqual({ type: "message.created", data: { id: "m9" } });

    expect(
      decodeMcStreamEvent({
        event: "directive.created",
        data: JSON.stringify({ id: "d1" }),
        id: null,
      }),
    ).toEqual({ type: "directive.created", data: { id: "d1" } });

    expect(decodeMcStreamEvent({ event: null, data: "not json", id: null })).toBeNull();
  });
});

describe("chat message helpers", () => {
  it("classifies agent vs operator vs system (admin/unknown treated as operator)", () => {
    expect(senderSide(msg({ id: "1", sender_type: "agent" }))).toBe("agent");
    expect(senderSide(msg({ id: "2", sender_type: "user" }))).toBe("operator");
    expect(senderSide(msg({ id: "3", sender_type: "admin" }))).toBe("operator");
    expect(senderSide(msg({ id: "4", sender_type: "system" }))).toBe("system");
  });

  it("matches direct thread membership on recipient agent_id or agent sender_id", () => {
    expect(belongsToAgentThread(msg({ id: "1", agent_id: "a1", sender_type: "user" }), "a1")).toBe(true);
    expect(
      belongsToAgentThread(
        msg({ id: "2", agent_id: null, sender_type: "agent", sender_id: "a1" }),
        "a1",
      ),
    ).toBe(true);
    expect(
      belongsToAgentThread(msg({ id: "3", agent_id: "a2", sender_type: "agent", sender_id: "a2" }), "a1"),
    ).toBe(false);
    expect(
      belongsToAgentThread(
        msg({ id: "4", agent_id: "a1", project_id: "p1", sender_type: "agent", sender_id: "a1" }),
        "a1",
      ),
    ).toBe(false);
  });

  it("merges by id, dedupes and sorts ascending by created_at", () => {
    const list = mergeMessages(
      [msg({ id: "b", created_at: "2026-12-24T10:02:00Z", body: "old" })],
      [
        msg({ id: "a", created_at: "2026-12-24T10:01:00Z" }),
        msg({ id: "b", created_at: "2026-12-24T10:02:00Z", body: "updated" }),
      ],
    );
    expect(list.map((m) => m.id)).toEqual(["a", "b"]);
    expect(list[1].body).toBe("updated");
    expect(list).toHaveLength(2);
  });

  it("reconciles SSE/POST echo with a pending optimistic bubble instead of duplicating", () => {
    const optimistic = msg({ id: "optimistic-1", body: "Deploy now" });
    const server = msg({ id: "srv-9", body: "Deploy now" });
    const merged = foldServerMessage([optimistic], server);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("srv-9");

    const again = foldServerMessage(merged, server);
    expect(again).toHaveLength(1);
  });

  it("checks near-bottom scroll threshold", () => {
    expect(isNearScrollBottom(400, 500, 1000, 80)).toBe(false);
    expect(isNearScrollBottom(450, 500, 1000, 80)).toBe(true);
    expect(isNearScrollBottom(500, 500, 1000, 80)).toBe(true);
  });
});

describe("directive helpers", () => {
  it("maps statuses to labels and palette tones", () => {
    expect(directiveStatusLabel("pending")).toBe("Pending");
    expect(directiveStatusLabel("acknowledged")).toBe("Acknowledged");
    expect(directiveStatusLabel("completed")).toBe("Completed");
    expect(directiveStatusTone("pending")).toBe("amber");
    expect(directiveStatusTone("acknowledged")).toBe("sky");
    expect(directiveStatusTone("completed")).toBe("accent");
    expect(directiveStatusTone("other")).toBe("neutral");
  });

  it("merges directives by id newest-first with updated status/result", () => {
    const list = mergeDirectives(
      [directive({ id: "d1" })],
      [
        directive({
          id: "d1",
          status: "completed",
          result: "All green",
          created_at: "2026-12-24T10:05:00Z",
        }),
        directive({ id: "d2", created_at: "2026-12-24T10:03:00Z" }),
      ],
    );
    expect(list.map((d) => d.id)).toEqual(["d1", "d2"]);
    expect(list[0].result).toBe("All green");
  });

  it("formats time and relative day separators deterministically", () => {
    expect(formatTimeLabel("2026-12-24T15:04:05Z")).toBeTruthy();
    const todayNoon = new Date();
    todayNoon.setHours(12, 0, 0, 0);
    const now = todayNoon.getTime();
    const localNoon = (offsetDays: number) => {
      const d = new Date(todayNoon);
      d.setDate(d.getDate() + offsetDays);
      return d.toISOString();
    };
    expect(formatDayLabel(localNoon(0), now)).toBe("Today");
    expect(formatDayLabel(localNoon(-1), now)).toBe("Yesterday");
    expect(formatDayLabel("invalid")).toBe("");
  });
});
