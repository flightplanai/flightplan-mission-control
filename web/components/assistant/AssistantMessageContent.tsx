"use client";

import { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import {
  parseAssistantBlocks,
  parseAssistantInline,
  type AssistantBlock,
  type AssistantInlineToken,
} from "@/lib/assistantMarkdown";

export interface AssistantMessageContentProps {
  content: string;
  className?: string;
}

function InlineTokens({ text }: { text: string }) {
  const tokens = useMemo(() => parseAssistantInline(text), [text]);
  return (
    <>
      {tokens.map((token: AssistantInlineToken, idx: number) => {
        if (token.type === "bold") {
          return (
            <strong key={idx} className="font-semibold text-ink">
              {token.text}
            </strong>
          );
        }
        if (token.type === "code") {
          const wrapClass = token.text.length <= 24 ? "whitespace-nowrap" : "break-words";
          return (
            <code
              key={idx}
              className={`${wrapClass} rounded bg-accent/10 px-1 py-0.5 font-mono text-xs text-accent`}
            >
              {token.text}
            </code>
          );
        }
        if (token.type === "link") {
          const external = /^https?:\/\//i.test(token.href);
          return (
            <a
              key={idx}
              href={token.href}
              className="text-accent underline underline-offset-2"
              rel="noopener noreferrer"
              target={external ? "_blank" : undefined}
            >
              {token.label}
            </a>
          );
        }
        return <span key={idx}>{token.text}</span>;
      })}
    </>
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between px-0.5">
        <span className="font-mono text-[11px] uppercase tracking-wide text-faint">
          {lang || "code"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-md border border-line/20 bg-raised/60 px-2 py-0.5 text-[11px] text-muted transition-colors hover:text-ink"
          aria-label={copied ? "Copied code" : "Copy code"}
        >
          {copied ? <Check className="h-3 w-3 text-accent" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="overflow-x-auto rounded-lg border border-line/20 bg-bg p-2.5 font-mono text-xs text-ink">
        {code}
      </pre>
    </div>
  );
}

function BlockRenderer({ block }: { block: AssistantBlock }) {
  switch (block.type) {
    case "heading":
      return <div className="font-semibold text-ink text-[14px] pt-1">{block.text}</div>;
    case "code":
      return <CodeBlock lang={block.lang} code={block.code} />;
    case "hr":
      return <hr className="border-line/20" />;
    case "list":
      return block.ordered ? (
        <ol className="list-decimal pl-5 space-y-1 marker:text-accent text-sm text-ink">
          {block.items.map((item, idx) => (
            <li key={idx}>
              <InlineTokens text={item} />
            </li>
          ))}
        </ol>
      ) : (
        <ul className="list-disc pl-5 space-y-1 marker:text-accent text-sm text-ink">
          {block.items.map((item, idx) => (
            <li key={idx}>
              <InlineTokens text={item} />
            </li>
          ))}
        </ul>
      );
    case "table":
      return (
        <div className="overflow-x-auto rounded-lg border border-line/20">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-raised/70">
              <tr>
                {block.headers.map((h, idx) => (
                  <th
                    key={idx}
                    className="border-b border-line/20 px-2.5 py-1.5 font-semibold text-ink"
                  >
                    <InlineTokens text={h} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rIdx) => (
                <tr key={rIdx} className="last:[&>td]:border-b-0">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="border-b border-line/10 px-2.5 py-1.5 text-muted">
                      <InlineTokens text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "paragraph":
    default:
      return (
        <p className="whitespace-pre-wrap text-sm text-ink">
          <InlineTokens text={block.text} />
        </p>
      );
  }
}

export function AssistantMessageContent({ content, className }: AssistantMessageContentProps) {
  const blocks = useMemo(() => parseAssistantBlocks(content || ""), [content]);
  return (
    <div className={className ? `space-y-2 leading-relaxed ${className}` : "space-y-2 leading-relaxed"}>
      {blocks.map((block, idx) => (
        <BlockRenderer key={idx} block={block} />
      ))}
    </div>
  );
}

export default AssistantMessageContent;
