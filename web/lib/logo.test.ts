import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));

describe("FlightPlan.ai updated Classic wing logo", () => {
  it("uses the canonical wing + FlightPlan.ai glyph lockup", () => {
    const src = readFileSync(`${root}/components/Logo.tsx`, "utf8");
    expect(src).toContain("M1 5C23 13 48 4 61 12");
    expect(src).toContain('INK = "#f3f7fc"');
    expect(src).toContain('ACCENT = "#68d9f3"');
    expect(src).toContain("fp-logo-in");
    expect(src).not.toContain("converging flight paths");
  });

  it("icon.svg matches the canonical winged favicon", () => {
    const icon = readFileSync(`${root}/app/icon.svg`, "utf8");
    expect(icon).toContain('viewBox="0 0 64 64"');
    expect(icon).toContain('stop-color="#326eff"');
    expect(icon).toContain("#3fd8f2");
  });
});
