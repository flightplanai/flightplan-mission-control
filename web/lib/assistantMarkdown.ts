/**
 * Pure, self-contained block + inline Markdown parser for assistant chat replies.
 *
 * Safety:
 * - Outputs plain typed data structures ONLY. Callers render with React text nodes
 *   (never HTML string injection).
 * - Markdown images `![alt](url)` are stripped to plain alt text (never embedded).
 * - Links only ever produce hrefs that are absolute http(s) URLs or single-slash
 *   relative paths starting with `/` (never protocol-relative, backslash,
 *   `javascript:`, `data:` or other unsafe targets).
 */

export type AssistantBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "code"; lang: string; code: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "paragraph"; text: string }
  | { type: "hr" };

export type AssistantInlineToken =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; label: string; href: string };

/** Alias matching the reference parser's inline token type name. */
export type MessageToken = AssistantInlineToken;

export function isSafeAssistantHref(href: string): boolean {
  const h = href.trim();
  if (!h || h.includes("\\") || /[\u0000-\u001f\u007f]/.test(h) || /\s/.test(h)) return false;
  if (/^(javascript|data|vbscript):/i.test(h)) return false;

  if (h.startsWith("/")) {
    if (h.startsWith("//")) return false;
    try {
      const base = new URL("https://mission-control.local");
      return new URL(h, base).origin === base.origin;
    } catch {
      return false;
    }
  }

  if (!/^https?:\/\//i.test(h)) return false;
  try {
    const parsed = new URL(h);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function stripMarkdownImages(line: string): string {
  return line.replace(/!\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, (_m, alt: string) => alt || "");
}

function pushText(tokens: AssistantInlineToken[], text: string): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === "text") {
    last.text += text;
  } else {
    tokens.push({ type: "text", text });
  }
}

const INLINE_PATTERNS: { re: RegExp; kind: "code" | "bold" | "mdLink" | "bareUrl" }[] = [
  { re: /`([^`\n]+)`/g, kind: "code" },
  { re: /\*\*([^*]+)\*\*/g, kind: "bold" },
  { re: /\[([^\]]+)\]\(((?:[^()]|\([^()]*\))+)\)/g, kind: "mdLink" },
  { re: /https?:\/\/[^\s<>"'`]+/gi, kind: "bareUrl" },
];

export function parseAssistantInline(input: string): AssistantInlineToken[] {
  const src = stripMarkdownImages(typeof input === "string" ? input : String(input ?? "")).slice(
    0,
    20000,
  );
  const tokens: AssistantInlineToken[] = [];
  let pos = 0;

  while (pos < src.length) {
    let best: { index: number; end: number; kind: string; match: RegExpExecArray } | null = null;

    for (const { re, kind } of INLINE_PATTERNS) {
      re.lastIndex = pos;
      const m = re.exec(src);
      if (!m) continue;
      if (!best || m.index < best.index) {
        best = { index: m.index, end: m.index + m[0].length, kind, match: m };
      }
    }

    if (!best) {
      pushText(tokens, src.slice(pos));
      break;
    }

    pushText(tokens, src.slice(pos, best.index));
    const m = best.match;

    if (best.kind === "code") {
      tokens.push({ type: "code", text: m[1] });
    } else if (best.kind === "bold") {
      tokens.push({ type: "bold", text: m[1] });
    } else if (best.kind === "mdLink") {
      const label = m[1];
      const href = (m[2].trim().match(/^\S+/)?.[0] || "").trim();
      if (isSafeAssistantHref(href)) {
        tokens.push({ type: "link", label, href });
      } else {
        pushText(tokens, label);
      }
    } else {
      // Bare URL — trim trailing sentence punctuation without swallowing balanced parens.
      let raw = m[0];
      while (/[.,;:!?)\]]$/.test(raw)) {
        const ch = raw.slice(-1);
        if (ch === ")" && (raw.split("(").length > raw.split(")").length)) break;
        raw = raw.slice(0, -1);
      }
      if (isSafeAssistantHref(raw)) {
        tokens.push({ type: "link", label: raw, href: raw });
      } else {
        pushText(tokens, m[0]);
      }
    }

    pos = best.end;
  }

  return tokens;
}

/** Backwards-friendly alias matching reference naming. */
export const parseAssistantMessage = parseAssistantInline;

function isHr(line: string): boolean {
  return /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line);
}

function isPipeLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith("|") && (t.match(/\|/g) || []).length >= 2;
}

function parsePipeCells(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|")) t = t.slice(0, -1);
  return t.split("|").map((c) => stripMarkdownImages(c.trim()).slice(0, 500));
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.replace(/\s+/g, "")));
}

function bulletMatch(line: string): RegExpMatchArray | null {
  if (isHr(line)) return null;
  return line.match(/^\s*[-*•]\s+(.+)$/);
}

function numberMatch(line: string): RegExpMatchArray | null {
  return line.match(/^\s*\d{1,3}[.)]\s+(.+)$/);
}

function headingMatch(line: string): RegExpMatchArray | null {
  return line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
}

function isBlockStarter(lines: string[], i: number): boolean {
  const l = lines[i] || "";
  return (
    l.trim().startsWith("```") ||
    Boolean(headingMatch(l)) ||
    isHr(l) ||
    isPipeLine(l) ||
    Boolean(bulletMatch(l)) ||
    Boolean(numberMatch(l))
  );
}

export function parseAssistantBlocks(input: string, depth = 0): AssistantBlock[] {
  const raw = typeof input === "string" ? input : String(input ?? "");
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const out: AssistantBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block (also handles ```markdown wrappers unwrapped into real blocks).
    if (line.trim().startsWith("```")) {
      const fence = line.trim();
      const lang = fence.slice(3).trim().split(/\s+/)[0]?.toLowerCase().slice(0, 20) || "";
      i += 1;
      const body: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        body.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const codeText = body.join("\n");
      if ((lang === "markdown" || lang === "md") && depth < 3) {
        out.push(...parseAssistantBlocks(codeText, depth + 1));
      } else if (codeText.trim()) {
        out.push({ type: "code", lang, code: codeText });
      }
      continue;
    }

    // ATX heading (level capped to 1..3 for chat density).
    const hm = headingMatch(line);
    if (hm) {
      out.push({
        type: "heading",
        level: Math.min(3, Math.max(1, hm[1].length)),
        text: stripMarkdownImages(hm[2]).slice(0, 300),
      });
      i += 1;
      continue;
    }

    // Horizontal rule — must be checked BEFORE bullet lists.
    if (isHr(line)) {
      out.push({ type: "hr" });
      i += 1;
      continue;
    }

    // Pipe table — strip separator rows, cap 6 columns and 20 data rows, pad short rows.
    if (isPipeLine(line)) {
      const rawRows: string[][] = [];
      while (i < lines.length && isPipeLine(lines[i])) {
        const cells = parsePipeCells(lines[i]);
        if (!isSeparatorRow(cells)) rawRows.push(cells);
        i += 1;
      }
      if (rawRows.length) {
        const maxCols = Math.min(
          6,
          rawRows.reduce((m, r) => Math.max(m, r.length), 0),
        );
        const norm = rawRows.map((r) => {
          const c = r.slice(0, maxCols).map((x) => x.slice(0, 200));
          while (c.length < maxCols) c.push("");
          return c;
        });
        const headers = norm[0] || [];
        const rows = norm.slice(1).slice(0, 20);
        out.push({ type: "table", headers, rows });
      }
      continue;
    }

    // Unordered list (`-`, `*`, `•`).
    const bm = bulletMatch(line);
    if (bm) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = bulletMatch(lines[i]);
        if (!m) break;
        items.push(stripMarkdownImages(m[1].trim()).slice(0, 800));
        i += 1;
      }
      out.push({ type: "list", ordered: false, items: items.slice(0, 30) });
      continue;
    }

    // Numbered list (`1.` or `1)`).
    const nm = numberMatch(line);
    if (nm) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = numberMatch(lines[i]);
        if (!m) break;
        items.push(stripMarkdownImages(m[1].trim()).slice(0, 800));
        i += 1;
      }
      out.push({ type: "list", ordered: true, items: items.slice(0, 30) });
      continue;
    }

    // Paragraph — consecutive non-blank, non-block-starter lines.
    const parts: string[] = [stripMarkdownImages(line.trimEnd())];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStarter(lines, i)) {
      parts.push(stripMarkdownImages(lines[i].trimEnd()));
      i += 1;
    }
    const ptext = parts.join("\n").trim();
    if (ptext) out.push({ type: "paragraph", text: ptext.slice(0, 8000) });
  }

  return out;
}
