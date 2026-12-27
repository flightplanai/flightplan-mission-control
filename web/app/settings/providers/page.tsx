"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Pencil, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { errorMessage, formatDateTime } from "@/lib/format";
import { useAuth } from "@/components/AppShell";
import {
  DEFAULT_PROVIDER_BASE_URLS,
  PROVIDER_LABELS,
  PROVIDER_NAMES,
  baseUrlError,
  maskSecretHint,
  memoryModelsApi,
  providerLabel,
  type ProviderName,
  type ProviderProfile,
} from "@/lib/memoryModels";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LiveRegion,
  LoadingState,
  Modal,
  PageHeader,
  Select,
} from "@/components/ui";

export default function ProviderProfilesPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const [profiles, setProfiles] = useState<ProviderProfile[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create form state (secret is password-only and wiped immediately on success).
  const [newProvider, setNewProvider] = useState<ProviderName>("openai");
  const [newLabel, setNewLabel] = useState("");
  const [newSecret, setNewSecret] = useState("");
  const [newBaseUrl, setNewBaseUrl] = useState<string>(DEFAULT_PROVIDER_BASE_URLS.openai);
  const [newModelId, setNewModelId] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Edit modal state
  const [editing, setEditing] = useState<ProviderProfile | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editBaseUrl, setEditBaseUrl] = useState("");
  const [editModelId, setEditModelId] = useState("");
  const [editSecret, setEditSecret] = useState("");
  const [editClearSecret, setEditClearSecret] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [deleting, setDeleting] = useState<ProviderProfile | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const result = await memoryModelsApi.providerProfiles.list();
      setProfiles(result.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load provider profiles."));
      setProfiles((prev) => prev ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const onProviderChange = (provider: ProviderName) => {
    setNewProvider(provider);
    setNewBaseUrl(DEFAULT_PROVIDER_BASE_URLS[provider]);
    setCreateError(null);
  };

  const submitCreate = async () => {
    const label = newLabel.trim();
    const secret = newSecret.trim();
    const urlError = baseUrlError(newBaseUrl);
    if (!label) {
      setCreateError("Label is required.");
      return;
    }
    if (urlError) {
      setCreateError(urlError);
      return;
    }
    if (!secret && newProvider !== "local_models" && newProvider !== "custom") {
      setCreateError("An API key is required for this provider.");
      return;
    }
    if (createBusy) return;
    setCreateBusy(true);
    setCreateError(null);
    try {
      await memoryModelsApi.providerProfiles.create({
        label,
        provider: newProvider,
        secret,
        base_url: newBaseUrl.trim() || DEFAULT_PROVIDER_BASE_URLS[newProvider],
        model_id: newModelId.trim() || null,
      });
      // Immediately wipe secret from client state — never retain after submit.
      setNewSecret("");
      setNewLabel("");
      setNewModelId("");
      setNotice("Provider profile saved. The secret is stored write-only and cannot be read back.");
      await load(false);
    } catch (err) {
      setNewSecret("");
      setCreateError(errorMessage(err, "Could not save provider profile."));
    } finally {
      setCreateBusy(false);
    }
  };

  const openEdit = (profile: ProviderProfile) => {
    setEditing(profile);
    setEditLabel(profile.label);
    setEditBaseUrl(profile.base_url);
    setEditModelId(profile.model_id);
    setEditSecret("");
    setEditClearSecret(false);
    setEditError(null);
  };

  const submitEdit = async () => {
    if (!editing || editBusy) return;
    const urlError = baseUrlError(editBaseUrl);
    if (!editLabel.trim()) {
      setEditError("Label is required.");
      return;
    }
    if (urlError) {
      setEditError(urlError);
      return;
    }
    setEditBusy(true);
    setEditError(null);
    const patch: Parameters<typeof memoryModelsApi.providerProfiles.update>[1] = {
      label: editLabel.trim(),
      base_url: editBaseUrl.trim() || DEFAULT_PROVIDER_BASE_URLS[(editing.provider as ProviderName) in DEFAULT_PROVIDER_BASE_URLS ? (editing.provider as ProviderName) : "custom"],
      model_id: editModelId.trim(),
    };
    if (editSecret.trim()) patch.secret = editSecret.trim();
    if (editClearSecret) patch.clear_secret = true;

    try {
      await memoryModelsApi.providerProfiles.update(editing.id, patch);
      setEditSecret("");
      setNotice("Provider profile updated.");
      setEditing(null);
      await load(false);
    } catch (err) {
      setEditSecret("");
      setEditError(errorMessage(err, "Could not update provider profile."));
    } finally {
      setEditBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await memoryModelsApi.providerProfiles.remove(deleting.id);
      setNotice(`Deleted profile “${deleting.label}”. Project policies referencing it now inherit defaults.`);
      setDeleting(null);
      await load(false);
    } catch (err) {
      setError(errorMessage(err, "Could not delete provider profile."));
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div data-testid="providers-page">
      <PageHeader
        eyebrow="Settings"
        title="Provider keys"
        description="Named BYOK credentials your workspace and project model policies can reference."
        actions={
          <Button variant="secondary" onClick={() => void load(false)} aria-label="Refresh provider profiles">
            <RefreshCw className="h-4 w-4" aria-hidden />
            Refresh
          </Button>
        }
      />

      <LiveRegion message={notice} />
      {notice && <Alert tone="success" className="mb-4">{notice}</Alert>}

      <Alert tone="info" className="mb-4">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
          <p>
            Keys are stored locally in your Mission Control database and never returned by list APIs.
            Only the last 4 characters are shown after saving.
          </p>
        </div>
      </Alert>

      {!isAdmin && user && (
        <Alert tone="warning" className="mb-4">
          Only administrators can add, edit, rotate, or delete provider keys. Members can view saved profile labels and key hints for reference.
        </Alert>
      )}

      {error && (
        <div className="mb-4">
          <ErrorState message={error} onRetry={() => void load(true)} retryLabel="Retry" />
        </div>
      )}

      {isAdmin && (
        <Card className="mb-6">
          <CardHeader
            title={
              <span className="inline-flex items-center gap-2">
                <Plus className="h-4 w-4 text-accent" aria-hidden />
                Add provider credential profile
              </span>
            }
            description="Give the key a memorable label, e.g. “OpenAI — production” or “Ollama workstation”."
          />
          <CardBody className="space-y-4">
            {createError && <Alert tone="error">{createError}</Alert>}
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Provider" htmlFor="new-profile-provider">
                <Select
                  id="new-profile-provider"
                  value={newProvider}
                  onChange={(e) => onProviderChange(e.target.value as ProviderName)}
                >
                  {PROVIDER_NAMES.map((p) => (
                    <option key={p} value={p}>
                      {PROVIDER_LABELS[p]}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="Label" htmlFor="new-profile-label" required>
                <Input
                  id="new-profile-label"
                  maxLength={120}
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="e.g. Primary workspace key"
                />
              </Field>

              <Field
                label="API key / secret"
                htmlFor="new-profile-secret"
                required={newProvider !== "local_models" && newProvider !== "custom"}
                hint={newProvider === "local_models" || newProvider === "custom" ? "Optional for local endpoints without authentication." : "Stored write-only. Never displayed after saving."}
              >
                <Input
                  id="new-profile-secret"
                  type="password"
                  autoComplete="off"
                  value={newSecret}
                  onChange={(e) => setNewSecret(e.target.value)}
                  placeholder={newProvider === "local_models" || newProvider === "custom" ? "Optional API key" : "sk-…"}
                />
              </Field>

              <Field label="Default model" htmlFor="new-profile-model" optional hint="Optional model id agents should use by default with this credential.">
                <Input
                  id="new-profile-model"
                  maxLength={200}
                  value={newModelId}
                  onChange={(e) => setNewModelId(e.target.value)}
                  placeholder="e.g. gpt-4o-mini"
                />
              </Field>
            </div>

            <Field label="Base URL" htmlFor="new-profile-base-url" hint="Pre-filled with the provider default; override for proxies or local endpoints.">
              <Input
                id="new-profile-base-url"
                value={newBaseUrl}
                onChange={(e) => setNewBaseUrl(e.target.value)}
                spellCheck={false}
              />
            </Field>

            <div className="flex justify-end">
              <Button onClick={() => void submitCreate()} loading={createBusy} data-testid="create-profile-button">
                <KeyRound className="h-4 w-4" aria-hidden />
                Save profile
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      {loading ? (
        <LoadingState label="Loading provider profiles" />
      ) : (
        <div className="space-y-4">
          {PROVIDER_NAMES.map((providerName) => {
            const rows = (profiles ?? []).filter((p) => p.provider === providerName);
            return (
              <Card key={providerName} data-testid={`provider-card-${providerName}`}>
                <CardHeader
                  title={providerLabel(providerName)}
                  description={`Default endpoint: ${DEFAULT_PROVIDER_BASE_URLS[providerName]}`}
                  action={
                    <Badge tone={rows.length > 0 ? "accent" : "neutral"}>
                      {rows.length} {rows.length === 1 ? "profile" : "profiles"}
                    </Badge>
                  }
                />
                <CardBody>
                  {rows.length === 0 ? (
                    <p className="text-sm text-muted">No {providerLabel(providerName)} credential profiles saved yet.</p>
                  ) : (
                    <ul className="divide-y divide-line/10">
                      {rows.map((profile) => (
                        <li key={profile.id} className="flex flex-wrap items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-ink">{profile.label}</span>
                              {profile.has_secret ? (
                                <span className="inline-flex items-center rounded-md border border-line/20 bg-bg/70 px-2 py-0.5 font-mono text-xs text-muted">
                                  {maskSecretHint(profile.secret_last_four)}
                                </span>
                              ) : (
                                <Badge tone="neutral">No key stored</Badge>
                              )}
                            </div>
                            <p className="break-all font-mono text-xs text-muted">
                              {profile.base_url || "—"}
                              {profile.model_id ? ` · model: ${profile.model_id}` : ""}
                            </p>
                            <p className="text-[11px] text-faint">Updated {formatDateTime(profile.updated_at)}</p>
                          </div>

                          {isAdmin && (
                            <div className="flex items-center gap-2">
                              <Button variant="secondary" size="sm" onClick={() => openEdit(profile)}>
                                <Pencil className="h-3.5 w-3.5" aria-hidden />
                                Edit
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeleting(profile)}
                                className="text-rose-300 hover:text-rose-200"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                Delete
                              </Button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </CardBody>
              </Card>
            );
          })}

          {(profiles ?? []).some((p) => !(PROVIDER_NAMES as string[]).includes(p.provider)) && (
            <Card>
              <CardHeader title="Other profiles" />
              <CardBody>
                <ul className="space-y-2 text-sm text-ink">
                  {(profiles ?? [])
                    .filter((p) => !(PROVIDER_NAMES as string[]).includes(p.provider))
                    .map((p) => (
                      <li key={p.id}>
                        {p.label} · {maskSecretHint(p.has_secret ? p.secret_last_four : "")}
                      </li>
                    ))}
                </ul>
              </CardBody>
            </Card>
          )}

          {(profiles ?? []).length === 0 && (
            <EmptyState
              icon={<KeyRound className="h-5 w-5" aria-hidden />}
              title="No provider profiles saved"
              description={isAdmin ? "Add your first API key above to reuse it across project model policies." : "An administrator has not configured any provider keys yet."}
            />
          )}
        </div>
      )}

      <Modal
        open={Boolean(editing)}
        onClose={() => {
          setEditSecret("");
          setEditing(null);
        }}
        title={editing ? `Edit ${editing.label}` : "Edit profile"}
        description="Only fields you change are updated. Leave the secret blank to keep the existing key."
        busy={editBusy}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setEditSecret("");
                setEditing(null);
              }}
              disabled={editBusy}
            >
              Cancel
            </Button>
            <Button onClick={() => void submitEdit()} loading={editBusy}>
              Save changes
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {editError && <Alert tone="error">{editError}</Alert>}
          <Field label="Label" htmlFor="edit-profile-label" required>
            <Input id="edit-profile-label" value={editLabel} onChange={(e) => setEditLabel(e.target.value)} maxLength={120} />
          </Field>
          <Field label="Base URL" htmlFor="edit-profile-base-url">
            <Input id="edit-profile-base-url" value={editBaseUrl} onChange={(e) => setEditBaseUrl(e.target.value)} spellCheck={false} />
          </Field>
          <Field label="Default model" htmlFor="edit-profile-model" optional>
            <Input id="edit-profile-model" value={editModelId} onChange={(e) => setEditModelId(e.target.value)} maxLength={200} />
          </Field>
          <Field
            label="Replace key"
            htmlFor="edit-profile-secret"
            hint={editing?.has_secret ? "A key is already stored (only its last 4 characters are shown)." : "No key is currently stored on this profile."}
          >
            <Input
              id="edit-profile-secret"
              type="password"
              autoComplete="off"
              placeholder="Leave blank to keep existing secret"
              value={editSecret}
              onChange={(e) => setEditSecret(e.target.value)}
            />
          </Field>
          {editing && (editing.provider === "local_models" || editing.provider === "custom") && (
            <Checkbox
              label="Clear stored key"
              checked={editClearSecret}
              onChange={(e) => setEditClearSecret(e.target.checked)}
            />
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete provider profile?"
        description="The stored key is removed from Mission Control and cleared from project model policies that reference it. Update your provider dashboard separately to revoke the key itself."
        confirmLabel="Delete profile"
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleting(null)}
        loading={deleteBusy}
      />
    </div>
  );
}
