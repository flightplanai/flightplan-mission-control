"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ExternalLink,
  Loader2,
  Send,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  AssistantApiError,
  disconnectAssistant,
  getAssistantSettings,
  listAssistantModels,
  requestFlightPlanToken,
  saveAssistantSettings,
  sendAssistantChat,
  type AssistantSettings,
  type AssistantToolAction,
  type TokenRequestResponse,
} from "@/lib/assistant";
import { AssistantMessageContent } from "./AssistantMessageContent";

const DEFAULT_FP_MODEL = "deepseek/deepseek-v4.1-flash-1214";

const BYOK_PRESETS = {
  deepseek: {
    label: "DeepSeek",
    provider: "deepseek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  openai: {
    label: "OpenAI",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  custom: {
    label: "Custom / Ollama",
    provider: "custom",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "",
  },
} as const;

type ByokPresetKey = keyof typeof BYOK_PRESETS;

const STARTER_CHIPS = [
  "What tasks are open right now?",
  "Summarize my projects and agents",
  "Help me create a task",
  "What approvals need review?",
] as const;

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  actions?: AssistantToolAction[];
}

const inputClass =
  "w-full rounded-lg border border-line/20 bg-bg px-3 py-2 text-sm text-ink placeholder:text-faint transition-colors focus:border-accent/60 focus:outline-none";

const primaryButtonClass =
  "inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-accent-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50";

const secondaryButtonClass =
  "inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-line/20 bg-raised/70 px-3 py-1.5 text-xs font-medium text-ink transition hover:border-line/35 disabled:cursor-not-allowed disabled:opacity-50";

