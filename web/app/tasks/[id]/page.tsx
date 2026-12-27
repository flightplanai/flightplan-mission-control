"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  FileBox,
  MessageSquare,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import { api, ApiError, apiFetch, unwrapList } from "@/lib/api";
import { foldServerMessage, mergeMessages, type McStreamEvent } from "@/lib/chatStream";
import { cx, errorMessage, formatAbsolute, formatRelative, shortId } from "@/lib/format";
import { mergeRunEvents, runEventFromStreamPayload, runEventsApi, type RunEvent } from "@/lib/runEvents";
import { canDeleteTask } from "@/lib/taskLifecycle";
import { TASK_STATUSES, type Agent, type Approval, type ListResponse, type Message, type Task } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  InlineCode,
  Input,
  LiveRegion,
  LoadingState,
  MetaItem,
  PageHeader,
  Select,
  StatusBadge,
  Textarea,
} from "@/components/ui";
import { RunEventTimeline } from "@/components/runlive/RunEventTimeline";
import { StreamStateBadge } from "@/components/runlive/StreamStateBadge";
import { useRunLiveStream } from "@/components/runlive/useRunLiveStream";

const POLL_INTERVAL_MS = 6_000;

function isMessagePayload(value: unknown): value is Message {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    typeof obj.body === "string" &&
    typeof obj.sender_type === "string" &&
    typeof obj.created_at === "string"
  );
}

function TaskNotFoundCard({ id }: { id: string }) {
  return (
    <Card className="mx-auto max-w-xl" data-testid="task-not-found">
      <CardBody className="py-8">
        <EmptyState
          title="Task not found"
          description={
            id
              ? `No task exists with ID “${shortId(id, 36)}” or you do not have access to it. The link may be stale or mistyped.`
              : "The task link is missing a task ID or is invalid."
          }
          action={
            <Link href="/board" className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line/20 bg-raised/60 px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent">
                <ArrowLeft className="h-4 w-4" aria-hidden />
                Back to board
              </Link>
          }
        />
      </CardBody>
    </Card>
  );
}

