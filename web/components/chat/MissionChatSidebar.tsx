"use client";

import { useMemo, useRef, useState } from "react";
import { Bot, FolderKanban, Search } from "lucide-react";
import type { Agent, Project } from "@/lib/types";
import { cx, formatRelative, initials } from "@/lib/format";
import { Input } from "@/components/ui";
import { agentModelOrRole, presenceDotClass, presenceLabel } from "./chatUi";

export type ChatSidebarMode = "agents" | "projects";

export interface SidebarPreview {
  body: string;
  createdAt: string;
  outgoing?: boolean;
}

export function MissionChatSidebar({
  mode,
  onModeChange,
  agents,
  selectedAgentId,
  onSelectAgent,
  previews,
  projects,
  selectedProjectId,
  onSelectProject,
  className,
}: {
  mode: ChatSidebarMode;
  onModeChange: (mode: ChatSidebarMode) => void;
  agents: Agent[];
  selectedAgentId: string | null;
  onSelectAgent: (agentId: string) => void;
  previews: Record<string, SidebarPreview | undefined>;
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (projectId: string) => void;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  const shownAgents = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? agents.filter((agent) =>
          [agent.name, agent.role, agent.model_id, agent.description]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(q)),
        )
      : agents;
    // Online first, then by most recent activity, then name.
    return [...filtered].sort((a, b) => {
      const onlineDiff = (a.status === "online" ? 0 : 1) - (b.status === "online" ? 0 : 1);
      if (onlineDiff !== 0) return onlineDiff;
      const aTime = previews[a.id]?.createdAt ? Date.parse(previews[a.id]!.createdAt) : 0;
      const bTime = previews[b.id]?.createdAt ? Date.parse(previews[b.id]!.createdAt) : 0;
      if (aTime !== bTime) return bTime - aTime;
      return a.name.localeCompare(b.name);
    });
  }, [agents, previews, query]);

  const shownProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter(
      (project) =>
        !q ||
        project.name.toLowerCase().includes(q) ||
        (project.description ?? "").toLowerCase().includes(q),
    );
  }, [projects, query]);

  const onListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>("[data-conversation-item]") ?? [],
    );
    if (items.length === 0) return;
    const current = items.findIndex((el) => el === document.activeElement);
    if (current === -1) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : event.key === "ArrowDown"
            ? Math.min(items.length - 1, current + 1)
            : Math.max(0, current - 1);
    items[next]?.focus();
  };

  return (
    <aside
      aria-label="Conversations"
      className={cx(
        "min-h-0 min-w-0 flex-col border-line/10 bg-surface/60 lg:flex lg:border-r",
        className,
      )}
    >
      <div className="shrink-0 border-b border-line/10 p-3">
        <div className="flex rounded-lg border border-line/15 bg-bg/60 p-0.5" role="tablist" aria-label="Conversation type">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "agents"}
            onClick={() => onModeChange("agents")}
            className={cx(
              "flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
              mode === "agents" ? "bg-accent/15 text-accent" : "text-muted hover:text-ink",
            )}
          >
            <Bot className="h-3.5 w-3.5" aria-hidden />
            Agents
            <span className="font-mono text-[10px] opacity-80">{agents.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "projects"}
            onClick={() => onModeChange("projects")}
            className={cx(
              "flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
              mode === "projects" ? "bg-accent/15 text-accent" : "text-muted hover:text-ink",
            )}
          >
            <FolderKanban className="h-3.5 w-3.5" aria-hidden />
            Projects
          </button>
        </div>

        <label className="relative mt-2.5 block">
          <span className="sr-only">{mode === "agents" ? "Find an agent" : "Find a project"}</span>
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint"
            aria-hidden
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={mode === "agents" ? "Search name or role…" : "Search projects…"}
            className="h-9 pl-8 text-xs"
            data-testid="chat-sidebar-search"
          />
        </label>
      </div>

      <div
        ref={listRef}
        onKeyDown={onListKeyDown}
        className="min-h-0 flex-1 overflow-y-auto p-2"
        role="tabpanel"
        aria-label={mode === "agents" ? "Direct agent conversations" : "Project conversations"}
      >
        {mode === "agents" ? (
          shownAgents.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-muted">
              {query.trim() ? `No agents match “${query.trim()}”.` : "No agents registered."}
            </p>
          ) : (
            <ul className="space-y-1">
              {shownAgents.map((agent) => {
                const active = agent.id === selectedAgentId;
                const preview = previews[agent.id];
                const snippet = preview
                  ? `${preview.outgoing ? "You: " : ""}${preview.body.replace(/\s+/g, " ")}`
                  : "No messages yet — say hello";
                return (
                  <li key={agent.id}>
                    <button
                      type="button"
                      data-conversation-item
                      data-testid={`chat-agent-row-${agent.id}`}
                      aria-current={active ? "true" : undefined}
                      onClick={() => onSelectAgent(agent.id)}
                      className={cx(
                        "w-full rounded-xl border p-2.5 text-left transition-colors",
                        active
                          ? "border-accent/35 bg-accent/[0.1] shadow-[inset_2px_0_0_rgb(var(--accent))]"
                          : "border-transparent hover:border-line/15 hover:bg-raised/50",
                      )}
                    >
                      <span className="flex items-start gap-2.5">
                        <span className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-accent/20 bg-accent/10 text-[11px] font-semibold text-accent">
                          {initials(agent.name, "A")}
                          <span
                            className={cx(
                              "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface",
                              presenceDotClass(agent.status),
                            )}
                            aria-hidden
                          />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-sm font-medium text-ink">{agent.name}</span>
                            {preview?.createdAt && (
                              <time
                                dateTime={preview.createdAt}
                                className="shrink-0 font-mono text-[10px] text-faint"
                              >
                                {formatRelative(preview.createdAt)}
                              </time>
                            )}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-muted">
                            {agentModelOrRole(agent)} · {presenceLabel(agent.status)}
                          </span>
                          <span className="mt-1 block line-clamp-2 break-words text-xs leading-snug text-faint">
                            {snippet}
                          </span>
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        ) : shownProjects.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted">
            {query.trim() ? `No projects match “${query.trim()}”.` : "No projects yet."}
          </p>
        ) : (
          <ul className="space-y-1">
            {shownProjects.map((project) => {
              const active = project.id === selectedProjectId;
              return (
                <li key={project.id}>
                  <button
                    type="button"
                    data-conversation-item
                    onClick={() => onSelectProject(project.id)}
                    aria-current={active ? "true" : undefined}
                    className={cx(
                      "flex w-full items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors",
                      active
                        ? "border-accent/35 bg-accent/[0.1] shadow-[inset_2px_0_0_rgb(var(--accent))]"
                        : "border-transparent hover:border-line/15 hover:bg-raised/50",
                    )}
                  >
                    <FolderKanban className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">{project.name}</span>
                      <span className="block text-[11px] capitalize text-faint">{project.status}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="shrink-0 border-t border-line/10 px-3 py-2 font-mono text-[10px] text-faint">
        ↑ ↓ to move · Direct messages to one agent
      </p>
    </aside>
  );
}

export default MissionChatSidebar;
