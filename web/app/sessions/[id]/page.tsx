"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Ban,
  Bot,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  Send,
  Terminal,
} from "lucide-react";
import { api, ApiError, apiFetch, unwrapList } from "@/lib/api";
import { foldServerMessage, type McStreamEvent } from "@/lib/chatStream";
import { errorMessage, formatRelative, shortId } from "@/lib/format";
import {
  controlStatusLabel,
  formatConsoleLines,
  sessionControlsApi,
  type SessionControlsResponse,
} from "@/lib/sessionControls";
import {
  RUN_EVENT_TYPES,
  formatRunEventType,
  mergeActivityTimeline,
  mergeRunEvents,
  runEventFromStreamPayload,
  runEventsApi,
  type RunEvent,
} from "@/lib/runEvents";
import type { Agent, ListResponse, Message, Task } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  InlineCode,
  Input,
  LiveRegion,
  LoadingState,
  MetaItem,
  PageHeader,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { ActivityTimelineList } from "@/components/runlive/RunEventTimeline";
import { StreamStateBadge } from "@/components/runlive/StreamStateBadge";
import { useRunLiveStream } from "@/components/runlive/useRunLiveStream";

const POLL_INTERVAL_MS = 4_000;
const ACTIVE_STATUSES = new Set(["queued", "in_progress", "blocked"]);

function isStreamMessage(value: unknown): value is Message {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    typeof obj.body === "string" &&
    typeof obj.sender_type === "string" &&
    typeof obj.created_at === "string"
  );
}

function belongsToAgentMessage(message: Message, agentId: string): boolean {
  return message.agent_id === agentId || (message.sender_type === "agent" && message.sender_id === agentId);
}

