"use client";

import { useEffect, useId, useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import type { Approval, Project, Task } from "@/lib/types";
import { Alert, Button, Field, Input, Modal, Select, Textarea } from "@/components/ui";

export function ApprovalModal({
  open,
  onClose,
  onSaved,
  projects,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (approval: Approval) => void | Promise<void>;
  projects: Project[];
}) {
  const prefix = useId().replace(/:/g, "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [projectId, setProjectId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setDescription("");
    setProjectId("");
    setTaskId("");
    setTasks([]);
    setError(null);
    setBusy(false);
  }, [open]);

  useEffect(() => {
    if (!open || !projectId) {
      setTasks([]);
      setTaskId("");
      return;
    }
    let cancelled = false;
    setTasksLoading(true);
    api.tasks
      .list({ project_id: projectId })
      .then((result) => {
        if (!cancelled) setTasks(result.items);
      })
      .catch(() => {
        if (!cancelled) setTasks([]);
      })
      .finally(() => {
        if (!cancelled) setTasksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError("A title is required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api.approvals.create({
        title: trimmed,
        description: description.trim() || undefined,
        project_id: projectId || undefined,
        task_id: taskId || undefined,
      });
      await onSaved(created);
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Could not create the approval request."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => (busy ? undefined : onClose())}
      title="Request approval"
      description="Ask a human to approve or reject a decision. Requests can be linked to a project and task."
      busy={busy}
      testId="approval-modal"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={`${prefix}-approval-form`} loading={busy} data-testid="approval-submit">
            Submit request
          </Button>
        </>
      }
    >
      <form id={`${prefix}-approval-form`} onSubmit={submit} className="space-y-4" data-testid="approval-form">
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Title" htmlFor={`${prefix}-title`} required>
          <Input
            id={`${prefix}-title`}
            data-testid="approval-title-input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Approve production deploy"
            maxLength={160}
            required
            autoFocus
          />
        </Field>
        <Field label="Description" htmlFor={`${prefix}-description`} optional hint="Context the approver needs to make a decision.">
          <Textarea
            id={`${prefix}-description`}
            data-testid="approval-description-input"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What exactly is being approved, and what happens next?"
            maxLength={4000}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Project" htmlFor={`${prefix}-project`} optional>
            <Select
              id={`${prefix}-project`}
              data-testid="approval-project-select"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              <option value="">No project</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Task" htmlFor={`${prefix}-task`} optional hint={projectId ? undefined : "Choose a project first."}>
            <Select
              id={`${prefix}-task`}
              data-testid="approval-task-select"
              value={taskId}
              onChange={(event) => setTaskId(event.target.value)}
              disabled={!projectId || tasksLoading}
            >
              <option value="">{tasksLoading ? "Loading tasks…" : "No task"}</option>
              {tasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.title}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </form>
    </Modal>
  );
}

export default ApprovalModal;
