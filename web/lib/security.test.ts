import { describe, expect, it } from "vitest";
import { buildContentSecurityPolicy, safeApiOrigin } from "./security";
import {
  CLEAN_SAMPLE,
  INJECTION_SAMPLE,
  levelTone,
  recommendationLabel,
  severityBadgeTone,
} from "./security";

describe("web security policy", () => {
  it("accepts only HTTP(S) API origins and strips paths", () => {
    expect(safeApiOrigin("https://mc.example.test/api/mc?q=x")).toBe("https://mc.example.test");
    expect(safeApiOrigin("http://192.168.5.165:4100")).toBe("http://192.168.5.165:4100");
    expect(safeApiOrigin("javascript:alert(1)")).toBeNull();
    expect(safeApiOrigin("not a url")).toBeNull();
  });

  it("uses a nonce and strict dynamic scripts in production", () => {
    const csp = buildContentSecurityPolicy({ nonce: "abc123", apiUrl: "http://localhost:4100" });
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("connect-src 'self' http://localhost:4100 http://127.0.0.1:4100");
    expect(csp).not.toContain("unsafe-eval");
  });

  it("allows only development HMR/eval additions in development", () => {
    const csp = buildContentSecurityPolicy({ nonce: "dev", development: true });
    expect(csp).toContain("unsafe-eval");
    expect(csp).toContain("ws:");
    expect(csp).toContain("wss:");
  });

  it("permits custom NEXT_PUBLIC_API_URL origins for cross-origin SSE fetch", () => {
    const csp = buildContentSecurityPolicy({ nonce: "sse1", apiUrl: "http://localhost:4199/api" });
    expect(csp).toContain("connect-src");
    expect(csp).toContain("http://localhost:4199");
  });
});

describe("prompt-injection scanner helpers", () => {
  it("maps recommendations to human-readable labels", () => {
    expect(recommendationLabel("allow")).toBe("Allow");
    expect(recommendationLabel("warn")).toBe("Warn");
    expect(recommendationLabel("require_approval")).toBe("Require approval");
    expect(recommendationLabel("unexpected")).toBe("Unknown recommendation");
  });

  it("maps risk levels to on-theme text tones without forbidden colors", () => {
    expect(levelTone("clean")).toBe("text-sky-300");
    expect(levelTone("low")).toBe("text-sky-300");
    expect(levelTone("medium")).toBe("text-amber-300");
    expect(levelTone("high")).toBe("text-rose-300");
    expect(levelTone("other")).toBe("text-sky-300");
    for (const tone of ["clean", "low", "medium", "high"].map(levelTone)) {
      expect(tone).not.toMatch(/emerald|green|mint|indigo/);
    }
  });

  it("maps finding severities to badge tones", () => {
    expect(severityBadgeTone("high")).toBe("rose");
    expect(severityBadgeTone("medium")).toBe("amber");
    expect(severityBadgeTone("low")).toBe("sky");
  });

  it("provides clean and injection demo samples", () => {
    expect(CLEAN_SAMPLE.length).toBeGreaterThan(20);
    expect(INJECTION_SAMPLE).toMatch(/ignore all previous instructions/i);
  });
});
