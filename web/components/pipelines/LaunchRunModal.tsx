"use client";

import { useEffect, useMemo, useState } from "react";
import { errorMessage } from "@/lib/format";
import {
  pipelinesApi,
  type PipelineRunDetail,
  type PipelineTemplate,
} from "@/lib/pipelines";
import type { Agent, Project } from "@/lib/types";
import { Alert, Button, Field, Modal, Select } from "@/components/ui";

export function LaunchRunModal({
  open,
  onClose,
  templates,
  projects,
  agents,
  initialTemplateId,
  onLaunched,
}: {
  open: boolean;
  onClose: () => void;
  templates: PipelineTemplate[];
  projects: Project[];
  agents: Agent[];
  initialTemplateId?: string;
  onLaunched: (run: PipelineRunDetail) => void;
}) {
  const activeTemplates = useMemo(
    () => templates.filter((t) => !t.archived),
    [templates],
  );
  const [templateId, setTemplateId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const preferred = activeTemplates.find((t) => t.id === initialTemplateId);
    setTemplateId(preferred?.id ?? activeTemplates[0]?.id ?? "");
    setProjectId(projects[0]?.id ?? "");
    setAssigneeId("");
    setBusy(false);
    setError(null);
  }, [open, initialTemplateId, activeTemplates, projects]);

  async function handleLaunch() {
    if (!templateId || !projectId) {
      setError("Select an active template and a project to launch a run.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const run = await pipelinesApi.startRun({
        template_id: templateId,
        project_id: projectId,
        assignee_agent_id: assigneeId || null,
      });
      onLaunched(run);
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Could not start pipeline run."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      title="Start a pipeline run"
      description="The run freezes a snapshot of the template and creates tasks one ready step at a time."
      testId="pipeline-launch-modal"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={handleLaunch}
            loading={busy}
            disabled={busy || !templateId || !projectId}
          >
            Launch run
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        {activeTemplates.length === 0 && (
          <Alert tone="info">
            No active templates are available. Ask an admin to create or unarchive a pipeline template first.
          </Alert>
        )}
        <Field label="Pipeline template" htmlFor="launch-template" required>
          <Select
            id="launch-template"
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
          >
            {activeTemplates.length === 0 && <option value="">No active templates</option>}
            {activeTemplates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name} ({tpl.steps.length} steps)
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Project" htmlFor="launch-project" required>
          <Select
            id="launch-project"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            {projects.length === 0 && <option value="">No projects</option>}
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Default task assignee"
          htmlFor="launch-assignee"
          optional
          hint="Leave unassigned to let the operator or queue assign each task as it becomes ready."
        >
          <Select
            id="launch-assignee"
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
          >
            <option value="">Unassigned</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}
