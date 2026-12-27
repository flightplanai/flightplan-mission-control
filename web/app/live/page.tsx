"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Bot,
  Cpu,
  Link2,
  Radio,
  Search,
  Send,
  Zap,
} from "lucide-react";
import { api } from "@/lib/api";
import type { McStreamEvent } from "@/lib/chatStream";
import { errorMessage, formatCompact, formatRelative, formatUsd } from "@/lib/format";
import {
  LIVE_REFRESH_STREAM_TYPES,
  filterLiveSessions,
  liveSessionTimestamp,
  mergeRunEvents,
  runEventFromStreamPayload,
  runEventsApi,
  summarizeSessionActivity,
  type LiveSessionItem,
} from "@/lib/runEvents";
import type { Message } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  Input,
  LiveRegion,
  LoadingState,
  StatCard,
  StatusBadge,
} from "@/components/ui";
import { StreamStateBadge } from "@/components/runlive/StreamStateBadge";
import { useRunLiveStream } from "@/components/runlive/useRunLiveStream";

const POLL_INTERVAL_MS = 6_000;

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

function LiveInner() {
  const [sessions, setSessions] = useState<LiveSessionItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [generatedAt, setGeneratedAt] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState<Record<string, boolean>>({});
  const [cardErrors, setCardErrors] = useState<Record<string, string | null>>({});

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);

  const loadLive = useCallback(async (initial = false) => {
    const seq = ++requestSeqRef.current;
    if (initial) setLoading(true);
    try {
      const data = await runEventsApi.live();
      if (seq !== requestSeqRef.current) return;
      setSessions(data.items);
      setTotal(data.total);
      setGeneratedAt(data.generated_at);
      setError(null);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setError(errorMessage(err, "Could not load live sessions."));
      setSessions((prev) => prev ?? []);
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, []);

  const scheduleRefresh = useCallback(() => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      void loadLive(false);
    }, 350);
  }, [loadLive]);

  useEffect(() => {
    void loadLive(true);
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [loadLive]);

  const onStreamEvent = useCallback(
    (streamEvent: McStreamEvent) => {
      if (streamEvent.type === "run_event.created") {
        const event = runEventFromStreamPayload(streamEvent.data);
        if (event?.agent_id) {
          const targetAgentId = event.agent_id;
          setSessions((prev) =>
            prev
              ? prev.map((session) => {
                  if (session.agent_id !== targetAgentId) return session;
                  const merged = mergeRunEvents(
                    session.last_event ? [session.last_event] : [],
                    [event],
                  );
                  return { ...session, last_event: merged[merged.length - 1] ?? session.last_event };
                })
              : prev,
          );
        }
      } else if (streamEvent.type === "message.created" && isStreamMessage(streamEvent.data)) {
        const msg = streamEvent.data;
        const targetAgent = msg.agent_id ?? (msg.sender_type === "agent" ? msg.sender_id : null);
        if (targetAgent) {
          const lastMessage = {
            id: msg.id,
            body: msg.body,
            sender_type: msg.sender_type,
            agent_id: msg.agent_id ?? null,
            created_at: msg.created_at,
          };
          setSessions((prev) =>
            prev
              ? prev.map((session) =>
                  session.agent_id === targetAgent ? { ...session, last_message: lastMessage } : session,
                )
              : prev,
          );
        }
      }
      if (LIVE_REFRESH_STREAM_TYPES.has(streamEvent.type)) {
        scheduleRefresh();
      }
    },
    [scheduleRefresh],
  );

  const streamState = useRunLiveStream({ onEvent: onStreamEvent });

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadLive(false);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [loadLive]);

  const sendQuickMessage = async (session: LiveSessionItem, event?: React.FormEvent) => {
    event?.preventDefault();
    const body = (drafts[session.agent_id] ?? "").trim();
    if (!body || sending[session.agent_id]) return;
    setSending((prev) => ({ ...prev, [session.agent_id]: true }));
    setCardErrors((prev) => ({ ...prev, [session.agent_id]: null }));
    try {
      const created = await api.messages.create({ agent_id: session.agent_id, body });
      setDrafts((prev) => ({ ...prev, [session.agent_id]: "" }));
      setNotice(`Message sent to ${session.agent_name}.`);
      if (created && typeof created.id === "string") {
        setSessions((prev) =>
          prev
            ? prev.map((item) =>
                item.agent_id === session.agent_id
                  ? {
                      ...item,
                      last_message: {
                        id: created.id,
                        body: created.body,
                        sender_type: created.sender_type,
                        agent_id: created.agent_id ?? null,
                        created_at: created.created_at,
                      },
                    }
                  : item,
              )
            : prev,
        );
      }
      scheduleRefresh();
    } catch (err) {
      setCardErrors((prev) => ({
        ...prev,
        [session.agent_id]: errorMessage(err, `Could not message ${session.agent_name}.`),
      }));
    } finally {
      setSending((prev) => ({ ...prev, [session.agent_id]: false }));
    }
  };

  const filtered = useMemo(
    () => filterLiveSessions(sessions ?? [], query),
    [sessions, query],
  );

  const stats = useMemo(() => {
    const list = sessions ?? [];
    const active = list.filter((s) => s.active_task_count > 0).length;
    const online = list.filter((s) => s.status === "online").length;
    const tokens = list.reduce((sum, s) => sum + s.tokens_in + s.tokens_out, 0);
    const cost = list.reduce((sum, s) => sum + s.cost_usd, 0);
    return { active, online, tokens, cost };
  }, [sessions]);

  const rosterEmpty = (sessions?.length ?? 0) === 0 && total === 0 && !error;

  return (
    <div data-testid="live-page">
      {/* Hero banner */}
      <Card className="mb-6 border-accent/20 bg-gradient-to-br from-accent/[0.08] via-surface/90 to-violet-500/[0.06]">
        <CardBody className="py-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge tone="accent">
                  <Radio className="mr-1.5 h-3 w-3" aria-hidden />
                  Fleet live operations
                </Badge>
                <StreamStateBadge state={streamState} />
              </div>
              <h1 className="text-3xl font-semibold tracking-tight text-ink">Live sessions</h1>
              <p className="mt-2 text-sm leading-relaxed text-muted text-pretty">
                Watch every agent session in real time, follow run events and token burn, and steer
                agents directly from their session card without losing context.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/agents" className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line/20 bg-raised/60 px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent">
                  <Bot className="h-4 w-4" aria-hidden />
                  Agent roster
                </Link>
              <Link href="/connect" className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink transition-colors hover:bg-accent/90">
                  <Link2 className="h-4 w-4" aria-hidden />
                  Connect agent
                </Link>
            </div>
          </div>
          {generatedAt && (
            <p className="mt-4 font-mono text-[11px] text-faint">
              Snapshot {formatRelative(generatedAt)} · auto-refreshes every 6s and on SSE events
            </p>
          )}
        </CardBody>
      </Card>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active sessions" value={stats.active} hint={`${total} ${total === 1 ? "agent" : "agents"} on roster`} icon={<Activity className="h-4 w-4" />} tone="accent" />
        <StatCard label="Online agents" value={stats.online} hint="Seen in the last 5 minutes" icon={<Zap className="h-4 w-4" />} />
        <StatCard label="Tokens consumed" value={formatCompact(stats.tokens)} hint="Summed from run events" icon={<Cpu className="h-4 w-4" />} />
        <StatCard label="Run cost" value={formatUsd(stats.cost)} hint="Reported runtime cost" icon={<Cpu className="h-4 w-4" />} />
      </div>

      <LiveRegion message={notice} />

      {error && (
        <Alert tone="error" className="mb-4" data-testid="live-error">
          {error}
        </Alert>
      )}

      {!rosterEmpty && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
              aria-hidden
            />
            <Input
              aria-label="Filter live sessions"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter sessions by name, status, task or activity…"
              className="pl-9"
              data-testid="live-filter-input"
            />
          </div>
          <p className="text-xs text-muted">
            Showing {filtered.length} of {sessions?.length ?? 0} sessions
          </p>
        </div>
      )}

      {loading ? (
        <LoadingState label="Loading live sessions" />
      ) : rosterEmpty ? (
        <EmptyState
          icon={<Bot className="h-5 w-5" aria-hidden />}
          title="Connect your first agent"
          description="Once an agent connects to Mission Control and starts a task, its live session, run events and token usage appear here automatically."
          action={
            <Link href="/connect" className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink transition-colors hover:bg-accent/90">
                <Link2 className="h-4 w-4" aria-hidden />
                Connect your first agent
              </Link>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No sessions match your filter"
          description="Try another agent name, status or task title, or clear the filter."
          action={
            <Button variant="secondary" onClick={() => setQuery("")}>
              Clear filter
            </Button>
          }
        />
      ) : (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3" data-testid="live-session-grid">
          {filtered.map((session) => {
            const lastTimestamp = liveSessionTimestamp(session);
            const eventIsNewer =
              session.last_event &&
              (!session.last_message ||
                Date.parse(session.last_event.created_at) >= Date.parse(session.last_message.created_at));
            return (
              <Card
                key={session.agent_id}
                className="flex flex-col transition-colors hover:border-line/30"
                data-testid="live-session-card"
              >
                <div className="flex items-start justify-between gap-3 border-b border-line/10 px-5 py-4">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent">
                      <Bot className="h-5 w-5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold text-ink">
                        {session.agent_name}
                      </h2>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <StatusBadge status={session.status} />
                        {session.active_task_count > 0 && (
                          <Badge tone="sky">{session.active_task_count} active</Badge>
                        )}
                      </div>
                    </div>
                  </div>
                  <Link
                    href={`/sessions/${session.agent_id}`}
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent hover:underline"
                    aria-label={`Open session view for ${session.agent_name}`}
                  >
                    Session
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>

                <CardBody className="flex flex-1 flex-col space-y-4">
                  <div className="rounded-xl border border-line/15 bg-bg/40 px-3.5 py-3">
                    <p className="mc-label mb-1.5">Current task</p>
                    {session.current_task ? (
                      <div className="space-y-1.5">
                        <Link
                          href={`/tasks/${session.current_task.id}`}
                          className="block truncate text-sm font-medium text-ink hover:text-accent"
                          title={session.current_task.title}
                        >
                          {session.current_task.title}
                        </Link>
                        <div className="flex items-center justify-between gap-2">
                          <StatusBadge status={session.current_task.status} />
                          <Link
                            href={`/tasks/${session.current_task.id}`}
                            className="text-xs text-accent hover:underline"
                          >
                            Open task
                          </Link>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm text-muted">No active task assigned</p>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-faint">
                      <span>{eventIsNewer ? "Latest run event" : "Latest message"}</span>
                      {lastTimestamp && <span>{formatRelative(lastTimestamp)}</span>}
                    </div>
                    <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink/90">
                      {summarizeSessionActivity(session)}
                    </p>
                  </div>

                  <div className="mt-auto flex items-center justify-between border-t border-line/10 pt-3 font-mono text-[11px] text-muted">
                    <span>
                      {formatCompact(session.tokens_in)} in · {formatCompact(session.tokens_out)} out
                    </span>
                    <span>{formatUsd(session.cost_usd)}</span>
                  </div>

                  {cardErrors[session.agent_id] && (
                    <Alert tone="error">{cardErrors[session.agent_id]}</Alert>
                  )}

                  <form
                    onSubmit={(e) => void sendQuickMessage(session, e)}
                    className="flex items-center gap-2"
                  >
                    <Input
                      value={drafts[session.agent_id] ?? ""}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [session.agent_id]: e.target.value }))
                      }
                      placeholder={`Message ${session.agent_name}…`}
                      aria-label={`Quick message to ${session.agent_name}`}
                      maxLength={4000}
                      className="h-9 text-xs"
                    />
                    <Button
                      type="submit"
                      size="icon-sm"
                      loading={Boolean(sending[session.agent_id])}
                      disabled={!(drafts[session.agent_id] ?? "").trim()}
                      aria-label={`Send message to ${session.agent_name}`}
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden />
                    </Button>
                  </form>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function LivePage() {
  return (
    <Suspense fallback={<LoadingState label="Loading live view" />}>
      <LiveInner />
    </Suspense>
  );
}
