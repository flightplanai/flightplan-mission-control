"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { KeyRound, Plus, RefreshCw, RotateCcw, ShieldAlert, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, formatDateTime, formatRelative, shortId } from "@/lib/format";
import type { AgentToken } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  Field,
  Input,
  LiveRegion,
  LoadingState,
  Modal,
} from "@/components/ui";

export const TOKEN_SCOPES: Array<{ value: string; label: string; description: string }> = [
  { value: "tasks:read", label: "tasks:read", description: "Read tasks in accessible projects" },
  { value: "tasks:write", label: "tasks:write", description: "Create tasks and update status or results" },
  { value: "messages:read", label: "messages:read", description: "Read project and task chat" },
  { value: "messages:write", label: "messages:write", description: "Post messages as the agent" },
  { value: "approvals:request", label: "approvals:request", description: "Request human approval" },
  { value: "projects:read", label: "projects:read", description: "List projects and metadata" },
];

const DEFAULT_SCOPES = TOKEN_SCOPES.map((s) => s.value);

function tokenStatus(token: AgentToken): { label: string; tone: "accent" | "rose" | "amber" } {
  if (token.revoked_at) return { label: "revoked", tone: "rose" };
  if (token.expires_at && new Date(String(token.expires_at)).getTime() < Date.now()) {
    return { label: "expired", tone: "amber" };
  }
  return { label: "active", tone: "accent" };
}

