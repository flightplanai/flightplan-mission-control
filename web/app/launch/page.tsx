"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  FolderKanban,
  ListChecks,
  Plus,
  RefreshCw,
  Rocket,
} from "lucide-react";
import { useAuth } from "@/components/AppShell";
import { api } from "@/lib/api";
import { errorMessage, formatDateTime } from "@/lib/format";
import {
  DEFAULT_WIZARD_DRAFT,
  advanceWizard,
  backWizardStep,
  buildFirstTaskInput,
  buildLaunchSummary,
  draftFromLaunchState,
  launchStatePayload,
  pairingClient,
  type WizardDraft,
  type WizardStep,
} from "@/lib/pairingLaunch";
import type { Agent, Project, Task } from "@/lib/types";
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Field,
  Input,
  LiveRegion,
  LoadingState,
  PageHeader,
  Select,
  Textarea,
} from "@/components/ui";
import { cx } from "@/lib/format";

const STEP_LABELS: Array<{ step: WizardStep; label: string; icon: typeof FolderKanban }> = [
  { step: 1, label: "Project", icon: FolderKanban },
  { step: 2, label: "Agent", icon: Bot },
  { step: 3, label: "First task", icon: ListChecks },
  { step: 4, label: "Review & launch", icon: Rocket },
];

