"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  AudioLines,
  History,
  Mic,
  MicOff,
  Plus,
  Radio,
  Send,
  ShieldCheck,
  Square,
  Volume2,
} from "lucide-react";
import { api } from "@/lib/api";
import { cx, errorMessage, formatDateTime } from "@/lib/format";
import type { Agent } from "@/lib/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  EmptyState,
  Field,
  Input,
  LiveRegion,
  PageHeader,
  Select,
} from "@/components/ui";
import {
  MICROPHONE_DENIED_MESSAGE,
  SPEECH_PRIVACY_NOTICE,
  TTS_LOCAL_HINT,
  VOICE_STATUS_LABELS,
  VOICE_UNSUPPORTED_MESSAGE,
  createInitialVoiceState,
  detectSpeechCapabilities,
  pickLocalVoice,
  prepareSpeechText,
  readSpeechResults,
  voiceApi,
  voiceReducer,
  type SpeechCapabilities,
  type SpeechRecognitionInstance,
  type VoiceSession,
  type VoiceTurn,
} from "@/lib/voice";

const EXAMPLE_PROMPTS = [
  "Summarize open tasks in this workspace",
  "What approvals are waiting on me?",
  "Which agents are currently online?",
  "Draft a status update for today",
];

const FALLBACK_CAPABILITIES: SpeechCapabilities = {
  sttAvailable: false,
  ttsAvailable: false,
  recognitionConstructor: null,
  sttBackend: "none",
  ttsBackend: "none",
  unsupportedMessage: null,
  privacyNotice: null,
};

function agentPresenceTone(status: string): string {
  if (status === "online") return "bg-accent";
  if (status === "stale") return "bg-amber-400";
  if (status === "disabled") return "bg-rose-400";
  return "bg-neutral-500";
}

function formatTime(value: string): string {
  const formatted = formatDateTime(value);
  return formatted || value;
}

