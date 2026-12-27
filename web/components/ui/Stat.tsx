import Link from "next/link";
import { cx } from "@/lib/format";

export function StatCard({
  label,
  value,
  hint,
  icon,
  testId,
  href,
  tone = "default",
  className: extraClassName,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon?: React.ReactNode;
  testId?: string;
  href?: string;
  tone?: "default" | "accent" | "amber";
  className?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="mc-label">{label}</span>
        {icon && (
          <span
            className={cx(
              "flex h-7 w-7 items-center justify-center rounded-md border border-line/10 bg-raised/60 text-muted",
              tone === "accent" && "border-accent/20 bg-accent/10 text-accent",
              tone === "amber" && "border-amber-400/20 bg-amber-400/10 text-amber-200",
            )}
            aria-hidden
          >
            {icon}
          </span>
        )}
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span
          className="tabular text-2xl font-semibold tracking-tight text-ink sm:text-3xl"
          data-testid={testId}
        >
          {value}
        </span>
      </div>
      {hint && <p className="mt-1.5 text-xs leading-relaxed text-faint">{hint}</p>}
    </>
  );

  const className = cx(
    "group block rounded-xl border border-line/15 bg-surface/80 p-4 shadow-card transition-colors sm:p-5",
    href && "hover:border-line/30 hover:bg-raised/60",
    tone === "accent" && "border-accent/20",
    extraClassName,
  );

  if (href) {
    return (
      <Link href={href} className={className} data-testid={testId ? `${testId}-link` : undefined}>
        {body}
      </Link>
    );
  }
  return <div className={className}>{body}</div>;
}
