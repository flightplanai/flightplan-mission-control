"use client";

import type { CSSProperties, HTMLAttributes, ReactNode } from "react";

/* -------------------------------------------------------------------------- */
/* Class helpers                                                               */
/* -------------------------------------------------------------------------- */

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export const cardCls = "rounded-xl border border-white/10 bg-white/[0.03] shadow-sm";
export const inputCls =
  "w-full rounded-lg border border-white/10 bg-surface/70 px-3 py-2 text-sm text-ink placeholder:text-faint shadow-inner outline-none transition focus:border-violet-400/70 focus:ring-2 focus:ring-violet-500/25 disabled:cursor-not-allowed disabled:opacity-50";
export const selectCls = cn(inputCls, "appearance-none pr-8");
export const btnPrimaryCls =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-violet-500 px-3.5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-violet-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:cursor-not-allowed disabled:opacity-50";
export const btnSecondaryCls =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-3.5 py-2 text-sm font-medium text-ink transition hover:bg-white/[0.09] focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50";
export const btnGhostCls =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-ink/80 transition hover:bg-white/[0.06] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50";
export const btnDangerCls =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/10 px-3.5 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-500/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:cursor-not-allowed disabled:opacity-50";

/* -------------------------------------------------------------------------- */
/* Icons (inline SVG, no external dependency)                                  */
/* -------------------------------------------------------------------------- */

interface IconProps {
  className?: string;
  style?: CSSProperties;
}

function Svg({ children, className, style }: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className || "h-4 w-4"}
      style={style}
    >
      {children}
    </svg>
  );
}

export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);
export const IconAlert = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
  </Svg>
);
export const IconRefresh = (p: IconProps) => (
  <Svg {...p}>
    <path d="M21 12a9 9 0 1 1-2.6-6.4" />
    <path d="M21 3v6h-6" />
  </Svg>
);
export const IconUpload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="M17 8l-5-5-5 5" />
    <path d="M12 3v12" />
  </Svg>
);
export const IconDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="M7 10l5 5 5-5" />
    <path d="M12 15V3" />
  </Svg>
);
export const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 6h18" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
  </Svg>
);
export const IconLock = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </Svg>
);
export const IconServer = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="4" width="18" height="7" rx="2" />
    <rect x="3" y="13" width="18" height="7" rx="2" />
    <path d="M7 8h.01" />
    <path d="M7 17h.01" />
  </Svg>
);
export const IconCloud = (p: IconProps) => (
  <Svg {...p}>
    <path d="M17.5 19a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.2 9.5 4.5 4.5 0 0 0 7 19h10.5Z" />
  </Svg>
);
export const IconFolder = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
  </Svg>
);
export const IconBox = (p: IconProps) => (
  <Svg {...p}>
    <path d="M21 8 12 3 3 8v8l9 5 9-5Z" />
    <path d="M3 8l9 5 9-5" />
    <path d="M12 13v8" />
  </Svg>
);
export const IconCpu = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
  </Svg>
);
export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);
export const IconSpinner = ({ className }: IconProps) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={cn("h-4 w-4 animate-spin motion-reduce:animate-none", className)}
  >
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
    <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

/* -------------------------------------------------------------------------- */
/* Primitives                                                                  */
/* -------------------------------------------------------------------------- */

export function Card({
  children,
  className,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { children: ReactNode }) {
  return (
    <div className={cn(cardCls, className)} {...rest}>
      {children}
    </div>
  );
}

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-muted">
      <IconSpinner className={className} />
      {label ? <span>{label}</span> : <span className="sr-only">Loading</span>}
    </span>
  );
}

export interface Tone {
  box: string;
  dot: string;
  text: string;
  dotClass: string;
}