export function FlightPlanAssistant() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"chat" | "settings">("chat");
  const [settingsTab, setSettingsTab] = useState<"flightplan" | "byok">("flightplan");

  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsTokenBanner, setNeedsTokenBanner] = useState(false);

  const [fpModel, setFpModel] = useState(DEFAULT_FP_MODEL);
  const [fpToken, setFpToken] = useState("");
  const [tokenReq, setTokenReq] = useState<TokenRequestResponse | null>(null);
  const [requestingToken, setRequestingToken] = useState(false);

  const [byokPreset, setByokPreset] = useState<ByokPresetKey>("deepseek");
  const [byokBaseUrl, setByokBaseUrl] = useState<string>(BYOK_PRESETS.deepseek.baseUrl);
  const [byokModel, setByokModel] = useState<string>(BYOK_PRESETS.deepseek.model);
  const [byokToken, setByokToken] = useState("");
  const [loadedModels, setLoadedModels] = useState<string[]>([]);
  const [modelSearch, setModelSearch] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelLoadNote, setModelLoadNote] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastFailedText, setLastFailedText] = useState<string | null>(null);

  const msgCounter = useRef(0);
  const autoSwitchedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const nextId = useCallback(() => {
    msgCounter.current += 1;
    return `m-${msgCounter.current}`;
  }, []);

  const loadSettings = useCallback(async (autoSwitch: boolean) => {
    setSettingsLoading(true);
    try {
      const data = await getAssistantSettings();
      setSettings(data);
      if (autoSwitch && !data.configured) {
        setView("settings");
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not load assistant settings.");
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  const openPanel = () => {
    setOpen(true);
    const shouldAutoSwitch = !autoSwitchedRef.current;
    autoSwitchedRef.current = true;
    void loadSettings(shouldAutoSwitch && messages.length === 0);
  };

  // Close on Escape while keeping the panel mounted across route navigation.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (view === "chat" && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending, chatError, view]);

  const handleRequestToken = async () => {
    setSaveError(null);
    setNotice(null);
    setRequestingToken(true);
    try {
      const result = await requestFlightPlanToken();
      setTokenReq(result);
      try {
        window.open(result.token_url, "_blank", "noopener,noreferrer");
      } catch {
        // Popup blocked or restricted — visible fallback link below covers this.
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not request a FlightPlan token.");
    } finally {
      setRequestingToken(false);
    }
  };

  const handleLoadModels = async () => {
    if (loadingModels) return;
    setLoadingModels(true);
    setSaveError(null);
    try {
      const res =
        settingsTab === "flightplan"
          ? await listAssistantModels({
              mode: "flightplan_token",
              token: fpToken.trim() || undefined,
            })
          : await listAssistantModels({
              mode: "byok",
              token: byokToken.trim() || undefined,
              provider: BYOK_PRESETS[byokPreset].provider,
              base_url: byokBaseUrl.trim() || undefined,
            });
      setLoadedModels(res.models);
      setModelSearch("");
      if (res.models.length > 0) {
        const nextDefault = res.default_model || res.models[0];
        if (settingsTab === "flightplan") {
          if (!res.models.includes(fpModel)) setFpModel(nextDefault);
        } else {
          if (!res.models.includes(byokModel)) setByokModel(nextDefault);
        }
        setModelLoadNote(
          `Loaded ${res.models.length} models from provider. Choose from the dropdown or type a custom model ID.`,
        );
      } else {
        setModelLoadNote("Token verified — provider listed no models. Type a model ID below.");
      }
    } catch (err) {
      setLoadedModels([]);
      setModelLoadNote(err instanceof Error ? err.message : "Could not load models from provider.");
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSaveFlightPlan = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!fpToken.trim()) {
      setSaveError("Enter your FlightPlan API token (sk-pr-...) to verify and save.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    setNotice(null);
    try {
      const next = await saveAssistantSettings({
        mode: "flightplan_token",
        token: fpToken.trim(),
        model: fpModel.trim() || DEFAULT_FP_MODEL,
      });
      setSettings(next);
      setFpToken("");
      setNeedsTokenBanner(false);
      setView("chat");
      setNotice("Token verified. FlightPlan Assistant is connected.");
    } catch (err) {
      // Keep typed token + model untouched so the user can correct and retry.
      setSaveError(err instanceof Error ? err.message : "Token verification failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveByok = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!byokToken.trim()) {
      setSaveError("Paste your provider API key to save a BYOK token.");
      return;
    }
    if (!byokBaseUrl.trim()) {
      setSaveError("Base URL is required.");
      return;
    }
    const provider = BYOK_PRESETS[byokPreset].provider;
    if (provider === "custom" && !byokModel.trim()) {
      setSaveError("Enter a model name (for example llama3.1) for the custom provider.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    setNotice(null);
    try {
      const next = await saveAssistantSettings({
        mode: "byok",
        provider,
        base_url: byokBaseUrl.trim(),
        model: byokModel.trim() || null,
        token: byokToken.trim(),
      });
      setSettings(next);
      setByokToken("");
      setNeedsTokenBanner(false);
      setView("chat");
      setNotice("BYOK token verified. FlightPlan Assistant is connected.");
    } catch (err) {
      // Never clear the typed token on verification failure.
      setSaveError(err instanceof Error ? err.message : "BYOK token verification failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    if (disconnecting) return;
    setDisconnecting(true);
    setSaveError(null);
    try {
      await disconnectAssistant();
      setSettings({
        configured: false,
        mode: null,
        provider: null,
        base_url: null,
        model: null,
        token_preview: null,
        updated_at: null,
      });
      setNotice("Token disconnected from this server.");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not disconnect token.");
    } finally {
      setDisconnecting(false);
    }
  };

  const applyPreset = (key: ByokPresetKey) => {
    const preset = BYOK_PRESETS[key];
    setByokPreset(key);
    setByokBaseUrl(preset.baseUrl);
    setByokModel(preset.model);
    setSaveError(null);
    setLoadedModels([]);
    setModelLoadNote(null);
  };

  const handleSend = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending || trimmed.length > 4000) return;

    const history = messages.slice(-20).map((m) => ({ role: m.role, content: m.content }));
    const userMsg: ChatMessage = { id: nextId(), role: "user", content: trimmed };

    setSending(true);
    setChatError(null);
    setLastFailedText(null);
    setMessages((prev) => [...prev, userMsg]);
    setDraft("");
    setView("chat");

    try {
      const res = await sendAssistantChat({ message: trimmed, history });
      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          role: "assistant",
          content: res.reply || "I didn't get a text response. Try rephrasing your request.",
          actions: Array.isArray(res.actions) ? res.actions : [],
        },
      ]);
      if (res.model) {
        setSettings((prev) => (prev ? { ...prev, model: res.model } : prev));
      }
    } catch (err) {
      // Roll back the pending user bubble and keep its text in the composer draft.
      setMessages((prev) => prev.filter((m) => m.id !== userMsg.id));
      setDraft(trimmed);
      setLastFailedText(trimmed);

      if (err instanceof AssistantApiError && err.status === 409) {
        setNeedsTokenBanner(true);
        setNotice(null);
        setView("settings");
      } else {
        setChatError(err instanceof Error ? err.message : "Failed to reach the assistant.");
      }
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        data-testid="fp-assistant-launcher"
        aria-label="Open FlightPlan Assistant"
        onClick={openPanel}
        className="fixed bottom-5 right-5 z-40 inline-flex min-h-[44px] items-center gap-2 rounded-full border border-accent/40 bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink shadow-pop transition hover:brightness-110"
      >
        <Sparkles className="h-4 w-4" aria-hidden />
        <span>FlightPlan AI</span>
      </button>
    );
  }

  const configured = Boolean(settings?.configured);

  return (
    <div
      data-testid="fp-assistant-panel"
      role="dialog"
      aria-label="FlightPlan Assistant"
      className="fixed bottom-5 right-5 z-40 flex flex-col w-[400px] max-w-[calc(100vw-1.5rem)] h-[600px] max-h-[calc(100dvh-6.5rem)] rounded-2xl border border-line/25 bg-surface text-ink shadow-pop overflow-hidden"
    >
      <header className="flex items-start justify-between gap-2 border-b border-line/15 bg-surface px-4 py-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-ink">FlightPlan Assistant</h2>
            <span className="rounded-md border border-accent/25 bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">
              Manager · MCP
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {settingsLoading && !settings ? (
              <span className="inline-flex items-center rounded-full border border-line/20 bg-raised px-2 py-0.5 text-[11px] text-muted">
                Checking…
              </span>
            ) : configured ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
                  Connected
                </span>
                {settings?.model && (
                  <span className="max-w-[200px] truncate font-mono text-[10px] text-muted" title={settings.model}>
                    {settings.model}
                  </span>
                )}
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden />
                Not connected
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="Assistant settings"
            onClick={() => {
              setView("settings");
              setSaveError(null);
            }}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition ${
              view === "settings" ? "bg-accent/15 text-accent" : "text-muted hover:bg-raised hover:text-ink"
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Close FlightPlan Assistant"
            onClick={() => setOpen(false)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </header>

      {view === "settings" ? (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-line/10 px-4 py-2">
            <button
              type="button"
              onClick={() => {
                setView("chat");
                setSaveError(null);
              }}
              className="inline-flex items-center gap-1 text-xs text-muted transition hover:text-ink"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              Back to chat
            </button>
            {settingsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-faint" aria-hidden />}
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {!configured && (
              <div className="space-y-1.5 rounded-xl border border-accent/30 bg-accent/[0.07] p-3">
                <h3 className="text-xs font-semibold text-ink">Connect your model provider to start</h3>
                <p className="text-xs leading-relaxed text-muted">
                  Paste a FlightPlan API token and choose a FlightPlan model, or switch to BYOK token to
                  use your own provider key. We verify the token and load models so you can pick one from a
                  searchable dropdown (or type a custom model ID).
                </p>
              </div>
            )}

            {needsTokenBanner && (
              <div
                role="status"
                className="rounded-xl border border-accent/30 bg-accent/10 px-3 py-2.5 text-xs leading-relaxed text-accent"
              >
                Connect a FlightPlan or BYOK token below to start chatting. Your message draft is saved
                and waiting for you in the composer.
              </div>
            )}

            {configured && settings && (
              <div className="space-y-2 rounded-xl border border-line/20 bg-raised/50 p-3 text-xs">
                <div className="font-semibold text-ink">Connected token</div>
                <dl className="space-y-1 text-muted">
                  <div className="flex justify-between gap-2">
                    <dt className="text-faint">Mode</dt>
                    <dd className="font-mono text-ink">{settings.mode}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-faint">Model</dt>
                    <dd className="max-w-[220px] truncate font-mono text-ink" title={settings.model || undefined}>
                      {settings.model || "—"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-faint">Token</dt>
                    <dd className="font-mono text-ink">{settings.token_preview || "—"}</dd>
                  </div>
                </dl>
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  disabled={disconnecting}
                  className="mt-1 inline-flex min-h-[34px] w-full items-center justify-center rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 text-xs font-medium text-rose-300 transition hover:bg-rose-400/20 disabled:opacity-50"
                >
                  {disconnecting ? "Disconnecting…" : "Disconnect token"}
                </button>
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="rounded-lg border border-accent/25 bg-accent/10 px-3 py-2 text-xs text-accent"
              >
                {notice}
              </div>
            )}

            {saveError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-xs leading-relaxed text-rose-200"
              >
                {saveError}
              </div>
            )}

            <div role="tablist" aria-label="Token connection method" className="grid grid-cols-2 gap-1.5 rounded-xl border border-line/15 bg-bg p-1">
              <button
                type="button"
                role="tab"
                aria-selected={settingsTab === "flightplan"}
                onClick={() => {
                  setSettingsTab("flightplan");
                  setSaveError(null);
                  setModelLoadNote(null);
                }}
                className={`rounded-lg px-2 py-2 text-xs font-medium transition ${
                  settingsTab === "flightplan"
                    ? "bg-raised text-ink shadow-card"
                    : "text-muted hover:text-ink"
                }`}
              >
                Request FlightPlan token
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={settingsTab === "byok"}
                onClick={() => {
                  setSettingsTab("byok");
                  setSaveError(null);
                  setModelLoadNote(null);
                }}
                className={`rounded-lg px-2 py-2 text-xs font-medium transition ${
                  settingsTab === "byok"
                    ? "bg-raised text-ink shadow-card"
                    : "text-muted hover:text-ink"
                }`}
              >
                BYOK token
              </button>
            </div>

            {settingsTab === "flightplan" ? (
              <form onSubmit={(e) => void handleSaveFlightPlan(e)} className="space-y-3">
                <p className="text-xs leading-relaxed text-muted">
                  Connect this self-hosted server to FlightPlan models using your own FlightPlan API
                  key.
                </p>
                <button
                  type="button"
                  onClick={() => void handleRequestToken()}
                  disabled={requestingToken}
                  className={secondaryButtonClass + " w-full"}
                >
                  {requestingToken ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <ExternalLink className="h-3.5 w-3.5" aria-hidden />}
                  {requestingToken ? "Requesting…" : "Request a token from FlightPlan"}
                </button>

                {tokenReq && (
                  <div className="space-y-2 rounded-xl border border-line/15 bg-raised/40 p-3 text-xs">
                    <a
                      href={tokenReq.token_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-accent underline underline-offset-2"
                    >
                      Open FlightPlan token page
                      <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                    <ol className="list-decimal space-y-1 pl-5 text-muted">
                      {tokenReq.instructions.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="fp-asst-token" className="block text-xs font-medium text-muted">
                    FlightPlan API key
                  </label>
                  <input
                    id="fp-asst-token"
                    type="password"
                    autoComplete="off"
                    placeholder="sk-pr-..."
                    aria-label="FlightPlan API token"
                    value={fpToken}
                    onChange={(e) => setFpToken(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <ProviderModelField
                  inputId="fp-asst-model"
                  inputAriaLabel="FlightPlan model"
                  model={fpModel}
                  onModelChange={setFpModel}
                  models={loadedModels}
                  search={modelSearch}
                  onSearchChange={setModelSearch}
                  loading={loadingModels}
                  note={modelLoadNote}
                  onLoad={() => void handleLoadModels()}
                  canLoad={Boolean(fpToken.trim())}
                  placeholder={DEFAULT_FP_MODEL}
                />
                <button type="submit" disabled={saving} className={primaryButtonClass}>
                  {saving ? "Verifying…" : "Verify and save"}
                </button>
              </form>
            ) : (
              <form onSubmit={(e) => void handleSaveByok(e)} className="space-y-3">
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-muted">Provider preset</span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(Object.keys(BYOK_PRESETS) as ByokPresetKey[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={byokPreset === key}
                        onClick={() => applyPreset(key)}
                        className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                          byokPreset === key
                            ? "border-accent/40 bg-accent/10 text-accent"
                            : "border-line/20 bg-raised/40 text-muted hover:text-ink"
                        }`}
                      >
                        {BYOK_PRESETS[key].label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="byok-base-url" className="block text-xs font-medium text-muted">
                    Base URL
                  </label>
                  <input
                    id="byok-base-url"
                    type="text"
                    aria-label="BYOK base URL"
                    value={byokBaseUrl}
                    onChange={(e) => setByokBaseUrl(e.target.value)}
                    className={inputClass}
                    placeholder="https://api.deepseek.com/v1"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="byok-token" className="block text-xs font-medium text-muted">
                    Provider API key
                  </label>
                  <input
                    id="byok-token"
                    type="password"
                    autoComplete="off"
                    placeholder="Paste your provider API key"
                    aria-label="BYOK token"
                    value={byokToken}
                    onChange={(e) => setByokToken(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <ProviderModelField
                  inputId="byok-model"
                  inputAriaLabel="BYOK model"
                  model={byokModel}
                  onModelChange={setByokModel}
                  models={loadedModels}
                  search={modelSearch}
                  onSearchChange={setModelSearch}
                  loading={loadingModels}
                  note={modelLoadNote}
                  onLoad={() => void handleLoadModels()}
                  canLoad={Boolean(byokToken.trim())}
                  placeholder={byokPreset === "custom" ? "llama3.1" : "Model name"}
                />
                <button type="submit" disabled={saving} className={primaryButtonClass}>
                  {saving ? "Verifying…" : "Save BYOK token"}
                </button>
              </form>
            )}

            <p className="border-t border-line/10 pt-3 text-[11px] leading-relaxed text-faint">
              Tokens are verified and stored only on this local Mission Control server and never shown
              again in full.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
            {messages.length === 0 ? (
              <div className="space-y-4 pt-2">
                <div className="space-y-1.5">
                  <h3 className="text-sm font-semibold text-ink">
                    Hi, I&apos;m your FlightPlan Assistant.
                  </h3>
                  <p className="text-xs leading-relaxed text-muted">
                    Ask me about your projects, open tasks, agents, schedules or approvals on this
                    Mission Control server.
                  </p>
                  {notice && <p className="text-xs text-accent">{notice}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {STARTER_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => void handleSend(chip)}
                      disabled={sending}
                      className="rounded-full border border-line/20 bg-raised/60 px-3 py-1.5 text-left text-xs text-muted transition hover:border-accent/40 hover:text-ink disabled:opacity-50"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((m) =>
                  m.role === "user" ? (
                    <div key={m.id} className="flex justify-end">
                      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-accent/15 px-3 py-2 text-sm text-ink">
                        {m.content}
                      </div>
                    </div>
                  ) : (
                    <div key={m.id} className="w-full">
                      <AssistantMessageContent content={m.content} />
                      {m.actions && m.actions.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {m.actions.map((action, idx) => (
                            <span
                              key={`${action.tool}-${idx}`}
                              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line/15 bg-raised px-2 py-0.5 text-[11px] text-muted"
                              title={action.tool}
                            >
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  action.status === "ok" ? "bg-accent" : "bg-amber-400"
                                }`}
                                aria-hidden
                              />
                              <span className="truncate">{action.summary || action.tool}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ),
                )}
              </div>
            )}
            {sending && (
              <div aria-live="polite" className="mt-3 flex items-center gap-2 text-xs text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden />
                <span>Thinking…</span>
              </div>
            )}
          </div>

          <div className="border-t border-line/15 bg-surface px-3 pb-3 pt-2.5">
            {chatError && (
              <div
                role="alert"
                className="mb-2 flex items-start justify-between gap-2 rounded-lg border border-rose-400/30 bg-rose-400/10 px-2.5 py-2 text-xs text-rose-200"
              >
                <span className="leading-relaxed">{chatError}</span>
                <button
                  type="button"
                  onClick={() => void handleSend(lastFailedText || draft)}
                  disabled={sending}
                  className="shrink-0 rounded-md border border-rose-300/30 px-2 py-0.5 font-medium text-rose-100 transition hover:bg-rose-400/20 disabled:opacity-50"
                >
                  Retry
                </button>
              </div>
            )}
            <div className="flex items-end gap-2">
              <textarea
                aria-label="Message FlightPlan Assistant"
                placeholder="Ask about projects, tasks, agents..."
                maxLength={4000}
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSend(draft);
                  }
                }}
                className="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl border border-line/20 bg-bg px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent/60 focus:outline-none"
              />
              <button
                type="button"
                aria-label="Send message"
                onClick={() => void handleSend(draft)}
                disabled={sending || !draft.trim()}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <p className="mt-1.5 text-[10px] text-faint">Enter to send · Shift+Enter for a new line</p>
          </div>
        </>
      )}
    </div>
  );
}


function ProviderModelField({
  inputId,
  inputAriaLabel,
  model,
  onModelChange,
  models,
  search,
  onSearchChange,
  loading,
  note,
  onLoad,
  canLoad,
  placeholder,
}: {
  inputId: string;
  inputAriaLabel: string;
  model: string;
  onModelChange: (m: string) => void;
  models: string[];
  search: string;
  onSearchChange: (s: string) => void;
  loading: boolean;
  note: string | null;
  onLoad: () => void;
  canLoad: boolean;
  placeholder: string;
}) {
  const q = search.trim().toLowerCase();
  const filtered = q ? models.filter((m) => m.toLowerCase().includes(q)) : models;
  const shown = filtered.slice(0, 80);

  return (
    <div className="space-y-2 rounded-xl border border-line/15 bg-raised/25 p-2.5">
      <button
        type="button"
        aria-label="Load models from provider"
        onClick={onLoad}
        disabled={loading || !canLoad}
        className={secondaryButtonClass + " w-full"}
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : null}
        {loading
          ? "Loading models…"
          : models.length > 0
            ? "Reload models from provider"
            : "Load models from provider"}
      </button>
      {!canLoad && models.length === 0 && (
        <p className="text-[11px] text-faint">Paste your token above, then click Load models to pick from a dropdown.</p>
      )}

      {models.length > 0 && (
        <div className="space-y-1.5">
          <input
            type="search"
            aria-label="Search provider models"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={`Search ${models.length} models…`}
            className={inputClass}
          />
          <select
            aria-label="Choose a model from dropdown"
            value={models.includes(model) ? model : ""}
            onChange={(e) => {
              if (e.target.value) onModelChange(e.target.value);
            }}
            className={inputClass}
          >
            <option value="">Choose a model ({shown.length} matches)…</option>
            {shown.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>
      )}

      {note && (
        <p role="status" className="text-[11px] leading-relaxed text-muted">
          {note}
        </p>
      )}

      <div className="space-y-1">
        <label htmlFor={inputId} className="block text-xs font-medium text-muted">
          Model
        </label>
        <input
          id={inputId}
          type="text"
          aria-label={inputAriaLabel}
          value={model}
          onChange={(e) => onModelChange(e.target.value)}
          className={inputClass}
          placeholder={placeholder}
        />
        <p className="text-[10px] text-faint">Pick from the dropdown above or type any custom model ID here.</p>
      </div>
    </div>
  );
}

export default FlightPlanAssistant;
