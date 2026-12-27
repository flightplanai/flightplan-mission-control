"use client";

import { useCallback, useEffect, useState } from "react";
import { GitBranch, GitPullRequest, Play, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import {
  RUN_TOOLS,
  buildPrepareBody,
  canRunActions,
  ciBadgeTone,
  statusLabel,
  type GitTool,
  type GitWorkItem,
  type GitWorkflowStatus,
} from "@/lib/gitWorkflows";
import { Alert, Badge, Button, Card, CardBody, CardHeader, Input, LoadingState, PageHeader, Select } from "@/components/ui";

interface TaskOption {
  id: string;
  title: string;
  status: string;
}

export default function GitWorkflowsPage() {
  const [statusInfo, setStatusInfo] = useState<GitWorkflowStatus | null>(null);
  const [items, setItems] = useState<GitWorkItem[]>([]);
  const [tasks, setTasks] = useState<TaskOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [taskId, setTaskId] = useState("");
  const [repoName, setRepoName] = useState("");
  const [ownerRepo, setOwnerRepo] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);

  const [toolByItem, setToolByItem] = useState<Record<string, GitTool>>({});
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoadError(null);
    try {
      const st = await apiFetch<GitWorkflowStatus>("/api/mc/git-workflow/status");
      setStatusInfo(st);
      if (st.enabled) {
        const [listData, taskData] = await Promise.all([
          apiFetch<{ items: GitWorkItem[] }>("/api/mc/git-workflow"),
          apiFetch<{ items: TaskOption[] }>("/api/mc/tasks?limit=100"),
        ]);
        setItems(Array.isArray(listData.items) ? listData.items : []);
        const tItems = Array.isArray(taskData.items) ? taskData.items : [];
        setTasks(tItems);
        setTaskId((prev) => (prev || tItems.length === 0 ? prev : tItems[0].id));
      } else {
        setItems([]);
      }
    } catch (err) {
      setLoadError(errorMessage(err, "Could not load Git workflow status."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const enabled = Boolean(statusInfo?.enabled);

  const handlePrepare = async () => {
    setPrepareError(null);
    setNotice(null);
    const built = buildPrepareBody({ taskId, repoName, ownerRepo });
    if (!built.ok) {
      setPrepareError(built.error);
      return;
    }
    setPreparing(true);
    try {
      const res = await apiFetch<GitWorkItem & { created?: boolean }>("/api/mc/git-workflow/prepare", {
        method: "POST",
        body: built.body,
      });
      setNotice(res.created === false ? "Worktree already prepared — reusing existing item." : "Isolated worktree prepared.");
      await loadAll();
    } catch (err) {
      setPrepareError(errorMessage(err, "Could not prepare worktree."));
    } finally {
      setPreparing(false);
    }
  };

  const runItemAction = async (item: GitWorkItem, action: "execute" | "open-pr" | "refresh-ci" | "delete") => {
    setCardError(null);
    setNotice(null);
    setBusyItemId(item.id);
    try {
      if (action === "delete") {
        await apiFetch(`/api/mc/git-workflow/${item.id}`, { method: "DELETE" });
        setNotice("Work item and isolated worktree cleaned up.");
      } else if (action === "execute") {
        const tool = toolByItem[item.id] || "claude";
        await apiFetch(`/api/mc/git-workflow/${item.id}/execute`, {
          method: "POST",
          body: { tool },
        });
        setNotice("CLI run finished — task moved to human review.");
      } else if (action === "open-pr") {
        await apiFetch(`/api/mc/git-workflow/${item.id}/open-pr`, { method: "POST", body: {} });
        setNotice("Draft pull request opened on GitHub (never auto-merged).");
      } else {
        await apiFetch(`/api/mc/git-workflow/${item.id}/refresh-ci`, { method: "POST", body: {} });
      }
      await loadAll();
    } catch (err) {
      setCardError(errorMessage(err, "Git workflow action failed."));
    } finally {
      setBusyItemId(null);
    }
  };

  return (
    <div data-testid="git-workflow-page" className="min-w-0 space-y-6">
      <PageHeader
        eyebrow="Developer automation"
        title="Sandboxed Issue → PR → CI"
        description="Opt-in local worktree runs with server-only tokens, draft PRs only, and a mandatory human review gate."
        actions={
          <Button variant="secondary" size="sm" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Refresh
          </Button>
        }
      />

      <Card data-testid="git-workflow-banner" className="border-sky-400/20">
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-5 w-5 text-sky-300" aria-hidden />
              <h2 className="text-sm font-semibold text-ink">Server security model</h2>
            </div>
            <span
              data-testid="git-workflow-enabled-badge"
              className={
                enabled
                  ? "inline-flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-400/10 px-3 py-1 text-xs font-medium text-sky-200"
                  : "inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-medium text-amber-200"
              }
            >
              {statusInfo?.enabled ? "Enabled" : "Disabled"}
            </span>
          </div>

          {!enabled && (
            <Alert tone="warning">
              <span className="font-semibold">Git workflows are disabled on this server.</span>{" "}
              Set <code className="font-mono text-xs">FMC_GIT_WORKFLOW_ENABLED=true</code> and{" "}
              <code className="font-mono text-xs">FMC_GIT_WORKSPACE_ROOT</code> in the server environment to opt in.
            </Alert>
          )}

          <ul className="grid grid-cols-1 gap-2 text-xs leading-relaxed text-muted md:grid-cols-2">
            <li className="break-words">• Opt-in only via server env <code className="text-sky-200">FMC_GIT_WORKSPACE_ROOT</code>; agents get 403 on management routes.</li>
            <li className="break-words">• Tokens are server-only and never passed to child CLI processes or git argv.</li>
            <li className="break-words">• Isolated git worktrees under <code className="text-sky-200">.mc-worktrees</code> with task branches only.</li>
            <li className="break-words">• Push off by default; draft PRs only — never auto-merge, human review gate always applies.</li>
          </ul>
          {statusInfo && (
            <p className="break-words text-xs text-faint">
              Workspace configured: {statusInfo.workspace_configured ? "yes" : "no"} · Push enabled:{" "}
              {statusInfo.push_enabled ? "yes" : "no"} · GitHub token configured:{" "}
              {statusInfo.github_token_configured ? "yes" : "no"}
            </p>
          )}
        </CardBody>
      </Card>

      {loadError && <Alert tone="error">{loadError}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
      {cardError && <Alert tone="error">{cardError}</Alert>}

      <Card className="min-w-0">
        <CardHeader
          title="Prepare isolated worktree"
          description="Select a Mission Control task and a repository folder under the server workspace root."
        />
        <CardBody>
          <form
            data-testid="git-prepare-form"
            className="min-w-0 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void handlePrepare();
            }}
          >
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-3">
              <div className="min-w-0 space-y-1.5">
                <label htmlFor="git-task-select" className="block text-xs font-medium text-muted">
                  Task
                </label>
                <Select
                  id="git-task-select"
                  data-testid="git-task-select"
                  value={taskId}
                  onChange={(e) => setTaskId(e.target.value)}
                  disabled={!enabled}
                >
                  <option value="">Select task…</option>
                  {tasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.title}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <label htmlFor="git-repo-input" className="block text-xs font-medium text-muted">
                  Repository name
                </label>
                <Input
                  id="git-repo-input"
                  data-testid="git-repo-input"
                  list="git-repo-suggestions"
                  placeholder="repo-name"
                  value={repoName}
                  onChange={(e) => setRepoName(e.target.value)}
                  disabled={!enabled}
                />
                <datalist id="git-repo-suggestions">
                  {(statusInfo?.allowed_repo_names ?? []).map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                {(statusInfo?.allowed_repo_names?.length ?? 0) > 0 && (
                  <p className="break-words text-[11px] text-faint">
                    Available: {statusInfo?.allowed_repo_names.join(", ")}
                  </p>
                )}
              </div>

              <div className="min-w-0 space-y-1.5">
                <label htmlFor="git-owner-repo-input" className="block text-xs font-medium text-muted">
                  GitHub owner/repo <span className="font-normal text-faint">(optional)</span>
                </label>
                <Input
                  id="git-owner-repo-input"
                  data-testid="git-owner-repo-input"
                  placeholder="owner/repo"
                  value={ownerRepo}
                  onChange={(e) => setOwnerRepo(e.target.value)}
                  disabled={!enabled}
                />
              </div>
            </div>

            {prepareError && (
              <Alert tone="error" data-testid="git-prepare-error">
                {prepareError}
              </Alert>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-faint">
                Creates branch <code className="font-mono text-sky-200">mc/task-…</code> in an isolated worktree.
              </p>
              <Button
                type="submit"
                data-testid="git-prepare-button"
                disabled={!enabled || preparing}
                loading={preparing}
              >
                <GitBranch className="h-4 w-4" aria-hidden />
                Prepare
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      {loading ? (
        <LoadingState label="Loading Git workflow items" />
      ) : items.length === 0 ? (
        <Card>
          <CardBody className="py-10 text-center">
            <p className="text-sm font-medium text-ink">No Git workflow items yet</p>
            <p className="mt-1 text-xs text-muted">
              {enabled
                ? "Prepare a worktree above to run a local CLI agent on a task."
                : "Enable Git workflows on the server to prepare isolated worktrees."}
            </p>
          </CardBody>
        </Card>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => {
            const actions = canRunActions(item, statusInfo);
            const busy = busyItemId === item.id;
            const openPrReason = !statusInfo?.push_enabled
              ? "Push is disabled on the server (FMC_GIT_PUSH_ENABLED + token required)"
              : !item.owner_repo
                ? "owner/repo required on this item"
                : item.status === "prepared" || item.status === "error"
                  ? "Execute the task into review before opening a draft PR"
                  : "Open a draft pull request (never auto-merged)";

            return (
              <Card
                key={item.id}
                data-testid="git-workflow-card"
                data-item-id={item.id}
                className="min-w-0 border-sky-400/15"
              >
                <CardHeader
                  title={<span className="break-words">{item.task_title || item.task_id}</span>}
                  description={
                    <span className="flex flex-wrap items-center gap-2 pt-0.5">
                      <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-sky-400/25 bg-sky-400/10 px-2 py-0.5 font-mono text-[11px] text-sky-200">
                        <span className="break-words">{item.branch_name}</span>
                      </span>
                      <span className="break-words text-xs text-muted">{item.repo_name}</span>
                    </span>
                  }
                  action={
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="sky" className="capitalize">
                        <span data-testid="git-workflow-status">{statusLabel(item.status)}</span>
                      </Badge>
                      <span
                        data-testid="git-ci-badge"
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${ciBadgeTone(item.ci_status)}`}
                      >
                        CI: {item.ci_status}
                      </span>
                    </div>
                  }
                />
                <CardBody className="min-w-0 space-y-3">
                  {item.error && <p className="break-words text-xs text-rose-300">{item.error}</p>}

                  {item.pr_url && (
                    <p className="break-words text-xs">
                      <a
                        href={item.pr_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-sky-300 underline underline-offset-2 hover:text-cyan-200"
                      >
                        <GitPullRequest className="h-3.5 w-3.5" aria-hidden />
                        Draft PR {item.pr_number ? `#${item.pr_number}` : ""}
                      </a>
                    </p>
                  )}

                  <details className="min-w-0 rounded-lg border border-line/15 bg-bg/40 px-3 py-2">
                    <summary className="cursor-pointer text-xs font-medium text-muted">
                      CLI output {item.last_output ? "(redacted)" : "(empty)"}
                    </summary>
                    <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-bg/70 p-2 font-mono text-[11px] leading-relaxed text-ink/90">
                      {item.last_output || "No output captured yet."}
                    </pre>
                  </details>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`git-tool-${item.id}`}>
                      Run tool for {item.task_title}
                    </label>
                    <select
                      id={`git-tool-${item.id}`}
                      data-testid={`git-run-tool-select-${item.id}`}
                      className="mc-select h-8 max-w-full px-2 text-xs"
                      value={toolByItem[item.id] || "claude"}
                      disabled={!enabled || busy}
                      onChange={(e) =>
                        setToolByItem((prev) => ({ ...prev, [item.id]: e.target.value as GitTool }))
                      }
                    >
                      {RUN_TOOLS.map((tool) => (
                        <option key={tool} value={tool}>
                          {tool}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="secondary"
                      data-testid={`git-execute-button-${item.id}`}
                      disabled={!actions.execute || busy}
                      onClick={() => void runItemAction(item, "execute")}
                    >
                      <Play className="h-3 w-3" aria-hidden />
                      Run
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="subtle"
                      data-testid={`git-open-pr-button-${item.id}`}
                      disabled={!actions.openPr || busy}
                      title={openPrReason}
                      onClick={() => void runItemAction(item, "open-pr")}
                    >
                      <GitPullRequest className="h-3 w-3" aria-hidden />
                      Draft PR
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      data-testid={`git-refresh-ci-button-${item.id}`}
                      disabled={!actions.refreshCi || busy}
                      onClick={() => void runItemAction(item, "refresh-ci")}
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden />
                      Refresh CI
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      data-testid={`git-delete-button-${item.id}`}
                      disabled={!enabled || busy || item.status === "executing"}
                      onClick={() => void runItemAction(item, "delete")}
                    >
                      <Trash2 className="h-3 w-3" aria-hidden />
                      Delete
                    </Button>
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
