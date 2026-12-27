import { afterEach, describe, expect, it, vi } from "vitest";
import { apiUrl } from "./api";
import {
  MICROPHONE_DENIED_MESSAGE,
  VOICE_STATUS_LABELS,
  VOICE_UNSUPPORTED_MESSAGE,
  createInitialVoiceState,
  dedupeTurns,
  detectSpeechCapabilities,
  mergeTurns,
  pickLocalVoice,
  prepareSpeechText,
  readSpeechResults,
  voiceApi,
  voiceReducer,
  type SpeechVoiceLike,
  type VoiceSession,
  type VoiceState,
  type VoiceTurn,
} from "./voice";

function makeTurn(id: string, overrides: Partial<VoiceTurn> = {}): VoiceTurn {
  return {
    id,
    session_id: "vs-1",
    role: "operator",
    text: `turn ${id}`,
    source: "text",
    message_id: null,
    created_at: "2026-12-24T10:00:00Z",
    ...overrides,
  };
}

function makeSession(overrides: Partial<VoiceSession> = {}): VoiceSession {
  return {
    id: "vs-1",
    user_id: "u-1",
    agent_id: "agent-1",
    project_id: null,
    title: "Voice with Scout",
    status: "active",
    speak_replies: false,
    created_at: "2026-12-24T10:00:00Z",
    ended_at: null,
    turn_count: 0,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("detectSpeechCapabilities", () => {
  it("detects standard SpeechRecognition with speechSynthesis", () => {
    const ctor = function MockRecognition() {};
    const synth = { speak: vi.fn(), cancel: vi.fn() };
    const caps = detectSpeechCapabilities({ SpeechRecognition: ctor, speechSynthesis: synth });
    expect(caps.sttAvailable).toBe(true);
    expect(caps.ttsAvailable).toBe(true);
    expect(caps.recognitionConstructor).toBe(ctor);
    expect(caps.sttBackend).toBe("browser");
    expect(caps.ttsBackend).toBe("browser-local");
    expect(caps.unsupportedMessage).toBeNull();
    expect(caps.privacyNotice?.toLowerCase()).toContain("browser vendor");
  });

  it("detects webkitSpeechRecognition fallback", () => {
    const ctor = function WebkitRecognition() {};
    const caps = detectSpeechCapabilities({ webkitSpeechRecognition: ctor });
    expect(caps.sttAvailable).toBe(true);
    expect(caps.recognitionConstructor).toBe(ctor);
    expect(caps.ttsAvailable).toBe(false);
    expect(caps.ttsBackend).toBe("none");
  });

  it("handles unsupported browsers and absent speechSynthesis with friendly copy", () => {
    const caps = detectSpeechCapabilities({});
    expect(caps.sttAvailable).toBe(false);
    expect(caps.ttsAvailable).toBe(false);
    expect(caps.recognitionConstructor).toBeNull();
    expect(caps.unsupportedMessage).toBe(VOICE_UNSUPPORTED_MESSAGE);
    expect(caps.privacyNotice).toBeNull();
  });

  it("never throws on null, undefined, primitives, or throwing getters", () => {
    expect(() => detectSpeechCapabilities(null)).not.toThrow();
    expect(() => detectSpeechCapabilities(undefined)).not.toThrow();
    expect(detectSpeechCapabilities(42).sttAvailable).toBe(false);
    const hostile = Object.create(null, {
      SpeechRecognition: {
        get() {
          throw new Error("blocked");
        },
      },
    });
    expect(detectSpeechCapabilities(hostile).sttAvailable).toBe(false);
    expect(detectSpeechCapabilities({ SpeechRecognition: "not-a-function" }).sttAvailable).toBe(false);
  });
});

describe("voiceReducer", () => {
  it("moves initial idle -> active session -> listening -> interim -> processing -> appended", () => {
    const initial = createInitialVoiceState();
    expect(initial.status).toBe("idle");
    expect(VOICE_STATUS_LABELS[initial.status]).toBe("Ready to talk");

    const started = voiceReducer(initial, { type: "START_SESSION", session: makeSession() });
    expect(started.status).toBe("idle");
    expect(started.sessionId).toBe("vs-1");
    expect(started.agentId).toBe("agent-1");

    const listening = voiceReducer(started, { type: "START_LISTENING" });
    expect(listening.status).toBe("listening");
    expect(VOICE_STATUS_LABELS[listening.status]).toBe("Listening… speak now");
    // Starting listening twice is a no-op.
    expect(voiceReducer(listening, { type: "START_LISTENING" })).toBe(listening);

    const interim = voiceReducer(listening, { type: "SET_INTERIM", text: "summarize" });
    expect(interim.interimTranscript).toBe("summarize");
    // Interim updates outside listening are ignored.
    expect(voiceReducer(started, { type: "SET_INTERIM", text: "ignored" }).interimTranscript).toBe("");

    const processing = voiceReducer(interim, { type: "FINAL_TRANSCRIPT", text: "  summarize tasks  " });
    expect(processing.status).toBe("processing");
    expect(processing.interimTranscript).toBe("");
    expect(VOICE_STATUS_LABELS[processing.status]).toBe("Sending to agent…");

    const turn = makeTurn("t1", { text: "summarize tasks", source: "speech" });
    const done = voiceReducer(processing, { type: "SEND_SUCCEEDED", turn });
    expect(done.status).toBe("idle");
    expect(done.turns.map((t) => t.id)).toEqual(["t1"]);
    // Duplicate completion for same turn id is deduped.
    const deduped = voiceReducer(done, { type: "SEND_SUCCEEDED", turn });
    expect(deduped.turns).toHaveLength(1);
  });

  it("handles empty final transcript, MIC_END, and STOP_LISTENING cleanly", () => {
    const listening = voiceReducer(createInitialVoiceState(), { type: "START_LISTENING" });
    const withInterim = voiceReducer(listening, { type: "SET_INTERIM", text: "partial words" });
    const ended = voiceReducer(withInterim, { type: "MIC_END" });
    expect(ended.status).toBe("idle");
    expect(ended.interimTranscript).toBe("");

    const emptyFinal = voiceReducer(withInterim, { type: "FINAL_TRANSCRIPT", text: "   " });
    expect(emptyFinal.status).toBe("idle");
    expect(emptyFinal.interimTranscript).toBe("");

    const stopped = voiceReducer(withInterim, { type: "STOP_LISTENING" });
    expect(stopped.status).toBe("idle");
    expect(stopped.interimTranscript).toBe("");
    // MIC_END when not listening is a no-op.
    expect(voiceReducer(stopped, { type: "MIC_END" })).toBe(stopped);
  });

  it("maps microphone permission denial to friendly error and recovers on retry or clear", () => {
    const listening = voiceReducer(createInitialVoiceState(), { type: "START_LISTENING" });
    const denied = voiceReducer(listening, { type: "SPEECH_ERROR", code: "not-allowed" });
    expect(denied.status).toBe("error");
    expect(denied.error).toBe(MICROPHONE_DENIED_MESSAGE);
    expect(denied.error).toContain("Microphone");
    expect(denied.error?.toLowerCase()).toContain("type your message below");
    // We model listening via status === 'listening'.
    expect(denied.status === "listening").toBe(false);

    const serviceDenied = voiceReducer(listening, { type: "SPEECH_ERROR", code: "service-not-allowed" });
    expect(serviceDenied.error).toBe(MICROPHONE_DENIED_MESSAGE);

    const retried = voiceReducer(denied, { type: "START_LISTENING" });
    expect(retried.status).toBe("listening");
    expect(retried.error).toBeNull();

    const noSpeech = voiceReducer(listening, { type: "SPEECH_ERROR", code: "no-speech" });
    expect(noSpeech.status).toBe("idle");
    expect(noSpeech.error).toContain("No speech");

    const aborted = voiceReducer(listening, { type: "SPEECH_ERROR", code: "aborted" });
    expect(aborted).toEqual({ ...listening, status: "idle", error: null, interimTranscript: "" });

    const generic = voiceReducer(listening, { type: "SPEECH_ERROR", code: "audio-capture" });
    expect(generic.status).toBe("error");
    expect(generic.error).toContain("Microphone");

    const cleared = voiceReducer(denied, { type: "CLEAR_ERROR" });
    expect(cleared.status).toBe("idle");
    expect(cleared.error).toBeNull();
  });

  it("blocks sends while ended, ends cleanly, and loads/reset sessions", () => {
    let state = voiceReducer(createInitialVoiceState(true), {
      type: "START_SESSION",
      session: makeSession(),
    });
    state = voiceReducer(state, { type: "SEND_STARTED" });
    expect(state.status).toBe("processing");
    // Duplicate SEND_STARTED while processing is a no-op.
    expect(voiceReducer(state, { type: "SEND_STARTED" })).toBe(state);

    state = voiceReducer(state, {
      type: "SEND_FAILED",
      error: "Network unreachable",
    });
    expect(state.status).toBe("error");
    expect(state.error).toBe("Network unreachable");

    state = voiceReducer(state, { type: "END_SESSION" });
    expect(state.status).toBe("ended");
    expect(VOICE_STATUS_LABELS[state.status]).toBe("Session ended");
    expect(voiceReducer(state, { type: "SEND_STARTED" })).toBe(state);
    expect(voiceReducer(state, { type: "START_LISTENING" })).toBe(state);
    expect(voiceReducer(state, { type: "FINAL_TRANSCRIPT", text: "nope" })).toBe(state);

    const endedSession = makeSession({ status: "ended", ended_at: "2026-12-24T11:00:00Z" });
    const loaded = voiceReducer(state, {
      type: "LOAD_SESSION",
      session: endedSession,
      turns: [makeTurn("a"), makeTurn("a", { text: "duplicate" }), makeTurn("b")],
    });
    expect(loaded.status).toBe("ended");
    expect(loaded.sessionStatus).toBe("ended");
    expect(loaded.turns.map((t) => t.id)).toEqual(["a", "b"]);

    const reset = voiceReducer(loaded, { type: "RESET_SESSION" });
    expect(reset.status).toBe("idle");
    expect(reset.sessionId).toBeNull();
    expect(reset.turns).toEqual([]);
    expect(reset.speakReplies).toBe(true); // preference preserved across sessions

    const toggled = voiceReducer(reset, { type: "SET_SPEAK_REPLIES", enabled: false });
    expect(toggled.speakReplies).toBe(false);
  });

  it("dedupes APPEND_TURN and MERGE_TURNS and merges synced agent replies", () => {
    let state: VoiceState = createInitialVoiceState();
    state = voiceReducer(state, { type: "APPEND_TURN", turn: makeTurn("1") });
    const unchanged = voiceReducer(state, { type: "APPEND_TURN", turn: makeTurn("1") });
    expect(unchanged).toBe(state);

    const merged = voiceReducer(state, {
      type: "MERGE_TURNS",
      turns: [makeTurn("1"), makeTurn("2", { role: "agent", text: "Reply" })],
    });
    expect(merged.turns.map((t) => t.id)).toEqual(["1", "2"]);

    expect(dedupeTurns([makeTurn("x"), makeTurn("x"), makeTurn("y")])).toHaveLength(2);
    expect(mergeTurns([makeTurn("1")], [makeTurn("1"), makeTurn("3")])).toHaveLength(2);

    // SEND_STARTED from idle/error works, END_SESSION from processing records session end.
    const sending = voiceReducer(state, { type: "SEND_STARTED" });
    expect(sending.status).toBe("processing");
    const finishedEnded = voiceReducer(sending, { type: "END_SESSION" });
    expect(finishedEnded.status).toBe("ended");
    expect(
      voiceReducer(finishedEnded, { type: "SEND_FAILED", error: "late failure" }).status,
    ).toBe("ended");
  });

  it("handles ended session starts, active loads, and late completions deterministically", () => {
    const endedStart = voiceReducer(createInitialVoiceState(), {
      type: "START_SESSION",
      session: makeSession({ status: "ended" }),
    });
    expect(endedStart.status).toBe("ended");
    expect(endedStart.sessionStatus).toBe("ended");

    const activeLoad = voiceReducer(endedStart, {
      type: "LOAD_SESSION",
      session: makeSession({ id: "vs-2" }),
      turns: [makeTurn("t9")],
    });
    expect(activeLoad.status).toBe("idle");
    expect(activeLoad.sessionId).toBe("vs-2");
    expect(activeLoad.turns.map((t) => t.id)).toEqual(["t9"]);

    const lateDone = voiceReducer(endedStart, {
      type: "SEND_SUCCEEDED",
      turn: makeTurn("late"),
    });
    expect(lateDone.status).toBe("ended");
    expect(lateDone.turns.map((t) => t.id)).toEqual(["late"]);
  });

  it("clears non-fatal error field via CLEAR_ERROR and ignores mic actions in ended state", () => {
    const base = { ...createInitialVoiceState(), error: "stale warning" };
    expect(voiceReducer(base, { type: "CLEAR_ERROR" }).error).toBeNull();
    expect(voiceReducer(base, { type: "CLEAR_ERROR" }).status).toBe("idle");
    const ended = voiceReducer(base, { type: "END_SESSION" });
    expect(voiceReducer(ended, { type: "SPEECH_ERROR", code: "not-allowed" })).toBe(ended);
    expect(voiceReducer(ended, { type: "CLEAR_ERROR" }).status).toBe("ended");
  });
});

describe("speech synthesis helpers", () => {
  const voices: SpeechVoiceLike[] = [
    { name: "Cloud English", lang: "en-US", localService: false, default: true },
    { name: "Local French", lang: "fr-FR", localService: true, default: false },
    { name: "Local Samantha", lang: "en-US", localService: true, default: false },
    { name: "Local Default", lang: "en-GB", localService: true, default: true },
  ];

  it("prefers localService English/default voices and handles empty or nullish lists", () => {
    expect(pickLocalVoice(voices)?.name).toBe("Local Default");
    expect(pickLocalVoice([voices[0]])?.name).toBe("Cloud English"); // fallback when no local
    expect(pickLocalVoice(voices.filter((v) => v.name === "Local French"))?.name).toBe("Local French");
    expect(pickLocalVoice([])).toBeNull();
    expect(pickLocalVoice(null)).toBeNull();
    expect(pickLocalVoice(undefined)).toBeNull();
  });

  it("sanitizes and truncates long speech text without splitting surrogate pairs", () => {
    expect(prepareSpeechText("  hello\n\t world  ")).toBe("hello world");
    expect(prepareSpeechText(null)).toBe("");
    expect(prepareSpeechText("   ")).toBe("");

    const max = 40;
    // Emoji starts at code-unit offset 39 so a naive slice(0, 40) cuts its surrogate pair.
    const tricky = "a".repeat(39) + "😀" + "b".repeat(100);
    const truncated = prepareSpeechText(tricky, max);
    expect(truncated.length).toBeLessThanOrEqual(max);
    expect(truncated.endsWith("\ud83d")).toBe(false);
    expect(truncated.length).toBeGreaterThan(0);

    const veryLong = "Word ".repeat(1000);
    const cut = prepareSpeechText(veryLong, 3000);
    expect(cut.length).toBeLessThanOrEqual(3000);
    expect(cut.length).toBeGreaterThan(2000);
  });

  it("reads final and interim transcripts safely from recognition result events", () => {
    const event = {
      results: [
        Object.assign([{ transcript: "Hello " }], { isFinal: true }),
        Object.assign([{ transcript: "world" }], { isFinal: false }),
      ],
    };
    expect(readSpeechResults(event)).toEqual({ finalText: "Hello", interimText: "world" });
    expect(readSpeechResults(null)).toEqual({ finalText: "", interimText: "" });
    expect(readSpeechResults({ results: [[]] })).toEqual({ finalText: "", interimText: "" });
  });
});

describe("voiceApi HTTP client", () => {
  it("builds session list/create/get URLs and request bodies", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return jsonResponse(makeSession());
    });
    vi.stubGlobal("fetch", fetchMock);

    await voiceApi.listSessions({ status: "active", limit: 10, offset: 5 });
    expect(calls[0].url).toBe(
      apiUrl("/api/mc/voice/sessions?status=active&limit=10&offset=5"),
    );

    await voiceApi.listSessions();
    expect(calls[1].url).toBe(apiUrl("/api/mc/voice/sessions"));

    await voiceApi.createSession({ agent_id: "a 1", speak_replies: true });
    expect(calls[2].url).toBe(apiUrl("/api/mc/voice/sessions"));
    expect(calls[2].init.method).toBe("POST");
    expect(JSON.parse(String(calls[2].init.body))).toEqual({ agent_id: "a 1", speak_replies: true });

    await voiceApi.getSession("session/one");
    expect(calls[3].url).toBe(apiUrl("/api/mc/voice/sessions/session%2Fone"));
    expect(calls[3].init.method).toBe("GET");
  });

  it("builds turn, sync, end, delete, and capabilities requests", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      if (String(url).endsWith("/capabilities")) {
        return jsonResponse({
          stt_backend: "browser",
          tts_backend: "browser-local",
          local_first: true,
          notes: "ok",
        });
      }
      if (String(url).endsWith("/sync")) return jsonResponse({ turns: [], added: 0 });
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return jsonResponse(makeTurn("t1"));
    });
    vi.stubGlobal("fetch", fetchMock);

    await voiceApi.capabilities();
    expect(calls[0].url).toBe(apiUrl("/api/mc/voice/capabilities"));

    await voiceApi.addTurn("vs 1", { text: "spoken words", source: "speech" });
    expect(calls[1].url).toBe(apiUrl("/api/mc/voice/sessions/vs%201/turns"));
    expect(calls[1].init.method).toBe("POST");
    expect(JSON.parse(String(calls[1].init.body))).toEqual({
      text: "spoken words",
      source: "speech",
    });

    await voiceApi.addTurn("vs 1", { text: "typed words" });
    expect(JSON.parse(String(calls[2].init.body))).toEqual({
      text: "typed words",
      source: "text",
    });

    await voiceApi.syncSession("vs 1");
    expect(calls[3].url).toBe(apiUrl("/api/mc/voice/sessions/vs%201/sync"));
    expect(calls[3].init.method).toBe("POST");

    await voiceApi.endSession("vs 1");
    expect(calls[4].url).toBe(apiUrl("/api/mc/voice/sessions/vs%201/end"));
    expect(calls[4].init.method).toBe("POST");

    await voiceApi.deleteSession("vs 1");
    expect(calls[5].url).toBe(apiUrl("/api/mc/voice/sessions/vs%201"));
    expect(calls[5].init.method).toBe("DELETE");
  });
});
