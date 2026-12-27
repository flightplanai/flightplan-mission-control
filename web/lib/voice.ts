/**
 * Tier 3.14 Voice client, browser speech capability detection, and pure reducer.
 *
 * Pure state and speech helpers live here (no DOM requirement at import time) so
 * Vitest can exercise them in a Node environment. Browser recognition/TTS calls
 * are only invoked by UI components after capability checks.
 */
import { apiFetch } from "./api";

export type VoiceSessionStatus = "active" | "ended";
export type VoicePhase = "idle" | "listening" | "processing" | "ended" | "error";
export type VoiceTurnSource = "speech" | "text" | "system";

export interface VoiceSession {
  id: string;
  user_id: string;
  agent_id: string | null;
  project_id: string | null;
  title: string;
  status: VoiceSessionStatus | string;
  speak_replies: boolean;
  created_at: string;
  ended_at: string | null;
  turn_count: number;
}

export interface VoiceTurn {
  id: string;
  session_id: string;
  role: "operator" | "agent" | "system" | string;
  text: string;
  source: VoiceTurnSource | string;
  message_id: string | null;
  created_at: string;
}

export interface VoiceCapabilitiesResponse {
  stt_backend: "browser" | "none" | string;
  tts_backend: "browser-local" | "none" | string;
  local_first: boolean;
  notes: string;
}

export interface VoiceSessionListResponse {
  items: VoiceSession[];
  total: number;
}

export interface VoiceSessionDetailResponse {
  session: VoiceSession;
  turns: VoiceTurn[];
}

export interface VoiceSyncResponse {
  turns: VoiceTurn[];
  added: number;
}

export interface VoiceSessionCreateInput {
  agent_id?: string | null;
  project_id?: string | null;
  title?: string;
  speak_replies?: boolean;
}

export interface VoiceTurnCreateInput {
  text: string;
  source?: "speech" | "text";
}

/* ------------------------------------------------------------------------ */
/* Browser speech interfaces & detection                                    */
/* ------------------------------------------------------------------------ */

export interface SpeechAlternativeLike {
  transcript?: string;
}

export interface SpeechResultLike {
  isFinal?: boolean;
  0?: SpeechAlternativeLike;
  length?: number;
}

export interface SpeechResultEventLike {
  results?: ArrayLike<SpeechResultLike>;
}

export interface SpeechErrorEventLike {
  error?: string;
}

export interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

export interface SpeechVoiceLike {
  name?: string;
  lang?: string;
  localService?: boolean;
  default?: boolean;
  voiceURI?: string;
}

export interface SpeechSynthesisLike {
  speak: (utterance: unknown) => void;
  cancel: () => void;
  getVoices?: () => SpeechVoiceLike[];
}

export interface SpeechUtteranceLike {
  text: string;
  lang?: string;
  voice?: SpeechVoiceLike | null;
  rate?: number;
}

export interface SpeechCapabilities {
  sttAvailable: boolean;
  ttsAvailable: boolean;
  recognitionConstructor: SpeechRecognitionConstructor | null;
  sttBackend: "browser" | "none";
  ttsBackend: "browser-local" | "none";
  unsupportedMessage: string | null;
  privacyNotice: string | null;
}

export const VOICE_UNSUPPORTED_MESSAGE =
  "Voice input not supported in this browser — type below";
export const MICROPHONE_DENIED_MESSAGE =
  "Microphone access denied. Allow microphone permissions in your browser, or type your message below.";
export const SPEECH_PRIVACY_NOTICE =
  "Browser speech recognition may send audio to the browser vendor's speech service. Use text mode for private or offline input.";
export const TTS_LOCAL_HINT =
  "Spoken replies use your browser's speech synthesis. Choose a local system voice in your browser/OS for local playback; cloud voices may send text to their provider.";

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

