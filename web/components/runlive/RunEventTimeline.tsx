"use client";

import Link from "next/link";
import { MessageSquare, Terminal } from "lucide-react";
import { formatUsd, stringifyJson } from "@/lib/format";
import {
  formatRunEventType,
  runEventTone,
  sortRunEventsDesc,
  type ActivityTimelineItem,
  type RunEvent,
} from "@/lib/runEvents";
import type { Message } from "@/lib/types";
import { Badge } from "@/components/ui";

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function RunEventRow({
  event,
  showTaskLink,
}: {
  event: RunEvent;
  showTaskLink?: boolean;
}) {
  const hasMeta = event.metadata && Object.keys(event.metadata).length > 0;
  return (
    <li className="rounded-xl border border-line/15 bg-bg/50 px-4 py-3" data-testid="run-event-item">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={runEventTone(event.event_type)} dot>
            {formatRunEventType(event.event_type)}
          </Badge>
          {event.agent_id && (
            <span className="font-mono text-[11px] text-faint">
              agent {event.agent_id.slice(0, 8)}
            </span>
          )}
          {showTaskLink && (
            <Link
              href={`/tasks/${event.task_id}`}
              className="font-mono text-[11px] text-accent hover:underline"
            >
              task {event.task_id.slice(0, 8)}
            </Link>
          )}
        </div>
        <time className="text-xs text-faint" dateTime={event.created_at}>
          {formatClock(event.created_at)}
        </time>
      </div>

      {event.body && (
        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink/90">
          {event.body}
        </p>
      )}

      {(event.tokens_in > 0 || event.tokens_out > 0 || event.cost_usd > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[11px] text-muted">
          <span>
            tokens {event.tokens_in} in / {event.tokens_out} out
          </span>
          {event.cost_usd > 0 && <span>{formatUsd(event.cost_usd)}</span>}
        </div>
      )}

      {hasMeta && (
        <details className="mt-2">
          <summary className="cursor-pointer select-none text-xs text-faint hover:text-muted">
            Metadata ({Object.keys(event.metadata).length} field
            {Object.keys(event.metadata).length === 1 ? "" : "s"})
          </summary>
          <pre className="mt-2 overflow-x-auto rounded-lg border border-line/15 bg-surface/80 p-2.5 font-mono text-[11px] leading-relaxed text-muted">
            {stringifyJson(event.metadata)}
          </pre>
        </details>
      )}
    </li>
  );
}

export function RunEventTimeline({
  events,
  emptyLabel = "No run events recorded yet",
}: {
  events: readonly RunEvent[];
  emptyLabel?: string;
}) {
  if (!events.length) {
    return (
      <div className="rounded-xl border border-dashed border-line/20 bg-bg/30 px-4 py-8 text-center text-sm text-muted">
        <Terminal className="mx-auto mb-2 h-5 w-5 text-faint" aria-hidden />
        {emptyLabel}
      </div>
    );
  }
  return (
    <ul className="space-y-2.5" aria-label="Run event timeline">
      {sortRunEventsDesc(events).map((event) => (
        <RunEventRow key={event.id} event={event} />
      ))}
    </ul>
  );
}

export function ActivityTimelineList({
  items,
  emptyLabel = "No activity recorded for this filter",
}: {
  items: readonly ActivityTimelineItem[];
  emptyLabel?: string;
}) {
  if (!items.length) {
    return (
      <div className="rounded-xl border border-dashed border-line/20 bg-bg/30 px-4 py-10 text-center text-sm text-muted">
        {emptyLabel}
      </div>
    );
  }
  return (
    <ul className="space-y-2.5" aria-label="Agent activity stream">
      {items.map((item) => {
        if (item.kind === "run_event") {
          return <RunEventRow key={`event-${item.id}`} event={item.event} showTaskLink />;
        }
        const message: Message = item.message;
        const isAgent = message.sender_type === "agent";
        return (
          <li
            key={`message-${item.id}`}
            className="rounded-xl border border-line/15 bg-bg/50 px-4 py-3"
            data-testid="session-message-item"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={isAgent ? "sky" : "violet"}>
                  <MessageSquare className="mr-1 h-3 w-3" aria-hidden />
                  {isAgent ? "Agent message" : "Operator message"}
                </Badge>
                {message.task_id && (
                  <Link
                    href={`/tasks/${message.task_id}`}
                    className="font-mono text-[11px] text-accent hover:underline"
                  >
                    task {message.task_id.slice(0, 8)}
                  </Link>
                )}
              </div>
              <time className="text-xs text-faint" dateTime={message.created_at}>
                {formatClock(message.created_at)}
              </time>
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink/90">
              {message.body}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
