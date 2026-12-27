import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import { cx } from "@/lib/format";
import { Button } from "./Button";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cx("mb-6 flex flex-wrap items-end justify-between gap-4", className)}>
      <div className="min-w-0 max-w-2xl">
        {eyebrow && <p className="mc-label mb-2">{eyebrow}</p>}
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-[28px] sm:leading-tight">{title}</h1>
        {description && <p className="mt-1.5 text-sm leading-relaxed text-muted text-pretty">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-2.5 py-16 text-sm text-muted">
      <Loader2 className="h-4 w-4 animate-spin text-accent motion-reduce:animate-none" aria-hidden />
      <span>{label}…</span>
    </div>
  );
}

export function SkeletonBlock({ className }: { className?: string }) {
  return <div className={cx("skeleton rounded-lg", className)} aria-hidden />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-line/20 bg-surface/40 px-6 py-12 text-center",
        className,
      )}
    >
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-line/15 bg-raised/60 text-muted">
        {icon ?? <Inbox className="h-5 w-5" aria-hidden />}
      </div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {description && <p className="mt-1 max-w-md text-sm leading-relaxed text-muted text-pretty">{description}</p>}
      {action && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  retryLabel = "Try again",
  className,
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cx(
        "flex flex-col items-start gap-3 rounded-xl border border-rose-400/25 bg-rose-500/[0.07] px-5 py-4 text-sm text-rose-100 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden />
        <p className="leading-relaxed">{message}</p>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          {retryLabel}
        </Button>
      )}
    </div>
  );
}

export function Alert({
  tone = "info",
  children,
  className,
  ...rest
}: {
  tone?: "error" | "success" | "info" | "warning";
  children: React.ReactNode;
  className?: string;
} & React.HTMLAttributes<HTMLDivElement>) {
  const tones = {
    error: "border-rose-400/30 bg-rose-500/[0.08] text-rose-100",
    success: "border-accent/30 bg-accent/[0.08] text-accent",
    info: "border-sky-400/25 bg-sky-400/[0.07] text-sky-50",
    warning: "border-amber-400/30 bg-amber-400/[0.08] text-amber-50",
  } as const;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx("rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed", tones[tone], className)}
      {...rest}
    >
      {children}
    </div>
  );
}

/** Screen-reader live region for transient success messages. */
export function LiveRegion({ message }: { message: string | null }) {
  return (
    <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      {message ?? ""}
    </p>
  );
}

/** Compact definition-list row used in detail panels. */
export function MetaItem({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("min-w-0", className)}>
      <dt className="mc-label">{label}</dt>
      <dd className="mt-1 break-words text-sm text-ink">{children}</dd>
    </div>
  );
}

export function InlineCode({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <code
      className={cx(
        "rounded-md border border-line/15 bg-bg/70 px-1.5 py-0.5 font-mono text-[12px] text-ink/90",
        className,
      )}
    >
      {children}
    </code>
  );
}