export default function VoicePage() {
  const [state, dispatch] = useReducer(voiceReducer, undefined, () => createInitialVoiceState(false));
  const [caps, setCaps] = useState<SpeechCapabilities | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentsError, setAgentsError] = useState<string | null>(null);
  const [session, setSession] = useState<VoiceSession | null>(null);
  const [draftAgentId, setDraftAgentId] = useState("");
  const [speakReplies, setSpeakReplies] = useState(false);
  const [composer, setComposer] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState<string | null>(null);

  const [history, setHistory] = useState<VoiceSession[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(true);

  const sessionRef = useRef<VoiceSession | null>(null);
  const stateRef = useRef(state);
  const speakRepliesRef = useRef(false);
  const sendingLockRef = useRef(false);
  const sessionGenRef = useRef(0);
  const syncInFlightRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const submitTextRef = useRef<(text: string, source: "speech" | "text") => Promise<void>>(
    async () => {},
  );
  const inputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    speakRepliesRef.current = speakReplies;
  }, [speakReplies]);

  const capabilities = caps ?? FALLBACK_CAPABILITIES;

  const stopRecognition = useCallback((mode: "stop" | "abort" = "stop") => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (!rec) return;
    try {
      if (mode === "abort" && typeof rec.abort === "function") rec.abort();
      else rec.stop();
    } catch {
      // Recognition may already be stopped; never surface cleanup errors.
    }
  }, []);

  const cancelSpeech = useCallback(() => {
    try {
      if (typeof window !== "undefined" && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore synthesis teardown errors.
    }
  }, []);

  const speakAloud = useCallback((text: string) => {
    try {
      if (typeof window === "undefined" || !window.speechSynthesis) return;
      const synth = window.speechSynthesis;
      const clean = prepareSpeechText(text, 3000);
      if (!clean || typeof window.SpeechSynthesisUtterance !== "function") return;
      synth.cancel();
      const utterance = new window.SpeechSynthesisUtterance(clean);
      const voices = typeof synth.getVoices === "function" ? synth.getVoices() : [];
      const chosen = pickLocalVoice(voices);
      if (chosen) utterance.voice = chosen as SpeechSynthesisVoice;
      if (chosen?.lang) utterance.lang = chosen.lang;
      synth.speak(utterance);
    } catch {
      // Speech output is best-effort; transcript always remains available.
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const result = await voiceApi.listSessions({ status: "all", limit: 50, offset: 0 });
      setHistory(result.items);
      setHistoryTotal(result.total);
      setHistoryLoading(false);
    } catch {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    setCaps(detectSpeechCapabilities(window));
  }, []);

  useEffect(() => {
    let active = true;
    api.agents
      .list()
      .then((result) => {
        if (active) setAgents(result.items);
      })
      .catch((err: unknown) => {
        if (active) setAgentsError(errorMessage(err, "Could not load agents."));
      });
    void refreshHistory();
    return () => {
      active = false;
    };
  }, [refreshHistory]);

  useEffect(() => {
    return () => {
      stopRecognition("abort");
      cancelSpeech();
    };
  }, [cancelSpeech, stopRecognition]);

  useEffect(() => {
    if (state.status === "ended") {
      stopRecognition("abort");
      cancelSpeech();
    }
  }, [cancelSpeech, state.status, stopRecognition]);

  const refreshTurnCount = useCallback((sessionId: string, count: number) => {
    setSession((prev) => {
      if (!prev || prev.id !== sessionId) return prev;
      const next = { ...prev, turn_count: Math.max(prev.turn_count, count) };
      sessionRef.current = next;
      return next;
    });
  }, []);

  const submitText = useCallback(
    async (rawText: string, source: "speech" | "text") => {
      const cleaned = rawText.trim();
      if (!cleaned) return;
      if (cleaned.length > 4000) {
        setPageError("Messages must be 4,000 characters or fewer. Shorten your message and try again.");
        return;
      }
      if (sendingLockRef.current) return;
      const existing = sessionRef.current;
      if (existing && existing.status === "ended") {
        setPageError(
          "This session has ended. Start a new session or choose Resume as new session to continue.",
        );
        return;
      }

      sendingLockRef.current = true;
      const gen = sessionGenRef.current;
      setSending(true);
      setPageError(null);
      dispatch({ type: "SEND_STARTED" });
      try {
        let activeSession = existing;
        if (!activeSession || activeSession.status !== "active") {
          activeSession = await voiceApi.createSession({
            agent_id: draftAgentId || null,
            speak_replies: speakRepliesRef.current,
          });
          if (gen !== sessionGenRef.current) return;
          sessionRef.current = activeSession;
          setSession(activeSession);
          setDraftAgentId(activeSession.agent_id ?? "");
          dispatch({ type: "START_SESSION", session: activeSession });
        }
        const activeId = activeSession.id;
        const targetAgentId = activeSession.agent_id;
        const turn = await voiceApi.addTurn(activeId, { text: cleaned, source });
        if (gen !== sessionGenRef.current) return;
        dispatch({ type: "SEND_SUCCEEDED", turn });
        refreshTurnCount(activeId, stateRef.current.turns.length + 1);
        setComposer("");
        setLiveMessage(targetAgentId ? "Message sent to agent." : "Note saved to session.");
        void refreshHistory();
      } catch (err) {
        const message = errorMessage(err, "Could not send your message. Please try again.");
        dispatch({ type: "SEND_FAILED", error: message });
        setPageError(message);
      } finally {
        sendingLockRef.current = false;
        setSending(false);
      }
    },
    [draftAgentId, refreshHistory, refreshTurnCount],
  );

  useEffect(() => {
    submitTextRef.current = submitText;
  }, [submitText]);

  const startListening = useCallback(() => {
    const Ctor = capabilities.recognitionConstructor;
    if (!capabilities.sttAvailable || !Ctor) return;
    if (sessionRef.current?.status === "ended") return;

    stopRecognition("abort");
    let recognition: SpeechRecognitionInstance;
    try {
      recognition = new Ctor();
    } catch {
      dispatch({
        type: "SPEECH_ERROR",
        code: "init-failed",
        message: "Microphone recognizer could not start in this browser. You can type below instead.",
      });
      return;
    }

    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    let deliveredFinal = false;

    recognition.onresult = (event) => {
      if (deliveredFinal) return;
      const { finalText, interimText } = readSpeechResults(event);
      if (interimText) {
        dispatch({ type: "SET_INTERIM", text: interimText });
      }
      if (finalText) {
        deliveredFinal = true;
        dispatch({ type: "FINAL_TRANSCRIPT", text: finalText });
        try {
          recognition.stop();
        } catch {
          // onend will still settle listening state.
        }
        void submitTextRef.current(finalText, "speech");
      }
    };

    recognition.onerror = (event) => {
      dispatch({ type: "SPEECH_ERROR", code: event?.error || "unknown" });
    };

    recognition.onend = () => {
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
      dispatch({ type: "MIC_END" });
    };

    recognitionRef.current = recognition;
    dispatch({ type: "START_LISTENING" });
    try {
      recognition.start();
    } catch (err) {
      recognitionRef.current = null;
      dispatch({
        type: "SPEECH_ERROR",
        code: "start-failed",
        message: errorMessage(
          err,
          "Could not start the microphone. Allow access or type your message below.",
        ),
      });
    }
  }, [capabilities, stopRecognition]);

  const handleMicClick = () => {
    if (state.status === "listening") {
      stopRecognition("stop");
      dispatch({ type: "STOP_LISTENING" });
      return;
    }
    startListening();
  };

  const handleNewSession = async () => {
    const gen = ++sessionGenRef.current;
    stopRecognition("abort");
    cancelSpeech();
    setPageError(null);
    setComposer("");
    const current = sessionRef.current;
    try {
      if (current && current.status === "active") {
        await voiceApi.endSession(current.id);
      }
    } catch (err) {
      setPageError(errorMessage(err, "Could not end the previous session cleanly."));
    } finally {
      if (gen !== sessionGenRef.current) return;
      sessionRef.current = null;
      setSession(null);
      dispatch({ type: "RESET_SESSION" });
      void refreshHistory();
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  };

  const handleEndSession = async () => {
    const current = sessionRef.current;
    if (!current || current.status !== "active") return;
    stopRecognition("abort");
    cancelSpeech();
    try {
      const updated = await voiceApi.endSession(current.id);
      sessionRef.current = updated;
      setSession(updated);
      dispatch({ type: "END_SESSION" });
      setLiveMessage("Session ended.");
      void refreshHistory();
    } catch (err) {
      setPageError(errorMessage(err, "Could not end the session."));
    }
  };

  const handleLoadHistorySession = async (id: string) => {
    const gen = ++sessionGenRef.current;
    stopRecognition("abort");
    cancelSpeech();
    setLoadingSession(true);
    setPageError(null);
    try {
      const detail = await voiceApi.getSession(id);
      if (gen !== sessionGenRef.current) return;
      sessionRef.current = detail.session;
      setSession(detail.session);
      setDraftAgentId(detail.session.agent_id ?? "");
      dispatch({ type: "LOAD_SESSION", session: detail.session, turns: detail.turns });
    } catch (err) {
      if (gen !== sessionGenRef.current) return;
      setPageError(errorMessage(err, "Could not load that voice session."));
    } finally {
      if (gen === sessionGenRef.current) setLoadingSession(false);
    }
  };

  const handleResumeAsNew = () => {
    stopRecognition("abort");
    cancelSpeech();
    setDraftAgentId(session?.agent_id ?? draftAgentId);
    sessionRef.current = null;
    setSession(null);
    setComposer("");
    setPageError(null);
    dispatch({ type: "RESET_SESSION" });
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleSpeakToggle = (enabled: boolean) => {
    setSpeakReplies(enabled);
    speakRepliesRef.current = enabled;
    dispatch({ type: "SET_SPEAK_REPLIES", enabled });
    if (!enabled) cancelSpeech();
  };

  const handleTextSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitText(composer, "text");
  };

  const activeAgentIdForSync =
    session && session.status === "active" && session.agent_id ? session.id : null;
  const hasTurns = state.turns.length > 0;

  useEffect(() => {
    if (!activeAgentIdForSync || !hasTurns) return;
    const syncId = activeAgentIdForSync;
    let cancelled = false;
    const controller = new AbortController();

    const poll = async () => {
      if (cancelled || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      try {
        const result = await voiceApi.syncSession(syncId, controller.signal);
        if (cancelled) return;
        const currentTurns = stateRef.current.turns;
        const knownIds = new Set(currentTurns.map((t) => t.id));
        const newAgentTurns = result.turns.filter(
          (turn) => turn.role === "agent" && !knownIds.has(turn.id),
        );
        if (result.turns.length !== currentTurns.length || newAgentTurns.length > 0) {
          dispatch({ type: "MERGE_TURNS", turns: result.turns });
          refreshTurnCount(syncId, result.turns.length);
        }
        if (newAgentTurns.length > 0) {
          setLiveMessage(
            newAgentTurns.length === 1
              ? "New agent reply received."
              : `${newAgentTurns.length} new agent replies received.`,
          );
          if (speakRepliesRef.current) {
            speakAloud(newAgentTurns.map((t) => t.text).join(". "));
          }
          void refreshHistory();
        }
      } catch {
        // Background sync is non-blocking; manual sends remain available.
      } finally {
        syncInFlightRef.current = false;
      }
    };

    const interval = window.setInterval(() => {
      void poll();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      controller.abort();
    };
  }, [activeAgentIdForSync, hasTurns, refreshHistory, refreshTurnCount, speakAloud]);

  const lastTurnId = state.turns[state.turns.length - 1]?.id;
  useEffect(() => {
    try {
      bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    } catch {
      // Non-visual environments may not implement smooth scrolling.
    }
  }, [lastTurnId, state.interimTranscript]);

  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const effectiveAgentId = session?.status === "active" ? session.agent_id : session?.agent_id ?? draftAgentId;
  const selectedAgent = effectiveAgentId ? agentById.get(effectiveAgentId) : undefined;
  const targetDisabled = Boolean(session && session.status === "active") || loadingSession;
  const endedView = session?.status === "ended";
  const placeholder = session?.status === "active"
    ? "Type a message and press Enter"
    : "Type a message — your session starts when you send";

  const micErrorMessage =
    state.error && (state.error === MICROPHONE_DENIED_MESSAGE || state.status === "error")
      ? state.error
      : null;
  const alertError = pageError || micErrorMessage;

  const statusText =
    state.status === "error" && state.error
      ? "Microphone needs attention — type below"
      : VOICE_STATUS_LABELS[state.status];

  const renderTurn = (turn: VoiceTurn) => {
    const isOperator = turn.role === "operator";
    const isSystem = turn.role === "system";
    if (isSystem) {
      return (
        <div key={turn.id} className="flex justify-center">
          <div className="max-w-[90%] rounded-lg border border-line/15 bg-bg/50 px-3 py-2 text-xs text-muted">
            <span className="mr-2 font-semibold text-faint">System</span>
            <span className="whitespace-pre-wrap break-words text-ink">{turn.text}</span>
            <span className="ml-2 text-[10px] text-faint">{formatTime(turn.created_at)}</span>
          </div>
        </div>
      );
    }
    const label = isOperator ? "You" : selectedAgent?.name || "Agent";
    return (
      <div
        key={turn.id}
        className={cx("flex flex-col gap-1", isOperator ? "items-end" : "items-start")}
      >
        <div className="flex items-center gap-2 text-xs text-muted">
          <span className="font-medium text-ink">{label}</span>
          {turn.source === "speech" && <Badge tone="accent">speech</Badge>}
          <span className="text-faint">{formatTime(turn.created_at)}</span>
        </div>
        <div
          className={cx(
            "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl border px-4 py-2.5 text-sm leading-relaxed",
            isOperator
              ? "border-accent/25 bg-accent/10 text-ink"
              : "border-line/15 bg-raised text-ink",
          )}
        >
          {turn.text}
        </div>
      </div>
    );
  };

  return (
    <div data-testid="voice-page" aria-label="Voice conversation">
      <PageHeader
        eyebrow="Talk or take notes"
        title="Voice conversation"
        description="Speak naturally to an agent or capture free operator notes. Everything is stored in your local Mission Control backend, and typing works everywhere."
        actions={
          <Button
            variant="secondary"
            onClick={() => void handleNewSession()}
            data-testid="voice-new-session-button"
          >
            <Plus className="h-4 w-4" aria-hidden />
            New session
          </Button>
        }
      />

      <LiveRegion message={liveMessage} />

      <div className="mb-4 space-y-2.5">
        <Alert tone="info">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" aria-hidden />
            <div>
              <p>{SPEECH_PRIVACY_NOTICE}</p>
              <p className="mt-1 text-xs text-muted">
                Text mode is 100% offline from speech vendors and never requires a microphone. {TTS_LOCAL_HINT}
              </p>
            </div>
          </div>
        </Alert>
        {caps !== null && !capabilities.sttAvailable && (
          <Alert tone="info" data-testid="voice-stt-unsupported">
            {VOICE_UNSUPPORTED_MESSAGE}. Your browser does not expose SpeechRecognition (Firefox and some headless browsers omit it). Text input, transcripts, and session history work fully.
          </Alert>
        )}
        {alertError && (
          <Alert tone="error">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{alertError}</span>
              {state.error && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    dispatch({ type: "CLEAR_ERROR" });
                    setPageError(null);
                  }}
                >
                  Dismiss
                </Button>
              )}
            </div>
          </Alert>
        )}
        {agentsError && <Alert tone="warning">{agentsError}</Alert>}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-8" aria-label="Voice conversation panel">
          <CardHeader
            title={session ? session.title : "New conversation"}
            description={
              session
                ? `${session.status === "active" ? "Active session" : "Ended session"} · ${session.turn_count} ${session.turn_count === 1 ? "turn" : "turns"}`
                : "Your session starts when you send your first message."
            }
            action={
              <div className="flex items-center gap-2">
                {session?.status === "active" && (
                  <Button variant="secondary" size="sm" onClick={() => void handleEndSession()}>
                    <Square className="h-3.5 w-3.5" aria-hidden />
                    End session
                  </Button>
                )}
                {session && <Badge tone={session.status === "active" ? "accent" : "neutral"}>{session.status}</Badge>}
              </div>
            }
          />

          <CardBody className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field
                label="Conversation target"
                htmlFor="voice-target"
                hint={
                  targetDisabled
                    ? "Target locked during an active session — choose New session to switch."
                    : "Choose notes-only mode or route speech to an agent’s chat channel."
                }
              >
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={cx(
                        "h-2.5 w-2.5 shrink-0 rounded-full",
                        selectedAgent ? agentPresenceTone(String(selectedAgent.status)) : "bg-sky-400",
                      )}
                      aria-hidden
                    />
                    <span className="truncate text-xs text-muted">
                      {selectedAgent ? `${selectedAgent.name} (${selectedAgent.status})` : "Operator notes only"}
                    </span>
                  </div>
                  <Select
                    id="voice-target"
                    data-testid="voice-target-select"
                    aria-label="Conversation target"
                    value={effectiveAgentId ?? ""}
                    disabled={targetDisabled}
                    onChange={(event) => {
                      const next = event.target.value;
                      setDraftAgentId(next);
                    }}
                  >
                    <option value="">Workspace notes (no agent reply)</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name} ({agent.status})
                      </option>
                    ))}
                  </Select>
                </div>
              </Field>

              <div className="flex flex-col justify-center">
                <Checkbox
                  label="Speak replies aloud"
                  data-testid="voice-speak-toggle"
                  checked={speakReplies}
                  disabled={!capabilities.ttsAvailable}
                  onChange={(event) => handleSpeakToggle(event.target.checked)}
                  description={
                    capabilities.ttsAvailable
                      ? "Browser speechSynthesis — local voices preferred when available"
                      : "Browser speech synthesis unavailable"
                  }
                />
                {capabilities.ttsAvailable && (
                  <p className="mt-2 text-xs leading-relaxed text-faint">
                    Pick a local system voice in your browser/OS settings for local-only playback.
                  </p>
                )}
              </div>
            </div>

            {endedView && (
              <Alert tone="warning" data-testid="voice-ended-banner">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span>Session ended — this transcript is read-only. Start fresh with the same target to continue.</span>
                  <Button size="sm" variant="secondary" onClick={handleResumeAsNew}>
                    Resume as new session
                  </Button>
                </div>
              </Alert>
            )}

            <div
              data-testid="voice-transcript"
              role="log"
              aria-live="polite"
              aria-label="Conversation transcript"
              className="max-h-[460px] min-h-[300px] space-y-4 overflow-y-auto rounded-xl border border-line/15 bg-bg/40 p-4"
            >
              {state.turns.length === 0 && !state.interimTranscript ? (
                <EmptyState
                  icon={<AudioLines className="h-5 w-5" aria-hidden />}
                  title="What would you like to talk through?"
                  description="Try a prompt below or press Push to talk. Prompts are copied into your composer so you can edit before sending."
                  action={
                    <div className="flex max-w-lg flex-wrap justify-center gap-2">
                      {EXAMPLE_PROMPTS.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => {
                            setComposer(prompt);
                            inputRef.current?.focus();
                          }}
                          className="rounded-full border border-line/20 bg-raised/60 px-3 py-1.5 text-left text-xs text-muted transition-colors hover:border-accent/40 hover:text-ink"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  }
                  className="py-8"
                />
              ) : (
                <>
                  {state.turns.map(renderTurn)}
                  {state.interimTranscript && (
                    <div className="flex flex-col items-end gap-1">
                      <div className="text-xs font-medium text-accent">You · speaking…</div>
                      <div className="max-w-[85%] rounded-2xl border border-accent/30 bg-accent/5 px-4 py-2.5 text-sm italic text-muted">
                        {state.interimTranscript}
                      </div>
                    </div>
                  )}
                </>
              )}
              <div ref={bottomRef} aria-hidden />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line/15 bg-bg/40 px-4 py-3">
              <div className="min-w-0">
                <div
                  role="status"
                  aria-live="polite"
                  data-testid="voice-status"
                  className={cx(
                    "text-sm font-medium",
                    state.status === "listening"
                      ? "text-accent"
                      : state.status === "error"
                        ? "text-rose-200"
                        : "text-ink",
                  )}
                >
                  {statusText}
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {capabilities.sttAvailable
                    ? "Press the mic, speak, and your message is sent automatically. You can also type below."
                    : "Type a message below — text mode works without a microphone or cloud speech API."}
                </p>
              </div>

              {capabilities.sttAvailable ? (
                <Button
                  variant={state.status === "listening" ? "primary" : "secondary"}
                  size="lg"
                  onClick={handleMicClick}
                  aria-label={state.status === "listening" ? "Stop listening" : "Push to talk"}
                  data-testid="voice-mic-button"
                  disabled={endedView}
                  className="min-w-[160px]"
                >
                  {state.status === "listening" ? (
                    <Square className="h-4 w-4" aria-hidden />
                  ) : (
                    <Mic className="h-4 w-4" aria-hidden />
                  )}
                  {state.status === "listening" ? "Stop listening" : "Push to talk"}
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="lg"
                  disabled
                  aria-label={VOICE_UNSUPPORTED_MESSAGE}
                  title={VOICE_UNSUPPORTED_MESSAGE}
                  data-testid="voice-mic-button"
                  className="min-w-[160px]"
                >
                  <MicOff className="h-4 w-4" aria-hidden />
                  Voice input unavailable
                </Button>
              )}
            </div>

            <form onSubmit={handleTextSubmit} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  ref={inputRef}
                  data-testid="voice-composer-input"
                  aria-label="Voice message"
                  value={composer}
                  onChange={(event) => setComposer(event.target.value)}
                  placeholder={placeholder}
                  maxLength={4000}
                  disabled={endedView || loadingSession}
                  autoComplete="off"
                />
              </div>
              <Button
                type="submit"
                data-testid="voice-send-button"
                loading={sending}
                disabled={!composer.trim() || endedView || loadingSession}
                aria-label="Send message"
              >
                <Send className="h-4 w-4" aria-hidden />
                Send
              </Button>
            </form>
          </CardBody>
        </Card>

        <Card className="lg:col-span-4" aria-label="Voice session history">
          <CardHeader
            title="Session history"
            description={`${historyTotal} saved ${historyTotal === 1 ? "session" : "sessions"} in this workspace`}
            action={
              <History className="h-4 w-4 text-muted" aria-label="Session history icon" />
            }
          />
          <CardBody className="space-y-2.5">
            {historyLoading ? (
              <p role="status" className="py-6 text-center text-sm text-muted">
                Loading sessions…
              </p>
            ) : history.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line/20 px-4 py-8 text-center text-sm text-muted">
                No voice sessions yet. Your saved conversations and operator notes will appear here.
              </div>
            ) : (
              <ul className="max-h-[640px] space-y-2 overflow-y-auto pr-1">
                {history.map((item) => {
                  const isSelected = session?.id === item.id;
                  const itemAgent = item.agent_id ? agentById.get(item.agent_id) : undefined;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => void handleLoadHistorySession(item.id)}
                        aria-current={isSelected ? "true" : undefined}
                        className={cx(
                          "w-full rounded-xl border p-3 text-left transition-colors",
                          isSelected
                            ? "border-accent/35 bg-accent/10"
                            : "border-line/15 bg-raised/40 hover:border-line/30 hover:bg-raised/70",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-ink">{item.title}</span>
                          <Badge tone={item.status === "active" ? "accent" : "neutral"}>{item.status}</Badge>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                          <span>{itemAgent ? itemAgent.name : "Notes only"}</span>
                          <span aria-hidden>·</span>
                          <span>{item.turn_count} turns</span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-faint">
                          <Radio className="h-3 w-3" aria-hidden />
                          {formatTime(item.created_at)}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex items-center gap-2 pt-2 text-xs text-faint">
              <Volume2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>Agent replies sync into active sessions every 3 seconds.</span>
            </div>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
