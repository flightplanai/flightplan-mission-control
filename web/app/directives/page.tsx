"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
} from "lucide-react";
import { api } from "@/lib/api";
import { cx, errorMessage, formatDateTime, shortId } from "@/lib/format";
import type { Agent, Directive, DirectiveStatus, Project } from "@/lib/types";
import {
  directiveActions,
  directiveBadgeTone,
  filterDirectives,
  formatElapsedWait,
  sortDirectives,
  type DirectiveStatusFilter,
} from "@/lib/directivesApprovals";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LiveRegion,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";
import { useDirectivesLiveStream } from "@/components/dtri/useDirectivesLiveStream";

const STATUS_TABS: Array<{ value: DirectiveStatusFilter; label: string }> = [
  { value: "pending", label: "Pending" },
  { value: "acknowledged", label: "Acknowledged" },
  { value: "completed", label: "Completed" },
  { value: "all", label: "All" },
];

export default function DirectivesPage() {
  const [directives, setDirectives] = useState<Directive[] | null>(null);
  const [directivesTotal, setDirectivesTotal] = useState(0);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<DirectiveStatusFilter>("pending");
  const [agentFilter, setAgentFilter] = useState("");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [now, setNow] = useState(() => Date.now());

  const [issueOpen, setIssueOpen] = useState(false);
  const [issueAgentId, setIssueAgentId] = useState("");
  const [issueProjectId, setIssueProjectId] = useState("");
  const [issueBody, setIssueBody] = useState("");
  const [issuing, setIssuing] = useState(false);
  const [issueError, setIssueError] = useState<string | null>(null);

  const [completing, setCompleting] = useState<Directive | null>(null);
  const [completeResult, setCompleteResult] = useState("");
  const [completeBusy, setCompleteBusy] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);

  const debounceRef = useRef<number | null>(null);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setRefreshing(true);
    try {
      const [directiveResult, agentResult, projectResult] = await Promise.all([
        api.directives.list({}),
        api.agents.list(),
        api.projects.list(),
      ]);
      setDirectives(directiveResult.items);
      setDirectivesTotal(directiveResult.total);
      setAgents(agentResult.items);
      setProjects(projectResult.items);
      setIssueAgentId((current) =>
        current && agentResult.items.some((agent) => agent.id === current)
          ? current
          : (agentResult.items[0]?.id ?? ""),
      );
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load directives."));
      setDirectives((prev) => prev ?? []);
    } finally {
      setLoadingMeta(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const scheduleLiveRefresh = useCallback(() => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void load(false);
    }, 250);
  }, [load]);

  const streamState = useDirectivesLiveStream({ onDirectiveEvent: scheduleLiveRefresh });

  useEffect(() => {
    const pollMs = streamState === "live" ? 30_000 : 10_000;
    const interval = window.setInterval(() => {
      void load(false);
      setNow(Date.now());
    }, pollMs);
    return () => window.clearInterval(interval);
  }, [load, streamState]);

  useEffect(
    () => () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    },
    [],
  );

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(tick);
  }, []);

  const agentById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);

  const counts = useMemo(() => {
    const result: Record<DirectiveStatusFilter, number> = {
      pending: 0,
      acknowledged: 0,
      completed: 0,
      all: 0,
    };
    for (const item of directives ?? []) {
      result.all += 1;
      if (item.status in result) result[item.status as DirectiveStatus] += 1;
    }
    return result;
  }, [directives]);

  const filtered = useMemo(() => {
    const matching = filterDirectives(directives ?? [], {
      status: statusFilter,
      agentId: agentFilter || undefined,
      query,
    });
    return sortDirectives(matching);
  }, [agentFilter, directives, query, statusFilter]);

  const openIssue = () => {
    setIssueError(null);
    setIssueBody("");
    setIssueProjectId("");
    setIssueAgentId((current) => current || agents[0]?.id || "");
    setIssueOpen(true);
  };

  const submitIssue = async (event: React.FormEvent) => {
    event.preventDefault();
    if (issuing) return;
    const body = issueBody.trim();
    if (!issueAgentId) {
      setIssueError("Choose an agent to receive the directive.");
      return;
    }
    if (!body) {
      setIssueError("Directive text cannot be empty.");
      return;
    }
    setIssuing(true);
    setIssueError(null);
    try {
      const created = await api.directives.create({
        agent_id: issueAgentId,
        body,
        ...(issueProjectId ? { project_id: issueProjectId } : {}),
      });
      setDirectives((prev) => [created, ...(prev ?? [])]);
      setIssueOpen(false);
      setStatusMessage("Directive issued.");
      setStatusFilter("pending");
      await load(false);
    } catch (err) {
      setIssueError(errorMessage(err, "Could not issue the directive."));
    } finally {
      setIssuing(false);
    }
  };

  const acknowledge = async (directive: Directive) => {
    if (busyId) return;
    setBusyId(directive.id);
    setActionError(null);
    try {
      const updated = await directiveActions.ack(directive.id);
      setDirectives((prev) => (prev ?? []).map((item) => (item.id === updated.id ? updated : item)));
      setStatusMessage("Directive acknowledged.");
      await load(false);
    } catch (err) {
      setActionError(errorMessage(err, "Could not acknowledge the directive."));
    } finally {
      setBusyId(null);
    }
  };

  const submitComplete = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!completing || completeBusy) return;
    setCompleteBusy(true);
    setCompleteError(null);
    try {
      const updated = await directiveActions.complete(completing.id, completeResult.trim());
      setDirectives((prev) => (prev ?? []).map((item) => (item.id === updated.id ? updated : item)));
      setCompleting(null);
      setCompleteResult("");
      setStatusMessage("Directive marked complete.");
      await load(false);
    } catch (err) {
      setCompleteError(errorMessage(err, "Could not complete the directive."));
    } finally {
      setCompleteBusy(false);
    }
  };

  const zeroAgents = !loadingMeta && !error && agents.length === 0;

  return (
    <div data-testid="directives-page">
      <PageHeader
        eyebrow="Operator control"
        title="Directives"
        description="Issue instructions to agents and triage what is waiting. Pending directives are ordered oldest-waiting first."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => void load()}
              disabled={refreshing}
              aria-label="Refresh directives"
            >
              <RefreshCw
                className={cx("h-4 w-4", refreshing && "animate-spin motion-reduce:animate-none")}
                aria-hidden
              />
              Refresh
            </Button>
            <Button onClick={openIssue} disabled={zeroAgents} data-testid="issue-directive-button">
              <Plus className="h-4 w-4" aria-hidden />
              Issue directive
            </Button>
          </>
        }
      />

      <LiveRegion message={statusMessage} />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-xs text-faint">
        <div className="flex items-center gap-1.5" data-testid="directives-stream-state">
          <Radio className={cx("h-3.5 w-3.5", streamState === "live" ? "text-accent" : "text-amber-300")} aria-hidden />
          {streamState === "live" ? (
            <span>Live updates connected</span>
          ) : (
            <span>Polling for updates{streamState === "connecting" ? " (connecting stream)" : ""}</span>
          )}
        </div>
        {directivesTotal > (directives?.length ?? 0) && (
          <span>Showing latest {directives?.length ?? 0} of {directivesTotal} directives</span>
        )}
      </div>

      {error && (
        <Alert tone="error" className="mb-4" data-testid="directives-error">
          {error}
        </Alert>
      )}
      {actionError && (
        <Alert tone="error" className="mb-4" data-testid="directives-action-error">
          {actionError}
        </Alert>
      )}

      <Card className="mb-5 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter directives by status">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={statusFilter === tab.value}
                onClick={() => setStatusFilter(tab.value)}
                data-testid={`directive-filter-${tab.value}`}
                className={cx(
                  "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  statusFilter === tab.value
                    ? "border-accent/30 bg-accent/10 text-accent"
                    : "border-line/15 bg-raised/40 text-muted hover:text-ink",
                )}
              >
                {tab.label}
                <span className="tabular rounded-full bg-bg/60 px-1.5 py-0.5 font-mono text-[10px] text-muted">
                  {counts[tab.value]}
                </span>
              </button>
            ))}
          </div>

          <div className="ms-auto flex flex-wrap items-center gap-2.5">
            <Select
              aria-label="Filter by agent"
              value={agentFilter}
              onChange={(event) => setAgentFilter(event.target.value)}
              className="w-auto min-w-[170px]"
              data-testid="directive-agent-filter"
            >
              <option value="">All agents</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint"
                aria-hidden
              />
              <Input
                type="search"
                aria-label="Search directives"
                placeholder="Search directives…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="w-56 pl-8"
                data-testid="directive-search"
              />
            </div>
          </div>
        </div>
      </Card>

      {directives === null ? (
        error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <LoadingState label="Loading directives" />
        )
      ) : zeroAgents ? (
        <div data-testid="directives-no-agents">
          <EmptyState
            icon={<Bot className="h-5 w-5" aria-hidden />}
            title="Connect an agent first"
            description="Directives are delivered to connected agents. Enroll or connect an agent before issuing instructions."
            action={
              <Link
                href="/agents"
                className="inline-flex items-center gap-2 rounded-lg border border-accent/30 bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent transition-colors hover:bg-accent/15"
              >
                Go to Agents
              </Link>
            }
            className="py-14"
          />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Send className="h-5 w-5" aria-hidden />}
          title={
            statusFilter === "pending" && !query && !agentFilter
              ? "Nothing waiting on agents"
              : "No directives match these filters"
          }
          description={
            statusFilter === "pending"
              ? "When an operator issues a directive that an agent has not yet acknowledged, it appears here by wait time."
              : "Adjust the status tab, agent filter or search query to see other directives."
          }
          action={
            statusFilter !== "pending" || query || agentFilter ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setStatusFilter("all");
                  setQuery("");
                  setAgentFilter("");
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button size="sm" onClick={openIssue}>
                <Plus className="h-3.5 w-3.5" aria-hidden />
                Issue directive
              </Button>
            )
          }
          className="py-14"
        />
      ) : (
        <ul className="space-y-3" data-testid="directive-list">
          {filtered.map((directive) => {
            const agent = agentById.get(directive.agent_id);
            const project = directive.project_id ? projectById.get(directive.project_id) : undefined;
            const isExpanded = Boolean(expanded[directive.id]);
            const actionable = directive.status === "pending" || directive.status === "acknowledged";
            return (
              <li key={directive.id}>
                <article
                  className={cx(
                    "mc-card p-4 sm:p-5",
                    directive.status === "pending" && "border-amber-400/20",
                  )}
                  data-testid={`directive-card-${directive.id}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={directiveBadgeTone(directive.status)} dot>
                          <span className="capitalize">{directive.status}</span>
                        </Badge>
                        {directive.status === "pending" && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-200">
                            <Clock className="h-3 w-3" aria-hidden />
                            {formatElapsedWait(directive.created_at, now)}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-xs text-muted">
                          <Bot className="h-3.5 w-3.5 text-faint" aria-hidden />
                          {agent?.name ?? `Agent ${shortId(directive.agent_id)}`}
                        </span>
                        {project && (
                          <Link
                            href={`/projects/${project.id}`}
                            className="text-xs text-faint transition-colors hover:text-accent"
                          >
                            {project.name}
                          </Link>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setExpanded((prev) => ({ ...prev, [directive.id]: !prev[directive.id] }))}
                        aria-expanded={isExpanded}
                        className="mt-2.5 flex w-full items-start gap-2 text-left text-sm leading-relaxed text-ink"
                        data-testid={`directive-expand-${directive.id}`}
                      >
                        {isExpanded ? (
                          <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-muted" aria-hidden />
                        ) : (
                          <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted" aria-hidden />
                        )}
                        <span className={cx("break-words", !isExpanded && "line-clamp-2")}>{directive.body}</span>
                      </button>
                    </div>

                    {actionable && (
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {directive.status === "pending" && (
                          <Button
                            variant="subtle"
                            size="sm"
                            onClick={() => void acknowledge(directive)}
                            disabled={busyId === directive.id}
                            loading={busyId === directive.id}
                            data-testid={`directive-ack-${directive.id}`}
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden />
                            Acknowledge
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setCompleting(directive);
                            setCompleteResult(directive.result ?? "");
                            setCompleteError(null);
                          }}
                          disabled={busyId !== null}
                          data-testid={`directive-complete-${directive.id}`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                          Complete
                        </Button>
                      </div>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="mt-4 space-y-3 border-t border-line/10 pt-3 text-xs">
                      <dl className="flex flex-wrap gap-x-5 gap-y-2 text-faint">
                        <div>
                          <dt className="inline text-faint">Issued: </dt>
                          <dd className="inline text-muted">{formatDateTime(directive.created_at)}</dd>
                        </div>
                        {directive.created_by && (
                          <div>
                            <dt className="inline text-faint">By: </dt>
                            <dd className="inline text-muted">{directive.created_by}</dd>
                          </div>
                        )}
                        {directive.acknowledged_at && (
                          <div>
                            <dt className="inline text-faint">Acknowledged: </dt>
                            <dd className="inline text-muted">{formatDateTime(directive.acknowledged_at)}</dd>
                          </div>
                        )}
                        {directive.completed_at && (
                          <div>
                            <dt className="inline text-faint">Completed: </dt>
                            <dd className="inline text-muted">{formatDateTime(directive.completed_at)}</dd>
                          </div>
                        )}
                      </dl>
                      <div className="rounded-lg border border-line/15 bg-bg/40 px-3.5 py-2.5">
                        <p className="mc-label">Result</p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">
                          {directive.result?.trim() || "No result recorded yet."}
                        </p>
                      </div>
                    </div>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}

      <Modal
        open={issueOpen}
        onClose={() => (issuing ? undefined : setIssueOpen(false))}
        title="Issue directive"
        description="Send a prioritized instruction directly to an agent. It appears in their pending queue until acknowledged."
        busy={issuing}
        testId="issue-directive-modal"
        footer={
          <>
            <Button variant="secondary" onClick={() => setIssueOpen(false)} disabled={issuing}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="issue-directive-form"
              loading={issuing}
              disabled={!issueAgentId || !issueBody.trim()}
              data-testid="issue-directive-submit"
            >
              Issue directive
            </Button>
          </>
        }
      >
        <form id="issue-directive-form" onSubmit={submitIssue} className="space-y-4">
          {issueError && <Alert tone="error">{issueError}</Alert>}
          <Field label="Agent" htmlFor="issue-agent" required>
            <Select
              id="issue-agent"
              value={issueAgentId}
              onChange={(event) => setIssueAgentId(event.target.value)}
            >
              <option value="" disabled>
                Select an agent
              </option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Project" htmlFor="issue-project" optional>
            <Select
              id="issue-project"
              value={issueProjectId}
              onChange={(event) => setIssueProjectId(event.target.value)}
            >
              <option value="">No specific project</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Directive"
            htmlFor="issue-body"
            required
            hint={`${issueBody.length} / 8000 characters. Be specific about the expected outcome.`}
          >
            <Textarea
              id="issue-body"
              value={issueBody}
              onChange={(event) => setIssueBody(event.target.value)}
              maxLength={8000}
              required
              placeholder="Investigate the failed deployment and report root cause before making changes."
              className="min-h-[140px]"
              autoFocus
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={completing !== null}
        onClose={() => (completeBusy ? undefined : setCompleting(null))}
        title="Complete directive"
        description="Record an optional operator result. The directive moves out of the active queue."
        busy={completeBusy}
        size="sm"
        testId="complete-directive-modal"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCompleting(null)} disabled={completeBusy}>
              Cancel
            </Button>
            <Button type="submit" form="complete-directive-form" loading={completeBusy}>
              Mark complete
            </Button>
          </>
        }
      >
        <form id="complete-directive-form" onSubmit={submitComplete} className="space-y-4">
          {completeError && <Alert tone="error">{completeError}</Alert>}
          <Field label="Result" htmlFor="complete-result" optional>
            <Textarea
              id="complete-result"
              value={completeResult}
              onChange={(event) => setCompleteResult(event.target.value)}
              maxLength={20000}
              className="min-h-[110px]"
              placeholder="Completed manually by operator."
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
