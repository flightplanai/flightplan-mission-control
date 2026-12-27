"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Sparkles, Trash2, Upload } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import {
  buildDeployPayload,
  extractProjectOptions,
  filterBlueprints,
  formatDemoSeedStatus,
  type Blueprint,
  type BlueprintListResponse,
  type DemoSeedStatus,
  type DeployResult,
  type ProjectOption,
} from "@/lib/blueprints";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Select,
} from "@/components/ui";

export default function BlueprintsPage() {
  const [blueprints, setBlueprints] = useState<Blueprint[]>([]);
  const [blueprintsLoading, setBlueprintsLoading] = useState(true);
  const [blueprintsError, setBlueprintsError] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState("");

  const [demoStatus, setDemoStatus] = useState<DemoSeedStatus | null>(null);
  const [demoBusy, setDemoBusy] = useState<"load" | "remove" | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [activeBlueprint, setActiveBlueprint] = useState<Blueprint | null>(null);
  const [projectSelect, setProjectSelect] = useState("");
  const [newProjectName, setNewProjectName] = useState("Blueprint Fleet");
  const [agentNameOverride, setAgentNameOverride] = useState("");
  const [withStarterTasks, setWithStarterTasks] = useState(true);
  const [withSchedule, setWithSchedule] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [deployResult, setDeployResult] = useState<DeployResult | null>(null);
  const [deployError, setDeployError] = useState<string | null>(null);

  const refreshDemoStatus = useCallback(async () => {
    const status = await apiFetch<DemoSeedStatus>("/api/mc/demo-seed/status");
    setDemoStatus(status);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setBlueprintsLoading(true);
    Promise.all([
      apiFetch<BlueprintListResponse>("/api/mc/blueprints"),
      apiFetch<DemoSeedStatus>("/api/mc/demo-seed/status"),
      apiFetch<unknown>("/api/mc/projects"),
    ])
      .then(([bpData, statusData, projData]) => {
        if (cancelled) return;
        setBlueprints(Array.isArray(bpData?.items) ? bpData.items : []);
        setDemoStatus(statusData);
        setProjects(extractProjectOptions(projData));
        setBlueprintsError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setBlueprintsError(errorMessage(err, "Could not load blueprints."));
      })
      .finally(() => {
        if (!cancelled) setBlueprintsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredBlueprints = useMemo(
    () => filterBlueprints(blueprints, filterQuery),
    [blueprints, filterQuery],
  );

  const handleLoadDemo = useCallback(async () => {
    if (demoBusy) return;
    setDemoBusy("load");
    setDemoError(null);
    try {
      await apiFetch("/api/mc/demo-seed", { method: "POST", body: {} });
      await refreshDemoStatus();
    } catch (err) {
      setDemoError(errorMessage(err, "Could not load the demo fleet."));
    } finally {
      setDemoBusy(null);
    }
  }, [demoBusy, refreshDemoStatus]);

  const handleRemoveDemo = useCallback(async () => {
    if (demoBusy || !demoStatus?.seeded) return;
    setDemoBusy("remove");
    setDemoError(null);
    try {
      await apiFetch("/api/mc/demo-seed", { method: "DELETE" });
      await refreshDemoStatus();
    } catch (err) {
      setDemoError(errorMessage(err, "Could not remove the demo fleet."));
    } finally {
      setDemoBusy(null);
    }
  }, [demoBusy, demoStatus?.seeded, refreshDemoStatus]);

  const openDeployModal = useCallback((bp: Blueprint) => {
    setActiveBlueprint(bp);
    setProjectSelect("");
    setNewProjectName("Blueprint Fleet");
    setAgentNameOverride("");
    setWithStarterTasks(true);
    setWithSchedule(false);
    setDeployResult(null);
    setDeployError(null);
  }, []);

  const closeDeployModal = useCallback(() => {
    if (deploying) return;
    setActiveBlueprint(null);
    setDeployResult(null);
    setDeployError(null);
  }, [deploying]);

  const handleDeploy = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!activeBlueprint || deploying) return;
      setDeployError(null);

      let payload;
      try {
        payload = buildDeployPayload(
          {
            projectId: projectSelect,
            newProjectName,
            agentNameOverride,
            withStarterTasks,
            withSchedule,
          },
          projects,
        );
      } catch (err) {
        setDeployError(errorMessage(err, "Invalid deploy options."));
        return;
      }

      setDeploying(true);
      try {
        const result = await apiFetch<DeployResult>(
          `/api/mc/blueprints/${encodeURIComponent(activeBlueprint.key)}/deploy`,
          { method: "POST", body: payload },
        );
        setDeployResult(result);
        try {
          await refreshDemoStatus();
        } catch {
          // Demo status refresh is non-critical if the user has no demo fleet.
        }
      } catch (err) {
        setDeployError(errorMessage(err, "Blueprint deploy failed."));
      } finally {
        setDeploying(false);
      }
    },
    [
      activeBlueprint,
      deploying,
      projectSelect,
      newProjectName,
      agentNameOverride,
      withStarterTasks,
      withSchedule,
      projects,
      refreshDemoStatus,
    ],
  );

  const seeded = Boolean(demoStatus?.seeded);

  return (
    <div data-testid="blueprints-page" className="min-w-0 space-y-6">
      <PageHeader
        eyebrow="Fleet"
        title="Agent Blueprints & Demo Fleet"
        description="Deploy role-ready agents in one click with bundled playbooks, starter tasks and optional schedules — or seed a reversible demo workspace to explore every screen with zero model spend."
      />

      <Card data-testid="demo-seed-banner" className="min-w-0 border-sky-400/30">
        <CardHeader
          title="Demo fleet"
          description="Creates 2 demo projects (Northstar product launch and platform reliability), 4 sample agents, 14 tasks across every Kanban stage, knowledge docs and memories. Schedules are disabled by default so there is zero spend, and everything is removable in one click."
          action={<Sparkles className="h-5 w-5 text-sky-300" aria-hidden />}
        />
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Badge tone={seeded ? "sky" : "neutral"} dot>
              <span data-testid="demo-seed-status">{formatDemoSeedStatus(demoStatus)}</span>
            </Badge>
          </div>

          {demoError && (
            <Alert tone="error" data-testid="demo-seed-error">
              {demoError}
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              data-testid="load-demo-seed"
              loading={demoBusy === "load"}
              disabled={demoBusy !== null}
              onClick={() => void handleLoadDemo()}
            >
              <Upload className="h-4 w-4" aria-hidden />
              Load demo fleet
            </Button>
            <Button
              type="button"
              variant="secondary"
              data-testid="remove-demo-seed"
              disabled={!seeded || demoBusy !== null}
              loading={demoBusy === "remove"}
              onClick={() => void handleRemoveDemo()}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
              Remove demo fleet
            </Button>
            {seeded && (
              <>
                <Link
                  href="/board"
                  className="inline-flex items-center rounded-lg border border-sky-400/25 bg-sky-400/10 px-3 py-2 text-xs font-medium text-sky-200 hover:bg-sky-400/20"
                >
                  Open task board
                </Link>
                <Link
                  href="/reviews"
                  className="inline-flex items-center rounded-lg border border-sky-400/25 bg-sky-400/10 px-3 py-2 text-xs font-medium text-sky-200 hover:bg-sky-400/20"
                >
                  Open reviews
                </Link>
              </>
            )}
          </div>
          <p className="text-xs leading-relaxed text-faint">
            Demo agents report offline until connected to a runtime, and all seeded tasks and deliverables are pre-written locally.
          </p>
        </CardBody>
      </Card>

      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight text-ink">Blueprint gallery</h2>
          <p className="mt-1 text-sm text-muted">
            Six curated role blueprints. Starter schedules are opt-in and enabled only when you check the schedule box.
          </p>
        </div>
        <div className="w-full sm:max-w-xs">
          <Input
            type="search"
            data-testid="blueprints-filter-input"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter by role, scope or tagline…"
            aria-label="Filter blueprints"
          />
        </div>
      </div>

      {blueprintsError && (
        <Alert tone="error" data-testid="blueprints-error">
          {blueprintsError}
        </Alert>
      )}

      {blueprintsLoading ? (
        <LoadingState label="Loading blueprints" />
      ) : filteredBlueprints.length === 0 ? (
        <EmptyState
          title="No blueprints match your filter"
          description="Clear the search box to see all six built-in agent role blueprints."
        />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredBlueprints.map((bp) => (
            <Card
              key={bp.key}
              data-testid="blueprint-card"
              data-blueprint-key={bp.key}
              className="flex min-w-0 flex-col"
            >
              <CardHeader
                title={bp.name}
                description={bp.tagline}
                action={<Badge tone="accent">{bp.role}</Badge>}
              />
              <CardBody className="flex min-w-0 flex-1 flex-col gap-4">
                <p className="break-words text-sm leading-relaxed text-muted">{bp.description}</p>

                <div className="min-w-0">
                  <span className="inline-flex max-w-full break-words rounded-full border border-sky-400/25 bg-sky-400/10 px-2.5 py-0.5 font-mono text-[11px] text-sky-200">
                    {bp.model_id}
                  </span>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {bp.scopes.map((scope) => (
                      <span
                        key={scope}
                        className="max-w-full break-words rounded-md border border-line/20 bg-raised/50 px-1.5 py-0.5 font-mono text-[10px] text-cyan-200"
                      >
                        {scope}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="min-w-0">
                  <p className="text-xs font-medium uppercase tracking-wide text-faint">Starter tasks</p>
                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-muted">
                    {bp.sample_tasks.map((task) => (
                      <li key={task.title} className="break-words">
                        <span className="text-sky-300">•</span> {task.title}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-auto pt-2">
                  <Button
                    type="button"
                    className="blueprint-deploy-button w-full"
                    data-testid={`deploy-blueprint-${bp.key}`}
                    onClick={() => openDeployModal(bp)}
                  >
                    Deploy
                  </Button>
                </div>
              </CardBody>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={activeBlueprint !== null}
        onClose={closeDeployModal}
        title={activeBlueprint ? `Deploy ${activeBlueprint.name}` : "Deploy blueprint"}
        description={activeBlueprint?.tagline}
        testId="blueprint-deploy-modal"
        busy={deploying}
      >
        {activeBlueprint && deployResult ? (
          <div data-testid="blueprint-deploy-result" className="space-y-4">
            <Alert tone="success">
              Deployed <strong>{deployResult.agent.name}</strong> with {deployResult.tasks_created}{" "}
              {deployResult.tasks_created === 1 ? "starter task" : "starter tasks"}.
            </Alert>
            <div className="space-y-1 text-sm text-muted">
              <p className="break-words">
                Agent: <span className="text-ink">{deployResult.agent.name}</span> ({deployResult.agent.status})
              </p>
              <p>
                Tasks created: <span className="text-ink">{deployResult.tasks_created}</span>
              </p>
              {deployResult.schedule_created && (
                <p className="text-cyan-200">Starter schedule enabled for this agent.</p>
              )}
              {deployResult.memory_created && <p>Playbook memory saved to project memory.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/board"
                className="rounded-lg border border-sky-400/25 bg-sky-400/10 px-3 py-2 text-xs font-medium text-sky-200 hover:bg-sky-400/20"
              >
                Open task board
              </Link>
              <Link
                href="/agents"
                className="rounded-lg border border-sky-400/25 bg-sky-400/10 px-3 py-2 text-xs font-medium text-sky-200 hover:bg-sky-400/20"
              >
                Open agents
              </Link>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                data-testid="blueprint-deploy-close"
                onClick={() => {
                  setActiveBlueprint(null);
                  setDeployResult(null);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        ) : activeBlueprint ? (
          <form onSubmit={handleDeploy} className="space-y-4">
            {deployError && (
              <Alert tone="error" data-testid="blueprint-deploy-error">
                {deployError}
              </Alert>
            )}

            <Field
              label="Target project"
              htmlFor="blueprint-target-project"
              hint="Choose an existing project or create a new one for this agent."
            >
              <Select
                id="blueprint-target-project"
                data-testid="blueprint-project-select"
                value={projectSelect}
                onChange={(e) => setProjectSelect(e.target.value)}
              >
                <option value="">Create a new project</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </Select>
            </Field>

            {projectSelect === "" && (
              <Field label="New project name" htmlFor="blueprint-new-project">
                <Input
                  id="blueprint-new-project"
                  data-testid="blueprint-new-project-input"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="Blueprint Fleet"
                  maxLength={200}
                />
              </Field>
            )}

            <Field
              label="Agent name override"
              htmlFor="blueprint-agent-name"
              optional
              hint={`Defaults to ${activeBlueprint.name}. Duplicate names get a numeric suffix.`}
            >
              <Input
                id="blueprint-agent-name"
                data-testid="blueprint-agent-name-input"
                value={agentNameOverride}
                onChange={(e) => setAgentNameOverride(e.target.value)}
                placeholder={activeBlueprint.name}
                maxLength={200}
              />
            </Field>

            <div className="space-y-2">
              <Checkbox
                data-testid="blueprint-tasks-checkbox"
                label="Create 3 starter tasks assigned to this agent"
                description="Queued immediately with playbook context in each prompt."
                checked={withStarterTasks}
                onChange={(e) => setWithStarterTasks(e.target.checked)}
              />
              <Checkbox
                data-testid="blueprint-schedule-checkbox"
                label="Enable the starter schedule"
                description={`${activeBlueprint.starter_schedule.name} (${activeBlueprint.starter_schedule.cron_expr} UTC) — consumes model tokens when a runtime runs.`}
                checked={withSchedule}
                onChange={(e) => setWithSchedule(e.target.checked)}
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={closeDeployModal} disabled={deploying}>
                Cancel
              </Button>
              <Button
                type="submit"
                data-testid="blueprint-deploy-submit"
                loading={deploying}
              >
                {deploying ? "Deploying…" : "Deploy blueprint"}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}
