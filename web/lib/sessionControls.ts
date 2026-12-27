/**
 * Pure helpers and typed API client for session interrupt/continue controls
 * and the live terminal-style run output console on `/sessions/[id]`.
 */
import { apiFetch } from "./api";
import type { Message } from "./types";

export const MAX_CONSOLE_LINE_LENGTH = 500;
export const CONSOLE_EVENT_TYPES = [
  "started",
  "progress",
  "output",
  "completed",
  "error",
] as const;

const CONSOLE_TYPE_SET: ReadonlySet<string> = new Set(CONSOLE_EVENT_TYPES);

export interface SessionControlItem {
  id: string;
  session_id: string;
  agent_id: string | null;
  task_id: string | null;
  action: string;
  note: string;
  actor_type: string;
  actor_id: string | null;
  created_at: string | null;
}

export interface SessionControlsResponse {
  items: SessionControlItem[];
  active_interrupt: boolean;
}

export interface SessionInterruptResponse {
  session_id: string;
  action: "interrupt";
  cancelled_task_id: string | null;
  active_interrupt: boolean;
}

export interface SessionContinueResponse {
  session_id: string;
  action: "continue";
  message: Message;
  active_interrupt: boolean;
}

/** Format an ISO timestamp as UTC `HH:MM:SS`; invalid/missing input -> `--:--:--`. */
export function formatIsoTime(iso: unknown): string {
  if (typeof iso !== "string" || !iso.trim()) return "--:--:--";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "--:--:--";
  return new Date(ms).toISOString().slice(11, 19);
}

/** Human-readable status label for the session interrupt marker. */
export function controlStatusLabel(activeInterrupt: boolean): string {
  return activeInterrupt
    ? "Interrupted — awaiting follow-up"
    : "Running / ready for instructions";
}

export const sessionControlStatusLabel = controlStatusLabel;

function eventTimeMs(value: unknown): number {
  if (typeof value !== "string") return Number.MAX_SAFE_INTEGER;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

/**
 * Format run events into terminal lines `[HH:MM:SS] [type] body`.
 *
 * - Includes only allowlisted event types (`started|progress|output|completed|error`);
 *   internal `usage` / `status` rows and non-object entries are skipped.
 * - Sorts chronologically ascending (stable for missing/invalid timestamps).
 * - Collapses embedded newlines to spaces and caps each line at 500 characters.
 * - Returns plain strings only — React escapes them at render time (never innerHTML).
 */
export function formatConsoleLines(events: unknown): string[] {
  if (!Array.isArray(events)) return [];
  const valid: { event: Record<string, unknown>; index: number }[] = [];
  events.forEach((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    const rec = item as Record<string, unknown>;
    if (typeof rec.event_type !== "string" || !CONSOLE_TYPE_SET.has(rec.event_type)) return;
    valid.push({ event: rec, index });
  });

  valid.sort((a, b) => {
    const diff = eventTimeMs(a.event.created_at) - eventTimeMs(b.event.created_at);
    return diff !== 0 ? diff : a.index - b.index;
  });

  const lines: string[] = [];
  for (const { event } of valid) {
    const type = event.event_type as string;
    const rawBody = typeof event.body === "string" ? event.body : "";
    const cleanBody = rawBody.replace(/\r?\n/g, " ").trim();
    const stamp = formatIsoTime(event.created_at);
    let line = cleanBody
      ? `[${stamp}] [${type}] ${cleanBody}`
      : `[${stamp}] [${type}]`;
    if (line.length > MAX_CONSOLE_LINE_LENGTH) {
      line = line.slice(0, MAX_CONSOLE_LINE_LENGTH);
    }
    lines.push(line);
  }
  return lines;
}

export const sessionControlsApi = {
  list: (sessionId: string) =>
    apiFetch<SessionControlsResponse>(
      `/api/mc/sessions/${encodeURIComponent(sessionId)}/controls`,
    ),
  interrupt: (sessionId: string, input: { note?: string; cancel_task?: boolean } = {}) =>
    apiFetch<SessionInterruptResponse>(
      `/api/mc/sessions/${encodeURIComponent(sessionId)}/interrupt`,
      {
        method: "POST",
        body: { note: input.note ?? "", cancel_task: input.cancel_task ?? true },
      },
    ),
  continue: (sessionId: string, body: string) =>
    apiFetch<SessionContinueResponse>(
      `/api/mc/sessions/${encodeURIComponent(sessionId)}/continue`,
      {
        method: "POST",
        body: { body },
      },
    ),
};
