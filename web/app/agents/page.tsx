"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  Cpu,
  KeyRound,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatRelative, shortId } from "@/lib/format";
import type { Agent, Project } from "@/lib/types";
import {
  Alert,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  LiveRegion,
  LoadingState,
  PageHeader,
  Select,
  StatusBadge,
} from "@/components/ui";
import { AgentModal } from "@/components/AgentModal";

const STATUS_FILTERS = ["all", "online", "stale", "offline", "never_connected", "disabled"];

export default function AgentsPage() {
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Agent | null>(null);
  const [deleting, setDeleting] = useState<Agent | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [agentResult, projectResult] = await Promise.all([api.agents.list(), api.projects.list()]);
      setAgents(agentResult.items);
      setProjects(projectResult.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load agents."));
      setAgents((prev) => prev ?? []);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(tick);
  }, []);

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const agent of agents ?? []) counts[String(agent.status)] = (counts[String(agent.status)] ?? 0) + 1;
    return counts;
  }, [agents]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (agents ?? []).filter((agent) => {
      if (statusFilter !== "all" && String(agent.status) !== statusFilter) return false;
      if (!q) return true;
      return (
        agent.name.toLowerCase().includes(q) ||
        (agent.role ?? "").toLowerCase().includes(q) ||
        (agent.description ?? "").toLowerCase().includes(q) ||
        (agent.model_id ?? "").toLowerCase().includes(q)
      );
    });
  }, [agents, query, statusFilter]);

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (agent: Agent) => {
    setEditing(agent);
    setModalOpen(true);
  };

  const onSaved = async (agent: Agent, mode: "created" | "updated") => {
    setStatus(`Agent “${agent.name}” ${mode}.`);
    await load();
  };

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setError(null);
    try {
      await api.agents.remove(deleting.id);
      setStatus(`Agent “${deleting.name}” deleted.`);
      setDeleting(null);
      await load();
    } catch (err) {
      setError(errorMessage(err, "Could not delete the agent."));
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div data-testid="agents-page">
      <PageHeader
        eyebrow="Fleet"
        title="Agents"
        description="Register local or remote agents, bind a model and issue scoped bearer tokens. Status reflects the last authenticated heartbeat."
        actions={
          <>
            <Button variant="secondary" onClick={() => void load()} disabled={refreshing} aria-label="Refresh agents">
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden
              />
              Refresh
            </Button>
            <Button onClick={openCreate} data-testid="new-agent-button">
              <Plus className="h-4 w-4" aria-hidden />
              New agent
            </Button>
          </>
        }
      />

      <LiveRegion message={status} />

      {error && (
        <Alert tone="error" className="mb-4" data-testid="agents-error">
          {error}
        </Alert>
      )}

      {agents === null ? (
        error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <LoadingState label="Loading agents" />
        )
      ) : agents.length === 0 ? (
        <EmptyState
          icon={<Bot className="h-5 w-5" aria-hidden />}
          title="No agents registered yet"
          description="Register the first agent, then open it to create a token. Run the agent runtime with FMC_AGENT_TOKEN to bring it online."
          action={
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden />
              New agent
            </Button>
          }
          className="py-16"
        />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" aria-hidden />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search agents"
                aria-label="Search agents"
                data-testid="agent-search"
                className="pl-9"
              />
            </div>
            <Select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              aria-label="Filter agents by status"
              data-testid="agent-status-filter"
              wrapperClassName="w-44"
            >
              {STATUS_FILTERS.map((value) => (
                <option key={value} value={value}>
                  {value === "all" ? "All statuses" : `${value.replace(/_/g, " ")} (${statusCounts[value] ?? 0})`}
                </option>
              ))}
            </Select>
            <p className="text-xs text-faint" aria-live="polite">
              {filtered.length} of {agents.length}
            </p>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" aria-hidden />}
              title="No agents match these filters"
              description="Try a different search term or reset the status filter."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setQuery("");
                    setStatusFilter("all");
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="agent-list">
              {filtered.map((agent) => {
                const boundProjects = (agent.project_ids ?? [])
                  .map((id) => projectById.get(id))
                  .filter((p): p is Project => Boolean(p));
                const displayRole = agent.role?.trim();
                const modelLabel =
                  agent.model_provider && agent.model_id
                    ? `${agent.model_provider} / ${agent.model_id}`
                    : agent.model_id || agent.model_provider || null;
                return (
                  <li key={agent.id}>
                    <article
                      data-testid={`agent-card-${agent.id}`}
                      className="mc-card flex h-full flex-col p-5 transition-colors hover:border-line/25"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line/15 bg-raised/60 text-muted">
                            <Bot className="h-4 w-4" aria-hidden />
                          </span>
                          <div className="min-w-0">
                            <Link
                              href={`/agents/${agent.id}`}
                              data-testid={`agent-open-${agent.id}`}
                              className="group inline-flex items-start gap-1.5 rounded-md text-[15px] font-semibold tracking-tight text-ink hover:text-accent"
                            >
                              <span className="break-words">{agent.name}</span>
                              <ArrowUpRight
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-faint transition-colors group-hover:text-accent"
                                aria-hidden
                              />
                            </Link>
                            <p className="mt-0.5 text-xs text-faint">
                              {displayRole || "No role set"} · {shortId(agent.id, 8)}
                            </p>
                          </div>
                        </div>
                        <StatusBadge status={String(agent.status)} />
                      </div>

                      <p className="mt-3 line-clamp-2 min-h-[2.5rem] text-sm leading-relaxed text-muted">
                        {agent.description?.trim() || "No description yet."}
                      </p>

                      <dl className="mt-4 space-y-2 text-xs">
                        <div className="flex items-center gap-2">
                          <dt className="flex w-[86px] shrink-0 items-center gap-1.5 text-faint">
                            <Cpu className="h-3.5 w-3.5" aria-hidden />
                            Model
                          </dt>
                          <dd className="min-w-0 truncate font-mono text-[11px] text-muted" title={modelLabel ?? undefined}>
                            {modelLabel ?? "Not bound"}
                          </dd>
                        </div>
                        <div className="flex items-center gap-2">
                          <dt className="flex w-[86px] shrink-0 items-center gap-1.5 text-faint">
                            <KeyRound className="h-3.5 w-3.5" aria-hidden />
                            Token
                          </dt>
                          <dd className="min-w-0 font-mono text-[11px] text-muted">
                            {agent.token_last_four ? `•••• ${agent.token_last_four}` : "None yet"}
                          </dd>
                        </div>
                        <div className="flex items-start gap-2">
                          <dt className="flex w-[86px] shrink-0 items-center gap-1.5 text-faint">
                            <span className="inline-block h-1.5 w-1.5 rounded-full bg-faint" aria-hidden />
                            Projects
                          </dt>
                          <dd className="flex min-w-0 flex-wrap gap-1">
                            {boundProjects.length === 0 ? (
                              <span className="text-faint">None</span>
                            ) : (
                              <>
                                {boundProjects.slice(0, 2).map((project) => (
                                  <Link
                                    key={project.id}
                                    href={`/projects/${project.id}`}
                                    className="max-w-[140px] truncate rounded-full border border-line/15 bg-raised/50 px-2 py-0.5 text-[11px] text-muted hover:text-ink"
                                  >
                                    {project.name}
                                  </Link>
                                ))}
                                {boundProjects.length > 2 && (
                                  <span className="text-[11px] text-faint">+{boundProjects.length - 2}</span>
                                )}
                              </>
                            )}
                          </dd>
                        </div>
                      </dl>

                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/10 pt-3">
                        <span className="text-[11px] text-faint">
                          {agent.status === "never_connected" || !agent.last_seen_at
                            ? "Never connected"
                            : `Last seen ${formatRelative(agent.last_seen_at, now)}`}
                        </span>
                        <div className="flex items-center gap-1">
                          <Link
                            href={`/messages?agent_id=${encodeURIComponent(agent.id)}`}
                            data-testid={`agent-chat-${agent.id}`}
                            className="mr-1 inline-flex h-8 items-center gap-1.5 rounded-lg border border-accent/25 bg-accent/10 px-2.5 text-xs font-medium text-accent transition-colors hover:bg-accent/15"
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                            Chat
                          </Link>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => openEdit(agent)}
                            aria-label={`Edit ${agent.name}`}
                            title="Edit agent"
                            data-testid={`agent-edit-${agent.id}`}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => setDeleting(agent)}
                            aria-label={`Delete ${agent.name}`}
                            title="Delete agent"
                            data-testid={`agent-delete-${agent.id}`}
                            className="hover:bg-rose-500/10 hover:text-rose-200"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          </Button>
                        </div>
                      </div>
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <AgentModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSaved={onSaved}
        agent={editing}
        projects={projects}
      />

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => (deleteBusy ? undefined : setDeleting(null))}
        title={`Delete “${deleting?.name ?? "agent"}”?`}
        description={
          <>
            <p>The agent is removed from Mission Control. Any tokens issued for it stop working.</p>
            <p className="mt-2 text-faint">This action cannot be undone.</p>
          </>
        }
        confirmLabel="Delete agent"
        loading={deleteBusy}
        onConfirm={() => void confirmDelete()}
        testId="agent-delete-confirm"
        confirmTestId="agent-delete-confirm-button"
      />
    </div>
  );
}
