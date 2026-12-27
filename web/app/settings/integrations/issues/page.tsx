"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Github, RefreshCw, ShieldAlert } from "lucide-react";
import { ApiError, apiFetch } from "@/lib/api";
import type { Agent, Project } from "@/lib/types";
import {
  buildImportBody,
  buildPreviewBody,
  formatImportSummary,
  priorityBadgeTone,
  validateOwnerRepo,
  type IssueSyncStatus,
  type IssuesSyncFormValues,
  type IssuesSyncResult,
} from "@/lib/issuesSync";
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
  InlineCode,
  Input,
  PageHeader,
  Select,
} from "@/components/ui";

const DISABLED_FRIENDLY_MESSAGE =
  "External issue import is disabled by server policy (HTTP 403). An operator must set FMC_ISSUES_SYNC_ENABLED=true on the API server environment and restart it. Admins cannot override this from the browser.";

function toList<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object" && Array.isArray((data as { items?: unknown }).items)) {
    return (data as { items: T[] }).items;
  }
  return [];
}

function friendlyError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return DISABLED_FRIENDLY_MESSAGE;
    if (err.status === 401) return "Your session is not authenticated. Sign in with a user account and try again.";
    return err.message || err.detail || fallback;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export default function IssueImportSettingsPage() {
  const [status, setStatus] = useState<IssueSyncStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);

  const [owner, setOwner] = useState("");
  const [repo, setRepo] = useState("");
  const [projectId, setProjectId] = useState("");
  const [stateFilter, setStateFilter] = useState<"open" | "all">("open");
  const [limit, setLimit] = useState(25);
  const [assigneeAgentId, setAssigneeAgentId] = useState("");
  const [dryRun, setDryRun] = useState(true);

  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IssuesSyncResult | null>(null);

  const enabled = Boolean(status?.enabled);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const next = await apiFetch<IssueSyncStatus>("/api/mc/integrations/issues/status");
      setStatus(next);
      setStatusError(null);
      setDryRun(next.dry_run_default !== false);
    } catch (err) {
      setStatusError(friendlyError(err, "Could not load issue connector status."));
      setStatus(null);
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await apiFetch<unknown>("/api/mc/projects");
        if (!cancelled) setProjects(toList<Project>(data));
      } catch {
        if (!cancelled) setProjects([]);
      }
      try {
        const data = await apiFetch<unknown>("/api/mc/agents");
        if (!cancelled) setAgents(toList<Agent>(data));
      } catch {
        if (!cancelled) setAgents([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!projectId && projects.length > 0) {
      setProjectId(projects[0].id);
    }
  }, [projectId, projects]);

  const formValues = (): IssuesSyncFormValues => ({
    owner,
    repo,
    project_id: projectId,
    state: stateFilter,
    limit,
    assignee_agent_id: assigneeAgentId || undefined,
    dry_run: dryRun,
  });

  const validateForm = (): string | null => {
    const nameError = validateOwnerRepo(owner, repo);
    if (nameError) return nameError;
    if (!projectId) return "Choose a target project before previewing or importing.";
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return "Limit must be a whole number between 1 and 100.";
    }
    return null;
  };

  const runPreview = async () => {
    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }
    setBusy("preview");
    setError(null);
    try {
      const res = await apiFetch<IssuesSyncResult>("/api/mc/integrations/issues/preview", {
        method: "POST",
        body: buildPreviewBody(formValues()),
      });
      setResult(res);
    } catch (err) {
      setError(friendlyError(err, "Could not preview external issues."));
    } finally {
      setBusy(null);
    }
  };

  const runImport = async () => {
    if (dryRun) {
      setError("Dry run is checked. Uncheck dry-run before importing tasks.");
      return;
    }
    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }
    setBusy("import");
    setError(null);
    try {
      const res = await apiFetch<IssuesSyncResult>("/api/mc/integrations/issues/import", {
        method: "POST",
        body: buildImportBody(formValues(), false),
      });
      setResult(res);
    } catch (err) {
      setError(friendlyError(err, "Could not import external issues."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6" data-testid="issues-sync-page">
      <PageHeader
        eyebrow="Settings · Integrations"
        title="External issue import"
        description="Optionally pull GitHub issues into Mission Control tasks. Disabled by default on the server, with dry-run previews and idempotent imports."
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadStatus()}
            disabled={statusLoading || busy !== null}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Refresh status
          </Button>
        }
      />

      {statusError && <Alert tone="error">{statusError}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}

      <Card>
        <CardHeader
          title="Connector status"
          description="Server-side policy controls whether GitHub may be contacted at all."
          action={
            statusLoading ? (
              <Badge tone="neutral">Checking…</Badge>
            ) : enabled ? (
              <Badge tone="accent" dot>
                Enabled
              </Badge>
            ) : (
              <Badge tone="amber" dot>
                Disabled by server policy
              </Badge>
            )
          }
        />
        <CardBody className="space-y-4">
          {status && !status.enabled && (
            <Alert tone="warning">
              <strong>Disabled by default.</strong> This connector is off on the server until an operator explicitly
              sets <InlineCode>FMC_ISSUES_SYNC_ENABLED=true</InlineCode> in the API environment. Both preview and import
              return HTTP 403 while it is disabled — even for admin users.
            </Alert>
          )}
          {enabled && (
            <Alert tone="info">
              Server policy allows external issue requests. Every run defaults to a dry run; nothing is written to the
              database until you uncheck dry-run and confirm an import.
            </Alert>
          )}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="mc-label">Provider</p>
              <p className="mt-1 text-sm text-ink">{status?.provider ?? "github"}</p>
            </div>
            <div>
              <p className="mc-label">Fixed provider host</p>
              <p className="mt-1 font-mono text-xs text-ink">{status?.host ?? "api.github.com"}</p>
            </div>
            <div>
              <p className="mc-label">Server token</p>
              <p className="mt-1 text-sm text-ink">
                {status?.token_configured ? "Configured in server env" : "Not set in server env (public repos only)"}
              </p>
            </div>
            <div>
              <p className="mc-label">Default mode</p>
              <p className="mt-1 text-sm text-ink">Dry run (preview only)</p>
            </div>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Operator setup (server environment only)"
          description="All credentials and opt-in flags live on the API server, never in browser storage or form fields."
        />
        <CardBody className="space-y-4">
          <Alert tone="warning">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <div>
                <strong>Never paste tokens into this browser form</strong> — or anywhere else in the Mission Control UI.
                This form has no token or custom URL field by design.
              </div>
            </div>
          </Alert>
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted">
            <li>
              On the machine running the API server, set{" "}
              <InlineCode>FMC_ISSUES_SYNC_ENABLED=true</InlineCode> in the server environment.
            </li>
            <li>
              Optionally set <InlineCode>GITHUB_TOKEN</InlineCode> (or <InlineCode>GH_TOKEN</InlineCode>) on the API
              server for private repositories or higher GitHub rate limits.
            </li>
            <li>
              Restart the API server so it picks up the new environment variables, then click <strong>Refresh status</strong>.
            </li>
            <li>
              Requests always go to <InlineCode>https://api.github.com</InlineCode> only — custom base URLs and extra
              fields are rejected with HTTP 422 to prevent SSRF and credential redirection.
            </li>
          </ol>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Preview & import"
          description="Pick an owner, repository, and destination project. Pull requests are skipped automatically."
        />
        <CardBody className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="GitHub owner / organization" htmlFor="issues-owner" required>
              <Input
                id="issues-owner"
                placeholder="acme"
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <Field label="Repository" htmlFor="issues-repo" required>
              <Input
                id="issues-repo"
                placeholder="widgets"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Target project" htmlFor="issues-project" required>
              <Select
                id="issues-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">Select a project…</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Issue state" htmlFor="issues-state">
              <Select
                id="issues-state"
                value={stateFilter}
                onChange={(e) => setStateFilter(e.target.value as "open" | "all")}
              >
                <option value="open">Open issues</option>
                <option value="all">Open and closed issues</option>
              </Select>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Maximum issues to fetch (1–100)" htmlFor="issues-limit">
              <Input
                id="issues-limit"
                type="number"
                min={1}
                max={100}
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
              />
            </Field>
            <Field label="Assignee agent" htmlFor="issues-assignee" optional>
              <Select
                id="issues-assignee"
                value={assigneeAgentId}
                onChange={(e) => setAssigneeAgentId(e.target.value)}
              >
                <option value="">Unassigned</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Checkbox
            data-testid="issues-dry-run-checkbox"
            label="Dry run (preview only — never writes tasks)"
            description="Import runs with dry_run=true unless this box is unchecked"
            checked={dryRun}
            onChange={(e) => setDryRun(e.target.checked)}
          />

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              data-testid="issues-preview-button"
              disabled={!enabled || busy !== null}
              loading={busy === "preview"}
              onClick={() => void runPreview()}
            >
              <Github className="h-4 w-4" aria-hidden />
              Preview issues
            </Button>
            <Button
              variant="primary"
              data-testid="issues-import-button"
              disabled={!enabled || dryRun || busy !== null}
              loading={busy === "import"}
              onClick={() => void runImport()}
            >
              Import as tasks
            </Button>
            <p className="text-xs text-muted">
              {dryRun ? "Uncheck dry-run to create tasks" : "Creates queued tasks and skips issues already imported."}
            </p>
          </div>
        </CardBody>
      </Card>

      <Card data-testid="issues-results">
        <CardHeader
          title="Preview & import results"
          description={result ? formatImportSummary(result) : "Run a preview to inspect proposed tasks before importing."}
          action={
            result ? (
              <div className="flex items-center gap-2">
                <Badge tone={result.dry_run ? "sky" : "accent"}>{result.dry_run ? "Dry run" : "Imported"}</Badge>
                <Link
                  href="/board"
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                >
                  Open board
                  <ExternalLink className="h-3 w-3" aria-hidden />
                </Link>
              </div>
            ) : undefined
          }
        />
        <CardBody>
          {!result ? (
            <p className="text-sm text-muted">
              No results yet. {enabled ? "Preview is ready when you are." : "Enable the connector on the server to run a preview."}
            </p>
          ) : result.proposed.length === 0 ? (
            <EmptyState
              title="No matching issues found"
              description="The provider returned no non-pull-request issues matching these filters."
            />
          ) : (
            <ul className="divide-y divide-line/10 rounded-xl border border-line/10 bg-bg/40">
              {result.proposed.map((item) => (
                <li
                  key={`${item.external_number}-${item.marker ?? ""}`}
                  className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted">#{item.external_number}</span>
                      <span className="text-sm font-medium text-ink">{item.title}</span>
                    </div>
                    {item.labels.length > 0 && (
                      <p className="mt-1 text-xs text-faint">Labels: {item.labels.join(", ")}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={priorityBadgeTone(item.priority)}>{item.priority}</Badge>
                    {item.already_exists ? (
                      <Badge tone="neutral">Already exists</Badge>
                    ) : result.dry_run ? (
                      <Badge tone="sky">Will create</Badge>
                    ) : (
                      <Badge tone="accent">Created</Badge>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {result && (
            <p className="mt-4 text-xs text-muted">
              Imported issues are created with status <InlineCode>queued</InlineCode> and tagged with their source issue
              reference for idempotent re-runs.{" "}
              <Link href="/board" className="text-accent hover:underline">
                Go to the board →
              </Link>
            </p>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
