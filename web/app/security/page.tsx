"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ShieldAlert, ShieldCheck } from "lucide-react";
import { ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import {
  CLEAN_SAMPLE,
  INJECTION_SAMPLE,
  fetchSecurityPosture,
  levelTone,
  recommendationLabel,
  scanSecurityText,
  severityBadgeTone,
  type SecurityPosture,
  type SecurityScanResult,
} from "@/lib/security";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  PageHeader,
  StatCard,
  Textarea,
} from "@/components/ui";

const GUARANTEE_LABELS: Array<{ key: keyof SecurityPosture; label: string }> = [
  { key: "nonce_csp", label: "Per-request nonce Content-Security-Policy" },
  { key: "byok_secrets_write_only", label: "BYOK provider secrets are write-only and never serialized" },
  { key: "single_use_pairing_codes", label: "Single-use, short-lived agent pairing codes" },
];

export default function SecurityPage() {
  const [text, setText] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<SecurityScanResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const [posture, setPosture] = useState<SecurityPosture | null>(null);
  const [postureDenied, setPostureDenied] = useState(false);
  const [postureLoading, setPostureLoading] = useState(true);
  const [postureNotice, setPostureNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchSecurityPosture()
      .then((data) => {
        if (cancelled) return;
        setPosture(data);
        setPostureDenied(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 403) {
          setPostureDenied(true);
        } else {
          setPostureNotice(errorMessage(err, "Fleet security posture is currently unavailable."));
        }
      })
      .finally(() => {
        if (!cancelled) setPostureLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runScan = useCallback(async () => {
    if (!text.trim() || scanning) return;
    setScanning(true);
    setScanError(null);
    try {
      const result = await scanSecurityText(text);
      setScanResult(result);
    } catch (err) {
      setScanError(errorMessage(err, "Could not run the injection scan."));
    } finally {
      setScanning(false);
    }
  }, [text, scanning]);

  return (
    <div data-testid="security-page" className="space-y-6">
      <PageHeader
        eyebrow="Security"
        title="Fleet Security & Prompt Guard"
        description="Inspect prompts for injection and exfiltration patterns locally, and review fleet security posture."
      />

      <Card>
        <CardHeader
          title="Prompt-injection & exfiltration scanner"
          description="Local heuristic scan — nothing is sent to an LLM or stored on the server."
        />
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setText(CLEAN_SAMPLE);
                setScanError(null);
              }}
            >
              Load clean sample
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setText(INJECTION_SAMPLE);
                setScanError(null);
              }}
            >
              Load injection sample
            </Button>
          </div>

          <Textarea
            data-testid="security-scan-input"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste an agent prompt, task description, or tool instruction to scan…"
            maxLength={20000}
            aria-label="Prompt text to scan"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-faint">
              Pure regex rules run in memory. Scanned text is never logged, persisted, or sent to a model.
            </p>
            <Button
              type="button"
              data-testid="security-scan-button"
              onClick={() => void runScan()}
              disabled={scanning || !text.trim()}
            >
              {scanning ? "Scanning…" : "Scan"}
            </Button>
          </div>

          {scanError && <Alert tone="error">{scanError}</Alert>}

          <div
            data-testid="security-scan-result"
            className="rounded-xl border border-line/15 bg-raised/40 p-4"
          >
            {scanResult ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <ShieldCheck className="h-5 w-5 text-accent" aria-hidden />
                    <span
                      className={`text-lg font-semibold tabular ${levelTone(scanResult.level)}`}
                    >
                      {scanResult.risk_score} / 100
                    </span>
                    <Badge tone={scanResult.level === "high" ? "rose" : scanResult.level === "medium" ? "amber" : "sky"}>
                      {scanResult.level}
                    </Badge>
                  </div>
                  <span className="text-sm text-muted">
                    Recommendation:{" "}
                    <span className="font-medium text-ink">
                      {recommendationLabel(scanResult.recommendation)}
                    </span>
                  </span>
                </div>

                <div data-testid="security-findings">
                  {scanResult.findings.length === 0 ? (
                    <p className="text-sm text-muted">
                      No prompt-injection or exfiltration patterns matched.
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {scanResult.findings.map((finding, idx) => (
                        <li
                          key={`${finding.rule_id}-${idx}`}
                          className="rounded-lg border border-line/10 bg-surface/80 p-3.5"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={severityBadgeTone(finding.severity)}>{finding.severity}</Badge>
                            <span className="text-sm font-medium text-ink">{finding.title}</span>
                            <span className="ml-auto font-mono text-[11px] text-faint">
                              {finding.rule_id}
                            </span>
                          </div>
                          <code className="mt-2 block break-all rounded bg-midnight/70 px-2.5 py-1.5 font-mono text-xs text-sky-200">
                            {finding.excerpt}
                          </code>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted">
                Run a scan to see the risk score, level, recommendation, and matched rules.
              </p>
            )}
          </div>
        </CardBody>
      </Card>

      <section className="space-y-4" aria-label="Fleet security posture">
        <h2 className="text-base font-semibold text-ink">Fleet security posture</h2>

        {postureLoading ? (
          <Card>
            <CardBody>
              <p className="text-sm text-muted">Loading security posture…</p>
            </CardBody>
          </Card>
        ) : postureDenied ? (
          <Card data-testid="security-posture-restricted">
            <CardBody className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-sky-300" aria-hidden />
              <p className="text-sm text-muted">
                Fleet security posture is visible to admin users only.
              </p>
            </CardBody>
          </Card>
        ) : posture ? (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Refusals (24h)"
                value={posture.refusals_24h}
                hint={`${posture.refusals_total} total policy refusals`}
              />
              <StatCard label="Pending approvals" value={posture.approvals_pending} />
              <StatCard label="MCP tools exposed" value={posture.mcp_tools_count} />
              <StatCard label="Provider profiles" value={posture.provider_profiles_count} />
            </div>

            <Card>
              <CardHeader
                title="Server-reported security design notes"
                description="Flags reported by the server posture endpoint, not live browser-header probes."
              />
              <CardBody className="space-y-4">
                <p className="rounded-lg border border-line/15 bg-raised/30 px-3 py-2.5 text-xs leading-relaxed text-muted">
                  Browser policy note: Permissions-Policy sends microphone=(self) on all routes (including non-voice pages). Access still requires the browser permission prompt and is not restricted to /voice by the current policy.
                </p>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {GUARANTEE_LABELS.map((item) => {
                    const enabled = posture[item.key] === true;
                    return (
                      <li key={item.key} className="flex items-center gap-2.5 text-sm text-ink">
                        <CheckCircle2
                          className={`h-4 w-4 shrink-0 ${enabled ? "text-sky-300" : "text-muted"}`}
                          aria-hidden
                        />
                        <span>{item.label} (reported)</span>
                      </li>
                    );
                  })}
                </ul>
              </CardBody>
            </Card>
          </div>
        ) : (
          <Card>
            <CardBody>
              <p className="text-sm text-muted">
                {postureNotice || "Fleet security posture is currently unavailable."}
              </p>
            </CardBody>
          </Card>
        )}
      </section>
    </div>
  );
}
