"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  integrationsApi,
  getConfigValue,
  isSecretConfigured,
  formatWhen,
  type IntegrationRecord,
  type IntegrationTestResult,
  type IntegrationType,
} from "@/lib/integrations";
import {
  INTEGRATION_META,
  STATUS_LABELS,
  type FieldSpec,
} from "./schemas";
import AgenticHostingPanel from "./AgenticHostingPanel";
import FileBrowser from "./FileBrowser";
import HostingPanel from "./HostingPanel";
import {
  Alert,
  DetailsBlock,
  IconBox,
  IconCheck,
  IconCloud,
  IconCpu,
  IconFolder,
  IconLock,
  IconServer,
  IconSpinner,
  ModeBadge,
  StatusPill,
  Toggle,
  btnGhostCls,
  btnPrimaryCls,
  btnSecondaryCls,
  cardCls,
  cn,
  inputCls,
  selectCls,
} from "./ui";

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return typeof err === "string" && err ? err : "Request failed.";
}

function integrationIcon(type: IntegrationType): ReactNode {
  switch (type) {
    case "flightplan":
      return <IconCloud className="h-5 w-5" />;
    case "local_models":
      return <IconCpu className="h-5 w-5" />;
    case "s3":
      return <IconFolder className="h-5 w-5" />;
    case "hosting":
      return <IconBox className="h-5 w-5" />;
    case "agentic_hosting":
      return <IconServer className="h-5 w-5" />;
  }
}

function initialValues(type: IntegrationType, record: IntegrationRecord | null | undefined): Record<string, string> {
  const meta = INTEGRATION_META[type];
  const next: Record<string, string> = {};
  for (const field of meta.fields) {
    if (field.secret) continue;
    const raw = getConfigValue(record, field.name);
    if (raw === undefined || raw === null) {
      next[field.name] = field.defaultValue ?? "";
    } else {
      next[field.name] = String(raw);
    }
  }
  return next;
}

function mergeRecord(
  previous: IntegrationRecord | null,
  next: IntegrationRecord | null | undefined,
  type: IntegrationType,
): IntegrationRecord {
  const base: IntegrationRecord = previous || { type };
  if (!next || typeof next !== "object") return { ...base, type };
  return { ...base, ...next, type: next.type || type };
}

function sameValues(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if ((a[key] ?? "") !== (b[key] ?? "")) return false;
  }
  return true;
}

export interface IntegrationCardProps {
  type: IntegrationType;
  /** List item from `GET /api/mc/integrations`, used as initial data. */
  summary?: IntegrationRecord | null;
  /** Called after a save or test so parent views can refresh summaries. */
  onChanged?: () => void;
}

