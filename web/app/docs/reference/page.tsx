import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Documentation | FlightPlan Mission Control",
  description:
    "Getting started with FlightPlan Mission Control: local-only and connected modes, integrations, agent enrollment, MCP access, security and limitations.",
};

/** Optional public repository URL for links to repository docs (never fetched). */
const REPO_URL = (process.env.NEXT_PUBLIC_REPO_URL || "").replace(/\/+$/, "");

function repoHref(path: string): string | null {
  return REPO_URL ? `${REPO_URL}/blob/main/${path}` : null;
}

const TOC = [
  { id: "getting-started", label: "Getting started" },
  { id: "modes", label: "Local vs connected" },
  { id: "integrations", label: "Integrations" },
  { id: "agents", label: "Agents & enrollment" },
  { id: "mcp", label: "MCP access" },
  { id: "security", label: "Security & limitations" },
  { id: "links", label: "Further reading" },
] as const;

const IN_APP_LINKS = [
  { href: "/setup", label: "Setup", description: "Create the first admin account" },
  { href: "/settings/integrations", label: "Integrations", description: "Model routing, storage, hosting" },
  { href: "/settings/mcp", label: "MCP", description: "MCP endpoint info and client access" },
  { href: "/agents", label: "Agents", description: "Enroll agents and issue tokens" },
  { href: "/projects", label: "Projects", description: "Organize tasks and agents" },
  { href: "/approvals", label: "Approvals", description: "Review human-in-the-loop requests" },
  { href: "/audit", label: "Audit", description: "Inspect the append-only activity log" },
  { href: "/usage", label: "Usage", description: "Requests, tokens and cost summaries" },
] as const;

const REPO_DOCS = [
  { path: "README.md", label: "README", description: "Overview and quick start" },
  { path: "docs/ARCHITECTURE.md", label: "Architecture", description: "Components and product modes" },
  { path: "docs/CONTRACTS.md", label: "API contracts", description: "Frozen routes, fields and ownership" },
  { path: "docs/AGENT_RUNTIME.md", label: "Agent runtime", description: "Running and configuring the agent" },
  { path: "SECURITY.md", label: "Security policy", description: "How to report vulnerabilities" },
  { path: "CONTRIBUTING.md", label: "Contributing", description: "Development workflow and tests" },
  { path: "LICENSE", label: "License", description: "MIT" },
] as const;

const INTEGRATION_ROWS = [
  {
    name: "FlightPlan",
    type: "flightplan",
    drivers: "Account (single)",
    fields: "base_url (default https://flightplan.ai), api_key, default_model; optional account_token, agent_token",
    mode: "Connected",
  },
  {
    name: "Local models",
    type: "local_models",
    drivers: "openai_compatible · ollama",
    fields: "provider, base_url, default_model; optional api_key",
    mode: "Local",
  },
  {
    name: "Artifact storage",
    type: "s3",
    drivers: "local · minio · s3_compatible · flightplan",
    fields: "driver, endpoint, region, bucket, access_key, secret_key, prefix",
    mode: "Local or connected",
  },
  {
    name: "Hosting",
    type: "hosting",
    drivers: "local_docker · flightplan",
    fields: "driver, flightplan_base_url, flightplan_token, optional default_image",
    mode: "Local or connected",
  },
  {
    name: "Agentic hosting",
    type: "agentic_hosting",
    drivers: "local_docker · flightplan",
    fields: "driver, flightplan_base_url, flightplan_token, max_agents",
    mode: "Local or connected",
  },
] as const;

/* -------------------------------------------------------------------------- */
/* Small presentational helpers (server-rendered, no client JavaScript)        */
/* -------------------------------------------------------------------------- */

