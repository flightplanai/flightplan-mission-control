"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Megaphone, Plus } from "lucide-react";
import type { Directive } from "@/lib/types";
import { directiveStatusLabel, directiveStatusTone } from "@/lib/chatStream";
import { formatDateTime, formatRelative } from "@/lib/format";
import { Badge } from "@/components/ui";

export function DirectivesStrip({
  directives,
  loading,
  error,
  onRetry,
  onComposeDirective,
}: {
  directives: Directive[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onComposeDirective: () => void;
}) {
  const activeCount = useMemo(
    () => directives.filter((d) => d.status !== "completed").length,
    [directives],
  );
  const [open, setOpen] = useState(false);
  const latest = directives[0] ?? null;
  const visible = open ? directives.slice(0, 3) : [];

  return (
    <section
      aria-label="Agent directives"
      data-testid="directives-strip"
      className="shrink-0 border-b border-line/10 bg-surface/40"
    >
      <div className="flex min-h-[38px] flex-wrap items-center justify-between gap-2 px-4 py-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-muted transition-colors hover:text-ink"
        >
          {open ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          )}
          <Megaphone className="h-3.5 w-3.5 text-accent" aria-hidden />
          Directives
          <span className="font-mono text-[10px] text-faint">
            {directives.length}
            {activeCount > 0 ? ` · ${activeCount} active` : ""}
          </span>
        </button>

        {!open && latest && (
          <div className="hidden min-w-0 flex-1 items-center gap-2 px-2 sm:flex" title={latest.body}>
            <Badge tone={directiveStatusTone(latest.status)} dot className="shrink-0">
              {directiveStatusLabel(latest.status)}
            </Badge>
            <span className="truncate text-[11px] text-muted">{latest.body}</span>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          {error && (
            <button
              type="button"
              onClick={onRetry}
              className="text-[11px] text-faint underline-offset-2 hover:text-accent hover:underline"
              title={error}
            >
              Directives unavailable · Retry
            </button>
          )}
          {loading && directives.length === 0 && (
            <span className="text-[11px] text-faint">Checking…</span>
          )}
          <button
            type="button"
            onClick={onComposeDirective}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-accent/10"
          >
            <Plus className="h-3 w-3" aria-hidden />
            New directive
          </button>
        </div>
      </div>

      {open && directives.length > 0 && (
        <ul className="space-y-1 px-4 pb-2.5" aria-label="Recent directives">
          {visible.map((directive) => (
            <li
              key={directive.id}
              data-testid={`directive-${directive.id}`}
              title={directive.result ? `${directive.body}\nResult: ${directive.result}` : directive.body}
              className="flex items-center gap-2.5 rounded-lg border border-line/10 bg-bg/45 px-3 py-1.5"
            >
              <Badge tone={directiveStatusTone(directive.status)} dot className="shrink-0">
                {directiveStatusLabel(directive.status)}
              </Badge>
              <span className="min-w-0 flex-1 truncate text-xs text-ink">
                {directive.body}
                {directive.result && (
                  <span className="text-muted"> — Result: {directive.result}</span>
                )}
              </span>
              <time
                dateTime={directive.created_at}
                title={formatDateTime(directive.created_at)}
                className="shrink-0 font-mono text-[10px] text-faint"
              >
                {formatRelative(directive.created_at)}
              </time>
            </li>
          ))}
          {directives.length > visible.length && (
            <li className="px-1 pt-0.5 font-mono text-[10px] text-faint">
              +{directives.length - visible.length} older directive(s)
            </li>
          )}
        </ul>
      )}

      {open && directives.length === 0 && !loading && !error && (
        <p className="px-4 pb-2 text-[11px] text-faint">
          No directives sent yet. Switch composer to Directive to assign an executable instruction.
        </p>
      )}
    </section>
  );
}

export default DirectivesStrip;
