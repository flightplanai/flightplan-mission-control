import { describe, expect, it } from "vitest";
import {
  barHeights,
  formatTokens,
  formatUsd,
  limitUtilization,
  policyStatusLabel,
  projectMonthSpend,
  shortDayLabel,
  validateBudgetForm,
  webhookResultText,
} from "./budgets";

describe("budgets pure helpers", () => {
  it("formatUsd formats normal amounts with 2 decimals and tiny spend with up to 4 decimals", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(12.5)).toBe("$12.50");
    expect(formatUsd(1234.567)).toBe("$1,234.57");
    expect(formatUsd(0.000441)).toBe("$0.0004");
    expect(formatUsd(0.0042)).toBe("$0.0042");
    expect(formatUsd(null)).toBe("$0.00");
    expect(formatUsd(Number.NaN)).toBe("$0.00");
  });

  it("formatTokens formats grouped counts", () => {
    expect(formatTokens(1500000)).toBe("1,500,000");
    expect(formatTokens(null)).toBe("0");
  });

  it("limitUtilization picks binding limit and max ratio", () => {
    const u = limitUtilization({
      daily_limit_usd: 100,
      monthly_limit_usd: 1000,
      daily_token_limit: 10000,
      monthly_token_limit: null,
      daily_used_usd: 25,
      monthly_used_usd: 950,
      daily_tokens: 9000,
      monthly_tokens: 100,
    });
    expect(u.ratio).toBeCloseTo(0.95);
    expect(u.label).toBe("Monthly spend");
    expect(u.percent).toBe(95);
    // daily tokens ratio 0.9 ties; strictly higher wins
    const u2 = limitUtilization({
      daily_limit_usd: 10,
      monthly_limit_usd: null,
      daily_token_limit: 1000,
      monthly_token_limit: null,
      daily_used_usd: 5,
      daily_tokens: 500,
    } as never);
    expect(u2.label).toBe("Daily spend");
    const tokensWin = limitUtilization({
      daily_limit_usd: 100,
      monthly_limit_usd: null,
      daily_token_limit: 1000,
      monthly_token_limit: null,
      daily_used_usd: 50,
      daily_tokens: 950,
    } as never);
    expect(tokensWin.label).toBe("Daily tokens");
    expect(tokensWin.ratio).toBeCloseTo(0.95);

    const empty = limitUtilization({ daily_limit_usd: null, monthly_limit_usd: null } as never);
    expect(empty.ratio).toBe(0);
  });

  it("policyStatusLabel returns Exceeded / Warning / OK", () => {
    expect(policyStatusLabel({ exceeded: true })).toBe("Exceeded");
    expect(policyStatusLabel({ exceeded: false, warning: true })).toBe("Warning");
    expect(policyStatusLabel({ exceeded: false, warning: false })).toBe("OK");
    expect(policyStatusLabel({ status: "exceeded" })).toBe("Exceeded");
    expect(
      policyStatusLabel({
        id: "1", name: "a", scope_type: "project", scope_id: "p", enabled: true,
        daily_limit_usd: 1, monthly_limit_usd: null, daily_token_limit: null, monthly_token_limit: null, action_on_exceed: "pause",
        status: { exceeded: false, warning: true },
      }),
    ).toBe("Warning");
  });

  it("barHeights handles zero days and enforces min 2px for non-zero spend", () => {
    expect(barHeights([])).toEqual([]);
    expect(barHeights([{ date: "a", cost_usd: 0, tokens: 0 }, { date: "b", cost_usd: 0, tokens: 0 }], 100)).toEqual([0, 0]);
    const heights = barHeights(
      [
        { date: "a", cost_usd: 0, tokens: 0 },
        { date: "b", cost_usd: 10, tokens: 0 },
        { date: "c", cost_usd: 0.0001, tokens: 0 },
      ],
      100,
    );
    expect(heights[0]).toBe(0);
    expect(heights[1]).toBe(100);
    expect(heights[2]).toBe(2);
    expect(barHeights([5, 10], 80)).toEqual([40, 80]);
  });

  it("shortDayLabel formats ISO dates without timezone drift", () => {
    expect(shortDayLabel("2026-12-04")).toBe("12/04");
  });

  it("projectMonthSpend projects mid-month spend linearly", () => {
    // June 15 12:00 UTC -> 14.5 days elapsed of 30 -> 14.5 * 2 = 29 spent -> 60 projected
    const p = projectMonthSpend(29, new Date("2026-06-15T12:00:00Z"));
    expect(p).toBeCloseTo(60);
  });

  it("validateBudgetForm enforces name, scope and at least one positive limit", () => {
    const base = {
      name: "Daily cap",
      scope_type: "project",
      scope_id: "p1",
      daily_limit_usd: "10",
      monthly_limit_usd: "",
      daily_token_limit: "",
      monthly_token_limit: "",
      action_on_exceed: "pause",
      alert_webhook_url: "",
    };
    expect(validateBudgetForm(base)).toBeNull();
    expect(validateBudgetForm({ ...base, name: "  " })).toMatch(/name/i);
    expect(validateBudgetForm({ ...base, scope_id: "" })).toMatch(/project or agent/i);
    expect(
      validateBudgetForm({ ...base, daily_limit_usd: "", monthly_limit_usd: "0", daily_token_limit: "0" }),
    ).toBe("At least one positive budget limit is required");
    expect(validateBudgetForm({ ...base, daily_limit_usd: "-3" })).toMatch(/non-negative/);
    expect(validateBudgetForm({ ...base, daily_token_limit: "1.5" })).toMatch(/whole number/);
    expect(validateBudgetForm({ ...base, alert_webhook_url: "ftp://example.com" })).toMatch(/http/);
  });

  it("webhookResultText summarizes dry-run and live results without query secrets", () => {
    expect(webhookResultText({ dry_run: true, would_send: true, url_host: "hooks.example.com" })).toContain(
      "hooks.example.com",
    );
    const secretResult = {
      dry_run: true,
      would_send: true,
      url_host: "hooks.example.com",
      payload: { token: "secret" },
      url: "https://hooks.example.com/x?token=secret",
    };
    expect(webhookResultText(secretResult)).not.toContain("secret");
    expect(webhookResultText({ dry_run: false, ok: false, status_code: 502 })).toContain("502");
    expect(webhookResultText({ dry_run: true, would_send: false, message: "No alert webhook configured on this budget" })).toBe(
      "No alert webhook configured on this budget",
    );
  });
});
