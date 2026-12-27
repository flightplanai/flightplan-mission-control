"use client";

import { useEffect, useId, useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import type { Agent, Project } from "@/lib/types";
import { Alert, Button, Checkbox, Field, Input, Modal, Select, StatusBadge, Textarea } from "@/components/ui";

const BASE_STATUSES = ["active", "paused", "archived"];

export function ProjectModal({
  open,
  onClose,
  onSaved,
  project,
  agents,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (project: Project, mode: "created" | "updated") => void | Promise<void>;
  project?: Project | null;
  agents: Agent[];
}) {
  const prefix = useId().replace(/:/g, "");
  const editing = Boolean(project);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState("active");
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(project?.name ?? "");
    setSlug(project?.slug ?? "");
    setDescription(project?.description ?? "");
    setStatus(project?.status ?? "active");
    setAgentIds(Array.isArray(project?.agent_ids) ? project!.agent_ids! : []);
    setError(null);
    setBusy(false);
  }, [open, project]);

  const statusOptions = Array.from(new Set([...BASE_STATUSES, ...(project?.status ? [project.status] : [])]));

  const toggleAgent = (id: string) => {
    setAgentIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError("A project name is required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        name: trimmed,
        slug: slug.trim() || undefined,
        description: description.trim(),
        status,
        agent_ids: agentIds,
      };
      const saved = editing && project
        ? await api.projects.update(project.id, payload)
        : await api.projects.create(payload);
      await onSaved(saved, editing ? "updated" : "created");
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Could not save the project."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => (busy ? undefined : onClose())}
      title={editing ? "Edit project" : "New project"}
      description={
        editing
          ? "Update the project profile, status or which agents can work on it."
          : "Projects group tasks, chat and approvals around one mission."
      }
      busy={busy}
      testId="project-modal"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={`${prefix}-project-form`} loading={busy} data-testid="project-submit">
            {editing ? "Save changes" : "Create project"}
          </Button>
        </>
      }
    >
      <form id={`${prefix}-project-form`} onSubmit={submit} className="space-y-4" data-testid="project-form">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-4 sm:grid-cols-[1.3fr_1fr]">
          <Field label="Name" htmlFor={`${prefix}-name`} required>
            <Input
              id={`${prefix}-name`}
              data-testid="project-name-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Apollo launch"
              maxLength={120}
              required
              autoFocus
            />
          </Field>
          <Field label="Slug" htmlFor={`${prefix}-slug`} optional hint="Lowercase identifier; generated if omitted.">
            <Input
              id={`${prefix}-slug`}
              data-testid="project-slug-input"
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              placeholder="apollo-launch"
              maxLength={80}
              pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              title="Lowercase letters, numbers and single hyphens"
            />
          </Field>
        </div>
        <Field label="Description" htmlFor={`${prefix}-description`} optional>
          <Textarea
            id={`${prefix}-description`}
            data-testid="project-description-input"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What is this mission about?"
            maxLength={2000}
          />
        </Field>
        <Field label="Status" htmlFor={`${prefix}-status`}>
          <Select
            id={`${prefix}-status`}
            data-testid="project-status-select"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            {statusOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </Select>
        </Field>

        <fieldset>
          <legend className="mb-2 text-xs font-medium text-muted">Assigned agents</legend>
          {agents.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line/20 px-3 py-3 text-xs text-faint">
              No agents registered yet. You can assign them later.
            </p>
          ) : (
            <div className="grid max-h-48 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {agents.map((agent) => (
                <Checkbox
                  key={agent.id}
                  label={
                    <span className="flex flex-wrap items-center gap-2">
                      {agent.name}
                      <StatusBadge status={agent.status} showDot={false} />
                    </span>
                  }
                  checked={agentIds.includes(agent.id)}
                  onChange={() => toggleAgent(agent.id)}
                  data-testid={`project-agent-checkbox-${agent.id}`}
                />
              ))}
            </div>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}

export default ProjectModal;
