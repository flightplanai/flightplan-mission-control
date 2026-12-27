import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const webRoot = fileURLToPath(new URL("../", import.meta.url));
const sourceExtensions = new Set([".css", ".ts", ".tsx"]);
const offThemeClass =
  /(?:^|[^\w-])(?:[a-z-]+:)*(?:bg|text|border|ring|ring-offset|outline|decoration|divide|accent|caret|fill|stroke|from|via|to)-(?:emerald|green|mint|indigo)(?:-\d{2,3}|\/|\b)/gi;
const offThemeToken = /--[\w-]*(?:emerald|green|mint|indigo)[\w-]*\s*:/gi;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(entryPath);
    return sourceExtensions.has(path.extname(entry.name)) ? [entryPath] : [];
  });
}

function offThemeMatches(source: string): string[] {
  return [...source.matchAll(offThemeClass), ...source.matchAll(offThemeToken)].map((match) =>
    match[0].trim(),
  );
}

describe("FlightPlan theme parity", () => {
  it("rejects off-theme color classes without matching ordinary prose", () => {
    expect(
      offThemeMatches(
        'hover:text-emerald-50 bg-green-500/10 ring-indigo-400 --mint-accent: 1 2 3;',
      ),
    ).toHaveLength(4);
    expect(offThemeMatches("Green deployment indicators are described in the documentation.")).toEqual([]);
  });

  it("keeps app and component source on the cyan and violet palette", () => {
    const violations = ["app", "components"].flatMap((directory) =>
      sourceFiles(path.join(webRoot, directory)).flatMap((file) => {
        const matches = offThemeMatches(readFileSync(file, "utf8"));
        return matches.map((match) => `${path.relative(webRoot, file)}: ${match}`);
      }),
    );

    expect(violations).toEqual([]);
  });

  it("uses the canonical FlightPlan surface and accent tokens", () => {
    const globals = readFileSync(path.join(webRoot, "app/globals.css"), "utf8");
    const expectedTokens = {
      bg: "5 10 24",
      midnight: "10 18 38",
      surface: "11 15 29",
      raised: "17 22 36",
      ink: "244 248 255",
      accent: "63 216 242",
    };

    for (const [token, value] of Object.entries(expectedTokens)) {
      expect(globals).toContain(`--${token}: ${value};`);
    }
    expect(globals).toContain("rgb(var(--accent) / 0.065)");
    expect(globals).toContain("rgb(var(--secondary) / 0.055)");
  });
});
