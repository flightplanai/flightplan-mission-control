"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Bot, RefreshCw } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import {
  belongsToAgentThread,
  foldServerMessage,
  isOptimisticMessage,
  mergeDirectives,
  mergeMessages,
} from "@/lib/chatStream";
import type { McStreamEvent } from "@/lib/chatStream";
import { cx, errorMessage, initials } from "@/lib/format";
import type { Agent, Directive, Message } from "@/lib/types";
import { StatusBadge } from "@/components/ui";
import ChatComposer, { type ComposerMode } from "./ChatComposer";
import ChatTimeline from "./ChatTimeline";
import DirectivesStrip from "./DirectivesStrip";
import type { SidebarPreview } from "./MissionChatSidebar";
import { agentModelOrRole, presenceLabel } from "./chatUi";

const POLL_INTERVAL_MS = 6_000;
const DIRECTIVE_POLL_MS = 5_000;

export interface StreamQueueItem {
  seq: number;
  event: McStreamEvent;
}

export function AgentChatPane({
  agent,
  agentNames,
  draft,
  onDraftChange,
  streamQueue,
  onPreviewUpdate,
  onBack,
}: {
  agent: Agent;
  agentNames: Map<string, string>;
  draft: string;
  onDraftChange: (value: string) => void;
  streamQueue: StreamQueueItem[];
  onPreviewUpdate: (agentId: string, preview: SidebarPreview) => void;
  onBack: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [directives, setDirectives] = useState<Directive[]>([]);
  const [directivesLoading, setDirectivesLoading] = useState(true);
  const [directivesError, setDirectivesError] = useState<string | null>(null);

  const [mode, setMode] = useState<ComposerMode>("message");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [networkOffline, setNetworkOffline] = useState(
    () => typeof navigator !== "undefined" && navigator.onLine === false,
  );

  const sendingRef = useRef(false);

  useEffect(() => {
    const online = () => setNetworkOffline(false);
    const offline = () => setNetworkOffline(true);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, []);

  const publishPreview = useCallback(
    (items: Message[]) => {
      const last = items[items.length - 1];
      if (!last) return;
      onPreviewUpdate(agent.id, {
        body: last.body,
        createdAt: last.created_at,
        outgoing: last.sender_type !== "agent",
      });
    },
    [agent.id, onPreviewUpdate],
  );

  const loadThread = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const result = await api.messages.directThread(agent.id, 200);
        const fresh = result.items.filter((m) => belongsToAgentThread(m, agent.id));
        setMessages((prev) =>
          mergeMessages(prev.filter(isOptimisticMessage), fresh),
        );
        const list = [...fresh].sort(
          (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
        );
        publishPreview(list);
        setError(null);
      } catch (err) {
        setError(errorMessage(err, "Could not load this conversation."));
      } finally {
        setLoading(false);
      }
    },
    [agent.id, publishPreview],
  );

  const loadDirectives = useCallback(
    async (quiet = false) => {
      if (!quiet) setDirectivesLoading(true);
      try {
        const result = await api.directives.list({ agent_id: agent.id });
        setDirectives(mergeDirectives([], result.items));
        setDirectivesError(null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setDirectivesError("Directives endpoint is not available on this API yet.");
        } else {
          setDirectivesError(errorMessage(err, "Could not load directives."));
        }
      } finally {
        setDirectivesLoading(false);
      }
    },
    [agent.id],
  );

  useEffect(() => {
    setMessages([]);
    setDirectives([]);
    setLoading(true);
    void loadThread(false);
    void loadDirectives(false);
  }, [loadThread, loadDirectives]);

  // Always-on lightweight polling fallback (SSE pushes arrive faster in between).
  useEffect(() => {
    const poll = window.setInterval(() => {
      void loadThread(true);
    }, POLL_INTERVAL_MS);
    const directivePoll = window.setInterval(() => {
      void loadDirectives(true);
    }, DIRECTIVE_POLL_MS);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(directivePoll);
    };
  }, [loadThread, loadDirectives]);

  // Live SSE events from the workspace stream (queue avoids losing batched frames).
  const lastSeqRef = useRef(streamQueue.length > 0 ? streamQueue[streamQueue.length - 1].seq : 0);
  useEffect(() => {
    for (const item of streamQueue) {
      if (item.seq <= lastSeqRef.current) continue;
      lastSeqRef.current = item.seq;
      const streamEvent = item.event;
      if (streamEvent.type === "message.created") {
        const incoming = streamEvent.data as Message | undefined;
        if (!incoming || typeof incoming.id !== "string") continue;
        if (!belongsToAgentThread(incoming, agent.id)) continue;
        onPreviewUpdate(agent.id, {
          body: incoming.body,
          createdAt: incoming.created_at,
          outgoing: incoming.sender_type !== "agent",
        });
        setMessages((prev) => foldServerMessage(prev, incoming));
      } else if (
        streamEvent.type === "directive.created" ||
        streamEvent.type === "directive.updated"
      ) {
        const incoming = streamEvent.data as Directive | undefined;
        if (!incoming || incoming.agent_id !== agent.id) continue;
        setDirectives((prev) => mergeDirectives(prev, [incoming]));
      }
    }
  }, [streamQueue, agent.id, onPreviewUpdate]);

  const focusComposer = useCallback(() => {
    const el = document.getElementById(`chat-composer-${agent.id}`);
    if (el instanceof HTMLTextAreaElement) el.focus();
  }, [agent.id]);

  const submit = async () => {
    const body = draft.trim();
    if (!body || sendingRef.current || networkOffline) return;
    sendingRef.current = true;
    setSending(true);
    setSendError(null);
    setStatusMessage(null);

    if (mode === "directive") {
      try {
        const created = await api.directives.create({ agent_id: agent.id, body });
        onDraftChange("");
        setDirectives((prev) => mergeDirectives(prev, [created]));
        setStatusMessage("Directive sent — agent will acknowledge and execute.");
        void loadDirectives(true);
      } catch (err) {
        onDraftChange(body);
        setSendError(errorMessage(err, "Could not send the directive. Your draft was restored."));
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
      return;
    }

    const optimistic: Message = {
      id: `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      agent_id: agent.id,
      project_id: null,
      task_id: null,
      sender_type: "user",
      sender_id: null,
      body,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => mergeMessages(prev, [optimistic]));
    onDraftChange("");
    try {
      const created = await api.messages.create({ agent_id: agent.id, body });
      setMessages((prev) => {
        const withoutTemp = prev.filter((m) => m.id !== optimistic.id);
        return foldServerMessage(withoutTemp, created);
      });
      setStatusMessage("Message sent to agent queue.");
      void loadThread(true);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      onDraftChange(body);
      setSendError(errorMessage(err, "Could not send the message. Your draft was restored."));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  return (
    <section
      aria-label={`Chat with ${agent.name}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg/25"
      data-testid="agent-chat-pane"
    >
      <header className="flex min-w-0 shrink-0 flex-wrap items-center gap-2.5 border-b border-line/10 bg-surface/75 px-3 py-2.5 sm:px-4 sm:py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversations"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink lg:hidden"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </button>

        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-xs font-semibold text-accent">
          {initials(agent.name, "A")}
          <span
            className={cx(
              "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface",
              agent.status === "online" ? "bg-accent" : agent.status === "stale" ? "bg-amber-300" : "bg-faint",
            )}
            aria-hidden
          />
        </span>

        <div className="min-w-0 flex-1 basis-32">
          <h2 className="truncate text-sm font-semibold text-ink sm:text-base">{agent.name}</h2>
          <p className="truncate text-xs text-muted">
            {agentModelOrRole(agent)} · {presenceLabel(agent.status)}
          </p>
        </div>

        <StatusBadge status={String(agent.status)} className="hidden sm:inline-flex" />

        <Link
          href={`/agents/${agent.id}`}
          className="inline-flex h-9 items-center gap-1 rounded-lg border border-line/15 bg-raised/50 px-2.5 text-xs font-medium text-muted transition-colors hover:border-accent/30 hover:text-ink"
        >
          <Bot className="h-3.5 w-3.5 sm:hidden" aria-hidden />
          <span className="hidden sm:inline">View agent</span>
          <ArrowUpRight className="h-3 w-3" aria-hidden />
        </Link>

        <button
          type="button"
          onClick={() => {
            void loadThread(false);
            void loadDirectives(false);
          }}
          aria-label="Reload conversation"
          title="Reload conversation"
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-line/15 bg-raised/40 text-muted transition-colors hover:text-ink"
        >
          <RefreshCw className={cx("h-3.5 w-3.5", loading && "animate-spin motion-reduce:animate-none")} aria-hidden />
        </button>
      </header>

      <DirectivesStrip
        directives={directives}
        loading={directivesLoading}
        error={directivesError}
        onRetry={() => void loadDirectives(false)}
        onComposeDirective={() => {
          setMode("directive");
          setSendError(null);
          focusComposer();
        }}
      />

      <ChatTimeline
        threadKey={agent.id}
        agentName={agent.name}
        agentNames={agentNames}
        messages={messages}
        loading={loading}
        error={error}
        onRetry={() => void loadThread(false)}
        onQuickPrompt={(text) => {
          if (mode !== "message") setMode("message");
          onDraftChange(text);
          focusComposer();
        }}
      />

      <ChatComposer
        threadKey={agent.id}
        targetName={agent.name}
        allowDirective
        mode={mode}
        onModeChange={(next) => {
          setMode(next);
          setSendError(null);
          setStatusMessage(null);
        }}
        value={draft}
        onChange={(value) => {
          onDraftChange(value);
          if (sendError) setSendError(null);
          if (statusMessage) setStatusMessage(null);
        }}
        sending={sending}
        networkOffline={networkOffline}
        error={sendError}
        statusMessage={statusMessage}
        onSubmit={submit}
      />
    </section>
  );
}

export default AgentChatPane;
