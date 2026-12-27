import { NAV_ITEMS } from "./navigation";

export interface PaletteItem {
  id: string;
  kind: "page" | "project" | "task" | "agent";
  title: string;
  subtitle?: string;
  href: string;
  keywords?: string;
}

export interface PalettePage {
  title: string;
  href: string;
  keywords?: string;
}

const EXTRA_STATIC_PAGES: readonly PalettePage[] = [
  { title: "Approval history", href: "/approvals/history", keywords: "approvals decisions history" },
  { title: "Documentation reference", href: "/docs/reference", keywords: "api reference manual docs" },
  { title: "Onboarding", href: "/onboarding", keywords: "pairing setup connect" },
];

const PAGE_KEYWORDS: Record<string, string> = {
  "/": "home dashboard",
  "/board": "board kanban",
  "/messages": "messages chat",
  "/workflow-dag": "workflow dag",
  "/retrieval": "retrieval vector search",
  "/workers": "workers roster",
  "/settings/coordinator-integrations": "chatgpt secure mcp tunnel",
};

/** Complete static route index: sidebar NAV_ITEMS plus non-sidebar static pages. */
export const DEFAULT_PALETTE_PAGES: PalettePage[] = [
  ...NAV_ITEMS.map((item) => ({
    title: item.label,
    href: item.href,
    keywords: `${item.group} ${PAGE_KEYWORDS[item.href] ?? ""}`.trim(),
  })),
  ...EXTRA_STATIC_PAGES,
];

export function buildPaletteItems(
  pages: { title: string; href: string; keywords?: string }[],
  projects: { id: string; name: string }[],
  tasks: { id: string; title: string; status: string }[],
  agents: { id: string; name: string; role?: string | null }[],
): PaletteItem[] {
  const pageItems: PaletteItem[] = pages.map((page) => ({
    id: `page:${page.href}`,
    kind: "page",
    title: page.title,
    subtitle: "Page",
    href: page.href,
    keywords: `navigation ${page.title} ${page.keywords ?? ""}`.trim(),
  }));

  const projectItems: PaletteItem[] = projects.map((project) => ({
    id: `project:${project.id}`,
    kind: "project",
    title: project.name,
    subtitle: "Project",
    href: `/projects/${project.id}`,
    keywords: "project projects",
  }));

  const taskItems: PaletteItem[] = tasks.map((task) => ({
    id: `task:${task.id}`,
    kind: "task",
    title: task.title,
    subtitle: task.status,
    href: `/tasks/${task.id}`,
    keywords: `task tasks ${task.status}`,
  }));

  const agentItems: PaletteItem[] = agents.map((agent) => ({
    id: `agent:${agent.id}`,
    kind: "agent",
    title: agent.name,
    subtitle: agent.role || "Agent",
    href: `/messages?agent_id=${agent.id}`,
    keywords: `agent agents ${agent.role ?? ""}`.trim(),
  }));

  return [...pageItems, ...projectItems, ...taskItems, ...agentItems];
}

export function filterPaletteItems(
  items: PaletteItem[],
  query: string,
  limit: number = 30,
): PaletteItem[] {
  const safeLimit = Math.max(0, limit);
  if (safeLimit === 0) return [];
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, safeLimit);

  const matches: Array<{ item: PaletteItem; rank: number; index: number }> = [];
  items.forEach((item, index) => {
    const title = item.title.toLowerCase();
    const subtitle = (item.subtitle ?? "").toLowerCase();
    const keywords = (item.keywords ?? "").toLowerCase();
    if (!title.includes(q) && !subtitle.includes(q) && !keywords.includes(q)) return;
    const rank = title.startsWith(q) ? 0 : title.includes(q) ? 1 : 2;
    matches.push({ item, rank, index });
  });

  matches.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return matches.slice(0, safeLimit).map((entry) => entry.item);
}
