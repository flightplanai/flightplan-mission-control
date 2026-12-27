import { describe, expect, it } from "vitest";
import {
  buildChannelPayload,
  channelPreviewText,
  csvDownloadFilename,
  emitResultText,
  eventLabel,
  formatReportCurrency,
  reportDownloadFilename,
  scrubNotificationText,
} from "./opsReports";

describe("opsReports helpers", () => {
  it("buildChannelPayload omits url on telegram and chat_id on other kinds", () => {
    const tg = buildChannelPayload({
      name: "  Ops TG  ",
      kind: "telegram",
      url: "https://should-not-be-sent.example/hook",
      chat_id: " -100123 ",
      events: ["budget.exceeded", "budget.exceeded"],
      project_id: "",
    });
    expect("url" in tg).toBe(false);
    expect(tg.chat_id).toBe("-100123");
    expect(tg.name).toBe("Ops TG");
    expect(tg.events).toEqual(["budget.exceeded"]);
    expect(tg.project_id).toBeNull();

    const slack = buildChannelPayload({
      name: "Slack Ops",
      kind: "slack",
      url: "  https://hooks.slack.com/services/T/B/secret  ",
      chat_id: "12345",
      events: ["*"],
      project_id: "proj-1",
    });
    expect("chat_id" in slack).toBe(false);
    expect(slack.url).toBe("https://hooks.slack.com/services/T/B/secret");
    expect(slack.project_id).toBe("proj-1");
  });

  it("channelPreviewText formats dry-run, success, failure and missing-token states safely", () => {
    expect(channelPreviewText({ dry_run: true, would_send: true, ok: true, preview: { kind: "slack" } })).toBe(
      "Dry run — would deliver via slack",
    );
    const missing = channelPreviewText(
      {
        dry_run: true,
        would_send: false,
        ok: true,
        message: "Server env FMC_TELEGRAM_BOT_TOKEN is not configured",
        preview: { kind: "telegram", url: "https://api.telegram.org/bot***" },
      },
      "telegram",
    );
    expect(missing).toContain("FMC_TELEGRAM_BOT_TOKEN");
    expect(missing).not.toContain("api.telegram.org/bot");

    expect(
      channelPreviewText({ dry_run: false, ok: true, summary: "ok 200", status_code: 200 }, "webhook"),
    ).toBe("Delivered via webhook — ok 200");

    const fail = channelPreviewText(
      { dry_run: false, ok: false, summary: "network_error", message: "failed https://hooks.slack.com/services/SECRET" },
      "slack",
    );
    expect(fail).not.toContain("hooks.slack.com");
    expect(fail).not.toContain("SECRET");

    expect(channelPreviewText({ detail: "Server env FMC_TELEGRAM_BOT_TOKEN is not configured" })).toContain(
      "FMC_TELEGRAM_BOT_TOKEN",
    );
  });

  it("emitResultText summarizes match preview and delivery counts", () => {
    expect(emitResultText({ event: "operator.test", dry_run: true, matching_channels: 2 })).toContain(
      "2 matching enabled channels",
    );
    expect(
      emitResultText({
        event: "operator.test",
        dry_run: false,
        delivered: 1,
        attempted: 2,
        results: [
          { channel_id: "1", name: "A", ok: true },
          { channel_id: "2", name: "B", ok: false, summary: "failed 502" },
        ],
      }),
    ).toContain("1 of 2");
  });

  it("formatReportCurrency keeps tiny spend visible and formats normal amounts to 2 decimals", () => {
    expect(formatReportCurrency(0.0004)).toBe("$0.0004");
    expect(formatReportCurrency(0.005)).toBe("$0.005");
    expect(formatReportCurrency(0.25)).toBe("$0.25");
    expect(formatReportCurrency(12.5)).toBe("$12.50");
    expect(formatReportCurrency(1234.5)).toBe("$1,234.50");
    expect(formatReportCurrency(0)).toBe("$0.00");
    expect(formatReportCurrency(null)).toBe("$0.00");
  });

  it("download filename helpers are deterministic and safe", () => {
    expect(csvDownloadFilename(7)).toBe("operator-report-7d.csv");
    expect(csvDownloadFilename(0)).toBe("operator-report-7d.csv");
    expect(reportDownloadFilename(30, "html")).toBe("operator-report-30d.html");
    expect(reportDownloadFilename(30, "json")).toBe("operator-report-30d.json");
  });

  it("labels and scrubbing helpers avoid leaking endpoints", () => {
    expect(eventLabel("*")).toBe("All events");
    expect(eventLabel("budget.exceeded")).toBe("Budget exceeded");
    expect(scrubNotificationText("Post https://hooks.slack.com/services/T/X/token failed")).not.toContain(
      "SECRET",
    );
    expect(scrubNotificationText("bot123456:ABCdef_SECRET")).toBe("bot***");
  });
});
