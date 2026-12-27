/**
 * Pure helpers for Mission Control live chat: incremental SSE parsing over
 * fetch reader chunks, thread membership / dedupe / merge, and directive labels.
 * No React or browser globals — unit tested directly in vitest (node env).
 */
import type { Directive, Message } from "./types";

export interface SseFrame {
  event: string | null;
  data: string;
  id: string | null;
}

export interface SseParseResult {
  frames: SseFrame[];
  /** Incomplete trailing block (and partial last line) to prepend to the next chunk. */
  rest: string;
  /** Comment payloads (`: ping`, `: connected`) received in complete blocks. */
  comments: string[];
}

export const SSE_HEARTBEAT_COMMENT = ": ping";

function parseSseBlock(blockLines: string[]): { frame?: SseFrame; comment?: string } {
  if (blockLines.length === 0) return {};
  if (blockLines.every((line) => line.startsWith(":"))) {
    return { comment: blockLines.map((line) => line.slice(1).trim()).join("\n") };
  }

  let event: string | null = null;
  let id: string | null = null;
  const dataLines: string[] = [];

  for (const line of blockLines) {
    if (line.startsWith(":")) continue; // interleaved heartbeat comment line
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value || null;
    else if (field === "data") dataLines.push(value);
    else if (field === "id" && value) id = value;
  }

  if (dataLines.length === 0) return {};
  return { frame: { event, data: dataLines.join("\n"), id } };
}

/**
 * Incremental SSE parser. Pass the previous call's `rest` back in with the next
 * decoded text chunk; complete `event:`/`data:` blocks are emitted and `: ping`
 * / `: connected` comments are reported separately without producing frames.
 * Handles `\r\n`, `\r`, multi-line `data:` and arbitrary chunk boundaries.
 */
export function parseSseChunk(previousRest: string, chunk: string): SseParseResult {
  const normalized = (previousRest + chunk).replace(/\r\n/g, "\n");
  const lastSep = normalized.lastIndexOf("\n\n");
  const completeText = lastSep >= 0 ? normalized.slice(0, lastSep + 2) : "";
  const rest = lastSep >= 0 ? normalized.slice(lastSep + 2) : normalized;

  const frames: SseFrame[] = [];
  const comments: string[] = [];
  if (completeText) {
    for (const rawBlock of completeText.split("\n\n")) {
      const blockLines = rawBlock.split("\n").filter((line) => line !== "");
      if (blockLines.length === 0) continue;
      const parsed = parseSseBlock(blockLines);
      if (parsed.frame) frames.push(parsed.frame);
      if (parsed.comment !== undefined) comments.push(parsed.comment);
    }
  }
  return { frames, rest, comments };
}

export interface McStreamEvent<T = unknown> {
  type: string;
  data: T;
}

/** Decode a parsed SSE frame into Mission Control's `{type, data}` envelope. */
export function decodeMcStreamEvent(frame: SseFrame): McStreamEvent | null {
  if (!frame.data.trim()) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(frame.data);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const obj = payload as Record<string, unknown>;
  const type = typeof obj.type === "string" && obj.type ? obj.type : frame.event;
  if (!type) return null;
  const data = "data" in obj ? obj.data : payload;
  return { type, data };
}

/* -------------------------------------------------------------------------- */
/* Chat message helpers                                                       */
/* -------------------------------------------------------------------------- */

export type SenderSide = "agent" | "operator" | "system";

/** Classify bubble side by sender_type: never hardcode "user" alone (admin etc. count as operator). */
export function senderSide(message: Pick<Message, "sender_type">): SenderSide {
  if (message.sender_type === "system") return "system";
  if (message.sender_type === "agent") return "agent";
  return "operator";
}

/** Direct agent thread contains project-less operator->agent DMs and agent replies from that agent. */
export function belongsToAgentThread(message: Message, agentId: string): boolean {
  if (message.project_id || message.task_id) return false;
  return message.agent_id === agentId || (message.sender_type === "agent" && message.sender_id === agentId);
}

export function belongsToProjectThread(message: Message, projectId: string): boolean {
  return message.project_id === projectId;
}

function timestampOf(value: string): number {
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
}

/** Merge by message id (later write wins) and sort oldest -> newest for the timeline. */
export function mergeMessages(
  existing: readonly Message[],
  incoming: readonly Message[],
): Message[] {
  const byId = new Map<string, Message>();
  for (const m of existing) if (m && typeof m.id === "string") byId.set(m.id, m);
  for (const m of incoming) if (m && typeof m.id === "string") byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => {
    const diff = timestampOf(a.created_at) - timestampOf(b.created_at);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
}

/**
 * Fold one authoritative server message into a list that may hold an optimistic
 * echo (`optimistic-*` id): dedupe by id first, otherwise replace at most one
 * matching optimistic bubble so SSE echo + POST response never double a bubble.
 */
export function foldServerMessage(existing: readonly Message[], incoming: Message): Message[] {
  if (!incoming || typeof incoming.id !== "string") return [...existing];
  if (existing.some((m) => m.id === incoming.id)) {
    return mergeMessages(existing, [incoming]);
  }
  const optimisticIndex = existing.findIndex(
    (m) =>
      m.id.startsWith("optimistic-") &&
      m.body === incoming.body &&
      (m.agent_id ?? null) === (incoming.agent_id ?? null) &&
      (m.project_id ?? null) === (incoming.project_id ?? null),
  );
  if (optimisticIndex >= 0) {
    const next = existing.filter((_, index) => index !== optimisticIndex);
    return mergeMessages(next, [incoming]);
  }
  return mergeMessages(existing, [incoming]);
}

export function isOptimisticMessage(message: Message): boolean {
  return message.id.startsWith("optimistic-");
}

export function mergeDirectives(
  existing: readonly Directive[],
  incoming: readonly Directive[],
): Directive[] {
  const byId = new Map<string, Directive>();
  for (const d of existing) if (d && typeof d.id === "string") byId.set(d.id, d);
  for (const d of incoming) if (d && typeof d.id === "string") byId.set(d.id, d);
  return [...byId.values()].sort(
    (a, b) => timestampOf(b.created_at) - timestampOf(a.created_at) || a.id.localeCompare(b.id),
  );
}

export function directiveStatusLabel(status: string | null | undefined): string {
  switch (String(status ?? "").toLowerCase()) {
    case "pending":
      return "Pending";
    case "acknowledged":
      return "Acknowledged";
    case "completed":
      return "Completed";
    default:
      return status ? String(status) : "Unknown";
  }
}

export function directiveStatusTone(
  status: string | null | undefined,
): "amber" | "sky" | "accent" | "neutral" {
  switch (String(status ?? "").toLowerCase()) {
    case "pending":
      return "amber";
    case "acknowledged":
      return "sky";
    case "completed":
      return "accent";
    default:
      return "neutral";
  }
}

export function formatTimeLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function formatDayLabel(iso: string, now: number = Date.now()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(new Date(now)) - startOfDay(date)) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** True when the user is within `thresholdPx` of the bottom of a scroll container. */
export function isNearScrollBottom(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  thresholdPx = 80,
): boolean {
  return scrollTop + clientHeight >= scrollHeight - thresholdPx;
}
