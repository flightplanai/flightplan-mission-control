"use client";

import { useEffect, useId, useState } from "react";
import { Upload } from "lucide-react";

import { api } from "@/lib/api";
import {
  MAX_UPLOAD_BYTES,
  type Artifact,
  artifactsApi,
  buildArtifactUploadFormData,
  formatBytes,
} from "@/lib/artifacts";
import { errorMessage } from "@/lib/format";
import type { Project, Task } from "@/lib/types";
import { Alert, Button, Field, Input, Modal, Select } from "@/components/ui";

export function UploadArtifactModal({
  open,
  onClose,
  projects,
  initialProjectId = "",
  onUploaded,
}: {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  initialProjectId?: string;
  onUploaded: (artifact: Artifact) => Promise<void> | void;
}) {
  const prefix = useId().replace(/:/g, "");
  const formId = `${prefix}-upload-form`;
  const [projectId, setProjectId] = useState(initialProjectId);
  const [taskId, setTaskId] = useState("");
  const [filename, setFilename] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setProjectId(initialProjectId);
    setTaskId("");
    setFilename("");
    setFile(null);
    setError(null);
  }, [open, initialProjectId]);

  useEffect(() => {
    if (!open || !projectId) {
      setTasks([]);
      setTasksError(null);
      return;
    }
    let cancelled = false;
    setTasksLoading(true);
    setTasksError(null);
    void api.tasks
      .list({ project_id: projectId, limit: 500 })
      .then((result) => {
        if (cancelled) return;
        setTasks(result.items.filter((task) => task.project_id === projectId));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setTasks([]);
        setTasksError(errorMessage(err, "Could not load tasks for this project."));
      })
      .finally(() => {
        if (!cancelled) setTasksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0] ?? null;
    setFile(selected);
    setError(null);
    if (selected && (!filename || !filename.trim() || (file && filename === file.name))) {
      setFilename(selected.name);
    }
  };

  const submit = async () => {
    if (uploading) return;
    setError(null);
    try {
      const formData = buildArtifactUploadFormData({
        file,
        filename: filename.trim() || file?.name,
        project_id: projectId,
        task_id: taskId || null,
      });
      setUploading(true);
      const created = await artifactsApi.uploadForm(formData);
      await onUploaded(created);
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Could not upload artifact."));
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={uploading}
      title="Upload artifact"
      description="Store a deliverable on the Mission Control filesystem. Maximum size is 8 MiB; text previews are capped at 64 KiB."
      testId="upload-artifact-modal"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={uploading}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={uploading} disabled={!projectId || !file}>
            <Upload className="h-4 w-4" aria-hidden />
            Upload
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Project" htmlFor={`${prefix}-project`} required>
          <Select
            id={`${prefix}-project`}
            value={projectId}
            onChange={(event) => {
              setProjectId(event.target.value);
              setTaskId("");
            }}
            disabled={uploading}
          >
            <option value="">Select a project</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Task association"
          htmlFor={`${prefix}-task`}
          optional
          hint={projectId ? "Only tasks from the selected project are shown." : "Choose a project first to associate a task."}
        >
          <Select
            id={`${prefix}-task`}
            value={taskId}
            onChange={(event) => setTaskId(event.target.value)}
            disabled={!projectId || tasksLoading || uploading}
          >
            <option value="">{tasksLoading ? "Loading tasks…" : "No task association"}</option>
            {tasks.map((task) => (
              <option key={task.id} value={task.id}>
                {task.title}
              </option>
            ))}
          </Select>
        </Field>
        {tasksError && <Alert tone="warning">{tasksError}</Alert>}
        <Field
          label="File"
          htmlFor={`${prefix}-file`}
          required
          hint={`Maximum ${formatBytes(MAX_UPLOAD_BYTES)}. Text, Markdown and JSON files support plain-text preview.`}
        >
          <Input
            id={`${prefix}-file`}
            type="file"
            onChange={handleFileChange}
            disabled={uploading}
            className="py-2 text-xs file:mr-3 file:rounded file:border-0 file:bg-raised file:px-2.5 file:py-1 file:text-xs file:text-ink"
          />
          {file && (
            <p className="mt-1.5 text-xs text-muted">
              Selected: <span className="text-ink">{file.name}</span> ({formatBytes(file.size)})
            </p>
          )}
        </Field>
        <Field label="Stored filename" htmlFor={`${prefix}-filename`} optional hint="Defaults to the original file name.">
          <Input
            id={`${prefix}-filename`}
            value={filename}
            maxLength={255}
            placeholder={file?.name || "artifact.bin"}
            onChange={(event) => setFilename(event.target.value)}
            disabled={uploading}
          />
        </Field>
      </form>
    </Modal>
  );
}
