"use client";

import { useCallback, useEffect, useState } from "react";
import { Cpu, Database, HardDrive, MemoryStick, RefreshCw, Server, ShieldCheck } from "lucide-react";
import { ApiError, apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { Alert, Badge, Button, Card, CardBody, CardHeader, PageHeader } from "@/components/ui";

interface SystemMetrics {
  time: string;
  uptime_seconds: number;
  cpu_count: number;
  load_average: number[];
  process_rss_bytes: number;
  disk: { total_bytes: number; free_bytes: number; used_percent: number };
  database: { engine: string; size_bytes: number; table_count: number };
  fleet: {
    agents_total: number;
    agents_online: number;
    agents_stale: number;
    agents_offline: number;
    tasks_open: number;
    tasks_in_progress: number;
    approvals_pending: number;
  };
  runtime: { python: string; platform: string; api_version: string };
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

export default function SystemPage() {
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState<string | null>(null);

  const fetchMetrics = useCallback(async () => {
    try {
      const data = await apiFetch<SystemMetrics>("/api/mc/system/metrics", { noRedirectOn401: true });
      setMetrics(data);
      setForbidden(false);
      setError(null);
      setLastRefresh(new Date().toLocaleTimeString());
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setForbidden(true);
        setError(null);
      } else {
        setError(errorMessage(err, "Could not load system metrics."));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMetrics();
    const interval = window.setInterval(() => {
      void fetchMetrics();
    }, 5000);
    return () => window.clearInterval(interval);
  }, [fetchMetrics]);

  const usedPercent = metrics ? Math.max(0, Math.min(100, metrics.disk.used_percent)) : 0;

  return (
    <div data-testid="system-page">
      <PageHeader
        eyebrow="Runtime & infrastructure"
        title="System"
        description="Live resource, database and fleet metrics refreshed automatically every 5 seconds."
        actions={
          <div className="flex items-center gap-3">
            {lastRefresh && <span className="font-mono text-xs text-faint">Updated {lastRefresh}</span>}
            <Button
              variant="secondary"
              onClick={() => void fetchMetrics()}
              loading={loading}
              data-testid="system-refresh"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              Refresh
            </Button>
          </div>
        }
      />

      {forbidden ? (
        <Card>
          <CardBody className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
            <div>
              <p className="text-sm font-semibold text-ink">System metrics require a user session</p>
              <p className="mt-1 text-sm text-muted">
                Host and process telemetry is only available to signed-in human operators. Agent tokens are not permitted to read system metrics.
              </p>
            </div>
          </CardBody>
        </Card>
      ) : (
        <>
          {error && (
            <div className="mb-5">
              <Alert tone="error">{error}</Alert>
            </div>
          )}

          {!metrics && loading ? (
            <p role="status" className="py-12 text-center text-sm text-muted">Loading system metrics…</p>
          ) : metrics ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <Card>
                <CardHeader title="CPU load & cores" description="Host load averages across 1, 5 and 15 minute windows" />
                <CardBody>
                  <div className="flex items-end justify-between">
                    <div className="flex items-baseline gap-2">
                      <span className="text-3xl font-semibold tabular-nums text-ink">
                        {metrics.load_average[0]?.toFixed(2) ?? "0.00"}
                      </span>
                      <span className="text-xs text-faint">1m load / {metrics.cpu_count} cores</span>
                    </div>
                    <Cpu className="h-5 w-5 text-accent" aria-hidden />
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-3">
                    {metrics.load_average.slice(0, 3).map((value, idx) => (
                      <div key={idx} className="rounded-lg border border-line/15 bg-raised/40 px-3 py-2 text-center">
                        <p className="mc-label">{["1 min", "5 min", "15 min"][idx]}</p>
                        <p className="mt-1 font-mono text-sm font-semibold text-sky-200">{value.toFixed(2)}</p>
                      </div>
                    ))}
                  </div>
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Process memory" description="Peak resident memory of this API process" />
                <CardBody>
                  <div className="flex items-center justify-between">
                    <span className="text-3xl font-semibold text-ink">{formatBytes(metrics.process_rss_bytes)}</span>
                    <MemoryStick className="h-5 w-5 text-accent" aria-hidden />
                  </div>
                  <p className="mt-3 text-xs text-faint">Peak RSS reported by the host operating system.</p>
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Disk usage" description="Storage volume used by the Mission Control data directory" />
                <CardBody>
                  <div className="flex items-baseline justify-between">
                    <span className="text-2xl font-semibold text-ink">{metrics.disk.used_percent.toFixed(1)}%</span>
                    <HardDrive className="h-5 w-5 text-accent" aria-hidden />
                  </div>
                  <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-raised">
                    <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${usedPercent}%` }} />
                  </div>
                  <div className="mt-3 flex justify-between text-xs text-muted">
                    <span>{formatBytes(metrics.disk.total_bytes - metrics.disk.free_bytes)} used</span>
                    <span>{formatBytes(metrics.disk.free_bytes)} free of {formatBytes(metrics.disk.total_bytes)}</span>
                  </div>
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Database" description={`Engine: ${metrics.database.engine}`} />
                <CardBody>
                  <div className="flex items-center justify-between">
                    <div className="flex items-baseline gap-4">
                      <span className="text-2xl font-semibold text-ink">{formatBytes(metrics.database.size_bytes)}</span>
                      <Badge tone="sky">{metrics.database.table_count} tables</Badge>
                    </div>
                    <Database className="h-5 w-5 text-accent" aria-hidden />
                  </div>
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Fleet status" description="Live agent liveness and task workload" />
                <CardBody>
                  <div className="flex flex-wrap gap-2">
                    <Badge tone="accent" dot>{metrics.fleet.agents_online} online</Badge>
                    <Badge tone="amber" dot>{metrics.fleet.agents_stale} stale</Badge>
                    <Badge tone="neutral" dot>{metrics.fleet.agents_offline} offline</Badge>
                    <span className="text-xs text-faint self-center">of {metrics.fleet.agents_total} agents</span>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-lg border border-line/15 bg-raised/40 p-3">
                      <p className="text-lg font-semibold text-ink">{metrics.fleet.tasks_open}</p>
                      <p className="mc-label mt-1">Open tasks</p>
                    </div>
                    <div className="rounded-lg border border-line/15 bg-raised/40 p-3">
                      <p className="text-lg font-semibold text-sky-200">{metrics.fleet.tasks_in_progress}</p>
                      <p className="mc-label mt-1">In progress</p>
                    </div>
                    <div className="rounded-lg border border-line/15 bg-raised/40 p-3">
                      <p className="text-lg font-semibold text-amber-200">{metrics.fleet.approvals_pending}</p>
                      <p className="mc-label mt-1">Approvals</p>
                    </div>
                  </div>
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Runtime" description="Server version and process details" />
                <CardBody>
                  <div className="flex items-center justify-between gap-4">
                    <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 text-xs">
                      <div>
                        <dt className="text-faint">Python</dt>
                        <dd className="mt-0.5 font-mono text-ink">{metrics.runtime.python}</dd>
                      </div>
                      <div>
                        <dt className="text-faint">Platform</dt>
                        <dd className="mt-0.5 font-mono text-ink">{metrics.runtime.platform}</dd>
                      </div>
                      <div>
                        <dt className="text-faint">API version</dt>
                        <dd className="mt-0.5 font-mono text-ink">{metrics.runtime.api_version}</dd>
                      </div>
                      <div>
                        <dt className="text-faint">Uptime</dt>
                        <dd className="mt-0.5 font-mono text-ink">{Math.round(metrics.uptime_seconds)}s</dd>
                      </div>
                    </dl>
                    <Server className="h-5 w-5 shrink-0 text-accent" aria-hidden />
                  </div>
                </CardBody>
              </Card>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
