import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const proxySource = () => readFileSync(fileURLToPath(new URL("../proxy.ts", import.meta.url)), "utf8");
const layoutSource = () => readFileSync(fileURLToPath(new URL("../app/layout.tsx", import.meta.url)), "utf8");

describe("Next proxy nonce propagation", () => {
  it("sends the same CSP to Next rendering and the browser response", () => {
    const source = proxySource();
    expect(source).toContain('requestHeaders.set("Content-Security-Policy", contentSecurityPolicy)');
    expect(source).toContain('response.headers.set("Content-Security-Policy", contentSecurityPolicy)');
    expect(source).toContain('requestHeaders.set("x-nonce", nonce)');
  });

  it("keeps the nonce-bearing shell dynamic instead of prerendered", () => {
    expect(layoutSource()).toContain('export const dynamic = "force-dynamic"');
  });
});

describe("microphone permissions policy", () => {
  it("allows microphone on self consistently across SPA navigations (browser enforces per-user prompt)", async () => {
    const { permissionsPolicyForPath } = await import("../proxy");
    expect(permissionsPolicyForPath("/voice")).toContain("microphone=(self)");
    expect(permissionsPolicyForPath("/voice/123")).toContain("microphone=(self)");
    expect(permissionsPolicyForPath("/")).toContain("microphone=(self)");
    expect(permissionsPolicyForPath("/messages")).toContain("microphone=(self)");
  });
});
