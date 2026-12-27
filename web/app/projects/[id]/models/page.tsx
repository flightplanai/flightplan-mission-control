"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Cpu, KeyRound, Plus, RefreshCw, RotateCcw, Save, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, shortId } from "@/lib/format";
import type { Project } from "@/lib/types";
import {
  STANDARD_ROLES,
  buildModelPolicyPayload,
  effectiveSourceLabel,
  effectiveSourceTone,
  formatEffectivePreview,
  memoryModelsApi,
  providerLabel,
  validateRoleName,
  type EffectiveModelPolicy,
  type ProjectModelPolicy,
  type ProviderProfile,
  type RoleOverride,
} from "@/lib/memoryModels";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  ErrorState,
  Field,
  Input,
  LiveRegion,
  LoadingState,
  PageHeader,
  Select,
} from "@/components/ui";

interface RoleDraft {
  provider: string;
  model: string;
  base_url: string;
  credential_profile_id: string;
}

function emptyRoleDraft(): RoleDraft {
  return { provider: "", model: "", base_url: "", credential_profile_id: "" };
}

function fromPolicyOverrides(overrides: Record<string, RoleOverride> | undefined): Record<string, RoleDraft> {
  const out: Record<string, RoleDraft> = {
    coordinator: emptyRoleDraft(),
    worker: emptyRoleDraft(),
    reviewer: emptyRoleDraft(),
  };
  for (const [role, cfg] of Object.entries(overrides ?? {})) {
    out[role] = {
      provider: cfg.provider ?? "",
      model: cfg.model ?? "",
      base_url: cfg.base_url ?? "",
      credential_profile_id: cfg.credential_profile_id ?? "",
    };
  }
  return out;
}

