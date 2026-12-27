"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Copy,
  Globe,
  KeyRound,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import { api, API_BASE } from "@/lib/api";
import { errorMessage, shortId, stringifyJson } from "@/lib/format";
import type { Agent, JsonRpcResponse, McpInfo, McpTool } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  ErrorState,
  Field,
  InlineCode,
  LiveRegion,
  LoadingState,
  PageHeader,
  Select,
  SkeletonBlock,
} from "@/components/ui";
import { TokenManager } from "@/components/TokenManager";

const MINIMUM_TOOLS = [
  "list_projects",
  "get_overview",
  "list_agents",
  "list_tasks",
  "get_task",
  "list_messages",
  "create_task",
  "update_task",
  "delegate_task",
  "post_message",
  "request_approval",
  "coordinator_overview",
  "coordinator_delegate",
];

function toolSchema(tool: McpTool): Record<string, unknown> | undefined {
  const schema = tool.inputSchema ?? tool.input_schema;
  return schema && typeof schema === "object" ? schema : undefined;
}

function toolFields(tool: McpTool): { properties: Array<{ name: string; type: string; description?: string }>; required: string[] } {
  const schema = toolSchema(tool);
  const props = (schema?.properties ?? {}) as Record<string, unknown>;
  const required = Array.isArray(schema?.required) ? (schema!.required as unknown[]).map(String) : [];
  const properties = Object.entries(props).map(([name, value]) => {
    const def = (value ?? {}) as { type?: unknown; description?: unknown };
    return {
      name,
      type: typeof def.type === "string" ? def.type : Array.isArray(def.type) ? def.type.join(" | ") : "any",
      description: typeof def.description === "string" ? def.description : undefined,
    };
  });
  return { properties, required };
}

