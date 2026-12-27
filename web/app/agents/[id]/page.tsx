"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  ArrowLeft,
  Bot,
  Clock,
  Cpu,
  KeyRound,
  MessageSquare,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { api, ApiError, API_BASE } from "@/lib/api";
import { errorMessage, formatAbsolute, formatDateTime, formatRelative, shortId } from "@/lib/format";
import type { Agent, Project } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  ErrorState,
  InlineCode,
  LiveRegion,
  MetaItem,
  PageHeader,
  SkeletonBlock,
  StatusBadge,
} from "@/components/ui";
import { AgentModal } from "@/components/AgentModal";
import { TokenManager } from "@/components/TokenManager";

export default function AgentDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const rawId = params?.id;
  const agentId = Array.isArray(rawId) ? rawId[0] : (rawId ?? "");

  const [agent, setAgent] = useState<Agent | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const snippetId = useId();

  const load = useCallback(
    async (initial = false) => {
      if (!agentId) return;
      if (initial) setLoading(true);
      else setRefreshing(true);
      try {
        const [agentResult, projectResult] = await Promise.all([
          api.agents.get(agentId),
          api.projects.list().catch(() => ({ items: [] as Project[], total: 0 })),
        ]);
        setAgent(agentResult);
        setProjects(projectResult.items);
        setNotFound(false);
        setPageError(null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else if (initial) {
          setPageError(errorMessage(err, "Could not load this agent."));
        } else {
          setError(errorMessage(err, "Could not refresh the agent."));
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [agentId],
  );

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(tick);
  }, []);

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const onSaved = async (saved: Agent) => {
    setAgent((prev) => ({ ...(prev ?? saved), ...saved }));
    setStatus("Agent updated.");
    await load(false);
  };

  const confirmDelete = async () => {
    if (!agent || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api.agents.remove(agent.id);
      router.push("/agents");
    } catch (err) {
      setError(errorMessage(err, "Could not delete the agent."));
      setDeleteOpen(false);
    } finally {
      setDeleteBusy(false);
    }
  };

  if (loading) {
    return (
      <div>
        <SkeletonBlock className="mb-4 h-4 w-28" />
        <SkeletonBlock className="mb-2 h-8 w-64" />
        <SkeletonBlock className="mb-8 h-4 w-full max-w-xl" />
        <SkeletonBlock className="mb-4 h-48 w-full" />
        <SkeletonBlock className="h-64 w-full" />
      </div>
    );
  }

  if (notFound) {
    return (
      <EmptyState
        icon={<Bot className="h-5 w-5" aria-hidden />}
        title="Agent not found"
        description="This agent may have been deleted, or the link is wrong."
        action={
          <Link href="/agents" className="mc-link inline-flex items-center gap-1.5 text-sm">
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Back to agents
          </Link>
        }
        className="py-16"
      />
    );
  }

  if (pageError || !agent) {
    return (
      <div>
        <ErrorState message={pageError ?? "Could not load this agent."} onRetry={() => void load(true)} />
        <Link href="/agents" className="mc-link mt-4 inline-flex items-center gap-1.5 text-sm">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to agents
        </Link>
      </div>
    );
  }

  const envSnippet = [
    `export FMC_API_URL="${API_BASE}"`,
    `export FMC_AGENT_TOKEN="<create a token below>"`,
    `export FMC_AGENT_NAME="${agent.name.replace(/"/g, '\\"')}"`,
    `fmc agent run`,
  ].join("\n");

  const boundProjects = (agent.project_ids ?? []).map((id) => projectById.get(id)).filter((p): p is Project => Boolean(p));

  return (
    <div data-testid="agent-detail">
      <LiveRegion message={status} />

      <div className="mb-4">
        <Link
          href="/agents"
          className="inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          All agents
        </Link>
      </div>

      <PageHeader
        eyebrow="Agent"
        title={agent.name}
        description={agent.description?.trim() || "No description for this agent yet."}
        actions={
          <>
            <Link
              href={`/messages?agent_id=${encodeURIComponent(agent.id)}`}
              data-testid="agent-detail-chat-link"
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-ink shadow-[0_10px_28px_-18px_rgb(var(--accent)/0.95)] transition-colors hover:bg-accent/90"
            >
              <MessageSquare className="h-4 w-4" aria-hidden />
              Chat
            </Link>
            <Button variant="secondary" onClick={() => void load(false)} disabled={refreshing} aria-label="Refresh agent">
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden
              />
              Refresh
            </Button>
            <Button variant="secondary" onClick={() => setEditOpen(true)} data-testid="agent-edit-button">
              <Pencil className="h-4 w-4" aria-hidden />
              Edit
            </Button>
            <Button variant="danger" onClick={() => setDeleteOpen(true)} data-testid="agent-delete-button">
              <Trash2 className="h-4 w-4" aria-hidden />
              Delete
            </Button>
          </>
        }
      />

      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}

      <div className="mb-6 flex flex-wrap items-center gap-2.5">
        <StatusBadge status={String(agent.status)} />
        {agent.role?.trim() && <Badge tone="neutral">{agent.role}</Badge>}
        <span className="inline-flex items-center gap-1.5 text-xs text-faint">
          <Clock className="h-3.5 w-3.5" aria-hidden />
          {agent.status === "never_connected" || !agent.last_seen_at
            ? "Never connected"
            : `Last seen ${formatRelative(agent.last_seen_at, now)}`}
        </span>
        <span className="hidden text-xs text-faint sm:inline">·</span>
        <span className="text-xs text-faint">Registered {formatDateTime(agent.created_at)}</span>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card className="overflow-hidden">
          <div className="border-b border-line/10 px-5 py-4">
            <h2 className="text-sm font-semibold tracking-tight text-ink">Profile &amp; binding</h2>
            <p className="mt-0.5 text-xs text-faint">How this agent is identified and which model it should call.</p>
          </div>
          <dl className="grid gap-x-6 gap-y-5 px-5 py-5 sm:grid-cols-2">
            <MetaItem label="Agent ID">
              <span className="flex flex-wrap items-center gap-2">
                <span className="break-all font-mono text-xs">{agent.id}</span>
                <CopyButton text={agent.id} label="Copy" variant="ghost" testId="agent-copy-id" />
              </span>
            </MetaItem>
            <MetaItem label="Role">{agent.role?.trim() || "—"}</MetaItem>
            <MetaItem label="Model provider">
              <span className="inline-flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-faint" aria-hidden />
                {agent.model_provider?.trim() || "Not bound"}
              </span>
            </MetaItem>
            <MetaItem label="Model ID">
              <span className="font-mono text-xs">{agent.model_id?.trim() || "Not bound"}</span>
            </MetaItem>
            <MetaItem label="Created">{formatAbsolute(agent.created_at)}</MetaItem>
            <MetaItem label="Last seen">
              {agent.last_seen_at ? formatAbsolute(agent.last_seen_at) : "Never"}
            </MetaItem>
            <MetaItem label="Token suffix">
              <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                <KeyRound className="h-3.5 w-3.5 text-faint" aria-hidden />
                {agent.token_last_four ? `•••• ${agent.token_last_four}` : "No token issued yet"}
              </span>
            </MetaItem>
            <MetaItem label="Scopes">
              {Array.isArray(agent.scopes) && agent.scopes.length > 0 ? (
                <span className="flex flex-wrap gap-1.5">
                  {agent.scopes.map((scope) => (
                    <span
                      key={scope}
                      className="rounded-md border border-line/15 bg-raised/50 px-2 py-0.5 font-mono text-[11px] text-muted"
                    >
                      {scope}
                    </span>
                  ))}
                </span>
              ) : (
                <span className="text-muted">Not restricted</span>
              )}
            </MetaItem>
            <MetaItem label="Projects" className="sm:col-span-2">
              {boundProjects.length === 0 && (agent.project_ids ?? []).length === 0 ? (
                <span className="text-muted">No projects assigned.</span>
              ) : (
                <span className="flex flex-wrap gap-1.5">
                  {boundProjects.map((project) => (
                    <Link
                      key={project.id}
                      href={`/projects/${project.id}`}
                      className="rounded-full border border-line/15 bg-raised/50 px-2.5 py-0.5 text-xs text-muted transition-colors hover:border-line/30 hover:text-ink"
                    >
                      {project.name}
                    </Link>
                  ))}
                  {(agent.project_ids ?? [])
                    .filter((id) => !projectById.has(id))
                    .map((id) => (
                      <span
                        key={id}
                        className="rounded-full border border-dashed border-line/20 px-2.5 py-0.5 font-mono text-[11px] text-faint"
                      >
                        {shortId(id)}
                      </span>
                    ))}
                </span>
              )}
            </MetaItem>
          </dl>
        </Card>

        <Card className="flex flex-col overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line/10 px-5 py-4">
            <Terminal className="h-4 w-4 text-accent" aria-hidden />
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-ink">Runtime instructions</h2>
              <p className="mt-0.5 text-xs text-faint">Point the agent runtime at this API with a token from below.</p>
            </div>
          </div>
          <div className="flex flex-1 flex-col gap-3 px-5 py-4">
            <div>
              <p className="mc-label mb-1.5">Environment</p>
              <pre
                id={snippetId}
                className="overflow-x-auto rounded-lg border border-line/15 bg-bg/70 p-3 font-mono text-[11px] leading-relaxed text-ink/90"
              >
                {envSnippet}
              </pre>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CopyButton text={envSnippet} label="Copy commands" testId="agent-copy-env" />
            </div>
            <ul className="space-y-1.5 text-xs leading-relaxed text-muted">
              <li>
                The token is sent as <InlineCode>Authorization: Bearer &lt;token&gt;</InlineCode> on every API call.
              </li>
              <li>
                MCP clients can use the same token against{" "}
                <InlineCode>{API_BASE.replace(/^https?:\/\//, "")}/api/mc/mcp</InlineCode> or via <InlineCode>fmc mcp serve</InlineCode>.
              </li>
              <li>
                Status turns <span className="text-ink">online</span> after the first authenticated heartbeat and{" "}
                <span className="text-ink">stale</span> / <span className="text-ink">offline</span> as heartbeats stop.
              </li>
            </ul>
          </div>
        </Card>
      </div>

      {agent.description?.trim() && (
        <Card className="mb-4 px-5 py-4">
          <p className="mc-label mb-1.5">Description</p>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{agent.description}</p>
        </Card>
      )}

      <Card className="overflow-hidden" data-testid="agent-tokens-card">
        <div className="flex items-center gap-2 px-5 pt-4">
          <ShieldCheck className="h-4 w-4 text-accent" aria-hidden />
          <span className="mc-label">Credentials</span>
        </div>
        <TokenManager
          agentId={agent.id}
          agentName={agent.name}
          title="Agent tokens"
          description="Issue, rotate and revoke bearer tokens for this agent. Secrets are revealed once at creation or rotation."
          onChanged={() => void load(false)}
        />
      </Card>

      <AgentModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={(saved) => onSaved(saved)}
        agent={agent}
        projects={projects}
      />

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => (deleteBusy ? undefined : setDeleteOpen(false))}
        title={`Delete “${agent.name}”?`}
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