export function statusTone(status: string | undefined | null): Tone {
  switch (status) {
    case "ok":
      return {
        box: "border-accent/30 bg-accent/10 text-accent",
        dot: "bg-accent",
        text: "text-accent",
        dotClass: "bg-accent",
      };
    case "error":
      return {
        box: "border-rose-400/40 bg-rose-500/10 text-rose-200",
        dot: "bg-rose-400",
        text: "text-rose-200",
        dotClass: "bg-rose-400",
      };
    case "disabled":
      return {
        box: "border-white/10 bg-white/[0.04] text-muted",
        dot: "bg-faint",
        text: "text-muted",
        dotClass: "bg-faint",
      };
    default:
      return {
        box: "border-amber-400/30 bg-amber-500/10 text-amber-200",
        dot: "bg-amber-400",
        text: "text-amber-200",
        dotClass: "bg-amber-400",
      };
  }
}

export function StatusPill({
  status,
  label,
  testId,
}: {
  status: string;
  label: string;
  testId?: string;
}) {
  const tone = statusTone(status);
  return (
    <span
      data-testid={testId}
      data-status={status}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        tone.box,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", tone.dot)} aria-hidden="true" />
      {label}
    </span>
  );
}

export function ModeBadge({ mode }: { mode: "connected" | "local" | "either" }) {
  const text = mode === "connected" ? "Connected" : mode === "local" ? "Local" : "Local or connected";
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-xs font-medium text-ink/80">
      {mode === "local" ? (
        <IconServer className="h-3 w-3" />
      ) : mode === "connected" ? (
        <IconCloud className="h-3 w-3" />
      ) : (
        <IconFolder className="h-3 w-3" />
      )}
      {text}
    </span>
  );
}

export function Alert({
  tone = "error",
  title,
  children,
  testId,
}: {
  tone?: "error" | "success" | "info" | "warning";
  title?: string;
  children: ReactNode;
  testId?: string;
}) {
  const styles: Record<string, string> = {
    error: "border-rose-400/40 bg-rose-500/10 text-rose-100",
    success: "border-accent/40 bg-accent/10 text-accent",
    info: "border-sky-400/30 bg-sky-500/10 text-sky-100",
    warning: "border-amber-400/35 bg-amber-500/10 text-amber-100",
  };
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      data-testid={testId}
      className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", styles[tone])}
    >
      <span className="mt-0.5 shrink-0">
        {tone === "success" ? <IconCheck className="h-4 w-4" /> : <IconAlert className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1 break-words">
        {title ? <p className="font-medium">{title}</p> : null}
        <div className={title ? "mt-0.5 opacity-90" : undefined}>{children}</div>
      </div>
    </div>
  );
}

export function DetailsBlock({ details }: { details: unknown }) {
  if (details === undefined || details === null) return null;
  let text: string;
  if (typeof details === "string") {
    text = details;
  } else {
    try {
      text = JSON.stringify(details, null, 2);
    } catch {
      text = String(details);
    }
  }
  if (!text || text === "{}" || text === "null") return null;
  return (
    <details className="mt-2 text-xs text-ink/80">
      <summary className="cursor-pointer select-none text-muted hover:text-ink">
        Technical details
      </summary>
      <pre className="mt-2 max-h-56 overflow-auto rounded-lg border border-white/10 bg-bg/70 p-2.5 font-mono text-[11px] leading-relaxed text-ink/80">
        {text}
      </pre>
    </details>
  );
}

export function Toggle({
  id,
  checked,
  onChange,
  disabled,
  label,
  description,
  testId,
}: {
  id: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  description?: string;
  testId?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="cursor-pointer select-none">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {description ? <span className="mt-0.5 block text-xs text-muted">{description}</span> : null}
      </label>
      <span className="relative inline-flex shrink-0 items-center">
        <input
          id={id}
          data-testid={testId}
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <label
          htmlFor={id}
          aria-hidden="true"
          className={cn(
            "h-6 w-11 cursor-pointer rounded-full border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-violet-400 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-bg",
            checked ? "border-violet-400/60 bg-violet-500" : "border-white/15 bg-white/10",
            disabled && "cursor-not-allowed opacity-50",
          )}
        >
          <span
            className={cn(
              "mt-0.5 block h-5 w-5 rounded-full bg-white shadow transition-transform",
              checked ? "translate-x-[22px]" : "translate-x-0.5",
            )}
          />
        </label>
      </span>
    </div>
  );
}
