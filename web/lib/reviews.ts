import { formatUsd } from "./format";
import type { Task } from "./types";

export type ReviewDecision = "approve" | "reject";

export interface ReviewEvent {
  id: string;
  task_id: string;
  project_id: string;
  agent_id?: string | null;
  action: ReviewDecision | string;
  feedback: string;
  reviewer_type: "user" | "agent" | string;
  reviewer_id: string;
  created_at: string;
}

export interface CompletionReceipt {
  id: string;
  task_id: string;
  task_title?: string | null;
  project_id: string;
  agent_id?: string | null;
  summary: string;
  result_excerpt: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  reviewer_type: "user" | "agent" | string;
  reviewer_id: string;
  created_at: string;
}

export interface ReviewQueueResponse {
  items: Task[];
  total: number;
}

export interface CompletionReceiptListResponse {
  items: CompletionReceipt[];
  total: number;
}

export interface ReviewDecisionResponse {
  task: Task;
  review: ReviewEvent;
  receipt: CompletionReceipt | null;
}

/**
 * Approve allows empty feedback; reject requires non-blank feedback (mirrors
 * the server-side 422 contract).
 */
export function canSubmitReview(
  decision: string | null | undefined,
  feedback: string | null | undefined,
): boolean {
  if (decision === "approve") return true;
  if (decision === "reject") {
    return typeof feedback === "string" && feedback.trim().length > 0;
  }
  return false;
}

/** Format USD cost using the shared formatter; tolerates null/strings. */
export function formatReviewCost(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return "—";
  return formatUsd(n);
}

interface FilterableReviewItem {
  id?: string;
  title?: string | null;
  result?: string | null;
  summary?: string | null;
  result_excerpt?: string | null;
  feedback?: string | null;
  reviewer_id?: string | null;
}

/**
 * Case-insensitive substring filter over title, result/summary/excerpt,
 * feedback and ids. Blank queries return all items in a shallow copy.
 */
export function filterReviewItems<T extends FilterableReviewItem>(
  items: readonly T[] | null | undefined,
  query?: string | null,
): T[] {
  const list = Array.isArray(items) ? [...items] : [];
  const q = (query ?? "").trim().toLowerCase();
  if (!q) return list;
  return list.filter((item) => {
    const haystack = [
      item.id,
      item.title,
      item.result,
      item.summary,
      item.result_excerpt,
      item.feedback,
      item.reviewer_id,
    ]
      .filter((v): v is string => typeof v === "string")
      .join("\n")
      .toLowerCase();
    return q
      .split(/\s+/)
      .filter(Boolean)
      .every((term) => haystack.includes(term));
  });
}