function TaskDetailInner() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const rawParam = params?.id;
  const taskId = typeof rawParam === "string" ? rawParam.trim() : "";
  const invalidId = !taskId || taskId.length > 128;

  const [task, setTask] = useState<Task | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [runEvents, setRunEvents] = useState<RunEvent[]>([]);
  const [eventFilter, setEventFilter] = useState("all");

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [form, setForm] = useState({
    title: "",
    description: "",
    result: "",
    assignee_agent_id: "",
  });
  const [titleError, setTitleError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusSaving, setStatusSaving] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [comment, setComment] = useState("");
  const [commentSending, setCommentSending] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const dirtyRef = useRef(false);

  const syncForm = useCallback((loaded: Task) => {
    setForm({
      title: loaded.title ?? "",
      description: loaded.description ?? "",
      result: loaded.result ?? "",
      assignee_agent_id: loaded.assignee_agent_id ?? "",
    });
    dirtyRef.current = false;
  }, []);

  const refreshQuietly = useCallback(async () => {
    if (!taskId || invalidId) return;
    try {
      const [taskData, msgResult, approvalData, eventsResult] = await Promise.all([
        api.tasks.get(taskId),
        api.tasks.messages.list(taskId),
        apiFetch<ListResponse<Approval>>("/api/mc/approvals?limit=200"),
        runEventsApi.listForTask(taskId, { limit: 200 }),
      ]);
      setTask(taskData);
      setMessages(mergeMessages([], msgResult.items));
      setApprovals(unwrapList<Approval>(approvalData).items.filter((a) => a.task_id === taskId));
      setRunEvents((prev) => mergeRunEvents(prev, eventsResult.items));
      if (!dirtyRef.current) syncForm(taskData);
      setNotFound(false);
    } catch {
      // Background polls never clobber a healthy view with transient errors.
    }
  }, [taskId, invalidId, syncForm]);

  const loadInitial = useCallback(async () => {
    if (invalidId) {
      setLoading(false);
      setNotFound(true);
      return;
    }
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const taskData = await api.tasks.get(taskId);
      setTask(taskData);
      syncForm(taskData);

      const [agentsRes, msgRes, approvalsData, eventsRes] = await Promise.allSettled([
        api.agents.list(),
        api.tasks.messages.list(taskId),
        apiFetch<ListResponse<Approval>>("/api/mc/approvals?limit=200"),
        runEventsApi.listForTask(taskId, { limit: 200 }),
      ]);

      if (agentsRes.status === "fulfilled") setAgents(agentsRes.value.items);
      if (msgRes.status === "fulfilled") setMessages(mergeMessages([], msgRes.value.items));
      if (approvalsData.status === "fulfilled") {
        setApprovals(
          unwrapList<Approval>(approvalsData.value).items.filter((a) => a.task_id === taskId),
        );
      }
      if (eventsRes.status === "fulfilled") {
        setRunEvents(mergeRunEvents([], eventsRes.value.items));
      }
      if (eventsRes.status === "rejected" && msgRes.status === "rejected") {
        setError(errorMessage(eventsRes.reason, "Could not load task activity."));
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
        setTask(null);
      } else {
        setError(errorMessage(err, "Could not load task."));
        setTask(null);
      }
    } finally {
      setLoading(false);
    }
  }, [taskId, invalidId, syncForm]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const onStreamEvent = useCallback(
    (streamEvent: McStreamEvent) => {
      if (streamEvent.type === "run_event.created") {
        const event = runEventFromStreamPayload(streamEvent.data);
        if (event && event.task_id === taskId) {
          setRunEvents((prev) => mergeRunEvents(prev, [event]));
        }
      } else if (streamEvent.type === "message.created") {
        const message = streamEvent.data;
        if (isMessagePayload(message) && message.task_id === taskId) {
          setMessages((prev) => foldServerMessage(prev, message));
        }
      } else if (streamEvent.type === "task.updated") {
        const data = streamEvent.data as { id?: unknown } | null;
        if (data && typeof data === "object" && data.id === taskId) {
          void refreshQuietly();
        }
      }
    },
    [taskId, refreshQuietly],
  );

  const streamState = useRunLiveStream({
    onEvent: onStreamEvent,
    enabled: Boolean(taskId) && !invalidId && !notFound,
  });

  // 6s polling fallback for run events, comments and task state.
  useEffect(() => {
    if (invalidId || notFound) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshQuietly();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [invalidId, notFound, refreshQuietly]);

  const changeStatus = async (nextStatus: string) => {
    if (!task || task.status === nextStatus || statusSaving) return;
    setStatusSaving(nextStatus);
    setFormError(null);
    try {
      const updated = await api.tasks.update(task.id, { status: nextStatus });
      setTask(updated);
      setNotice(`Task status changed to ${nextStatus.replace(/_/g, " ")}.`);
    } catch (err) {
      setFormError(errorMessage(err, "Could not update task status."));
    } finally {
      setStatusSaving(null);
    }
  };

  const submitForm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!task || saving) return;
    if (!form.title.trim()) {
      setTitleError("Title must not be empty.");
      return;
    }
    setTitleError(null);
    setSaving(true);
    setFormError(null);
    try {
      const updated = await api.tasks.update(task.id, {
        title: form.title.trim(),
        description: form.description,
        result: form.result.trim() ? form.result : null,
        assignee_agent_id: form.assignee_agent_id || null,
      });
      setTask(updated);
      syncForm(updated);
      setNotice("Task details saved.");
    } catch (err) {
      setFormError(errorMessage(err, "Could not save task changes."));
    } finally {
      setSaving(false);
    }
  };

  const submitComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!task || commentSending) return;
    const body = comment.trim();
    if (!body) {
      setCommentError("Enter a comment before sending.");
      return;
    }
    setCommentSending(true);
    setCommentError(null);
    try {
      const created = await api.tasks.messages.create(task.id, body);
      setMessages((prev) => foldServerMessage(prev, created));
      setComment("");
      setNotice("Comment posted.");
    } catch (err) {
      setCommentError(errorMessage(err, "Could not post comment."));
    } finally {
      setCommentSending(false);
    }
  };

  const confirmDelete = async () => {
    if (!task || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.tasks.remove(task.id);
      setDeleteOpen(false);
      router.push("/board");
    } catch (err) {
      setDeleteError(errorMessage(err, "Could not delete task."));
      setDeleting(false);
    }
  };

  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const visibleRunEvents = useMemo(
    () =>
      eventFilter === "all"
        ? runEvents
        : runEvents.filter((event) => event.event_type === eventFilter),
    [runEvents, eventFilter],
  );

  const totals = useMemo(() => {
    let tokensIn = 0;
    let tokensOut = 0;
    let cost = 0;
    for (const event of runEvents) {
      tokensIn += event.tokens_in;
      tokensOut += event.tokens_out;
      cost += event.cost_usd;
    }
    return { tokensIn, tokensOut, cost };
  }, [runEvents]);

  if (invalidId || notFound) return <TaskNotFoundCard id={taskId} />;
  if (loading) return <LoadingState label="Loading task" />;
  if (!task) {
    return (
      <ErrorState
        message={error ?? "Task could not be loaded."}
        onRetry={() => void loadInitial()}
      />
    );
  }

  const assignee = task.assignee_agent_id ? agentById.get(task.assignee_agent_id) : undefined;

  return (
    <div data-testid="task-detail-page">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/board"
          className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to board
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <StreamStateBadge state={streamState} />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void refreshQuietly()}
            aria-label="Refresh task"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Refresh
          </Button>
        </div>
      </div>

      <PageHeader
        eyebrow={`Task · ${shortId(task.id, 8)}`}
        title={task.title}
        description={`Created ${formatRelative(task.created_at)} · Last updated ${formatRelative(task.updated_at)}`}
        actions={
          <Link href={`/artifacts?task_id=${task.id}`} className="inline-flex items-center justify-center gap-1.5 rounded-md border border-line/20 bg-raised/60 px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent/40 hover:text-accent">
              <FileBox className="h-4 w-4" aria-hidden />
              Deliverables
            </Link>
        }
      />

      <LiveRegion message={notice} />

      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}

      {/* Status transitions */}
      <Card className="mb-6">
        <CardHeader
          title="Status & workflow"
          description="Transition this task through the board lifecycle. Changes are pushed live to the board."
          action={<StatusBadge status={task.status} />}
        />
        <CardBody className="space-y-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Change task status">
            {TASK_STATUSES.map((status) => (
              <Button
                key={status}
                size="sm"
                variant={task.status === status ? "primary" : "secondary"}
                disabled={task.status === status || statusSaving !== null}
                loading={statusSaving === status}
                onClick={() => void changeStatus(status)}
                data-testid={`task-status-${status}`}
              >
                {status.replace(/_/g, " ")}
              </Button>
            ))}
          </div>
          <dl className="grid grid-cols-2 gap-4 border-t border-line/10 pt-4 sm:grid-cols-4">
            <MetaItem label="Task ID">
              <InlineCode>{task.id}</InlineCode>
            </MetaItem>
            <MetaItem label="Project">
              <Link
                href={`/projects/${task.project_id}`}
                className="text-accent hover:underline"
                title={task.project_id}
              >
                {shortId(task.project_id, 8)}
              </Link>
            </MetaItem>
            <MetaItem label="Assignee">
              {task.assignee_agent_id ? (
                <Link
                  href={`/sessions/${task.assignee_agent_id}`}
                  className="text-accent hover:underline"
                >
                  {assignee?.name ?? shortId(task.assignee_agent_id, 8)}
                </Link>
              ) : (
                <span className="text-muted">Unassigned</span>
              )}
            </MetaItem>
            <MetaItem label="Run consumption">
              <span className="font-mono text-xs">
                {totals.tokensIn} in / {totals.tokensOut} out · ${totals.cost.toFixed(4)}
              </span>
            </MetaItem>
          </dl>
        </CardBody>
      </Card>

      {formError && (
        <Alert tone="error" className="mb-4">
          {formError}
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Edit form + approvals */}
        <div className="space-y-6 lg:col-span-1">
          <Card>
            <CardHeader title="Task details" description="Edit title, brief, result and assignee." />
            <CardBody>
              <form onSubmit={(e) => void submitForm(e)} className="space-y-4">
                <Field label="Title" htmlFor="task-edit-title" required error={titleError}>
                  <Input
                    id="task-edit-title"
                    value={form.title}
                    invalid={Boolean(titleError)}
                    maxLength={300}
                    onChange={(e) => {
                      dirtyRef.current = true;
                      setForm((prev) => ({ ...prev, title: e.target.value }));
                    }}
                  />
                </Field>
                <Field label="Description" htmlFor="task-edit-description">
                  <Textarea
                    id="task-edit-description"
                    rows={4}
                    value={form.description}
                    onChange={(e) => {
                      dirtyRef.current = true;
                      setForm((prev) => ({ ...prev, description: e.target.value }));
                    }}
                  />
                </Field>
                <Field label="Result" htmlFor="task-edit-result" optional>
                  <Textarea
                    id="task-edit-result"
                    rows={4}
                    value={form.result}
                    placeholder="Outcome summary recorded when work completes"
                    onChange={(e) => {
                      dirtyRef.current = true;
                      setForm((prev) => ({ ...prev, result: e.target.value }));
                    }}
                  />
                </Field>
                <Field label="Assignee agent" htmlFor="task-edit-assignee">
                  <Select
                    id="task-edit-assignee"
                    value={form.assignee_agent_id}
                    onChange={(e) => {
                      dirtyRef.current = true;
                      setForm((prev) => ({ ...prev, assignee_agent_id: e.target.value }));
                    }}
                  >
                    <option value="">Unassigned</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name}
                      </option>
                    ))}
                    {task.assignee_agent_id &&
                      !agents.some((a) => a.id === task.assignee_agent_id) && (
                        <option value={task.assignee_agent_id}>
                          {task.assignee_agent_id.slice(0, 8)}
                        </option>
                      )}
                  </Select>
                </Field>
                <div className="flex items-center justify-between gap-2">
                  <Button type="submit" loading={saving}>
                    Save changes
                  </Button>
                  {(form.title !== task.title ||
                    form.description !== (task.description ?? "") ||
                    form.result !== (task.result ?? "") ||
                    form.assignee_agent_id !== (task.assignee_agent_id ?? "")) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => syncForm(task)}
                      disabled={saving}
                    >
                      Discard edits
                    </Button>
                  )}
                </div>
              </form>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Linked approvals"
              description="Approval requests linked to this task."
            />
            <CardBody>
              {approvals.length === 0 ? (
                <p className="text-sm text-muted">No approvals linked to this task.</p>
              ) : (
                <ul className="space-y-3">
                  {approvals.map((approval) => (
                    <li
                      key={approval.id}
                      className="rounded-lg border border-line/15 bg-bg/40 px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Link
                          href="/approvals"
                          className="truncate text-sm font-medium text-ink hover:text-accent"
                        >
                          {approval.title}
                        </Link>
                        <StatusBadge status={approval.status} />
                      </div>
                      {approval.description && (
                        <p className="mt-1 line-clamp-2 text-xs text-muted">
                          {approval.description}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>

          {canDeleteTask(task.status) && (
            <Card className="border-rose-400/20">
              <CardHeader title="Danger zone" description="Terminal tasks can be permanently deleted." />
              <CardBody>
                {deleteError && (
                  <Alert tone="error" className="mb-3">
                    {deleteError}
                  </Alert>
                )}
                <Button variant="danger" onClick={() => setDeleteOpen(true)} data-testid="task-delete-button">
                  <Trash2 className="h-4 w-4" aria-hidden />
                  Delete task
                </Button>
              </CardBody>
            </Card>
          )}
        </div>

        {/* Run-event timeline + comments */}
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader
              title="Run event timeline"
              description={`${runEvents.length} event${runEvents.length === 1 ? "" : "s"} · newest first · updates live over SSE`}
              action={
                <Badge tone="accent">{runEvents.length}</Badge>
              }
            />
            <CardBody className="space-y-4">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter run events">
                {["all", "progress", "status", "output", "usage", "error", "started", "completed"].map(
                  (value) => (
                    <button
                      key={value}
                      type="button"
                      role="tab"
                      aria-selected={eventFilter === value}
                      onClick={() => setEventFilter(value)}
                      className={cx(
                        "rounded-full border px-3 py-1 text-xs font-medium capitalize transition-colors",
                        eventFilter === value
                          ? "border-accent/30 bg-accent/10 text-accent"
                          : "border-line/15 bg-raised/40 text-muted hover:text-ink",
                      )}
                    >
                      {value}
                    </button>
                  ),
                )}
              </div>
              <RunEventTimeline
                events={visibleRunEvents}
                emptyLabel={
                  eventFilter === "all"
                    ? "No run events recorded yet. Agent runtimes publish progress, output and usage here."
                    : `No “${eventFilter}” events recorded on this task yet.`
                }
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Comments & messages"
              description="Conversation attached to this task via the task messages thread."
              action={
                <Badge tone="neutral">
                  <MessageSquare className="mr-1 h-3 w-3" aria-hidden />
                  {messages.length}
                </Badge>
              }
            />
            <CardBody className="space-y-4">
              {messages.length === 0 ? (
                <p className="text-sm text-muted">No comments yet. Start the discussion below.</p>
              ) : (
                <ul className="space-y-3" aria-label="Task comments">
                  {messages.map((message) => {
                    const isAgent = message.sender_type === "agent";
                    const senderName =
                      isAgent && message.sender_id
                        ? agentById.get(message.sender_id)?.name ?? `Agent ${shortId(message.sender_id)}`
                        : isAgent
                          ? assignee?.name ?? "Agent"
                          : "Operator";
                    return (
                      <li
                        key={message.id}
                        className={cx(
                          "rounded-xl border px-4 py-3",
                          isAgent
                            ? "border-line/15 bg-bg/50"
                            : "border-accent/20 bg-accent/[0.05]",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-medium text-muted">
                            {isAgent ? (
                              <Bot className="h-3.5 w-3.5 text-accent" aria-hidden />
                            ) : (
                              <MessageSquare className="h-3.5 w-3.5 text-violet-300" aria-hidden />
                            )}
                            {senderName}
                          </span>
                          <time className="text-faint" dateTime={message.created_at} title={formatAbsolute(message.created_at)}>
                            {formatRelative(message.created_at)}
                          </time>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">
                          {message.body}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}

              {commentError && <Alert tone="error">{commentError}</Alert>}

              <form onSubmit={(e) => void submitComment(e)} className="space-y-2.5">
                <Field label="Add comment" htmlFor="task-comment-body">
                  <Textarea
                    id="task-comment-body"
                    rows={3}
                    value={comment}
                    placeholder="Leave instructions or context for the assigned agent…"
                    maxLength={4000}
                    onChange={(e) => setComment(e.target.value)}
                  />
                </Field>
                <div className="flex justify-end">
                  <Button type="submit" loading={commentSending} disabled={!comment.trim()}>
                    <Send className="h-3.5 w-3.5" aria-hidden />
                    Post comment
                  </Button>
                </div>
              </form>
            </CardBody>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        title="Delete this task?"
        description={`“${task.title}” and its task messages will be permanently removed. Linked approvals are unlinked.`}
        confirmLabel="Delete task"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleting) setDeleteOpen(false);
        }}
        testId="task-delete-dialog"
      />
    </div>
  );
}

export default function TaskDetailPage() {
  return (
    <Suspense fallback={<LoadingState label="Loading task" />}>
      <TaskDetailInner />
    </Suspense>
  );
}