function SessionInner() {
  const params = useParams<{ id: string }>();
  const rawParam = params?.id;
  const agentId = typeof rawParam === "string" ? rawParam.trim() : "";
  const invalidId = !agentId || agentId.length > 128;

  const [agent, setAgent] = useState<Agent | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [eventFilter, setEventFilter] = useState("all");

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [controls, setControls] = useState<SessionControlsResponse | null>(null);
  const [interruptNote, setInterruptNote] = useState("");
  const [confirmingInterrupt, setConfirmingInterrupt] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const [interruptError, setInterruptError] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState("");
  const [continuing, setContinuing] = useState(false);
  const [continueError, setContinueError] = useState<string | null>(null);
  const [continueSuccess, setContinueSuccess] = useState<string | null>(null);
  const [followOutput, setFollowOutput] = useState(true);
  const consoleRef = useRef<HTMLDivElement | null>(null);
  const loadGenRef = useRef(0);

  const loadControls = useCallback(async () => {
    if (!agentId) return;
    try {
      const data = await sessionControlsApi.list(agentId);
      setControls(data);
    } catch {
      // Keep last known control state; control endpoints may be unavailable.
    }
  }, [agentId]);

  const loadTasks = useCallback(async () => {
    const gen = loadGenRef.current;
    const res = await apiFetch<ListResponse<Task>>(
      `/api/mc/tasks?assignee_agent_id=${encodeURIComponent(agentId)}&limit=200`,
    );
    if (gen !== loadGenRef.current) return;
    const items = unwrapList<Task>(res).items.filter((t) => t.assignee_agent_id === agentId);
    setTasks(items);
  }, [agentId]);

  const loadActivity = useCallback(async () => {
    const gen = loadGenRef.current;
    const [evRes, msgRes] = await Promise.allSettled([
      runEventsApi.list({ agent_id: agentId, limit: 200 }),
      api.messages.list({ agent_id: agentId, limit: 200 }),
    ]);
    if (gen !== loadGenRef.current) return;
    if (evRes.status === "fulfilled") {
      const forAgent = evRes.value.items.filter((e) => e.agent_id === agentId);
      setEvents((prev) => mergeRunEvents(prev.filter((e) => e.agent_id === agentId), forAgent));
    }
    if (msgRes.status === "fulfilled") {
      const filtered = msgRes.value.items.filter((m) => belongsToAgentMessage(m, agentId));
      setMessages(filtered);
    }
  }, [agentId]);

  const loadInitial = useCallback(async () => {
    if (invalidId) {
      setLoading(false);
      setNotFound(true);
      return;
    }
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const agentData = await api.agents.get(agentId);
      setAgent(agentData);
      await Promise.allSettled([loadTasks(), loadActivity()]);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
        setNotFound(true);
        setAgent(null);
      } else {
        setError(errorMessage(err, "Could not load agent session."));
      }
    } finally {
      setLoading(false);
    }
  }, [agentId, invalidId, loadTasks, loadActivity]);

  useEffect(() => {
    loadGenRef.current += 1;
    setEvents([]);
    setMessages([]);
    setTasks([]);
    setAgent(null);
    setNotFound(false);
    setError(null);
  }, [agentId]);

  useEffect(() => {
    void loadInitial();
    void loadControls();
  }, [loadInitial, loadControls]);

  const onStreamEvent = useCallback(
    (streamEvent: McStreamEvent) => {
      if (streamEvent.type === "run_event.created") {
        const event = runEventFromStreamPayload(streamEvent.data);
        if (event && event.agent_id === agentId) {
          setEvents((prev) => mergeRunEvents(prev, [event]));
        }
      } else if (streamEvent.type === "message.created" && isStreamMessage(streamEvent.data)) {
        const message = streamEvent.data;
        if (belongsToAgentMessage(message, agentId)) {
          setMessages((prev) => foldServerMessage(prev, message));
        }
      } else if (streamEvent.type === "task.updated") {
        void loadTasks();
      }
    },
    [agentId, loadTasks],
  );

  const streamState = useRunLiveStream({
    onEvent: onStreamEvent,
    enabled: Boolean(agentId) && !invalidId && !notFound,
  });

  useEffect(() => {
    if (invalidId || notFound) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadActivity();
        void loadTasks().catch(() => undefined);
        void loadControls();
        api.agents.get(agentId).then(setAgent).catch(() => undefined);
      }
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [agentId, invalidId, notFound, loadActivity, loadTasks, loadControls]);

  const consoleLines = useMemo(() => formatConsoleLines(events), [events]);

  useEffect(() => {
    if (followOutput && consoleRef.current) {
      consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
    }
  }, [consoleLines, followOutput]);

  const timeline = useMemo(
    () =>
      mergeActivityTimeline({
        events,
        messages,
        filter: eventFilter,
        order: "desc",
      }),
    [events, messages, eventFilter],
  );

  const activeTasks = useMemo(() => tasks.filter((t) => ACTIVE_STATUSES.has(t.status)), [tasks]);
  const otherTasks = useMemo(() => tasks.filter((t) => !ACTIVE_STATUSES.has(t.status)).slice(0, 10), [tasks]);

  const consumption = useMemo(() => {
    let tokensIn = 0;
    let tokensOut = 0;
    let cost = 0;
    for (const event of events) {
      tokensIn += event.tokens_in;
      tokensOut += event.tokens_out;
      cost += event.cost_usd;
    }
    return { tokensIn, tokensOut, cost };
  }, [events]);

  const postMessage = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const text = body.trim();
    if (!text || sending || !agentId) return;
    setSending(true);
    setSendError(null);
    try {
      const created = await api.messages.create({ agent_id: agentId, body: text });
      setMessages((prev) => foldServerMessage(prev, created));
      setBody("");
      setNotice(`Message sent to ${agent?.name ?? "agent"}.`);
    } catch (err) {
      setSendError(errorMessage(err, "Could not send message."));
    } finally {
      setSending(false);
    }
  };

  if (invalidId || notFound) {
    return (
      <Card className="mx-auto max-w-xl" data-testid="session-not-found">
        <CardBody className="py-8">
          <EmptyState
            icon={<Bot className="h-5 w-5" aria-hidden />}
            title="Agent session not found"
            description={
              agentId
                ? `No accessible agent exists with ID “${shortId(agentId, 36)}”. It may have been removed from the roster.`
                : "The session link is missing an agent ID."
            }
            action={
              <Link href="/live" className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line/20 bg-raised/60 px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent">
                  <ArrowLeft className="h-4 w-4" aria-hidden />
                  Back to Live
                </Link>
            }
          />
        </CardBody>
      </Card>
    );
  }

  if (loading) return <LoadingState label="Loading agent session" />;
  if (!agent) {
    return (
      <ErrorState
        message={error ?? "Agent could not be loaded."}
        onRetry={() => void loadInitial()}
      />
    );
  }

  const handleInterrupt = async () => {
    if (interrupting || !agentId) return;
    setInterrupting(true);
    setInterruptError(null);
    try {
      const res = await sessionControlsApi.interrupt(agentId, {
        cancel_task: true,
        note: interruptNote.trim(),
      });
      setConfirmingInterrupt(false);
      setInterruptNote("");
      setNotice(
        res.cancelled_task_id
          ? "Session interrupted and active task cancelled."
          : "Session interrupted (no active task cancelled).",
      );
      await Promise.allSettled([loadControls(), loadTasks(), loadActivity()]);
    } catch (err) {
      setInterruptError(errorMessage(err, "Could not interrupt session."));
    } finally {
      setInterrupting(false);
    }
  };

  const handleContinue = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const text = followUp.trim();
    if (!text || continuing || !agentId) return;
    setContinuing(true);
    setContinueError(null);
    setContinueSuccess(null);
    try {
      await sessionControlsApi.continue(agentId, text);
      setFollowUp("");
      setContinueSuccess("Follow-up sent — the agent will receive it on its next poll.");
      await Promise.allSettled([loadControls(), loadActivity(), loadTasks()]);
    } catch (err) {
      setContinueError(errorMessage(err, "Could not send follow-up instruction."));
    } finally {
      setContinuing(false);
    }
  };

  const modelLabel = [agent.model_provider, agent.model_id].filter(Boolean).join(" / ") || "Default model";
  const activeInterrupt = Boolean(controls?.active_interrupt);

  return (
    <div data-testid="session-detail-page">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/live"
          className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to Live
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <StreamStateBadge state={streamState} />
          <Link href={`/messages?agent_id=${agent.id}`} className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line/20 bg-raised/60 px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              Full chat thread
            </Link>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void loadActivity();
              void loadTasks();
              void loadControls();
            }}
            aria-label="Refresh session"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Refresh
          </Button>
        </div>
      </div>

      <PageHeader
        eyebrow={`Agent session · ${shortId(agent.id, 8)}`}
        title={agent.name}
        description={agent.description || `Model: ${modelLabel}`}
        actions={<StatusBadge status={agent.status} />}
      />

      <LiveRegion message={notice} />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardBody>
            <p className="mc-label">Model</p>
            <p className="mt-2 break-words text-sm font-medium text-ink">{modelLabel}</p>
            {agent.role && <p className="mt-1 text-xs text-muted">Role: {agent.role}</p>}
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <p className="mc-label">Last seen</p>
            <p className="mt-2 text-sm font-medium text-ink">{formatRelative(agent.last_seen_at)}</p>
            <p className="mt-1 text-xs text-muted">
              {agent.project_ids?.length ?? 0} project{(agent.project_ids?.length ?? 0) === 1 ? "" : "s"}
            </p>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <p className="mc-label">Tokens (recent run events)</p>
            <p className="mt-2 font-mono text-sm font-medium text-ink">
              {consumption.tokensIn} in / {consumption.tokensOut} out
            </p>
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <p className="mc-label">Estimated run cost</p>
            <p className="mt-2 font-mono text-sm font-medium text-ink">
              ${consumption.cost.toFixed(4)}
            </p>
            <p className="mt-1 text-xs text-muted">{activeTasks.length} active task{activeTasks.length === 1 ? "" : "s"}</p>
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-1">
          <Card>
            <CardHeader title="Current tasks" description="Open tasks assigned to this agent." />
            <CardBody className="space-y-3">
              {activeTasks.length === 0 ? (
                <p className="text-sm text-muted">No open tasks assigned to this agent.</p>
              ) : (
                activeTasks.map((task) => (
                  <div key={task.id} className="rounded-lg border border-line/15 bg-bg/40 px-3.5 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/tasks/${task.id}`}
                        className="min-w-0 text-sm font-medium text-ink hover:text-accent"
                      >
                        {task.title}
                      </Link>
                      <StatusBadge status={task.status} />
                    </div>
                    {task.description && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-muted">{task.description}</p>
                    )}
                  </div>
                ))
              )}

              {otherTasks.length > 0 && (
                <details className="pt-1">
                  <summary className="cursor-pointer text-xs text-muted hover:text-ink">
                    Recent completed / closed tasks ({otherTasks.length})
                  </summary>
                  <ul className="mt-2 space-y-2">
                    {otherTasks.map((task) => (
                      <li key={task.id} className="flex items-center justify-between gap-2 text-xs">
                        <Link href={`/tasks/${task.id}`} className="truncate text-muted hover:text-accent">
                          {task.title}
                        </Link>
                        <StatusBadge status={task.status} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              <dl className="border-t border-line/10 pt-3">
                <MetaItem label="Agent ID">
                  <InlineCode>{agent.id}</InlineCode>
                </MetaItem>
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Session controls"
              description="Interrupt a running session or send a follow-up that wakes the agent."
              action={
                <Badge tone={activeInterrupt ? "amber" : "sky"}>
                  {activeInterrupt ? "Interrupted" : "Ready"}
                </Badge>
              }
            />
            <CardBody className="space-y-5">
              <div className="space-y-3">
                <p className="text-xs text-muted">{controlStatusLabel(activeInterrupt)}</p>
                <Field label="Interrupt note (optional)" htmlFor="session-interrupt-note">
                  <Input
                    id="session-interrupt-note"
                    value={interruptNote}
                    maxLength={1000}
                    placeholder="Reason for interrupting…"
                    onChange={(e) => setInterruptNote(e.target.value)}
                  />
                </Field>
                {interruptError && <Alert tone="error">{interruptError}</Alert>}
                <div className="flex flex-wrap items-center gap-2">
                  {confirmingInterrupt ? (
                    <>
                      <Button
                        variant="danger"
                        size="sm"
                        data-testid="session-interrupt-button"
                        loading={interrupting}
                        onClick={() => void handleInterrupt()}
                      >
                        <Ban className="h-3.5 w-3.5" aria-hidden />
                        Confirm interrupt
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={interrupting}
                        onClick={() => setConfirmingInterrupt(false)}
                      >
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="session-interrupt-button"
                      onClick={() => {
                        setInterruptError(null);
                        setConfirmingInterrupt(true);
                      }}
                    >
                      <Ban className="h-3.5 w-3.5" aria-hidden />
                      Interrupt session
                    </Button>
                  )}
                </div>
              </div>

              <form
                onSubmit={(e) => void handleContinue(e)}
                className="space-y-3 border-t border-line/10 pt-4"
              >
                <Field
                  label="Follow-up instruction"
                  htmlFor="session-continue-input"
                  hint="Sends an operator message that clears the interrupt and wakes the agent."
                >
                  <Textarea
                    id="session-continue-input"
                    data-testid="session-continue-input"
                    rows={3}
                    value={followUp}
                    maxLength={4000}
                    placeholder="Resume with the adjusted approach…"
                    onChange={(e) => {
                      setFollowUp(e.target.value);
                      if (continueSuccess) setContinueSuccess(null);
                    }}
                  />
                </Field>
                {continueError && <Alert tone="error">{continueError}</Alert>}
                {continueSuccess && <Alert tone="success">{continueSuccess}</Alert>}
                <Button
                  type="submit"
                  size="sm"
                  data-testid="session-continue-send"
                  loading={continuing}
                  disabled={!followUp.trim() || continuing}
                  className="w-full"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden />
                  Send follow-up
                </Button>
              </form>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Operator message"
              description="Send a direct steering message to this agent."
            />
            <CardBody>
              <form onSubmit={(e) => void postMessage(e)} className="space-y-3">
                <Field label={`Message to ${agent.name}`} htmlFor="session-message-body">
                  <Textarea
                    id="session-message-body"
                    rows={4}
                    value={body}
                    maxLength={4000}
                    placeholder="Steer priorities, ask for a status update, or unblock a task…"
                    onChange={(e) => setBody(e.target.value)}
                  />
                </Field>
                {sendError && <Alert tone="error">{sendError}</Alert>}
                <Button type="submit" loading={sending} disabled={!body.trim()} className="w-full">
                  <Send className="h-3.5 w-3.5" aria-hidden />
                  Send message
                </Button>
              </form>
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader
              title={
                <span className="inline-flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-accent" aria-hidden />
                  Agent output console
                </span>
              }
              description="Live run output from this session's tasks (including streaming CLI output)."
              action={
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-muted hover:text-ink">
                  <input
                    type="checkbox"
                    data-testid="session-follow-output"
                    checked={followOutput}
                    onChange={(e) => setFollowOutput(e.target.checked)}
                    className="h-3.5 w-3.5 accent-cyan-400"
                  />
                  Follow output
                </label>
              }
            />
            <CardBody>
              <div
                ref={consoleRef}
                data-testid="session-output-console"
                role="log"
                aria-label="Agent output console"
                aria-live="off"
                className="max-h-96 min-h-48 overflow-y-auto rounded-xl bg-slate-950 font-mono text-xs leading-relaxed text-sky-100 p-4"
              >
                {consoleLines.length === 0 ? (
                  <div className="text-slate-500">Waiting for agent output…</div>
                ) : (
                  consoleLines.map((line, index) => <div key={index}>{line}</div>)
                )}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Unified activity stream"
              description="Run events and direct/task messages in chronological order (newest first)."
              action={
                <Badge tone="neutral">
                  <MessageSquare className="mr-1 h-3 w-3" aria-hidden />
                  {timeline.length}
                </Badge>
              }
            />
            <CardBody className="space-y-4">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter activity by event type">
                {["all", ...RUN_EVENT_TYPES, "message"].map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={eventFilter === value}
                    onClick={() => setEventFilter(value)}
                    className={
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors " +
                      (eventFilter === value
                        ? "border-accent/30 bg-accent/10 text-accent"
                        : "border-line/15 bg-raised/40 text-muted hover:text-ink")
                    }
                  >
                    {value === "all"
                      ? "All activity"
                      : value === "message"
                        ? "Messages"
                        : formatRunEventType(value)}
                  </button>
                ))}
              </div>
              <ActivityTimelineList
                items={timeline}
                emptyLabel={
                  eventFilter === "all"
                    ? "No run events or messages recorded for this agent yet."
                    : "No activity matches this filter."
                }
              />
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function SessionDetailPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading session" />}>
      <SessionInner />
    </Suspense>
  );
}
