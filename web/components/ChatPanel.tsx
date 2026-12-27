"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, MessageSquare, Send, UserRound } from "lucide-react";
import type { Message } from "@/lib/types";
import { cx, formatRelative } from "@/lib/format";
import { Alert, Button, LiveRegion, LoadingState } from "@/components/ui";

export function ChatPanel({
  messages,
  onSend,
  loading = false,
  emptyTitle = "No messages yet",
  emptyDescription = "Start the conversation below.",
  placeholder = "Write a message…",
  testIdPrefix,
  agentNames,
  error,
  className,
  listClassName,
  note,
}: {
  messages: Message[];
  onSend: (body: string) => Promise<void>;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  placeholder?: string;
  testIdPrefix: string;
  agentNames?: Map<string, string>;
  error?: string | null;
  className?: string;
  listClassName?: string;
  note?: React.ReactNode;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setSendError(null);
    setText("");
    try {
      await onSend(body);
      setStatus("Message sent.");
      inputRef.current?.focus();
    } catch (err) {
      setText(body);
      setSendError(err instanceof Error ? err.message : "Could not send the message.");
      inputRef.current?.focus();
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={cx("flex flex-col", className)}>
      <LiveRegion message={status} />
      {error && (
        <Alert tone="error" className="mb-3">
          {error}
        </Alert>
      )}

      <div
        ref={listRef}
        data-testid={`${testIdPrefix}-list`}
        className={cx(
          "min-h-[180px] space-y-3 overflow-y-auto rounded-xl border border-line/15 bg-bg/50 p-4",
          listClassName ?? "max-h-[420px]",
        )}
        role="log"
        aria-label="Messages"
        aria-live="polite"
      >
        {loading && messages.length === 0 ? (
          <LoadingState label="Loading messages" />
        ) : messages.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center gap-2 py-10 text-center"
            data-testid={`${testIdPrefix}-empty`}
          >
            <MessageSquare className="h-5 w-5 text-faint" aria-hidden />
            <p className="text-sm font-medium text-ink">{emptyTitle}</p>
            <p className="max-w-xs text-xs leading-relaxed text-muted">{emptyDescription}</p>
          </div>
        ) : (
          messages.map((message) => {
            const isSystem = message.sender_type === "system";
            const isAgent = message.sender_type === "agent";
            const isUser = message.sender_type === "user";
            const name = isSystem
              ? "System"
              : isAgent
                ? (message.sender_id && agentNames?.get(message.sender_id)) || "Agent"
                : message.sender_id
                  ? "Operator"
                  : "User";
            return (
              <div
                key={message.id}
                data-testid={`${testIdPrefix}-message`}
                className={cx(
                  "flex gap-2.5",
                  isSystem && "justify-center",
                  isUser && "flex-row-reverse",
                )}
              >
                {!isSystem && (
                  <span
                    className={cx(
                      "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-[10px]",
                      isAgent
                        ? "border-accent/20 bg-accent/10 text-accent"
                        : "border-line/20 bg-raised text-muted",
                    )}
                    aria-hidden
                  >
                    {isAgent ? <Bot className="h-3.5 w-3.5" /> : <UserRound className="h-3.5 w-3.5" />}
                  </span>
                )}
                <div
                  className={cx(
                    "max-w-[85%] min-w-0",
                    isUser && "text-right",
                    isSystem && "max-w-full text-center",
                  )}
                >
                  <div
                    className={cx(
                      "flex items-center gap-2 text-[11px] text-faint",
                      isUser && "justify-end",
                      isSystem && "justify-center",
                    )}
                  >
                    <span className="font-medium text-muted">{name}</span>
                    <span title={message.created_at}>{formatRelative(message.created_at)}</span>
                  </div>
                  <div
                    className={cx(
                      "mt-1 whitespace-pre-wrap break-words rounded-xl border px-3.5 py-2 text-left text-sm leading-relaxed",
                      isAgent && "border-accent/15 bg-accent/[0.06] text-ink",
                      isUser && "border-line/20 bg-raised/70 text-ink",
                      isSystem && "border-dashed border-line/15 bg-transparent font-mono text-xs text-muted",
                      !isAgent && !isUser && !isSystem && "border-line/15 bg-raised/50 text-ink",
                    )}
                  >
                    {message.body}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {sendError && (
        <p role="alert" className="mt-2 text-xs text-rose-300">
          {sendError}
        </p>
      )}

      <form onSubmit={submit} className="mt-3 flex items-end gap-2">
        <label htmlFor={`${testIdPrefix}-input`} className="sr-only">
          {placeholder}
        </label>
        <textarea
          ref={inputRef}
          id={`${testIdPrefix}-input`}
          data-testid={`${testIdPrefix}-input`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submit();
            }
          }}
          rows={1}
          placeholder={placeholder}
          className="mc-textarea min-h-[42px] max-h-32 flex-1 py-2.5"
        />
        <Button
          type="submit"
          size="md"
          loading={sending}
          disabled={!text.trim()}
          data-testid={`${testIdPrefix}-send`}
          className="h-[42px] shrink-0"
        >
          {!sending && <Send className="h-3.5 w-3.5" aria-hidden />}
          Send
        </Button>
      </form>
      {note && <p className="mt-2 text-[11px] leading-relaxed text-faint">{note}</p>}
    </div>
  );
}

export default ChatPanel;