export default function LaunchPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const [step, setStep] = useState<WizardStep>(1);
  const [draft, setDraft] = useState<WizardDraft>(DEFAULT_WIZARD_DRAFT);
  const [completed, setCompleted] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [persistWarning, setPersistWarning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [createdTask, setCreatedTask] = useState<Task | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [projectResult, agentResult] = await Promise.all([api.projects.list(), api.agents.list()]);
      setProjects(projectResult.items);
      setAgents(agentResult.items);
    } catch (err) {
      setLoadError(errorMessage(err, "Could not load projects and agents."));
    }
    try {
      const saved = await pairingClient.getLaunchState();
      const restored = draftFromLaunchState(saved);
      setStep(restored.step);
      setDraft(restored.draft);
      setCompleted(restored.completed);
      setUpdatedAt(saved.updated_at);
    } catch (err) {
      setPersistWarning(errorMessage(err, "Launch progress could not be loaded; continuing locally."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshAgents = async () => {
    try {
      const result = await api.agents.list();
      setAgents(result.items);
      setNotice("Agent list refreshed.");
    } catch (err) {
      setStepError(errorMessage(err, "Could not refresh agents."));
    }
  };

  const persist = async (nextStep: WizardStep, nextDraft: WizardDraft, nextCompleted: boolean) => {
    try {
      const saved = await pairingClient.saveLaunchState(launchStatePayload(nextStep, nextDraft, nextCompleted));
      setUpdatedAt(saved.updated_at);
      setPersistWarning(null);
      return true;
    } catch (err) {
      setPersistWarning(errorMessage(err, "Could not save launch progress to the server."));
      return false;
    }
  };

  const handleNext = async () => {
    if (busy) return;
    const check = advanceWizard(step, draft);
    if (check.error) {
      setStepError(check.error);
      return;
    }
    setBusy(true);
    setStepError(null);
    try {
      let nextDraft = { ...draft };
      if (step === 1 && draft.newProjectName.trim()) {
        const created = await api.projects.create({ name: draft.newProjectName.trim() });
        setProjects((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
        nextDraft = { ...nextDraft, projectId: created.id, newProjectName: "" };
      }
      if (step === 3 && !draft.taskId) {
        const task = await api.tasks.create(buildFirstTaskInput(draft));
        setCreatedTask(task);
        nextDraft = { ...nextDraft, taskId: task.id };
      }
      const target = advanceWizard(step, nextDraft);
      setDraft(nextDraft);
      setStep(target.step);
      await persist(target.step, nextDraft, false);
      setCompleted(false);
    } catch (err) {
      setStepError(errorMessage(err, "Could not complete this launch step."));
    } finally {
      setBusy(false);
    }
  };

  const handleBack = async () => {
    if (busy) return;
    const target = backWizardStep(step);
    setStep(target);
    setStepError(null);
    await persist(target, draft, completed);
  };

  const handleComplete = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await persist(step, draft, true);
    if (ok) {
      setCompleted(true);
      setNotice("Launch wizard marked complete. Your first task is queued.");
    }
    setBusy(false);
  };

  const handleReset = async () => {
    if (busy) return;
    setBusy(true);
    setStepError(null);
    try {
      const saved = await pairingClient.saveLaunchState({ step: 1, state: {}, completed: false });
      setDraft(DEFAULT_WIZARD_DRAFT);
      setStep(1);
      setCompleted(false);
      setCreatedTask(null);
      setUpdatedAt(saved.updated_at);
      setPersistWarning(null);
      setNotice("Launch wizard reset to step 1.");
    } catch (err) {
      setStepError(errorMessage(err, "Could not reset launch progress."));
    } finally {
      setBusy(false);
    }
  };

  const selectedProject = useMemo(
    () => projects.find((item) => item.id === draft.projectId),
    [projects, draft.projectId],
  );
  const selectedAgent = useMemo(
    () => agents.find((item) => item.id === draft.agentId),
    [agents, draft.agentId],
  );
  const summary = useMemo(() => buildLaunchSummary(draft), [draft]);

  return (
    <div data-testid="launch-page">
      <PageHeader
        eyebrow="Launch wizard"
        title="Four steps from an empty workspace to an agent working on a task"
        description="Progress is saved per user so you can refresh or come back and resume where you left off."
        actions={
          updatedAt ? (
            <span className="text-xs text-faint">Saved {formatDateTime(updatedAt)}</span>
          ) : undefined
        }
      />

      <LiveRegion message={notice} />
      {notice && (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      )}
      {loadError && (
        <Alert tone="error" className="mb-4">
          {loadError}
        </Alert>
      )}
      {persistWarning && (
        <Alert tone="warning" className="mb-4">
          {persistWarning}
        </Alert>
      )}
      {completed && (
        <Alert tone="success" className="mb-4">
          This launch run is marked complete. You can inspect the created items below or reset the wizard to start
          another.
        </Alert>
      )}

      {loading ? (
        <Card>
          <CardBody>
            <LoadingState label="Loading launch wizard" />
          </CardBody>
        </Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Wizard steps">
            {STEP_LABELS.map(({ step: itemStep, label: itemLabel, icon: Icon }) => {
              const active = step === itemStep;
              const visited = itemStep < step;
              return (
                <button
                  key={itemStep}
                  type="button"
                  disabled={busy || itemStep > step}
                  onClick={() => {
                    if (itemStep >= step) return;
                    setStep(itemStep);
                    void persist(itemStep, draft, completed);
                  }}
                  className={cx(
                    "flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-medium transition-colors",
                    active
                      ? "border-accent/35 bg-accent/10 text-accent"
                      : visited
                        ? "border-line/20 bg-raised/50 text-ink hover:border-accent/25"
                        : "border-line/10 bg-surface/50 text-faint",
                    itemStep > step && "cursor-not-allowed opacity-60",
                  )}
                  data-testid={`wizard-step-${itemStep}`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  <span>
                    {itemStep}. {itemLabel}
                  </span>
                </button>
              );
            })}
          </div>

          {stepError && (
            <Alert tone="error" className="mb-4">
              {stepError}
            </Alert>
          )}

          <Card>
            {step === 1 && (
              <>
                <CardHeader
                  title="Step 1 — Choose or create a project"
                  description="Select an existing project below, or type a new project name and continue."
                />
                <CardBody className="space-y-5">
                  {projects.length > 0 ? (
                    <div className="grid gap-3 sm:grid-cols-2" data-testid="launch-project-list">
                      {projects.map((project) => {
                        const selected = draft.projectId === project.id && !draft.newProjectName;
                        return (
                          <button
                            key={project.id}
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({ ...prev, projectId: project.id, newProjectName: "" }))
                            }
                            className={cx(
                              "rounded-xl border p-4 text-left transition-colors",
                              selected
                                ? "border-accent/40 bg-accent/10"
                                : "border-line/15 bg-raised/40 hover:border-line/30",
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-ink">{project.name}</span>
                              {selected && <CheckCircle2 className="h-4 w-4 text-accent" aria-hidden />}
                            </div>
                            <p className="mt-1 line-clamp-2 text-xs text-muted">
                              {project.description || "No description"}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <EmptyState
                      icon={<FolderKanban className="h-5 w-5" aria-hidden />}
                      title="No projects yet"
                      description="Create your first project below to organize this agent's work."
                    />
                  )}

                  <div className="border-t border-line/10 pt-4">
                    <Field
                      label="Create a new project"
                      htmlFor="launch-new-project-name"
                      optional={Boolean(draft.projectId)}
                      hint={draft.newProjectName ? "Next creates this project and moves to Step 2." : undefined}
                    >
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Input
                          id="launch-new-project-name"
                          value={draft.newProjectName}
                          onChange={(event) =>
                            setDraft((prev) => ({ ...prev, newProjectName: event.target.value }))
                          }
                          maxLength={200}
                          placeholder="e.g. Customer support automation"
                        />
                        {draft.newProjectName.trim() && (
                          <Button
                            variant="secondary"
                            loading={busy}
                            onClick={() => void handleNext()}
                          >
                            <Plus className="h-4 w-4" aria-hidden />
                            Create & continue
                          </Button>
                        )}
                      </div>
                    </Field>
                  </div>
                </CardBody>
              </>
            )}

            {step === 2 && (
              <>
                <CardHeader
                  title="Step 2 — Connect or choose an agent"
                  description={
                    selectedProject
                      ? `Project: ${selectedProject.name}. Choose an existing agent or pair a new local agent.`
                      : "Choose an agent to assign the first task to."
                  }
                  action={
                    <div className="flex flex-wrap gap-2">
                      <Button variant="ghost" size="sm" onClick={() => void refreshAgents()}>
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                        Refresh
                      </Button>
                      <Link
                        href="/connect"
                        className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-xs font-medium text-accent-ink hover:bg-accent/90"
                      >
                        Pair new agent
                      </Link>
                    </div>
                  }
                />
                <CardBody className="space-y-4">
                  {isAdmin ? (
                    <Alert tone="info">
                      To pair a new local agent, open <Link href="/connect" className="text-accent underline">Connect</Link>,
                      mint a one-time code, run the pairing command on that host, then click Refresh here.
                    </Alert>
                  ) : (
                    <Alert tone="info">
                      Only workspace admins can mint enrollment codes. Ask an admin to pair a new agent, or choose
                      any existing agent below — you can still launch a task now.
                    </Alert>
                  )}

                  {agents.length === 0 ? (
                    <EmptyState
                      icon={<Bot className="h-5 w-5" aria-hidden />}
                      title="No agents available"
                      description="Pair a local agent on the Connect page, or ask an admin to create one."
                    />
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2" data-testid="launch-agent-list">
                      {agents.map((agent) => {
                        const selected = draft.agentId === agent.id;
                        return (
                          <button
                            key={agent.id}
                            type="button"
                            onClick={() => setDraft((prev) => ({ ...prev, agentId: agent.id }))}
                            className={cx(
                              "rounded-xl border p-4 text-left transition-colors",
                              selected
                                ? "border-accent/40 bg-accent/10"
                                : "border-line/15 bg-raised/40 hover:border-line/30",
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-ink">{agent.name}</span>
                              {selected && <CheckCircle2 className="h-4 w-4 text-accent" aria-hidden />}
                            </div>
                            <p className="mt-1 text-xs text-muted">
                              {agent.role || "worker"} · {agent.status}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </CardBody>
              </>
            )}

            {step === 3 && (
              <>
                <CardHeader
                  title="Step 3 — Define the first task"
                  description="Continuing queues the task immediately (status: queued) and assigns it to your chosen agent."
                />
                <CardBody className="space-y-4">
                  <Field label="Task title" htmlFor="launch-task-title" required>
                    <Input
                      id="launch-task-title"
                      value={draft.taskTitle}
                      onChange={(event) => setDraft((prev) => ({ ...prev, taskTitle: event.target.value }))}
                      maxLength={300}
                      placeholder="Summarize open issues and propose next actions"
                    />
                  </Field>
                  <Field label="Description / instructions" htmlFor="launch-task-description" optional>
                    <Textarea
                      id="launch-task-description"
                      value={draft.taskDescription}
                      onChange={(event) =>
                        setDraft((prev) => ({ ...prev, taskDescription: event.target.value }))
                      }
                      rows={5}
                      maxLength={8000}
                      placeholder="Give the agent the context, constraints and expected output."
                    />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Assignee agent" htmlFor="launch-task-agent">
                      <Select
                        id="launch-task-agent"
                        value={draft.agentId}
                        onChange={(event) => setDraft((prev) => ({ ...prev, agentId: event.target.value }))}
                      >
                        {agents.map((agent) => (
                          <option key={agent.id} value={agent.id}>
                            {agent.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <div className="text-xs text-muted">
                      <p className="font-medium">Target project</p>
                      <p className="mt-2 text-ink">{selectedProject?.name || draft.projectId}</p>
                    </div>
                  </div>
                  {draft.taskId && (
                    <Alert tone="info">
                      Task already queued with id <span className="font-mono">{draft.taskId}</span>. Continuing
                      opens the launch summary without creating a duplicate.
                    </Alert>
                  )}
                </CardBody>
              </>
            )}

            {step === 4 && (
              <>
                <CardHeader
                  title="Step 4 — Review & launch"
                  description="Your project, agent assignment and queued task are ready. Links below open each resource."
                />
                <CardBody className="space-y-5">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Link
                      href={`/projects/${draft.projectId}`}
                      className="rounded-xl border border-line/15 bg-raised/40 p-4 hover:border-accent/35"
                    >
                      <p className="text-xs text-faint">Project</p>
                      <p className="mt-1 font-medium text-ink hover:text-accent">
                        {selectedProject?.name || draft.projectId}
                      </p>
                      <p className="mt-2 font-mono text-[11px] text-faint">Open project →</p>
                    </Link>
                    <Link
                      href={`/tasks/${draft.taskId}`}
                      className="rounded-xl border border-line/15 bg-raised/40 p-4 hover:border-accent/35"
                      data-testid="launch-task-link"
                    >
                      <p className="text-xs text-faint">Task (queued)</p>
                      <p className="mt-1 font-medium text-ink hover:text-accent">
                        {createdTask?.title || draft.taskTitle}
                      </p>
                      <p className="mt-2 font-mono text-[11px] text-faint">Open task →</p>
                    </Link>
                    <Link
                      href={`/messages?agent_id=${encodeURIComponent(draft.agentId)}`}
                      className="rounded-xl border border-line/15 bg-raised/40 p-4 hover:border-accent/35"
                    >
                      <p className="text-xs text-faint">Agent</p>
                      <p className="mt-1 font-medium text-ink hover:text-accent">
                        {selectedAgent?.name || draft.agentId}
                      </p>
                      <p className="mt-2 font-mono text-[11px] text-faint">Message agent →</p>
                    </Link>
                  </div>

                  <div className="rounded-lg border border-line/15 bg-bg/60 p-4 font-mono text-xs text-muted">
                    {summary.lines.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                  </div>
                </CardBody>
              </>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/10 px-5 py-4">
              <Button variant="secondary" onClick={() => void handleBack()} disabled={step === 1 || busy}>
                <ArrowLeft className="h-4 w-4" aria-hidden />
                Back
              </Button>

              <div className="flex flex-wrap items-center gap-2">
                {step === 4 && (
                  <>
                    <Button variant="ghost" onClick={() => void handleReset()} disabled={busy}>
                      Reset wizard
                    </Button>
                    <Button variant="subtle" loading={busy} disabled={completed || busy} onClick={() => void handleComplete()}>
                      <CheckCircle2 className="h-4 w-4" aria-hidden />
                      {completed ? "Completed" : "Mark complete"}
                    </Button>
                  </>
                )}
                {step < 4 && (
                  <Button onClick={() => void handleNext()} loading={busy} data-testid="wizard-next">
                    {step === 3 ? (draft.taskId ? "Continue to summary" : "Create task & review") : "Next"}
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </Button>
                )}
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