export default function McpAccessPage() {
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [agentsError, setAgentsError] = useState<string | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState("");

  const [info, setInfo] = useState<McpInfo | null>(null);
  const [infoLoading, setInfoLoading] = useState(true);
  const [infoError, setInfoError] = useState<string | null>(null);

  const [testState, setTestState] = useState<"idle" | "running" | "success" | "error">("idle");
  const [testResult, setTestResult] = useState<JsonRpcResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const endpoint = `${API_BASE}/api/mc/mcp`;
  const infoEndpoint = `${API_BASE}/api/mc/mcp/info`;

  const loadAgents = useCallback(async () => {
    try {
      const result = await api.agents.list();
      setAgents(result.items);
      setAgentsError(null);
      setSelectedAgentId((prev) => prev || result.items[0]?.id || "");
    } catch (err) {
      setAgentsError(errorMessage(err, "Could not load agents."));
      setAgents((prev) => prev ?? []);
    }
  }, []);

  const loadInfo = useCallback(async () => {
    setInfoLoading(true);
    try {
      const result = await api.mcp.info();
      setInfo(result);
      setInfoError(null);
    } catch (err) {
      setInfoError(errorMessage(err, "Could not load MCP capabilities."));
    } finally {
      setInfoLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAgents();
    void loadInfo();
  }, [loadAgents, loadInfo]);

  const tools = useMemo<McpTool[]>(() => {
    if (!info) return [];
    if (Array.isArray(info.tools)) return info.tools as McpTool[];
    // Some implementations may nest tools under capabilities.
    const capabilities = info.capabilities as { tools?: unknown } | undefined;
    if (capabilities && Array.isArray(capabilities.tools)) return capabilities.tools as McpTool[];
    return [];
  }, [info]);

  const capabilities = info?.capabilities;
  const selectedAgent = (agents ?? []).find((a) => a.id === selectedAgentId) ?? null;

  const runTest = async () => {
    if (testState === "running") return;
    setTestState("running");
    setTestError(null);
    setTestResult(null);
    try {
      const response = await api.mcp.rpc({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
      if (response && typeof response === "object" && response.error) {
        setTestState("error");
        setTestError(
          `JSON-RPC error${response.error.code !== undefined ? ` ${response.error.code}` : ""}: ${response.error.message ?? "Unknown error"}`,
        );
        setTestResult(response);
      } else {
        setTestState("success");
        setTestResult(response);
        setStatus("MCP handshake succeeded.");
      }
    } catch (err) {
      setTestState("error");
      setTestError(errorMessage(err, "MCP request failed."));
    }
  };

  const curlSnippet = [
    `curl -X POST "${endpoint}" \\`,
    `  -H "Authorization: Bearer $FMC_TOKEN" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
  ].join("\n");

  const stdioSnippet = [
    `export FMC_API_URL="${API_BASE}"`,
    `export FMC_AGENT_TOKEN="fmc_..."`,
    `fmc mcp serve`,
  ].join("\n");

  const testPayload = testResult
    ? testResult.error
      ? stringifyJson(testResult.error)
      : stringifyJson(testResult.result ?? testResult)
    : "";

  return (
    <div data-testid="mcp-page">
      <LiveRegion message={status} />

      <PageHeader
        eyebrow="Model Context Protocol"
        title="MCP access"
        description="Let MCP clients inspect the fleet, read and update authorized tasks, route messages, delegate through managers/coordinators and request approvals through a scoped bearer-protected JSON-RPC endpoint."
        actions={
          <>
            <Link href="/docs" className="mc-link inline-flex items-center gap-1.5 text-sm" data-testid="mcp-docs-link">
              <BookOpen className="h-4 w-4" aria-hidden />
              Docs
            </Link>
            <Button
              variant="secondary"
              onClick={() => {
                void loadInfo();
                void loadAgents();
              }}
              disabled={infoLoading}
              data-testid="mcp-refresh"
            >
              <RefreshCw
                className={`h-4 w-4 ${infoLoading ? "animate-spin motion-reduce:animate-none" : ""}`}
                aria-hidden
              />
              Refresh
            </Button>
          </>
        }
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <Card className="overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line/10 px-5 py-4">
            <Globe className="h-4 w-4 text-accent" aria-hidden />
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-ink">Endpoint</h2>
              <p className="mt-0.5 text-xs text-faint">Streamable JSON-RPC 2.0 over HTTP POST. Every call needs a bearer token.</p>
            </div>
          </div>
          <div className="space-y-4 px-5 py-5">
            <div>
              <p className="mc-label mb-1.5">JSON-RPC endpoint</p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <code
                  data-testid="mcp-endpoint"
                  className="block min-w-0 flex-1 select-all break-all rounded-lg border border-accent/25 bg-bg/80 px-3 py-2.5 font-mono text-xs leading-relaxed text-accent"
                >
                  {endpoint}
                </code>
                <CopyButton text={endpoint} label="Copy URL" testId="mcp-copy-endpoint" className="sm:shrink-0" />
              </div>
            </div>

            <dl className="grid gap-4 sm:grid-cols-3">
              <div>
                <dt className="mc-label">Method</dt>
                <dd className="mt-1 font-mono text-xs text-ink">POST</dd>
              </div>
              <div>
                <dt className="mc-label">Auth header</dt>
                <dd className="mt-1 font-mono text-xs text-ink">Authorization: Bearer</dd>
              </div>
              <div>
                <dt className="mc-label">Protocol</dt>
                <dd className="mt-1 font-mono text-xs text-ink">JSON-RPC 2.0</dd>
              </div>
            </dl>

            <div className="space-y-4">
              <div>
                <p className="mc-label mb-1.5">Call it directly</p>
                <pre className="overflow-x-auto rounded-lg border border-line/15 bg-bg/70 p-3 font-mono text-[11px] leading-relaxed text-muted">
                  {curlSnippet}
                </pre>
                <CopyButton text={curlSnippet} label="Copy curl" testId="mcp-copy-curl" className="mt-2" />
              </div>
              <div>
                <p className="mc-label mb-1.5">Stdio proxy for MCP clients</p>
                <pre className="overflow-x-auto rounded-lg border border-line/15 bg-bg/70 p-3 font-mono text-[11px] leading-relaxed text-muted">
                  {stdioSnippet}
                </pre>
                <CopyButton text={stdioSnippet} label="Copy command" testId="mcp-copy-stdio" className="mt-2" />
              </div>
            </div>

            <p className="text-xs leading-relaxed text-faint">
              Capabilities metadata is available at <InlineCode>{infoEndpoint.replace(/^https?:\/\//, "")}</InlineCode>{" "}
              with the same bearer token. Supported methods include <InlineCode>initialize</InlineCode>,{" "}
              <InlineCode>tools/list</InlineCode> and <InlineCode>tools/call</InlineCode>.
            </p>
          </div>
        </Card>

        <Card className="flex flex-col overflow-hidden">
          <div className="flex items-center gap-2 border-b border-line/10 px-5 py-4">
            <Play className="h-4 w-4 text-accent" aria-hidden />
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-ink">Test the endpoint</h2>
              <p className="mt-0.5 text-xs text-faint">Sends a real JSON-RPC <span className="font-mono">tools/list</span> call with your current session token.</p>
            </div>
          </div>
          <div className="flex flex-1 flex-col gap-3 px-5 py-5">
            <Button
              onClick={() => void runTest()}
              loading={testState === "running"}
              data-testid="mcp-test-button"
              className="self-start"
            >
              {testState !== "running" && <Play className="h-3.5 w-3.5" aria-hidden />}
              Run tools/list
            </Button>
            {testError && (
              <Alert tone="error" data-testid="mcp-test-error">
                {testError}
              </Alert>
            )}
            {testState === "success" && !testError && (
              <p className="flex items-center gap-1.5 text-xs text-accent">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                Handshake succeeded.
              </p>
            )}
            {testResult && (
              <div>
                <p className="mc-label mb-1.5">Response</p>
                <pre
                  data-testid="mcp-test-result"
                  className="max-h-72 overflow-auto rounded-lg border border-line/15 bg-bg/70 p-3 font-mono text-[11px] leading-relaxed text-muted"
                >
                  {testPayload}
                </pre>
              </div>
            )}
            {testState === "idle" && (
              <p className="text-xs leading-relaxed text-faint">
                Use this to confirm the endpoint is mounted and your token is accepted before wiring up an MCP client.
                Session tokens act as your user; issue an agent token below for unattended clients.
              </p>
            )}
          </div>
        </Card>
      </div>

      <Card className="mb-4 overflow-hidden" data-testid="mcp-tools-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/10 px-5 py-4">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-accent" aria-hidden />
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-ink">Tools</h2>
              <p className="mt-0.5 text-xs text-faint">
                Reported by <InlineCode>/api/mc/mcp/info</InlineCode>. Minimum set: list projects, create task, post message, request approval.
              </p>
            </div>
          </div>
          {info && tools.length > 0 && (
            <Badge tone="accent">{tools.length} tool{tools.length === 1 ? "" : "s"}</Badge>
          )}
        </div>

        <div className="px-5 py-5">
          {infoLoading && !info ? (
            <div className="space-y-2">
              <SkeletonBlock className="h-16" />
              <SkeletonBlock className="h-16" />
            </div>
          ) : infoError && !info ? (
            <ErrorState message={infoError} onRetry={() => void loadInfo()} />
          ) : (
            <div className="space-y-4">
              {infoError && info && (
                <Alert tone="warning">
                  Could not refresh MCP info: {infoError}. Showing the last loaded capabilities.
                </Alert>
              )}

              {tools.length === 0 ? (
                <div className="space-y-3">
                  <EmptyState
                    icon={<Wrench className="h-5 w-5" aria-hidden />}
                    title="No tools reported yet"
                    description="The API did not list any MCP tools in its info response. The contract requires at least the tools below."
                    className="py-8"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {MINIMUM_TOOLS.map((name) => (
                      <span
                        key={name}
                        className="rounded-md border border-dashed border-line/20 px-2 py-1 font-mono text-[11px] text-muted"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <ul className="grid gap-3 md:grid-cols-2" data-testid="mcp-tools">
                  {tools.map((tool, index) => {
                    const name = String(tool.name ?? `tool_${index + 1}`);
                    const { properties, required } = toolFields(tool);
                    return (
                      <li
                        key={`${name}-${index}`}
                        data-testid={`mcp-tool-${name}`}
                        className="rounded-xl border border-line/15 bg-bg/40 p-4"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="font-mono text-xs font-semibold text-accent">{name}</code>
                          {MINIMUM_TOOLS.includes(name) && (
                            <Badge tone="neutral">core</Badge>
                          )}
                        </div>
                        {tool.description && (
                          <p className="mt-1.5 text-sm leading-relaxed text-muted">{tool.description}</p>
                        )}
                        {properties.length > 0 && (
                          <div className="mt-3">
                            <p className="mc-label mb-1.5">Arguments</p>
                            <ul className="space-y-1">
                              {properties.map((prop) => (
                                <li key={prop.name} className="text-xs leading-relaxed text-muted">
                                  <span className="font-mono text-ink">{prop.name}</span>
                                  <span className="font-mono text-faint"> : {prop.type}</span>
                                  {required.includes(prop.name) && (
                                    <span className="ml-1.5 rounded border border-amber-400/20 bg-amber-400/10 px-1 py-0.5 text-[10px] text-amber-200">
                                      required
                                    </span>
                                  )}
                                  {prop.description && <span className="block pl-3 text-faint">{prop.description}</span>}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              {capabilities !== undefined && capabilities !== null && (
                <details className="rounded-lg border border-line/15 bg-bg/40 px-4 py-3">
                  <summary className="cursor-pointer text-xs font-medium text-muted hover:text-ink">
                    Capabilities payload
                  </summary>
                  <pre className="mt-2 max-h-60 overflow-auto font-mono text-[11px] leading-relaxed text-muted">
                    {stringifyJson(capabilities)}
                  </pre>
                </details>
              )}
            </div>
          )}
        </div>
      </Card>

      <Card className="overflow-hidden" data-testid="mcp-tokens-card">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/10 px-5 py-4">
          <div className="flex items-start gap-2">
            <KeyRound className="mt-0.5 h-4 w-4 text-accent" aria-hidden />
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-ink">Bearer tokens for MCP clients</h2>
              <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-faint">
                Tokens belong to an agent. Pick the agent that represents your MCP client, then create, rotate or
                revoke its tokens here. Secrets are shown once.
              </p>
            </div>
          </div>
          {agents && agents.length > 0 && (
            <div className="w-full sm:w-64">
              <Field label="Agent" htmlFor="mcp-agent-select">
                <Select
                  id="mcp-agent-select"
                  data-testid="mcp-agent-select"
                  value={selectedAgentId}
                  onChange={(event) => setSelectedAgentId(event.target.value)}
                >
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                      {agent.status ? ` · ${String(agent.status).replace(/_/g, " ")}` : ""}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
        </div>

        {agents === null ? (
          <LoadingState label="Loading agents" />
        ) : agentsError && agents.length === 0 ? (
          <div className="p-5">
            <ErrorState message={agentsError} onRetry={() => void loadAgents()} />
          </div>
        ) : agents.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={<ShieldCheck className="h-5 w-5" aria-hidden />}
              title="Register an agent to issue a token"
              description="MCP bearer tokens are agent tokens. Create an agent first, then come back here to issue and manage its tokens."
              action={
                <Link
                  href="/agents"
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-medium text-accent-ink transition-colors hover:bg-accent/90"
                >
                  Go to agents
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
              }
              className="py-9"
            />
          </div>
        ) : selectedAgent ? (
          <div>
            <div className="flex flex-wrap items-center gap-2 border-b border-line/10 bg-bg/30 px-5 py-3 text-xs text-muted">
              <Badge tone="neutral">
                <Terminal className="h-3 w-3" aria-hidden />
                {selectedAgent.name}
              </Badge>
              <span className="font-mono text-[11px] text-faint">{shortId(selectedAgent.id)}</span>
              {selectedAgent.token_last_four ? (
                <span className="font-mono text-[11px] text-faint">token •••• {selectedAgent.token_last_four}</span>
              ) : (
                <span className="text-[11px] text-faint">no token issued yet</span>
              )}
            </div>
            <TokenManager
              key={selectedAgent.id}
              agentId={selectedAgent.id}
              agentName={selectedAgent.name}
              title="MCP client tokens"
              description="Create a token for this agent and use it as the bearer credential for MCP requests. Prefer a dedicated agent per client so you can revoke access independently."
              onChanged={() => void loadAgents()}
            />
          </div>
        ) : null}
      </Card>

      <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-faint">
        <Copy className="h-3.5 w-3.5" aria-hidden />
        <span>Need the API reference or setup steps?</span>
        <Link href="/docs" className="mc-link">
          Read the docs
        </Link>
        <span aria-hidden>·</span>
        <Link href="/settings/integrations" className="mc-link">
          Configure integrations
        </Link>
      </p>
    </div>
  );
}
