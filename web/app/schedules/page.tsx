"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, ExternalLink, Pencil, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import {
  CRON_PRESETS,
  describeSchedule,
  formatIsoLocal,
  type Schedule,
  type SchedulePriority,
  type ScheduleRunResponse,
} from "@/lib/schedules";
import type { Agent, Project } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";

type TimingMode = "cron" | "interval";

interface FormState {
  name: string;
  project_id: string;
  prompt: string;
  timingMode: TimingMode;
  cron_expr: string;
  interval_minutes: string;
  timezone: string;
  priority: SchedulePriority;
  assignee_agent_id: string;
  enabled: boolean;
}

function normalizeList<T>(value: { items?: T[] } | T[] | null | undefined): T[] {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.items)) return value.items;
  return [];
}

function emptyForm(projectId = ""): FormState {
  return {
    name: "",
    project_id: projectId,
    prompt: "",
    timingMode: "cron",
    cron_expr: "0 9 * * *",
    interval_minutes: "60",
    timezone: "UTC",
    priority: "normal",
    assignee_agent_id: "",
    enabled: true,
  };
}

export default function SchedulesPage() {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [previewRuns, setPreviewRuns] = useState<string[]>([]);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [createdTasks, setCreatedTasks] = useState<Record<string, { id: string; title: string }>>({});
  const [deleting, setDeleting] = useState<Schedule | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [scheduleData, projectData, agentData] = await Promise.all([
        apiFetch<{ items?: Schedule[] } | Schedule[]>("/api/mc/schedules"),
        apiFetch<{ items?: Project[] } | Project[]>("/api/mc/projects"),
        apiFetch<{ items?: Agent[] } | Agent[]>("/api/mc/agents"),
      ]);
      setSchedules(normalizeList(scheduleData));
      setProjects(normalizeList(projectData));
      setAgents(normalizeList(agentData));
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load schedules."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const projectNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) map.set(p.id, p.name);
    return map;
  }, [projects]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm(projects[0]?.id ?? ""));
    setFormError(null);
    setPreviewError(null);
    setPreviewRuns([]);
    setModalOpen(true);
  };

  const openEdit = (schedule: Schedule) => {
    setEditing(schedule);
    setForm({
      name: schedule.name,
      project_id: schedule.project_id,
      prompt: schedule.prompt ?? "",
      timingMode: schedule.interval_minutes != null && !schedule.cron_expr ? "interval" : "cron",
      cron_expr: schedule.cron_expr || "0 9 * * *",
      interval_minutes: String(schedule.interval_minutes ?? 60),
      timezone: schedule.timezone || "UTC",
      priority: (schedule.priority as SchedulePriority) || "normal",
      assignee_agent_id: schedule.assignee_agent_id || "",
      enabled: Boolean(schedule.enabled),
    });
    setFormError(null);
    setPreviewError(null);
    setPreviewRuns([]);
    setModalOpen(true);
  };

  const timingPayload = () => ({
    cron_expr: form.timingMode === "cron" ? form.cron_expr.trim() || null : null,
    interval_minutes: form.timingMode === "interval" ? Number(form.interval_minutes) : null,
    timezone: form.timezone.trim() || "UTC",
  });

  const runPreview = async () => {
    setPreviewBusy(true);
    setPreviewError(null);
    try {
      const res = await apiFetch<{ runs: string[] }>("/api/mc/schedules/preview", {
        method: "POST",
        body: { ...timingPayload(), count: 5 },
      });
      setPreviewRuns(Array.isArray(res.runs) ? res.runs : []);
    } catch (err) {
      setPreviewRuns([]);
      setPreviewError(errorMessage(err, "Could not preview schedule runs."));
    } finally {
      setPreviewBusy(false);
    }
  };

  const saveSchedule = async () => {
    if (!form.name.trim()) {
      setFormError("Schedule name is required.");
      return;
    }
    if (!form.project_id) {
      setFormError("Select a project for this schedule.");
      return;
    }
    setSaving(true);
    setFormError(null);
    const payload = {
      name: form.name.trim(),
      project_id: form.project_id,
      prompt: form.prompt,
      ...timingPayload(),
      priority: form.priority,
      assignee_agent_id: form.assignee_agent_id || null,
      enabled: form.enabled,
    };
    try {
      if (editing) {
        await apiFetch<Schedule>(`/api/mc/schedules/${encodeURIComponent(editing.id)}`, {
          method: "PATCH",
          body: payload,
        });
        setNotice(`Updated schedule “${form.name.trim()}”.`);
      } else {
        await apiFetch<Schedule>("/api/mc/schedules", { method: "POST", body: payload });
        setNotice(`Created schedule “${form.name.trim()}”.`);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(errorMessage(err, "Could not save schedule."));
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (schedule: Schedule) => {
    setRowBusyId(schedule.id);
    setError(null);
    try {
      const updated = await apiFetch<Schedule>(
        `/api/mc/schedules/${encodeURIComponent(schedule.id)}`,
        { method: "PATCH", body: { enabled: !schedule.enabled } },
      );
      setSchedules((prev) => prev.map((s) => (s.id === schedule.id ? updated : s)));
    } catch (err) {
      setError(errorMessage(err, "Could not update schedule."));
    } finally {
      setRowBusyId(null);
    }
  };

  const runNow = async (schedule: Schedule) => {
    setRowBusyId(schedule.id);
    setError(null);
    try {
      const res = await apiFetch<ScheduleRunResponse>(
        `/api/mc/schedules/${encodeURIComponent(schedule.id)}/run-now`,
        { method: "POST" },
      );
      setCreatedTasks((prev) => ({
        ...prev,
        [schedule.id]: { id: res.task.id, title: res.task.title },
      }));
      if (res.schedule) {
        setSchedules((prev) => prev.map((s) => (s.id === schedule.id ? res.schedule : s)));
      }
      setNotice(`Queued task “${res.task.title}”.`);
    } catch (err) {
      setError(errorMessage(err, "Could not run schedule now."));
    } finally {
      setRowBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await apiFetch<void>(`/api/mc/schedules/${encodeURIComponent(deleting.id)}`, {
        method: "DELETE",
      });
      setNotice(`Deleted schedule “${deleting.name}”.`);
      setDeleting(null);
      await load();
    } catch (err) {
      setError(errorMessage(err, "Could not delete schedule."));
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const formAgents = agents.filter(
    (agent) => !form.project_id || (agent.project_ids ?? []).includes(form.project_id),
  );

  return (
    <div data-testid="schedules-page" className="space-y-6">
      <PageHeader
        eyebrow="Automation"
        title="Schedules"
        description="Run recurring agent tasks on cron expressions or minute intervals, with timezone-aware previews."
        actions={
          <>
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </Button>
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden />
              New schedule
            </Button>
          </>
        }
      />

      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}

      {loading ? (
        <LoadingState label="Loading schedules" />
      ) : schedules.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-5 w-5" aria-hidden />}
          title="No schedules yet"
          description="Create a schedule to materialize recurring tasks automatically or trigger them on demand."
          action={
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden />
              New schedule
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {schedules.map((schedule) => {
            const created = createdTasks[schedule.id];
            const busy = rowBusyId === schedule.id;
            return (
              <Card key={schedule.id} data-testid={`schedule-card-${schedule.id}`}>
                <CardHeader
                  title={
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{schedule.name}</span>
                      <Badge tone={schedule.enabled ? "accent" : "neutral"} dot>
                        {schedule.enabled ? "Enabled" : "Disabled"}
                      </Badge>
                      <Badge tone="sky">{schedule.priority}</Badge>
                    </div>
                  }
                  description={`${projectNames.get(schedule.project_id) ?? schedule.project_id} · ${schedule.timezone}`}
                  action={
                    <div className="flex items-center gap-1.5">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(schedule)} aria-label={`Edit ${schedule.name}`}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                        Edit
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setDeleting(schedule)} aria-label={`Delete ${schedule.name}`}>
                        <Trash2 className="h-3.5 w-3.5 text-rose-300" aria-hidden />
                        Delete
                      </Button>
                    </div>
                  }
                />
                <CardBody className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <p className="mc-label">Frequency</p>
                      <p className="mt-1 text-sm font-medium text-ink">{describeSchedule(schedule)}</p>
                      {schedule.cron_expr && (
                        <p className="mt-0.5 font-mono text-xs text-faint">{schedule.cron_expr}</p>
                      )}
                    </div>
                    <div>
                      <p className="mc-label">Next run</p>
                      <p className="mt-1 text-sm text-ink">
                        {schedule.enabled ? formatIsoLocal(schedule.next_run_at) : "Paused"}
                      </p>
                      {schedule.last_run_at && (
                        <p className="mt-0.5 text-xs text-faint">Last run: {formatIsoLocal(schedule.last_run_at)}</p>
                      )}
                    </div>
                  </div>

                  {schedule.prompt && (
                    <p className="line-clamp-3 whitespace-pre-wrap rounded-lg border border-line/10 bg-bg/40 p-3 text-xs leading-relaxed text-muted">
                      {schedule.prompt}
                    </p>
                  )}

                  {created && (
                    <Alert tone="success" className="flex flex-wrap items-center justify-between gap-2">
                      <span className="truncate text-xs">Task created: {created.title}</span>
                      <Link
                        href={`/tasks/${created.id}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                      >
                        Open created task
                        <ExternalLink className="h-3 w-3" aria-hidden />
                      </Link>
                    </Alert>
                  )}

                  <div className="flex flex-wrap items-center gap-2 border-t border-line/10 pt-3">
                    <Button
                      size="sm"
                      onClick={() => void runNow(schedule)}
                      loading={busy}
                      disabled={rowBusyId !== null && !busy}
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden />
                      Run now
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void toggleEnabled(schedule)}
                      disabled={busy}
                    >
                      {schedule.enabled ? "Disable" : "Enable"}
                    </Button>
                    {created && (
                      <Link href={`/tasks/${created.id}`} className="ml-auto text-xs text-accent hover:underline">
                        View latest task
                      </Link>
                    )}
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
        title={editing ? "Edit schedule" : "New schedule"}
        description="Choose a cron expression or fixed minute interval. Preview computes the next 5 runs on the server."
        size="lg"
        busy={saving}
        testId="schedule-form-modal"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void saveSchedule()} loading={saving}>
              {editing ? "Save changes" : "Create schedule"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {formError && <Alert tone="error">{formError}</Alert>}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="schedule-name" required>
              <Input
                id="schedule-name"
                value={form.name}
                maxLength={200}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Daily engineering digest"
              />
            </Field>
            <Field label="Project" htmlFor="schedule-project" required>
              <Select
                id="schedule-project"
                value={form.project_id}
                onChange={(e) =>
                  setForm((f) => ({ ...f, project_id: e.target.value, assignee_agent_id: "" }))
                }
                disabled={Boolean(editing)}
              >
                <option value="">Select a project…</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Task prompt" htmlFor="schedule-prompt" hint="Instruction placed on each materialized task.">
            <Textarea
              id="schedule-prompt"
              rows={3}
              value={form.prompt}
              onChange={(e) => setForm((f) => ({ ...f, prompt: e.target.value }))}
              placeholder="Summarize open pull requests and blockers for the team."
            />
          </Field>

          <div className="space-y-3 rounded-xl border border-line/15 bg-bg/30 p-4">
            <p className="text-xs font-medium text-muted">Schedule timing</p>
            <div className="flex flex-wrap gap-4 text-sm text-ink">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="timing-mode"
                  checked={form.timingMode === "cron"}
                  onChange={() => setForm((f) => ({ ...f, timingMode: "cron" }))}
                />
                Cron expression
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="timing-mode"
                  checked={form.timingMode === "interval"}
                  onChange={() => setForm((f) => ({ ...f, timingMode: "interval" }))}
                />
                Interval (minutes)
              </label>
            </div>

            {form.timingMode === "cron" ? (
              <>
                <div className="flex flex-wrap gap-2">
                  {CRON_PRESETS.map((preset) => (
                    <Button
                      key={preset.id}
                      type="button"
                      size="sm"
                      variant={form.cron_expr === preset.cron_expr ? "subtle" : "secondary"}
                      onClick={() => setForm((f) => ({ ...f, cron_expr: preset.cron_expr }))}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Cron expression" htmlFor="schedule-cron" hint="minute hour day month weekday">
                    <Input
                      id="schedule-cron"
                      className="font-mono"
                      value={form.cron_expr}
                      onChange={(e) => setForm((f) => ({ ...f, cron_expr: e.target.value }))}
                      placeholder="0 9 * * 1-5"
                    />
                  </Field>
                  <Field label="Timezone" htmlFor="schedule-timezone" hint="IANA timezone, e.g. UTC or America/New_York">
                    <Input
                      id="schedule-timezone"
                      value={form.timezone}
                      onChange={(e) => setForm((f) => ({ ...f, timezone: e.target.value }))}
                      placeholder="UTC"
                    />
                  </Field>
                </div>
              </>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Interval (minutes)" htmlFor="schedule-interval" hint="1 to 10080 minutes">
                  <Input
                    id="schedule-interval"
                    type="number"
                    min={1}
                    max={10080}
                    value={form.interval_minutes}
                    onChange={(e) => setForm((f) => ({ ...f, interval_minutes: e.target.value }))}
                  />
                </Field>
                <Field label="Timezone" htmlFor="schedule-interval-timezone">
                  <Input
                    id="schedule-interval-timezone"
                    value={form.timezone}
                    onChange={(e) => setForm((f) => ({ ...f, timezone: e.target.value }))}
                  />
                </Field>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="secondary" size="sm" onClick={() => void runPreview()} loading={previewBusy}>
                Live preview
              </Button>
              {previewError && <span className="text-xs text-rose-300">{previewError}</span>}
            </div>
            {previewRuns.length > 0 && (
              <div className="rounded-lg border border-line/10 bg-bg/50 p-3" data-testid="schedule-preview-results">
                <p className="mb-2 text-xs font-medium text-muted">Next {previewRuns.length} runs (UTC ISO)</p>
                <ol className="space-y-1 font-mono text-xs text-ink">
                  {previewRuns.map((iso) => (
                    <li key={iso} className="flex flex-wrap justify-between gap-2">
                      <span>{iso}</span>
                      <span className="text-faint">{formatIsoLocal(iso)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Priority" htmlFor="schedule-priority">
              <Select
                id="schedule-priority"
                value={form.priority}
                onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as SchedulePriority }))}
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </Select>
            </Field>
            <Field label="Assignee agent" htmlFor="schedule-assignee" optional>
              <Select
                id="schedule-assignee"
                value={form.assignee_agent_id}
                onChange={(e) => setForm((f) => ({ ...f, assignee_agent_id: e.target.value }))}
              >
                <option value="">Unassigned</option>
                {formAgents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Checkbox
            label="Enabled"
            description="Due schedules automatically materialize queued tasks when enabled."
            checked={form.enabled}
            onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title="Delete schedule"
        description={deleting ? `Delete “${deleting.name}”? Already-created tasks are kept.` : undefined}
        confirmLabel="Delete schedule"
        loading={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleteBusy) setDeleting(null);
        }}
      />
    </div>
  );
}
