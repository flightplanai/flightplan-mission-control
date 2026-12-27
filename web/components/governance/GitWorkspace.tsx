"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { FolderGit2, GitBranch, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useAuth } from "@/components/AppShell";
import { errorMessage, formatRelative } from "@/lib/format";
import {
  dirtyBadge,
  deriveRepoNameClient,
  gitStatusLabel,
  gitStatusTone,
  governanceApi,
  shortSha,
  validateRepoUrlClient,
  type GitBinding,
} from "@/lib/governance";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Modal,
  PageHeader,
} from "@/components/ui";

export function GitWorkspace() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const prefix = useId().replace(/:/g, "");

  const [items, setItems] = useState<GitBinding[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  const [editing, setEditing] = useState<GitBinding | null>(null);
  const [repoUrl, setRepoUrl] = useState("");
  const [repoName, setRepoName] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("main");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [removing, setRemoving] = useState<GitBinding | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await governanceApi.git.overview();
      setItems(res.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load Git overview."));
      setItems((prev) => prev ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const openEditor = (item: GitBinding) => {
    setEditing(item);
    setRepoUrl(item.repo_url || "");
    setRepoName(item.repo_name || "");
    setDefaultBranch(item.default_branch || "main");
    setFormError(null);
  };

  const submitBinding = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    setFormError(null);

    // Client-side secret guard: never send URLs containing passwords or tokens.
    const check = validateRepoUrlClient(repoUrl);
    if (!check.valid) {
      setFormError(check.error || "Enter a valid repository URL.");
      return;
    }

    setSaving(true);
    try {
      await governanceApi.git.saveProject(editing.project_id, {
        repo_url: repoUrl.trim(),
        ...(repoName.trim() ? { repo_name: repoName.trim() } : {}),
        default_branch: defaultBranch.trim() || "main",
      });
      setNotice(`Repository binding saved for ${editing.project_name || editing.project_id}.`);
      setEditing(null);
      await load();
    } catch (err) {
      setFormError(errorMessage(err, "Could not save repository binding."));
    } finally {
      setSaving(false);
    }
  };

  const confirmRemove = async () => {
    if (!removing) return;
    setDeleting(true);
    try {
      await governanceApi.git.deleteProject(removing.project_id);
      setNotice(`Removed repository binding for ${removing.project_name || removing.project_id}.`);
      setRemoving(null);
      await load();
    } catch (err) {
      setError(errorMessage(err, "Could not remove binding."));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div data-testid="git-page">
      <PageHeader
        eyebrow="Governance"
        title="Git"
        description="Project repository bindings and the branch, commit and working-tree state reported by agents."
        actions={
          <Button variant="secondary" onClick={() => void load()} disabled={loading} aria-label="Refresh Git overview">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />
            Refresh
          </Button>
        }
      />

      {!isAdmin && (
        <Alert tone="info" className="mb-4">
          An admin can connect a repository and edit Git bindings. Reported state is visible to operators.
        </Alert>
      )}
      {notice && <Alert tone="success" className="mb-4">{notice}</Alert>}
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}

      {loading && items === null ? (
        <LoadingState label="Loading Git bindings" />
      ) : !items || items.length === 0 ? (
        error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <EmptyState
            icon={<FolderGit2 className="h-5 w-5" aria-hidden />}
            title="No projects to bind"
            description="Create a project first, then connect its repository here."
          />
        )
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2" data-testid="git-project-list">
          {items.map((item) => {
            const dirty = dirtyBadge(item.dirty);
            const projectLabel = item.project_name || item.project_id;
            return (
              <Card key={item.project_id} data-testid={`git-card-${item.project_id}`}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/10 px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <GitBranch className="h-4 w-4 text-accent" aria-hidden />
                    <h2 className="text-base font-semibold text-ink">{projectLabel}</h2>
                    <Badge tone={item.configured ? "accent" : "neutral"}>
                      {item.configured ? "Configured" : "Not configured"}
                    </Badge>
                  </div>
                  <Badge tone={gitStatusTone(item.status)} dot>
                    {gitStatusLabel(item.status)}
                  </Badge>
                </div>
                <CardBody className="space-y-3">
                  {item.configured ? (
                    <>
                      <div>
                        <p className="mc-label">Repository URL</p>
                        <code className="mt-1 block break-all font-mono text-xs text-ink">{item.repo_url}</code>
                        <p className="mt-1 text-xs text-muted">
                          Repo <span className="font-mono text-ink">{item.repo_name}</span>
                          {" · "}Default branch <span className="font-mono text-ink">{item.default_branch}</span>
                        </p>
                      </div>
                      <dl className="grid grid-cols-2 gap-3 rounded-lg border border-line/15 bg-bg/40 p-3 text-xs">
                        <div>
                          <dt className="text-faint">Reported branch</dt>
                          <dd className="mt-0.5 break-all font-mono text-ink">{item.last_branch || "—"}</dd>
                        </div>
                        <div>
                          <dt className="text-faint">Commit</dt>
                          <dd className="mt-0.5 font-mono text-ink" title={item.last_commit_sha || undefined}>
                            <code>{shortSha(item.last_commit_sha)}</code>
                          </dd>
                        </div>
                        <div className="col-span-2">
                          <dt className="text-faint">Last commit subject</dt>
                          <dd className="mt-0.5 truncate text-ink" title={item.last_commit_subject || undefined}>
                            {item.last_commit_subject || "—"}
                          </dd>
                        </div>
                        <div className="flex items-center gap-2">
                          <dt className="text-faint">Working tree</dt>
                          <dd><Badge tone={dirty.tone}>{dirty.label}</Badge></dd>
                        </div>
                        <div>
                          <dt className="text-faint">Last reported</dt>
                          <dd className="mt-0.5 text-ink">{formatRelative(item.last_reported_at, now)}</dd>
                        </div>
                      </dl>
                    </>
                  ) : (
                    <p className="text-sm text-muted">
                      No repository bound yet. Agents reporting state for this project receive 404 until a binding is configured.
                    </p>
                  )}

                  {isAdmin ? (
                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      <Button variant="secondary" size="sm" onClick={() => openEditor(item)}>
                        {item.configured ? (
                          <><Pencil className="h-3.5 w-3.5" aria-hidden /> Edit binding</>
                        ) : (
                          <><Plus className="h-3.5 w-3.5" aria-hidden /> Connect repository</>
                        )}
                      </Button>
                      {item.configured && (
                        <Button variant="danger" size="sm" onClick={() => setRemoving(item)}>
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          Remove binding
                        </Button>
                      )}
                    </div>
                  ) : (
                    !item.configured && <p className="text-xs text-faint">An admin can connect a repository</p>
                  )}
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={editing !== null}
        onClose={() => !saving && setEditing(null)}
        title={editing?.configured ? `Edit binding — ${editing.project_name || editing.project_id}` : `Connect repository — ${editing?.project_name || ""}`}
        description="Bind the project's remote repository so agents can report branch and commit state."
        busy={saving}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button type="submit" form={`${prefix}-git-form`} loading={saving}>Save binding</Button>
          </>
        }
      >
        <form id={`${prefix}-git-form`} onSubmit={submitBinding} className="space-y-4">
          {formError && <Alert tone="error" data-testid="git-binding-error">{formError}</Alert>}
          <p className="rounded-lg border border-amber-400/25 bg-amber-400/[0.08] px-3 py-2 text-xs text-amber-100">
            Use the repository URL only. Never enter a password or access token.
          </p>
          <Field label="Repository URL" htmlFor={`${prefix}-url`} required hint="HTTPS, LAN HTTP (http://192.168…) or SSH (git@host:owner/repo.git).">
            <Input
              id={`${prefix}-url`}
              value={repoUrl}
              onChange={(e) => {
                setRepoUrl(e.target.value);
                if (!repoName && e.target.value) setRepoName(deriveRepoNameClient(e.target.value));
              }}
              placeholder="https://example.com/org/repo.git"
              maxLength={1000}
            />
          </Field>
          <Field label="Repository name" htmlFor={`${prefix}-name`} optional hint="Derived from the URL basename when left blank.">
            <Input id={`${prefix}-name`} value={repoName} onChange={(e) => setRepoName(e.target.value)} maxLength={200} />
          </Field>
          <Field label="Default branch" htmlFor={`${prefix}-branch`} required>
            <Input id={`${prefix}-branch`} value={defaultBranch} onChange={(e) => setDefaultBranch(e.target.value)} maxLength={200} />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={removing !== null}
        title={`Remove Git binding for ${removing?.project_name || ""}?`}
        description="Agents will receive 404 (Git binding not configured) on git reports until you connect it again."
        confirmLabel="Remove binding"
        loading={deleting}
        onConfirm={() => void confirmRemove()}
        onClose={() => !deleting && setRemoving(null)}
      />
    </div>
  );
}
