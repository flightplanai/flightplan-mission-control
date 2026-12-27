"use client";

import { useEffect, useId, useState } from "react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import type { Agent, Project } from "@/lib/types";
import { Alert, Button, Checkbox, Field, Input, Modal, Textarea } from "@/components/ui";
import { TOKEN_SCOPES } from "@/components/TokenManager";

export function AgentModal({
  open,
  onClose,
  onSaved,
  agent,
  projects,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (agent: Agent, mode: "created" | "updated") => void | Promise<void>;
  agent?: Agent | null;
  projects: Project[];
}) {
  const prefix = useId().replace(/:/g, "");
  const editing = Boolean(agent);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [description, setDescription] = useState("");
  const [provider, setProvider] = useState("");
  const [modelId, setModelId] = useState("");
  const [scopes, setScopes] = useState("");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(agent?.name ?? "");
    setRole(agent?.role ?? "");
    setDescription(agent?.description ?? "");
    setProvider(agent?.model_provider ?? "");
    setModelId(agent?.model_id ?? "");
    setScopes(Array.isArray(agent?.scopes) ? agent!.scopes!.join(", ") : "");
    setProjectIds(Array.isArray(agent?.project_ids) ? agent!.project_ids! : []);
    setError(null);
    setBusy(false);
  }, [open, agent]);

  const toggleProject = (id: string) => {
    setProjectIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("An agent name is required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const parsedScopes = scopes
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        name: trimmedName,
        role: role.trim(),
        description: description.trim(),
        model_provider: provider.trim(),
        model_id: modelId.trim(),
        scopes: parsedScopes,
        project_ids: projectIds,
      };
      const saved =
        editing && agent ? await api.agents.update(agent.id, payload) : await api.agents.create(payload);
      await onSaved(saved, editing ? "updated" : "created");
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Could not save the agent."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => (busy ? undefined : onClose())}
      title={editing ? "Edit agent" : "Register agent"}
      description={
        editing
          ? "Update the agent profile, model binding, scopes and project access."
          : "Register an agent you run locally or elsewhere. Tokens are issued separately, on the agent page."
      }
      busy={busy}
      size="lg"
      testId="agent-modal"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={`${prefix}-agent-form`} loading={busy} data-testid="agent-submit">
            {editing ? "Save changes" : "Create agent"}
          </Button>
        </>
      }
    >
      <form id={`${prefix}-agent-form`} onSubmit={submit} className="space-y-4" data-testid="agent-form">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor={`${prefix}-name`} required>
            <Input
              id={`${prefix}-name`}
              data-testid="agent-name-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="coordinator"
              maxLength={120}
              required
              autoFocus
            />
          </Field>
          <Field label="Role" htmlFor={`${prefix}-role`} optional hint="Free-form label: coordinator, researcher, builder…">
            <Input
              id={`${prefix}-role`}
              data-testid="agent-role-input"
              value={role}
              onChange={(event) => setRole(event.target.value)}
              placeholder="coordinator"
              maxLength={80}
            />
          </Field>
        </div>

        <Field label="Description" htmlFor={`${prefix}-description`} optional>
          <Textarea
            id={`${prefix}-description`}
            data-testid="agent-description-input"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What does this agent do?"
            maxLength={2000}
            className="min-h-[80px]"
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Model provider" htmlFor={`${prefix}-provider`} optional hint="For example flightplan, openai_compatible or ollama.">
            <Input
              id={`${prefix}-provider`}
              data-testid="agent-model-provider-input"
              value={provider}
              onChange={(event) => setProvider(event.target.value)}
              placeholder="flightplan"
              maxLength={80}
            />
          </Field>
          <Field label="Model ID" htmlFor={`${prefix}-model`} optional hint="The model this agent should call by default.">
            <Input
              id={`${prefix}-model`}
              data-testid="agent-model-id-input"
              value={modelId}
              onChange={(event) => setModelId(event.target.value)}
              placeholder="default"
              maxLength={160}
            />
          </Field>
        </div>

        <Field
          label="Scopes"
          htmlFor={`${prefix}-scopes`}
          optional
          hint="Comma-separated. Leave blank to inherit the token scopes you issue later. Suggested:"
        >
          <Input
            id={`${prefix}-scopes`}
            data-testid="agent-scopes-input"
            value={scopes}
            onChange={(event) => setScopes(event.target.value)}
            placeholder="tasks:read, tasks:write, messages:write"
            list={`${prefix}-scopes-list`}
          />
          <datalist id={`${prefix}-scopes-list`}>
            {TOKEN_SCOPES.map((s) => (
              <option key={s.value} value={s.value} />
            ))}
          </datalist>
        </Field>

        <fieldset>
          <legend className="mb-2 text-xs font-medium text-muted">Projects</legend>
          {projects.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line/20 px-3 py-3 text-xs text-faint">
              No projects yet. Create a project first to grant access.
            </p>
          ) : (
            <div className="grid max-h-44 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {projects.map((project) => (
                <Checkbox
                  key={project.id}
                  label={project.name}
                  checked={projectIds.includes(project.id)}
                  onChange={() => toggleProject(project.id)}
                  data-testid={`agent-project-checkbox-${project.id}`}
                />
              ))}
            </div>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}

export default AgentModal;
