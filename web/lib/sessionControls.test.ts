import { describe, expect, it } from "vitest";
import {
  MAX_CONSOLE_LINE_LENGTH,
  controlStatusLabel,
  formatConsoleLines,
  formatIsoTime,
  sessionControlStatusLabel,
} from "./sessionControls";

describe("sessionControls pure helpers", () => {
  it("formatIsoTime formats valid ISO strings deterministically as UTC HH:MM:SS", () => {
    expect(formatIsoTime("2026-01-02T03:04:05Z")).toBe("03:04:05");
    expect(formatIsoTime("2026-01-02T03:04:05+00:00")).toBe("03:04:05");
    expect(formatIsoTime("not-a-date")).toBe("--:--:--");
    expect(formatIsoTime("")).toBe("--:--:--");
    expect(formatIsoTime(null)).toBe("--:--:--");
    expect(formatIsoTime(123)).toBe("--:--:--");
  });

  it("formats timestamps and allowlisted types including output, sorted chronologically", () => {
    const lines = formatConsoleLines([
      {
        id: "e2",
        event_type: "output",
        body: "compiling module 2",
        created_at: "2026-01-02T03:04:06Z",
      },
      {
        id: "e1",
        event_type: "started",
        body: "task started",
        created_at: "2026-01-02T03:04:05Z",
      },
    ]);
    expect(lines).toEqual([
      "[03:04:05] [started] task started",
      "[03:04:06] [output] compiling module 2",
    ]);
  });

  it("skips non-object entries, usage/status rows, and unsupported event types", () => {
    const lines = formatConsoleLines([
      null,
      undefined,
      42,
      "string",
      ["not-object"],
      { event_type: "usage", body: "tokens", created_at: "2026-01-02T03:04:05Z" },
      { event_type: "status", body: "queued", created_at: "2026-01-02T03:04:05Z" },
      { event_type: "mystery", body: "nope", created_at: "2026-01-02T03:04:05Z" },
      { event_type: 5, body: "bad type" },
      {
        event_type: "completed",
        body: "done",
        created_at: "2026-01-02T03:04:09Z",
      },
      {
        event_type: "progress",
        body: "halfway",
        created_at: "2026-01-02T03:04:08Z",
      },
      {
        event_type: "error",
        body: "boom",
        created_at: "2026-01-02T03:04:10Z",
      },
    ]);
    expect(lines).toEqual([
      "[03:04:08] [progress] halfway",
      "[03:04:09] [completed] done",
      "[03:04:10] [error] boom",
    ]);
    expect(formatConsoleLines(null)).toEqual([]);
    expect(formatConsoleLines({})).toEqual([]);
    expect(formatConsoleLines("nope")).toEqual([]);
  });

  it("caps line length at 500 chars and flattens newlines", () => {
    const long = "x".repeat(5000);
    const lines = formatConsoleLines([
      {
        event_type: "output",
        body: `${long}\nsecond line`,
        created_at: "2026-01-02T03:04:05Z",
      },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0].length).toBe(MAX_CONSOLE_LINE_LENGTH);
    expect(lines[0].length).toBeLessThanOrEqual(500);
    expect(lines[0]).not.toContain("\n");
    expect(lines[0].startsWith("[03:04:05] [output] xxx")).toBe(true);
  });

  it("handles missing/invalid timestamps and keeps HTML-like input as plain literal text", () => {
    const lines = formatConsoleLines([
      { event_type: "output", body: '<script>alert("x")</script>' },
      { event_type: "output", body: 123, created_at: "bad" },
      { event_type: "output", created_at: "2026-01-02T03:04:05Z" },
    ]);
    expect(lines.every((l) => typeof l === "string")).toBe(true);
    expect(lines).toEqual([
      "[03:04:05] [output]",
      '[--:--:--] [output] <script>alert("x")</script>',
      "[--:--:--] [output]",
    ]);
  });

  it("controlStatusLabel reports interrupt vs active state", () => {
    expect(controlStatusLabel(true)).toContain("Interrupted");
    expect(controlStatusLabel(false)).toContain("Running");
    expect(sessionControlStatusLabel(true)).toBe(controlStatusLabel(true));
  });
});
