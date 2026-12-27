import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { OSS_GUIDES } from "./ossGuidesData";

const BANNED: RegExp[] = [
  /\bStripe\b|\bCreem\b|\bPolar\b|\bPayPal\b/i,
  /privaterouter\//,
  /\bAIMC\b|\bT1\b|\bW33\b/,
  /\b192\.168\.\d+\.\d+|\b10\.\d+\.\d+\.\d+|\b172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+\b/,
  /[«»]/,
  /(?:sk|mcp)[-_][A-Za-z0-9]{20,}/,
  /\bobviously\b/i,
];

describe("OSS human guides hygiene and image assets", () => {
  it("contains zero forbidden internal, payment or secret strings", () => {
    const blob = JSON.stringify(OSS_GUIDES);
    for (const re of BANNED) {
      expect(re.test(blob), `banned pattern matched: ${re}`).toBe(false);
    }
  });

  it("every referenced WebP screenshot exists under public/ and is non-empty", () => {
    const webRoot = process.cwd();
    const seenPaths = new Set<string>();
    for (const g of OSS_GUIDES) {
      for (const st of g.steps) {
        seenPaths.add(st.image);
        const p = resolve(webRoot, "public" + st.image);
        expect(existsSync(p), `missing screenshot asset ${p}`).toBe(true);
        if (existsSync(p)) {
          expect(statSync(p).size, `tiny screenshot asset ${p}`).toBeGreaterThan(2000);
        }
      }
    }
    expect(seenPaths.size).toBeGreaterThanOrEqual(4);
  });
});
