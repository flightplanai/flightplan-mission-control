import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MESSAGES, getLocale, setLocale, t, type Locale } from "./i18n";

function shellLabels(): string[] {
  const source = readFileSync(path.resolve(__dirname, "navigation.ts"), "utf8");
  const matches = [...source.matchAll(/label:\s*"([^"]+)"/g)].map((m) => m[1]);
  return Array.from(new Set(matches));
}

afterEach(() => {
  setLocale("en");
});

describe("i18n", () => {
  it("translates every AppShell nav group and item label in es, de and fr", () => {
    const labels = shellLabels();
    expect(labels.length).toBeGreaterThan(35);
    for (const label of labels) {
      for (const locale of ["es", "de", "fr"] as const) {
        const translated = MESSAGES[locale][label];
        expect(typeof translated, `${locale} missing ${label}`).toBe("string");
        expect(translated.trim().length, `${locale} empty ${label}`).toBeGreaterThan(0);
        expect(t(label, label, locale)).toBe(translated);
      }
    }
  });

  it("falls back to fallback or key when translation is missing and for English", () => {
    expect(t("Missing key", "Fallback label", "es")).toBe("Fallback label");
    expect(t("Missing key", undefined, "fr")).toBe("Missing key");
    expect(t("Overview", "Custom overview", "en")).toBe("Custom overview");
    expect(t("Overview", "Custom overview", "es")).toBe(MESSAGES.es.Overview);
  });

  it("switches active locale via setLocale in node", () => {
    expect(getLocale()).toBe("en");
    setLocale("de");
    expect(getLocale()).toBe("de");
    expect(t("Overview")).toBe("Übersicht");
    setLocale("fr");
    expect(t("System")).toBe("Système");
    setLocale("invalid" as Locale);
    expect(getLocale()).toBe("fr");
    setLocale("en");
    expect(t("Overview")).toBe("Overview");
  });
});
