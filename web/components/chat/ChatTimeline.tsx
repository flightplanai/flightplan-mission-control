"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, Bot, MessageSquareText, RefreshCw, UserRound } from "lucide-react";
import type { Message } from "@/lib/types";
import {
  formatDayLabel,
  formatTimeLabel,
  isNearScrollBottom,
  isOptimisticMessage,
  senderSide,
} from "@/lib/chatStream";
import { cx, formatDateTime } from "@/lib/format";
import { Alert, Button, SkeletonBlock } from "@/components/ui";

const QUICK_PROMPTS = ["Status report", "What are you working on?", "List any blockers"];

export function ChatTimeline({
  threadKey,
  agentName,
  agentNames,
  messages,
  loading,
  error,
  onRetry,
  onQuickPrompt,
}: {
  threadKey: string;
  agentName: string;
  agentNames?: Map<string, string>;
  messages: Message[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onQuickPrompt?: (text: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const initializedRef = useRef(false);
  const forceBottomUntilRef = useRef(0);
  const previousLengthRef = useRef(0);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [newCount, setNewCount] = useState(0);

  const last = messages[messages.length - 1];
  const lastSignature = last ? `${last.id}:${last.body.length}` : "";

  useLayoutEffect(() => {
    stickRef.current = true;
    initializedRef.current = false;
    forceBottomUntilRef.current = performance.now() + 900;
    previousLengthRef.current = 0;
    setAwayFromBottom(false);
    setNewCount(0);
  }, [threadKey]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const grew = messages.length - previousLengthRef.current;
    previousLengthRef.current = messages.length;
    if (!el) return;
    const forcing = performance.now() < forceBottomUntilRef.current;
    if (stickRef.current || forcing) {
      el.scrollTop = el.scrollHeight;
      if (!initializedRef.current) initializedRef.current = true;
      setAwayFromBottom(false);
      setNewCount(0);
    } else if (grew > 0) {
      setNewCount((count) => count + grew);
    }
  }, [messages.length, lastSignature, threadKey]);

  // Re-pin after flex/padding layout settles on initial load or thread switch.
  useEffect(() => {
    if (messages.length === 0) return;
    const settle = () => {
      const el = scrollRef.current;
      if (el && stickRef.current && performance.now() < forceBottomUntilRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    };
    settle();
    const raf = requestAnimationFrame(settle);
    const timer = window.setTimeout(settle, 120);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [messages.length, threadKey]);

  const jumpToLatest = () => {
    const el = scrollRef.current;
    stickRef.current = true;
    setAwayFromBottom(false);
    setNewCount(0);
    if (!el) return;
    const reduce =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {error && messages.length > 0 && (
        <div className="shrink-0 px-4 pt-3">
          <Alert tone="error" className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>{error}</span>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          </Alert>
        </div>
      )}

      <div
        ref={scrollRef}
        role="log"
        aria-label={`Conversation with ${agentName}, newest last`}
        aria-live="polite"
        tabIndex={0}
        data-testid="chat-timeline"
        onScroll={(event) => {
          if (performance.now() < forceBottomUntilRef.current) return;
          const el = event.currentTarget;
          const atBottom = isNearScrollBottom(el.scrollTop, el.clientHeight, el.scrollHeight, 80);
          stickRef.current = atBottom;
          setAwayFromBottom(!atBottom);
          if (atBottom) setNewCount(0);
        }}
        onWheel={() => {
          forceBottomUntilRef.current = 0;
        }}
        onTouchMove={() => {
          forceBottomUntilRef.current = 0;
        }}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 sm:px-5"
      >
        {loading && messages.length === 0 ? (
          <div className="mx-auto max-w-3xl space-y-4 py-2" role="status" aria-label="Loading messages">
            <div className="space-y-2">
              <SkeletonBlock className="h-3 w-32" />
              <SkeletonBlock className="h-14 w-3/4 rounded-2xl" />
            </div>
            <div className="ml-auto flex flex-col items-end space-y-2">
              <SkeletonBlock className="h-3 w-24" />
              <SkeletonBlock className="h-12 w-2/3 rounded-2xl" />
            </div>
            <div className="space-y-2">
              <SkeletonBlock className="h-3 w-28" />
              <SkeletonBlock className="h-16 w-3/5 rounded-2xl" />
            </div>
          </div>
        ) : messages.length === 0 && error ? (
          <div className="flex h-full flex-col items-center justify-center px-4 py-10 text-center">
            <p className="text-sm font-semibold text-ink">Could not load this conversation</p>
            <p role="alert" className="mt-1.5 max-w-md text-sm text-muted">
              {error}
            </p>
            <Button variant="secondary" className="mt-4" onClick={onRetry}>
              <RefreshCw className="h-4 w-4" aria-hidden />
              Retry
            </Button>
          </div>
        ) : messages.length === 0 ? (
          <div
            className="flex h-full flex-col items-center justify-center px-4 py-8 text-center"
            data-testid="chat-empty-thread"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-accent/20 bg-accent/10 text-accent">
              <MessageSquareText className="h-5 w-5" aria-hidden />
            </span>
            <p className="mt-3 text-base font-semibold text-ink">Start the conversation</p>
            <p className="mt-1 max-w-sm text-sm leading-relaxed text-muted">
              No direct messages with <span className="text-ink">{agentName}</span> yet. Send a message
              or directive below.
            </p>
            {onQuickPrompt && (
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => onQuickPrompt(prompt)}
                    className="rounded-full border border-accent/25 bg-accent/[0.07] px-3 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent/15"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-3">
            {messages.map((message, index) => {
              const prev = messages[index - 1];
              const day = formatDayLabel(message.created_at);
              const prevDay = prev ? formatDayLabel(prev.created_at) : "";
              const showDay = day && day !== prevDay;
              const side = senderSide(message);
              const isAgent = side === "agent";
              const senderLabel = isAgent
                ? (message.sender_id && agentNames?.get(message.sender_id)) || agentName
                : side === "system"
                  ? "System"
                  : "You";
              const time = formatTimeLabel(message.created_at);

              return (
                <div key={message.id}>
                  {showDay && (
                    <div className="my-3 flex items-center gap-3" aria-hidden="true">
                      <span className="h-px flex-1 bg-line/10" />
                      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-faint">
                        {day}
                      </span>
                      <span className="h-px flex-1 bg-line/10" />
                    </div>
                  )}

                  {side === "system" ? (
                    <div className="flex justify-center py-0.5">
                      <span className="max-w-xl rounded-full border border-dashed border-line/20 bg-transparent px-3 py-1 text-center font-mono text-[11px] text-muted">
                        {message.body}
                      </span>
                    </div>
                  ) : (
                    <div
                      data-testid="chat-bubble"
                      data-side={side}
                      className={cx(
                        "flex items-end gap-2.5",
                        !isAgent && "justify-end",
                      )}
                    >
                      {isAgent && (
                        <span
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-accent/20 bg-accent/10 text-accent"
                          aria-hidden
                        >
                          <Bot className="h-3.5 w-3.5" />
                        </span>
                      )}
                      <div className={cx("min-w-0 max-w-[85%] sm:max-w-[76%]", !isAgent && "text-right")}>
                        <div
                          className={cx(
                            "mb-1 flex items-center gap-2 text-[11px] text-faint",
                            !isAgent && "justify-end",
                          )}
                        >
                          <span className="font-medium text-muted">{senderLabel}</span>
                          <time
                            dateTime={message.created_at}
                            title={formatDateTime(message.created_at)}
                            className="tabular-nums"
                          >
                            {time}
                          </time>
                        </div>
                        <div
                          className={cx(
                            "whitespace-pre-wrap break-words rounded-2xl border px-3.5 py-2.5 text-left text-sm leading-relaxed text-ink",
                            isAgent && "rounded-tl-md border-line/15 bg-raised/75",
                            !isAgent && "rounded-tr-md border-[#2f7bff]/35 bg-[#2f7bff]/15",
                          )}
                        >
                          {message.body}
                        </div>
                        {isOptimisticMessage(message) && (
                          <p className="mt-1 text-[11px] text-faint">Sending…</p>
                        )}
                      </div>
                      {!isAgent && (
                        <span
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#2f7bff]/30 bg-[#2f7bff]/15 text-ink"
                          aria-hidden
                        >
                          <UserRound className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {(awayFromBottom || newCount > 0) && messages.length > 0 && (
        <div className="flex shrink-0 justify-center border-t border-line/10 bg-surface/60 py-1.5">
          <button
            type="button"
            onClick={jumpToLatest}
            className="pointer-events-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-accent/30 bg-surface px-3.5 py-1.5 text-xs font-medium text-ink shadow-pop transition-colors hover:border-accent/50"
          >
            <ArrowDown className="h-3.5 w-3.5 text-accent" aria-hidden />
            {newCount > 0 ? `Jump to latest (${newCount})` : "Jump to latest"}
          </button>
        </div>
      )}
    </div>
  );
}

export default ChatTimeline;
