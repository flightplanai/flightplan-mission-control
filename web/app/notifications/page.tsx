"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Bell, Bot, CheckCircle2, Clock, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatRelative } from "@/lib/format";
import type { NotificationItem } from "@/lib/types";
import { Alert, Badge, Button, Card, EmptyState, LoadingState, PageHeader } from "@/components/ui";

function severityTone(severity: string): "rose" | "amber" | "accent" | "neutral" {
  if (severity === "critical") return "rose";
  if (severity === "warning") return "amber";
  if (severity === "info") return "accent";
  return "neutral";
}

function kindIcon(kind: string) {
  if (kind === "approval") return <ShieldCheck className="h-4 w-4" aria-hidden />;
  if (kind === "agent_offline") return <Bot className="h-4 w-4" aria-hidden />;
  if (kind === "task_stale") return <Clock className="h-4 w-4" aria-hidden />;
  return <Bell className="h-4 w-4" aria-hidden />;
}

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    try {
      const result = await api.notifications.list();
      setItems(result.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load notifications."));
      setItems((previous) => previous ?? []);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const sorted = useMemo(() => [...(items ?? [])].sort((a, b) => {
    const rank = (severity: string) => severity === "critical" ? 0 : severity === "warning" ? 1 : 2;
    return rank(a.severity) - rank(b.severity) || Date.parse(b.created_at) - Date.parse(a.created_at);
  }), [items]);
  const critical = sorted.filter((item) => item.severity === "critical").length;
  const warning = sorted.filter((item) => item.severity === "warning").length;

  return (
    <div data-testid="notifications-page">
      <PageHeader
        eyebrow="Attention"
        title="Notifications"
        description="Actionable alerts derived from current approvals, agent liveness and task activity. Clearing the underlying work clears the alert; no hidden notification state."
        actions={<Button variant="secondary" onClick={() => void load()} disabled={refreshing}><RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />Refresh</Button>}
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge tone={critical ? "rose" : "neutral"} dot>{critical} critical</Badge>
        <Badge tone={warning ? "amber" : "neutral"} dot>{warning} warning</Badge>
        <Badge tone="neutral">{sorted.length} total</Badge>
      </div>
      {error && <div className="mb-4"><Alert tone="error">{error}</Alert></div>}
      {items === null ? <LoadingState label="Checking workspace attention items" /> : sorted.length === 0 ? (
        <EmptyState icon={<CheckCircle2 className="h-5 w-5 text-accent" aria-hidden />} title="Nothing needs attention" description="No pending approvals, offline agents with assigned work, or stale in-progress tasks were found." />
      ) : (
        <Card className="overflow-hidden">
          <ol className="divide-y divide-line/10">
            {sorted.map((item) => {
              const href = item.href?.startsWith("/") ? item.href : "/";
              return <li key={item.id} data-testid={`notification-${item.kind}`}><Link href={href} className="flex items-start gap-3 px-5 py-4 hover:bg-raised/25"><span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${item.severity === "critical" ? "border-rose-400/25 bg-rose-500/10 text-rose-200" : item.severity === "warning" ? "border-amber-400/25 bg-amber-500/10 text-amber-200" : "border-accent/25 bg-accent/10 text-accent"}`}>{item.severity === "critical" ? <AlertTriangle className="h-4 w-4" aria-hidden /> : kindIcon(item.kind)}</span><span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><span className="font-medium text-ink">{item.title}</span><Badge tone={severityTone(item.severity)}>{item.severity}</Badge></span>{item.body && <span className="mt-1 block text-sm leading-relaxed text-muted">{item.body}</span>}<span className="mt-2 block text-xs text-faint">{formatRelative(item.created_at)} · {item.kind.replace(/_/g, " ")}</span></span></Link></li>;
            })}
          </ol>
        </Card>
      )}
    </div>
  );
}
