"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BookOpen, KeyRound, Plus, RefreshCw, Rocket, ShieldCheck } from "lucide-react";
import { useAuth } from "@/components/AppShell";
import { api } from "@/lib/api";
import { errorMessage, formatDateTime } from "@/lib/format";
import {
  AVAILABLE_AGENT_SCOPES,
  DEFAULT_RUNTIME_SCOPES,
  enrollmentStatusMeta,
  pairingClient,
  pairingCommand,
  type EnrollmentCodeCreated,
  type EnrollmentCodeItem,
} from "@/lib/pairingLaunch";
import type { Agent } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  CopyButton,
  EmptyState,
  Field,
  InlineCode,
  LiveRegion,
  LoadingState,
  PageHeader,
  Select,
  Input,
} from "@/components/ui";

const LINK_CLASS =
  "inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-line/25 bg-raised/60 px-3.5 text-xs font-medium text-ink transition-colors hover:border-line/40 hover:text-accent";

export default function ConnectPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const [agents, setAgents] = useState<Agent[]>([]);
  const [codes, setCodes] = useState<EnrollmentCodeItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [label, setLabel] = useState("");
  const [agentId, setAgentId] = useState("");
  const [scopes, setScopes] = useState<string[]>([...DEFAULT_RUNTIME_SCOPES]);
  const [ttlMinutes, setTtlMinutes] = useState("30");
  const [minting, setMinting] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [created, setCreated] = useState<EnrollmentCodeCreated | null>(null);
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const loadCodes = useCallback(async () => {
    const result = await pairingClient.listEnrollmentCodes({ limit: 100, offset: 0 });
    setCodes(result.items);
    setTotal(result.total);
  }, []);

  const load = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      await loadCodes();
    } catch (err) {
      setCodes((prev) => prev ?? []);
      setError(errorMessage(err, "Could not load enrollment codes."));
    }
    try {
      const result = await api.agents.list();
      setAgents(result.items);
    } catch {
      // Agent picker is optional; code history errors are reported above.
    } finally {
      setRefreshing(false);
    }
  }, [loadCodes]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  const toggleScope = (scope: string) => {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
    );
  };

  const mint = async (event: React.FormEvent) => {
    event.preventDefault();
    if (minting) return;
    setMinting(true);
    setError(null);
    try {
      const cleanLabel = label.trim();
      const result = await pairingClient.createEnrollmentCode({
        label: cleanLabel,
        ...(agentId ? { agent_id: agentId } : { name: cleanLabel || "Paired agent" }),
        scopes,
        ttl_minutes: Number(ttlMinutes),
      });
      setCreated(result);
      setNotice(`One-time code minted. It will not be shown again after you leave this page.`);
      await loadCodes();
    } catch (err) {
      setError(errorMessage(err, "Could not mint an enrollment code."));
    } finally {
      setMinting(false);
    }
  };

  const revoke = async (id: string) => {
    setRevokingId(id);
    setError(null);
    try {
      const updated = await pairingClient.revokeEnrollmentCode(id);
      setCodes((prev) => (prev ?? []).map((item) => (item.id === id ? updated : item)));
      setNotice(`Enrollment code ${updated.code_prefix} revoked.`);
    } catch (err) {
      setError(errorMessage(err, "Could not revoke the enrollment code."));
    } finally {
      setRevokingId(null);
    }
  };

  if (!isAdmin) {
    return (
      <div data-testid="connect-non-admin">
        <PageHeader
          eyebrow="Agent access"
          title="Connect an agent"
          description="Pair a local agent with a short-lived, single-use enrollment code."
          actions={
            <>
              <Link href="/onboarding" className={LINK_CLASS}>
                Setup guide
              </Link>
              <Link href="/launch" className={LINK_CLASS}>
                Launch wizard
              </Link>
            </>
          }
        />
        <Card>
          <CardBody className="space-y-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
              <div>
                <h2 className="text-base font-semibold text-ink">Admin permission required</h2>
                <p className="mt-1 text-sm leading-relaxed text-muted">
                  Only workspace admins can mint, view, or revoke enrollment codes because a claimed code
                  issues an agent bearer token. Ask an admin for a pairing code, or use the standalone
                  onboarding guide to configure an agent with a token issued to you.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/onboarding" className={LINK_CLASS}>
                Read onboarding guide
              </Link>
              <Link href="/launch" className={LINK_CLASS}>
                Choose an existing agent in Launch wizard
              </Link>
            </div>
          </CardBody>
        </Card>
      </div>
    );
  }

  const commandOrigin = origin || (typeof window !== "undefined" ? window.location.origin : "");
  const cliCommand = created ? pairingCommand(created.code, commandOrigin || "http://localhost:4100") : "";

  return (
    <div data-testid="connect-page">
      <PageHeader
        eyebrow="Fleet onboarding"
        title="Connect an agent"
        description="Mint a one-time pairing code, run one command on the agent host, and store the issued token with mode 0600."
        actions={
          <>
            <Link href="/onboarding" className={LINK_CLASS}>
              <BookOpen className="h-3.5 w-3.5" aria-hidden />
              Onboarding guide
            </Link>
            <Link href="/launch" className={LINK_CLASS}>
              <Rocket className="h-3.5 w-3.5" aria-hidden />
              Launch wizard
            </Link>
          </>
        }
      />

      <LiveRegion message={notice} />
      {notice && (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      )}
      {error && (
        <Alert tone="error" className="mb-4">
          {error}
        </Alert>
      )}

      {created && (
        <Card className="mb-6 border-accent/35" data-testid="one-time-code-card">
          <CardHeader
            title="Save this pairing code now"
            description="The raw code is shown only once and is never stored on the server. Expires at the exact time below."
            action={<CopyButton text={created.code} label="Copy code" testId="copy-enrollment-code" />}
          />
          <CardBody className="space-y-4">
            <code className="block break-all rounded-lg border border-accent/25 bg-bg/80 px-4 py-3 font-mono text-sm text-accent">
              {created.code}
            </code>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted">
              <span>
                Expires: <strong className="font-medium text-ink">{formatDateTime(created.expires_at)}</strong>
              </span>
              <span>
                Prefix: <InlineCode>{created.code_prefix}</InlineCode>
              </span>
              <span>Single use · rate limited claim endpoint</span>
            </div>
            <div>
              <p className="mb-2 text-xs font-medium text-muted">Run on the agent host</p>
              <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-line/15 bg-bg/70 p-3">
                <code className="min-w-0 flex-1 break-all font-mono text-xs text-ink">{cliCommand}</code>
                <CopyButton text={cliCommand} label="Copy command" testId="copy-pairing-command" />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-faint">
                The command claims the code without a login token and writes ~/.config/fmc/agent.json (0600).
              </p>
              <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
                Dismiss code
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
        <Card>
          <CardHeader title="Mint enrollment code" description="Safe runtime scopes are selected by default." />
          <CardBody>
            <form onSubmit={mint} className="space-y-4">
              <Field
                label="Label / new agent name"
                htmlFor="enrollment-label"
                hint={agentId ? "Used to identify the issued token." : "New agents get this name (or 'Paired agent')."}
              >
                <Input
                  id="enrollment-label"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  maxLength={200}
                  placeholder="e.g. mac-mini-worker"
                />
              </Field>

              <Field label="Bind to an existing agent" htmlFor="enrollment-agent" optional>
                <Select id="enrollment-agent" value={agentId} onChange={(event) => setAgentId(event.target.value)}>
                  <option value="">Create a new agent on claim</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name} ({agent.status})
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="Lifetime" htmlFor="enrollment-ttl">
                <Select id="enrollment-ttl" value={ttlMinutes} onChange={(event) => setTtlMinutes(event.target.value)}>
                  <option value="15">15 minutes</option>
                  <option value="30">30 minutes</option>
                  <option value="60">1 hour</option>
                  <option value="120">2 hours</option>
                  <option value="240">4 hours</option>
                  <option value="1440">24 hours</option>
                </Select>
              </Field>

              <div>
                <p className="mb-2 text-xs font-medium text-muted">Token scopes</p>
                <div className="grid gap-2 sm:grid-cols-1">
                  {AVAILABLE_AGENT_SCOPES.map((scope) => (
                    <Checkbox
                      key={scope}
                      label={scope}
                      checked={scopes.includes(scope)}
                      onChange={() => toggleScope(scope)}
                    />
                  ))}
                </div>
              </div>

              <Button type="submit" loading={minting} className="w-full" data-testid="mint-enrollment-code">
                <Plus className="h-4 w-4" aria-hidden />
                Generate one-time code
              </Button>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Recent enrollment codes"
            description={codes ? `${total} total codes · metadata only, never raw codes` : undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void load()} disabled={refreshing}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                Refresh
              </Button>
            }
          />
          <CardBody>
            {codes === null ? (
              <LoadingState label="Loading enrollment codes" />
            ) : codes.length === 0 ? (
              <EmptyState
                icon={<KeyRound className="h-5 w-5" aria-hidden />}
                title="No enrollment codes yet"
                description="Mint your first code on the left. Codes expire automatically at their TTL."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs" data-testid="enrollment-codes-table">
                  <thead>
                    <tr className="border-b border-line/15 text-muted">
                      <th className="px-2 py-2 font-medium">Prefix</th>
                      <th className="px-2 py-2 font-medium">Label</th>
                      <th className="px-2 py-2 font-medium">Status</th>
                      <th className="px-2 py-2 font-medium">Expires</th>
                      <th className="px-2 py-2 font-medium">Scopes</th>
                      <th className="px-2 py-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {codes.map((item) => {
                      const meta = enrollmentStatusMeta(item.status);
                      return (
                        <tr key={item.id} className="border-b border-line/10 last:border-0">
                          <td className="px-2 py-3 font-mono text-ink">{item.code_prefix}</td>
                          <td className="max-w-[160px] truncate px-2 py-3 text-muted">{item.label || "—"}</td>
                          <td className="px-2 py-3">
                            <Badge tone={meta.tone} dot>
                              {meta.label}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-2 py-3 text-muted">{formatDateTime(item.expires_at)}</td>
                          <td className="px-2 py-3 text-muted">{item.scopes.length}</td>
                          <td className="px-2 py-3 text-right">
                            {item.status === "active" && (
                              <Button
                                variant="danger"
                                size="sm"
                                loading={revokingId === item.id}
                                onClick={() => void revoke(item.id)}
                                data-testid={`revoke-code-${item.id}`}
                              >
                                Revoke
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
