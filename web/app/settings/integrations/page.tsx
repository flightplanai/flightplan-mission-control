"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  integrationsApi,
  type IntegrationRecord,
  type IntegrationType,
} from "@/lib/integrations";
import { INTEGRATION_META, INTEGRATION_ORDER, STATUS_LABELS } from "@/components/integrations/schemas";
import IntegrationCard from "@/components/integrations/IntegrationCard";
import {
  Alert,
  IconRefresh,
  IconSpinner,
  btnGhostCls,
  btnSecondaryCls,
  cardCls,
  cn,
  statusTone,
} from "@/components/integrations/ui";

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return typeof err === "string" && err ? err : "Something went wrong.";
}

function effectiveStatus(record: IntegrationRecord | undefined): string {
  if (!record) return "unconfigured";
  if (typeof record.status === "string" && record.status) return record.status;
  if (record.enabled === false) return "disabled";
  return record.configured ? "ok" : "unconfigured";
}

function SkeletonCard() {
  return (
    <div className={cn(cardCls, "animate-pulse p-5 motion-reduce:animate-none")} aria-hidden="true">
      <div className="flex items-start gap-3">
        <div className="h-9 w-9 rounded-lg bg-white/[0.06]" />
        <div className="flex-1 space-y-2">
          <div className="h-4 w-1/3 rounded bg-white/[0.08]" />
          <div className="h-3 w-1/2 rounded bg-white/[0.05]" />
        </div>
      </div>
      <div className="mt-4 h-3 w-full rounded bg-white/[0.05]" />
      <div className="mt-2 h-3 w-4/5 rounded bg-white/[0.05]" />
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="h-9 rounded-lg bg-white/[0.05]" />
        <div className="h-9 rounded-lg bg-white/[0.05]" />
      </div>
    </div>
  );
}

export default function IntegrationsSettingsPage() {
  const [items, setItems] = useState<IntegrationRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet: boolean) => {
    if (quiet) {
      setRefreshing(true);
    } else {
      setError(null);
    }
    try {
      const list = await integrationsApi.list();
      setItems(list);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const byType = useMemo(() => {
    const map: Partial<Record<IntegrationType, IntegrationRecord>> = {};
    for (const item of items || []) {
      if (item && typeof item.type === "string" && (INTEGRATION_ORDER as string[]).includes(item.type)) {
        map[item.type as IntegrationType] = item;
      }
    }
    return map;
  }, [items]);

  const enabledCount = INTEGRATION_ORDER.filter((type) => byType[type]?.enabled).length;
  const okCount = INTEGRATION_ORDER.filter((type) => byType[type]?.status === "ok").length;

  return (
    <div
      className="mx-auto w-full max-w-6xl rounded-2xl bg-bg px-4 py-6 text-ink sm:px-6 lg:px-8"
      data-testid="integrations-page"
    >
      {/* Page header -------------------------------------------------------- */}
      <header>
        <nav aria-label="Breadcrumb" className="mb-2 text-xs text-muted">
          <Link href="/settings" className="hover:text-ink hover:underline">
            Settings
          </Link>
          <span className="mx-1.5 text-faint">/</span>
          <span className="text-ink/80">Integrations</span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">Integrations</h1>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              Connect optional services for model routing, artifact storage and hosting. Everything here is optional —
              Mission Control runs fully locally without any external account.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/docs" className={btnSecondaryCls} data-testid="integrations-docs-link">
              Setup guide
            </Link>
            <button
              type="button"
              className={btnGhostCls}
              onClick={() => void load(true)}
              disabled={refreshing}
              data-testid="integrations-refresh"
            >
              <IconRefresh className={cn("h-4 w-4", refreshing && "animate-spin motion-reduce:animate-none")} />
              Refresh
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/5 px-2.5 py-1 text-accent">
            <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
            Local only: no external services required
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-ink/80">
            <span className="h-1.5 w-1.5 rounded-full bg-violet-400" aria-hidden="true" />
            Connected: optional FlightPlan account features
          </span>
          {items ? (
            <span className="ml-auto text-muted" data-testid="integrations-summary">
              {enabledCount} of {INTEGRATION_ORDER.length} enabled · {okCount} connected
            </span>
          ) : null}
        </div>
      </header>

      {error ? (
        <div className="mt-5">
          <Alert tone="error" testId="integrations-error">
            <span className="break-words">{error}</span>
            <button
              type="button"
              onClick={() => void load(false)}
              className="ml-2 underline underline-offset-2 hover:text-white"
            >
              Retry
            </button>
          </Alert>
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
        {/* Section navigation ---------------------------------------------- */}
        <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start">
          <nav aria-label="Integrations" data-testid="integrations-nav">
            <p className="mb-2 hidden text-[11px] font-semibold uppercase tracking-wider text-faint lg:block">
              This page
            </p>
            <ul className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:pb-0">
              {INTEGRATION_ORDER.map((type) => {
                const meta = INTEGRATION_META[type];
                const record = byType[type];
                const status = effectiveStatus(record);
                const tone = statusTone(status);
                const statusLabel = STATUS_LABELS[status] || status;
                return (
                  <li key={type} className="shrink-0">
                    <a
                      href={`#integration-${type}`}
                      data-testid={`integrations-nav-${type}`}
                      className="relative flex items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm text-ink/80 transition hover:bg-white/[0.06] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                    >
                      <span className={cn("h-2 w-2 shrink-0 rounded-full", tone.dot)} aria-hidden="true" />
                      <span className="truncate">{meta.shortLabel}</span>
                      <span className="sr-only">— status: {statusLabel}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="mt-4 hidden rounded-lg border border-white/10 bg-white/[0.02] p-3 text-xs leading-relaxed text-muted lg:block">
            <p className="font-medium text-ink/80">Secrets are write-only</p>
            <p className="mt-1">
              Saved keys and tokens are never shown again. Leave a secret field blank to keep the stored value, or use
              Clear to remove it on the next save.
            </p>
            <Link
              href="/docs#security"
              className="mt-2 inline-block text-violet-300 underline-offset-2 hover:text-violet-200 hover:underline"
            >
              Security notes
            </Link>
          </div>
        </aside>

        {/* Cards ------------------------------------------------------------ */}
        <div className="min-w-0 space-y-5">
          {items === null && !error ? (
            <>
              <span className="sr-only" role="status">
                Loading integrations…
              </span>
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </>
          ) : (
            INTEGRATION_ORDER.map((type) => (
              <IntegrationCard
                key={type}
                type={type}
                summary={byType[type] ?? null}
                onChanged={() => void load(true)}
              />
            ))
          )}

          <footer className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-faint">
            <span>
              Need help choosing a mode? Read the{" "}
              <Link href="/docs" className="text-violet-300 underline-offset-2 hover:text-violet-200 hover:underline">
                documentation
              </Link>
              .
            </span>
            <span className="inline-flex items-center gap-1.5">
              {refreshing ? <IconSpinner className="h-3 w-3" /> : null}
              {refreshing ? "Refreshing…" : "Settings apply immediately after saving."}
            </span>
          </footer>
        </div>
      </div>
    </div>
  );
}
