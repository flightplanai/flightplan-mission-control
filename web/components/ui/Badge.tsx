import { cx } from "@/lib/format";

export type BadgeTone = "neutral" | "accent" | "amber" | "rose" | "sky" | "violet";

const TONES: Record<BadgeTone, string> = {
  neutral: "border-line/20 bg-line/10 text-muted",
  accent: "border-accent/25 bg-accent/10 text-accent",
  amber: "border-amber-400/25 bg-amber-400/10 text-amber-200",
  rose: "border-rose-400/25 bg-rose-400/10 text-rose-200",
  sky: "border-sky-400/25 bg-sky-400/10 text-sky-200",
  violet: "border-violet-400/25 bg-violet-400/10 text-violet-200",
};

const STATUS_TONES: Record<string, BadgeTone> = {
  online: "accent",
  active: "accent",
  approved: "accent",
  done: "accent",
  ok: "accent",
  healthy: "accent",
  success: "accent",
  connected: "accent",
  in_progress: "sky",
  working: "sky",
  queued: "amber",
  pending: "amber",
  stale: "amber",
  blocked: "amber",
  paused: "amber",
  offline: "rose",
  failed: "rose",
  rejected: "rose",
  error: "rose",
  disabled: "neutral",
  never_connected: "neutral",
  cancelled: "neutral",
  archived: "neutral",
};

const DOT_TONES: Record<BadgeTone, string> = {
  neutral: "bg-faint",
  accent: "bg-accent",
  amber: "bg-amber-300",
  rose: "bg-rose-300",
  sky: "bg-sky-300",
  violet: "bg-violet-300",
};

export function statusTone(status: string | null | undefined): BadgeTone {
  if (!status) return "neutral";
  return STATUS_TONES[String(status).toLowerCase()] ?? "neutral";
}

export function Badge({
  tone = "neutral",
  dot = false,
  className,
  children,
}: {
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-5",
        TONES[tone],
        className,
      )}
    >
      {dot && <span className={cx("h-1.5 w-1.5 rounded-full", DOT_TONES[tone])} aria-hidden />}
      {children}
    </span>
  );
}

export function StatusBadge({
  status,
  className,
  showDot = true,
}: {
  status: string | null | undefined;
  className?: string;
  showDot?: boolean;
}) {
  const value = status ? String(status) : "unknown";
  return (
    <Badge tone={statusTone(value)} dot={showDot} className={cx("capitalize", className)}>
      {value.replace(/_/g, " ")}
    </Badge>
  );
}