export function detectSpeechCapabilities(win: unknown): SpeechCapabilities {
  let recognitionConstructor: SpeechRecognitionConstructor | null = null;
  let ttsAvailable = false;

  if (isObjectLike(win)) {
    try {
      const w = win as Record<string, unknown>;
      const standard = w.SpeechRecognition;
      const webkit = w.webkitSpeechRecognition;
      if (typeof standard === "function") {
        recognitionConstructor = standard as SpeechRecognitionConstructor;
      } else if (typeof webkit === "function") {
        recognitionConstructor = webkit as SpeechRecognitionConstructor;
      }
    } catch {
      recognitionConstructor = null;
    }
    try {
      const synth = (win as Record<string, unknown>).speechSynthesis;
      ttsAvailable = isObjectLike(synth);
    } catch {
      ttsAvailable = false;
    }
  }

  const sttAvailable = recognitionConstructor !== null;
  return {
    sttAvailable,
    ttsAvailable,
    recognitionConstructor,
    sttBackend: sttAvailable ? "browser" : "none",
    ttsBackend: ttsAvailable ? "browser-local" : "none",
    unsupportedMessage: sttAvailable ? null : VOICE_UNSUPPORTED_MESSAGE,
    privacyNotice: sttAvailable ? SPEECH_PRIVACY_NOTICE : null,
  };
}

/* ------------------------------------------------------------------------ */
/* Pure state machine                                                       */
/* ------------------------------------------------------------------------ */

export interface VoiceState {
  status: VoicePhase;
  sessionId: string | null;
  sessionStatus: VoiceSessionStatus | null;
  agentId: string | null;
  title: string;
  speakReplies: boolean;
  interimTranscript: string;
  turns: VoiceTurn[];
  error: string | null;
}

export type VoiceAction =
  | { type: "START_SESSION"; session: VoiceSession }
  | { type: "LOAD_SESSION"; session: VoiceSession; turns: VoiceTurn[] }
  | { type: "RESET_SESSION" }
  | { type: "START_LISTENING" }
  | { type: "STOP_LISTENING" }
  | { type: "MIC_END" }
  | { type: "SET_INTERIM"; text: string }
  | { type: "FINAL_TRANSCRIPT"; text: string }
  | { type: "SEND_STARTED" }
  | { type: "SEND_SUCCEEDED"; turn: VoiceTurn }
  | { type: "APPEND_TURN"; turn: VoiceTurn }
  | { type: "MERGE_TURNS"; turns: VoiceTurn[] }
  | { type: "SEND_FAILED"; error: string }
  | { type: "SPEECH_ERROR"; code: string; message?: string }
  | { type: "END_SESSION" }
  | { type: "SET_SPEAK_REPLIES"; enabled: boolean }
  | { type: "CLEAR_ERROR" };

export const VOICE_STATUS_LABELS: Record<VoicePhase, string> = {
  idle: "Ready to talk",
  listening: "Listening… speak now",
  processing: "Sending to agent…",
  ended: "Session ended",
  error: "Microphone needs attention",
};

export function createInitialVoiceState(speakReplies = false): VoiceState {
  return {
    status: "idle",
    sessionId: null,
    sessionStatus: null,
    agentId: null,
    title: "",
    speakReplies,
    interimTranscript: "",
    turns: [],
    error: null,
  };
}

export function dedupeTurns(turns: readonly VoiceTurn[]): VoiceTurn[] {
  const seen = new Set<string>();
  const out: VoiceTurn[] = [];
  for (const turn of turns) {
    if (!turn || typeof turn.id !== "string" || seen.has(turn.id)) continue;
    seen.add(turn.id);
    out.push(turn);
  }
  return out;
}

export function mergeTurns(
  existing: readonly VoiceTurn[],
  incoming: readonly VoiceTurn[],
): VoiceTurn[] {
  return dedupeTurns([...existing, ...incoming]);
}

function appendUniqueTurn(turns: readonly VoiceTurn[], turn: VoiceTurn): VoiceTurn[] {
  if (turns.some((item) => item.id === turn.id)) return turns.slice();
  return [...turns, turn];
}