export default function IntegrationCard({ type, summary, onChanged }: IntegrationCardProps) {
  const meta = INTEGRATION_META[type];
  const headingId = `${type}-heading`;
  const enabledId = useId();

  const [record, setRecord] = useState<IntegrationRecord | null>(summary ?? null);
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(type, summary));
  const [baseline, setBaseline] = useState<Record<string, string>>(() => initialValues(type, summary));
  const [enabled, setEnabled] = useState<boolean>(() => Boolean(summary?.enabled));
  const [baselineEnabled, setBaselineEnabled] = useState<boolean>(() => Boolean(summary?.enabled));
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [cleared, setCleared] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<IntegrationTestResult | null>(null);

  const dirty = useMemo(
    () =>
      enabled !== baselineEnabled ||
      Object.values(cleared).some(Boolean) ||
      Object.keys(secretInputs).some((key) => (secretInputs[key] || "").trim().length > 0) ||
      !sameValues(values, baseline),
    [values, baseline, enabled, baselineEnabled, cleared, secretInputs],
  );
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  /** Replace the whole form from a server record. */
  const resetFrom = useCallback(
    (next: IntegrationRecord) => {
      const fresh = initialValues(type, next);
      setRecord(next);
      setValues(fresh);
      setBaseline(fresh);
      setEnabled(Boolean(next.enabled));
      setBaselineEnabled(Boolean(next.enabled));
      setSecretInputs({});
      setCleared({});
    },
    [type],
  );

  /** Merge fresh server data without clobbering edits in progress. */
  const applyServerRecord = useCallback(
    (next: IntegrationRecord) => {
      setRecord((prev) => mergeRecord(prev, next, type));
      if (!dirtyRef.current) {
        const fresh = initialValues(type, next);
        setValues(fresh);
        setBaseline(fresh);
        setEnabled(Boolean(next.enabled));
        setBaselineEnabled(Boolean(next.enabled));
        setCleared({});
      }
    },
    [type],
  );

  // Load the full integration detail once (the list endpoint may be a subset).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const detail = await integrationsApi.get(type);
        if (!cancelled && detail && typeof detail === "object") {
          applyServerRecord(detail);
        }
      } catch {
        // Keep the summary data; the card stays usable as long as the API is up.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [type, applyServerRecord]);

  const isVisible = useCallback(
    (field: FieldSpec): boolean => {
      if (!field.showWhen) return true;
      return field.showWhen.equals.includes(values[field.showWhen.field] ?? "");
    },
    [values],
  );

  const setValue = (name: string, value: string) => {
    setNotice(null);
    setTestResult(null);
    setValues((prev) => ({ ...prev, [name]: value }));
  };

  const setSecret = (name: string, value: string) => {
    setNotice(null);
    setTestResult(null);
    setSecretInputs((prev) => ({ ...prev, [name]: value }));
    if (value && cleared[name]) {
      setCleared((prev) => ({ ...prev, [name]: false }));
    }
  };

  const toggleCleared = (name: string, next: boolean) => {
    setNotice(null);
    setTestResult(null);
    setCleared((prev) => ({ ...prev, [name]: next }));
    if (next) setSecretInputs((prev) => ({ ...prev, [name]: "" }));
  };

  const onDiscard = () => {
    setError(null);
    setNotice(null);
    setTestResult(null);
    setSecretInputs({});
    setCleared({});
    setValues(baseline);
    setEnabled(baselineEnabled);
  };

  const onSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    setTestResult(null);
    try {
      const payload: Record<string, unknown> = { enabled };
      const clearSecrets: string[] = [];

      for (const field of meta.fields) {
        if (!isVisible(field)) continue;
        if (field.secret) {
          const typed = (secretInputs[field.name] || "").trim();
          if (cleared[field.name]) {
            clearSecrets.push(field.name);
          } else if (typed) {
            payload[field.name] = typed;
          }
          continue;
        }
        const raw = (values[field.name] ?? "").trim();
        if (field.kind === "number") {
          if (raw === "") continue;
          const parsed = Number(raw);
          if (!Number.isFinite(parsed)) {
            throw new Error(`${field.label} must be a number.`);
          }
          payload[field.name] = parsed;
        } else {
          payload[field.name] = raw;
        }
      }

      const updated = await integrationsApi.update(type, payload, { clearSecrets });

      let fresh: IntegrationRecord | null = null;
      try {
        fresh = await integrationsApi.get(type);
      } catch {
        fresh = updated && typeof updated === "object" && !Array.isArray(updated) ? updated : null;
      }

      if (fresh && typeof fresh === "object") {
        resetFrom(mergeRecord(record, fresh, type));
      } else {
        const fallback: IntegrationRecord = {
          ...(updated && typeof updated === "object" ? updated : {}),
          type,
          enabled,
        };
        const nextRecord = mergeRecord(record, fallback, type);
        setRecord(nextRecord);
        setBaseline(values);
        setBaselineEnabled(enabled);
        setSecretInputs({});
        setCleared({});
      }

      setNotice(`${meta.shortLabel} settings saved.`);
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const onTest = async () => {
    setTesting(true);
    setError(null);
    setNotice(null);
    setTestResult(null);
    try {
      const result = await integrationsApi.test(type);
      setTestResult(result);
      setRecord((prev) => ({
        ...(prev || { type }),
        type,
        status: result.ok ? "ok" : "error",
        message: result.message,
        last_checked_at: new Date().toISOString(),
      }));
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const status =
    typeof record?.status === "string" && record.status
      ? record.status
      : enabled
        ? "unconfigured"
        : "disabled";
  const statusLabel = STATUS_LABELS[status] || status;
  const driver = values.driver || "";
  const savedDriver = String(getConfigValue(record, "driver") ?? driver ?? "");
  const savedMaxAgents = Number(getConfigValue(record, "max_agents"));
  const maxAgents = Number.isFinite(savedMaxAgents) && savedMaxAgents > 0 ? savedMaxAgents : 4;
  const disabledInputs = saving;

  return (
    <section
      id={`integration-${type}`}
      aria-labelledby={headingId}
      className={cn(cardCls, "scroll-mt-24 p-4 sm:p-5")}
      data-testid={`integration-${type}`}
    >
      {/* Header ------------------------------------------------------------ */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-violet-300">
            {integrationIcon(type)}
          </span>
          <div className="min-w-0">
            <h2 id={headingId} className="text-base font-semibold text-ink">
              {meta.label}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <ModeBadge mode={meta.mode} />
              <StatusPill status={status} label={statusLabel} testId={`integration-${type}-status`} />
            </div>
          </div>
        </div>
        <Link
          href="/docs#integrations"
          className="shrink-0 text-xs font-medium text-violet-300 underline-offset-2 hover:text-violet-200 hover:underline"
        >
          Setup guide
        </Link>
      </div>

      <p className="mt-3 text-sm leading-relaxed text-ink/80">{meta.description}</p>
      {meta.note ? (
        <p className="mt-2 border-l-2 border-white/15 pl-3 text-xs leading-relaxed text-muted">{meta.note}</p>
      ) : null}

      {/* Form -------------------------------------------------------------- */}
      <form
        className="mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          void onSave();
        }}
        noValidate
      >
        <div className="rounded-lg border border-white/10 bg-white/[0.02] px-3 py-3">
          <Toggle
            id={enabledId}
            checked={enabled}
            onChange={(next) => {
              setNotice(null);
              setTestResult(null);
              setEnabled(next);
            }}
            disabled={disabledInputs}
            label="Enable this integration"
            description={
              enabled
                ? "Mission Control may use this integration when its configuration is valid."
                : "Disabled integrations are left untouched and never called."
            }
            testId={`integration-${type}-enabled`}
          />
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {meta.fields.filter(isVisible).map((field) => {
            const id = `${type}-${field.name}`;
            const helpId = `${id}-help`;
            const configured = field.secret ? isSecretConfigured(record, field.name) : false;
            const isCleared = Boolean(cleared[field.name]);
            const secretValue = secretInputs[field.name] ?? "";
            const describedBy = field.help ? helpId : undefined;

            return (
              <div key={field.name} className={cn("min-w-0", (field.kind === "url" || field.kind === "select") && "sm:col-span-2")}>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={id} className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink/80">
                    <span>{field.label}</span>
                    {field.secret ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-muted">
                        <IconLock className="h-2.5 w-2.5" />
                        Write-only
                      </span>
                    ) : null}
                    {field.optional ? (
                      <span className="text-[10px] font-normal uppercase tracking-wide text-faint">Optional</span>
                    ) : null}
                  </label>
                  {field.secret && configured ? (
                    isCleared ? (
                      <span className="inline-flex items-center gap-2 text-[11px] text-amber-200">
                        Will be cleared on save
                        <button
                          type="button"
                          className="underline underline-offset-2 hover:text-white"
                          onClick={() => toggleCleared(field.name, false)}
                          data-testid={`integration-${type}-${field.name}-undo-clear`}
                        >
                          Undo
                        </button>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-accent">
                        <IconCheck className="h-3 w-3" /> Saved
                        <button
                          type="button"
                          className="text-muted underline underline-offset-2 hover:text-rose-200"
                          onClick={() => toggleCleared(field.name, true)}
                          data-testid={`integration-${type}-${field.name}-clear`}
                        >
                          Clear
                        </button>
                      </span>
                    )
                  ) : null}
                </div>

                {field.kind === "select" && field.options ? (
                  <div className="relative">
                    <select
                      id={id}
                      value={values[field.name] ?? ""}
                      onChange={(e) => setValue(field.name, e.target.value)}
                      className={selectCls}
                      disabled={disabledInputs}
                      aria-describedby={describedBy}
                      data-testid={`integration-${type}-${field.name}`}
                    >
                      {field.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </div>
                ) : field.secret ? (
                  <input
                    id={id}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={secretValue}
                    onChange={(e) => setSecret(field.name, e.target.value)}
                    placeholder={
                      configured && !isCleared ? "•••••••• saved — leave blank to keep" : field.placeholder
                    }
                    className={inputCls}
                    disabled={disabledInputs || isCleared}
                    aria-describedby={describedBy}
                    data-testid={`integration-${type}-${field.name}`}
                  />
                ) : (
                  <input
                    id={id}
                    type={field.kind === "number" ? "number" : field.kind === "url" ? "url" : "text"}
                    inputMode={field.kind === "number" ? "numeric" : field.kind === "url" ? "url" : undefined}
                    min={field.min}
                    max={field.max}
                    autoComplete="off"
                    spellCheck={false}
                    value={values[field.name] ?? ""}
                    onChange={(e) => setValue(field.name, e.target.value)}
                    placeholder={field.placeholder}
                    className={inputCls}
                    disabled={disabledInputs}
                    aria-describedby={describedBy}
                    data-testid={`integration-${type}-${field.name}`}
                  />
                )}

                {field.help ? (
                  <p id={helpId} className="mt-1 text-xs leading-relaxed text-muted">
                    {field.help}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        {/* Messages -------------------------------------------------------- */}
        <div className="mt-4 space-y-2" aria-live="polite">
          {error ? (
            <Alert tone="error" testId={`integration-${type}-error`}>
              {error}
            </Alert>
          ) : null}
          {notice ? (
            <Alert tone="success" testId={`integration-${type}-notice`}>
              {notice}
            </Alert>
          ) : null}
          {testResult ? (
            <Alert
              tone={testResult.ok ? "success" : "error"}
              title={testResult.ok ? "Connection test passed" : "Connection test failed"}
              testId={`integration-${type}-result`}
            >
              {testResult.message}
              <DetailsBlock details={testResult.details} />
            </Alert>
          ) : null}
          {dirty && !saving ? (
            <p className="text-xs text-amber-200" data-testid={`integration-${type}-dirty`}>
              Unsaved changes. Save first — connection tests use the saved configuration.
            </p>
          ) : null}
        </div>

        {/* Actions --------------------------------------------------------- */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="submit"
            className={btnPrimaryCls}
            disabled={saving || testing || !dirty}
            data-testid={`integration-${type}-save`}
          >
            {saving ? <IconSpinner /> : null}
            {saving ? "Saving…" : "Save changes"}
          </button>
          <button
            type="button"
            className={btnSecondaryCls}
            onClick={() => void onTest()}
            disabled={saving || testing || dirty}
            data-testid={`integration-${type}-test`}
          >
            {testing ? <IconSpinner /> : null}
            {testing ? "Testing…" : "Test connection"}
          </button>
          {dirty ? (
            <button
              type="button"
              className={btnGhostCls}
              onClick={onDiscard}
              disabled={saving}
              data-testid={`integration-${type}-discard`}
            >
              Discard changes
            </button>
          ) : null}
          <span className="ml-auto text-xs text-faint" data-testid={`integration-${type}-last-checked`}>
            Last checked: {formatWhen(record?.last_checked_at)}
          </span>
        </div>

        {record?.message ? (
          <p className="mt-2 text-xs text-muted" data-testid={`integration-${type}-message`}>
            {record.message}
          </p>
        ) : null}
      </form>

      {/* Type-specific panels ---------------------------------------------- */}
      {type === "s3" ? <FileBrowser enabled={Boolean(record?.enabled ?? enabled)} /> : null}
      {type === "hosting" ? <HostingPanel driver={savedDriver} enabled={Boolean(record?.enabled)} /> : null}
      {type === "agentic_hosting" ? (
        <AgenticHostingPanel
          driver={savedDriver}
          enabled={Boolean(record?.enabled)}
          maxAgents={maxAgents}
        />
      ) : null}
    </section>
  );
}
