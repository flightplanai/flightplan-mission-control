"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BookOpen, CheckCircle2, Link2, Rocket, ShieldCheck, Terminal } from "lucide-react";
import { API_BASE } from "@/lib/api";
import { pairingCommand } from "@/lib/pairingLaunch";
import {
  Alert,
  Badge,
  Card,
  CardBody,
  CardHeader,
  CopyButton,
  InlineCode,
  PageHeader,
} from "@/components/ui";

const LINK_CLASS =
  "inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-line/25 bg-raised/60 px-3.5 text-xs font-medium text-ink transition-colors hover:border-line/40 hover:text-accent";

export default function OnboardingPage() {
  // This reference page makes zero authenticated API calls. Only the browser
  // origin is read locally to build copyable commands.
  const [origin, setOrigin] = useState(API_BASE);
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const pairOneLiner = pairingCommand("fpair_paste_minted_code_here", origin);
  const envBlock = [
    `export FMC_API_URL=${origin}`,
    "export FMC_AGENT_TOKEN=fmc_replace_with_issued_agent_token",
    "export FMC_HANDLER=echo",
    "export FMC_AGENT_ID=replace_with_agent_id_optional",
    "fmc agent run",
  ].join("\n");

  const configExample = JSON.stringify(
    {
      api_url: origin,
      token: "fmc_replace_with_issued_agent_token",
      agent_id: "replace_with_agent_id_optional",
      agent_name: "local-worker",
      handler: { type: "echo" },
    },
    null,
    2,
  );
  const configPath = "~/.config/fmc/agent.json";

  return (
    <div data-testid="onboarding-page" className="space-y-6">
      <PageHeader
        eyebrow="Standalone agent setup"
        title="Onboard a local agent"
        description="Three supported ways to connect the fmc agent runtime to Mission Control. Pairing needs no admin session on the agent machine."
        actions={
          <>
            <Link href="/connect" className={LINK_CLASS}>
              <Link2 className="h-3.5 w-3.5" aria-hidden />
              Mint pairing code
            </Link>
            <Link href="/launch" className={LINK_CLASS}>
              <Rocket className="h-3.5 w-3.5" aria-hidden />
              Launch wizard
            </Link>
          </>
        }
      />

      <Alert tone="info">
        This page is static reference material and makes no authenticated API calls. Replace placeholder values
        such as <InlineCode>fpair_paste_minted_code_here</InlineCode> before running commands.
      </Alert>

      <Card>
        <CardHeader
          title="1. Secretless one-time pairing (recommended)"
          description="An admin mints an fpair_ code on Connect. The agent host exchanges it once for an agent bearer token over unauthenticated HTTP POST."
        />
        <CardBody className="space-y-3">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-muted">
            <li>
              An admin opens <Link href="/connect" className="text-accent hover:underline">Connect</Link> and
              chooses a short lifetime and least-privilege scopes.
            </li>
            <li>Copy the raw code immediately — the server stores only its SHA-256 hash.</li>
            <li>Run this on the agent host within the code lifetime:</li>
          </ol>
          <CommandBlock command={pairOneLiner} testId="onboarding-pair-command" />
          <p className="text-xs text-faint">
            Equivalent alias: <InlineCode>fmc agent enroll --code … --api-url …</InlineCode>. Add{" "}
            <InlineCode>--output /path/to/agent.json</InlineCode> to choose a custom config location.
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="2. Environment variables"
          description="Useful for containers, systemd units and ephemeral workers without writing a config file."
        />
        <CardBody className="space-y-3">
          <p className="text-sm leading-relaxed text-muted">
            Exact runtime variables read by <InlineCode>agent/fmc_agent/config.py</InlineCode>:{" "}
            <InlineCode>FMC_API_URL</InlineCode>, <InlineCode>FMC_AGENT_TOKEN</InlineCode>,{" "}
            <InlineCode>FMC_HANDLER</InlineCode> (handler type; <InlineCode>FMC_HANDLER_TYPE</InlineCode> is also
            accepted as an alias), and optional <InlineCode>FMC_AGENT_ID</InlineCode> or{" "}
            <InlineCode>FMC_AGENT_NAME</InlineCode>.
          </p>
          <CommandBlock command={envBlock} multiline testId="onboarding-env-block" />
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="3. Agent JSON config file"
          description={`Default path: ${configPath}. The runtime also honors FMC_AGENT_CONFIG.`}
        />
        <CardBody className="space-y-3">
          <CommandBlock command={configExample} multiline testId="onboarding-config-json" />
          <CommandBlock command={`mkdir -p ~/.config/fmc && chmod 700 ~/.config/fmc`} />
          <p className="text-xs text-faint">
            Save the JSON to <InlineCode>{configPath}</InlineCode> (or pass <InlineCode>--output</InlineCode> from
            pairing), run <InlineCode>chmod 600 {configPath}</InlineCode>, then start with{" "}
            <InlineCode>fmc agent run --config {configPath}</InlineCode>.
          </p>
        </CardBody>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader title="Compatibility & runtime behavior" />
          <CardBody className="space-y-3 text-sm leading-relaxed text-muted">
            <p className="flex items-center gap-2 text-ink">
              <Badge tone="accent">Python ≥ 3.9</Badge>
              <span className="text-muted">for fmc-agent (requires httpx ≥ 0.27)</span>
            </p>
            <p>
              The Mission Control API runs Python 3.12. Install from this checkout with{" "}
              <InlineCode>python -m pip install ./agent ./cli</InlineCode> so the{" "}
              <InlineCode>fmc</InlineCode> and <InlineCode>fmc-agent</InlineCode> entry points share the same client.
            </p>
            <p>
              Run event (<InlineCode>/run-events</InlineCode>), workspace memory (<InlineCode>/memory/context</InlineCode>),
              model policy, refusal (<InlineCode>/refusals</InlineCode>) and git report routes are optional
              extensions. A 404 disables or skips that telemetry gracefully; core task polling and message
              handling continue.
            </p>
            <p>
              Optional runtime settings: <InlineCode>FMC_RUN_EVENTS_ENABLED</InlineCode>,{" "}
              <InlineCode>FMC_MEMORY_CONTEXT_ENABLED</InlineCode>, <InlineCode>FMC_REPORT_GIT</InlineCode> and{" "}
              <InlineCode>FMC_GIT_REPO_PATH</InlineCode>.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Safety checklist" />
          <CardBody>
            <ul className="space-y-3 text-sm leading-relaxed text-muted">
              {[
                "Use the five default runtime scopes unless the agent genuinely needs approvals or directives.",
                "Keep pairing codes short-lived and treat them as single-use secrets until claimed; never paste a raw code into tickets or chat after use.",
                "Store agent tokens only in mode 0600 files or protected environment secrets; pair directly with the public claim endpoint.",
                "Keep Mission Control bound to localhost or place it behind TLS and authentication on a trusted network.",
                "Rotate by issuing a fresh token from the admin agent page and revoking old tokens. A claimed pairing code cannot be reused.",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-faint">
        <Terminal className="h-3.5 w-3.5" aria-hidden />
        <span>Run a single cycle first to verify config:</span>
        <InlineCode>fmc agent run --once</InlineCode>
        <ShieldCheck className="ml-2 h-3.5 w-3.5" aria-hidden />
        <BookOpen className="h-3.5 w-3.5" aria-hidden />
      </div>
    </div>
  );
}

function CommandBlock({
  command,
  multiline = false,
  testId,
}: {
  command: string;
  multiline?: boolean;
  testId?: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-line/15 bg-bg/75 p-3.5">
      <code className={`min-w-0 flex-1 font-mono text-xs text-ink ${multiline ? "whitespace-pre-wrap" : "break-all"}`}>
        {command}
      </code>
      <CopyButton text={command} testId={testId} />
    </div>
  );
}