export function voiceReducer(state: VoiceState, action: VoiceAction): VoiceState {
  switch (action.type) {
    case "START_SESSION": {
      const ended = action.session.status === "ended";
      return {
        ...state,
        status: ended ? "ended" : "idle",
        sessionId: action.session.id,
        sessionStatus: ended ? "ended" : "active",
        agentId: action.session.agent_id,
        title: action.session.title,
        interimTranscript: "",
        turns: [],
        error: null,
      };
    }
    case "LOAD_SESSION": {
      const ended = action.session.status === "ended";
      return {
        ...state,
        status: ended ? "ended" : "idle",
        sessionId: action.session.id,
        sessionStatus: ended ? "ended" : "active",
        agentId: action.session.agent_id,
        title: action.session.title,
        interimTranscript: "",
        turns: dedupeTurns(action.turns),
        error: null,
      };
    }
    case "RESET_SESSION":
      return createInitialVoiceState(state.speakReplies);
    case "START_LISTENING":
      if (state.status === "ended" || state.sessionStatus === "ended") return state;
      if (state.status !== "idle" && state.status !== "error") return state;
      return { ...state, status: "listening", interimTranscript: "", error: null };
    case "STOP_LISTENING":
    case "MIC_END":
      if (state.status !== "listening") return state;
      return { ...state, status: "idle", interimTranscript: "" };
    case "SET_INTERIM":
      if (state.status !== "listening") return state;
      return { ...state, interimTranscript: action.text };
    case "FINAL_TRANSCRIPT": {
      if (state.status !== "listening") return state;
      if (!action.text.trim()) {
        return { ...state, status: "idle", interimTranscript: "" };
      }
      return { ...state, status: "processing", interimTranscript: "", error: null };
    }
    case "SEND_STARTED":
      if (state.status === "ended" || state.sessionStatus === "ended") return state;
      if (state.status === "processing") return state;
      return { ...state, status: "processing", interimTranscript: "", error: null };
    case "APPEND_TURN":
      if (state.turns.some((item) => item.id === action.turn.id)) return state;
      return { ...state, turns: appendUniqueTurn(state.turns, action.turn) };
    case "MERGE_TURNS": {
      const merged = mergeTurns(state.turns, action.turns);
      if (merged.length === state.turns.length) return state;
      return { ...state, turns: merged };
    }
    case "SEND_SUCCEEDED":
      return {
        ...state,
        status:
          state.status === "ended" || state.sessionStatus === "ended" ? "ended" : "idle",
        interimTranscript: "",
        turns: appendUniqueTurn(state.turns, action.turn),
        error: null,
      };
    case "SEND_FAILED":
      if (state.status === "ended" || state.sessionStatus === "ended") {
        return { ...state, error: action.error || state.error };
      }
      return {
        ...state,
        status: "error",
        interimTranscript: "",
        error: action.error || "Could not send your message. You can retry or type below.",
      };
    case "SPEECH_ERROR": {
      if (state.status === "ended" || state.sessionStatus === "ended") return state;
      if (action.code === "not-allowed" || action.code === "service-not-allowed") {
        return {
          ...state,
          status: "error",
          interimTranscript: "",
          error: MICROPHONE_DENIED_MESSAGE,
        };
      }
      if (action.code === "no-speech") {
        return {
          ...state,
          status: "idle",
          interimTranscript: "",
          error: "No speech was detected. Try again or type your message below.",
        };
      }
      if (action.code === "aborted") {
        return { ...state, status: "idle", interimTranscript: "", error: null };
      }
      const custom = action.message?.trim();
      return {
        ...state,
        status: "error",
        interimTranscript: "",
        error:
          custom ||
          `Microphone error (${action.code || "unknown"}). Try again or type your message below.`,
      };
    }
    case "END_SESSION":
      return {
        ...state,
        status: "ended",
        sessionStatus: state.sessionId ? "ended" : state.sessionStatus,
        interimTranscript: "",
        error: null,
      };
    case "SET_SPEAK_REPLIES":
      return { ...state, speakReplies: action.enabled };
    case "CLEAR_ERROR":
      if (state.status === "error") {
        return { ...state, status: "idle", error: null };
      }
      if (state.error === null) return state;
      return { ...state, error: null };
    default:
      return state;
  }
}

/* ------------------------------------------------------------------------ */
/* Recognition result & speechSynthesis helpers                             */
/* ------------------------------------------------------------------------ */

export function readSpeechResults(event: unknown): {
  finalText: string;
  interimText: string;
} {
  const finals: string[] = [];
  const interims: string[] = [];
  try {
    const results = (event as SpeechResultEventLike | null)?.results;
    if (!results || typeof results.length !== "number") {
      return { finalText: "", interimText: "" };
    }
    for (let i = 0; i < results.length; i += 1) {
      const result = results[i];
      if (!result || !result[0]) continue;
      const transcript = String(result[0].transcript ?? "").trim();
      if (!transcript) continue;
      if (result.isFinal) finals.push(transcript);
      else interims.push(transcript);
    }
  } catch {
    return { finalText: "", interimText: "" };
  }
  return { finalText: finals.join(" ").trim(), interimText: interims.join(" ").trim() };
}

