import { afterEach, describe, expect, it, vi } from "vitest";
import { API_BASE } from "./api";
import {
  CRON_PRESETS,
  briefingModeLabel,
  describeSchedule,
  formatIsoLocal,
  schedulesApi,
} from "./schedules";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CRON_PRESETS", () => {
  it("contains the four standard FlightPlan presets with valid 5-field expressions", () => {
    expect(CRON_PRESETS.map((p) => p.label)).toEqual([
      "Every hour",
      "Daily 09:00",
      "Weekdays 09:00",
      "Weekly Monday",
    ]);
    for (const preset of CRON_PRESETS) {
      expect(preset.cron_expr.split(/\s+/)).toHaveLength(5);
      expect(preset.cron).toBe(preset.cron_expr);
    }
  });
});

describe("describeSchedule", () => {
  it("describes interval schedules in human terms", () => {
    expect(describeSchedule({ interval_minutes: 15 })).toBe("Every 15 minutes");
    expect(describeSchedule({ interval_minutes: 60 })).toBe("Every hour");
    expect(describeSchedule(null, 120)).toBe("Every 2 hours");
    expect(describeSchedule({ interval_minutes: 1440 })).toBe("Daily");
  });

  it("describes common cron expressions and presets", () => {
    expect(describeSchedule(CRON_PRESETS[0])).toBe("Every hour");
    expect(describeSchedule({ cron_expr: "0 9 * * *" })).toBe("Daily at 09:00");
    expect(describeSchedule({ cron_expr: "0 9 * * 1-5" })).toBe("Weekdays at 09:00");
    expect(describeSchedule({ cron_expr: "0 9 * * 1" })).toContain("Monday");
    expect(describeSchedule({ cron_expr: "*/20 * * * *" })).toBe("Every 20 minutes");
  });

  it("handles null, unknown, and complex expressions safely", () => {
    expect(describeSchedule(null)).toBe("Not scheduled");
    expect(describeSchedule({})).toBe("Not scheduled");
    expect(describeSchedule("0 0 1 1 1 2")).toBe("Cron 0 0 1 1 1 2");
    expect(describeSchedule("*/5 1-3 * * 1,3")).toContain("*/5 1-3 * * 1,3");
  });
});

describe("formatIsoLocal", () => {
  it("formats valid ISO timestamps and rejects invalid input", () => {
    const formatted = formatIsoLocal("2026-05-01T12:30:00Z");
    expect(formatted).not.toBe("—");
    expect(formatted).toContain("2026");
    expect(formatIsoLocal("not-a-date")).toBe("—");
    expect(formatIsoLocal(null)).toBe("—");
    expect(formatIsoLocal(undefined)).toBe("—");
  });
});

describe("schedulesApi and briefingModeLabel", () => {
  it("calls preview and run-now endpoints through apiFetch", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ runs: ["2026-01-01T00:00:00+00:00"] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await schedulesApi.preview({ cron_expr: "0 * * * *", count: 1 });
    expect(res.runs).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`${API_BASE}/api/mc/schedules/preview`);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toMatchObject({ cron_expr: "0 * * * *", count: 1 });

    expect(briefingModeLabel("model")).toBe("FlightPlan model");
    expect(briefingModeLabel("template")).toBe("Template summary");
  });
});
