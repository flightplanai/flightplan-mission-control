"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  Download,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api";
import { getToken } from "@/lib/auth";
import { errorMessage } from "@/lib/format";
import {
  CHANNEL_KINDS,
  EVENT_OPTIONS,
  buildChannelPayload,
  channelKindLabel,
  channelPreviewText,
  emitResultText,
  eventLabel,
  formatReportCurrency,
  formatTokenCount,
  reportDownloadFilename,
  scrubNotificationText,
  type ChannelKind,
  type ChannelTestOutcome,
  type EmitOutcome,
  type NotificationChannel,
  type NotificationChannelList,
  type OperatorReport,
  type ReportDownloadFormat,
} from "@/lib/opsReports";
import type { Project } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  LoadingState,
  PageHeader,
} from "@/components/ui";

interface ChannelFormState {
  name: string;
  kind: ChannelKind;
  url: string;
  chat_id: string;
  events: string[];
  project_id: string;
}

function emptyChannelForm(): ChannelFormState {
  return {
    name: "",
    kind: "slack",
    url: "",
    chat_id: "",
    events: ["budget.exceeded"],
    project_id: "",
  };
}

function normalizeProjects(value: { items?: Project[] } | Project[] | null | undefined): Project[] {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.items)) return value.items;
  return [];
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export default function ReportsPage() {
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [telegramTokenConfigured, setTelegramTokenConfigured] = useState(true);
  const [channelsLoading, setChannelsLoading] = useState(true);
  const [channelsError, setChannelsError] = useState<string | null>(null);

  const [form, setForm] = useState<ChannelFormState>(emptyChannelForm());
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [testResult, setTestResult] = useState<string | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);

  const [emitTitle, setEmitTitle] = useState("");
  const [emitBody, setEmitBody] = useState("");
  const [emitEvent, setEmitEvent] = useState("operator.test");
  const [emitBusy, setEmitBusy] = useState(false);
  const [emitResult, setEmitResult] = useState<string | null>(null);

  const [days, setDays] = useState(7);
  const [reportProjectId, setReportProjectId] = useState("");
  const [report, setReport] = useState<OperatorReport | null>(null);
  const [reportLoading, setReportLoading] = useState(true);
  const [reportError, setReportError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadingFormat, setDownloadingFormat] = useState<ReportDownloadFormat | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLDivElement>(null);

  const loadChannels = useCallback(async () => {
    try {
      const data = await apiFetch<NotificationChannelList>("/api/mc/notifications/channels");
      setChannels(Array.isArray(data.items) ? data.items : []);
      setTelegramTokenConfigured(Boolean(data.telegram_token_configured));
      setChannelsError(null);
    } catch (err) {
      setChannelsError(errorMessage(err, "Could not load notification channels."));
    } finally {
      setChannelsLoading(false);
    }
  }, []);

  const loadProjects = useCallback(async () => {
    try {
      const data = await apiFetch<{ items?: Project[] } | Project[]>("/api/mc/projects?limit=200");
      setProjects(normalizeProjects(data));
    } catch {
      setProjects([]);
    }
  }, []);

  const loadReport = useCallback(async (periodDays: number, projectId: string) => {
    setReportLoading(true);
    try {
      const query = new URLSearchParams({ days: String(periodDays) });
      if (projectId) query.set("project_id", projectId);
      const data = await apiFetch<OperatorReport>(`/api/mc/reports/operator?${query.toString()}`);
      setReport(data);
      setReportError(null);
    } catch (err) {
      setReportError(errorMessage(err, "Could not load operator report."));
    } finally {
      setReportLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChannels();
    void loadProjects();
  }, [loadChannels, loadProjects]);

  useEffect(() => {
    void loadReport(days, reportProjectId);
  }, [days, reportProjectId, loadReport]);

  const runChannelTest = useCallback(
    async (channel: NotificationChannel, dryRun: boolean) => {
      setRowBusy(`${dryRun ? "dry" : "live"}:${channel.id}`);
      try {
        const outcome = await apiFetch<ChannelTestOutcome>(
          `/api/mc/notifications/channels/${encodeURIComponent(channel.id)}/test`,
          { method: "POST", body: { dry_run: dryRun } },
        );
        setTestResult(channelPreviewText(outcome, channel.kind));
        if (!dryRun) await loadChannels();
      } catch (err) {
        if (err instanceof ApiError && err.detail) {
          setTestResult(scrubNotificationText(err.detail) || errorMessage(err));
        } else {
          setTestResult(errorMessage(err, "Notification test failed."));
        }
      } finally {
        setRowBusy(null);
      }
    },
    [loadChannels],
  );

  const toggleChannel = useCallback(
    async (channel: NotificationChannel) => {
      setRowBusy(`toggle:${channel.id}`);
      try {
        await apiFetch(`/api/mc/notifications/channels/${encodeURIComponent(channel.id)}`, {
          method: "PATCH",
          body: { enabled: !channel.enabled },
        });
        await loadChannels();
      } catch (err) {
        setChannelsError(errorMessage(err, "Could not update channel."));
      } finally {
        setRowBusy(null);
      }
    },
    [loadChannels],
  );

  const deleteChannel = useCallback(
    async (channel: NotificationChannel) => {
      setRowBusy(`delete:${channel.id}`);
      try {
        await apiFetch(`/api/mc/notifications/channels/${encodeURIComponent(channel.id)}`, {
          method: "DELETE",
        });
        await loadChannels();
      } catch (err) {
        setChannelsError(errorMessage(err, "Could not delete channel."));
      } finally {
        setRowBusy(null);
      }
    },
    [loadChannels],
  );

  const createChannel = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setFormError(null);
      if (!form.events.length) {
        setFormError("Select at least one event subscription.");
        return;
      }
      setFormBusy(true);
      try {
        const payload = buildChannelPayload({
          name: form.name,
          kind: form.kind,
          url: form.url,
          chat_id: form.chat_id,
          events: form.events,
          project_id: form.project_id || null,
          enabled: true,
        });
        await apiFetch("/api/mc/notifications/channels", { method: "POST", body: payload });
        setForm(emptyChannelForm());
        await loadChannels();
      } catch (err) {
        setFormError(errorMessage(err, "Could not create notification channel."));
      } finally {
        setFormBusy(false);
      }
    },
    [form, loadChannels],
  );

  const toggleFormEvent = useCallback((value: string, checked: boolean) => {
    setForm((prev) => ({
      ...prev,
      events: checked
        ? Array.from(new Set([...prev.events, value]))
        : prev.events.filter((item) => item !== value),
    }));
  }, []);

  const runEmit = useCallback(
    async (dryRun: boolean) => {
      setEmitBusy(true);
      try {
        const outcome = await apiFetch<EmitOutcome>("/api/mc/notifications/emit", {
          method: "POST",
          body: {
            event: emitEvent,
            title: emitTitle.trim() || "Operator alert from Mission Control",
            body: emitBody.trim() || "Operator notification message.",
            severity: "info",
            project_id: null,
            dry_run: dryRun,
          },
        });
        setEmitResult(emitResultText(outcome));
        if (!dryRun) await loadChannels();
      } catch (err) {
        setEmitResult(scrubNotificationText(errorMessage(err, "Could not send operator event.")));
      } finally {
        setEmitBusy(false);
      }
    },
    [emitBody, emitEvent, emitTitle, loadChannels],
  );

  const downloadReport = useCallback(
    async (format: ReportDownloadFormat) => {
      setDownloadError(null);
      setDownloadingFormat(format);
      try {
        const token = getToken();
        if (!token) {
          throw new Error("Sign in again to download operator reports.");
        }
        const params = new URLSearchParams({ format, days: String(days) });
        if (reportProjectId) params.set("project_id", reportProjectId);
        const res = await fetch(`/api/mc/reports/operator/export?${params.toString()}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}`, Accept: "*/*" },
          cache: "no-store",
        });
        if (!res.ok) {
          let detail = `Export failed with status ${res.status}`;
          try {
            const body = (await res.json()) as { detail?: string };
            if (body?.detail) detail = String(body.detail);
          } catch {
            // keep status-based message
          }
          throw new Error(detail);
        }
        const blob = await res.blob();
        const disposition = res.headers.get("content-disposition") || "";
        const match = /filename="?([^";]+)"?/i.exec(disposition);
        const filename = match?.[1] || reportDownloadFilename(days, format);
        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = filename;
        anchor.rel = "noopener";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
      } catch (err) {
        setDownloadError(errorMessage(err, "Could not download report export."));
      } finally {
        setDownloadingFormat(null);
      }
    },
    [days, reportProjectId],
  );

  const summary = report?.summary;
  const totalTokens = summary ? summary.tokens_in + summary.tokens_out : 0;
  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));

  return (
    <div data-testid="reports-page" className="min-w-0 space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Reports & Notification Channels"
        description="Deliver operator alerts to chat and webhook channels with dry-run verification, and export audit-ready operator handoff reports."
      />

      {/* Section A — Notification channels */}
      <Card data-testid="notification-channels-section" className="min-w-0">
        <CardHeader
          title="Notification channels"
          description="Connect Slack, Discord, ntfy and generic webhooks, plus Telegram via server env FMC_TELEGRAM_BOT_TOKEN. Endpoints go through SSRF URL validation and support dry-run tests before any live delivery. Webhook URLs and bot tokens are never echoed back to the browser."
          action={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="notification-new-open"
              onClick={() => {
                formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                nameInputRef.current?.focus();
              }}
            >
              <Plus className="h-4 w-4" aria-hidden />
              New channel
            </Button>
          }
        />
        <CardBody className="space-y-5">
          {!telegramTokenConfigured && (
            <Alert tone="info">
              <BellRing className="mr-2 inline h-4 w-4 align-text-bottom" aria-hidden />
              Telegram bot token is not configured in server env <code>FMC_TELEGRAM_BOT_TOKEN</code>. Telegram
              channels can be saved and dry-run previewed now; live Telegram sends require the server variable.
            </Alert>
          )}

          {channelsError && (
            <Alert tone="error" data-testid="notification-section-error">
              {channelsError}
            </Alert>
          )}

          <div
            data-testid="notification-test-result"
            className="rounded-xl border border-sky-400/20 bg-sky-400/[0.05] px-4 py-3 text-sm text-ink"
            role="status"
            aria-live="polite"
          >
            {testResult || (
              <span className="text-muted">
                Use <strong>Dry-run test</strong> to preview a message without sending it, or{" "}
                <strong>Send test</strong> for a live delivery check. Results never expose endpoint secrets.
              </span>
            )}
          </div>

          {channelsLoading ? (
            <LoadingState label="Loading notification channels" />
          ) : channels.length === 0 ? (
            <EmptyState
              title="No notification channels configured"
              description="Add a Slack, Discord, webhook, ntfy or Telegram channel below to receive budget and operator alerts."
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {channels.map((channel) => (
                <div
                  key={channel.id}
                  data-testid="notification-channel-card"
                  data-channel-id={channel.id}
                  className="min-w-0 rounded-xl border border-line/15 bg-raised/30 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-words text-sm font-semibold text-ink">{channel.name}</h3>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <Badge tone="sky">{channelKindLabel(channel.kind)}</Badge>
                        <Badge tone={channel.enabled ? "accent" : "neutral"}>
                          {channel.enabled ? "Enabled" : "Disabled"}
                        </Badge>
                        {channel.last_status && (
                          <span className="text-xs text-faint">Last: {channel.last_status}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 space-y-2 text-xs">
                    {channel.kind === "telegram" ? (
                      <div className="flex flex-wrap items-center gap-2 text-muted">
                        <span>Chat ID:</span>
                        <code className="break-words rounded bg-bg/70 px-1.5 py-0.5 text-cyan-200">
                          {channel.chat_id || "—"}
                        </code>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 text-muted">
                        <span>Endpoint:</span>
                        <code className="break-words rounded bg-bg/70 px-1.5 py-0.5 text-sky-200">
                          {channel.url_masked || "Not configured"}
                        </code>
                      </div>
                    )}
                    {channel.project_id && (
                      <div className="text-faint break-words">
                        Project scope:{" "}
                        {projectNameById.get(channel.project_id) || channel.project_id}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(channel.events || []).map((ev) => (
                        <span
                          key={ev}
                          className="inline-flex items-center rounded-md border border-line/15 bg-surface/70 px-2 py-0.5 text-[11px] text-muted"
                        >
                          {eventLabel(ev)}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid={"notification-toggle-" + channel.id}
                      disabled={rowBusy !== null}
                      onClick={() => void toggleChannel(channel)}
                    >
                      {channel.enabled ? "Disable" : "Enable"}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid={"notification-dry-run-" + channel.id}
                      loading={rowBusy === `dry:${channel.id}`}
                      disabled={rowBusy !== null && rowBusy !== `dry:${channel.id}`}
                      onClick={() => void runChannelTest(channel, true)}
                    >
                      Dry-run test
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      data-testid={"notification-send-test-" + channel.id}
                      loading={rowBusy === `live:${channel.id}`}
                      disabled={rowBusy !== null && rowBusy !== `live:${channel.id}`}
                      onClick={() => void runChannelTest(channel, false)}
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden />
                      Send test
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-testid={"notification-delete-" + channel.id}
                      disabled={rowBusy !== null}
                      onClick={() => void deleteChannel(channel)}
                      aria-label={`Delete channel ${channel.name}`}
                    >
                      <Trash2 className="h-4 w-4 text-rose-300" aria-hidden />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Inline create form — always in DOM */}
          <div
            ref={formRef}
            className="rounded-xl border border-line/15 bg-surface/50 p-4 sm:p-5"
          >
            <h3 className="mb-3 text-sm font-semibold text-ink">Add notification channel</h3>
            <form
              data-testid="notification-create-form"
              onSubmit={(e) => void createChannel(e)}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="notification-name" className="text-xs font-medium text-muted">
                    Channel name
                  </label>
                  <input
                    id="notification-name"
                    ref={nameInputRef}
                    className="mc-input"
                    data-testid="notification-name-input"
                    value={form.name}
                    onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="e.g. Budget alerts — Slack"
                    maxLength={120}
                    required
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="notification-kind" className="text-xs font-medium text-muted">
                    Channel kind
                  </label>
                  <select
                    id="notification-kind"
                    className="mc-select"
                    data-testid="notification-kind-select"
                    value={form.kind}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, kind: e.target.value as ChannelKind }))
                    }
                  >
                    {CHANNEL_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {channelKindLabel(kind)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {form.kind !== "telegram" ? (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="notification-url" className="text-xs font-medium text-muted">
                    Webhook URL (https, or http on localhost)
                  </label>
                  <input
                    id="notification-url"
                    className="mc-input"
                    data-testid="notification-url-input"
                    type="text"
                    value={form.url}
                    onChange={(e) => setForm((prev) => ({ ...prev, url: e.target.value }))}
                    placeholder={
                      form.kind === "slack"
                        ? "https://hooks.slack.com/services/T.../B.../..."
                        : form.kind === "discord"
                          ? "https://discord.com/api/webhooks/..."
                          : form.kind === "ntfy"
                            ? "https://ntfy.sh/your-topic"
                            : "https://example.com/webhooks/mission-control"
                    }
                    maxLength={1000}
                    required
                  />
                  <p className="text-xs text-faint">
                    Stored server-side only. After saving, only the masked host is displayed.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="notification-chat-id" className="text-xs font-medium text-muted">
                    Telegram chat ID
                  </label>
                  <input
                    id="notification-chat-id"
                    className="mc-input"
                    data-testid="notification-chat-id-input"
                    type="text"
                    value={form.chat_id}
                    onChange={(e) => setForm((prev) => ({ ...prev, chat_id: e.target.value }))}
                    placeholder="-100123456789"
                    maxLength={64}
                    required
                  />
                  <p className="text-xs text-sky-200">
                    Bot token read from server env FMC_TELEGRAM_BOT_TOKEN — never entered in browser
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label htmlFor="notification-project" className="text-xs font-medium text-muted">
                  Project scope (optional)
                </label>
                <select
                  id="notification-project"
                  className="mc-select"
                  data-testid="notification-project-select"
                  value={form.project_id}
                  onChange={(e) => setForm((prev) => ({ ...prev, project_id: e.target.value }))}
                >
                  <option value="">All projects</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-faint">
                  Scoped channels only receive events for that project. Unscoped channels receive all
                  matching events.
                </p>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-xs font-medium text-muted">Subscribe to events</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {EVENT_OPTIONS.map((value) => (
                    <label key={value} className="flex items-center gap-2 text-xs text-ink">
                      <input
                        type="checkbox"
                        value={value}
                        data-testid="notification-event-checkbox"
                        checked={form.events.includes(value)}
                        onChange={(e) => toggleFormEvent(value, e.target.checked)}
                        className="h-4 w-4 rounded accent-sky-400"
                      />
                      <span>{eventLabel(value)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {formError && (
                <Alert tone="error" data-testid="notification-form-error">
                  {formError}
                </Alert>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  data-testid="notification-create-submit"
                  loading={formBusy}
                >
                  Add channel
                </Button>
              </div>
            </form>
          </div>

          {/* Custom operator alert emitter */}
          <div className="space-y-4 rounded-xl border border-line/15 bg-raised/20 p-4 sm:p-5">
            <div>
              <h3 className="text-sm font-semibold text-ink">Send an operator alert</h3>
              <p className="mt-1 text-xs text-muted">
                Preview matching channels first, then explicitly deliver to every enabled channel subscribed to
                the selected event.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="notification-emit-event" className="text-xs font-medium text-muted">
                  Event
                </label>
                <select
                  id="notification-emit-event"
                  className="mc-select"
                  data-testid="notification-emit-event"
                  value={emitEvent}
                  onChange={(e) => setEmitEvent(e.target.value)}
                >
                  <option value="operator.test">Operator alert</option>
                  <option value="budget.exceeded">Budget exceeded</option>
                  <option value="task.failed">Task failed</option>
                  <option value="task.review_needed">Task review needed</option>
                </select>
              </div>
              <div className="flex flex-col gap-1.5 md:col-span-2">
                <label htmlFor="notification-emit-title" className="text-xs font-medium text-muted">
                  Title
                </label>
                <input
                  id="notification-emit-title"
                  className="mc-input"
                  data-testid="notification-emit-title"
                  value={emitTitle}
                  onChange={(e) => setEmitTitle(e.target.value)}
                  placeholder="Operator handoff update"
                  maxLength={200}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="notification-emit-body" className="text-xs font-medium text-muted">
                Message body
              </label>
              <textarea
                id="notification-emit-body"
                className="mc-textarea"
                rows={3}
                data-testid="notification-emit-body"
                value={emitBody}
                onChange={(e) => setEmitBody(e.target.value)}
                placeholder="Summarize the incident, budget status or handoff note."
                maxLength={4000}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                data-testid="notification-emit-preview"
                loading={emitBusy}
                onClick={() => void runEmit(true)}
              >
                Preview matches
              </Button>
              <Button
                type="button"
                variant="primary"
                data-testid="notification-emit-send"
                loading={emitBusy}
                onClick={() => void runEmit(false)}
              >
                Send to matching
              </Button>
            </div>
            <div
              data-testid="notification-emit-result"
              className="min-h-6 text-sm text-muted"
              role="status"
              aria-live="polite"
            >
              {emitResult}
            </div>
          </div>
        </CardBody>
      </Card>

      {/* Section B — Operator report */}
      <Card className="min-w-0">
        <CardHeader
          title="Operator report"
          description="Cost, token, task, approval and audit highlights from real Mission Control activity — ready for operator handoff or printable export."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-testid="report-refresh-button"
                loading={reportLoading}
                onClick={() => void loadReport(days, reportProjectId)}
              >
                <RefreshCw className="h-4 w-4" aria-hidden />
                Refresh
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-testid="report-print-button"
                onClick={() => window.print()}
              >
                <Printer className="h-4 w-4" aria-hidden />
                Print / Save PDF
              </Button>
            </div>
          }
        />
        <CardBody className="space-y-6">
          <div className="flex flex-wrap items-end gap-4 rounded-xl border border-line/15 bg-raised/20 p-4">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="report-days" className="text-xs font-medium text-muted">
                Period
              </label>
              <select
                id="report-days"
                className="mc-select"
                data-testid="report-days-select"
                value={String(days)}
                onChange={(e) => setDays(Number(e.target.value) || 7)}
              >
                <option value="1">Last 24 hours</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
              </select>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-xs">
              <label htmlFor="report-project" className="text-xs font-medium text-muted">
                Project
              </label>
              <select
                id="report-project"
                className="mc-select"
                data-testid="report-project-select"
                value={reportProjectId}
                onChange={(e) => setReportProjectId(e.target.value)}
              >
                <option value="">All projects</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-testid="report-download-json"
                loading={downloadingFormat === "json"}
                onClick={() => void downloadReport("json")}
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                Download JSON
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-testid="report-download-csv"
                loading={downloadingFormat === "csv"}
                onClick={() => void downloadReport("csv")}
              >
                <Download className="h-3.5 w-3.5" aria-hidden />
                Download CSV
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                data-testid="report-download-html"
                loading={downloadingFormat === "html"}
                onClick={() => void downloadReport("html")}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden />
                Download HTML
              </Button>
            </div>
          </div>

          {downloadError && <Alert tone="error">{downloadError}</Alert>}
          {reportError && (
            <Alert tone="error" data-testid="report-error-banner">
              <AlertTriangle className="mr-2 inline h-4 w-4 align-text-bottom" aria-hidden />
              {reportError}
            </Alert>
          )}

          <div data-testid="operator-report-preview" className="min-w-0 space-y-6">
            {reportLoading && !report ? (
              <LoadingState label="Building operator report" />
            ) : report && summary ? (
              <>
                <div className="rounded-xl border border-sky-400/20 bg-sky-400/[0.04] p-4">
                  <h3 className="break-words text-base font-semibold text-ink">
                    {report.project_name} — Last {report.period_days} days
                  </h3>
                  <p className="mt-1 text-xs text-muted">
                    Generated {formatTimestamp(report.generated_at)} · Window since{" "}
                    {formatTimestamp(report.since)}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  <div className="rounded-xl border border-line/15 bg-raised/30 p-4">
                    <div className="text-xs font-medium text-muted">Cost (USD)</div>
                    <div className="mt-2 text-2xl font-semibold text-cyan-200" data-testid="report-cost-usd">
                      {formatReportCurrency(summary.cost_usd)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-line/15 bg-raised/30 p-4">
                    <div className="text-xs font-medium text-muted">Tokens (in + out)</div>
                    <div className="mt-2 text-2xl font-semibold text-ink">{formatTokenCount(totalTokens)}</div>
                    <div className="mt-1 text-xs text-faint">
                      In {formatTokenCount(summary.tokens_in)} / Out {formatTokenCount(summary.tokens_out)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-line/15 bg-raised/30 p-4">
                    <div className="text-xs font-medium text-muted">Tasks done / created</div>
                    <div className="mt-2 text-2xl font-semibold text-sky-300">
                      {summary.tasks_done} / {summary.tasks_created}
                    </div>
                    <div className="mt-1 text-xs text-faint">Open tasks: {summary.open_tasks}</div>
                  </div>
                  <div className="rounded-xl border border-line/15 bg-raised/30 p-4">
                    <div className="text-xs font-medium text-muted">Open reviews</div>
                    <div className="mt-2 text-2xl font-semibold text-ink">{summary.tasks_in_review}</div>
                  </div>
                  <div className="rounded-xl border border-line/15 bg-raised/30 p-4">
                    <div className="text-xs font-medium text-muted">Failed tasks</div>
                    <div className="mt-2 text-2xl font-semibold text-rose-300">{summary.tasks_failed}</div>
                  </div>
                  <div className="rounded-xl border border-line/15 bg-raised/30 p-4">
                    <div className="text-xs font-medium text-muted">Approvals pending</div>
                    <div className="mt-2 text-2xl font-semibold text-amber-300">
                      {summary.approvals_pending}
                    </div>
                    <div className="mt-1 text-xs text-faint">
                      Approved {summary.approvals_approved} · Rejected {summary.approvals_rejected}
                    </div>
                  </div>
                </div>

                <section className="min-w-0 space-y-2">
                  <h3 className="text-sm font-semibold text-ink">Cost by project</h3>
                  <div className="overflow-x-auto rounded-xl border border-line/15">
                    <table data-testid="report-cost-table" className="w-full min-w-[32rem] text-left text-xs">
                      <thead className="bg-raised/50 text-muted">
                        <tr>
                          <th className="px-3 py-2 font-medium">Project</th>
                          <th className="px-3 py-2 font-medium">Cost (USD)</th>
                          <th className="px-3 py-2 font-medium">Tokens</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.cost_by_project.length === 0 ? (
                          <tr>
                            <td colSpan={3} className="px-3 py-4 text-faint">
                              No model usage recorded in this period.
                            </td>
                          </tr>
                        ) : (
                          report.cost_by_project.map((row) => (
                            <tr key={row.project_id} className="border-t border-line/10">
                              <td className="break-words px-3 py-2 text-ink">{row.project_name}</td>
                              <td className="px-3 py-2 text-cyan-200">{formatReportCurrency(row.cost_usd)}</td>
                              <td className="px-3 py-2 text-muted">{formatTokenCount(row.tokens)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="min-w-0 space-y-2">
                  <h3 className="text-sm font-semibold text-ink">Completion receipts</h3>
                  <div className="overflow-x-auto rounded-xl border border-line/15">
                    <table className="w-full min-w-[42rem] text-left text-xs">
                      <thead className="bg-raised/50 text-muted">
                        <tr>
                          <th className="px-3 py-2 font-medium">Task</th>
                          <th className="px-3 py-2 font-medium">Cost</th>
                          <th className="px-3 py-2 font-medium">Tokens</th>
                          <th className="px-3 py-2 font-medium">Summary</th>
                          <th className="px-3 py-2 font-medium">Completed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.receipts.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-3 py-4 text-faint">
                              No completion receipts in this period.
                            </td>
                          </tr>
                        ) : (
                          report.receipts.map((row) => (
                            <tr key={row.receipt_id} data-testid="report-receipt-row" className="border-t border-line/10">
                              <td className="break-words px-3 py-2 font-medium text-ink">{row.task_title}</td>
                              <td className="px-3 py-2 text-cyan-200">{formatReportCurrency(row.cost_usd)}</td>
                              <td className="px-3 py-2 text-muted">
                                {formatTokenCount(row.tokens_in + row.tokens_out)}
                              </td>
                              <td className="break-words px-3 py-2 text-muted">{row.summary || "—"}</td>
                              <td className="whitespace-nowrap px-3 py-2 text-faint">
                                {formatTimestamp(row.created_at)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <section className="min-w-0 space-y-2">
                    <h3 className="text-sm font-semibold text-ink">Recent approvals</h3>
                    <div className="overflow-x-auto rounded-xl border border-line/15">
                      <table className="w-full min-w-[26rem] text-left text-xs">
                        <thead className="bg-raised/50 text-muted">
                          <tr>
                            <th className="px-3 py-2 font-medium">Title</th>
                            <th className="px-3 py-2 font-medium">Status</th>
                            <th className="px-3 py-2 font-medium">Requested</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.approvals.length === 0 ? (
                            <tr>
                              <td colSpan={3} className="px-3 py-4 text-faint">
                                No approvals in this period.
                              </td>
                            </tr>
                          ) : (
                            report.approvals.map((row) => (
                              <tr key={row.id} className="border-t border-line/10">
                                <td className="break-words px-3 py-2 text-ink">{row.title}</td>
                                <td className="px-3 py-2">
                                  <Badge tone={row.status === "approved" ? "sky" : row.status === "rejected" ? "rose" : "amber"}>
                                    {row.status}
                                  </Badge>
                                </td>
                                <td className="whitespace-nowrap px-3 py-2 text-faint">
                                  {formatTimestamp(row.created_at)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section className="min-w-0 space-y-2">
                    <h3 className="text-sm font-semibold text-ink">Audit highlights</h3>
                    <div
                      data-testid="report-audit-list"
                      className="rounded-xl border border-line/15 bg-surface/40 p-3"
                    >
                      {report.audit_highlights.length === 0 ? (
                        <p className="px-1 py-2 text-xs text-faint">
                          No security, policy or budget highlights in this period.
                        </p>
                      ) : (
                        <ul className="space-y-2.5">
                          {report.audit_highlights.map((item, index) => (
                            <li key={`${item.action}-${item.created_at}-${index}`} className="min-w-0 text-xs">
                              <div className="flex flex-wrap items-center gap-2">
                                <code className="break-words text-sky-200">{item.action}</code>
                                <span className="text-faint">{formatTimestamp(item.created_at)}</span>
                              </div>
                              <p className="mt-0.5 break-words text-muted">{item.summary || "—"}</p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </section>
                </div>

                <p className="text-xs text-faint">
                  Generated by Open Source Mission Control — no auto-merges or secret values included. Agents in
                  scope: {summary.agents_online} online of {summary.agents_total} total.
                </p>
              </>
            ) : (
              <EmptyState
                title="Report unavailable"
                description="Refresh the report to load operator handoff metrics."
              />
            )}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