export function TokenManager({
  agentId,
  agentName,
  title = "Access tokens",
  description = "Tokens authenticate this agent against the API and MCP endpoint. The secret is shown once at creation.",
  onChanged,
}: {
  agentId: string;
  agentName?: string;
  title?: string;
  description?: string;
  onChanged?: () => void;
}) {
  const idPrefix = useId().replace(/:/g, "");
  const [tokens, setTokens] = useState<AgentToken[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState<string[]>(DEFAULT_SCOPES);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [revealed, setRevealed] = useState<{ token: string; action: "created" | "rotated"; label?: string } | null>(null);

  const [rotateTarget, setRotateTarget] = useState<AgentToken | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AgentToken | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const result = await api.agents.tokens.list(agentId);
      setTokens(result.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load tokens."));
      setTokens((prev) => prev ?? []);
    } finally {
      setRefreshing(false);
    }
  }, [agentId]);

  useEffect(() => {
    setTokens(null);
    void load();
  }, [load]);

  const openCreate = () => {
    setLabel("");
    setScopes(DEFAULT_SCOPES);
    setFormError(null);
    setCreateOpen(true);
  };

  const toggleScope = (value: string) => {
    setScopes((prev) => (prev.includes(value) ? prev.filter((s) => s !== value) : [...prev, value]));
  };

  const submitCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (creating) return;
    if (!scopes.length) {
      setFormError("Select at least one scope.");
      return;
    }
    setCreating(true);
    setFormError(null);
    try {
      const created = await api.agents.tokens.create(agentId, {
        label: label.trim() || undefined,
        scopes,
      });
      const secret = String((created as { token?: unknown }).token ?? "");
      if (!secret) throw new Error("The API did not return a token secret.");
      setCreateOpen(false);
      setRevealed({ token: secret, action: "created", label: label.trim() || undefined });
      setStatus(`Token created${agentName ? ` for ${agentName}` : ""}.`);
      await load();
      onChanged?.();
    } catch (err) {
      setFormError(errorMessage(err, "Could not create the token."));
    } finally {
      setCreating(false);
    }
  };

  const confirmRotate = async () => {
    if (!rotateTarget || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const rotated = await api.agents.tokens.rotate(agentId, rotateTarget.id);
      const secret = String((rotated as { token?: unknown }).token ?? "");
      setRotateTarget(null);
      if (secret) {
        setRevealed({ token: secret, action: "rotated", label: rotateTarget.label ?? undefined });
      }
      setStatus("Token rotated. The previous secret no longer works.");
      await load();
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err, "Could not rotate the token."));
      setRotateTarget(null);
    } finally {
      setActionBusy(false);
    }
  };

  const confirmRevoke = async () => {
    if (!revokeTarget || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      await api.agents.tokens.revoke(agentId, revokeTarget.id);
      setRevokeTarget(null);
      setStatus("Token revoked.");
      await load();
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err, "Could not revoke the token."));
      setRevokeTarget(null);
    } finally {
      setActionBusy(false);
    }
  };

  const createId = `${idPrefix}-label`;
  const rotateLabel = rotateTarget?.label || (rotateTarget ? shortId(rotateTarget.id) : "");

  return (
    <div data-testid="token-manager">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/10 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight text-ink">{title}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={refreshing} aria-label="Refresh tokens">
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />
            Refresh
          </Button>
          <Button size="sm" onClick={openCreate} data-testid="token-create-button">
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Create token
          </Button>
        </div>
      </div>

      <div className="space-y-3 px-5 py-4">
        <LiveRegion message={status} />
        {error && (
          <Alert tone="error" data-testid="token-error">
            {error}
          </Alert>
        )}

        {tokens === null ? (
          <LoadingState label="Loading tokens" />
        ) : tokens.length === 0 ? (
          <EmptyState
            icon={<KeyRound className="h-5 w-5" aria-hidden />}
            title="No tokens yet"
            description="Create a scoped token so this agent can authenticate. You will only see the secret once."
            action={
              <Button size="sm" onClick={openCreate}>
                <Plus className="h-3.5 w-3.5" aria-hidden />
                Create token
              </Button>
            }
            className="py-8"
          />
        ) : (
          <ul className="space-y-2" data-testid="token-list">
            {tokens.map((token, index) => {
              const state = tokenStatus(token);
              const tokenId = token.id || `token-${index}`;
              const displayLabel = token.label || "Unnamed token";
              const lastFour = token.token_last_four || (typeof token.last_four === "string" ? token.last_four : null);
              return (
                <li
                  key={tokenId}
                  data-testid={`token-row-${tokenId}`}
                  className="flex flex-col gap-3 rounded-lg border border-line/15 bg-bg/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <KeyRound className="h-3.5 w-3.5 text-faint" aria-hidden />
                      <span className="text-sm font-medium text-ink">{displayLabel}</span>
                      <Badge tone={state.tone} dot>
                        {state.label}
                      </Badge>
                      {lastFour && (
                        <span className="font-mono text-[11px] text-muted">•••• {String(lastFour)}</span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-faint">
                      {Array.isArray(token.scopes) && token.scopes.length > 0 && (
                        <span className="font-mono text-muted">{token.scopes.join(" · ")}</span>
                      )}
                      {token.created_at && <span>created {formatDateTime(token.created_at)}</span>}
                      {token.last_used_at && <span>last used {formatRelative(token.last_used_at)}</span>}
                      {token.revoked_at && <span>revoked {formatDateTime(token.revoked_at)}</span>}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setRotateTarget(token)}
                      disabled={Boolean(token.revoked_at)}
                      data-testid={`token-rotate-button-${tokenId}`}
                      aria-label={`Rotate token ${displayLabel}`}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      Rotate
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => setRevokeTarget(token)}
                      disabled={Boolean(token.revoked_at)}
                      data-testid={`token-revoke-button-${tokenId}`}
                      aria-label={`Revoke token ${displayLabel}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      Revoke
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Create token */}
      <Modal
        open={createOpen}
        onClose={() => (creating ? undefined : setCreateOpen(false))}
        title={`Create token${agentName ? ` for ${agentName}` : ""}`}
        description="Choose the permissions this token should carry. You can rotate or revoke it at any time."
        busy={creating}
        testId="token-create-modal"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button type="submit" form={`${idPrefix}-form`} loading={creating} data-testid="token-submit">
              Create token
            </Button>
          </>
        }
      >
        <form id={`${idPrefix}-form`} onSubmit={submitCreate} className="space-y-4" data-testid="token-form">
          {formError && <Alert tone="error">{formError}</Alert>}
          <Field label="Label" htmlFor={createId} optional hint="A short note to recognize this token later, e.g. “laptop runner”.">
            <Input
              id={createId}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="laptop runner"
              maxLength={80}
              data-testid="token-label-input"
            />
          </Field>
          <fieldset>
            <legend className="mb-2 text-xs font-medium text-muted">Scopes</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {TOKEN_SCOPES.map((scope) => (
                <Checkbox
                  key={scope.value}
                  label={scope.label}
                  description={scope.description}
                  checked={scopes.includes(scope.value)}
                  onChange={() => toggleScope(scope.value)}
                  data-testid={`token-scope-${scope.value}`}
                />
              ))}
            </div>
            {!scopes.length && <p className="mt-2 text-xs text-rose-300">Select at least one scope.</p>}
          </fieldset>
        </form>
      </Modal>

      {/* One-time reveal */}
      <Modal
        open={revealed !== null}
        onClose={() => setRevealed(null)}
        title={revealed?.action === "rotated" ? "Token rotated" : "Token created"}
        description="Copy this secret now. For your security it will not be shown again after you close this dialog."
        testId="token-reveal"
        footer={
          <Button onClick={() => setRevealed(null)} data-testid="token-reveal-done">
            Done, I saved it
          </Button>
        }
      >
        <div className="space-y-4">
          <Alert tone="warning" className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              This is the only time the full token is displayed. Store it in a secret manager or your agent&apos;s
              environment as <code className="font-mono text-[12px]">FMC_AGENT_TOKEN</code>.
            </span>
          </Alert>
          <div>
            <p className="mc-label mb-1.5">Bearer token</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code
                data-testid="token-reveal-value"
                className="block min-w-0 flex-1 select-all break-all rounded-lg border border-accent/25 bg-bg/80 px-3 py-2.5 font-mono text-xs leading-relaxed text-accent"
              >
                {revealed?.token}
              </code>
              <CopyButton text={revealed?.token ?? ""} label="Copy token" testId="token-copy-button" className="sm:shrink-0" />
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={rotateTarget !== null}
        onClose={() => (actionBusy ? undefined : setRotateTarget(null))}
        title="Rotate this token?"
        description={
          <>
            <p>
              A new secret will be issued for <span className="text-ink">{rotateLabel}</span>. The current secret stops
              working immediately; the replacement keeps the same scopes.
            </p>
            <p className="mt-2 text-faint">The new secret is shown once after rotation.</p>
          </>
        }
        confirmLabel="Rotate token"
        tone="primary"
        loading={actionBusy}
        onConfirm={() => void confirmRotate()}
        testId="token-rotate-confirm"
        confirmTestId="token-rotate-confirm-button"
      />

      <ConfirmDialog
        open={revokeTarget !== null}
        onClose={() => (actionBusy ? undefined : setRevokeTarget(null))}
        title="Revoke this token?"
        description={
          <p>
            Requests using <span className="text-ink">{revokeTarget?.label || shortId(revokeTarget?.id)}</span> will be
            rejected immediately. This cannot be undone.
          </p>
        }
        confirmLabel="Revoke token"
        loading={actionBusy}
        onConfirm={() => void confirmRevoke()}
        testId="token-revoke-confirm"
        confirmTestId="token-revoke-confirm-button"
      />
    </div>
  );
}

export default TokenManager;
