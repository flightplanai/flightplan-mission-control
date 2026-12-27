import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PALETTE_PAGES,
  buildPaletteItems,
  filterPaletteItems,
  type PaletteItem,
} from "./commandPalette";
import { NAV_ITEMS } from "./navigation";

describe("commandPalette", () => {
  it("builds items with formatted hrefs for pages, projects, tasks and agents", () => {
    const items = buildPaletteItems(
      [{ title: "System", href: "/system" }],
      [{ id: "p1", name: "Apollo" }],
      [{ id: "t1", title: "Deploy rocket", status: "queued" }],
      [{ id: "a1", name: "Scout", role: "researcher" }],
    );

    expect(items.map((item) => item.kind)).toEqual(["page", "project", "task", "agent"]);
    expect(items[0]).toMatchObject({ title: "System", href: "/system" });
    expect(items[1].href).toBe("/projects/p1");
    expect(items[2].href).toBe("/tasks/t1");
    expect(items[2].subtitle).toBe("queued");
    expect(items[3].href).toBe("/messages?agent_id=a1");
    expect(items[3].subtitle).toBe("researcher");
  });

  it("ships all main routes in DEFAULT_PALETTE_PAGES", () => {
    const hrefs = DEFAULT_PALETTE_PAGES.map((p) => p.href);
    expect(hrefs).toEqual(
      expect.arrayContaining([
        "/",
        "/board",
        "/live",
        "/pipelines",
        "/approvals",
        "/reviews",
        "/schedules",
        "/standup",
        "/messages",
        "/directives",
        "/knowledge",
        "/office",
        "/skills",
        "/memory",
        "/security",
        "/system",
        "/usage",
        "/connect",
        "/settings/mcp",
      ]),
    );
  });

  it("returns pages first and respects limit for empty or whitespace query", () => {
    const items = buildPaletteItems(
      DEFAULT_PALETTE_PAGES.slice(0, 3),
      [{ id: "p1", name: "Apollo" }],
      [],
      [],
    );
    expect(filterPaletteItems(items, "").map((i) => i.kind)).toEqual([
      "page",
      "page",
      "page",
      "project",
    ]);
    expect(filterPaletteItems(items, "   ", 2)).toHaveLength(2);
    expect(filterPaletteItems(items, "", 0)).toEqual([]);
  });

  it("ranks title prefix before title substring before subtitle/keywords, preserving order", () => {
    const items: PaletteItem[] = [
      { id: "1", kind: "task", title: "Alpha task", href: "/tasks/1", keywords: "deploy" },
      { id: "2", kind: "page", title: "Deploy center", href: "/deploy", subtitle: "Page" },
      { id: "3", kind: "project", title: "Deployments", href: "/projects/3", subtitle: "Project" },
      { id: "4", kind: "project", title: "Orbit", href: "/projects/4", subtitle: "Deploy ops" },
      { id: "5", kind: "agent", title: "Builder", href: "/messages?agent_id=5", subtitle: "Deploy bot" },
    ];

    const result = filterPaletteItems(items, "  DEPLOY ");
    expect(result.map((i) => i.id)).toEqual(["2", "3", "1", "4", "5"]);
  });

  it("covers every static non-bare page route and finds omitted routes by name", () => {
    const appDir = resolve(__dirname, "../app");
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : entry.name === "page.tsx" ? [full] : [];
      });
    const staticRoutes = walk(appDir)
      .map((file) => {
        const rel = relative(appDir, join(file, "..")).split("\\").join("/");
        return rel === "" ? "/" : `/${rel}`;
      })
      .filter((route) => !route.includes("[") && route !== "/login" && route !== "/setup")
      .sort();

    expect(staticRoutes.length).toBeGreaterThan(40);
    const pageHrefs = DEFAULT_PALETTE_PAGES.map((page) => page.href);
    expect(new Set(pageHrefs).size).toBe(pageHrefs.length);
    expect([...pageHrefs].sort()).toEqual(staticRoutes);

    const items = buildPaletteItems(DEFAULT_PALETTE_PAGES, [], [], []);
    for (const [query, href] of [
      ["Budgets", "/budgets"],
      ["Blueprints", "/blueprints"],
      ["Artifacts", "/artifacts"],
      ["Audit log", "/audit"],
      ["Projects", "/projects"],
      ["Agents", "/agents"],
      ["Queue", "/queue"],
      ["Docs", "/docs"],
      ["Settings", "/settings"],
      ["Git workflows", "/git-workflows"],
      ["Workflow builder", "/workflow-dag"],
      ["Hybrid search", "/retrieval"],
      ["Reports", "/reports"],
    ] as const) {
      const results = filterPaletteItems(items, query);
      expect(results.some((item) => item.kind === "page" && item.href === href), query).toBe(true);
    }
  });

  it("matches plural category queries for agent entries too", () => {
    const items = buildPaletteItems([], [], [], [{ id: "a1", name: "Scout", role: "researcher" }]);
    expect(filterPaletteItems(items, "Agents").map((item) => item.id)).toContain("agent:a1");
  });

  it("links the combobox to the active option for assistive technology", () => {
    const src = readFileSync(resolve(__dirname, "../components/CommandPalette.tsx"), "utf8");
    expect(src).toContain("aria-activedescendant=");
    expect(src).toContain("palette-option-${filtered[activeIndex]");
  });

  it("derives palette pages from the same navigation source as the sidebar", () => {
    const shellSrc = readFileSync(resolve(__dirname, "../components/AppShell.tsx"), "utf8");
    expect(shellSrc).toContain('from "@/lib/navigation"');
    expect(shellSrc).toContain("NAV_ITEMS.filter");
    for (const item of NAV_ITEMS) {
      expect(DEFAULT_PALETTE_PAGES).toContainEqual(expect.objectContaining({ title: item.label, href: item.href }));
    }
  });

  it("limits non-empty matches", () => {
    const items: PaletteItem[] = Array.from({ length: 10 }, (_, i) => ({
      id: String(i),
      kind: "task",
      title: `Task ${i}`,
      href: `/tasks/${i}`,
    }));
    expect(filterPaletteItems(items, "task", 3)).toHaveLength(3);
  });
});
