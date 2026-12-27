"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Bot, ClipboardList, MessageSquare, Radar, RefreshCw, Send, ShieldCheck, Waypoints } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatRelative } from "@/lib/format";
import type { Agent, Approval, Message, Overview, Project, Task } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  LiveRegion,
  LoadingState,
  PageHeader,
  Select,
  StatCard,
  StatusBadge,
  Textarea,
} from "@/components/ui";

const OPEN_STATUSES = new Set(["queued", "in_progress", "blocked"]);

export default function CoordinatorPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const [projectId, setProjectId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [delegating, setDelegating] = useState(false);
  const [delegateError, setDelegateError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [overviewResult, agentResult, projectResult, taskResult, approvalResult, messageResult] = await Promise.all([
        api.overview(),
        api.agents.list(),
        api.projects.list(),
        api.tasks.list({ limit: 200 }),
        api.approvals.list(),
        api.messages.list({ limit: 30 }),
      ]);
      setOverview(overviewResult);
      setAgents(agentResult.items);
      setProjects(projectResult.items);
      setTasks(taskResult.items);
      setApprovals(approvalResult.items);
      setMessages(messageResult.items);
      setProjectId((current) => current || projectResult.items[0]?.id || "");
      setAssigneeId((current) => current || agentResult.items.find((agent) => agent.role?.toLowerCase() === "coordinator" && agent.status !== "disabled")?.id || agentResult.items.find((agent) => agent.status !== "disabled")?.id || "");
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load the coordinator console."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const agentById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
  const workloads = useMemo(() => agents.map((agent) => {
    const assigned = tasks.filter((task) => task.assignee_agent_id === agent.id);
    return {
      agent,
      open: assigned.filter((task) => OPEN_STATUSES.has(task.status)).length,
      active: assigned.filter((task) => task.status === "in_progress").length,
      blocked: assigned.filter((task) => task.status === "blocked").length,
      done: assigned.filter((task) => task.status === "done").length,
    };
  }).sort((a, b) => b.open - a.open || a.agent.name.localeCompare(b.agent.name)), [agents, tasks]);
  const pendingApprovals = useMemo(() => approvals.filter((approval) => approval.status === "pending"), [approvals]);
  const blockedTasks = useMemo(() => tasks.filter((task) => task.status === "blocked"), [tasks]);
  const recentMessages = useMemo(() => [...messages].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 8), [messages]);

  const delegate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (delegating || !projectId || !title.trim()) return;
    setDelegating(true);
    setDelegateError(null);
    try {
      await api.tasks.create({
        project_id: projectId,
        title: title.trim(),
        description: description.trim(),
        assignee_agent_id: assigneeId || undefined,
        status: "queued",
      });
      setTitle("");
      setDescription("");
      setStatus("Task delegated to the agent queue.");
      await load();
    } catch (err) {
      setDelegateError(errorMessage(err, "Could not delegate the task."));
    } finally {
      setDelegating(false);
    }
  };

  if (loading && !overview) return <LoadingState label="Preparing coordinator briefing" />;

  return (
    <div data-testid="coordinator-page">
      <LiveRegion message={status} />
      <PageHeader
        eyebrow="Command"
        title="Coordinator console"
        description="A deterministic briefing of the fleet, plus explicit delegation through the same task API used by agents and MCP. No hidden autonomous execution."
        actions={
          <>
            <Link href="/settings/coordinator-integrations" className="inline-flex h-9 items-center gap-2 rounded-lg border border-line/25 bg-raised/60 px-3.5 text-sm text-ink hover:bg-raised"><Waypoints className="h-4 w-4 text-accent" aria-hidden />Connect coordinator</Link>
            <Button variant="secondary" onClick={() => void load()} disabled={refreshing}><RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />Refresh</Button>
          </>
        }
      />

      {error && <div className="mb-4"><Alert tone="error">{error}</Alert></div>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Open work" value={tasks.filter((task) => OPEN_STATUSES.has(task.status)).length} hint="Queued, active or blocked" icon={<ClipboardList className="h-4 w-4" />} href="/board" />
        <StatCard label="Fleet" value={agents.filter((agent) => agent.status !== "disabled").length} hint={`${agents.filter((agent) => agent.status === "online").length} agents online`} icon={<Bot className="h-4 w-4" />} href="/agents" tone="accent" />
        <StatCard label="Needs approval" value={pendingApprovals.length} hint="Human decisions pending" icon={<ShieldCheck className="h-4 w-4" />} href="/approvals" tone={pendingApprovals.length ? "amber" : "default"} />
        <StatCard label="Blocked" value={blockedTasks.length} hint="Tasks needing intervention" icon={<Radar className="h-4 w-4" />} href="/board" tone={blockedTasks.length ? "amber" : "default"} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(330px,0.8fr)]">
        <div className="min-w-0 space-y-4">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line/10 px-5 py-4">
              <div><h2 className="text-sm font-semibold text-ink">Agent workload</h2><p className="mt-0.5 text-xs text-faint">Current assignments across all projects</p></div>
              <Link href="/agents" className="text-xs text-accent hover:underline">Manage fleet</Link>
            </div>
            {workloads.length === 0 ? (
              <div className="p-5"><EmptyState title="No agents registered" description="Register an agent before delegating work." /></div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left text-sm">
                  <thead><tr className="border-b border-line/10 text-[11px] uppercase tracking-wider text-faint"><th className="px-5 py-2.5 font-medium">Agent</th><th className="px-3 py-2.5 font-medium">Status</th><th className="px-3 py-2.5 text-right font-medium">Open</th><th className="px-3 py-2.5 text-right font-medium">Active</th><th className="px-3 py-2.5 text-right font-medium">Blocked</th><th className="px-5 py-2.5 text-right font-medium">Done</th></tr></thead>
                  <tbody className="divide-y divide-line/10">
                    {workloads.map(({ agent, open, active, blocked, done }) => (
                      <tr key={agent.id} className="hover:bg-raised/20">
                        <td className="px-5 py-3"><Link href={`/agents/${agent.id}`} className="font-medium text-ink hover:text-accent">{agent.name}</Link><p className="mt-0.5 text-xs text-faint">{agent.role || "worker"}</p></td>
                        <td className="px-3 py-3"><StatusBadge status={agent.status} /></td>
                        <td className="tabular px-3 py-3 text-right text-ink">{open}</td><td className="tabular px-3 py-3 text-right text-muted">{active}</td><td className="tabular px-3 py-3 text-right text-muted">{blocked}</td><td className="tabular px-5 py-3 text-right text-muted">{done}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line/10 px-5 py-4"><div><h2 className="text-sm font-semibold text-ink">Recent coordination</h2><p className="mt-0.5 text-xs text-faint">Latest people and agent messages</p></div><Link href="/messages" className="text-xs text-accent hover:underline">Open inbox</Link></div>
            {recentMessages.length === 0 ? <div className="p-5"><EmptyState title="No coordination messages" description="Use the inbox to send an instruction or handoff." /></div> : (
              <ol className="divide-y divide-line/10">
                {recentMessages.map((message) => <li key={message.id} className="px-5 py-3"><div className="flex items-center gap-2 text-xs"><span className="font-medium text-ink">{message.sender_type === "agent" ? agentById.get(message.sender_id ?? "")?.name ?? "Agent" : "Operator"}</span><Badge tone={message.sender_type === "agent" ? "violet" : "accent"}>{message.sender_type}</Badge><time className="ml-auto text-faint">{formatRelative(message.created_at)}</time></div><p className="mt-2 line-clamp-2 text-sm leading-relaxed text-muted">{message.body}</p></li>)}
              </ol>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card className="overflow-hidden">
            <div className="border-b border-line/10 px-5 py-4"><h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><Send className="h-4 w-4 text-accent" aria-hidden />Delegate a task</h2><p className="mt-1 text-xs leading-relaxed text-faint">Creates a normal queued task. The selected agent can claim it through REST or MCP.</p></div>
            <form className="space-y-4 px-5 py-5" onSubmit={delegate}>
              {delegateError && <Alert tone="error">{delegateError}</Alert>}
              <Field label="Project" htmlFor="delegate-project" required><Select id="delegate-project" value={projectId} onChange={(event) => setProjectId(event.target.value)} required><option value="" disabled>Select a project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</Select></Field>
              <Field label="Assignee" htmlFor="delegate-agent" optional hint="Leave unassigned to let any capable worker claim it."><Select id="delegate-agent" value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}><option value="">Unassigned</option>{agents.filter((agent) => agent.status !== "disabled").map((agent) => <option key={agent.id} value={agent.id}>{agent.name}{agent.role ? ` · ${agent.role}` : ""}</option>)}</Select></Field>
              <Field label="Task title" htmlFor="delegate-title" required><Input id="delegate-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={300} required placeholder="What should the agent accomplish?" /></Field>
              <Field label="Instructions" htmlFor="delegate-description" optional><Textarea id="delegate-description" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4000} placeholder="Context, constraints and expected result…" /></Field>
              <Button type="submit" loading={delegating} disabled={!projectId || !title.trim()} className="w-full"><Send className="h-4 w-4" aria-hidden />Delegate to queue</Button>
            </form>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><Waypoints className="h-4 w-4 text-accent" aria-hidden />Coordinator agent MCP</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">Give an external coordinator an agent token with <code className="font-mono text-xs text-ink">tasks:read</code>, <code className="font-mono text-xs text-ink">tasks:write</code> and <code className="font-mono text-xs text-ink">messages:write</code>. Its agent role must be <code className="font-mono text-xs text-ink">coordinator</code> to use coordinator-only tools.</p>
            <div className="mt-4 space-y-2">
              <Link href="/settings/mcp" className="flex items-center justify-between rounded-lg border border-line/10 bg-bg/40 px-3 py-2.5 text-sm text-muted hover:text-accent">Configure MCP access<ArrowRight className="h-4 w-4" aria-hidden /></Link>
              <Link href="/settings/coordinator-integrations" className="flex items-center justify-between rounded-lg border border-line/10 bg-bg/40 px-3 py-2.5 text-sm text-muted hover:text-accent">ChatGPT Secure MCP Tunnel<ArrowRight className="h-4 w-4" aria-hidden /></Link>
              <Link href="/messages" className="flex items-center justify-between rounded-lg border border-line/10 bg-bg/40 px-3 py-2.5 text-sm text-muted hover:text-accent"><span className="flex items-center gap-2"><MessageSquare className="h-4 w-4" aria-hidden />Open coordination inbox</span><ArrowRight className="h-4 w-4" aria-hidden /></Link>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
