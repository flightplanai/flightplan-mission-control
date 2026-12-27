"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  Download,
  LogOut,
  Plug,
  Save,
  Settings2,
  UserPlus,
  UserRound,
  Waypoints,
} from "lucide-react";
import { api, API_BASE } from "@/lib/api";
import { logout } from "@/lib/auth";
import { errorMessage, initials } from "@/lib/format";
import type { Settings, User } from "@/lib/types";
import { useAuth } from "@/components/AppShell";
import {
  Alert,
  Badge,
  Button,
  Card,
  ErrorState,
  Field,
  InlineCode,
  Input,
  LiveRegion,
  LoadingState,
  MetaItem,
  PageHeader,
  Select,
} from "@/components/ui";

export default function SettingsPage() {
  const { user } = useAuth();

  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const [provider, setProvider] = useState("");
  const [modelId, setModelId] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const exportWorkspace = async () => {
    if (exporting) return;
    setExporting(true);
    setRefreshError(null);
    try {
      const data = await api.workspace.export();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `flightplan-mission-control-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setStatus("Workspace export downloaded. Credentials and connector secrets were excluded.");
    } catch (err) {
      setRefreshError(errorMessage(err, "Could not export this workspace."));
    } finally {
      setExporting(false);
    }
  };

  const applySettings = (next: Settings) => {
    setSettings(next);
    setProvider(next.default_model_provider ?? "");
    setModelId(next.default_model_id ?? "");
  };

  const load = useCallback(async () => {
    setLoading(true);
    setRefreshError(null);
    try {
      const result = await api.settings.get();
      applySettings(result);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load settings."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const updated = await api.settings.update({
        default_model_provider: provider.trim() || null,
        default_model_id: modelId.trim() || null,
      });
      applySettings(updated);
      setSaved(true);
      setStatus("Model defaults saved.");
      window.setTimeout(() => setSaved(false), 4000);
    } catch (err) {
      setSaveError(errorMessage(err, "Could not save model defaults."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-testid="settings-page">
      <LiveRegion message={status} />

      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        description="Model defaults, session details and local account management."
        actions={
          <>
            {user?.role === "admin" && (
              <Button variant="secondary" onClick={() => void exportWorkspace()} loading={exporting}>
                <Download className="h-4 w-4" aria-hidden />
                Export workspace
              </Button>
            )}
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              Reload
            </Button>
          </>
        }
      />

      {loading && !settings ? (
        <LoadingState label="Loading settings" />
      ) : error && !settings ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : (
        <div className="space-y-4">
          {refreshError && <Alert tone="error">{refreshError}</Alert>}

          <div className="grid gap-4 lg:grid-cols-[1.45fr_1fr]">
            <Card className="overflow-hidden">
              <div className="flex items-center gap-2 border-b border-line/10 px-5 py-4">
                <Settings2 className="h-4 w-4 text-accent" aria-hidden />
                <div>
                  <h2 className="text-sm font-semibold tracking-tight text-ink">Model defaults</h2>
                  <p className="mt-0.5 text-xs text-faint">
                    Default model binding preferences applied where the server supports them.
                  </p>
                </div>
              </div>
              <form onSubmit={saveProfile} className="space-y-4 px-5 py-5" data-testid="settings-form">
                {saveError && (
                  <Alert tone="error" data-testid="settings-error">
                    {saveError}
                  </Alert>
                )}
                {saved && (
                  <Alert tone="success" className="flex items-center gap-2">
                    <Check className="h-4 w-4" aria-hidden />
                    Model defaults saved.
                  </Alert>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Default model provider" htmlFor="settings-provider" optional hint="For example flightplan, local_models or ollama.">
                    <Input
                      id="settings-provider"
                      data-testid="settings-default-provider"
                      value={provider}
                      onChange={(event) => setProvider(event.target.value)}
                      placeholder="local_models"
                      maxLength={80}
                    />
                  </Field>
                  <Field label="Default model ID" htmlFor="settings-model" optional hint="Used when an agent does not specify its own model.">
                    <Input
                      id="settings-model"
                      data-testid="settings-default-model"
                      value={modelId}
                      onChange={(event) => setModelId(event.target.value)}
                      placeholder="default"
                      maxLength={160}
                    />
                  </Field>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line/10 pt-4">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      if (settings) applySettings(settings);
                      setSaveError(null);
                    }}
                    disabled={saving}
                  >
                    Reset
                  </Button>
                  <Button type="submit" loading={saving} data-testid="settings-save">
                    {!saving && <Save className="h-4 w-4" aria-hidden />}
                    Save model defaults
                  </Button>
                </div>
              </form>
            </Card>

            <div className="space-y-4">
              <Card className="overflow-hidden">
                <div className="flex items-center gap-2 border-b border-line/10 px-5 py-4">
                  <UserRound className="h-4 w-4 text-accent" aria-hidden />
                  <h2 className="text-sm font-semibold tracking-tight text-ink">Local account</h2>
                </div>
                <div className="px-5 py-5">
                  {user ? (
                    <>
                      <div className="flex items-center gap-3">
                        <span className="flex h-11 w-11 items-center justify-center rounded-full border border-line/20 bg-raised text-sm font-semibold text-ink">
                          {initials(user.name || user.email)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink">{user.name || "Unnamed admin"}</p>
                          <p className="truncate text-xs text-muted">{user.email}</p>
                        </div>
                      </div>
                      <dl className="mt-4 grid gap-4 sm:grid-cols-2">
                        <MetaItem label="Role">
                          <Badge tone="accent" className="capitalize">
                            {user.role}
                          </Badge>
                        </MetaItem>
                        <MetaItem label="User ID">
                          <span className="break-all font-mono text-[11px]">{user.id}</span>
                        </MetaItem>
                      </dl>
                    </>
                  ) : (
                    <p className="text-sm text-muted">No account details available in this session.</p>
                  )}
                  <div className="mt-5 border-t border-line/10 pt-4">
                    <p className="text-xs leading-relaxed text-faint">
                      Sessions use a bearer token kept in this browser&apos;s local storage under{" "}
                      <InlineCode>fmc_token</InlineCode>. Signing out removes it from this device.
                    </p>
                    <Button
                      variant="secondary"
                      onClick={() => logout()}
                      className="mt-3"
                      data-testid="settings-sign-out"
                    >
                      <LogOut className="h-4 w-4" aria-hidden />
                      Sign out
                    </Button>
                  </div>
                </div>
              </Card>

              <Card className="px-5 py-4">
                <p className="mc-label mb-2">API connection</p>
                <p className="break-all font-mono text-xs text-ink">{API_BASE}</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  Override the endpoint at build time with <InlineCode>NEXT_PUBLIC_API_URL</InlineCode>. Requests are
                  authenticated with <InlineCode>Authorization: Bearer &lt;token&gt;</InlineCode>.
                </p>
              </Card>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="overflow-hidden">
              <div className="border-b border-line/10 px-5 py-4">
                <h2 className="text-sm font-semibold tracking-tight text-ink">Related configuration</h2>
                <p className="mt-0.5 text-xs text-faint">Where the other pieces live.</p>
              </div>
              <ul className="divide-y divide-line/10">
                {[
                  {
                    href: "/settings/integrations",
                    icon: Plug,
                    title: "Integrations",
                    body: "Connect FlightPlan routing, local models, artifact storage and hosting.",
                  },
                  {
                    href: "/settings/mcp",
                    icon: Waypoints,
                    title: "MCP access",
                    body: "Endpoint, tools and tokens for Model Context Protocol clients.",
                  },
                  {
                    href: "/settings/coordinator-integrations",
                    icon: Waypoints,
                    title: "ChatGPT Secure MCP Tunnel",
                    body: "Connect a private coordinator without exposing a public inbound port.",
                  },
                  {
                    href: "/docs",
                    icon: BookOpen,
                    title: "Documentation",
                    body: "Illustrated setup guides and step-by-step how-tos for Mission Control.",
                  },
                ].map((link) => {
                  const Icon = link.icon;
                  return (
                    <li key={link.href}>
                      <Link href={link.href} className="group flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-raised/40">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line/10 bg-raised/60 text-muted group-hover:text-accent">
                          <Icon className="h-4 w-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-ink">{link.title}</span>
                          <span className="block text-xs leading-relaxed text-faint">{link.body}</span>
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-faint group-hover:text-accent" aria-hidden />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Card>

            {user?.role === "admin" && <MembersAccessCard />}
          </div>
        </div>
      )}
    </div>
  );
}

function MembersAccessCard() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [creating, setCreating] = useState(false);

  const loadUsers = useCallback(async () => {
    setError(null);
    try {
      const result = await api.auth.users.list();
      setUsers(result.items ?? []);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const createUser = async (event: React.FormEvent) => {
    event.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const created = await api.auth.users.create({
        email: email.trim(),
        password,
        name: name.trim() || undefined,
        role,
      });
      setNotice(`Account created for ${created.email} (${created.role}).`);
      setName("");
      setEmail("");
      setPassword("");
      setRole("member");
      await loadUsers();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Card className="overflow-hidden lg:col-span-2" data-testid="members-access-card">
      <div className="border-b border-line/10 px-5 py-4">
        <h2 className="text-sm font-semibold tracking-tight text-ink">Members &amp; access</h2>
        <p className="mt-0.5 text-xs text-faint">Create separate accounts for teammates instead of sharing the admin login.</p>
      </div>
      <div className="grid gap-6 px-5 py-5 lg:grid-cols-2">
        <form onSubmit={createUser} className="space-y-3" data-testid="member-create-form">
          {error && <Alert tone="error">{error}</Alert>}
          {notice && <Alert tone="success">{notice}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" htmlFor="member-name">
              <Input id="member-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
            </Field>
            <Field label="Role" htmlFor="member-role">
              <Select id="member-role" value={role} onChange={(e) => setRole(e.target.value as "member" | "admin")}>
                <option value="member">member</option>
                <option value="admin">admin</option>
              </Select>
            </Field>
          </div>
          <Field label="Email" htmlFor="member-email" required>
            <Input id="member-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="off" />
          </Field>
          <Field label="Temporary password" htmlFor="member-password" hint="Minimum 8 characters. Share it securely." required>
            <Input id="member-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required autoComplete="new-password" />
          </Field>
          <Button type="submit" size="sm" loading={creating} data-testid="member-create-submit">
            <UserPlus className="h-3.5 w-3.5" aria-hidden />
            Create account
          </Button>
        </form>
        <div>
          <p className="mc-label mb-2">Existing accounts ({users.length})</p>
          {loading ? (
            <LoadingState label="Loading accounts" />
          ) : users.length === 0 ? (
            <p className="text-xs text-faint">No user accounts found.</p>
          ) : (
            <ul className="divide-y divide-line/10 rounded-xl border border-line/10">
              {users.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-ink">{u.name || u.email}</span>
                    <span className="block truncate text-xs text-faint">{u.email}</span>
                  </span>
                  <Badge tone={u.role === "admin" ? "accent" : "neutral"}>{u.role}</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}

