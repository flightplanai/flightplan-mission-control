"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, FolderKanban, LayoutGrid, Loader2, Search, SquareCheck } from "lucide-react";
import { apiFetch } from "@/lib/api";
import {
  DEFAULT_PALETTE_PAGES,
  buildPaletteItems,
  filterPaletteItems,
  type PaletteItem,
} from "@/lib/commandPalette";
import { cx } from "@/lib/format";

interface NamedRow {
  id: string;
  name: string;
  role?: string | null;
}
interface ProjectRow {
  id: string;
  name: string;
}
interface TaskRow {
  id: string;
  title: string;
  status: string;
}

function normalizeList<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)) {
    return (data as { items: T[] }).items;
  }
  return [];
}

const KIND_ICONS = {
  page: LayoutGrid,
  project: FolderKanban,
  task: SquareCheck,
  agent: Bot,
} as const;

const KIND_LABELS: Record<PaletteItem["kind"], string> = {
  page: "Page",
  project: "Project",
  task: "Task",
  agent: "Agent",
};

export default function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [agents, setAgents] = useState<NamedRow[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    const onOpenEvent = () => {
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("fmc:open-palette", onOpenEvent);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("fmc:open-palette", onOpenEvent);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    setSelectedIndex(0);

    let cancelled = false;
    setLoading(true);
    void Promise.allSettled([
      apiFetch("/api/mc/projects"),
      apiFetch("/api/mc/tasks?limit=200"),
      apiFetch("/api/mc/agents"),
    ]).then(([projRes, taskRes, agentRes]) => {
      if (cancelled) return;
      if (projRes.status === "fulfilled") setProjects(normalizeList<ProjectRow>(projRes.value));
      if (taskRes.status === "fulfilled") setTasks(normalizeList<TaskRow>(taskRes.value));
      if (agentRes.status === "fulfilled") setAgents(normalizeList<NamedRow>(agentRes.value));
      setLoading(false);
    });

    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onEscape);

    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  const items = useMemo(
    () => buildPaletteItems(DEFAULT_PALETTE_PAGES, projects, tasks, agents),
    [projects, tasks, agents],
  );
  const filtered = useMemo(() => filterPaletteItems(items, query), [items, query]);
  const activeIndex = filtered.length === 0 ? 0 : Math.min(selectedIndex, filtered.length - 1);

  const closePalette = useCallback(() => {
    setOpen(false);
    setQuery("");
    setSelectedIndex(0);
  }, []);

  const openItem = useCallback(
    (item: PaletteItem | undefined) => {
      if (!item) return;
      router.push(item.href);
      closePalette();
    },
    [router, closePalette],
  );

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length === 0) return;
      setSelectedIndex((idx) => (Math.min(idx, filtered.length - 1) + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length === 0) return;
      setSelectedIndex((idx) => (Math.min(idx, filtered.length - 1) - 1 + filtered.length) % filtered.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (filtered.length === 0) return;
      openItem(filtered[activeIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closePalette();
    }
  };

  if (!open) return null;

  return (
    <div
      data-testid="command-palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePalette();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-accent/30 bg-slate-900 shadow-pop"
      >
        <div className="flex items-center gap-3 border-b border-line/15 px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-accent" aria-hidden />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-autocomplete="list"
            aria-activedescendant={filtered[activeIndex] ? `palette-option-${filtered[activeIndex].id}` : undefined}
            data-testid="palette-input"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder="Search pages, projects, tasks and agents…"
            className="min-w-0 flex-1 bg-transparent text-sm text-ink placeholder:text-faint focus:outline-none"
          />
          {loading && <Loader2 className="h-4 w-4 animate-spin text-accent motion-reduce:animate-none" aria-hidden />}
          <kbd className="rounded border border-line/20 px-1.5 py-0.5 font-mono text-[10px] text-faint">esc</kbd>
        </div>

        <div id="command-palette-list" role="listbox" aria-label="Command results" className="max-h-[52vh] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted">No matching results.</p>
          ) : (
            filtered.map((item, index) => {
              const Icon = KIND_ICONS[item.kind];
              const active = index === activeIndex;
              return (
                <button
                  key={item.id}
                  id={`palette-option-${item.id}`}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => openItem(item)}
                  className={cx(
                    "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors",
                    active ? "bg-accent/15 text-ink ring-1 ring-accent/30" : "text-muted hover:bg-raised/60",
                  )}
                >
                  <span className={cx("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border", active ? "border-accent/30 bg-accent/10 text-accent" : "border-line/15 bg-slate-950/40 text-faint")}>
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{item.title}</span>
                    {item.subtitle && <span className="block truncate text-xs text-faint">{item.subtitle}</span>}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-faint">
                    {KIND_LABELS[item.kind]}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line/15 bg-slate-950/50 px-4 py-2 font-mono text-[11px] text-faint">
          <span>↑↓ navigate · ↵ open · esc close</span>
          <span className="hidden sm:inline">FlightPlan Command</span>
        </div>
      </div>
    </div>
  );
}
