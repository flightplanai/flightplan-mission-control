"use client";

import { useEffect, useRef, useState } from "react";
import { API_BASE, getToken } from "@/lib/api";
import { decodeMcStreamEvent, parseSseChunk } from "@/lib/chatStream";

export type DirectiveStreamState = "connecting" | "live" | "polling";

const INITIAL_RETRY_MS = 2_000;
const MAX_RETRY_MS = 30_000;

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Authenticated fetch-based SSE consumer for `/api/mc/events/stream` tailored to
 * directive changes (same transport pattern as chat's useChatEventStream, since
 * EventSource cannot attach Authorization headers). Callers run polling as
 * fallback whenever the returned state is not `"live"`.
 */
export function useDirectivesLiveStream({
  onDirectiveEvent,
  enabled = true,
}: {
  onDirectiveEvent: () => void;
  enabled?: boolean;
}): DirectiveStreamState {
  const [state, setState] = useState<DirectiveStreamState>("connecting");
  const callbackRef = useRef(onDirectiveEvent);
  useEffect(() => {
    callbackRef.current = onDirectiveEvent;
  }, [onDirectiveEvent]);

  useEffect(() => {
    if (!enabled) {
      setState("polling");
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let retryMs = INITIAL_RETRY_MS;

    const run = async () => {
      while (!signal.aborted) {
        const token = getToken();
        if (!token) {
          setState("polling");
          await abortableDelay(10_000, signal);
          continue;
        }

        setState((previous) => (previous === "live" ? "polling" : previous));
        try {
          const response = await fetch(`${API_BASE}/api/mc/events/stream`, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: "text/event-stream",
            },
            cache: "no-store",
            signal,
          });
          if (signal.aborted) return;
          if (!response.ok || !response.body) {
            throw new Error(`Event stream returned HTTP ${response.status}`);
          }

          retryMs = INITIAL_RETRY_MS;
          setState("live");

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let rest = "";
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              const text = decoder.decode(value, { stream: true });
              if (!text) continue;
              const parsed = parseSseChunk(rest, text);
              rest = parsed.rest;
              for (const frame of parsed.frames) {
                const decoded = decodeMcStreamEvent(frame);
                if (decoded && (decoded.type === "directive.created" || decoded.type === "directive.updated")) {
                  callbackRef.current();
                }
              }
            }
          } finally {
            try {
              reader.releaseLock();
            } catch {
              // Reader already released on abort.
            }
          }
          if (signal.aborted) return;
          throw new Error("Event stream closed");
        } catch (err) {
          if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
          setState("polling");
          await abortableDelay(retryMs, signal);
          retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
        }
      }
    };

    void run();
    return () => {
      controller.abort();
    };
  }, [enabled]);

  return state;
}