function DocSection({
  id,
  title,
  lead,
  children,
}: {
  id: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-24">
      <h2 id={`${id}-heading`} className="text-xl font-semibold tracking-tight text-white">
        {title}
      </h2>
      {lead ? <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink/80">{lead}</p> : null}
      <div className="mt-4 space-y-4">
        <div className="mb-4"><Link href="/docs" className="text-sm font-medium text-cyan-300 hover:text-cyan-200">← Back to illustrated how-to guides</Link></div>
{children}</div>
    </section>
  );
}

function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-white/10 bg-white/[0.03] p-4 ${className || ""}`}>{children}</div>
  );
}

function Callout({
  tone = "info",
  title,
  children,
}: {
  tone?: "info" | "warning";
  title: string;
  children: ReactNode;
}) {
  const styles =
    tone === "warning"
      ? "border-amber-400/35 bg-amber-500/10 text-amber-100"
      : "border-sky-400/30 bg-sky-500/10 text-sky-100";
  return (
    <div className={`rounded-lg border px-3.5 py-3 text-sm leading-relaxed ${styles}`}>
      <p className="font-medium">{title}</p>
      <div className="mt-1 opacity-90">{children}</div>
    </div>
  );
}

function CodeBlock({ children, label }: { children: string; label?: string }) {
  return (
    <div className="overflow-hidden rounded-lg border border-white/10 bg-surface/70">
      {label ? (
        <div className="border-b border-white/10 px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide text-muted">
          {label}
        </div>
      ) : null}
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-ink">
        <code>{children}</code>
      </pre>
    </div>
  );
}

function InlineCode({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-surface/80 px-1 py-0.5 font-mono text-[0.8em] text-ink">{children}</code>
  );
}

function CheckItem({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span
        aria-hidden="true"
        className="mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-accent/40 bg-accent/10 text-[10px] text-accent"
      >
        ✓
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/* Page                                                                        */
/* -------------------------------------------------------------------------- */

export default function DocsPage() {
  return (
    <div
      className="mx-auto w-full max-w-6xl rounded-2xl bg-bg px-4 py-6 text-ink sm:px-6 lg:px-8"
      data-testid="docs-page"
    >
      <header>
        <nav aria-label="Breadcrumb" className="mb-2 text-xs text-muted">
          <Link href="/" className="hover:text-ink hover:underline">
            Mission Control
          </Link>
          <span className="mx-1.5 text-faint">/</span>
          <span className="text-ink/80">Docs</span>
        </nav>
        <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">Documentation</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
          FlightPlan Mission Control guide
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
          A local-first control panel for agent fleets: projects, tasks, chat, approvals, audit, usage and MCP access.
          Run it entirely on your own infrastructure, or optionally connect it to a FlightPlan account for model
          routing, storage and hosting.
        </p>
        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          <Link
            href="/settings/integrations"
            className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-ink transition hover:bg-white/[0.08]"
          >
            Configure integrations
          </Link>
          <Link
            href="/settings/mcp"
            className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-ink transition hover:bg-white/[0.08]"
          >
            MCP settings
          </Link>
          <Link
            href="/agents"
            className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-ink transition hover:bg-white/[0.08]"
          >
            Enroll an agent
          </Link>
        </div>
      </header>

      <div className="mt-7 grid grid-cols-1 gap-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <aside className="min-w-0 lg:sticky lg:top-6 lg:self-start">
          <nav aria-label="On this page">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-faint">On this page</p>
            <ul className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:pb-0">
              {TOC.map((entry) => (
                <li key={entry.id} className="shrink-0">
                  <a
                    href={`#${entry.id}`}
                    className="block whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm text-ink/80 transition hover:bg-white/[0.06] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                  >
                    {entry.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </aside>

        <main className="min-w-0 space-y-10">
          {/* Getting started ------------------------------------------------ */}
          <DocSection
            id="getting-started"
            title="Getting started"
            lead="Mission Control ships as a small Docker Compose stack: a Next.js panel on port 3100 and a FastAPI service on port 4100. No account or external service is needed."
          >
            <ol className="space-y-3">
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.05] text-xs font-semibold text-ink">
                  1
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">Start the stack</p>
                  <p className="mt-1 text-sm text-muted">
                    Copy the environment template and start the services, then open the panel on port 3100. The API
                    listens on port 4100 and a health check is available at <InlineCode>/api/health</InlineCode>.
                  </p>
                  <div className="mt-2">
                    <CodeBlock label="Terminal">{`cp .env.example .env
docker compose up --build
# open http://localhost:3100`}</CodeBlock>
                  </div>
                  <p className="mt-2 text-xs text-faint">
                    Prefer running without Docker? Use <InlineCode>make dev</InlineCode> and see the README for the
                    local prerequisites.
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.05] text-xs font-semibold text-ink">
                  2
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">Create the first admin</p>
                  <p className="mt-1 text-sm text-muted">
                    On first launch the panel sends you to <InlineCode>/setup</InlineCode>. The first account created
                    becomes the administrator; the setup route refuses further use once a user exists. After that, sign
                    in at <InlineCode>/login</InlineCode>.
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.05] text-xs font-semibold text-ink">
                  3
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">Create a project and enroll an agent</p>
                  <p className="mt-1 text-sm text-muted">
                    Projects group tasks, agents and conversations. Create one under{" "}
                    <Link href="/projects" className="text-violet-300 underline-offset-2 hover:underline">
                      Projects
                    </Link>
                    , then register an agent under{" "}
                    <Link href="/agents" className="text-violet-300 underline-offset-2 hover:underline">
                      Agents
                    </Link>{" "}
                    and issue it a token. The token is shown once at creation.
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.05] text-xs font-semibold text-ink">
                  4
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">Optionally connect integrations</p>
                  <p className="mt-1 text-sm text-muted">
                    Add a local model server, artifact storage or a FlightPlan account from{" "}
                    <Link
                      href="/settings/integrations"
                      className="text-violet-300 underline-offset-2 hover:underline"
                    >
                      Settings → Integrations
                    </Link>
                    . Each integration has a Save action and a bounded Test connection check. Nothing is required for
                    the core panel to work.
                  </p>
                </div>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.05] text-xs font-semibold text-ink">
                  5
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">Connect assistants over MCP (optional)</p>
                  <p className="mt-1 text-sm text-muted">
                    Point an MCP client at the bearer-protected JSON-RPC endpoint or run the CLI stdio proxy. See{" "}
                    <a href="#mcp" className="text-violet-300 underline-offset-2 hover:underline">
                      MCP access
                    </a>
                    .
                  </p>
                </div>
              </li>
            </ol>
          </DocSection>

          {/* Modes ---------------------------------------------------------- */}
          <DocSection
            id="modes"
            title="Local-only vs connected modes"
            lead="Mission Control has two product modes. Local-only is the default and needs no cloud dependency. Connected mode adds optional FlightPlan features and is purely additive."
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-accent/30 bg-accent/10 text-accent">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="h-4 w-4"
                    >
                      <rect x="3" y="4" width="18" height="7" rx="2" />
                      <rect x="3" y="13" width="18" height="7" rx="2" />
                      <path d="M7 8h.01M7 17h.01" />
                    </svg>
                  </span>
                  <h3 className="text-sm font-semibold text-white">Local only (default)</h3>
                </div>
                <ul className="mt-3 space-y-2 text-sm text-ink/80">
                  <CheckItem>Local email/password auth with bearer sessions; no external identity provider.</CheckItem>
                  <CheckItem>
                    SQLite by default in the data directory, or PostgreSQL when <InlineCode>DATABASE_URL</InlineCode> is
                    set.
                  </CheckItem>
                  <CheckItem>
                    Artifacts on local disk (<InlineCode>FMC_DATA_DIR/files</InlineCode>) or any S3-compatible bucket.
                  </CheckItem>
                  <CheckItem>
                    Models via Ollama or any OpenAI-compatible server on your machine or network.
                  </CheckItem>
                  <CheckItem>
                    Hosting and agentic hosting through the local Docker driver when Docker is available.
                  </CheckItem>
                </ul>
              </Card>
              <Card>
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-violet-400/30 bg-violet-500/10 text-violet-300">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="h-4 w-4"
                    >
                      <path d="M17.5 19a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.2 9.5 4.5 4.5 0 0 0 7 19h10.5Z" />
                    </svg>
                  </span>
                  <h3 className="text-sm font-semibold text-white">Connected (optional)</h3>
                </div>
                <ul className="mt-3 space-y-2 text-sm text-ink/80">
                  <CheckItem>
                    FlightPlan model routing and a default model through your account and inference API key.
                  </CheckItem>
                  <CheckItem>FlightPlan S3 as an artifact storage driver.</CheckItem>
                  <CheckItem>FlightPlan as a hosting and agentic hosting driver.</CheckItem>
                  <CheckItem>
                    Every connector is independent, off until enabled, and never blocks the panel when unreachable.
                  </CheckItem>
                  <CheckItem>The same local auth and data store are used in both modes.</CheckItem>
                </ul>
              </Card>
            </div>

            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full min-w-[560px] border-collapse text-left text-sm">
                <thead className="bg-white/[0.04] text-xs uppercase tracking-wide text-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Capability
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Local only
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Connected
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10 text-ink/80">
                  <tr>
                    <th scope="row" className="px-3 py-2 font-medium text-ink">
                      Model routing
                    </th>
                    <td className="px-3 py-2">Local models (Ollama / OpenAI-compatible)</td>
                    <td className="px-3 py-2">FlightPlan integration</td>
                  </tr>
                  <tr>
                    <th scope="row" className="px-3 py-2 font-medium text-ink">
                      Artifact storage
                    </th>
                    <td className="px-3 py-2">Local disk, MinIO, S3-compatible</td>
                    <td className="px-3 py-2">FlightPlan S3 driver</td>
                  </tr>
                  <tr>
                    <th scope="row" className="px-3 py-2 font-medium text-ink">
                      Hosting
                    </th>
                    <td className="px-3 py-2">Local Docker driver</td>
                    <td className="px-3 py-2">FlightPlan driver</td>
                  </tr>
                  <tr>
                    <th scope="row" className="px-3 py-2 font-medium text-ink">
                      Agentic hosting
                    </th>
                    <td className="px-3 py-2">Local Docker driver</td>
                    <td className="px-3 py-2">FlightPlan driver</td>
                  </tr>
                  <tr>
                    <th scope="row" className="px-3 py-2 font-medium text-ink">
                      Auth and data
                    </th>
                    <td className="px-3 py-2">Local admin, SQLite or PostgreSQL</td>
                    <td className="px-3 py-2">Same local auth and data</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <Callout tone="info" title="Switching modes is non-destructive">
              Disabling an integration only stops Mission Control from calling it. Stored configuration and secrets
              stay in place until you change or clear them.
            </Callout>
          </DocSection>

          {/* Integrations --------------------------------------------------- */}
          <DocSection
            id="integrations"
            title="Integrations"
            lead="Five optional integrations are configured on one page. Each exposes a status (ok, error, unconfigured or disabled), a Save action and a Test connection check."
          >
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                <thead className="bg-white/[0.04] text-xs uppercase tracking-wide text-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Integration
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Drivers / providers
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Configuration fields
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Mode
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10 align-top text-ink/80">
                  {INTEGRATION_ROWS.map((row) => (
                    <tr key={row.type}>
                      <th scope="row" className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                        {row.name}
                      </th>
                      <td className="px-3 py-2.5 font-mono text-xs text-ink/80">{row.drivers}</td>
                      <td className="px-3 py-2.5 text-xs leading-relaxed">{row.fields}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs">{row.mode}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <h3 className="text-sm font-semibold text-white">FlightPlan account and model routing</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  The base URL defaults to <InlineCode>https://flightplan.ai</InlineCode>. The inference API key is the
                  model routing key; the account token and agent token are optional and only needed for account-scoped
                  and agent-scoped calls. Set a default model to apply it wherever no model is chosen explicitly.
                </p>
              </Card>
              <Card>
                <h3 className="text-sm font-semibold text-white">Local models</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  Choose the OpenAI-compatible or Ollama provider and point the base URL at your server. From inside a
                  container, <InlineCode>http://host.docker.internal:11434/v1</InlineCode> reaches a model server on
                  the host. The API key is optional for local servers. The connection test probes the server models
                  endpoint with a short timeout.
                </p>
              </Card>
              <Card>
                <h3 className="text-sm font-semibold text-white">Artifact storage (S3-compatible)</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  Pick <InlineCode>local</InlineCode> for files under <InlineCode>FMC_DATA_DIR/files</InlineCode>,{" "}
                  <InlineCode>minio</InlineCode>, <InlineCode>s3_compatible</InlineCode> or <InlineCode>flightplan</InlineCode> with an S3 endpoint, region,
                  bucket and credentials. A key prefix is
                  applied to every object. The file browser on the integrations page uploads, lists, downloads and
                  deletes through <InlineCode>/api/mc/files</InlineCode>. The connection test performs a tiny
                  put/list/delete round trip when enabled.
                </p>
              </Card>
              <Card>
                <h3 className="text-sm font-semibold text-white">Hosting and agentic hosting</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  Both use <InlineCode>local_docker</InlineCode> or the <InlineCode>flightplan</InlineCode> driver;
                  FlightPlan credentials are stored write-only. Hosting shows the local driver product catalog and
                  instances. Agentic hosting adds instance create/delete and a maximum concurrent agents setting. If
                  Docker is missing, local driver endpoints return a clear unavailable message instead of failing the
                  panel.
                </p>
              </Card>
            </div>

            <Callout tone="info" title="How saving and testing work">
              Secrets are write-only: the API never returns saved secret values. Leave a secret field blank to keep the
              stored value; use Clear next to a saved secret to remove it on the next save. Empty secret fields never
              overwrite an existing value. Connection tests run against the saved configuration with a bounded timeout
              and never include secrets in their output.
            </Callout>

            <p className="text-sm text-ink/80">
              Open{" "}
              <Link href="/settings/integrations" className="text-violet-300 underline-offset-2 hover:underline">
                Settings → Integrations
              </Link>{" "}
              to configure and test each connector. The same checks are available from the CLI with{" "}
              <InlineCode>fmc integration test flightplan|local_models|s3|hosting|agentic_hosting</InlineCode>.
            </p>
          </DocSection>

          {/* Agents --------------------------------------------------------- */}
          <DocSection
            id="agents"
            title="Agent enrollment & runtime"
            lead="Agents are local workers that heartbeat to Mission Control, pick up tasks and messages, and post results. Each agent authenticates with its own bearer token."
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <h3 className="text-sm font-semibold text-white">Enroll an agent</h3>
                <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-ink/80">
                  <li>
                    Register the agent under{" "}
                    <Link href="/agents" className="text-violet-300 underline-offset-2 hover:underline">
                      Agents
                    </Link>{" "}
                    with a name, optional role and description, project membership, model binding and scopes.
                  </li>
                  <li>
                    Issue a token from the agent detail page. Tokens start with <InlineCode>fmc_</InlineCode> and the
                    secret is shown only once at creation.
                  </li>
                  <li>Store the token in the agent runtime configuration or environment.</li>
                  <li>
                    Rotate or revoke tokens at any time; only token metadata and the last four characters are ever
                    listed.
                  </li>
                </ol>
              </Card>
              <Card>
                <h3 className="text-sm font-semibold text-white">Liveness and scopes</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink/80">
                  An agent shows as online while heartbeats arrive, stale after a missed window, offline when it
                  disconnects, never_connected before its first heartbeat, and disabled when an administrator turns it
                  off. Scopes restrict which API operations the agent token may perform.
                </p>
                <p className="mt-2 text-sm leading-relaxed text-ink/80">
                  Agent tokens and user tokens are never interchangeable: user sessions manage the panel, agent tokens
                  act on behalf of an enrolled agent.
                </p>
              </Card>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-white">Run the runtime</h3>
              <p className="mt-1.5 text-sm text-ink/80">
                The Python packages in <InlineCode>agent/</InlineCode> (<InlineCode>fmc_agent</InlineCode>) and{" "}
                <InlineCode>cli/</InlineCode> (<InlineCode>fmc</InlineCode>) provide enrollment, a headless runner and
                integration checks. The runner respects these environment variables:
              </p>
              <div className="mt-2">
                <CodeBlock label="Environment">{`FMC_API_URL=http://localhost:4100
FMC_AGENT_TOKEN=fmc_...
FMC_AGENT_NAME=research-1`}</CodeBlock>
              </div>
              <div className="mt-3">
                <CodeBlock label="Terminal">{`fmc init
fmc login
fmc agent enroll
fmc agent run
fmc integration test local_models`}</CodeBlock>
              </div>
              <p className="mt-2 text-xs text-faint">
                See <InlineCode>docs/AGENT_RUNTIME.md</InlineCode> in the repository for configuration file options and
                how the runtime invokes models or local commands.
              </p>
            </div>
          </DocSection>

          {/* MCP ------------------------------------------------------------ */}
          <DocSection
            id="mcp"
            title="MCP access"
            lead="Mission Control exposes a scoped bearer-protected Model Context Protocol endpoint so assistants can inspect authorized fleet state, coordinate tasks and messages, delegate through managers/coordinators and request approvals."
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <h3 className="text-sm font-semibold text-white">HTTP endpoint</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink/80">
                  <InlineCode>POST /api/mc/mcp</InlineCode> accepts JSON-RPC 2.0 requests with an{" "}
                  <InlineCode>Authorization: Bearer</InlineCode> token. <InlineCode>GET /api/mc/mcp/info</InlineCode>{" "}
                  returns the advertised capabilities and tool list. Supported methods include{" "}
                  <InlineCode>initialize</InlineCode>, <InlineCode>tools/list</InlineCode> and{" "}
                  <InlineCode>tools/call</InlineCode>.
                </p>
                <p className="mt-2 text-sm leading-relaxed text-ink/80">
                  Tools cover overview, projects, agents, task reads/updates/delegation, messages and approvals. Coordinator-only tools require the agent role <InlineCode>coordinator</InlineCode>; every invocation also checks token scopes and project access.
                </p>
              </Card>
              <Card>
                <h3 className="text-sm font-semibold text-white">CLI stdio proxy</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink/80">
                  MCP clients that expect a stdio server can launch <InlineCode>fmc mcp serve</InlineCode>. The CLI
                  proxies JSON-RPC calls to <InlineCode>/api/mc/mcp</InlineCode> using your API URL and token.
                </p>
                <p className="mt-2 text-sm leading-relaxed text-ink/80">
                  Inspect connection details and tool availability on the{" "}
                  <Link href="/settings/mcp" className="text-violet-300 underline-offset-2 hover:underline">
                    MCP settings
                  </Link>{" "}
                  page.
                </p>
              </Card>
              <Card>
                <h3 className="text-sm font-semibold text-white">ChatGPT Secure MCP Tunnel</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink/80">
                  Install OpenAI&apos;s outbound-only tunnel client on a trusted host, use a dedicated coordinator token and verify the local endpoint before enabling any writes. The panel never starts the tunnel itself.
                </p>
                <Link href="/settings/coordinator-integrations" className="mc-link mt-3 inline-flex text-sm">
                  Open secure connection setup
                </Link>
              </Card>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-white">Example client configuration</h3>
              <div className="mt-2">
                <CodeBlock label="mcp.json">{`{
  "mcpServers": {
    "mission-control": {
      "command": "fmc",
      "args": ["mcp", "serve"]
    }
  }
}`}</CodeBlock>
              </div>
              <p className="mt-2 text-xs text-faint">
                Run <InlineCode>fmc login</InlineCode> first so the CLI can resolve the API URL and token, or provide
                them through the CLI configuration.
              </p>
            </div>
          </DocSection>

          {/* Security ------------------------------------------------------- */}
          <DocSection
            id="security"
            title="Security & limitations"
            lead="Mission Control is designed for a trusted local network or a single-team deployment behind your own reverse proxy. Understand these boundaries before exposing it."
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <h3 className="text-sm font-semibold text-white">Secrets and tokens</h3>
                <ul className="mt-2 space-y-2 text-sm text-ink/80">
                  <CheckItem>
                    Integration secrets and agent tokens are write-only. The API returns only configured flags and
                    token metadata, never raw values.
                  </CheckItem>
                  <CheckItem>
                    Agent tokens are shown once at creation or rotation and can be revoked immediately.
                  </CheckItem>
                  <CheckItem>
                    Secret storage relies on the host database and filesystem permissions. Restrict access to the
                    data directory and use full-disk encryption.
                  </CheckItem>
                  <CheckItem>
                    Connection tests are bounded by a short timeout and never echo secrets in their messages or details.
                  </CheckItem>
                </ul>
              </Card>
              <Card>
                <h3 className="text-sm font-semibold text-white">Network and session hygiene</h3>
                <ul className="mt-2 space-y-2 text-sm text-ink/80">
                  <CheckItem>
                    The web panel stores its bearer token in browser localStorage under{" "}
                    <InlineCode>fmc_token</InlineCode>. Serve the panel over HTTPS and keep third-party scripts off the
                    origin.
                  </CheckItem>
                  <CheckItem>
                    There is no built-in TLS termination. Put Mission Control behind a reverse proxy that terminates
                    HTTPS and restricts access.
                  </CheckItem>
                  <CheckItem>
                    Outbound calls happen only for integrations you enable and for the connection tests you trigger.
                  </CheckItem>
                  <CheckItem>
                    Audit events are append-only; review them under{" "}
                    <Link href="/audit" className="text-violet-300 underline-offset-2 hover:underline">
                      Audit
                    </Link>
                    .
                  </CheckItem>
                </ul>
              </Card>
            </div>

            <Card>
              <h3 className="text-sm font-semibold text-white">Current limitations</h3>
              <ul className="mt-2 grid gap-2 text-sm text-ink/80 sm:grid-cols-2">
                <li className="flex gap-2">
                  <span aria-hidden="true" className="text-faint">
                    •
                  </span>
                  <span>Single-node deployment: no high availability or horizontal scaling in v0.1.</span>
                </li>
                <li className="flex gap-2">
                  <span aria-hidden="true" className="text-faint">
                    •
                  </span>
                  <span>
                    Local auth only: no SSO, no email invitations, no self-service password reset. Recover an admin
                    account from the host.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span aria-hidden="true" className="text-faint">
                    •
                  </span>
                  <span>
                    No per-tenant isolation: every authenticated user can see the same projects and agents.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span aria-hidden="true" className="text-faint">
                    •
                  </span>
                  <span>
                    The local hosting drivers need a working Docker daemon; without it they return explicit unavailable
                    errors.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span aria-hidden="true" className="text-faint">
                    •
                  </span>
                  <span>
                    Connected features require network access to FlightPlan and a valid account; the panel stays usable
                    when they are offline.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span aria-hidden="true" className="text-faint">
                    •
                  </span>
                  <span>
                    Back up the data directory (SQLite database and <InlineCode>files</InlineCode>) to preserve state.
                  </span>
                </li>
              </ul>
            </Card>

            <Callout tone="warning" title="Do not expose the API port publicly">
              Publish only the web port through your reverse proxy. The API on port 4100 is meant to be reached from
              the panel, the CLI and agents on your own network.
            </Callout>
          </DocSection>

          {/* Links ---------------------------------------------------------- */}
          <DocSection
            id="links"
            title="Further reading"
            lead="Jump straight to the relevant screen, or read the repository documentation for API contracts, architecture and the agent runtime."
          >
            <div>
              <h3 className="text-sm font-semibold text-white">In this panel</h3>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {IN_APP_LINKS.map((entry) => (
                  <li key={entry.href}>
                    <Link
                      href={entry.href}
                      className="block rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-sm transition hover:border-white/20 hover:bg-white/[0.06]"
                    >
                      <span className="font-medium text-ink">{entry.label}</span>
                      <span className="mt-0.5 block text-xs text-muted">{entry.description}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-white">Repository documentation</h3>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {REPO_DOCS.map((entry) => {
                  const href = repoHref(entry.path);
                  const body = (
                    <>
                      <span className="font-medium text-ink">{entry.label}</span>
                      <span className="mt-0.5 block text-xs text-muted">{entry.description}</span>
                      <span className="mt-1 block font-mono text-[11px] text-faint">{entry.path}</span>
                    </>
                  );
                  return (
                    <li key={entry.path}>
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="block rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-sm transition hover:border-white/20 hover:bg-white/[0.06]"
                        >
                          {body}
                        </a>
                      ) : (
                        <div className="rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-sm">
                          {body}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-xs text-faint">
                {REPO_URL
                  ? "These files are linked from the public source repository."
                  : "These files ship with the repository source. Set NEXT_PUBLIC_REPO_URL to turn them into links."}
              </p>
            </div>
          </DocSection>
        </main>
      </div>
    </div>
  );
}
