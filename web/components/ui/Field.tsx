"use client";

import { forwardRef } from "react";
import { ChevronDown } from "lucide-react";
import { cx } from "@/lib/format";

export interface FieldProps {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  optional?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Label + control + hint/error. Pass the same id to both `htmlFor` and the
 * control so the label is associated. Hints/errors expose ids
 * `${htmlFor}-hint` / `${htmlFor}-error` for optional aria-describedby wiring.
 */
export function Field({ label, htmlFor, hint, error, required, optional, className, children }: FieldProps) {
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="flex items-baseline justify-between gap-2 text-xs font-medium text-muted">
        <span>
          {label}
          {required && (
            <span className="ml-0.5 text-accent" aria-hidden>
              {" "}
              *
            </span>
          )}
          {optional && <span className="ml-1 font-normal text-faint">(optional)</span>}
        </span>
      </label>
      {children}
      {hint && !error && (
        <p id={`${htmlFor}-hint`} className="text-xs leading-relaxed text-faint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${htmlFor}-error`} role="alert" className="text-xs leading-relaxed text-rose-300">
          {error}
        </p>
      )}
    </div>
  );
}

export function describedBy(id: string, opts: { hint?: string; error?: string | null }): string | undefined {
  const ids: string[] = [];
  if (opts.error) ids.push(`${id}-error`);
  else if (opts.hint) ids.push(`${id}-hint`);
  return ids.length ? ids.join(" ") : undefined;
}

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, invalid, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      className={cx(
        "mc-input",
        invalid && "border-rose-400/60 focus:border-rose-400 focus:ring-rose-400/20",
        className,
      )}
      aria-invalid={invalid || undefined}
      {...rest}
    />
  );
});

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, invalid, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      className={cx(
        "mc-textarea",
        invalid && "border-rose-400/60 focus:border-rose-400 focus:ring-rose-400/20",
        className,
      )}
      aria-invalid={invalid || undefined}
      {...rest}
    />
  );
});

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
  wrapperClassName?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, wrapperClassName, invalid, children, ...rest },
  ref,
) {
  return (
    <span className={cx("relative block", wrapperClassName)}>
      <select
        ref={ref}
        className={cx("mc-select", invalid && "border-rose-400/60", className)}
        aria-invalid={invalid || undefined}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
        aria-hidden
      />
    </span>
  );
});

export function Checkbox({
  label,
  description,
  className,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label: React.ReactNode;
  description?: React.ReactNode;
}) {
  return (
    <label
      className={cx(
        "flex cursor-pointer items-start gap-2.5 rounded-lg border border-line/15 bg-bg/40 px-3 py-2 text-sm transition-colors hover:border-line/30",
        className,
      )}
    >
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 rounded border-line/30" {...rest} />
      <span className="min-w-0">
        <span className="block text-ink">{label}</span>
        {description && (
          <span className="mt-0.5 block break-words font-mono text-[11px] text-faint">{description}</span>
        )}
      </span>
    </label>
  );
}
