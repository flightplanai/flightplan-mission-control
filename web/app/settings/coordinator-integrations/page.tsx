"use client";

import Link from "next/link";
import { useState } from "react";
import { ExternalLink, KeyRound, PlugZap, ShieldCheck, Waypoints } from "lucide-react";
import { API_BASE, api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import type { McpInfo } from "@/lib/types";
import { Alert, Badge, Button, Card, CopyButton, PageHeader } from "@/components/ui";

function CodeBlock({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border border-line/15 bg-bg/70 p-3"><div className="mb-2 flex items-center justify-between gap-2"><span className="mc-label">{label}</span><CopyButton text={value} label="Copy" /></div><pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-ink/85">{value}</pre></div>;
}

export default function CoordinatorIntegrationsPage() {
  const endpoint = `${API_BASE}/api/mc/mcp`;
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ info: McpInfo; latencyMs: number } | null>(null);

  const testConnection = async () => {
    if (testing) return;
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    const started = performance.now();
    try {
      const info = await api.mcp.info();
      const response = await api.mcp.rpc({ jsonrpc: "2.0", id: `panel-${Date.now()}`, method: "ping" });
      if (response.error || !response.result) throw new Error(response.error?.message || "MCP ping returned no result.");
      setTestResult({ info, latencyMs: Math.round(performance.now() - started) });
    } catch (err) {
      setTestError(errorMessage(err, "MCP discovery failed."));
    } finally {
      setTesting(false);
    }
  };

  return (
    <div data-testid="coordinator-integrations-page">
      <PageHeader eyebrow="Connected agents" title="ChatGPT Secure MCP Tunnel" description="Connect a private Mission Control MCP endpoint to ChatGPT without opening a public inbound port. OpenAI supplies the tunnel client; this panel supplies the authenticated MCP tools." actions={<Button onClick={() => void testConnection()} loading={testing}><PlugZap className="h-4 w-4" aria-hidden />Test local MCP</Button>} />

      {testError && <div className="mb-4"><Alert tone="error">{testError}</Alert></div>}
      {testResult && <div className="mb-4"><Alert tone="success"><span className="font-medium">MCP discovery and ping succeeded.</span> {(testResult.info.tools ?? []).length} tools available · {testResult.latencyMs} ms</Alert></div>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.75fr)]">
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><KeyRound className="h-4 w-4 text-accent" aria-hidden />1 · Prepare Mission Control access</h2>
            <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-relaxed text-muted">
              <li>Open <Link className="text-accent underline underline-offset-4" href="/agents">Agents</Link> and create an agent whose role is exactly <code className="font-mono text-xs text-ink">coordinator</code>. This unlocks the coordinator-only MCP tools.</li>
              <li>Issue a dedicated token with only the scopes you intend to use: <code className="font-mono text-xs text-ink">tasks:read</code>, <code className="font-mono text-xs text-ink">tasks:write</code>, <code className="font-mono text-xs text-ink">messages:read</code>, <code className="font-mono text-xs text-ink">messages:write</code>. Do not reuse a browser session token.</li>
              <li>Store the token in the tunnel host secret manager. It is shown once; never put it in ChatGPT messages, tunnel commands, URLs, source control or screenshots.</li>
            </ol>
            <div className="mt-4"><CodeBlock label="Authenticated MCP endpoint" value={endpoint} /></div>
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><ShieldCheck className="h-4 w-4 text-accent" aria-hidden />2 · Run OpenAI Secure MCP Tunnel on a trusted private host</h2>
            <p className="mt-3 text-sm leading-relaxed text-muted">Use a host that can reach this API and <code className="font-mono text-xs text-ink">api.openai.com:443</code> outbound. In the OpenAI Platform, create/select a tunnel for the intended organization and ChatGPT workspace, then install the verified <code className="font-mono text-xs text-ink">tunnel-client</code> release for that host.</p>
            <div className="mt-4 space-y-3">
              <CodeBlock label="Inspect the official client" value="tunnel-client help quickstart" />
              <CodeBlock label="Create a dedicated profile" value={`tunnel-client init --profile flightplan --tunnel-id "\${CONTROL_PLANE_TUNNEL_ID:?Set tunnel_id}" --mcp-server-url '${endpoint}'`} />
              <CodeBlock label="Validate before starting" value="tunnel-client doctor --profile flightplan --explain" />
              <CodeBlock label="Run the outbound tunnel" value="tunnel-client run --profile flightplan" />
            </div>
            <p className="mt-4 text-xs leading-relaxed text-faint">Set <code className="font-mono">CONTROL_PLANE_API_KEY</code> and <code className="font-mono">CONTROL_PLANE_TUNNEL_ID</code> from OpenAI through the host secret manager. These are not FlightPlan tokens. If the tunnel runs on another host, replace the MCP origin above with its private address for this API; do not expose it publicly.</p>
            <div className="mt-4 flex flex-wrap gap-3 text-xs"><a className="inline-flex items-center gap-1 text-accent hover:underline" href="https://developers.openai.com/api/docs/guides/secure-mcp-tunnels/" target="_blank" rel="noreferrer">OpenAI Secure MCP Tunnel guide<ExternalLink className="h-3 w-3" /></a><a className="inline-flex items-center gap-1 text-accent hover:underline" href="https://platform.openai.com/settings/organization/tunnels" target="_blank" rel="noreferrer">OpenAI tunnel settings<ExternalLink className="h-3 w-3" /></a></div>
          </Card>

          <Card className="p-5">
            <h2 className="text-base font-semibold text-ink">3 · Add and verify the custom MCP server in ChatGPT</h2>
            <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-relaxed text-muted">
              <li>In ChatGPT, open Plugins → plus (+) → <strong className="text-ink">Add custom MCP server</strong>. Select <strong className="text-ink">Tunnel</strong> and choose the tunnel created above; do not paste the private URL as a public endpoint.</li>
              <li>Configure authentication only if the workspace offers an approved secure mechanism that forwards this exact Mission Control bearer token. This server does not advertise OAuth and anonymous access is not acceptable. If secure bearer forwarding is unavailable, stop and use a supported local MCP client or an approved authentication bridge.</li>
              <li>Create the plugin, review the discovered tool list, and test read-only overview first. Use a disposable project for write tests and require human confirmation before task updates or delegation.</li>
              <li>To disconnect, revoke the agent token in Mission Control, remove the ChatGPT plugin and stop the tunnel client. Removing only the plugin does not revoke access.</li>
            </ol>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="p-5">
            <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold text-ink">Connection status</h2>{testResult ? <Badge tone="accent" dot>Verified</Badge> : <Badge>Not tested</Badge>}</div>
            <p className="mt-2 text-xs leading-relaxed text-muted">The button tests this browser&apos;s bearer session against MCP info and JSON-RPC ping. It does not claim that OpenAI or the external tunnel is connected.</p>
            {testResult && <div className="mt-4"><p className="mc-label">Discovered tools</p><div className="mt-2 flex flex-wrap gap-1.5">{(testResult.info.tools ?? []).map((tool) => <Badge key={tool.name} tone="neutral">{tool.name}</Badge>)}</div></div>}
          </Card>

          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><Waypoints className="h-4 w-4 text-accent" aria-hidden />Local MCP alternative</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">Claude Code, Codex and Hermes can run the OSS stdio proxy locally. It forwards JSON-RPC over stdio to the same authenticated HTTP endpoint; no tunnel or public listener is needed.</p>
            <div className="mt-4"><CodeBlock label="Run from an installed fmc CLI" value={`fmc mcp serve --api-url ${API_BASE}`} /></div>
            <p className="mt-3 text-xs leading-relaxed text-faint">Configure the token through the CLI login flow or <code className="font-mono">FMC_TOKEN</code> in the client environment. Standard output is reserved for MCP; logs belong on standard error.</p>
          </Card>

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-ink">Coordinator tool boundary</h2>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted"><li>• Read tools require <code className="font-mono text-xs text-ink">tasks:read</code> or <code className="font-mono text-xs text-ink">messages:read</code>.</li><li>• Delegation and task writes require <code className="font-mono text-xs text-ink">tasks:write</code>.</li><li>• <code className="font-mono text-xs text-ink">coordinator_overview</code> and <code className="font-mono text-xs text-ink">coordinator_delegate</code> additionally require the coordinator role.</li><li>• Human approval decisions remain in the panel; MCP cannot self-approve a request.</li></ul>
            <Link href="/settings/mcp" className="mt-4 inline-flex items-center gap-2 text-sm text-accent hover:underline">Review MCP tool manifest<ExternalLink className="h-3.5 w-3.5" /></Link>
          </Card>
        </div>
      </div>
    </div>
  );
}
