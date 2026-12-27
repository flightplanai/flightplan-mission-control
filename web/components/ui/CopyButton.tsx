"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cx } from "@/lib/format";

export function CopyButton({
  text,
  label = "Copy",
  className,
  testId,
  variant = "secondary",
}: {
  text: string;
  label?: string;
  className?: string;
  testId?: string;
  variant?: "secondary" | "ghost";
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  const copy = async () => {
    setFailed(false);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("clipboard unavailable");
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setFailed(true);
      window.setTimeout(() => setFailed(false), 2500);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={copy}
        data-testid={testId}
        className={cx(
          "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors",
          variant === "secondary" &&
            "border border-line/20 bg-raised/60 text-muted hover:border-line/35 hover:text-ink",
          variant === "ghost" && "text-muted hover:bg-raised/70 hover:text-ink",
          className,
        )}
        aria-label={copied ? "Copied to clipboard" : label}
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 text-accent" aria-hidden />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden />
        )}
        <span>{copied ? "Copied" : failed ? "Copy failed" : label}</span>
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? "Copied to clipboard" : failed ? "Copy failed" : ""}
      </span>
    </>
  );
}

export default CopyButton;
