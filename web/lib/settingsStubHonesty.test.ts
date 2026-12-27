import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(resolve(__dirname, "..", rel), "utf8");

describe("settings and security stub honesty", () => {
  it("does not present unapplied instance settings or feature flags as functional controls", () => {
    const src = read("app/settings/page.tsx");
    expect(src).not.toContain("settings-instance-name");
    expect(src).not.toContain("settings-timezone");
    expect(src).not.toContain("Save feature flags");
    expect(src).not.toContain("saveFeatures");
    expect(src).not.toContain("settings-feature-");
    expect(src).not.toContain("Feature flags updated.");
    expect(src).not.toContain("Shown across the panel");
    expect(src).not.toContain("IANA timezone for display");
    expect(src).not.toContain("instance_name:");
    expect(src).not.toContain("timezone:");
    expect(src).not.toContain("features:");
    expect(src).toContain("default_model_provider:");
    expect(src).toContain("default_model_id:");
    expect(src).toContain("settings-save");
  });

  it("describes the docs guide destination accurately", () => {
    const src = read("app/settings/page.tsx");
    expect(src).not.toContain("Setup, API reference and operating notes for this release.");
  });

  it("never claims the browser microphone is restricted to voice routes", () => {
    const src = read("app/security/page.tsx");
    expect(src).not.toContain("Microphone restricted to voice routes only");
    expect(src).toContain("microphone=(self)");
    expect(src).toContain("all routes");
    expect(src).toContain("browser permission prompt");
  });
});
