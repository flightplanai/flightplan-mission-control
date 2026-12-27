import { describe, expect, it } from "vitest";
import {
  cx,
  formatCompact,
  formatNumber,
  formatRelative,
  formatUsd,
  initials,
  pluralize,
  shortId,
  titleCase,
} from "./format";

describe("format helpers", () => {
  it("formats relative times deterministically", () => {
    const now = Date.parse("2026-01-01T12:00:00Z");
    expect(formatRelative("2026-01-01T11:59:30Z", now)).toBe("30s ago");
    expect(formatRelative("2026-01-01T11:55:00Z", now)).toBe("5m ago");
    expect(formatRelative("2026-01-01T10:00:00Z", now)).toBe("2h ago");
    expect(formatRelative("2025-12-30T12:00:00Z", now)).toBe("2d ago");
    expect(formatRelative(null, now)).toBe("never");
    expect(formatRelative("not-a-date", now)).toBe("—");
    expect(formatRelative("2026-01-01T12:00:05Z", now)).toBe("in a moment");
  });

  it("formats money and counts", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd("12.5")).toBe("$12.50");
    expect(formatUsd(0.3275)).toBe("$0.33");
    expect(formatUsd(0.0023)).toBe("$0.0023");
    expect(formatUsd(null)).toBe("—");
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(undefined)).toBe("—");
    expect(formatCompact(1500)).toBe("1.5K");
  });

  it("humanizes identifiers and labels", () => {
    expect(titleCase("in_progress")).toBe("In Progress");
    expect(titleCase(null)).toBe("—");
    expect(shortId("12345678-aaaa", 8)).toBe("12345678");
    expect(shortId(null)).toBe("—");
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("mission")).toBe("MI");
    expect(initials("")).toBe("?");
    expect(pluralize(1, "task")).toBe("1 task");
    expect(pluralize(3, "task")).toBe("3 tasks");
    expect(pluralize(2, "entry", "entries")).toBe("2 entries");
  });

  it("joins class names", () => {
    expect(cx("a", false, null, "b", undefined)).toBe("a b");
    expect(cx()).toBe("");
  });
});