export default function ProjectModelsPage() {
  const params = useParams<{ id: string }>();
  const rawId = params?.id;
  const projectId = Array.isArray(rawId) ? rawId[0] : (rawId ?? "");

  const [project, setProject] = useState<Project | null>(null);
  const [policy, setPolicy] = useState<ProjectModelPolicy | null>(null);
  const [profiles, setProfiles] = useState<ProviderProfile[]>([]);
  const [profilesNote, setProfilesNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [defaultProvider, setDefaultProvider] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [defaultProfileId, setDefaultProfileId] = useState("");
  const [roles, setRoles] = useState<Record<string, RoleDraft>>(() => fromPolicyOverrides(undefined));

  const [newRoleName, setNewRoleName] = useState("");
  const [roleAddError, setRoleAddError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);

  const [effective, setEffective] = useState<EffectiveModelPolicy[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const applyPolicy = useCallback((p: ProjectModelPolicy) => {
    setPolicy(p);
    setDefaultProvider(p.default_provider ?? "");
    setDefaultModel(p.default_model ?? "");
    setDefaultProfileId(p.credential_profile_id ?? "");
    setRoles(fromPolicyOverrides(p.role_overrides));
  }, []);

  const loadEffective = useCallback(async () => {
    if (!projectId) return;
    setPreviewLoading(true);
    try {
      const results = await Promise.all(
        STANDARD_ROLES.map((role) => memoryModelsApi.modelPolicy.effective(projectId, { role })),
      );
      setEffective(results);
      setPreviewError(null);
    } catch (err) {
      setPreviewError(errorMessage(err, "Could not resolve effective models."));
    } finally {
      setPreviewLoading(false);
    }
  }, [projectId]);

  const loadAll = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const [proj, pol] = await Promise.all([
        api.projects.get(projectId),
        memoryModelsApi.modelPolicy.get(projectId),
      ]);
      setProject(proj);
      applyPolicy(pol);
      setError(null);
      try {
        const profResult = await memoryModelsApi.providerProfiles.list();
        setProfiles(profResult.items);
        setProfilesNote(null);
      } catch {
        setProfiles([]);
        setProfilesNote("Provider profiles are managed by admins");
      }
    } catch (err) {
      setError(errorMessage(err, "Could not load project model policy."));
    } finally {
      setLoading(false);
    }
  }, [projectId, applyPolicy]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    void loadEffective();
  }, [loadEffective]);

  const roleNames = useMemo(() => {
    const base: string[] = [...STANDARD_ROLES];
    for (const key of Object.keys(roles)) {
      if (!base.includes(key)) base.push(key);
    }
    return base;
  }, [roles]);

  const knownProfileIds = useMemo(() => new Set(profiles.map((p) => p.id)), [profiles]);

  const profileOptions = (currentId: string) => {
    const opts = profiles.map((p) => (
      <option key={p.id} value={p.id}>
        {p.label} ({providerLabel(p.provider)})
      </option>
    ));
    if (currentId && !knownProfileIds.has(currentId)) {
      opts.unshift(
        <option key={currentId} value={currentId}>
          Saved profile {shortId(currentId)}
        </option>,
      );
    }
    return opts;
  };

  const updateRole = (role: string, field: keyof RoleDraft, value: string) => {
    setRoles((prev) => ({
      ...prev,
      [role]: { ...(prev[role] ?? emptyRoleDraft()), [field]: value },
    }));
  };

  const addCustomRole = () => {
    const role = newRoleName.trim();
    if (!validateRoleName(role)) {
      setRoleAddError("Role must be 1–40 alphanumeric, hyphen, or underscore characters.");
      return;
    }
    if (roles[role]) {
      setRoleAddError("That role row already exists.");
      return;
    }
    setRoles((prev) => ({ ...prev, [role]: emptyRoleDraft() }));
    setNewRoleName("");
    setRoleAddError(null);
  };

  const removeRole = (role: string) => {
    setRoles((prev) => {
      const next = { ...prev };
      delete next[role];
      return next;
    });
  };

  const save = async () => {
    if (saving || !projectId) return;
    setSaving(true);
    setSaveError(null);
    try {
      const payload = buildModelPolicyPayload({
        default_provider: defaultProvider,
        default_model: defaultModel,
        credential_profile_id: defaultProfileId,
        role_overrides: roles,
      });
      const updated = await memoryModelsApi.modelPolicy.put(projectId, payload);
      applyPolicy(updated);
      setNotice("Project model policy saved.");
      await loadEffective();
    } catch (err) {
      setSaveError(errorMessage(err, "Could not save model policy."));
    } finally {
      setSaving(false);
    }
  };

  const resetDefaults = async () => {
    if (resetBusy) return;
    setResetBusy(true);
    try {
      const cleared = await memoryModelsApi.modelPolicy.reset(projectId);
      applyPolicy(cleared);
      setNotice("Model policy reset to instance/agent defaults.");
      setResetOpen(false);
      await loadEffective();
    } catch (err) {
      setSaveError(errorMessage(err, "Could not reset model policy."));
      setResetOpen(false);
    } finally {
      setResetBusy(false);
    }
  };

  if (loading) {
    return <LoadingState label="Loading project model policy" />;
  }

  if (error || !project) {
    return (
      <div className="space-y-4">
        <ErrorState message={error || "Project not found."} onRetry={() => void loadAll()} retryLabel="Retry" />
        <Link href="/projects" className="text-sm text-accent hover:underline">
          Back to projects
        </Link>
      </div>
    );
  }

  return (
    <div data-testid="project-models-page">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link href={`/projects/${project.id}`} className="inline-flex items-center gap-1.5 text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to {project.name}
        </Link>
        <Link href="/settings/providers" className="inline-flex items-center gap-1.5 text-accent hover:underline">
          <KeyRound className="h-3.5 w-3.5" aria-hidden />
          Edit providers
        </Link>
      </div>

      <PageHeader
        eyebrow="Project settings"
        title={`Models · ${project.name}`}
        description="Set project-wide model defaults and per-role overrides. Blank role fields inherit the project default."
        actions={
          <>
            <Button variant="secondary" onClick={() => setResetOpen(true)}>
              <RotateCcw className="h-4 w-4" aria-hidden />
              Reset to defaults
            </Button>
            <Button onClick={() => void save()} loading={saving} data-testid="save-model-policy">
              <Save className="h-4 w-4" aria-hidden />
              Save policy
            </Button>
          </>
        }
      />

      <LiveRegion message={notice} />
      {notice && <Alert tone="success" className="mb-4">{notice}</Alert>}
      {saveError && <Alert tone="error" className="mb-4">{saveError}</Alert>}
      {profilesNote && <Alert tone="info" className="mb-4">{profilesNote}</Alert>}

      <Card className="mb-6">
        <CardHeader
          title="Project default model"
          description="Used for any role without a model/provider override, and fills partial role overrides."
        />
        <CardBody className="grid gap-4 md:grid-cols-3">
          <Field label="Default provider" htmlFor="default-provider" optional hint="e.g. openai, anthropic, kimi, openrouter">
            <Input
              id="default-provider"
              value={defaultProvider}
              maxLength={64}
              onChange={(e) => setDefaultProvider(e.target.value)}
              placeholder="Inherit agent/instance provider"
            />
          </Field>
          <Field label="Default model" htmlFor="default-model" optional hint="Model id sent to the provider.">
            <Input
              id="default-model"
              value={defaultModel}
              maxLength={200}
              onChange={(e) => setDefaultModel(e.target.value)}
              placeholder="e.g. gpt-4o-mini"
            />
          </Field>
          <Field label="Credential profile" htmlFor="default-profile" optional>
            <Select id="default-profile" value={defaultProfileId} onChange={(e) => setDefaultProfileId(e.target.value)}>
              <option value="">None (use provider default)</option>
              {profileOptions(defaultProfileId)}
            </Select>
          </Field>
        </CardBody>
      </Card>

      <Card className="mb-6">
        <CardHeader
          title="Role overrides"
          description="Leave a field blank to inherit the project default. Roles use names like coordinator, worker, reviewer, or custom agent roles."
          action={
            <Button size="sm" variant="secondary" onClick={() => void save()} loading={saving}>
              Save overrides
            </Button>
          }
        />
        <CardBody className="space-y-5">
          {roleNames.map((role) => {
            const draft = roles[role] ?? emptyRoleDraft();
            return (
              <div key={role} className="rounded-xl border border-line/15 bg-bg/30 p-4" data-testid={`role-row-${role}`}>
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-medium text-ink">{role}</span>
                    <Badge tone={STANDARD_ROLES.includes(role as (typeof STANDARD_ROLES)[number]) ? "accent" : "neutral"}>
                      {STANDARD_ROLES.includes(role as (typeof STANDARD_ROLES)[number]) ? "standard role" : "custom role"}
                    </Badge>
                  </div>
                  {!(STANDARD_ROLES as readonly string[]).includes(role) && (
                    <Button variant="ghost" size="sm" onClick={() => removeRole(role)}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Remove
                    </Button>
                  )}
                </div>

                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <Field label="Provider" htmlFor={`role-${role}-provider`}>
                    <Input
                      id={`role-${role}-provider`}
                      value={draft.provider}
                      maxLength={64}
                      placeholder="Inherit default"
                      onChange={(e) => updateRole(role, "provider", e.target.value)}
                    />
                  </Field>
                  <Field label="Model" htmlFor={`role-${role}-model`}>
                    <Input
                      id={`role-${role}-model`}
                      value={draft.model}
                      maxLength={200}
                      placeholder="Inherit default"
                      onChange={(e) => updateRole(role, "model", e.target.value)}
                    />
                  </Field>
                  <Field label="Base URL" htmlFor={`role-${role}-base-url`}>
                    <Input
                      id={`role-${role}-base-url`}
                      value={draft.base_url}
                      maxLength={500}
                      placeholder="Profile / provider URL"
                      onChange={(e) => updateRole(role, "base_url", e.target.value)}
                      spellCheck={false}
                    />
                  </Field>
                  <Field label="Credential profile" htmlFor={`role-${role}-profile`}>
                    <Select
                      id={`role-${role}-profile`}
                      value={draft.credential_profile_id}
                      onChange={(e) => updateRole(role, "credential_profile_id", e.target.value)}
                    >
                      <option value="">Inherit project profile</option>
                      {profileOptions(draft.credential_profile_id)}
                    </Select>
                  </Field>
                </div>
              </div>
            );
          })}

          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-dashed border-line/20 p-4">
            <Field
              label="Add custom role"
              htmlFor="new-role-name"
              error={roleAddError}
              className="min-w-[240px] flex-1"
            >
              <Input
                id="new-role-name"
                value={newRoleName}
                maxLength={40}
                placeholder="e.g. researcher or qa_lead"
                onChange={(e) => {
                  setNewRoleName(e.target.value);
                  setRoleAddError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustomRole();
                  }
                }}
              />
            </Field>
            <Button variant="secondary" onClick={addCustomRole} disabled={!validateRoleName(newRoleName.trim())}>
              <Plus className="h-4 w-4" aria-hidden />
              Add role
            </Button>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title={
            <span className="inline-flex items-center gap-2">
              <Cpu className="h-4 w-4 text-accent" aria-hidden />
              Effective model preview
            </span>
          }
          description="Live resolution from GET model-policy/effective (role override → project default → agent model → instance default). No secrets are returned."
          action={
            <Button variant="ghost" size="sm" onClick={() => void loadEffective()} disabled={previewLoading}>
              <RefreshCw className={`h-3.5 w-3.5 ${previewLoading ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />
              Refresh
            </Button>
          }
        />
        <CardBody>
          {previewError ? (
            <Alert tone="error">{previewError}</Alert>
          ) : (
            <div className="grid gap-3 md:grid-cols-3">
              {STANDARD_ROLES.map((role, idx) => {
                const eff = effective[idx];
                return (
                  <div key={role} className="rounded-lg border border-line/15 bg-raised/40 p-4" data-testid={`effective-${role}`}>
                    <p className="font-mono text-xs text-muted">{role}</p>
                    <p className="mt-2 break-words text-sm font-semibold text-ink">
                      {eff ? formatEffectivePreview(eff) : "—"}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Badge tone={effectiveSourceTone(eff?.source)}>{effectiveSourceLabel(eff?.source)}</Badge>
                    </div>
                    {eff?.base_url && <p className="mt-2 break-all font-mono text-[11px] text-faint">{eff.base_url}</p>}
                    {policy?.updated_at && (
                      <p className="mt-1 text-[11px] text-faint">Policy last saved {policy.updated_at.slice(0, 10)}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardBody>
      </Card>

      <ConfirmDialog
        open={resetOpen}
        title="Reset project model policy?"
        description="All project defaults and role overrides for this project will be cleared. Agents will fall back to their own or instance default models."
        confirmLabel="Reset to defaults"
        onConfirm={() => void resetDefaults()}
        onClose={() => setResetOpen(false)}
        loading={resetBusy}
      />
    </div>
  );
}
