"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Inbox, Plus, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { belongsToAgentThread } from "@/lib/chatStream";
import type { McStreamEvent } from "@/lib/chatStream";
import { cx, errorMessage } from "@/lib/format";
import type { Agent, Message, Project } from "@/lib/types";
import { Alert, Button, LiveRegion, Select, SkeletonBlock } from "@/components/ui";
import AgentChatPane from "./AgentChatPane";
import { MissionChatSidebar, type ChatSidebarMode, type SidebarPreview } from "./MissionChatSidebar";
import ProjectChatPane from "./ProjectChatPane";
import { useChatEventStream } from "./useChatEventStream";
import { useChatViewportHeight } from "./useChatViewportHeight";

export function AgentChatWorkspace() {
  const router = useRouter();
  const pathname = usePathname() || "/messages";
  const searchParams = useSearchParams();
  const agentParam = searchParams.get("agent_id");
  const projectParam = searchParams.get("project_id");

  const rootRef = useChatViewportHeight<HTMLDivElement>();

  const [mode, setMode] = useState<ChatSidebarMode>(projectParam ? "projects" : "agents");
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(agentParam);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(projectParam);
  const [mobileShowThread, setMobileShowThread] = useState(Boolean(agentParam || projectParam));

  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [previews, setPreviews] = useState<Record<string, SidebarPreview | undefined>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [liveNotice, setLiveNotice] = useState<string | null>(null);
  const streamSeqRef = useRef(0);
  const [streamQueue, setStreamQueue] = useState<Array<{ seq: number; event: McStreamEvent }>>([]);

  const selectedAgentIdRef = useRef<string | null>(selectedAgentId);
  selectedAgentIdRef.current = selectedAgentId;

  // Deep-link query sync (`/messages?agent_id=...` or `?project_id=...`).
  useEffect(() => {
    if (projectParam) {
      setMode("projects");
      setSelectedProjectId(projectParam);
      setMobileShowThread(true);
    } else if (agentParam) {
      setMode("agents");
      setSelectedAgentId(agentParam);
      setMobileShowThread(true);
    }
  }, [agentParam, projectParam]);

  const replaceQuery = useCallback(
    (query: string) => {
      router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
    },
    [pathname, router],
  );

  const selectAgent = useCallback(
    (agentId: string) => {
      setMode("agents");
      setSelectedAgentId(agentId);
      setMobileShowThread(true);
      replaceQuery(`agent_id=${encodeURIComponent(agentId)}`);
    },
    [replaceQuery],
  );

  const selectProject = useCallback(
    (projectId: string) => {
      setMode("projects");
      setSelectedProjectId(projectId);
      setMobileShowThread(true);
      replaceQuery(`project_id=${encodeURIComponent(projectId)}`);
    },
    [replaceQuery],
  );

  const updatePreview = useCallback((agentId: string, preview: SidebarPreview) => {
    setPreviews((previous) => {
      const existing = previous[agentId];
      if (existing && Date.parse(existing.createdAt) > Date.parse(preview.createdAt)) {
        return previous;
      }
      return { ...previous, [agentId]: preview };
    });
  }, []);

  // Load real last-message previews for visible agents (threads return ascending).
  const hydratePreviews = useCallback(
    async (list: Agent[]) => {
      const sample = list.slice(0, 14);
      const entries = await Promise.all(
        sample.map(async (agent) => {
          try {
            const res = await api.messages.directThread(agent.id, 200);
            const thread = res.items
              .filter((m) => belongsToAgentThread(m, agent.id))
              .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
            const last = thread[thread.length - 1];
            if (!last) return null;
            return [
              agent.id,
              { body: last.body, createdAt: last.created_at, outgoing: last.sender_type !== "agent" },
            ] as const;
          } catch {
            return null;
          }
        }),
      );
      setPreviews((previous) => {
        const next = { ...previous };
        for (const entry of entries) {
          if (!entry) continue;
          const [agentId, preview] = entry;
          const existing = next[agentId];
          if (!existing || Date.parse(preview.createdAt) >= Date.parse(existing.createdAt)) {
            next[agentId] = preview;
          }
        }
        return next;
      });
    },
    [],
  );

  const loadRoster = useCallback(
    async (initial = false) => {
      if (!initial) setRefreshing(true);
      try {
        const [agentResult, projectResult] = await Promise.all([
          api.agents.list(),
          api.projects.list(),
        ]);
        const list = agentResult.items;
        setAgents(list);
        setProjects(projectResult.items);
        setRosterError(null);

        const addressed = agentParam ?? selectedAgentIdRef.current;
        if (addressed && list.some((a) => a.id === addressed)) {
          if (selectedAgentIdRef.current !== addressed) setSelectedAgentId(addressed);
        } else if (!selectedAgentIdRef.current || !list.some((a) => a.id === selectedAgentIdRef.current)) {
          const firstId = list[0]?.id ?? null;
          setSelectedAgentId(firstId);
          if (firstId && agentParam) {
            // Addressed agent no longer exists — fall back to first roster agent.
            replaceQuery(`agent_id=${encodeURIComponent(firstId)}`);
          }
        }
        void hydratePreviews(list);
      } catch (err) {
        setRosterError(errorMessage(err, "Could not load the agent roster."));
        setAgents((prev) => prev ?? []);
      } finally {
        setRefreshing(false);
      }
    },
    [agentParam, hydratePreviews, replaceQuery],
  );

  useEffect(() => {
    void loadRoster(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Quiet roster heartbeat refresh for liveness badges.
  useEffect(() => {
    const id = window.setInterval(() => {
      api.agents
        .list()
        .then((result) => setAgents(result.items))
        .catch(() => undefined);
    }, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const onStreamEvent = useCallback(
    (event: McStreamEvent) => {
      const seq = ++streamSeqRef.current;
      setStreamQueue((prev) => [...prev.slice(-49), { seq, event }]);
      if (event.type === "message.created") {
        const message = event.data as Message | undefined;
        if (!message || typeof message.body !== "string") return;
        const directTarget =
          message.agent_id ??
          (message.sender_type === "agent" && !message.project_id ? message.sender_id ?? null : null);
        if (directTarget && message.project_id == null && message.task_id == null) {
          updatePreview(directTarget, {
            body: message.body,
            createdAt: message.created_at,
            outgoing: message.sender_type !== "agent",
          });
        }
        setLiveNotice(
          message.sender_type === "agent" ? "New agent reply received." : "New message received.",
        );
      }
    },
    [updatePreview],
  );

  const streamState = useChatEventStream({ onEvent: onStreamEvent });

  const agentNames = useMemo(
    () => new Map((agents ?? []).map((agent) => [agent.id, agent.name])),
    [agents],
  );

  const selectedAgent =
    (agents ?? []).find((agent) => agent.id === selectedAgentId) ??
    (agents && agents.length > 0 ? agents[0] : undefined);
  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;

  const draftKey =
    mode === "projects" && selectedProject ? `project:${selectedProject.id}` : `agent:${selectedAgent?.id ?? ""}`;

  return (
    <div
      ref={rootRef}
      className="flex min-h-[28rem] flex-col"
      style={{ height: "calc(100dvh - var(--mc-chat-offset, 15rem))" }}
      data-testid="messages-page"
    >
      <LiveRegion message={liveNotice} />

      {/* FlightPlan MC Chat hero header */}
      <header className="relative mb-3 shrink-0 overflow-hidden rounded-2xl border border-line/15 bg-surface/85 px-4 py-3 sm:px-6 sm:py-4">
        <div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(680px_220px_at_75%_120%,rgb(var(--accent)/0.11),transparent_68%),radial-gradient(420px_200px_at_20%_120%,rgb(47_123_255/0.1),transparent_70%)]"
          aria-hidden
        />
        <div className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
          <div className="min-w-0">
            <p className="hidden items-center gap-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-muted sm:flex">
              <span className="inline-block h-[2px] w-5 rounded-full bg-accent" aria-hidden />
              Mission Control
            </p>
            <h1 className="mt-0 bg-gradient-to-r from-ink via-ink to-accent bg-clip-text text-2xl font-semibold leading-none tracking-[-0.035em] text-transparent sm:mt-1.5 sm:text-3xl">
              Chat
            </h1>
            <p className="mt-1.5 text-balance text-xs text-muted sm:text-sm">
              Talk to your agents and see their replies in one place.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Live-connection indicator reflects real stream state only */}
            <span
              data-testid="chat-connection-status"
              data-state={streamState}
              title={
                streamState === "live"
                  ? "Live SSE push stream connected; 6s polling also active"
                  : "Live stream not connected; refreshing via polling (reconnecting automatically)"
              }
              className={cx(
                "inline-flex h-9 items-center gap-2 rounded-full border px-3 font-mono text-[11px]",
                streamState === "live"
                  ? "border-accent/30 bg-accent/10 text-accent"
                  : streamState === "connecting"
                    ? "border-line/20 bg-raised/60 text-muted"
                    : "border-amber-400/30 bg-amber-400/10 text-amber-200",
              )}
              role="status"
              aria-label={`Connection: ${streamState === "live" ? "Live push" : streamState === "connecting" ? "Connecting" : "Polling"}`}
            >
              <span
                className={cx(
                  "h-2 w-2 rounded-full",
                  streamState === "live"
                    ? "bg-accent shadow-[0_0_8px_rgb(var(--accent)/0.8)]"
                    : streamState === "connecting"
                      ? "animate-pulse bg-faint motion-reduce:animate-none"
                      : "bg-amber-300",
                )}
                aria-hidden
              />
              {streamState === "live" ? "Live push" : streamState === "connecting" ? "Connecting" : "Polling"}
            </span>

            {(agents ?? []).length > 0 && (
              <Select
                aria-label="New chat — pick an agent"
                value=""
                onChange={(event) => {
                  if (event.target.value) selectAgent(event.target.value);
                }}
                wrapperClassName="w-36"
                className="h-9 text-xs"
              >
                <option value="">New chat…</option>
                {(agents ?? []).map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </Select>
            )}

            <Button
              variant="secondary"
              onClick={() => void loadRoster(false)}
              disabled={refreshing}
              aria-label="Refresh agents"
            >
              <RefreshCw
                className={cx("h-4 w-4", refreshing && "animate-spin motion-reduce:animate-none")}
                aria-hidden
              />
              Refresh agents
            </Button>
          </div>
        </div>
      </header>

      {rosterError && (
        <Alert tone="error" className="mb-3 shrink-0">
          {rosterError}
        </Alert>
      )}

      {agents === null ? (
        <div className="mc-card flex-1 space-y-4 p-6" aria-busy="true" aria-label="Opening chat">
          <SkeletonBlock className="h-8 w-64" />
          <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
            <div className="space-y-2">
              <SkeletonBlock className="h-16 w-full" />
              <SkeletonBlock className="h-16 w-full" />
              <SkeletonBlock className="h-16 w-full" />
            </div>
            <SkeletonBlock className="h-56 w-full" />
          </div>
        </div>
      ) : mode === "agents" && agents.length === 0 ? (
        /* Screenshot-faithful "No agents yet" empty state */
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-dashed border-line/20 bg-surface/35 p-6">
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-accent/25 bg-accent/10 text-accent">
              <Inbox className="h-6 w-6" aria-hidden />
            </span>
            <div>
              <h2 className="text-base font-semibold text-ink">No agents yet</h2>
              <p className="mt-1 text-sm text-muted">
                Connect your first agent to start a conversation.
              </p>
              <div className="mt-4 flex flex-wrap gap-2.5">
                <Link
                  href="/agents"
                  className="inline-flex h-11 items-center justify-center rounded-[3px] border border-accent/80 bg-gradient-to-r from-[#6ef0ed] to-[#7cbcf8] px-4 text-sm font-bold text-[#062331] shadow-[0_18px_38px_-12px_rgb(var(--accent)/0.4)] transition-opacity hover:opacity-95"
                >
                  Connect your first agent
                </Link>
                <Link
                  href="/agents"
                  className="inline-flex h-11 items-center justify-center rounded-xl border border-line/25 bg-raised/70 px-4 text-sm font-medium text-ink transition-colors hover:border-accent/35"
                >
                  View agents
                </Link>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="mc-card flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-2xl p-0 lg:grid lg:grid-cols-[19rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[21rem_minmax(0,1fr)]">
          <MissionChatSidebar
            mode={mode}
            onModeChange={(next) => {
              setMode(next);
              setMobileShowThread(false);
              if (next === "projects" && !selectedProject && projects[0]) {
                setSelectedProjectId(projects[0].id);
              }
            }}
            agents={agents}
            selectedAgentId={selectedAgent?.id ?? null}
            onSelectAgent={selectAgent}
            previews={previews}
            projects={projects}
            selectedProjectId={selectedProject?.id ?? null}
            onSelectProject={selectProject}
            className={cx("lg:flex", mobileShowThread ? "hidden" : "flex w-full flex-1")}
          />

          <div
            className={cx(
              "min-h-0 min-w-0 flex-1 flex-col",
              mobileShowThread ? "flex" : "hidden lg:flex",
            )}
          >
            {mode === "agents" ? (
              selectedAgent ? (
                <AgentChatPane
                  key={selectedAgent.id}
                  agent={selectedAgent}
                  agentNames={agentNames}
                  draft={drafts[`agent:${selectedAgent.id}`] ?? ""}
                  onDraftChange={(value) =>
                    setDrafts((prev) => ({ ...prev, [`agent:${selectedAgent.id}`]: value }))
                  }
                  streamQueue={streamQueue}
                  onPreviewUpdate={updatePreview}
                  onBack={() => setMobileShowThread(false)}
                />
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-muted">
                  <Bot className="h-6 w-6 text-faint" aria-hidden />
                  <p>Select an agent on the left to open a direct chat.</p>
                </div>
              )
            ) : selectedProject ? (
              <ProjectChatPane
                key={selectedProject.id}
                project={selectedProject}
                agentNames={agentNames}
                draft={drafts[draftKey] ?? ""}
                onDraftChange={(value) => setDrafts((prev) => ({ ...prev, [draftKey]: value }))}
                streamQueue={streamQueue}
                onBack={() => setMobileShowThread(false)}
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted">
                <Plus className="h-5 w-5 text-faint" aria-hidden />
                <p>No project selected. Pick a project on the left, or switch to Agents.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default AgentChatWorkspace;
