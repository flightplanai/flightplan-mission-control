"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, Plus, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/format";
import {
  formatDependsOnInput,
  parseDependsOnInput,
  pipelinesApi,
  validatePipelineSteps,
  type PipelineStepInput,
  type PipelineTemplate,
} from "@/lib/pipelines";
import {
  Alert,
  Button,
  Field,
  Input,
  Modal,
  Textarea,
} from "@/components/ui";

interface StepDraft {
  uid: string;
  key: string;
  title: string;
  description: string;
  role_hint: string;
  dependsOnText: string;
}

function newDraft(index: number): StepDraft {
  return {
    uid: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
    key: "",
    title: "",
    description: "",
    role_hint: "",
    dependsOnText: "",
  };
}

export function TemplateFormModal({
  open,
  onClose,
  template,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  template: PipelineTemplate | null;
  onSaved: (template: PipelineTemplate) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [rows, setRows] = useState<StepDraft[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(template?.name ?? "");
    setDescription(template?.description ?? "");
    setRows(
      template && template.steps.length > 0
        ? template.steps.map((s, i) => ({
            uid: `${s.key}-${i}`,
            key: s.key,
            title: s.title,
            description: s.description,
            role_hint: s.role_hint,
            dependsOnText:
              s.depends_on.length === 0
                ? i === 0
                  ? ""
                  : "[]"
                : i > 0 &&
                    s.depends_on.length === 1 &&
                    s.depends_on[0] === template.steps[i - 1].key
                  ? ""
                  : formatDependsOnInput(s.depends_on),
          }))
        : [newDraft(0), newDraft(1)],
    );
    setErrors([]);
    setServerError(null);
    setBusy(false);
  }, [open, template]);

  const previewInputs: PipelineStepInput[] = useMemo(
    () =>
      rows.map((row) => {
        const input: PipelineStepInput = {
          title: row.title,
          description: row.description,
          role_hint: row.role_hint,
        };
        if (row.key.trim()) input.key = row.key.trim();
        const deps = parseDependsOnInput(row.dependsOnText);
        if (deps !== undefined) input.depends_on = deps;
        return input;
      }),
    [rows],
  );

  const preview = useMemo(() => validatePipelineSteps(previewInputs), [previewInputs]);

  function updateRow(uid: string, patch: Partial<StepDraft>) {
    setRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  }

  function moveRow(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    setRows((prev) => {
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function handleSubmit() {
    const cleanedName = name.trim();
    const validationErrors: string[] = [];
    if (!cleanedName) validationErrors.push("Template name is required.");
    if (!preview.ok) validationErrors.push(...preview.errors);
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return;
    }
    setErrors([]);
    setServerError(null);
    setBusy(true);
    try {
      const payload = {
        name: cleanedName,
        description: description.trim(),
        steps: preview.steps.map((s) => ({
          key: s.key,
          title: s.title,
          description: s.description,
          role_hint: s.role_hint,
          depends_on: s.depends_on,
        })),
      };
      const saved = template
        ? await pipelinesApi.updateTemplate(template.id, payload)
        : await pipelinesApi.createTemplate(payload);
      onSaved(saved);
      onClose();
    } catch (err) {
      setServerError(errorMessage(err, "Could not save pipeline template."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      title={template ? "Edit pipeline template" : "New pipeline template"}
      description="Define reusable steps. Runs freeze an immutable snapshot of these steps when started."
      size="xl"
      testId="pipeline-template-modal"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSubmit} loading={busy} disabled={busy}>
            {template ? "Save template" : "Create template"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {serverError && <Alert tone="error">{serverError}</Alert>}
        {errors.length > 0 && (
          <Alert tone="error">
            <ul className="list-disc space-y-1 pl-4">
              {errors.map((message, idx) => (
                <li key={`${idx}-${message}`}>{message}</li>
              ))}
            </ul>
          </Alert>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Template name" htmlFor="pipeline-name" required>
            <Input
              id="pipeline-name"
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
              placeholder="Release checklist"
            />
          </Field>
          <Field label="Description" htmlFor="pipeline-description" optional>
            <Input
              id="pipeline-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this workflow accomplishes"
            />
          </Field>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-ink">Steps ({rows.length})</h3>
              <p className="text-xs text-muted">
                Leave depends_on blank to run after the previous step. Use [] for a parallel root.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setRows((prev) => [...prev, newDraft(prev.length)])}
              disabled={rows.length >= 50}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Add step
            </Button>
          </div>

          {rows.map((row, idx) => (
            <div
              key={row.uid}
              className="space-y-3 rounded-xl border border-line/15 bg-raised/40 p-4"
              data-testid={`pipeline-step-row-${idx}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-faint">
                  Step {idx + 1}
                  {preview.steps[idx] ? ` · ${preview.steps[idx].key}` : ""}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => moveRow(idx, -1)}
                    disabled={idx === 0}
                    aria-label={`Move step ${idx + 1} up`}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => moveRow(idx, 1)}
                    disabled={idx === rows.length - 1}
                    aria-label={`Move step ${idx + 1} down`}
                  >
                    ↓
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setRows((prev) => prev.filter((item) => item.uid !== row.uid))
                    }
                    disabled={rows.length <= 1}
                    aria-label={`Remove step ${idx + 1}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-300" aria-hidden />
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Step title" htmlFor={`step-title-${row.uid}`} required>
                  <Input
                    id={`step-title-${row.uid}`}
                    value={row.title}
                    maxLength={300}
                    onChange={(e) => updateRow(row.uid, { title: e.target.value })}
                    placeholder="Draft release notes"
                  />
                </Field>
                <Field label="Step key" htmlFor={`step-key-${row.uid}`} optional>
                  <Input
                    id={`step-key-${row.uid}`}
                    value={row.key}
                    onChange={(e) => updateRow(row.uid, { key: e.target.value })}
                    placeholder={`step-${idx + 1}`}
                  />
                </Field>
                <Field label="Role hint" htmlFor={`step-role-${row.uid}`} optional>
                  <Input
                    id={`step-role-${row.uid}`}
                    value={row.role_hint}
                    maxLength={80}
                    onChange={(e) => updateRow(row.uid, { role_hint: e.target.value })}
                    placeholder="reviewer"
                  />
                </Field>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Depends on" htmlFor={`step-deps-${row.uid}`}>
                  <Input
                    id={`step-deps-${row.uid}`}
                    value={row.dependsOnText}
                    onChange={(e) => updateRow(row.uid, { dependsOnText: e.target.value })}
                    placeholder="Leave blank to run after previous step; use [] / none for parallel root"
                  />
                </Field>
                <Field label="Description" htmlFor={`step-desc-${row.uid}`} optional>
                  <Textarea
                    id={`step-desc-${row.uid}`}
                    rows={1}
                    value={row.description}
                    onChange={(e) => updateRow(row.uid, { description: e.target.value })}
                    placeholder="Instructions for the task"
                  />
                </Field>
              </div>
            </div>
          ))}

          {preview.ok && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line/10 bg-bg/40 px-3 py-2 text-xs text-muted">
              <span className="font-medium text-faint">Chain preview:</span>
              {preview.steps.map((s, idx) => (
                <span key={s.key} className="inline-flex items-center gap-2">
                  {idx > 0 && <ArrowDown className="h-3 w-3 -rotate-90 text-faint" aria-hidden />}
                  <span className="rounded-md border border-accent/20 bg-accent/10 px-2 py-0.5 text-accent">
                    {s.title || s.key}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
