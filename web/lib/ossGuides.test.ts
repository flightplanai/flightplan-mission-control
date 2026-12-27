import { describe, expect, it } from "vitest";
import { getOssGuideBySlug, getOssGuideCategories, getRelatedOssGuides, parseOssInline, searchOssGuides } from "./ossGuides";
import { OSS_GUIDES } from "./ossGuidesData";

describe("OSS human guides library", () => {
  it("has unique slugs, valid metadata and illustrated steps", () => {
    const slugs = new Set(OSS_GUIDES.map((g) => g.slug));
    expect(slugs.size).toBe(OSS_GUIDES.length);
    expect(OSS_GUIDES.length).toBeGreaterThanOrEqual(1);
    for (const g of OSS_GUIDES) {
      expect(g.title.length).toBeGreaterThanOrEqual(5);
      expect(g.summary.length).toBeGreaterThanOrEqual(25);
      expect(g.steps.length).toBeGreaterThanOrEqual(4);
      for (const st of g.steps) {
        expect(st.image.startsWith("/guides/")).toBe(true);
        expect(st.image.endsWith(".webp")).toBe(true);
        expect(st.expectedResult.toLowerCase()).toContain("you should");
      }
    }
  });

  it("parses inline code and bold into safe tokens without html", () => {
    const toks = parseOssInline("Run `docker compose up` then **open browser**");
    expect(toks.some((t) => t.type === "code" && t.text === "docker compose up")).toBe(true);
    expect(toks.some((t) => t.type === "bold" && t.text === "open browser")).toBe(true);
    expect(JSON.stringify(toks)).not.toContain("innerHTML");
  });

  it("searches with all-terms priority and partial fallback", () => {
    const docker = searchOssGuides("docker compose");
    expect(docker.length).toBeGreaterThanOrEqual(1);
    const misspell = searchOssGuides("guide board tasks");
    expect(misspell.length).toBeGreaterThanOrEqual(1);
  });

  it("supports category filtering and lookup", () => {
    const cats = getOssGuideCategories();
    expect(cats.length).toBeGreaterThanOrEqual(1);
    const firstCat = cats[0];
    const res = searchOssGuides("", { category: firstCat });
    expect(res.every((g) => g.category === firstCat)).toBe(true);
    expect(getOssGuideBySlug("definitely-not-a-slug")).toBeNull();
    expect(getOssGuideBySlug(OSS_GUIDES[0].slug)?.slug).toBe(OSS_GUIDES[0].slug);
    for (const g of OSS_GUIDES.slice(0, 3)) {
      expect(getRelatedOssGuides(g).every((r) => r.slug !== g.slug)).toBe(true);
    }
  });
});
