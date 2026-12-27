import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALERT_OPERATORS,
  DEFAULT_CONDITIONS,
  alertsApi,
  buildDeliveriesQuery,
  buildRulesQuery,
  conditionByKey,
  deliveryStatusLabel,
  deliveryTone,
  formatDryRunSummary,
  formatThresholdExpression,
  isValidFiniteThreshold,
  isValidWebhookUrlInput,
  operatorLabel,
  operatorSymbol,
} from "./alerts";

const EXPECTED_KEYS = [
  "agent_offline_count",
  "stale_agent_count",
  "directive_pending_count",
  "directive_oldest_wait_minutes",
  "task_stuck_count",
  "approval_pending_count",
  "approval_oldest_wait_hours",
  "unassigned_queued_tasks",
];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("condition and operator metadata", () => {
  it("ships a fallback registry matching all eight backend condition keys", () => {
    expect(DEFAULT_CONDITIONS.map((item) => item.key).sort()).toEqual([...EXPECTED_KEYS].sort());
    expect(DEFAULT_CONDITIONS).toHaveLength(8);
    for (const item of DEFAULT_CONDITIONS) {
      expect(item.label).toBeTruthy();
      expect(item.unit).toBeTruthy();
      expect(ALERT_OPERATORS).toContain(item.default_operator);
      expect(isValidFiniteThreshold(item.default_threshold)).toBe(true);
      expect(typeof item.needs_agent).toBe("boolean");
      expect(item.fields_help.length).toBeGreaterThan(5);
    }
    expect(conditionByKey("task_stuck_count")?.default_threshold).toBe(1);
    expect(conditionByKey("unassigned_queued_tasks")?.default_operator).toBe("gt");
    expect(conditionByKey("not-a-condition")).toBeUndefined();
  });

  it("formats operator symbols, labels and threshold expressions", () => {
    expect(ALERT_OPERATORS).toEqual(["gt", "gte", "lt", "lte", "eq"]);
    expect(operatorSymbol("gte")).toBe(">=");
    expect(operatorSymbol("lt")).toBe("<");
    expect(operatorLabel("gt")).toBe("Greater than (>)");
    expect(operatorLabel("eq")).toContain("Equal to");
    expect(formatThresholdExpression("agent_offline_count", "gte", 2)).toBe(">= 2 agents");
    expect(formatThresholdExpression("directive_oldest_wait_minutes", "gt", 15)).toBe("> 15 minutes");
    expect(formatThresholdExpression("task_stuck_count", "gte", 1)).toBe(">= 1 tasks");
  });

  it("validates finite thresholds and rejects blanks, NaN and Infinity", () => {
    expect(isValidFiniteThreshold(0)).toBe(true);
    expect(isValidFiniteThreshold("-2.5")).toBe(true);
    expect(isValidFiniteThreshold("1e3")).toBe(true);
    expect(isValidFiniteThreshold("")).toBe(false);
    expect(isValidFiniteThreshold("   ")).toBe(false);
    expect(isValidFiniteThreshold("abc")).toBe(false);
    expect(isValidFiniteThreshold(Number.NaN)).toBe(false);
    expect(isValidFiniteThreshold("Infinity")).toBe(false);
    expect(isValidFiniteThreshold(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(isValidFiniteThreshold(null)).toBe(false);
    expect(isValidFiniteThreshold(undefined)).toBe(false);
  });

  it("checks webhook URL input safety while allowing local and LAN URLs", () => {
    expect(isValidWebhookUrlInput("")).toBe(true);
    expect(isValidWebhookUrlInput("http://127.0.0.1:5678/hook")).toBe(true);
    expect(isValidWebhookUrlInput("http://192.168.1.10/webhook")).toBe(true);
    expect(isValidWebhookUrlInput("https://hooks.example.com/x")).toBe(true);
    expect(isValidWebhookUrlInput("file:///etc/passwd")).toBe(false);
    expect(isValidWebhookUrlInput("ftp://example.com/x")).toBe(false);
    expect(isValidWebhookUrlInput("http://user:pass@example.com/x")).toBe(false);
    expect(isValidWebhookUrlInput("http://169.254.169.254/latest")).toBe(false);
    expect(isValidWebhookUrlInput("http://metadata.google.internal/x")).toBe(false);
    expect(isValidWebhookUrlInput("https://example.com/x#frag")).toBe(false);
  });
});

describe("dry-run and delivery presentation helpers", () => {
  it("uses server explanation when present and falls back cleanly when absent", () => {
    expect(formatDryRunSummary({ explanation: "Observed 3 pending directives >= threshold 2; condition would fire." })).toBe(
      "Observed 3 pending directives >= threshold 2; condition would fire.",
    );
    expect(
      formatDryRunSummary({
        explanation: "  ",
        observed_value: 4,
        operator: "gte",
        threshold: 2,
        matched: true,
      }),
    ).toBe("Observed 4 (operator >= threshold 2); condition would fire.");
    expect(formatDryRunSummary({ explanation: "", matched: false })).toBe("Dry-run finished: condition would not fire.");
    expect(formatDryRunSummary(null)).toBe("No dry-run result yet.");
  });

  it("maps delivery statuses to badge tones and readable labels", () => {
    expect(deliveryTone("sent")).toBe("accent");
    expect(deliveryTone("logged")).toBe("accent");
    expect(deliveryTone("suppressed_cooldown")).toBe("amber");
    expect(deliveryTone("failed")).toBe("rose");
    expect(deliveryTone("dry_run")).toBe("neutral");
    expect(deliveryTone("unknown")).toBe("neutral");
    expect(deliveryStatusLabel("suppressed_cooldown")).toBe("Suppressed (cooldown)");
    expect(deliveryStatusLabel("sent")).toBe("Sent");
  });
});

describe("URL builders and typed API client", () => {
  it("builds encoded query strings without empty parameters", () => {
    expect(buildRulesQuery()).toBe("/api/mc/alerts/rules");
    expect(buildRulesQuery({ enabled: true })).toBe("/api/mc/alerts/rules?enabled=true");
    expect(buildRulesQuery({ enabled: false })).toBe("/api/mc/alerts/rules?enabled=false");
    expect(buildDeliveriesQuery()).toBe("/api/mc/alerts/deliveries?limit=50&offset=0");
    expect(buildDeliveriesQuery({ rule_id: "r 1", limit: 10, offset: 20 })).toBe(
      "/api/mc/alerts/deliveries?rule_id=r%201&limit=10&offset=20",
    );
    expect(buildDeliveriesQuery({ rule_id: "", limit: 0, offset: -3 })).toBe(
      "/api/mc/alerts/deliveries?limit=50&offset=0",
    );
  });

  it("calls rule CRUD, dry-run, evaluate and delivery endpoints with expected methods and bodies", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body as string | undefined });
        if (init?.method === "DELETE") return new Response(null, { status: 204 });
        return new Response(JSON.stringify({ ok: true, items: [], total: 0, matched: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    await alertsApi.conditions();
    await alertsApi.listRules({ enabled: true });
    await alertsApi.getRule("rule/1");
    await alertsApi.createRule({ name: "A", condition: "agent_offline_count" });
    await alertsApi.updateRule("rule/1", { enabled: false });
    await alertsApi.deleteRule("rule/1");
    await alertsApi.dryRun({ condition: "agent_offline_count", threshold: 2 });
    await alertsApi.dryRunRule("rule/1");
    await alertsApi.evaluate(["r1", "r2"]);
    await alertsApi.testWebhook("rule/1");
    await alertsApi.deliveries({ rule_id: "r1", limit: 5, offset: 5 });

    expect(calls.map((c) => [c.method, c.url.replace(/^https?:\/\/[^/]+/, "")])).toEqual([
      ["GET", "/api/mc/alerts/conditions"],
      ["GET", "/api/mc/alerts/rules?enabled=true"],
      ["GET", "/api/mc/alerts/rules/rule%2F1"],
      ["POST", "/api/mc/alerts/rules"],
      ["PATCH", "/api/mc/alerts/rules/rule%2F1"],
      ["DELETE", "/api/mc/alerts/rules/rule%2F1"],
      ["POST", "/api/mc/alerts/dry-run"],
      ["POST", "/api/mc/alerts/rules/rule%2F1/dry-run"],
      ["POST", "/api/mc/alerts/evaluate"],
      ["POST", "/api/mc/alerts/rules/rule%2F1/test-webhook"],
      ["GET", "/api/mc/alerts/deliveries?rule_id=r1&limit=5&offset=5"],
    ]);
    expect(JSON.parse(calls[3].body ?? "{}")).toEqual({ name: "A", condition: "agent_offline_count" });
    expect(JSON.parse(calls[8].body ?? "{}")).toEqual({ rule_ids: ["r1", "r2"] });
  });

  it("surfaces API validation errors through apiFetch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ detail: "Webhook URL scheme must be http or https" }), {
          status: 422,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await expect(
      alertsApi.createRule({ name: "Bad", condition: "agent_offline_count", webhook_url: "file:///x" }),
    ).rejects.toMatchObject({ status: 422, message: "Webhook URL scheme must be http or https" });
  });
});
