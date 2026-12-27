"use client";

import { useEffect, useRef } from "react";
import { Megaphone, MessageSquare, SendHorizonal } from "lucide-react";
import { cx } from "@/lib/format";
import { Button } from "@/components/ui";

export type ComposerMode = "message" | "directive";

const MAX_COMPOSER_HEIGHT = 160;
export const MAX_MESSAGE_LENGTH = 4000;

export function ChatComposer({
  threadKey,
  targetName,
  allowDirective,
  mode,
  onModeChange,
  value,
  onChange,
  sending,
  networkOffline,
  error,
  statusMessage,
  onSubmit,
}: {
  threadKey: string;
  targetName: string;
  allowDirective: boolean;
  mode: ComposerMode;
  onModeChange: (mode: ComposerMode) => void;
  value: string;
  onChange: (value: string) => void;
  sending: boolean;
  /** Browser navigator.onLine === false — the ONLY reason to label send offline. */
  networkOffline: boolean;
  error: string | null;
  statusMessage: string | null;
  onSubmit: () => Promise<void>;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const effectiveMode: ComposerMode = allowDirective ? mode : "message";
  const empty = value.trim().length === 0;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, MAX_COMPOSER_HEIGHT);
    el.style.height = `${Math.max(44, next)}px`;
    el.style.overflowY = el.scrollHeight > MAX_COMPOSER_HEIGHT ? "auto" : "hidden";
  }, [value]);

  const submit = () => {
    if (empty || sending || networkOffline) return;
    void onSubmit();
  };

  return (
    <form
      aria-label={
        effectiveMode === "directive"
          ? `Send a directive to ${targetName}`
          : `Send a message to ${targetName}`
      }
      aria-busy={sending}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="shrink-0 border-t border-line/10 bg-surface/80 p-3 sm:px-4 sm:py-3.5"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        {allowDirective ? (
          <div
            role="group"
            aria-label="Send mode"
            className="inline-flex items-center rounded-lg border border-line/15 bg-bg/60 p-0.5"
          >
            <button
              type="button"
              aria-pressed={effectiveMode === "message"}
              onClick={() => onModeChange("message")}
              className={cx(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                effectiveMode === "message"
                  ? "bg-accent/15 text-accent"
                  : "text-muted hover:text-ink",
              )}
            >
              <MessageSquare className="h-3 w-3" aria-hidden />
              Message
            </button>
            <button
              type="button"
              aria-pressed={effectiveMode === "directive"}
              onClick={() => onModeChange("directive")}
              className={cx(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                effectiveMode === "directive"
                  ? "bg-accent/15 text-accent"
                  : "text-muted hover:text-ink",
              )}
            >
              <Megaphone className="h-3 w-3" aria-hidden />
              Directive
            </button>
          </div>
        ) : (
          <span className="text-xs font-medium text-muted">Post to project thread</span>
        )}
        <span className="text-[11px] text-faint">
          <span className="hidden sm:inline">Enter to send · Shift+Enter for newline · </span>
          <span className={cx("tabular-nums", value.length > MAX_MESSAGE_LENGTH * 0.95 && "text-amber-300")}>
            {value.length.toLocaleString()}/4,000
          </span>
        </span>
      </div>

      {networkOffline && (
        <p role="status" className="mb-2 text-xs font-medium text-amber-300">
          You appear offline — reconnect to send.
        </p>
      )}

      <div className="flex items-end gap-2">
        <label htmlFor={`chat-composer-${threadKey}`} className="sr-only">
          {effectiveMode === "directive" ? "Directive" : "Message"} for {targetName}
        </label>
        <textarea
          ref={textareaRef}
          id={`chat-composer-${threadKey}`}
          data-testid="chat-composer-input"
          value={value}
          maxLength={MAX_MESSAGE_LENGTH}
          rows={1}
          disabled={sending}
          aria-invalid={error ? true : undefined}
          aria-describedby={`chat-composer-feedback-${threadKey}`}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey
            ) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={
            effectiveMode === "directive"
              ? `Directive for ${targetName} (agent will acknowledge & execute)…`
              : `Message ${targetName}…`
          }
          className="max-h-40 min-h-[44px] flex-1 resize-none rounded-xl border border-line/20 bg-bg/70 px-3.5 py-2.5 text-base leading-relaxed text-ink placeholder:text-faint transition-colors focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-60 sm:text-sm"
        />
        <Button
          type="submit"
          size="lg"
          loading={sending}
          disabled={empty || networkOffline}
          data-testid="chat-composer-send"
          className="h-11 shrink-0 rounded-xl px-4"
        >
          {!sending && <SendHorizonal className="h-4 w-4" aria-hidden />}
          <span className="hidden sm:inline">
            {effectiveMode === "directive" ? "Send directive" : "Send"}
          </span>
        </Button>
      </div>

      <div id={`chat-composer-feedback-${threadKey}`}>
        {error && (
          <p role="alert" className="mt-2 text-xs font-medium text-rose-300">
            {error}
          </p>
        )}
        {!error && statusMessage && (
          <p role="status" className="mt-2 text-xs text-accent">
            {statusMessage}
          </p>
        )}
      </div>
    </form>
  );
}

export default ChatComposer;
