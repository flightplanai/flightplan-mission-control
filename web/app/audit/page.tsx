"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  RefreshCw,
  ScrollText,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { cx, errorMessage, formatAbsolute, formatRelative, shortId, stringifyJson, titleCase } from "@/lib/format";
import type { AuditEvent } from "@/lib/types";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  PageHeader,
  Select,
} from "@/components/ui";

interface AppliedFilters {
  action: string;
  actor: string;
}

export default function AuditPage() {
  const limitId = useId();
  const [items, setItems] = useState<AuditEvent[] | null>(null);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(25);
  const [draftAction, setDraftAction] = useState("");
  const [draftActor, setDraftActor] = useState("");
  const [applied, setApplied] = useState<AppliedFilters>({ action: "", actor: "" });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());

  const latestRequestRef = useRef(0);

  const fetchPage = useCallback(
    async (opts: { offset: number; limit: number; filters: AppliedFilters; initial?: boolean }) => {
      const requestId = ++latestRequestRef.current;
      if (opts.initial) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const result = await api.audit.list({
          limit: opts.limit,
          offset: opts.offset,
          action: opts.filters.action || undefined,
          actor: opts.filters.actor || undefined,
        });
        if (requestId !== latestRequestRef.current) return;
        setItems(result.items);
        setTotal(result.total);
      } catch (err) {
        if (requestId !== latestRequestRef.current) return;
        setError(errorMessage(err, "Could not load the audit log."));
        setItems((prev) => prev ?? []);
      } finally {
        if (requestId !== latestRequestRef.current) return;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [],
  );

  useEffect(() => {
    void fetchPage({ offset, limit, filters: applied, initial: true });
  }, [fetchPage, offset, limit, applied]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(tick);
  }, []);

  const applyFilters = (event?: React.FormEvent) => {
    event?.preventDefault();
    setExpanded(new Set());
    setOffset(0);
    setApplied({ action: draftAction.trim(), actor: draftActor.trim() });
  };

  const clearFilters = () => {
    setDraftAction("");
    setDraftActor("");
    setExpanded(new Set());
    setOffset(0);
    setApplied({ action: "", actor: "" });
  };

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const hasFilters = Boolean(applied.action || applied.actor);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.floor(offset / limit) + 1;
  const canPrev = offset > 0;
  const canNext = offset + limit < total;
  const rangeStart = total === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(offset + (items?.length ?? 0), total);

  const subtitle = useMemo(
    () =>
      `${total} event${total === 1 ? "" : "s"}${hasFilters ? " matching the current filters" : " recorded on this instance"}. Audit entries are append-only.`,
    [total, hasFilters],
  );

  const goPrev = () => setOffset((v) => Math.max(0, v - limit));
  const goNext = () => {
    if (!canNext) return;
    setOffset((v) => v + limit);
  };

  return (
    <div data-testid="audit-page">
      <PageHeader
        eyebrow="Accountability"
        title="Audit log"
        description={subtitle}
        actions={
          <Button
            variant="secondary"
            onClick={() => void fetchPage({ offset, limit, filters: applied })}
            disabled={refreshing}
            data-testid="audit-refresh"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
              aria-hidden
            />
            Refresh
          </Button>
        }
      />

      <Card className="mb-4">
        <form
          onSubmit={applyFilters}
          className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:flex-wrap sm:items-end sm:px-5"
          aria-label="Filter audit events"
        >
          <div className="min-w-0 flex-1 sm:min-w-[180px]">
            <Field label="Action" htmlFor="audit-action-filter">
              <Input
                id="audit-action-filter"
                data-testid="audit-action-filter"
                value={draftAction}
                onChange={(event) => setDraftAction(event.target.value)}
                placeholder="task.created"
              />
            </Field>
          </div>
          <div className="min-w-0 flex-1 sm:min-w-[180px]">
            <Field label="Actor" htmlFor="audit-actor-filter">
              <Input
                id="audit-actor-filter"
                data-testid="audit-actor-filter"
                value={draftActor}
                onChange={(event) => setDraftActor(event.target.value)}
                placeholder="user id or agent id"
              />
            </Field>
          </div>
          <div className="sm:w-32">
            <Field label="Per page" htmlFor={limitId}>
              <Select
                id={limitId}
                data-testid="audit-limit"
                value={String(limit)}
                onChange={(event) => {
                  const next = Number(event.target.value) || 25;
                  setLimit(next);
                  setOffset(0);
                }}
              >
                <option value="25">25</option>
                <option value="50">50</option>
                <option value="100">100</option>
              </Select>
            </Field>
          </div>
          <div className="flex items-center gap-2">
            <Button type="submit" data-testid="audit-apply">
              <Filter className="h-3.5 w-3.5" aria-hidden />
              Apply
            </Button>
            {(hasFilters || draftAction || draftActor) && (
              <Button type="button" variant="ghost" onClick={clearFilters} data-testid="audit-clear">
                <X className="h-3.5 w-3.5" aria-hidden />
                Clear
              </Button>
            )}
          </div>
        </form>
        {hasFilters && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line/10 px-4 py-3 text-xs text-muted sm:px-5">
            <span className="text-faint">Active filters:</span>
            {applied.action && (
              <Badge tone="neutral">
                action <span className="font-mono text-ink">{applied.action}</span>
              </Badge>
            )}
            {applied.actor && (
              <Badge tone="neutral">
                actor <span className="font-mono text-ink">{applied.actor}</span>
              </Badge>
            )}
          </div>
        )}
      </Card>

      {error && (
        <ErrorState
          message={error}
          onRetry={() => void fetchPage({ offset, limit, filters: applied })}
          className="mb-4"
        />
      )}

      {loading && items === null ? (
        <LoadingState label="Loading audit events" />
      ) : items !== null && items.length === 0 ? (
        <EmptyState
          icon={<ScrollText className="h-5 w-5" aria-hidden />}
          title={hasFilters ? "No events match these filters" : "No audit events yet"}
          description={
            hasFilters
              ? "The action filter matches exact action names such as task.created, and the actor filter matches an exact user or agent ID. Clear the filters to see everything."
              : "Actions across projects, tasks, agents, tokens and approvals are recorded here."
          }
          action={
            hasFilters ? (
              <Button variant="secondary" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
          className="py-14"
        />
      ) : items !== null ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/10 px-4 py-3 text-xs text-muted sm:px-5">
            <span aria-live="polite">
              Showing <span className="tabular text-ink">{rangeStart}</span>–
              <span className="tabular text-ink">{rangeEnd}</span> of <span className="tabular text-ink">{total}</span>
            </span>
            <span className="font-mono text-[11px] text-faint" data-testid="audit-page-info">
              page {page} / {totalPages}
            </span>
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[820px] text-left text-sm" data-testid="audit-table">
              <thead>
                <tr className="border-b border-line/10 text-[11px] uppercase tracking-[0.12em] text-faint">
                  <th scope="col" className="px-5 py-2.5 font-medium">Time</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Action</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Actor</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Target</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Summary</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    <span className="sr-only">Metadata</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/10">
                {items.map((event) => {
                  const isOpen = expanded.has(event.id);
                  const hasMeta = Boolean(event.metadata && Object.keys(event.metadata).length > 0);
                  return (
                    <AuditTableRows
                      key={event.id}
                      event={event}
                      now={now}
                      open={isOpen}
                      hasMeta={hasMeta}
                      onToggle={() => toggleExpanded(event.id)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="divide-y divide-line/10 md:hidden">
            {items.map((event) => {
              const isOpen = expanded.has(event.id);
              const hasMeta = Boolean(event.metadata && Object.keys(event.metadata).length > 0);
              return (
                <li key={event.id} data-testid={`audit-card-${event.id}`} className="px-4 py-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-[11px] text-accent">{event.action}</span>
                    <time
                      dateTime={event.created_at}
                      title={formatAbsolute(event.created_at)}
                      className="shrink-0 text-[11px] text-faint"
                    >
                      {formatRelative(event.created_at, now)}
                    </time>
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink">{event.summary || titleCase(event.action)}</p>
                  <p className="mt-1 font-mono text-[11px] text-faint">
                    {event.actor_type}
                    {event.actor_id ? ` ${shortId(event.actor_id, 10)}` : ""}
                    {event.target_type ? ` → ${event.target_type}${event.target_id ? ` ${shortId(event.target_id, 10)}` : ""}` : ""}
                  </p>
                  {hasMeta && (
                    <>
                      <button
                        type="button"
                        onClick={() => toggleExpanded(event.id)}
                        aria-expanded={isOpen}
                        className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-ink"
                      >
                        <ChevronDown className={cx("h-3.5 w-3.5 transition-transform", isOpen && "rotate-180")} aria-hidden />
                        {isOpen ? "Hide metadata" : "Show metadata"}
                      </button>
                      {isOpen && (
                        <pre className="mt-2 overflow-x-auto rounded-lg border border-line/15 bg-bg/70 p-3 font-mono text-[11px] leading-relaxed text-muted">
                          {stringifyJson(event.metadata)}
                        </pre>
                      )}
                    </>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="flex items-center justify-between gap-2 border-t border-line/10 px-4 py-3 sm:px-5">
            <Button
              variant="secondary"
              size="sm"
              onClick={goPrev}
              disabled={!canPrev || refreshing}
              data-testid="audit-prev"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
              Previous
            </Button>
            <span className="text-xs text-faint">
              {page} of {totalPages}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={goNext}
              disabled={!canNext || refreshing}
              data-testid="audit-next"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function AuditTableRows({
  event,
  now,
  open,
  hasMeta,
  onToggle,
}: {
  event: AuditEvent;
  now: number;
  open: boolean;
  hasMeta: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr data-testid={`audit-row-${event.id}`} className="align-top transition-colors hover:bg-raised/25">
        <td className="whitespace-nowrap px-5 py-3 text-xs text-muted">
          <time dateTime={event.created_at} title={formatAbsolute(event.created_at)}>
            {formatRelative(event.created_at, now)}
          </time>
          <p className="mt-0.5 font-mono text-[10px] text-faint">{formatAbsolute(event.created_at)}</p>
        </td>
        <td className="px-3 py-3">
          <span className="font-mono text-xs text-accent">{event.action}</span>
        </td>
        <td className="max-w-[180px] px-3 py-3">
          <p className="text-xs text-ink">{event.actor_type}</p>
          {event.actor_id && (
            <p className="mt-0.5 truncate font-mono text-[11px] text-faint" title={event.actor_id}>
              {event.actor_id}
            </p>
          )}
        </td>
        <td className="max-w-[180px] px-3 py-3">
          {event.target_type ? (
            <>
              <p className="text-xs text-ink">{event.target_type}</p>
              {event.target_id && (
                <p className="mt-0.5 truncate font-mono text-[11px] text-faint" title={event.target_id}>
                  {event.target_id}
                </p>
              )}
            </>
          ) : (
            <span className="text-xs text-faint">—</span>
          )}
        </td>
        <td className="max-w-[280px] px-3 py-3 text-xs leading-relaxed text-muted">
          {event.summary || titleCase(event.action)}
        </td>
        <td className="px-3 py-3 text-right">
          {hasMeta ? (
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={open}
              aria-label={open ? `Hide metadata for ${event.action}` : `Show metadata for ${event.action}`}
              data-testid={`audit-details-${event.id}`}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-raised hover:text-ink"
            >
              <ChevronDown className={cx("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden />
            </button>
          ) : null}
        </td>
      </tr>
      {open && hasMeta && (
        <tr className="bg-bg/40">
          <td colSpan={6} className="px-5 pb-4 pt-0">
            <p className="mc-label mb-1.5">Metadata</p>
            <pre className="max-h-72 overflow-auto rounded-lg border border-line/15 bg-bg/70 p-3 font-mono text-[11px] leading-relaxed text-muted">
              {stringifyJson(event.metadata)}
            </pre>
          </td>
        </tr>
      )}
    </>
  );
}