export function pickLocalVoice(
  voices: readonly SpeechVoiceLike[] | null | undefined,
): SpeechVoiceLike | null {
  if (!voices || !Array.isArray(voices) || voices.length === 0) return null;
  const valid = voices.filter((v): v is SpeechVoiceLike => Boolean(v && typeof v === "object"));
  if (!valid.length) return null;
  const isEnglish = (v: SpeechVoiceLike) => String(v.lang ?? "").toLowerCase().startsWith("en");
  const isLocal = (v: SpeechVoiceLike) => v.localService === true;
  return (
    valid.find((v) => isLocal(v) && v.default === true && isEnglish(v)) ??
    valid.find((v) => isLocal(v) && v.default === true) ??
    valid.find((v) => isLocal(v) && isEnglish(v)) ??
    valid.find((v) => isLocal(v)) ??
    valid.find((v) => v.default === true) ??
    valid[0] ??
    null
  );
}

/**
 * Clean text for browser speech synthesis and bound length without cutting a
 * UTF-16 surrogate pair. Returns '' only when the input has no speakable text.
 */
export function prepareSpeechText(text: unknown, maxLength = 3000): string {
  if (typeof text !== "string") return "";
  const cleaned = text
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const limit = Number.isFinite(maxLength) && maxLength >= 4 ? Math.floor(maxLength) : 3000;
  if (cleaned.length <= limit) return cleaned;

  let cut = cleaned.slice(0, limit);
  const lastUnit = cut.charCodeAt(cut.length - 1);
  if (lastUnit >= 0xd800 && lastUnit <= 0xdbff) {
    cut = cut.slice(0, -1);
  }
  const lastSpace = cut.lastIndexOf(" ");
  if (lastSpace >= Math.floor(limit * 0.6)) {
    cut = cut.slice(0, lastSpace);
  }
  const trimmed = cut.trim();
  if (trimmed) return trimmed;
  const fallback = Array.from(cleaned).slice(0, limit).join("");
  return fallback || cleaned.charAt(0);
}

/* ------------------------------------------------------------------------ */
/* Typed API client                                                         */
/* ------------------------------------------------------------------------ */

function encodeId(id: string): string {
  return encodeURIComponent(id);
}

export const voiceApi = {
  capabilities: (signal?: AbortSignal) =>
    apiFetch<VoiceCapabilitiesResponse>("/api/mc/voice/capabilities", { signal }),
  listSessions: (
    params: { status?: "active" | "ended" | "all"; limit?: number; offset?: number } = {},
    signal?: AbortSignal,
  ) => {
    const parts: string[] = [];
    if (params.status !== undefined) parts.push(`status=${encodeURIComponent(params.status)}`);
    if (params.limit !== undefined) parts.push(`limit=${encodeURIComponent(String(params.limit))}`);
    if (params.offset !== undefined) parts.push(`offset=${encodeURIComponent(String(params.offset))}`);
    const query = parts.length ? `?${parts.join("&")}` : "";
    return apiFetch<VoiceSessionListResponse>(`/api/mc/voice/sessions${query}`, { signal });
  },
  createSession: (input: VoiceSessionCreateInput) =>
    apiFetch<VoiceSession>("/api/mc/voice/sessions", { method: "POST", body: input }),
  getSession: (id: string, signal?: AbortSignal) =>
    apiFetch<VoiceSessionDetailResponse>(`/api/mc/voice/sessions/${encodeId(id)}`, { signal }),
  addTurn: (id: string, input: VoiceTurnCreateInput) =>
    apiFetch<VoiceTurn>(`/api/mc/voice/sessions/${encodeId(id)}/turns`, {
      method: "POST",
      body: { text: input.text, source: input.source ?? "text" },
    }),
  syncSession: (id: string, signal?: AbortSignal) =>
    apiFetch<VoiceSyncResponse>(`/api/mc/voice/sessions/${encodeId(id)}/sync`, {
      method: "POST",
      signal,
    }),
  endSession: (id: string) =>
    apiFetch<VoiceSession>(`/api/mc/voice/sessions/${encodeId(id)}/end`, { method: "POST" }),
  deleteSession: (id: string) =>
    apiFetch<void>(`/api/mc/voice/sessions/${encodeId(id)}`, { method: "DELETE" }),
};
