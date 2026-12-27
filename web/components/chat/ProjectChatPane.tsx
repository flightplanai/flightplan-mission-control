"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, FolderKanban, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import {
  belongsToProjectThread,
  foldServerMessage,
  isOptimisticMessage,
  mergeMessages,
} from "@/lib/chatStream";
import type { McStreamEvent } from "@/lib/chatStream";
import { cx, errorMessage } from "@/lib/format";
import type { Message, Project } from "@/lib/types";
import ChatComposer from "./ChatComposer";
import ChatTimeline from "./ChatTimeline";

export function ProjectChatPane({
  project,
  agentNames,
  draft,
  onDraftChange,
  streamQueue,
  onBack,
}: {
  project: Project;
  agentNames: Map<string, string>;
  draft: string;
  onDraftChange: (value: string) => void;
  streamQueue: Array<{ seq: number; event: McStreamEvent }>;
  onBack: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const result = await api.messages.list({ project_id: project.id, limit: 200 });
        const fresh = result.items.filter((m) => belongsToProjectThread(m, project.id));
        setMessages((prev) => mergeMessages(prev.filter(isOptimisticMessage), fresh));
        setError(null);
      } catch (err) {
        setError(errorMessage(err, "Could not load project messages."));
      } finally {
        setLoading(false);
      }
    },
    [project.id],
  );

  useEffect(() => {
    void load(false);
    const poll = window.setInterval(() => {
      void load(true);
    }, 6_000);
    return () => window.clearInterval(poll);
  }, [load]);

  const lastSeqRef = useRef(streamQueue.length > 0 ? streamQueue[streamQueue.length - 1].seq : 0);
  useEffect(() => {
    for (const item of streamQueue) {
      if (item.seq <= lastSeqRef.current) continue;
      lastSeqRef.current = item.seq;
      if (item.event.type !== "message.created") continue;
      const incoming = item.event.data as Message | undefined;
      if (!incoming || incoming.project_id !== project.id) continue;
      setMessages((prev) => foldServerMessage(prev, incoming));
    }
  }, [streamQueue, project.id]);

  const submit = async () => {
    const body = draft.trim();
    if (!body || sendingRef.current || networkOffline) return;
    sendingRef.current = true;
    setSending(true);
    setSendError(null);
    setStatusMessage(null);
    const optimistic: Message = {
      id: `optimistic-${Date.now()}`,
      project_id: project.id,
      agent_id: null,
      task_id: null,
      sender_type: "user",
      sender_id: null,
      body,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => mergeMessages(prev, [optimistic]));
    onDraftChange("");
    try {
      const created = await api.messages.create({ project_id: project.id, body });
      setMessages((prev) => foldServerMessage(prev.filter((m) => m.id !== optimistic.id), created));
      setStatusMessage("Posted to project thread.");
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      onDraftChange(body);
      setSendError(errorMessage(err, "Could not post the message. Your draft was restored."));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  return (
    <section
      aria-label={`Project chat: ${project.name}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg/25"
      data-testid="project-chat-pane"
    >
      <header className="flex min-w-0 shrink-0 items-center gap-2.5 border-b border-line/10 bg-surface/75 px-3 py-3 sm:px-4">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversations"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-raised hover:text-ink lg:hidden"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </button>
        <FolderKanban className="h-5 w-5 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-ink sm:text-base">{project.name}</h2>
          <p className="truncate text-xs text-muted">Shared project thread · everyone on the project sees posts</p>
        </div>
        <Link
          href={`/projects/${project.id}`}
          className="inline-flex h-9 items-center gap-1 rounded-lg border border-line/15 bg-raised/50 px-2.5 text-xs font-medium text-muted hover:border-accent/30 hover:text-ink"
        >
          Project details
          <ArrowUpRight className="h-3 w-3" aria-hidden />
        </Link>
        <button
          type="button"
          onClick={() => void load(false)}
          aria-label="Reload project conversation"
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-line/15 bg-raised/40 text-muted hover:text-ink"
        >
          <RefreshCw className={cx("h-3.5 w-3.5", loading && "animate-spin motion-reduce:animate-none")} aria-hidden />
        </button>
      </header>

      <ChatTimeline
        threadKey={project.id}
        agentName={project.name}
        agentNames={agentNames}
        messages={messages}
        loading={loading}
        error={error}
        onRetry={() => void load(false)}
      />

      <ChatComposer
        threadKey={`project-${project.id}`}
        targetName={project.name}
        allowDirective={false}
        mode="message"
        onModeChange={() => undefined}
        value={draft}
        onChange={(value) => {
          onDraftChange(value);
          if (sendError) setSendError(null);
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

export default ProjectChatPane;
