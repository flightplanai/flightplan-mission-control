"use client";

import Link from "next/link";
import { useState } from "react";
import { Bot, ClipboardList, FolderKanban, MessageSquare, Search as SearchIcon } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatRelative } from "@/lib/format";
import type { SearchResults } from "@/lib/types";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, StatusBadge } from "@/components/ui";

const EMPTY: SearchResults = { query: "", projects: [], tasks: [], agents: [], messages: [] };

export default function SearchPage() {
  const [input, setInput] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const query = input.trim();
    if (!query || searching) return;
    setSearching(true);
    setError(null);
    try {
      setResults(await api.search.query(query, 20));
    } catch (err) {
      setError(errorMessage(err, "Search is unavailable."));
      setResults((previous) => previous ?? { ...EMPTY, query });
    } finally {
      setSearching(false);
    }
  };

  const data = results ?? EMPTY;
  const total = data.projects.length + data.tasks.length + data.agents.length + data.messages.length;

  return (
    <div data-testid="search-page">
      <PageHeader eyebrow="Discovery" title="Global search" description="Find projects, tasks, agents and coordination messages from one place. Search runs against this local workspace only." />
      <form onSubmit={search} className="mb-6 flex flex-col gap-3 sm:flex-row" role="search">
        <div className="relative min-w-0 flex-1">
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden />
          <Input aria-label="Search Mission Control" className="h-12 pl-10" value={input} onChange={(event) => setInput(event.target.value)} maxLength={120} placeholder="Search names, titles, descriptions or message text…" autoFocus />
        </div>
        <Button type="submit" size="lg" loading={searching} disabled={!input.trim()}><SearchIcon className="h-4 w-4" aria-hidden />Search</Button>
      </form>

      {error && <div className="mb-4"><Alert tone="error">{error}</Alert></div>}
      {!results && !searching ? (
        <EmptyState icon={<SearchIcon className="h-5 w-5" aria-hidden />} title="Search this workspace" description="Try an agent name, project slug, task title or a phrase from a handoff message." />
      ) : searching && !results ? (
        <Card className="p-8 text-center text-sm text-muted">Searching “{input.trim()}”…</Card>
      ) : total === 0 ? (
        <EmptyState icon={<SearchIcon className="h-5 w-5" aria-hidden />} title={`No results for “${data.query}”`} description="Try a shorter or more general phrase." />
      ) : (
        <div className="space-y-4" aria-live="polite" aria-busy={searching}>
          <p className="text-sm text-muted">Showing {total} result{total === 1 ? "" : "s"} for <span className="font-medium text-ink">“{data.query}”</span></p>

          {data.projects.length > 0 && <ResultSection title="Projects" count={data.projects.length} icon={<FolderKanban className="h-4 w-4" />}>
            {data.projects.map((project) => <Link key={project.id} href={`/projects/${project.id}`} className="block px-5 py-4 hover:bg-raised/25"><div className="flex flex-wrap items-center gap-2"><span className="font-medium text-ink">{project.name}</span><StatusBadge status={project.status} /><span className="font-mono text-xs text-faint">{project.slug}</span></div>{project.description && <p className="mt-1.5 line-clamp-2 text-sm text-muted">{project.description}</p>}</Link>)}
          </ResultSection>}

          {data.tasks.length > 0 && <ResultSection title="Tasks" count={data.tasks.length} icon={<ClipboardList className="h-4 w-4" />}>
            {data.tasks.map((task) => <Link key={task.id} href={`/projects/${task.project_id}`} className="block px-5 py-4 hover:bg-raised/25"><div className="flex flex-wrap items-center gap-2"><span className="font-medium text-ink">{task.title}</span><StatusBadge status={task.status} /></div>{task.description && <p className="mt-1.5 line-clamp-2 text-sm text-muted">{task.description}</p>}<p className="mt-2 text-xs text-faint">Updated {formatRelative(task.updated_at ?? task.created_at)}</p></Link>)}
          </ResultSection>}

          {data.agents.length > 0 && <ResultSection title="Agents" count={data.agents.length} icon={<Bot className="h-4 w-4" />}>
            {data.agents.map((agent) => <Link key={agent.id} href={`/agents/${agent.id}`} className="block px-5 py-4 hover:bg-raised/25"><div className="flex flex-wrap items-center gap-2"><span className="font-medium text-ink">{agent.name}</span><StatusBadge status={agent.status} />{agent.role && <Badge tone="violet">{agent.role}</Badge>}</div>{agent.description && <p className="mt-1.5 line-clamp-2 text-sm text-muted">{agent.description}</p>}</Link>)}
          </ResultSection>}

          {data.messages.length > 0 && <ResultSection title="Messages" count={data.messages.length} icon={<MessageSquare className="h-4 w-4" />}>
            {data.messages.map((message) => {
              const href = message.project_id ? `/projects/${message.project_id}` : "/messages";
              return <Link key={message.id} href={href} className="block px-5 py-4 hover:bg-raised/25"><div className="flex items-center gap-2"><Badge tone={message.sender_type === "agent" ? "violet" : "accent"}>{message.sender_type}</Badge><time className="ml-auto text-xs text-faint">{formatRelative(message.created_at)}</time></div><p className="mt-2 line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed text-ink/90">{message.body}</p></Link>;
            })}
          </ResultSection>}
        </div>
      )}
    </div>
  );
}

function ResultSection({ title, count, icon, children }: { title: string; count: number; icon: React.ReactNode; children: React.ReactNode }) {
  return <Card className="overflow-hidden"><div className="flex items-center gap-2 border-b border-line/10 px-5 py-3"><span className="text-accent">{icon}</span><h2 className="text-sm font-semibold text-ink">{title}</h2><Badge>{count}</Badge></div><div className="divide-y divide-line/10">{children}</div></Card>;
}
