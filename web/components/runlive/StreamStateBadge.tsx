"use client";

import { Badge } from "@/components/ui";
import type { StreamState } from "./useRunLiveStream";

export function StreamStateBadge({ state }: { state: StreamState }) {
  const label = state === "live" ? "Live SSE" : state === "polling" ? "Polling (6s)" : "Connecting";
  return (
    <Badge tone={state === "live" ? "accent" : state === "polling" ? "amber" : "neutral"} dot>
      {label}
    </Badge>
  );
}
